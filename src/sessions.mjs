// Tool-use evidence from the user's local Claude Code transcripts (`~/.claude/projects/<slug>/*.jsonl`): which commands and
// edits agents actually made in this project. Only `tool_use` blocks of Bash, Edit, Write and MultiEdit are read; user and
// assistant prose, thinking and tool results never reach the output. Text is masked before it is cut: known token formats
// and values of keys such as password, secret, token, api_key, private_key are masked; other secrets may not be.
// Runtime imports: node:* and sibling modules only.
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { tildePath } from './paths.mjs';
import { memorySlugs } from './settings.mjs';
import { safeText } from './safe-text.mjs';

export const DEFAULT_MAX_SESSIONS = 50;
/** Larger transcripts are skipped, not read. */
export const MAX_TRANSCRIPT_BYTES = 64 * 1024 * 1024;
const COMMAND_CHARS = 200;
const TEXT_CHARS = 300;

/** `s` cut to `n` Unicode code points (never between the halves of a surrogate pair). */
function cut(s, n) {
  return s.length <= n ? s : Array.from(s).slice(0, n).join('');
}

/** The first of the project's candidate slug folders that exists under `<home>/.claude/projects/`, or null. */
function projectFolder(root, home) {
  const base = join(home, '.claude', 'projects');
  for (const slug of memorySlugs(root)) {
    const dir = join(base, slug);
    try {
      if (statSync(dir).isDirectory()) return dir;
    } catch {
      // not there: try the next spelling
    }
  }
  return null;
}

const isOutside = (rel) => rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);

/**
 * `path` as a POSIX path relative to `root` (or to its real path, when `root` is a symlink) when it lies inside it;
 * elsewhere under `home` as `~/…`; else as given.
 */
function shownPath({ root, realRoot, home }, path) {
  const abs = isAbsolute(path) ? path : resolve(root, path);
  let rel = relative(root, abs);
  if (isOutside(rel) && realRoot !== root) rel = relative(realRoot, abs);
  return safeText(isOutside(rel) ? tildePath(path, home) : rel.split(sep).join('/'), { oneLine: true });
}

/** The events of one `tool_use` block (a MultiEdit gives one per edit); none for a tool or input shape we do not read. */
function eventsOfBlock(block, session, ts, where) {
  const input = block.input;
  if (input === null || typeof input !== 'object') return [];
  const base = { session, ...(ts ? { ts } : {}), tool: block.name };
  if (block.name === 'Bash') {
    if (typeof input.command !== 'string') return [];
    // mask first, cut after: a token cut in half is no longer recognisable as one
    const command = cut(safeText(input.command), COMMAND_CHARS);
    return [{ ...base, command, snippet: command }];
  }
  if (typeof input.file_path !== 'string') return [];
  const path = shownPath(where, input.file_path);
  let texts;
  if (block.name === 'Edit') texts = [input.new_string];
  else if (block.name === 'Write') texts = [input.content];
  else texts = Array.isArray(input.edits) ? input.edits.map((e) => e?.new_string) : [];
  return texts.filter((t) => typeof t === 'string').map((t) => ({ ...base, path, snippet: cut(safeText(t), TEXT_CHARS) }));
}

/** Events of one transcript file, in file order. Lines that do not parse are skipped. */
function eventsOf(file, session, where) {
  const out = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry === null || typeof entry !== 'object' || entry.type === 'user') continue;
    const content = entry.message?.content;
    if (!Array.isArray(content)) continue;
    const ts = typeof entry.timestamp === 'string' ? safeText(entry.timestamp, { oneLine: true }) : null;
    for (const block of content) {
      if (block?.type !== 'tool_use' || !['Bash', 'Edit', 'Write', 'MultiEdit'].includes(block.name)) continue;
      out.push(...eventsOfBlock(block, session, ts, where));
    }
  }
  return out;
}

/**
 * Tool-use events of the sessions recorded for the project in `projectDir`: `{sessions, events}`.
 * `since` (a `YYYY-MM-DD` string or a Date) keeps the sessions whose file was modified on or after that day (UTC); `max`
 * (default 50) keeps the newest ones. `home` replaces the real home directory (tests always pass it). `skipped` counts the
 * transcripts that were not read (larger than `maxBytes`, 64 MiB by default, or unreadable).
 */
export function extractSessions(projectDir, { since, max = DEFAULT_MAX_SESSIONS, home = homedir(), maxBytes = MAX_TRANSCRIPT_BYTES } = {}) {
  const root = resolve(projectDir);
  let realRoot = root;
  try {
    realRoot = realpathSync(root);
  } catch {
    // a root that does not exist: keep the plain path
  }
  const sinceMs = since === undefined || since === null ? null : since instanceof Date ? since.getTime() : Date.parse(`${since}T00:00:00Z`);
  if (sinceMs !== null && Number.isNaN(sinceMs)) throw new TypeError(`since must be YYYY-MM-DD, got ${String(since)}`);
  const dir = projectFolder(root, home);
  if (dir === null) return { sessions: 0, skipped: 0, events: [] };

  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return { sessions: 0, skipped: 0, events: [] };
  }
  const files = [];
  let skipped = 0;
  for (const entry of entries) {
    if (!entry.name.endsWith('.jsonl')) continue;
    const file = join(dir, entry.name);
    let st;
    try {
      st = statSync(file);
    } catch {
      skipped++;
      continue;
    }
    if (!st.isFile()) continue;
    if (sinceMs !== null && st.mtimeMs < sinceMs) continue;
    if (st.size > maxBytes) {
      skipped++;
      continue;
    }
    files.push({ file, name: entry.name.slice(0, -'.jsonl'.length), mtimeMs: st.mtimeMs });
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.name < b.name ? -1 : 1));

  const events = [];
  let sessions = 0;
  for (const f of files.slice(0, Math.max(0, max))) {
    let found;
    try {
      found = eventsOf(f.file, safeText(f.name, { oneLine: true }), { root, realRoot, home });
    } catch {
      skipped++; // unreadable file
      continue;
    }
    sessions++;
    events.push(...found);
  }
  return { sessions, skipped, events };
}
