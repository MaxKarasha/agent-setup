// `measure`: log which instruction files a real session loads (the InstructionsLoaded hook), then summarize the log.
// The only writes into the target repository this tool makes are `.claude/settings.local.json` (one hook entry) and
// `.agent-setup/measure.json` (what was added), and only on an explicit `measure start` or `measure stop`; the hook
// itself (the copy of `cli/measure-log.mjs` in `.agent-setup/`) appends to `.agent-setup/loads.jsonl`. No write goes
// through a symlink: a repository that ships one of these paths as a link is refused before anything changes. Counts and files are `measured`; token numbers
// are `estimated` from the file as it is now. Runtime imports: node:* and sibling modules only.
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { BackupError, guardWorkDir } from './backup.mjs';
import { readText } from './files.mjs';
import { quoteHookPath } from './paths.mjs';
import { safeText } from './safe-text.mjs';
import { charCount, estimateTokens } from './tokens.mjs';

export const WORK_DIR = '.agent-setup';
export const LOG_FILE = `${WORK_DIR}/loads.jsonl`;
export const STATE_FILE = `${WORK_DIR}/measure.json`;
/** The hook script, copied into the repository so the hook does not depend on where the plugin or npx cache lives. */
export const HOOK_COPY = `${WORK_DIR}/measure-log.mjs`;
/** Largest `loads.jsonl` that is read. */
export const MAX_LOG_BYTES = 16 * 1024 * 1024;
export const SETTINGS_FILE = '.claude/settings.local.json';
const EVENT = 'InstructionsLoaded';

/** The user's input cannot be used (settings that are not JSON, a damaged state file). The CLI exits with 2. */
export class MeasureError extends Error {}

/** Refuses to write through a `.agent-setup` that is a symlink or not a directory inside the root. */
function guardWork(root) {
  try {
    guardWorkDir(root);
  } catch (e) {
    if (e instanceof BackupError) throw new MeasureError(`${e.message}; nothing was changed`);
    throw e;
  }
}

/**
 * Refuses (MeasureError) when `.claude` is anything but a real directory, or when a file `measure` writes, renames or
 * reads is a symlink: a link shipped with the repository would send the write to its target outside the repository.
 */
function guardTargets(root) {
  const kind = (rel) => {
    try {
      const st = lstatSync(join(root, ...rel.split('/')));
      return st.isSymbolicLink() ? 'link' : st.isDirectory() ? 'dir' : 'file';
    } catch (e) {
      if (e.code === 'ENOENT') return 'none';
      throw new MeasureError(`cannot check ${rel} (${e.code ?? 'error'}); nothing was changed`);
    }
  };
  const claude = kind('.claude');
  if (claude === 'link') throw new MeasureError('.claude is a symlink; measure does not write through it. Replace it with a directory; nothing was changed');
  if (claude === 'file') throw new MeasureError('.claude is not a directory; nothing was changed');
  for (const rel of [SETTINGS_FILE, HOOK_COPY, STATE_FILE, LOG_FILE]) {
    const k = kind(rel);
    if (k === 'link') throw new MeasureError(`${rel} is a symlink; measure does not write through it. Remove it; nothing was changed`);
    if (k === 'dir') throw new MeasureError(`${rel} is a directory; nothing was changed`);
  }
}

/**
 * `node "<root>/.agent-setup/measure-log.mjs"` (forward slashes on every platform): the hook runs the copy `start` makes
 * in the repository. A root whose path holds a character a shell expands inside double quotes is refused.
 */
export function hookCommand(root) {
  const path = quoteHookPath(join(resolve(root), HOOK_COPY));
  if (path === null) throw new MeasureError(`the path of the repository holds a character a shell would interpret inside the hook command (" $ \` % \\ or a control character); move the repository to a plain path; nothing was changed`);
  return `node ${path}`;
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function readJsonFile(path, what) {
  let text;
  try {
    text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new MeasureError(`cannot read ${what} (${e.code ?? 'unreadable'})`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new MeasureError(`${what} is not valid JSON; fix or remove it, nothing was changed`);
  }
}

/** Settings as an object (`null` when the file does not exist); every unexpected shape is an error before anything is changed. */
function readSettingsFile(path) {
  const settings = readJsonFile(path, SETTINGS_FILE);
  if (settings === null) return null;
  if (!isObject(settings)) throw new MeasureError(`${SETTINGS_FILE} is not a JSON object; nothing was changed`);
  if ('hooks' in settings) {
    if (!isObject(settings.hooks)) throw new MeasureError(`"hooks" in ${SETTINGS_FILE} is not an object; nothing was changed`);
    if (EVENT in settings.hooks && !Array.isArray(settings.hooks[EVENT])) throw new MeasureError(`"hooks.${EVENT}" in ${SETTINGS_FILE} is not a list; nothing was changed`);
  }
  return settings;
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function readState(root) {
  const state = readJsonFile(join(root, STATE_FILE), STATE_FILE);
  if (state === null) return null;
  if (!isObject(state) || !isObject(state.entry)) throw new MeasureError(`${STATE_FILE} is damaged; remove it and the ${EVENT} entry it names from ${SETTINGS_FILE} by hand`);
  return state;
}

/** Index of `entry` in the event list of `settings`, or -1. */
function indexOfEntry(settings, entry) {
  const list = settings?.hooks?.[EVENT];
  return Array.isArray(list) ? list.findIndex((e) => sameJson(e, entry)) : -1;
}

/**
 * Adds the InstructionsLoaded hook that logs every instruction file a session loads. Keeps every other key, idempotent.
 * It copies `<pluginRoot>/cli/measure-log.mjs` to `.agent-setup/measure-log.mjs` (the hook runs that copy) and moves
 * an existing `loads.jsonl` to `loads-<time>.jsonl`, so a measurement never mixes with an earlier one.
 * @returns {{settingsPath: string, command: string}}
 */
export function startMeasure(root, { pluginRoot }) {
  root = resolve(root);
  guardWork(root);
  guardTargets(root);
  const settingsPath = join(root, SETTINGS_FILE);
  const command = hookCommand(root);
  const entry = { hooks: [{ type: 'command', command }] };
  const state = readState(root);
  let settings = readSettingsFile(settingsPath);
  const created = { dir: !existsSync(join(root, '.claude')), file: settings === null, hooks: !settings?.hooks, event: !settings?.hooks?.[EVENT] };
  let pushed = true;
  if (settings === null) settings = {};

  const recorded = state ? indexOfEntry(settings, state.entry) : -1;
  const copySource = join(resolve(pluginRoot), 'cli', 'measure-log.mjs');
  if (recorded !== -1 && sameJson(state.entry, entry)) {
    // already measuring: refresh the copy, keep the record
    copyFileSync(copySource, join(root, HOOK_COPY));
    return { settingsPath, command };
  }
  if (recorded !== -1) {
    // the recorded entry names another place (the repository moved): replace it, keep what the first start recorded
    if (state.pushed) settings.hooks[EVENT].splice(recorded, 1);
    Object.assign(created, state.created);
  }
  if (indexOfEntry(settings, entry) === -1) {
    settings.hooks ??= {};
    settings.hooks[EVENT] ??= [];
    settings.hooks[EVENT].push(entry);
  } else {
    pushed = false; // an identical entry was there before: it is not ours to remove
  }
  mkdirSync(join(root, WORK_DIR), { recursive: true });
  copyFileSync(copySource, join(root, HOOK_COPY));
  if (existsSync(join(root, LOG_FILE))) renameSync(join(root, LOG_FILE), join(root, WORK_DIR, `loads-${new Date().toISOString().replace(/[-:]|\.\d+Z$/g, '')}.jsonl`));
  writeJson(settingsPath, settings);
  writeJson(join(root, STATE_FILE), { startedAt: new Date().toISOString(), entry, pushed, created });
  return { settingsPath, command };
}

function logLines(root) {
  const file = join(root, LOG_FILE);
  let text;
  try {
    if (statSync(file).size > MAX_LOG_BYTES) throw new MeasureError(`${LOG_FILE} is larger than ${MAX_LOG_BYTES / (1024 * 1024)} MiB; archive or delete it and measure again`);
    text = readFileSync(file, 'utf8');
  } catch (e) {
    if (e instanceof MeasureError) throw e;
    return [];
  }
  return text.split('\n').filter((l) => l.trim() !== '');
}

/** `{on, lines}`: whether the hook is recorded as active, and how many loads are logged. */
export function measureStatus(root) {
  root = resolve(root);
  return { on: readState(root) !== null, lines: logLines(root).length };
}

/**
 * Removes exactly the entry `start` added (and the containers and the hook copy it created), then summarizes the log.
 * When an identical entry was there before `start` (`pushed: false`), that entry stays and still runs the hook copy, so
 * the copy stays too (`keptHookCopy: true`).
 */
export function stopMeasure(root) {
  root = resolve(root);
  guardWork(root);
  guardTargets(root);
  const state = readState(root);
  const keptHookCopy = state !== null && state.pushed === false;
  if (state) {
    const settingsPath = join(root, SETTINGS_FILE);
    const settings = readSettingsFile(settingsPath);
    const i = settings && state.pushed ? indexOfEntry(settings, state.entry) : -1;
    if (i !== -1) {
      settings.hooks[EVENT].splice(i, 1);
      if (settings.hooks[EVENT].length === 0 && state.created?.event) delete settings.hooks[EVENT];
      if (Object.keys(settings.hooks).length === 0 && state.created?.hooks) delete settings.hooks;
      if (Object.keys(settings).length === 0 && state.created?.file) rmSync(settingsPath, { force: true });
      else writeJson(settingsPath, settings);
      if (state.created?.dir) {
        try {
          rmdirSync(join(root, '.claude'));
        } catch {
          // not empty: it holds other files now
        }
      }
    }
    if (!keptHookCopy) rmSync(join(root, HOOK_COPY), { force: true });
    rmSync(join(root, STATE_FILE), { force: true });
  }
  return { ...summarize(logLines(root), root), wasOn: state !== null, keptHookCopy };
}

/** Text of a logged file as it is now when it lies inside `root` (`~/` is the home directory); null when it cannot be read, `outside` true when it lies elsewhere and was not touched. */
function readLogged(root, path) {
  const abs = resolve(root, path.startsWith('~/') ? join(homedir(), path.slice(2)) : path);
  const rel = relative(root, abs);
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return { outside: true, text: null };
  return { outside: false, text: readText(root, rel) };
}

/** Own property `key` of `obj`, created as a plain data property: a log value such as `__proto__` is a key like any other. */
function own(obj, key, make) {
  if (!Object.hasOwn(obj, key)) Object.defineProperty(obj, key, { value: make(), enumerable: true, writable: true, configurable: true });
  return obj[key];
}

/**
 * Sessions and loads from the lines of `loads.jsonl` (lines that are not JSON or have no file_path are skipped; every
 * value in the log is untrusted). `count` is measured; `chars` and `tokens` are one load of the file as it is now
 * (tokens estimated; 0 when the file is gone; null when it lies outside `root`, where nothing is read).
 * `loads` is sorted by count × tokens, the largest cost first.
 * @returns {{sessions: number, loads: {path: string, reason: string, count: number, chars: number|null, tokens: number|null}[], byReason: Record<string, {loads: number, tokens: number}>, labels: Record<string, string>}}
 */
export function summarize(lines, root) {
  root = resolve(root);
  const sessions = new Set();
  const groups = new Map();
  for (const line of lines) {
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isObject(rec) || typeof rec.file_path !== 'string' || rec.file_path === '') continue;
    const reason = typeof rec.load_reason === 'string' ? rec.load_reason : 'unknown';
    sessions.add(typeof rec.session_id === 'string' ? rec.session_id : '');
    const key = `${reason}\0${rec.file_path}`;
    const g = groups.get(key) ?? { path: rec.file_path, reason, count: 0 };
    g.count++;
    groups.set(key, g);
  }
  const sizes = new Map();
  const loads = [...groups.values()].map((g) => {
    if (!sizes.has(g.path)) {
      const { outside, text } = readLogged(root, g.path);
      if (outside) sizes.set(g.path, { chars: null, tokens: null });
      else sizes.set(g.path, text === null ? { chars: 0, tokens: 0 } : { chars: charCount(text), tokens: estimateTokens(text) });
    }
    return { ...g, ...sizes.get(g.path) };
  });
  const cost = (l) => l.count * (l.tokens ?? 0);
  loads.sort((a, b) => cost(b) - cost(a) || b.count - a.count || a.path.localeCompare(b.path) || a.reason.localeCompare(b.reason));
  const byReason = {};
  for (const l of loads) {
    const r = own(byReason, l.reason, () => ({ loads: 0, tokens: 0 }));
    r.loads += l.count;
    r.tokens += cost(l);
  }
  return { sessions: sessions.size, loads, byReason, labels: { sessions: 'measured', count: 'measured', chars: 'measured', tokens: 'estimated' } };
}

/** `path` with the user's home directory shown as `~` (shared output must not carry it). */
function tildePath(path, home) {
  if (path === home) return '~';
  const prefix = home.endsWith(sep) ? home : home + sep;
  return path.startsWith(prefix) ? `~/${path.slice(prefix.length).split(sep).join('/')}` : path;
}

/** Terminal text of a summary; logged paths are repository text, so they go through `safeText`. `home` replaces the real home directory (tests pass it). */
export function formatSummary(summary, { home = homedir() } = {}) {
  const lines = [`sessions: ${summary.sessions} (measured)`];
  if (summary.loads.length === 0) {
    lines.push('no loads logged');
    return `${lines.join('\n')}\n`;
  }
  const text = (v) => safeText(v, { oneLine: true });
  const num = (n) => (n === null ? '-' : String(n));
  const rows = summary.loads.map((l) => [text(tildePath(l.path, home)), text(l.reason), String(l.count), num(l.chars), num(l.tokens), l.tokens === null ? '-' : String(l.count * l.tokens)]);
  const head = ['file', 'reason', 'loads', 'chars', 'tokens/load', 'tokens total'];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const fmtRow = (r) => r.map((c, i) => (i < 2 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join('  ');
  lines.push(fmtRow(head), ...rows.map(fmtRow));
  lines.push('by reason: ' + Object.entries(summary.byReason).map(([r, v]) => `${text(r)} ${v.loads} loads, ${v.tokens} tokens`).join('; '));
  lines.push('loads and chars are measured; tokens are estimated from the file as it is now (tokens total = loads × tokens/load). "-": the file lies outside the repository and was not read.');
  return `${lines.join('\n')}\n`;
}
