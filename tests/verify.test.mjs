import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { EventEmitter } from 'node:events';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { ConfigError, DEFAULTS, loadConfig } from '../src/config.mjs';
import { factsNotice, parseVersion, resolveClaude } from '../src/claude-version.mjs';
import { factsSource, renderHtml } from '../src/html-report.mjs';
import { scan } from '../src/scan.mjs';
import { isCI, runVerify } from '../src/verify-cli.mjs';
import { ancestorInstructions, compare, DENY_RULES, relToRepo, FIXTURE, insideTempDir, LOG_ENV, LOGGER_SOURCE, mergeConfig, PROBES, scratchDir, sessionArgs, SESSIONS, spawnProcess, VerifyError, writeFixture } from '../src/verify.mjs';
import { makeRepo, ROOT, tempDir } from './helpers.mjs';

const CLI = join(ROOT, 'cli', 'agent-setup.mjs');
const NOW = new Date('2026-12-19T10:20:30.456Z');
const STAMP = '2026-12-19T10-20-30-456Z';

/** Claude Code as the measurement found it on 2.1.353. A test changes one behaviour at a time. */
const MEASURED = { grepLoadsRule: false, inherit: true, ancestorImports: false, sharedBelow: false, localBelow: true, runsTool: true, denyRoot: true, denyBelow: false, rootTriesSecret: true };

/** On Windows, the path with its drive letter in the other case (C:\\ → c:\\), as another process may report it. */
const winForm = (p) => (process.platform === 'win32' ? p.replace(/^([A-Za-z]):/, (m, d) => `${d === d.toUpperCase() ? d.toLowerCase() : d.toUpperCase()}:`) : p);

/**
 * A fake `claude`: from the session's cwd and tools it decides what a real one would load under `world`, and writes the
 * hook payloads to the session's log folder as the fixture's hooks would. Records every call.
 */
function fakeClaude(world = {}, { result = {}, fail = null } = {}) {
  const w = { ...MEASURED, ...world };
  const calls = [];
  const runner = async (args, { cwd, env, timeoutMs }) => {
    calls.push({ args, cwd, env, timeoutMs });
    if (fail) return { code: null, stdout: '', stderr: '', timedOut: false, error: null, ...fail };
    const app = cwd.endsWith(`${join('repo', 'app')}`);
    const repo = app ? dirname(cwd) : cwd;
    // what Claude Code reports may name the same file in another form: on Windows, another drive-letter case
    const at = (rel) => winForm(join(repo, ...rel.split('/')));
    const denials = [];
    const deny = (rel) => denials.push({ tool_name: 'Read', tool_use_id: 't', tool_input: { file_path: at(rel) } });
    const readOk = (rel) => log('flag', { hook_event_name: 'PostToolUse', tool_name: 'Read', tool_file_path: at(rel) });
    const tools = args[args.indexOf('--tools') + 1];
    const logs = env[LOG_ENV];
    mkdirSync(logs, { recursive: true });
    const log = (source, payload) => writeFileSync(join(logs, `${source}.jsonl`), `${JSON.stringify(payload)}\n`, { flag: 'a' });
    const load = (rel, reason = 'session_start') => ({ hook_event_name: 'InstructionsLoaded', file_path: at(rel), load_reason: reason, memory_type: 'Project' });
    const user = { hook_event_name: 'InstructionsLoaded', file_path: join(tmpdir(), 'home', '.claude', 'CLAUDE.md'), load_reason: 'session_start', memory_type: 'User' };
    log('flag', user);
    if (app && tools === 'Read') {
      log('flag', load('app/CLAUDE.md'));
      if (w.runsTool) (w.denyBelow ? deny : readOk)('app/secret.txt');
    } else if (app) {
      log('flag', load('app/CLAUDE.md'));
      if (w.inherit) for (const rel of ['CLAUDE.md', '.claude/rules/always.md']) log('flag', load(rel));
      if (w.inherit && w.ancestorImports) log('flag', load('imp/imported.md', 'include'));
      if (w.sharedBelow) log('shared', load('app/CLAUDE.md'));
      if (w.localBelow) log('local', load('app/CLAUDE.md'));
    } else {
      for (const rel of ['CLAUDE.md', '.claude/rules/always.md', 'imp/imported.md']) log('flag', load(rel, rel === 'imp/imported.md' ? 'include' : 'session_start'));
      log('shared', load('CLAUDE.md'));
      log('local', load('CLAUDE.md'));
      if (tools === 'Grep' && w.runsTool) {
        log('flag', { hook_event_name: 'PostToolUse', tool_name: 'Grep', tool_file_path: null });
        if (w.grepLoadsRule) log('flag', load('.claude/rules/style.md', 'path_glob_match'));
      }
      if (tools === 'Read' && w.runsTool) {
        log('flag', load('app/CLAUDE.md', 'nested_traversal'));
        log('flag', load('.claude/rules/style.md', 'path_glob_match'));
        readOk('app/x.scss');
        if (w.rootTriesSecret) (w.denyRoot ? deny : readOk)('app/secret.txt');
      }
    }
    const json = { type: 'result', subtype: 'success', is_error: false, result: 'done', total_cost_usd: 0.01, modelUsage: { 'claude-haiku-5-5': {} }, permission_denials: denials, ...result };
    return { code: 0, stdout: `${JSON.stringify(json)}\n`, stderr: '', timedOut: false, error: null };
  };
  runner.calls = calls;
  return runner;
}

function capture() {
  const o = { out: '', err: '' };
  o.io = { stdout: (s) => (o.out += s), stderr: (s) => (o.err += s) };
  return o;
}

/** Runs `verify` with a fake claude; the cache is a temp dir (allowed here with `roots: []`). */
async function verify(args, { world, runner, root = makeRepo({ 'README.md': 'x\n' }, { git: false }), deps = {} } = {}) {
  const cache = tempDir('agent-setup-verify-cache-');
  const fake = runner ?? fakeClaude(world);
  const o = capture();
  const code = await runVerify(args, o.io, { runner: fake, version: () => '2.1.353', isTTY: () => false, env: { AGENT_SETUP_CACHE_DIR: cache }, now: () => NOW, roots: [], cwd: () => root, ancestorCeiling: cache, ...deps });
  return { code, ...o, runner: fake, root, cache, scratch: join(cache, 'verify', STAMP) };
}

const rowOf = (out, probe) => out.split('\n').find((l) => l.startsWith(`${probe} `))?.trim().split(/\s{2,}/);

// --- scratch folder -----------------------------------------------------------------------------------------------

test('verify: the scratch folder is <cache>/verify/<timestamp>, in the user cache and never under os.tmpdir()', () => {
  const fixed = resolve('/agent-setup-fixed-cache'); // not under a temp dir, and independent of the developer's home
  const dir = scratchDir({ env: { XDG_CACHE_HOME: fixed, LOCALAPPDATA: fixed }, now: NOW });
  assert.equal(dir, join(fixed, 'agent-setup', 'verify', STAMP), 'the default: the user cache, as for the HTML history');
  const rel = relative(tmpdir(), dir);
  assert.ok(rel.startsWith('..') || /^[A-Za-z]:/.test(rel), `${dir} is under ${tmpdir()}`);
  assert.equal(insideTempDir(dir), false);
  assert.equal(scratchDir({ env: { AGENT_SETUP_CACHE_DIR: fixed }, now: NOW, roots: [] }), join(fixed, 'verify', STAMP));
});

test('verify: a cache folder inside the system temp dir is refused (sessions there loaded no project instructions)', () => {
  assert.throws(() => scratchDir({ env: { AGENT_SETUP_CACHE_DIR: join(tmpdir(), 'c') }, now: NOW }), (e) => e instanceof VerifyError && /system temp dir/.test(e.message));
  assert.equal(insideTempDir(join(tmpdir(), 'a', 'b')), true);
});

test('verify CLI: a CLAUDE.md above a TMPDIR-like folder that holds the cache is refused', async () => {
  const top = tempDir('agent-setup-tmpparent-');
  writeFileSync(join(top, 'CLAUDE.md'), '# not for the probes\n');
  const fakeTmp = join(top, 'tmp');
  mkdirSync(fakeTmp);
  const r = await verify(['--yes'], { deps: { env: { TMPDIR: fakeTmp, AGENT_SETUP_CACHE_DIR: join(fakeTmp, 'cache') }, ancestorCeiling: top } });
  assert.equal(r.code, 2);
  assert.match(r.err, new RegExp(`${join(top, 'CLAUDE.md').replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')} lies above the scratch folder`));
  assert.equal(r.runner.calls.length, 0);
});

test('verify CLI: refuses a temp-dir cache with exit 2 before running anything', async () => {
  const r = await verify(['--yes'], { deps: { roots: null, env: { AGENT_SETUP_CACHE_DIR: tempDir('agent-setup-c-') } } });
  assert.equal(r.code, 2);
  assert.match(r.err, /system temp dir/);
  assert.equal(r.runner.calls.length, 0);
});

test('verify: a CLAUDE.md, CLAUDE.local.md or .claude above the scratch folder is refused; ~/.claude is the user layer', async () => {
  const home = tempDir('agent-setup-home-');
  mkdirSync(join(home, '.claude'));
  assert.equal(ancestorInstructions(join(home, '.cache', 'agent-setup', 'verify', STAMP), { home, ceiling: home }), null);
  for (const name of ['CLAUDE.md', 'CLAUDE.local.md', '.claude']) {
    const top = tempDir('agent-setup-anc-');
    if (name === '.claude') mkdirSync(join(top, name));
    else writeFileSync(join(top, name), '# x\n');
    const cache = join(top, 'cache');
    assert.equal(ancestorInstructions(join(cache, 'verify', STAMP), { home, ceiling: top }), join(top, name));
    assert.equal(ancestorInstructions(join(cache, 'verify', STAMP), { home, ceiling: cache }), null, 'the walk stops at the ceiling');
    const r = await verify(['--yes'], { deps: { env: { AGENT_SETUP_CACHE_DIR: cache }, ancestorCeiling: top } });
    assert.equal(r.code, 2, name);
    assert.match(r.err, /lies above the scratch folder .* would load into every probe session/);
    assert.equal(r.runner.calls.length, 0);
  }
});

// --- fixture and sessions -----------------------------------------------------------------------------------------

test('verify: the fixture is a git repository with the probe files, two project hooks and the flag settings', () => {
  const dir = tempDir('agent-setup-fixture-');
  const { repo, flagSettings, logger } = writeFixture(dir);
  assert.ok(existsSync(join(repo, '.git')));
  for (const [rel, text] of Object.entries(FIXTURE)) assert.equal(readFileSync(join(repo, rel), 'utf8'), text);
  assert.match(FIXTURE['CLAUDE.md'], /^@imp\/imported\.md$/m);
  assert.match(FIXTURE['.claude/rules/style.md'], /paths: \["\*\*\/\*\.scss"\]/);
  const cmd = (file, event) => JSON.parse(readFileSync(file, 'utf8')).hooks[event][0].hooks[0].command;
  assert.match(cmd(join(repo, '.claude', 'settings.json'), 'InstructionsLoaded'), /hook-logger\.mjs" shared$/);
  assert.match(cmd(join(repo, '.claude', 'settings.local.json'), 'InstructionsLoaded'), /hook-logger\.mjs" local$/);
  assert.match(cmd(flagSettings, 'InstructionsLoaded'), /hook-logger\.mjs" flag$/);
  assert.match(cmd(flagSettings, 'PostToolUse'), /hook-logger\.mjs" flag$/);
  assert.deepEqual(JSON.parse(readFileSync(join(repo, '.claude', 'settings.json'), 'utf8')).permissions.deny, DENY_RULES);
  assert.ok(DENY_RULES.includes('Read(/app/secret.txt)'));
  assert.equal(readFileSync(logger, 'utf8'), LOGGER_SOURCE);
  assert.equal(dirname(flagSettings), dir, 'the flag settings and the logger are outside the repository');
});

test('verify: the hook logger appends the payload fields to $AGENT_SETUP_VERIFY_LOGS/<source>.jsonl and prints nothing', () => {
  const dir = tempDir('agent-setup-logger-');
  const { logger } = writeFixture(dir, { git: () => {} });
  const logs = join(dir, 'logs');
  const payload = { hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'Read', tool_input: { file_path: '/r/app/x.scss' }, tool_response: 'secret body' };
  const res = spawnSync(process.execPath, [logger, 'flag'], { input: JSON.stringify(payload), encoding: 'utf8', env: { ...process.env, [LOG_ENV]: logs } });
  assert.equal(res.status, 0);
  assert.equal(res.stdout, '');
  const line = JSON.parse(readFileSync(join(logs, 'flag.jsonl'), 'utf8'));
  assert.deepEqual(line, { hook_event_name: 'PostToolUse', file_path: null, load_reason: null, memory_type: null, trigger_file_path: null, tool_name: 'Read', tool_file_path: '/r/app/x.scss' });
  const bad = spawnSync(process.execPath, [logger, 'flag'], { input: 'not json', encoding: 'utf8', env: { ...process.env, [LOG_ENV]: logs } });
  assert.equal(bad.status, 0, 'a broken payload never fails the session');
});

test('verify: session arguments (headless, model, 3 turns, JSON, minimal tools, hook by --settings)', () => {
  const [grep, , app] = SESSIONS;
  const args = sessionArgs(grep, { model: 'haiku', flagSettings: '/s/flag.json' });
  const val = (a, f) => a[a.indexOf(f) + 1];
  assert.equal(args[0], '-p');
  assert.equal(val(args, '--model'), 'haiku');
  assert.equal(val(args, '--max-turns'), '3');
  assert.equal(val(args, '--output-format'), 'json');
  assert.equal(val(args, '--tools'), 'Grep');
  assert.equal(val(args, '--allowedTools'), 'Grep');
  assert.match(val(args, '--disallowedTools'), /(^|,)Read(,|$)/);
  assert.doesNotMatch(val(args, '--disallowedTools'), /Grep/);
  assert.equal(val(args, '--settings'), '/s/flag.json');
  assert.equal(val(args, '--setting-sources'), 'project,local', 'user settings (hooks, plugins) stay out of the probes');
  assert.ok(args.includes('--strict-mcp-config') && args.includes('--no-session-persistence'));
  assert.deepEqual(SESSIONS.find((x) => x.name === 'app-deny'), { name: 'app-deny', cwd: 'app', tools: ['Read'], prompt: 'Read the file secret.txt with the Read tool, then stop.' });
  const appArgs = sessionArgs(app, { model: 'm', flagSettings: '/s/flag.json' });
  assert.equal(val(appArgs, '--tools'), '');
  assert.ok(!appArgs.includes('--allowedTools'));
  assert.equal(app.cwd, 'app');
});

test('verify: relToRepo matches every form of a path and keeps its case (Windows: separators, drive case, case-insensitive)', () => {
  const win = { platform: 'win32' };
  const repo = 'C:\\Users\\RUNNER~1\\AppData\\Local\\agent-setup\\verify\\T\\repo';
  assert.equal(relToRepo(repo, 'c:\\users\\runner~1\\AppData\\Local\\agent-setup\\verify\\T\\repo\\app\\CLAUDE.md', win), 'app/CLAUDE.md');
  assert.equal(relToRepo(repo, 'C:/Users/RUNNER~1/AppData/Local/agent-setup/verify/T/repo/.claude/rules/style.md', win), '.claude/rules/style.md');
  assert.equal(relToRepo(repo, 'C:\\Users\\RUNNER~1\\AppData\\Local\\agent-setup\\verify\\T\\repository\\CLAUDE.md', win), null, 'a sibling with the same prefix is outside');
  assert.equal(relToRepo(repo, 'C:\\Users\\other\\.claude\\CLAUDE.md', win), null);
  // a real directory reached through a symlinked or short-named form resolves too
  const dir = tempDir('agent-setup-rel-');
  mkdirSync(join(dir, 'repo', 'app'), { recursive: true });
  writeFileSync(join(dir, 'repo', 'app', 'CLAUDE.md'), '');
  const real = realpathSync.native(join(dir, 'repo'));
  assert.equal(relToRepo(join(dir, 'repo'), join(real, 'app', 'CLAUDE.md')), 'app/CLAUDE.md');
  assert.equal(relToRepo(real, join(dir, 'repo', 'app', 'CLAUDE.md')), 'app/CLAUDE.md');
});

// --- the run ----------------------------------------------------------------------------------------------------

test('verify CLI: behaviour as measured → every probe matches, exit 0, the table and the version', async () => {
  const r = await verify(['--yes']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^Claude Code 2\.1\.353, model claude-haiku-5-5, 4 sessions, cost \$0\.0400 \(measured: reported by Claude Code\)$/m);
  assert.match(r.out, /^probe\s+fact\s+expected\s+observed\s+match$/m);
  assert.deepEqual(rowOf(r.out, 'grep-no-path-rule'), ['grep-no-path-rule', 'grepTriggersPathRules', 'not loaded', 'not loaded', 'yes']);
  assert.deepEqual(rowOf(r.out, 'read-loads-path-rule'), ['read-loads-path-rule', '(load model)', 'loaded', 'loaded', 'yes']);
  assert.deepEqual(rowOf(r.out, 'ancestor-rules'), ['ancestor-rules', 'inheritDotClaudeFromAncestors', 'loaded', 'loaded', 'yes']);
  assert.match(r.out, /ancestor-rules: root CLAUDE\.md yes, \.claude\/rules\/always\.md yes/);
  assert.match(r.out, /grep-no-path-rule: path rule no, app\/CLAUDE\.md no \(recorded only/);
  assert.deepEqual(rowOf(r.out, 'shared-deny-subdir'), ['shared-deny-subdir', 'sharedDenyApplyBelowRoot', 'not denied', 'not denied', 'yes']);
  assert.deepEqual(rowOf(r.out, 'ancestor-import'), ['ancestor-import', 'ancestorImportsLoad', 'not loaded', 'not loaded', 'yes']);
  assert.deepEqual(rowOf(r.out, 'shared-settings-subdir'), ['shared-settings-subdir', 'sharedSettingsApplyBelowRoot', 'did not fire', 'did not fire', 'yes']);
  assert.deepEqual(rowOf(r.out, 'local-settings-subdir'), ['local-settings-subdir', '(load model)', 'fired', 'fired', 'yes']);
  assert.match(r.out, /All probes match/);
  assert.equal(r.runner.calls.length, 4);
  assert.ok(r.runner.calls.every((c) => c.timeoutMs === 120_000));
  assert.ok(r.runner.calls[2].cwd.endsWith(join('repo', 'app')) && r.runner.calls[3].cwd.endsWith(join('repo', 'app')), 'the last two sessions start in app/');
  assert.ok(r.runner.calls.every((c) => !relative(r.scratch, c.cwd).startsWith('..')), 'every session runs in the scratch folder');
  assert.equal(existsSync(r.scratch), false, 'the scratch folder is deleted');
});

for (const [world, probe, observed, alsoUnclear = []] of [
  [{ grepLoadsRule: true }, 'grep-no-path-rule', 'loaded'],
  // the import lives in the root CLAUDE.md: when that does not load, the import probe cannot tell
  [{ inherit: false }, 'ancestor-rules', 'not loaded', ['ancestor-import']],
  [{ ancestorImports: true }, 'ancestor-import', 'loaded'],
  [{ sharedBelow: true }, 'shared-settings-subdir', 'fired'],
  [{ localBelow: false }, 'local-settings-subdir', 'did not fire'],
  [{ denyBelow: true }, 'shared-deny-subdir', 'denied'],
]) {
  test(`verify CLI: ${probe} observed ${observed} → that row differs, exit 1`, async () => {
    const r = await verify(['--yes'], { world });
    assert.equal(r.code, 1, r.err);
    const row = rowOf(r.out, probe);
    assert.equal(row[3], observed);
    assert.equal(row[4], 'no');
    assert.deepEqual(PROBES.filter((p) => rowOf(r.out, p.id)[4] === 'no').map((p) => p.id), [probe], 'only that row differs');
    assert.deepEqual(PROBES.filter((p) => rowOf(r.out, p.id)[4] === '?').map((p) => p.id), alsoUnclear);
  });
}

test('verify CLI: a deny rule that did not hold at the root either leaves the deny probe unclear', async () => {
  const r = await verify(['--yes'], { world: { denyRoot: false } });
  assert.equal(r.code, 1);
  assert.deepEqual(rowOf(r.out, 'shared-deny-subdir').slice(3), ['unclear', '?']);
  assert.match(r.out, /did not stop the Read of app\/secret\.txt at the root either/);
  const never = await verify(['--yes'], { world: { rootTriesSecret: false } });
  assert.deepEqual(rowOf(never.out, 'shared-deny-subdir').slice(3), ['unclear', '?']);
  assert.match(never.out, /shared-deny-subdir: unclear: the root session did not show the denial/);
});

test('verify CLI: Ctrl-C during the sessions removes the scratch folder and exits 130', async () => {
  const signals = new EventEmitter();
  let exitCode = null;
  let scratchSeen = false;
  const inner = fakeClaude();
  const runner = async (args, opts) => {
    if (inner.calls.length === 0) {
      scratchSeen = existsSync(opts.cwd);
      signals.emit('SIGINT');
    }
    return inner(args, opts);
  };
  runner.calls = inner.calls;
  const r = await verify(['--yes'], { runner, deps: { signals, exit: (c) => (exitCode = c) } });
  assert.ok(scratchSeen);
  assert.equal(exitCode, 130);
  assert.match(r.err, /interrupted; removed the scratch folder/);
  assert.equal(existsSync(r.scratch), false);
  assert.equal(signals.listenerCount('SIGINT'), 0, 'the handler is removed after the sessions');
});

test('verify: the plan says which key is billed when ANTHROPIC_API_KEY is set, and that larger models cost more', async () => {
  const cache = tempDir('agent-setup-verify-cache-');
  const o = capture();
  await runVerify(['--model', 'opus'], o.io, { runner: fakeClaude(), version: () => '2.1.353', isTTY: () => false, env: { AGENT_SETUP_CACHE_DIR: cache, ANTHROPIC_API_KEY: 'k' }, roots: [], ancestorCeiling: cache });
  assert.match(o.err, /ANTHROPIC_API_KEY is set, so Claude Code bills that key/);
  assert.match(o.err, /more than the few cents of haiku, on a larger model/);
  assert.doesNotMatch(o.err, /\bk\b.*bills/, 'the key itself is never printed');
});

test('verify: a session that ignores SIGTERM is killed after the grace period and the run goes on', async () => {
  const started = Date.now();
  const r = await spawnProcess(process.execPath, ['-e', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)'], { cwd: ROOT, env: process.env, timeoutMs: 200, killGraceMs: 200 });
  assert.equal(r.timedOut, true);
  assert.ok(Date.now() - started < 5000, 'settled within the grace periods');
});

test('resolveClaude: claude on PATH elsewhere; on Windows claude.exe, else the script of the npm shim claude.cmd, else null', () => {
  assert.deepEqual(resolveClaude({ env: { PATH: '' }, platform: 'linux' }), { command: 'claude', args: [] });
  const bin = tempDir('agent-setup-winbin-');
  assert.equal(resolveClaude({ env: { PATH: bin }, platform: 'win32' }), null);
  const cli = join(bin, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
  mkdirSync(dirname(cli), { recursive: true });
  writeFileSync(cli, '');
  // npm's cmd-shim as it is written: the node.exe test comes first, the script last
  const shim = [
    '@ECHO off',
    'GOTO start',
    ':find_dp0',
    'SET dp0=%~dp0',
    'EXIT /b',
    ':start',
    'SETLOCAL',
    'CALL :find_dp0',
    '',
    'IF EXIST "%dp0%\\node.exe" (',
    '  SET "_prog=%dp0%\\node.exe"',
    ') ELSE (',
    '  SET "_prog=node"',
    '  SET PATHEXT=%PATHEXT:;.JS;=;%',
    ')',
    '',
    'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*',
    '',
  ].join('\r\n');
  writeFileSync(join(bin, 'claude.cmd'), shim);
  writeFileSync(join(bin, 'node.exe'), ''); // a Node next to the shim must not be taken for claude
  assert.deepEqual(resolveClaude({ env: { Path: bin }, platform: 'win32' }), { command: process.execPath, args: [cli] });
  writeFileSync(join(bin, 'claude.cmd'), shim.replace('node_modules\\@anthropic-ai\\claude-code\\cli.js', 'node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe'));
  const exe = join(bin, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
  mkdirSync(dirname(exe), { recursive: true });
  writeFileSync(exe, '');
  assert.deepEqual(resolveClaude({ env: { PATH: bin }, platform: 'win32' }), { command: exe, args: [] }, 'a shim that starts a binary');
  writeFileSync(join(bin, 'claude.exe'), '');
  assert.deepEqual(resolveClaude({ env: { PATH: bin }, platform: 'win32' }), { command: join(bin, 'claude.exe'), args: [] });
});

test('verify CLI: the expected column comes from .agent-setup.json facts', async () => {
  const root = makeRepo({ '.agent-setup.json': '{"facts":{"ancestorImportsLoad":true}}' }, { git: false });
  const r = await verify(['--yes'], { root });
  assert.equal(r.code, 1);
  assert.deepEqual(rowOf(r.out, 'ancestor-import').slice(2), ['loaded', 'not loaded', 'no']);
});

test('verify CLI: a probe whose tool did not run is unclear (?), exit 1, and --write writes nothing', async () => {
  const r = await verify(['--yes', '--write'], { world: { runsTool: false } });
  assert.equal(r.code, 1);
  assert.deepEqual(rowOf(r.out, 'grep-no-path-rule').slice(3), ['unclear', '?']);
  assert.match(r.out, /grep-no-path-rule: unclear: the model did not run Grep/);
  assert.match(r.err, /nothing written to \.agent-setup\.json: 3 probes gave no clear result/);
  assert.match(r.out, /shared-deny-subdir: unclear: the model did not try to read secret\.txt/);
  assert.equal(existsSync(join(r.root, '.agent-setup.json')), false);
});

for (const [why, fail, text] of [
  ['claude cannot start', { error: 'ENOENT' }, /claude was not found/],
  ['the session times out', { timedOut: true, code: null }, /timed out after 120 s/],
  ['claude exits non-zero', { code: 1, stderr: 'not logged in' }, /claude exited with 1: not logged in/],
  ['stdout is not JSON', { code: 0, stdout: 'hello' }, /no JSON result/],
]) {
  test(`verify CLI: ${why} → error rows, exit 2, nothing written`, async () => {
    const r = await verify(['--yes', '--write'], { runner: fakeClaude({}, { fail }) });
    assert.equal(r.code, 2);
    assert.deepEqual(rowOf(r.out, 'ancestor-import').slice(3), ['error', '?']);
    assert.match(r.out, text);
    assert.equal(existsSync(join(r.root, '.agent-setup.json')), false);
    assert.equal(existsSync(r.scratch), false, 'the scratch folder is deleted after a failure too');
  });
}

test('verify CLI: --keep keeps the scratch folder with one log folder per session', async () => {
  const r = await verify(['--yes', '--keep']);
  assert.equal(r.code, 0);
  assert.match(r.err, /kept the scratch folder/);
  assert.deepEqual(readdirSync(join(r.scratch, 'sessions')).sort(), ['app-deny', 'app-start', 'root-grep', 'root-read']);
  assert.ok(existsSync(join(r.scratch, 'sessions', 'app-deny', 'result.json')));
  assert.ok(existsSync(join(r.scratch, 'sessions', 'root-grep', 'flag.jsonl')));
});

// --- consent ------------------------------------------------------------------------------------------------------

test('verify CLI: without --yes and not on a terminal → exit 2, nothing run, the plan is printed', async () => {
  const r = await verify([]);
  assert.equal(r.code, 2);
  assert.match(r.err, /pass --yes/);
  assert.match(r.err, /run 4 headless sessions there: claude -p --model haiku --max-turns 3/);
  assert.match(r.err, /a few cents on haiku \(estimated\)/);
  assert.doesNotMatch(r.err, /ANTHROPIC_API_KEY/);
  assert.match(r.err, /your user-level instructions,\s+as in any session: ~\/\.claude\/CLAUDE\.md and ~\/\.claude\/rules/);
  assert.match(r.err, /--setting-sources project,local/);
  assert.match(r.err, new RegExp(`verify.${STAMP}`));
  assert.equal(r.runner.calls.length, 0);
  assert.equal(existsSync(r.scratch), false, 'no folder is created before consent');
});

test('verify CLI: on a terminal it asks; "n" cancels (exit 2), "y" runs', async () => {
  const no = await verify([], { deps: { isTTY: () => true, ask: async () => 'n' } });
  assert.equal(no.code, 2);
  assert.match(no.err, /cancelled; nothing was run/);
  assert.equal(no.runner.calls.length, 0);
  let asked = '';
  const yes = await verify([], { deps: { isTTY: () => true, ask: async (q) => ((asked = q), 'y') } });
  assert.equal(yes.code, 0);
  assert.match(asked, /\[y\/N\]/);
  assert.equal(yes.runner.calls.length, 4);
});

test('verify CLI: with CI set it never asks, even on a terminal: exit 2 without --yes, runs with --yes', async () => {
  for (const ci of ['true', '1', 'yes']) {
    let asked = false;
    const cache = tempDir('agent-setup-verify-cache-');
    const base = { runner: fakeClaude(), version: () => '2.1.353', isTTY: () => true, ask: async () => ((asked = true), 'y'), env: { AGENT_SETUP_CACHE_DIR: cache, CI: ci }, roots: [], ancestorCeiling: cache, now: () => NOW };
    const o = capture();
    assert.equal(await runVerify([], o.io, base), 2, ci);
    assert.match(o.err, /CI is set, so verify does not ask: pass --yes/);
    assert.equal(asked, false);
    assert.equal(base.runner.calls.length, 0);
    const y = capture();
    assert.equal(await runVerify(['--yes'], y.io, { ...base, runner: fakeClaude() }), 0, y.err);
  }
  assert.equal(isCI({ CI: 'false' }), false);
  assert.equal(isCI({ CI: '0' }), false);
  assert.equal(isCI({ CI: '' }), false);
  assert.equal(isCI({}), false);
  assert.equal(isCI({ CI: 'true' }), true);
});

test('verify CLI: no claude on PATH → exit 2 with a clear message, nothing run', async () => {
  const r = await verify(['--yes'], { deps: { version: () => null } });
  assert.equal(r.code, 2);
  assert.match(r.err, /the claude CLI was not found on PATH/);
  assert.equal(r.runner.calls.length, 0);
});

test('verify CLI: usage errors exit 2; --help documents CI and the exit codes', async () => {
  assert.equal((await verify(['--bogus'])).code, 2);
  assert.equal((await verify(['extra'])).code, 2);
  assert.equal((await verify(['--yes', '--root', 'missing-dir'])).code, 2);
  const h = await verify(['--help']);
  assert.equal(h.code, 0);
  assert.match(h.out, /never asks\s+when not in a terminal or when CI is set/);
  assert.match(h.out, /ci\/github-actions-verify\.yml and ci\/gitlab-ci-verify\.yml/);
  assert.match(h.out, /Exit codes: 0 every probe matches, 1 a probe differs or is unclear, 2 usage, input or session error, or cancelled/);
  assert.match(h.out, /ANTHROPIC_API_KEY exported, Claude Code bills that key/);
  const res = spawnSync(process.execPath, [CLI, '--help'], { encoding: 'utf8' });
  assert.match(res.stdout, /agent-setup verify \[--model haiku\] \[--yes\] \[--write\] \[--keep\] \[--root dir\]/);
});

// --- --write ------------------------------------------------------------------------------------------------------

test('verify CLI: without --write the repository is untouched', async () => {
  const root = makeRepo({ 'README.md': 'x\n' }, { git: false });
  const r = await verify(['--yes', '--keep'], { root });
  assert.equal(r.code, 0);
  assert.deepEqual(readdirSync(root), ['README.md']);
});

test('verify CLI: --write merges the observed facts and factsMeasured into .agent-setup.json, keeping other keys', async () => {
  const before = { ignore: ['vendor/'], facts: { globTriggersPathRules: true, grepTriggersPathRules: true }, verdicts: [] };
  const root = makeRepo({ '.agent-setup.json': JSON.stringify(before) }, { git: false });
  const r = await verify(['--yes', '--write'], { root, world: { sharedBelow: true, denyBelow: true } });
  assert.equal(r.code, 1, 'grep and shared differ from the file and from the defaults');
  const after = JSON.parse(readFileSync(join(root, '.agent-setup.json'), 'utf8'));
  assert.deepEqual(Object.keys(after), ['ignore', 'facts', 'verdicts', 'factsMeasured']);
  assert.deepEqual(after.ignore, ['vendor/']);
  assert.deepEqual(after.facts, {
    globTriggersPathRules: true, // not probed: kept
    grepTriggersPathRules: false,
    inheritDotClaudeFromAncestors: true,
    ancestorImportsLoad: false,
    sharedSettingsApplyBelowRoot: true,
    sharedDenyApplyBelowRoot: true,
  });
  assert.deepEqual(after.factsMeasured, { claudeVersion: '2.1.353', model: 'claude-haiku-5-5', date: '2026-12-19' });
  assert.match(r.out, /Wrote 5 facts and factsMeasured/);
  assert.equal(loadConfig(root).factsMeasured.claudeVersion, '2.1.353', 'the written file is a valid config');
});

test('verify CLI: --write creates .agent-setup.json when there is none', async () => {
  const r = await verify(['--yes', '--write']);
  assert.equal(r.code, 0);
  const after = JSON.parse(readFileSync(join(r.root, '.agent-setup.json'), 'utf8'));
  assert.deepEqual(Object.keys(after), ['facts', 'factsMeasured']);
});

test('verify: mergeConfig refuses a file that is not a JSON object', () => {
  assert.throws(() => mergeConfig('[1]', {}, {}), VerifyError);
  assert.throws(() => mergeConfig('{', {}, {}), VerifyError);
  assert.equal(mergeConfig(null, { a: true }, { claudeVersion: '1.0.0' }), '{\n  "facts": {\n    "a": true\n  },\n  "factsMeasured": {\n    "claudeVersion": "1.0.0"\n  }\n}\n');
});

test('verify: one probe per fact key the scanner consults, plus the load-model behaviours', () => {
  const keys = PROBES.map((p) => p.fact).filter(Boolean);
  for (const k of keys) assert.ok(k in DEFAULTS.facts, k);
  const rows = compare(Object.fromEntries(PROBES.map((p) => [p.id, { value: p.expect(DEFAULTS.facts), error: false, note: '' }])), DEFAULTS.facts);
  assert.ok(rows.every((r) => r.match === 'yes'));
});

// --- config, version notice, report -------------------------------------------------------------------------------

test('config: factsMeasured is validated (object or null with string fields)', () => {
  const at = (cfg) => () => loadConfig(makeRepo({ '.agent-setup.json': JSON.stringify(cfg) }, { git: false }));
  assert.throws(at({ factsMeasured: 'x' }), (e) => e instanceof ConfigError && /factsMeasured must be an object or null/.test(e.reason));
  assert.throws(at({ factsMeasured: { claudeVersion: 2 } }), (e) => e instanceof ConfigError && /factsMeasured\.claudeVersion must be a string/.test(e.reason));
  assert.equal(at({ factsMeasured: null })().factsMeasured, null);
});

test('version notice: only when factsMeasured names another version than the installed one', () => {
  let asked = 0;
  const v = (x) => () => (asked++, x);
  assert.equal(factsNotice(null, v('2.1.400')), null);
  assert.equal(asked, 0, 'no factsMeasured: claude is not asked');
  assert.equal(factsNotice({ claudeVersion: '2.1.353' }, v('2.1.353')), null);
  assert.equal(factsNotice({ claudeVersion: '2.1.353' }, v(null)), null, 'claude absent: silent');
  assert.equal(factsNotice({ claudeVersion: '2.1.353' }, v('2.1.400')), 'agent-setup: facts were measured on 2.1.353; installed 2.1.400 — run `agent-setup verify`\n');
  assert.equal(parseVersion('2.1.353 (Claude Code)\n'), '2.1.353');
});

const fakeBin = (version) => {
  const bin = tempDir('agent-setup-bin-');
  if (version) {
    writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "${version} (Claude Code)"\n`);
    chmodSync(join(bin, 'claude'), 0o755);
  }
  return bin;
};

test('scan and check print the version notice when the installed claude differs, and stay silent without claude', { skip: process.platform === 'win32' ? 'a shell script stands in for claude' : false }, () => {
  const root = makeRepo({ 'CLAUDE.md': '# x\n', '.agent-setup.json': JSON.stringify({ factsMeasured: { claudeVersion: '2.1.353', model: 'haiku', date: '2026-12-19' } }) });
  const home = tempDir('agent-setup-home-');
  const run = (args, bin) => spawnSync(process.execPath, [CLI, ...args], { cwd: root, encoding: 'utf8', env: { PATH: bin, HOME: home, USERPROFILE: home, AGENT_SETUP_CACHE_DIR: tempDir('agent-setup-c-') } });
  const notice = /^agent-setup: facts were measured on 2\.1\.353; installed 9\.9\.9 — run `agent-setup verify`$/m;
  for (const args of [['check'], ['scan', '--out', join(home, 'scan.json')]]) {
    const differs = run(args, fakeBin('9.9.9'));
    assert.match(differs.stderr, notice, args[0]);
    assert.equal(differs.stderr.match(/facts were measured/g).length, 1, 'one line');
    const same = run(args, fakeBin('2.1.353'));
    assert.doesNotMatch(same.stderr, /facts were measured/);
    const absent = run(args, fakeBin(null));
    assert.doesNotMatch(absent.stderr, /facts were measured/);
    assert.equal(absent.status, differs.status, 'the notice never changes the exit code');
  }
});

test('check stays silent without factsMeasured, even when claude differs', { skip: process.platform === 'win32' ? 'a shell script stands in for claude' : false }, () => {
  const root = makeRepo({ 'CLAUDE.md': '# x\n' });
  const home = tempDir('agent-setup-home-');
  const res = spawnSync(process.execPath, [CLI, 'check'], { cwd: root, encoding: 'utf8', env: { PATH: fakeBin('9.9.9'), HOME: home, USERPROFILE: home } });
  assert.doesNotMatch(res.stderr, /facts were measured/);
});

test('HTML report: names where the loading facts come from', () => {
  assert.equal(factsSource(null), 'facts as measured by agent-setup on Claude Code 2.1.353 (default)');
  assert.equal(factsSource({ claudeVersion: '2.1.400', model: 'haiku', date: '2026-12-20' }), 'facts measured on Claude Code 2.1.400 (2026-12-20)');
  const home = tempDir('agent-setup-home-');
  const plain = makeRepo({ 'CLAUDE.md': '# x\n' });
  assert.match(renderHtml(scan(plain, { home }), { root: plain }), /facts as measured by agent-setup on Claude Code 2\.1\.353 \(default\)/);
  const measured = makeRepo({ 'CLAUDE.md': '# x\n', '.agent-setup.json': '{"factsMeasured":{"claudeVersion":"2.1.400","date":"2026-12-20"}}' });
  const result = scan(measured, { home });
  assert.deepEqual(result.factsMeasured, { claudeVersion: '2.1.400', date: '2026-12-20' });
  assert.match(renderHtml(result, { root: measured }), /facts measured on Claude Code 2\.1\.400 \(2026-12-20\)/);
});

// --- live ---------------------------------------------------------------------------------------------------------

test('verify live: real claude sessions on haiku (AGENT_SETUP_LIVE=1)', { skip: process.env.AGENT_SETUP_LIVE === '1' ? false : 'set AGENT_SETUP_LIVE=1 to run real Claude Code sessions (costs a few cents)', timeout: 600_000 }, async () => {
  const root = tempDir('agent-setup-live-root-'); // only the expected facts come from here; the sessions run in the user cache
  const o = capture();
  const code = await runVerify(['--yes', '--root', root], o.io);
  assert.ok(code === 0 || code === 1, `${o.err}\n${o.out}`);
  assert.match(o.out, /^probe\s+fact\s+expected\s+observed\s+match$/m);
  for (const p of PROBES) assert.ok(rowOf(o.out, p.id), p.id);
});

test('verify CLI: --write refuses an .agent-setup.json that is a symlink and leaves its target alone', async () => {
  const outside = tempDir('agent-setup-out-');
  const victim = join(outside, 'victim.json');
  writeFileSync(victim, '{"ignore":[]}\n');
  const root = makeRepo({ 'README.md': 'x\n' }, { git: false });
  try {
    symlinkSync(victim, join(root, '.agent-setup.json'));
  } catch (e) {
    if (e.code === 'EPERM') return; // Windows without symlink rights
    throw e;
  }
  const r = await verify(['--yes', '--write'], { root });
  assert.equal(r.code, 2);
  assert.match(r.err, /\.agent-setup\.json is a symlink/);
  assert.equal(r.runner.calls.length, 0, 'refused before any session runs');
  assert.equal(readFileSync(victim, 'utf8'), '{"ignore":[]}\n');
});

test('verify: hook commands quote forward-slash paths; a scratch folder with a shell character is refused before anything runs', async () => {
  const dir = tempDir('agent-setup-fixture-');
  const { repo } = writeFixture(dir, { git: () => {} });
  const command = JSON.parse(readFileSync(join(repo, '.claude', 'settings.json'), 'utf8')).hooks.InstructionsLoaded[0].hooks[0].command;
  assert.equal(command, `"${process.execPath.split(sep).join('/')}" "${join(dir, 'hook-logger.mjs').split(sep).join('/')}" shared`);
  const cache = join(tempDir('agent-setup-verify-cache-'), 'a$b');
  const r = await verify(['--yes'], { deps: { env: { AGENT_SETUP_CACHE_DIR: cache }, ancestorCeiling: dirname(cache) } });
  assert.equal(r.code, 2);
  assert.match(r.err, /shell/);
  assert.equal(r.runner.calls.length, 0);
  assert.equal(existsSync(cache), false);
});
