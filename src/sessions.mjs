// Tool-use evidence from the user's local Claude Code transcripts (`~/.claude/projects/<slug>/*.jsonl`): which commands and
// edits agents actually made in this project. Only `tool_use` blocks of Bash, Edit, Write and MultiEdit are read; user and
// assistant prose, thinking and tool results never reach the output. Text is masked (secrets) before it is cut.
// Runtime imports: node:* and sibling modules only.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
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

/** `path` as a POSIX path relative to `root` when it lies inside it, else as given. */
function shownPath(root, path) {
  const abs = isAbsolute(path) ? path : resolve(root, path);
  const rel = relative(root, abs);
  const inside = rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
  return safeText(inside ? rel.split(sep).join('/') : path, { oneLine: true });
}

/** The event of one `tool_use` block, or null for a tool or input shape we do not read. */
function eventOf(block, session, ts, root) {
  const input = block.input;
  if (input === null || typeof input !== 'object') return null;
  const base = { session, ...(ts ? { ts } : {}), tool: block.name };
  if (block.name === 'Bash') {
    if (typeof input.command !== 'string') return null;
    // mask first, cut after: a token cut in half is no longer recognisable as one
    const command = cut(safeText(input.command), COMMAND_CHARS);
    return { ...base, command, snippet: command };
  }
  const path = typeof input.file_path === 'string' ? input.file_path : null;
  let text;
  if (block.name === 'Edit') text = input.new_string;
  else if (block.name === 'Write') text = input.content;
  else if (block.name === 'MultiEdit') text = Array.isArray(input.edits) ? input.edits[0]?.new_string : undefined;
  if (path === null || typeof text !== 'string') return null;
  return { ...base, path: shownPath(root, path), snippet: cut(safeText(text), TEXT_CHARS) };
}

/** Events of one transcript file, in file order. Lines that do not parse are skipped. */
function eventsOf(file, session, root) {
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
      const event = eventOf(block, session, ts, root);
      if (event) out.push(event);
    }
  }
  return out;
}

/**
 * Tool-use events of the sessions recorded for the project in `projectDir`: `{sessions, events}`.
 * `since` (a `YYYY-MM-DD` string or a Date) keeps the sessions whose file was modified on or after that day (UTC); `max`
 * (default 50) keeps the newest ones. `home` replaces the real home directory (tests always pass it).
 */
export function extractSessions(projectDir, { since, max = DEFAULT_MAX_SESSIONS, home = homedir() } = {}) {
  const root = resolve(projectDir);
  const sinceMs = since === undefined || since === null ? null : since instanceof Date ? since.getTime() : Date.parse(`${since}T00:00:00Z`);
  if (sinceMs !== null && Number.isNaN(sinceMs)) throw new TypeError(`since must be YYYY-MM-DD, got ${String(since)}`);
  const dir = projectFolder(root, home);
  if (dir === null) return { sessions: 0, events: [] };

  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.name.endsWith('.jsonl')) continue;
    const file = join(dir, entry.name);
    let st;
    try {
      st = statSync(file);
    } catch {
      continue;
    }
    if (!st.isFile() || st.size > MAX_TRANSCRIPT_BYTES) continue;
    if (sinceMs !== null && st.mtimeMs < sinceMs) continue;
    files.push({ file, name: entry.name.slice(0, -'.jsonl'.length), mtimeMs: st.mtimeMs });
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.name < b.name ? -1 : 1));

  const events = [];
  let sessions = 0;
  for (const f of files.slice(0, Math.max(0, max))) {
    let found;
    try {
      found = eventsOf(f.file, safeText(f.name, { oneLine: true }), root);
    } catch {
      continue; // unreadable file: not a session we could read
    }
    sessions++;
    events.push(...found);
  }
  return { sessions, events };
}
