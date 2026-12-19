// `measure`: log which instruction files a real session loads (the InstructionsLoaded hook), then summarize the log.
// The only writes into the target repository this tool makes are `.claude/settings.local.json` (one hook entry) and
// `.agent-setup/measure.json` (what was added), and only on an explicit `measure start` or `measure stop`; the hook
// itself (`bin/measure-log.mjs`) appends to `.agent-setup/loads.jsonl`. Counts and files are `measured`; token numbers
// are `estimated` from the file as it is now. Runtime imports: node:* and sibling modules only.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { readText } from './files.mjs';
import { safeText } from './safe-text.mjs';
import { charCount, estimateTokens } from './tokens.mjs';

export const WORK_DIR = '.agent-setup';
export const LOG_FILE = `${WORK_DIR}/loads.jsonl`;
export const STATE_FILE = `${WORK_DIR}/measure.json`;
export const SETTINGS_FILE = '.claude/settings.local.json';
const EVENT = 'InstructionsLoaded';

/** The user's input cannot be used (settings that are not JSON, a damaged state file). The CLI exits with 2. */
export class MeasureError extends Error {}

/** `node "<plugin root>/bin/measure-log.mjs"` */
export function hookCommand(pluginRoot) {
  return `node "${join(resolve(pluginRoot), 'bin', 'measure-log.mjs')}"`;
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
 * @returns {{settingsPath: string, command: string}}
 */
export function startMeasure(root, { pluginRoot }) {
  const settingsPath = join(root, SETTINGS_FILE);
  const command = hookCommand(pluginRoot);
  const entry = { hooks: [{ type: 'command', command }] };
  const state = readState(root);
  let settings = readSettingsFile(settingsPath);
  const created = { file: settings === null, hooks: !settings?.hooks, event: !settings?.hooks?.[EVENT] };
  if (settings === null) settings = {};

  if (state && indexOfEntry(settings, state.entry) !== -1) {
    // already measuring: keep the record, and replace the entry only when the plugin moved
    if (sameJson(state.entry, entry)) return { settingsPath, command };
    settings.hooks[EVENT].splice(indexOfEntry(settings, state.entry), 1);
    Object.assign(created, state.created);
  }
  if (indexOfEntry(settings, entry) === -1) {
    settings.hooks ??= {};
    settings.hooks[EVENT] ??= [];
    settings.hooks[EVENT].push(entry);
  }
  writeJson(settingsPath, settings);
  writeJson(join(root, STATE_FILE), { startedAt: new Date().toISOString(), entry, created });
  return { settingsPath, command };
}

function logLines(root) {
  try {
    return readFileSync(join(root, LOG_FILE), 'utf8').split('\n').filter((l) => l.trim() !== '');
  } catch {
    return [];
  }
}

/** `{on, lines}`: whether the hook is recorded as active, and how many loads are logged. */
export function measureStatus(root) {
  return { on: readState(root) !== null, lines: logLines(root).length };
}

/** Removes exactly the recorded entry (and the containers `start` created), then summarizes the log. */
export function stopMeasure(root) {
  const state = readState(root);
  if (state) {
    const settingsPath = join(root, SETTINGS_FILE);
    const settings = readSettingsFile(settingsPath);
    if (settings) {
      const i = indexOfEntry(settings, state.entry);
      if (i !== -1) {
        settings.hooks[EVENT].splice(i, 1);
        if (settings.hooks[EVENT].length === 0 && state.created?.event) delete settings.hooks[EVENT];
        if (Object.keys(settings.hooks).length === 0 && state.created?.hooks) delete settings.hooks;
        if (Object.keys(settings).length === 0 && state.created?.file) rmSync(settingsPath, { force: true });
        else writeJson(settingsPath, settings);
      }
    }
    rmSync(join(root, STATE_FILE), { force: true });
  }
  return { ...summarize(logLines(root), root), wasOn: state !== null };
}

/** Text of a logged file as it is now; `~/` is the home directory, an absolute path is read where it is. null when it cannot be read. */
function readLogged(root, path) {
  const file = path.startsWith('~/') ? join(homedir(), path.slice(2)) : path;
  return isAbsolute(file) ? readText(dirname(file), basename(file)) : readText(root, file);
}

/**
 * Sessions and loads from the lines of `loads.jsonl` (lines that are not JSON or have no file_path are skipped).
 * `count` is measured; `chars` and `tokens` are one load of the file as it is now (tokens estimated, 0 when the file is gone).
 * `loads` is sorted by count × tokens, the largest cost first.
 * @returns {{sessions: number, loads: {path: string, reason: string, count: number, chars: number, tokens: number}[], byReason: Record<string, {loads: number, tokens: number}>, labels: Record<string, string>}}
 */
export function summarize(lines, root) {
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
      const text = readLogged(root, g.path);
      sizes.set(g.path, text === null ? { chars: 0, tokens: 0 } : { chars: charCount(text), tokens: estimateTokens(text) });
    }
    return { ...g, ...sizes.get(g.path) };
  });
  loads.sort((a, b) => b.count * b.tokens - a.count * a.tokens || b.count - a.count || a.path.localeCompare(b.path) || a.reason.localeCompare(b.reason));
  const byReason = {};
  for (const l of loads) {
    const r = (byReason[l.reason] ??= { loads: 0, tokens: 0 });
    r.loads += l.count;
    r.tokens += l.count * l.tokens;
  }
  return { sessions: sessions.size, loads, byReason, labels: { sessions: 'measured', count: 'measured', chars: 'measured', tokens: 'estimated' } };
}

/** Terminal text of a summary; logged paths are repository text, so they go through `safeText`. */
export function formatSummary(summary) {
  const lines = [`sessions: ${summary.sessions} (measured)`];
  if (summary.loads.length === 0) {
    lines.push('no loads logged');
    return `${lines.join('\n')}\n`;
  }
  const rows = summary.loads.map((l) => [safeText(l.path, { oneLine: true }), l.reason, String(l.count), String(l.chars), String(l.tokens), String(l.count * l.tokens)]);
  const head = ['file', 'reason', 'loads', 'chars', 'tokens/load', 'tokens total'];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const fmtRow = (r) => r.map((c, i) => (i < 2 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join('  ');
  lines.push(fmtRow(head), ...rows.map(fmtRow));
  lines.push('by reason: ' + Object.entries(summary.byReason).map(([r, v]) => `${r} ${v.loads} loads, ${v.tokens} tokens`).join('; '));
  lines.push('loads and chars are measured; tokens are estimated from the file as it is now (tokens total = loads × tokens/load).');
  return `${lines.join('\n')}\n`;
}
