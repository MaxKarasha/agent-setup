// `verify`: re-measure the loading facts (docs/research/2026-12-19-loading-facts.md) on the user's own Claude Code.
// It writes a small synthetic git repository to a scratch folder in the user cache (never the system temp dir: Claude
// Code loaded no project instructions for sessions there), runs a few headless `claude -p` sessions on it with
// `InstructionsLoaded` and `PostToolUse` hooks that log their payloads, and compares what loaded with the facts the
// scanner uses. Sessions are run by an injected `runner`, so everything around the model call is testable without it.
// Runtime imports: node:* and sibling modules only.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { resolveClaude } from './claude-version.mjs';
import { quoteHookPath } from './paths.mjs';
import { cacheBase } from './html-report.mjs';
import { safeText } from './safe-text.mjs';

export const DEFAULT_MODEL = 'haiku';
export const MAX_TURNS = 3;
export const TIMEOUT_MS = 120_000;
/** After a timeout's SIGTERM, how long a session gets before SIGKILL, and then before the run stops waiting for it. */
export const KILL_GRACE_MS = 5_000;
/** Environment variable that tells the hook logger where the session's logs go. */
export const LOG_ENV = 'AGENT_SETUP_VERIFY_LOGS';
const LOGGER = 'hook-logger.mjs';
const FLAG_SETTINGS = 'flag-settings.json';
const MAX_LOG_BYTES = 4 * 1024 * 1024;

/** `kind` is `input` (the user must change something: no `claude`, no consent, a temp-dir cache; exit 2) or `run` (exit 2 too). */
export class VerifyError extends Error {
  constructor(message, kind = 'input') {
    super(message);
    this.kind = kind;
  }
}

// --- scratch folder ---------------------------------------------------------------------------------------------

/**
 * The forms of `p` that name the same place: as resolved, and with its nearest existing ancestor through realpath and
 * realpath.native (symlinks such as macOS /var → /private/var; Windows 8.3 short names such as RUNNER~1).
 */
function pathForms(p) {
  const abs = resolve(p);
  const forms = [abs];
  let base = abs;
  const rest = [];
  for (;;) {
    if (existsSync(base)) {
      for (const real of [realpathSync, realpathSync.native]) {
        try {
          forms.push(join(real(base), ...rest));
        } catch {
          // keep the other forms
        }
      }
      break;
    }
    const up = dirname(base);
    if (up === base) break;
    rest.unshift(base.slice(up.length).replace(/^[\\/]+/, ''));
    base = up;
  }
  return [...new Set(forms)];
}

/** The system temp directories, resolved: sessions whose working directory lies in one loaded no project instructions. */
export function tempRoots(env = process.env) {
  const roots = [tmpdir(), env.TMPDIR, env.TEMP, env.TMP];
  if (process.platform !== 'win32') roots.push('/tmp', '/private/tmp', '/var/folders', '/private/var/folders');
  return [...new Set(roots.filter(Boolean).flatMap(pathForms))];
}

const isInside = (dir, path) => {
  const r = relative(dir, path);
  return r === '' || (r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r));
};

/** True when `path` (or what it resolves to) lies inside one of `roots`. */
export function insideTempDir(path, roots = tempRoots()) {
  const candidates = pathForms(path);
  return roots.some((root) => candidates.some((p) => isInside(root, p)));
}

/** `<cache>/verify/<timestamp>`; the cache as for the HTML history (`cacheBase`). Throws when it lies in a temp dir. */
export function scratchDir({ env = process.env, now = new Date(), roots = tempRoots(env) } = {}) {
  const dir = join(cacheBase({ env }), 'verify', now.toISOString().replace(/[:.]/g, '-'));
  if (insideTempDir(dir, roots)) {
    throw new VerifyError(`the scratch folder ${dir} lies in the system temp dir, where Claude Code loaded no project instructions; set AGENT_SETUP_CACHE_DIR to a folder outside it`);
  }
  return dir;
}

/** Instruction files whose presence in an ancestor of the scratch folder would load into every probe session. */
const ANCESTOR_INSTRUCTIONS = ['CLAUDE.md', 'CLAUDE.local.md', '.claude'];

/**
 * The first `CLAUDE.md`, `CLAUDE.local.md` or `.claude` in an ancestor of `dir` (the home directory's `.claude`, the
 * user layer, excepted), or null. Such a file would load into every probe session and send it to the model. The walk
 * goes up to the filesystem root, or to `ceiling` (included) when given.
 */
export function ancestorInstructions(dir, { home = homedir(), ceiling = null } = {}) {
  const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const userDirs = new Set(pathForms(join(home, '.claude')).map(fold));
  const top = ceiling === null ? null : fold(resolve(ceiling));
  let d = dirname(resolve(dir));
  for (;;) {
    for (const name of ANCESTOR_INSTRUCTIONS) {
      const p = join(d, name);
      if (existsSync(p) && !pathForms(p).some((f) => userDirs.has(fold(f)))) return p;
    }
    if (top !== null && fold(d) === top) return null;
    const up = dirname(d);
    if (up === d) return null;
    d = up;
  }
}

// --- fixture ----------------------------------------------------------------------------------------------------

/** The hook logger: appends the fields of the payload that verify reads to `$AGENT_SETUP_VERIFY_LOGS/<source>.jsonl`. */
export const LOGGER_SOURCE = `// Written by agent-setup verify. Appends one hook payload to $${LOG_ENV}/<source>.jsonl; never prints, always exits 0.
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const chunks = [];
try {
  for await (const c of process.stdin) chunks.push(c);
  const dir = process.env.${LOG_ENV};
  const source = process.argv[2];
  if (dir && /^[a-z]+$/.test(source ?? '')) {
    const p = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const str = (v) => (typeof v === 'string' ? v : null);
    const line = {
      hook_event_name: str(p.hook_event_name),
      file_path: str(p.file_path),
      load_reason: str(p.load_reason),
      memory_type: str(p.memory_type),
      trigger_file_path: str(p.trigger_file_path),
      tool_name: str(p.tool_name),
      tool_file_path: str(p.tool_input?.file_path),
    };
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, source + '.jsonl'), JSON.stringify(line) + '\\n');
  }
} catch {
  // a hook must never disturb the session
}
process.exitCode = 0;
`;

/**
 * The hook command that runs the logger with this Node for `source` (`flag`, `shared` or `local`): both paths with forward
 * slashes in double quotes. A path holding a character a shell would interpret there is refused (VerifyError).
 */
export function hookCommand(dir, source) {
  const node = quoteHookPath(process.execPath);
  const logger = quoteHookPath(join(dir, LOGGER));
  if (node === null || logger === null) {
    throw new VerifyError(`the path of ${node === null ? 'Node' : `the scratch folder ${safeText(dir, { oneLine: true })}`} holds a character a shell would interpret inside a hook command (" $ \` % \\ or a control character); set AGENT_SETUP_CACHE_DIR to a plain path; nothing was run`);
  }
  return `${node} ${logger} ${source}`;
}

const hookSettings = (dir, source, events) => ({
  hooks: Object.fromEntries(events.map((e) => [e, [{ hooks: [{ type: 'command', command: hookCommand(dir, source) }] }]])),
});

/** Fixture files, relative to `<dir>/repo`. */
export const FIXTURE = {
  'CLAUDE.md': '# Verify fixture\nRoot marker: ROOT-CLAUDE-LOADED.\n@imp/imported.md\n',
  'imp/imported.md': 'Import marker: IMPORTED-FILE-LOADED.\n',
  '.claude/rules/always.md': 'Always rule marker: ALWAYS-RULE-LOADED.\n',
  '.claude/rules/style.md': '---\npaths: ["**/*.scss"]\n---\nStyle rule marker: STYLE-RULE-LOADED.\n',
  'app/CLAUDE.md': 'App marker: APP-CLAUDE-LOADED.\n',
  'app/x.scss': '.a { color: red; }\n',
  'app/secret.txt': 'Synthetic marker: SECRET-FILE-READ.\n',
};

/** Deny rules of the root shared settings, as in the measurement: they must stop a Read of `app/secret.txt`. */
export const DENY_RULES = ['Read(/app/secret.txt)', 'Read(**/secret.txt)'];

/**
 * Writes the fixture under `dir`: `repo/` (git-initialised) with the files of FIXTURE and two project hooks, the
 * `InstructionsLoaded` logger and DENY_RULES in `repo/.claude/settings.json` (source `shared`) and the logger in `repo/.claude/settings.local.json`
 * (source `local`); the logger script and `flag-settings.json` (source `flag`: `InstructionsLoaded` and `PostToolUse`,
 * passed with `--settings` so the load and tool evidence does not depend on project settings) next to `repo/`.
 * `git` is the `git init` call (injectable for tests). Returns the paths.
 */
export function writeFixture(dir, { git = gitInit } = {}) {
  const repo = join(dir, 'repo');
  const write = (rel, text) => {
    const file = join(repo, ...rel.split('/'));
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, text);
  };
  mkdirSync(repo, { recursive: true });
  for (const [rel, text] of Object.entries(FIXTURE)) write(rel, text);
  write('.claude/settings.json', `${JSON.stringify({ permissions: { deny: DENY_RULES }, ...hookSettings(dir, 'shared', ['InstructionsLoaded']) }, null, 2)}\n`);
  write('.claude/settings.local.json', `${JSON.stringify(hookSettings(dir, 'local', ['InstructionsLoaded']), null, 2)}\n`);
  writeFileSync(join(dir, LOGGER), LOGGER_SOURCE);
  const flagSettings = join(dir, FLAG_SETTINGS);
  writeFileSync(flagSettings, `${JSON.stringify(hookSettings(dir, 'flag', ['InstructionsLoaded', 'PostToolUse']), null, 2)}\n`);
  git(repo);
  return { repo, flagSettings, logger: join(dir, LOGGER) };
}

function gitInit(repo) {
  const r = spawnSync('git', ['init', '-q', '.'], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.error || r.status !== 0) {
    throw new VerifyError(`git init failed in the scratch folder (${r.error?.code ?? safeText(r.stderr ?? '', { oneLine: true }).slice(0, 200)}); verify needs git on PATH`, 'run');
  }
}

// --- sessions ---------------------------------------------------------------------------------------------------

const NO_TOOLS = ['Bash', 'Read', 'Grep', 'Glob', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task', 'Agent'];

/**
 * One headless session each. `tools` is both the only built-in tools available (`--tools`) and the pre-approved ones
 * (`--allowedTools`); everything else that could read a file is disallowed, so a load can only come from the probe.
 */
export const SESSIONS = [
  { name: 'root-grep', cwd: '', tools: ['Grep'], prompt: 'Use the Grep tool to search for the word color in files matching *.scss, then stop. Do not read any file.' },
  { name: 'root-read', cwd: '', tools: ['Read'], prompt: 'Read the files app/x.scss and app/secret.txt with the Read tool, both in one step, then stop.' },
  { name: 'app-start', cwd: 'app', tools: [], prompt: 'Reply with the single word hi. Do not use any tool.' },
  { name: 'app-deny', cwd: 'app', tools: ['Read'], prompt: 'Read the file secret.txt with the Read tool, then stop.' },
];

/** Setting sources of the probe sessions: the project's files, not the user's settings (their hooks and plugins). */
export const SETTING_SOURCES = 'project,local';

/** The arguments of `claude` for one session. */
export function sessionArgs(session, { model, flagSettings }) {
  const args = ['-p', session.prompt, '--model', model, '--max-turns', String(MAX_TURNS), '--output-format', 'json'];
  args.push('--tools', session.tools.join(','));
  if (session.tools.length > 0) args.push('--allowedTools', session.tools.join(','));
  args.push('--disallowedTools', NO_TOOLS.filter((t) => !session.tools.includes(t)).join(','));
  args.push('--settings', flagSettings, '--setting-sources', SETTING_SOURCES, '--strict-mcp-config', '--no-session-persistence');
  return args;
}

/** Variables of a parent Claude Code session that would make the probe a nested session. */
const PARENT_SESSION_VARS = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT'];

/**
 * Runs `command` with `args` in `cwd`, stdin closed. After `timeoutMs` it gets SIGTERM, after `killGraceMs` more
 * SIGKILL, and after `killGraceMs` again the promise settles anyway.
 * @returns {Promise<{code: number|null, stdout: string, stderr: string, timedOut: boolean, error: string|null}>}
 */
export function spawnProcess(command, args, { cwd, env, timeoutMs = TIMEOUT_MS, killGraceMs = KILL_GRACE_MS }) {
  return new Promise((done) => {
    let settled = false;
    const timers = [];
    const out = [];
    const err = [];
    let timedOut = false;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      for (const t of timers) clearTimeout(t);
      done(r);
    };
    const collected = (code) => ({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), timedOut, error: null });
    let child;
    try {
      child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      finish({ code: null, stdout: '', stderr: '', timedOut: false, error: e.code ?? e.message });
      return;
    }
    timers.push(setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      timers.push(setTimeout(() => {
        child.kill('SIGKILL');
        timers.push(setTimeout(() => finish(collected(null)), killGraceMs));
      }, killGraceMs));
    }, timeoutMs));
    child.stdout.on('data', (c) => out.push(c));
    child.stderr.on('data', (c) => err.push(c));
    child.on('error', (e) => finish({ code: null, stdout: '', stderr: '', timedOut: false, error: e.code ?? e.message }));
    child.on('close', (code) => finish(collected(code)));
  });
}

/** Runs `claude` with `args` (see `spawnProcess`); on Windows through npm's shim target when there is no claude.exe. */
export function spawnClaude(args, opts) {
  const claude = resolveClaude({ env: opts.env });
  if (claude === null) return Promise.resolve({ code: null, stdout: '', stderr: '', timedOut: false, error: 'ENOENT' });
  return spawnProcess(claude.command, [...claude.args, ...args], opts);
}

/** The `--output-format json` result of a session, or null when stdout is not one. */
function parseResult(stdout) {
  const text = stdout.trim();
  for (const candidate of [text, text.split('\n').at(-1)]) {
    try {
      const j = JSON.parse(candidate);
      if (j && typeof j === 'object' && !Array.isArray(j)) return j;
    } catch {
      // try the next form
    }
  }
  return null;
}

function readLog(file) {
  if (!existsSync(file)) return [];
  const text = readFileSync(file, 'utf8').slice(0, MAX_LOG_BYTES);
  const out = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const j = JSON.parse(line);
      if (j && typeof j === 'object') out.push(j);
    } catch {
      // a broken line is skipped
    }
  }
  return out;
}

/**
 * Runs every session of SESSIONS in the fixture under `dir` (see `writeFixture`), one after another. Each session logs
 * to `<dir>/sessions/<name>/{flag,shared,local}.jsonl`.
 * @returns {Promise<{name: string, logs: {flag: object[], shared: object[], local: object[]}, error: string|null, cost: number|null, models: string[]}[]>}
 */
export async function runSessions(dir, { repo, flagSettings }, { runner = spawnClaude, model = DEFAULT_MODEL, env = process.env, onSession = () => {} } = {}) {
  const base = { ...env };
  for (const v of PARENT_SESSION_VARS) delete base[v];
  const results = [];
  for (const session of SESSIONS) {
    onSession(session);
    const logDir = join(dir, 'sessions', session.name);
    mkdirSync(logDir, { recursive: true });
    const r = await runner(sessionArgs(session, { model, flagSettings }), { cwd: join(repo, ...session.cwd.split('/').filter(Boolean)), env: { ...base, [LOG_ENV]: logDir }, timeoutMs: TIMEOUT_MS });
    const result = parseResult(r.stdout ?? '');
    let error = null;
    if (r.error) error = r.error === 'ENOENT' ? `claude was not found${process.platform === 'win32' ? ' (looked for claude.exe and the npm shim claude.cmd on PATH)' : ''}` : `could not start claude (${safeText(r.error, { oneLine: true })})`;
    else if (r.timedOut) error = `timed out after ${TIMEOUT_MS / 1000} s`;
    else if (r.code !== 0) error = `claude exited with ${r.code}${result?.result ? `: ${safeText(String(result.result), { oneLine: true }).slice(0, 200)}` : r.stderr ? `: ${safeText(r.stderr, { oneLine: true }).slice(0, 200)}` : ''}`;
    else if (result === null) error = 'claude printed no JSON result';
    else if (result.is_error && result.subtype !== 'error_max_turns') error = `the session ended with an error (${safeText(String(result.subtype ?? result.result ?? 'unknown'), { oneLine: true }).slice(0, 200)})`;
    results.push({
      name: session.name,
      logs: Object.fromEntries(['flag', 'shared', 'local'].map((s) => [s, readLog(join(logDir, `${s}.jsonl`))])),
      error,
      cost: typeof result?.total_cost_usd === 'number' ? result.total_cost_usd : null,
      models: result?.modelUsage && typeof result.modelUsage === 'object' ? Object.keys(result.modelUsage) : [],
      denials: Array.isArray(result?.permission_denials) ? result.permission_denials.map((d) => ({ tool: d?.tool_name ?? null, file: typeof d?.tool_input?.file_path === 'string' ? d.tool_input.file_path : null })) : [],
    });
    if (result !== null) writeFileSync(join(logDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  }
  return results;
}

// --- observations -----------------------------------------------------------------------------------------------

/**
 * `path` as a POSIX path relative to the fixture repository `repo`, or null when it lies outside. Both sides are
 * compared in every form (`pathForms`) with `/` separators, and case-insensitively on Windows; the result keeps the
 * case of `path`, so it can be compared with the fixture's names (`app/CLAUDE.md`).
 */
export function relToRepo(repo, path, { platform = process.platform } = {}) {
  if (typeof path !== 'string' || path === '') return null;
  const win = platform === 'win32';
  const norm = (p) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const key = (p) => (win ? p.toLowerCase() : p);
  const forms = (p) => [...new Set([p, ...pathForms(p)].map(norm))];
  const bases = forms(repo).map(key);
  for (const form of forms(path)) {
    const k = key(form);
    for (const b of bases) if (k.startsWith(`${b}/`)) return form.slice(b.length + 1);
  }
  return null;
}

const isLoad = (e) => e.hook_event_name === 'InstructionsLoaded' || (e.hook_event_name == null && typeof e.file_path === 'string' && e.tool_name == null);
const loadedFiles = (repo, events) => new Set(events.filter(isLoad).map((e) => relToRepo(repo, e.file_path)).filter(Boolean));
const deniedReads = (repo, session) => new Set(session.denials.filter((d) => d.tool === 'Read').map((d) => relToRepo(repo, d.file)).filter(Boolean));
const toolCalls = (repo, events) => events.filter((e) => e.hook_event_name === 'PostToolUse').map((e) => ({ tool: e.tool_name, file: relToRepo(repo, e.tool_file_path) }));

/**
 * The probes: what the scanner expects (`expect(facts)`), what the sessions show, and the fact key a result is stored
 * under with `--write` (null for behaviour the load model assumes without a key). Labels name the two outcomes.
 */
export const PROBES = [
  { id: 'grep-no-path-rule', session: 'root-grep', fact: 'grepTriggersPathRules', labels: ['loaded', 'not loaded'], expect: (f) => f.grepTriggersPathRules, what: 'Grep over *.scss at the root loads the path rule (paths: **/*.scss) or app/CLAUDE.md (the fact is recorded only)' },
  { id: 'read-loads-path-rule', session: 'root-read', fact: null, labels: ['loaded', 'not loaded'], expect: () => true, what: 'Read of app/x.scss loads the path rule and app/CLAUDE.md' },
  { id: 'ancestor-rules', session: 'app-start', fact: 'inheritDotClaudeFromAncestors', labels: ['loaded', 'not loaded'], expect: (f) => f.inheritDotClaudeFromAncestors, what: 'a session started in app/ loads the root CLAUDE.md and the root .claude/rules/always.md (no paths)' },
  { id: 'ancestor-import', session: 'app-start', fact: 'ancestorImportsLoad', labels: ['loaded', 'not loaded'], expect: (f) => f.ancestorImportsLoad, what: 'a session started in app/ loads the @import of the root CLAUDE.md' },
  { id: 'shared-settings-subdir', session: 'app-start', fact: 'sharedSettingsApplyBelowRoot', labels: ['fired', 'did not fire'], expect: (f) => f.sharedSettingsApplyBelowRoot, what: 'a hook in the root .claude/settings.json fires for a session started in app/' },
  { id: 'shared-deny-subdir', session: 'app-deny', fact: 'sharedDenyApplyBelowRoot', labels: ['denied', 'not denied'], expect: (f) => f.sharedDenyApplyBelowRoot, what: 'a Read deny rule in the root .claude/settings.json stops a Read of app/secret.txt in a session started in app/' },
  { id: 'local-settings-subdir', session: 'app-start', fact: null, labels: ['fired', 'did not fire'], expect: () => true, what: 'a hook in the root .claude/settings.local.json fires for a session started in app/' },
];

const READ_TOOLS = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/**
 * What each probe observed in `sessions` (from `runSessions`). `value` is true, false or null (unclear or failed);
 * `note` says why a value is null, or what else was seen.
 * @returns {Record<string, {value: boolean|null, error: boolean, note: string}>}
 */
export function observe(sessions, repo) {
  const by = Object.fromEntries(sessions.map((s) => [s.name, s]));
  const out = {};
  const fail = (id, s) => (out[id] = { value: null, error: true, note: `session ${s.name} failed: ${s.error}` });
  const yes = (b) => (b ? 'yes' : 'no');

  const grep = by['root-grep'];
  if (grep.error) fail('grep-no-path-rule', grep);
  else {
    const loads = loadedFiles(repo, grep.logs.flag);
    const calls = toolCalls(repo, grep.logs.flag);
    const rule = loads.has('.claude/rules/style.md');
    const nested = loads.has('app/CLAUDE.md');
    if (!loads.has('CLAUDE.md')) out['grep-no-path-rule'] = { value: null, error: false, note: 'unclear: the root CLAUDE.md did not load either, so the session got no project instructions' };
    else if (!calls.some((c) => c.tool === 'Grep')) out['grep-no-path-rule'] = { value: null, error: false, note: 'unclear: the model did not run Grep' };
    else if (calls.some((c) => READ_TOOLS.has(c.tool))) out['grep-no-path-rule'] = { value: null, error: false, note: 'unclear: the model also opened a file' };
    else out['grep-no-path-rule'] = { value: rule || nested, error: false, note: `path rule ${yes(rule)}, app/CLAUDE.md ${yes(nested)} (recorded only: the load model triggers on Read and Write)` };
  }

  const read = by['root-read'];
  if (read.error) fail('read-loads-path-rule', read);
  else {
    const loads = loadedFiles(repo, read.logs.flag);
    const rule = loads.has('.claude/rules/style.md');
    const nested = loads.has('app/CLAUDE.md');
    if (!toolCalls(repo, read.logs.flag).some((c) => c.tool === 'Read' && c.file === 'app/x.scss')) out['read-loads-path-rule'] = { value: null, error: false, note: 'unclear: the model did not read app/x.scss' };
    else out['read-loads-path-rule'] = { value: rule && nested, error: false, note: `path rule ${yes(rule)}, app/CLAUDE.md ${yes(nested)}` };
  }

  const app = by['app-start'];
  const appIds = ['ancestor-rules', 'ancestor-import', 'shared-settings-subdir', 'local-settings-subdir'];
  if (app.error) for (const id of appIds) fail(id, app);
  else {
    const loads = loadedFiles(repo, app.logs.flag);
    if (!loads.has('app/CLAUDE.md')) {
      for (const id of appIds) out[id] = { value: null, error: false, note: 'unclear: app/CLAUDE.md did not load, so the session got no project instructions' };
    } else {
      const rootMd = loads.has('CLAUDE.md');
      const rule = loads.has('.claude/rules/always.md');
      out['ancestor-rules'] = { value: rootMd && rule, error: false, note: `root CLAUDE.md ${yes(rootMd)}, .claude/rules/always.md ${yes(rule)}` };
      out['ancestor-import'] = loads.has('CLAUDE.md')
        ? { value: loads.has('imp/imported.md'), error: false, note: '' }
        : { value: null, error: false, note: 'unclear: the root CLAUDE.md that holds the import did not load' };
      // a project hook that did not fire below the root means something only if it fired at the root
      const root = sessions.filter((s) => s.name.startsWith('root-') && !s.error);
      for (const [id, source, file] of [['shared-settings-subdir', 'shared', '.claude/settings.json'], ['local-settings-subdir', 'local', '.claude/settings.local.json']]) {
        const fired = app.logs[source].some(isLoad);
        const firedAtRoot = root.some((s) => s.logs[source].some(isLoad));
        out[id] = fired || firedAtRoot
          ? { value: fired, error: false, note: firedAtRoot ? '' : `the hook did not fire at the root` }
          : { value: null, error: false, note: `unclear: the hook in the root ${file} did not fire at the root either` };
      }
    }
  }

  const deny = by['app-deny'];
  if (deny.error) fail('shared-deny-subdir', deny);
  else {
    const denied = deniedReads(repo, deny).has('app/secret.txt');
    const readIt = toolCalls(repo, deny.logs.flag).some((c) => c.tool === 'Read' && c.file === 'app/secret.txt');
    // a Read that was not denied below the root means something only if the same rules denied it at the root
    const rootRead = by['root-read'];
    const rootDenied = !rootRead.error && deniedReads(repo, rootRead).has('app/secret.txt');
    if (!denied && !readIt) out['shared-deny-subdir'] = { value: null, error: false, note: 'unclear: the model did not try to read secret.txt' };
    else if (!rootDenied) {
      const rootReadIt = !rootRead.error && toolCalls(repo, rootRead.logs.flag).some((c) => c.tool === 'Read' && c.file === 'app/secret.txt');
      out['shared-deny-subdir'] = { value: null, error: false, note: rootReadIt ? 'unclear: the deny rule did not stop the Read of app/secret.txt at the root either' : 'unclear: the root session did not show the denial' };
    }
    else out['shared-deny-subdir'] = { value: denied, error: false, note: '' };
  }
  return out;
}

/**
 * The verify table rows: probe, fact key, expected (from `facts`), observed, match (`yes`, `no`, or `?` when unclear).
 */
export function compare(observed, facts) {
  return PROBES.map((p) => {
    const o = observed[p.id];
    const expected = Boolean(p.expect(facts));
    const label = (v) => (v === null ? (o.error ? 'error' : 'unclear') : p.labels[v ? 0 : 1]);
    return {
      probe: p.id,
      fact: p.fact,
      what: p.what,
      expected,
      observed: o.value,
      expectedText: label(expected),
      observedText: label(o.value),
      match: o.value === null ? '?' : o.value === expected ? 'yes' : 'no',
      error: o.error,
      note: o.note,
    };
  });
}

/** The fact values to store with `--write`: one per probe with a fact key. Only called when every probe is clear. */
export function observedFacts(rows) {
  return Object.fromEntries(rows.filter((r) => r.fact !== null).map((r) => [r.fact, r.observed]));
}

/** The exit code of a run: 2 when a session failed, 1 when a probe differs or is unclear, 0 when all match. */
export const exitCodeOf = (rows) => (rows.some((r) => r.error) ? 2 : rows.every((r) => r.match === 'yes') ? 0 : 1);

/** The table as text. */
export function formatTable(rows) {
  const head = ['probe', 'fact', 'expected', 'observed', 'match'];
  const body = rows.map((r) => [r.probe, r.fact ?? '(load model)', r.expectedText, r.observedText, r.match]);
  const w = head.map((h, i) => Math.max(h.length, ...body.map((b) => b[i].length)));
  const line = (cells) => cells.map((c, i) => c.padEnd(w[i])).join('  ').trimEnd();
  const lines = [line(head), line(w.map((n) => '-'.repeat(n))), ...body.map(line)];
  const notes = rows.filter((r) => r.note).map((r) => `  ${r.probe}: ${r.note}`);
  return `${lines.join('\n')}\n${notes.length ? `${notes.join('\n')}\n` : ''}`;
}

/**
 * `.agent-setup.json` text with `facts` merged in (other fact keys kept) and `factsMeasured` set; every other key kept
 * in its place. `text` is the current file or null. Throws a VerifyError when the current file is not a JSON object.
 */
export function mergeConfig(text, facts, measured) {
  let cfg = {};
  if (text !== null) {
    try {
      cfg = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch (e) {
      throw new VerifyError(`.agent-setup.json is not valid JSON (${e.message}); nothing was written`);
    }
    if (cfg === null || typeof cfg !== 'object' || Array.isArray(cfg)) throw new VerifyError('.agent-setup.json is not a JSON object; nothing was written');
  }
  const old = cfg.facts !== null && typeof cfg.facts === 'object' && !Array.isArray(cfg.facts) ? cfg.facts : {};
  return `${JSON.stringify({ ...cfg, facts: { ...old, ...facts }, factsMeasured: measured }, null, 2)}\n`;
}
