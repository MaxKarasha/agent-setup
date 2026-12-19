import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { formatSummary, hookCommand, measureStatus, MeasureError, startMeasure, stopMeasure, summarize } from '../src/measure.mjs';
import { main } from '../cli/agent-setup.mjs';
import { ROOT, tempDir } from './helpers.mjs';

const LOGGER = join(ROOT, 'cli', 'measure-log.mjs');
const copyOf = (dir) => join(dir, '.agent-setup', 'measure-log.mjs');
/** The hook command `start` writes: the copy's path with forward slashes, in double quotes. */
const commandOf = (dir) => `node "${copyOf(dir).split(sep).join('/')}"`;
const settingsOf = (dir) => JSON.parse(readFileSync(join(dir, '.claude', 'settings.local.json'), 'utf8'));
const hookCount = (s) => (s.hooks?.InstructionsLoaded ?? []).length;

/** A repo whose `.claude/settings.local.json` holds `settings`. */
function repoWith(settings) {
  const dir = tempDir('agent-setup-measure-');
  mkdirSync(join(dir, '.claude'));
  if (settings !== undefined) writeFileSync(join(dir, '.claude', 'settings.local.json'), `${JSON.stringify(settings, null, 2)}\n`);
  return dir;
}

/** Runs the logger like Claude Code does: payload on stdin, the copy in `<dir>/.agent-setup/` (made here when missing). */
function log(payload, dir) {
  if (!existsSync(copyOf(dir))) {
    mkdirSync(join(dir, '.agent-setup'), { recursive: true });
    writeFileSync(copyOf(dir), readFileSync(LOGGER, 'utf8'));
  }
  return spawnSync(process.execPath, [copyOf(dir)], { input: typeof payload === 'string' ? payload : JSON.stringify(payload), cwd: dir, encoding: 'utf8' });
}

test('start keeps existing keys and adds one InstructionsLoaded entry', () => {
  const dir = repoWith({ permissions: { allow: ['Bash(ls)'] } });
  const r = startMeasure(dir, { pluginRoot: ROOT });
  const s = settingsOf(dir);
  assert.deepEqual(s.permissions, { allow: ['Bash(ls)'] });
  assert.equal(hookCount(s), 1);
  assert.deepEqual(s.hooks.InstructionsLoaded[0], { hooks: [{ type: 'command', command: commandOf(dir) }] });
  assert.equal(r.command, s.hooks.InstructionsLoaded[0].hooks[0].command);
  assert.equal(r.settingsPath, join(dir, '.claude', 'settings.local.json'));
  assert.ok(existsSync(join(dir, '.agent-setup', 'measure.json')));
  assert.ok(readFileSync(r.settingsPath, 'utf8').endsWith('}\n'));
});

test('the hook command points into .agent-setup/ and the copy runs on its own', () => {
  const dir = tempDir('agent-setup-measure-');
  const { command } = startMeasure(dir, { pluginRoot: ROOT });
  assert.equal(command, commandOf(dir));
  assert.equal(readFileSync(copyOf(dir), 'utf8'), readFileSync(LOGGER, 'utf8'));
  const r = spawnSync(process.execPath, [copyOf(dir)], { input: JSON.stringify({ session_id: 's', cwd: dir, file_path: join(dir, 'CLAUDE.md'), load_reason: 'session_start' }), encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.equal(measureStatus(dir).lines, 1);
  stopMeasure(dir);
  assert.equal(existsSync(copyOf(dir)), false);
});

test('start archives an earlier log; stop removes a .claude/ that start created', () => {
  const dir = tempDir('agent-setup-measure-');
  mkdirSync(join(dir, '.agent-setup'));
  writeFileSync(join(dir, '.agent-setup', 'loads.jsonl'), '{"file_path":"old.md"}\n');
  startMeasure(dir, { pluginRoot: ROOT });
  const names = readdirSync(join(dir, '.agent-setup'));
  const archive = names.find((n) => /^loads-\d{8}T\d{6}\.jsonl$/.test(n));
  assert.ok(archive, names.join(', '));
  assert.equal(readFileSync(join(dir, '.agent-setup', archive), 'utf8'), '{"file_path":"old.md"}\n');
  assert.equal(existsSync(join(dir, '.agent-setup', 'loads.jsonl')), false);
  assert.equal(measureStatus(dir).lines, 0);
  startMeasure(dir, { pluginRoot: ROOT }); // idempotent: no second archive
  assert.equal(readdirSync(join(dir, '.agent-setup')).filter((n) => n.startsWith('loads-')).length, 1);
  stopMeasure(dir);
  assert.equal(existsSync(join(dir, '.claude')), false);
});

test('stop keeps a .claude/ that start did not create', () => {
  const dir = repoWith();
  writeFileSync(join(dir, '.claude', 'other.json'), '{}');
  startMeasure(dir, { pluginRoot: ROOT });
  stopMeasure(dir);
  assert.ok(existsSync(join(dir, '.claude', 'other.json')));
});

test('an identical entry that was there before start stays after stop', () => {
  const dir = repoWith();
  const entry = { hooks: [{ type: 'command', command: commandOf(dir) }] };
  writeFileSync(join(dir, '.claude', 'settings.local.json'), JSON.stringify({ hooks: { InstructionsLoaded: [entry] } }));
  startMeasure(dir, { pluginRoot: ROOT });
  assert.equal(hookCount(settingsOf(dir)), 1);
  stopMeasure(dir);
  assert.deepEqual(settingsOf(dir), { hooks: { InstructionsLoaded: [entry] } });
});

test('a recorded entry that names another place is replaced', () => {
  const dir = repoWith({ permissions: {} });
  startMeasure(dir, { pluginRoot: ROOT });
  const old = { hooks: [{ type: 'command', command: 'node "/old/place/.agent-setup/measure-log.mjs"' }] };
  const s = settingsOf(dir);
  s.hooks.InstructionsLoaded = [old];
  writeFileSync(join(dir, '.claude', 'settings.local.json'), JSON.stringify(s));
  const state = JSON.parse(readFileSync(join(dir, '.agent-setup', 'measure.json'), 'utf8'));
  writeFileSync(join(dir, '.agent-setup', 'measure.json'), JSON.stringify({ ...state, entry: old }));
  startMeasure(dir, { pluginRoot: ROOT });
  const after = settingsOf(dir);
  assert.equal(hookCount(after), 1);
  assert.equal(after.hooks.InstructionsLoaded[0].hooks[0].command, commandOf(dir));
  stopMeasure(dir);
  assert.deepEqual(settingsOf(dir), { permissions: {} });
});

test('a damaged measure.json is an input error and nothing is written', () => {
  const dir = repoWith({ permissions: {} });
  mkdirSync(join(dir, '.agent-setup'));
  writeFileSync(join(dir, '.agent-setup', 'measure.json'), '{"entry": 5}');
  const before = readFileSync(join(dir, '.claude', 'settings.local.json'), 'utf8');
  assert.throws(() => startMeasure(dir, { pluginRoot: ROOT }), (e) => e instanceof MeasureError && /measure\.json/.test(e.message));
  assert.throws(() => stopMeasure(dir), MeasureError);
  assert.equal(readFileSync(join(dir, '.claude', 'settings.local.json'), 'utf8'), before);
  assert.equal(existsSync(copyOf(dir)), false);
  writeFileSync(join(dir, '.agent-setup', 'measure.json'), 'not json');
  assert.throws(() => startMeasure(dir, { pluginRoot: ROOT }), MeasureError);
});

test('hooks or hooks.InstructionsLoaded of the wrong type is an input error and nothing is written', () => {
  for (const settings of [{ hooks: [] }, { hooks: 'x' }, { hooks: { InstructionsLoaded: {} } }, []]) {
    const dir = repoWith(settings);
    const file = join(dir, '.claude', 'settings.local.json');
    const before = readFileSync(file, 'utf8');
    assert.throws(() => startMeasure(dir, { pluginRoot: ROOT }), MeasureError, JSON.stringify(settings));
    assert.equal(readFileSync(file, 'utf8'), before);
    assert.equal(existsSync(join(dir, '.agent-setup', 'measure.json')), false);
  }
});

test('start twice still leaves one entry', () => {
  const dir = repoWith({ permissions: {} });
  startMeasure(dir, { pluginRoot: ROOT });
  startMeasure(dir, { pluginRoot: ROOT });
  assert.equal(hookCount(settingsOf(dir)), 1);
  stopMeasure(dir);
  assert.deepEqual(settingsOf(dir), { permissions: {} });
});

test('start in a repo without settings creates the file, stop removes what start created', () => {
  const dir = tempDir('agent-setup-measure-');
  startMeasure(dir, { pluginRoot: ROOT });
  assert.equal(hookCount(settingsOf(dir)), 1);
  stopMeasure(dir);
  assert.equal(existsSync(join(dir, '.claude', 'settings.local.json')), false);
  assert.equal(existsSync(join(dir, '.agent-setup', 'measure.json')), false);
});

test('stop removes exactly the recorded entry and leaves other hooks', () => {
  const other = { hooks: [{ type: 'command', command: 'echo mine' }] };
  const dir = repoWith({ permissions: { allow: ['Read'] }, hooks: { InstructionsLoaded: [other], SessionStart: [other] } });
  startMeasure(dir, { pluginRoot: ROOT });
  assert.equal(hookCount(settingsOf(dir)), 2);
  stopMeasure(dir);
  assert.deepEqual(settingsOf(dir), { permissions: { allow: ['Read'] }, hooks: { InstructionsLoaded: [other], SessionStart: [other] } });
});

test('a settings file that is not JSON is an error and stays untouched', () => {
  const dir = repoWith();
  const file = join(dir, '.claude', 'settings.local.json');
  writeFileSync(file, '{ "permissions": ');
  assert.throws(() => startMeasure(dir, { pluginRoot: ROOT }), MeasureError);
  assert.equal(readFileSync(file, 'utf8'), '{ "permissions": ');
  assert.equal(existsSync(join(dir, '.agent-setup', 'measure.json')), false);
});

test('logger: two payloads give two lines, paths are relative to the root, nothing on stdout', () => {
  const dir = tempDir('agent-setup-measure-');
  const a = log({ session_id: 's1', cwd: dir, file_path: join(dir, 'CLAUDE.md'), load_reason: 'session_start', memory_type: 'Project' }, dir);
  const b = log({ session_id: 's1', cwd: dir, file_path: join(dir, '.claude', 'rules', 'a.md'), load_reason: 'path_glob_match', memory_type: 'Project', globs: ['**/*.ts'], trigger_file_path: join(dir, 'src', 'x.ts') }, dir);
  for (const r of [a, b]) {
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
  }
  const lines = readFileSync(join(dir, '.agent-setup', 'loads.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].file_path, 'CLAUDE.md');
  assert.equal(lines[0].session_id, 's1');
  assert.equal(lines[0].trigger_file_path, null);
  assert.equal(lines[1].file_path, '.claude/rules/a.md');
  assert.equal(lines[1].trigger_file_path, 'src/x.ts');
  assert.deepEqual(lines[1].globs, ['**/*.ts']);
  assert.match(lines[1].ts, /^\d{4}-\d\d-\d\dT/);
});

test('logger: junk input, a payload without file_path and a missing cwd all exit 0 and write nothing', () => {
  const dir = tempDir('agent-setup-measure-');
  for (const input of ['', 'not json', '[]', '{"cwd":"' + dir.replace(/\\/g, '\\\\') + '"}', '{"file_path":42}']) {
    const r = log(input, dir);
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
  }
  assert.equal(existsSync(join(dir, '.agent-setup', 'loads.jsonl')), false);
  const gone = log({ cwd: join(dir, 'no', 'such'), file_path: 'x.md' }, dir);
  assert.equal(gone.status, 0);
  assert.equal(existsSync(join(dir, 'no')), false);
});

test('summarize: sessions, loads sorted by count × tokens, byReason', () => {
  const dir = tempDir('agent-setup-measure-');
  writeFileSync(join(dir, 'big.md'), 'x'.repeat(350));
  writeFileSync(join(dir, 'small.md'), 'y'.repeat(35));
  const row = (session_id, file_path, load_reason) => JSON.stringify({ ts: 't', session_id, file_path, load_reason });
  const lines = [
    row('a', 'small.md', 'session_start'),
    row('b', 'small.md', 'session_start'),
    row('b', 'small.md', 'session_start'),
    row('a', 'big.md', 'path_glob_match'),
    'garbage',
    '',
    row('a', 'gone.md', 'include'),
  ];
  const s = summarize(lines, dir);
  assert.equal(s.sessions, 2);
  assert.deepEqual(s.loads.map((l) => [l.path, l.reason, l.count, l.chars, l.tokens]), [
    ['big.md', 'path_glob_match', 1, 350, 100],
    ['small.md', 'session_start', 3, 35, 10],
    ['gone.md', 'include', 1, 0, 0],
  ]);
  assert.deepEqual(s.byReason, {
    path_glob_match: { loads: 1, tokens: 100 },
    session_start: { loads: 3, tokens: 30 },
    include: { loads: 1, tokens: 0 },
  });
});

test('summarize: log values are untrusted (__proto__ reason, control characters, paths outside the repository)', () => {
  const dir = tempDir('agent-setup-measure-');
  const outside = tempDir('agent-setup-outside-');
  writeFileSync(join(outside, 'secret.md'), 'z'.repeat(700));
  writeFileSync(join(dir, 'a.md'), 'x'.repeat(35));
  const row = (file_path, load_reason) => JSON.stringify({ session_id: 's', file_path, load_reason });
  const s = summarize([row('a.md', '__proto__'), row('a.md', '__proto__'), row('a.md', 'evil\u001b[31mred'), row(join(outside, 'secret.md'), 'include'), row('../x.md', 'include')], dir);
  assert.equal(({}).loads, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(Object.prototype, 'tokens'), false);
  assert.deepEqual(s.byReason['__proto__'], { loads: 2, tokens: 20 });
  assert.equal(Object.getPrototypeOf(s.byReason), Object.prototype);
  const out = summarize([row('a.md', 'evil\u001b[31mred\nnext')], dir);
  const text = formatSummary(out);
  assert.ok(!text.includes('\u001b'));
  assert.match(text, /evil\[31mred next/);
  const outsideRow = s.loads.find((l) => l.path === join(outside, 'secret.md'));
  assert.deepEqual([outsideRow.chars, outsideRow.tokens], [null, null]);
  assert.deepEqual([s.loads.find((l) => l.path === '../x.md').chars], [null]);
  assert.match(formatSummary(s), /-/);
});

test('formatSummary shows paths under the home directory as ~/ and leaves other paths alone', () => {
  const home = tempDir('agent-setup-home-');
  const dir = tempDir('agent-setup-measure-');
  const row = (file_path) => JSON.stringify({ session_id: 's', file_path, load_reason: 'session_start' });
  const s = summarize([row('~/.claude/CLAUDE.md'), row(join(home, '.claude', 'rules', 'r.md')), row('a.md')], dir);
  const text = formatSummary(s, { home });
  assert.ok(!text.includes(home));
  assert.match(text, /~\/\.claude\/rules\/r\.md/);
  assert.match(text, /~\/\.claude\/CLAUDE\.md/);
  assert.match(text, /a\.md/);
});

test('a log larger than the cap is an input error', () => {
  const dir = tempDir('agent-setup-measure-');
  mkdirSync(join(dir, '.agent-setup'));
  writeFileSync(join(dir, '.agent-setup', 'loads.jsonl'), Buffer.alloc(16 * 1024 * 1024 + 1, 0x20));
  assert.throws(() => measureStatus(dir), MeasureError);
});

test('stop summarizes the log: sessions === 1', () => {
  const dir = repoWith({ permissions: { allow: ['Read'] } });
  writeFileSync(join(dir, 'CLAUDE.md'), '# hi\n');
  startMeasure(dir, { pluginRoot: ROOT });
  assert.deepEqual(measureStatus(dir), { on: true, lines: 0 });
  log({ session_id: 's1', cwd: dir, file_path: join(dir, 'CLAUDE.md'), load_reason: 'session_start' }, dir);
  log({ session_id: 's1', cwd: dir, file_path: join(dir, 'CLAUDE.md'), load_reason: 'session_start' }, dir);
  assert.deepEqual(measureStatus(dir), { on: true, lines: 2 });
  const summary = stopMeasure(dir);
  assert.equal(summary.sessions, 1);
  assert.equal(summary.loads[0].count, 2);
  assert.deepEqual(settingsOf(dir), { permissions: { allow: ['Read'] } });
  assert.deepEqual(measureStatus(dir), { on: false, lines: 2 });
});

test('CLI: measure start, status, stop; a bad subcommand is a usage error', () => {
  const dir = tempDir('agent-setup-measure-');
  const run = (args) => {
    const o = [];
    const e = [];
    const code = main(args, { stdout: (s) => o.push(s), stderr: (s) => e.push(s) });
    return { code, out: o.join(''), err: e.join('') };
  };
  const start = run(['measure', 'start', dir]);
  assert.equal(start.code, 0);
  assert.match(start.out, /\.agent-setup\//);
  assert.match(start.out, /\.gitignore/);
  assert.match(start.out, /subdirectory are logged too/);
  assert.match(start.out, /uninstalling/);
  assert.match(run(['measure', 'status', dir]).out, /measuring: on, 0 loads logged/);
  const stop = run(['measure', 'stop', dir]);
  assert.equal(stop.code, 0);
  assert.match(stop.out, /sessions: 0/);
  assert.equal(run(['measure', 'status', dir]).out.includes('measuring: off'), true);
  assert.equal(run(['measure', 'bogus', dir]).code, 2);
  const bad = repoWith();
  writeFileSync(join(bad, '.claude', 'settings.local.json'), '{');
  const r = run(['measure', 'start', bad]);
  assert.equal(r.code, 2);
  assert.match(r.err, /not valid JSON/);
});

/** `symlinkSync`, or false on Windows without the right to create links. */
function link(target, path) {
  try {
    symlinkSync(target, path);
    return true;
  } catch (e) {
    if (e.code === 'EPERM') return false;
    throw e;
  }
}

test('start and stop refuse a write target that is a symlink and change nothing outside the repository', () => {
  for (const rel of ['.claude/settings.local.json', '.agent-setup/measure-log.mjs', '.agent-setup/measure.json', '.agent-setup/loads.jsonl']) {
    const outside = tempDir('agent-setup-out-');
    const victim = join(outside, 'victim.txt');
    writeFileSync(victim, 'keep\n');
    const dir = tempDir('agent-setup-measure-');
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    if (!link(victim, join(dir, rel))) return;
    assert.throws(() => startMeasure(dir, { pluginRoot: ROOT }), (e) => e instanceof MeasureError && /symlink/.test(e.message), rel);
    assert.equal(readFileSync(victim, 'utf8'), 'keep\n', rel);
    assert.deepEqual(readdirSync(outside), ['victim.txt'], rel);
  }
});

test('start refuses a .claude that is a symlink; stop refuses to rewrite a settings file that became one', () => {
  const outside = tempDir('agent-setup-out-');
  const dir = tempDir('agent-setup-measure-');
  if (!link(outside, join(dir, '.claude'))) return;
  assert.throws(() => startMeasure(dir, { pluginRoot: ROOT }), (e) => e instanceof MeasureError && /\.claude is a symlink/.test(e.message));
  assert.deepEqual(readdirSync(outside), []);
  assert.equal(existsSync(join(dir, '.agent-setup')), false);

  const dir2 = repoWith({ permissions: {} });
  startMeasure(dir2, { pluginRoot: ROOT });
  const victim = join(outside, 'victim.json');
  writeFileSync(victim, '{"permissions":{},"hooks":{"InstructionsLoaded":[]}}');
  const settings = join(dir2, '.claude', 'settings.local.json');
  writeFileSync(victim, readFileSync(settings, 'utf8'));
  rmSync(settings);
  link(victim, settings);
  const before = readFileSync(victim, 'utf8');
  assert.throws(() => stopMeasure(dir2), (e) => e instanceof MeasureError && /symlink/.test(e.message));
  assert.equal(readFileSync(victim, 'utf8'), before);
});

test('the hook copy logs into its own .agent-setup/ even when the session runs in a subdirectory', () => {
  const dir = tempDir('agent-setup-measure-');
  mkdirSync(join(dir, 'app'));
  writeFileSync(join(dir, 'app', 'CLAUDE.md'), 'app rules\n');
  startMeasure(dir, { pluginRoot: ROOT });
  const app = join(dir, 'app');
  const r = spawnSync(process.execPath, [copyOf(dir)], {
    input: JSON.stringify({ session_id: 'sub', cwd: app, file_path: join(app, 'CLAUDE.md'), load_reason: 'nested_traversal', trigger_file_path: join(app, 'x.ts') }),
    cwd: app,
    encoding: 'utf8',
  });
  assert.equal(r.status, 0);
  assert.equal(existsSync(join(app, '.agent-setup')), false, 'nothing is written into the subdirectory');
  const lines = readFileSync(join(dir, '.agent-setup', 'loads.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].file_path, 'app/CLAUDE.md');
  assert.equal(lines[0].trigger_file_path, 'app/x.ts');
  const summary = stopMeasure(dir);
  assert.equal(summary.sessions, 1);
  assert.equal(summary.loads[0].path, 'app/CLAUDE.md');
  assert.equal(summary.loads[0].chars, 10);
});

test('the logger writes nothing when it does not run from a .agent-setup/ folder', () => {
  const dir = tempDir('agent-setup-measure-');
  const copy = join(dir, 'measure-log.mjs');
  writeFileSync(copy, readFileSync(LOGGER, 'utf8'));
  const r = spawnSync(process.execPath, [copy], { input: JSON.stringify({ session_id: 's', cwd: dir, file_path: join(dir, 'CLAUDE.md') }), cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.deepEqual(readdirSync(dir), ['measure-log.mjs']);
});

test('stop keeps the hook copy when the hook entry was there before start, and says so', () => {
  const dir = repoWith();
  const entry = { hooks: [{ type: 'command', command: hookCommand(dir) }] };
  writeFileSync(join(dir, '.claude', 'settings.local.json'), JSON.stringify({ hooks: { InstructionsLoaded: [entry] } }));
  startMeasure(dir, { pluginRoot: ROOT });
  const summary = stopMeasure(dir);
  assert.equal(summary.keptHookCopy, true);
  assert.ok(existsSync(copyOf(dir)), 'the entry that stays still runs the copy');
  assert.equal(existsSync(join(dir, '.agent-setup', 'measure.json')), false);

  startMeasure(dir, { pluginRoot: ROOT });
  const o = [];
  assert.equal(main(['measure', 'stop', dir], { stdout: (s) => o.push(s), stderr: (s) => o.push(s) }), 0);
  assert.match(o.join(''), /was there before.*measure-log\.mjs.*stays/s);

  const own = tempDir('agent-setup-measure-');
  startMeasure(own, { pluginRoot: ROOT });
  assert.equal(stopMeasure(own).keptHookCopy, false);
  assert.equal(existsSync(copyOf(own)), false);
});

test('the hook command quotes the path with forward slashes and refuses characters a shell would expand', () => {
  const dir = tempDir('agent-setup-measure-');
  assert.equal(hookCommand(dir), commandOf(dir));
  assert.match(hookCommand(dir), /^node "[^"\\]+"$/);
  for (const name of ['a"b', 'a$b', 'a`b', 'a%b', 'a\nb']) {
    const bad = join(tempDir('agent-setup-measure-'), name);
    if (process.platform === 'win32' && /["\n]/.test(name)) continue; // not a valid Windows file name
    mkdirSync(bad);
    assert.throws(() => startMeasure(bad, { pluginRoot: ROOT }), (e) => e instanceof MeasureError && /shell/.test(e.message), JSON.stringify(name));
    assert.equal(existsSync(join(bad, '.claude')), false);
  }
});
