// Tool-use evidence from the user's local Claude Code transcripts (`~/.claude/projects/<slug>/*.jsonl`): which commands and
// edits agents actually made in this project. Only `tool_use` blocks of Bash, Edit, Write and MultiEdit are read; user and
// assistant prose, thinking and tool results never reach the output. Text is masked before it is cut: known token formats
// and values of keys such as password, secret, token, api_key, private_key are masked; other secrets may not be.
// Runtime imports: node:* and sibling modules only.
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isIgnored } from './files.mjs';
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

const CWD_LINES = 50;
const CWD_BYTES = 256 * 1024;

/** The `cwd` field of the first lines of a transcript (read in one block of at most 256 KiB), or null. */
function cwdOf(file) {
  let text;
  try {
    const fd = openSync(file, 'r');
    try {
      const buf = Buffer.alloc(CWD_BYTES);
      text = buf.toString('utf8', 0, readSync(fd, buf, 0, CWD_BYTES, 0));
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
  for (const line of text.split('\n').slice(0, CWD_LINES)) {
    try {
      const entry = JSON.parse(line);
      if (typeof entry?.cwd === 'string') return entry.cwd;
    } catch {
      // a cut or broken line: try the next one
    }
  }
  return null;
}

/** The transcripts of one folder, newest first: `{file, name, mtimeMs}`; `skipped` counts those not to be read. */
function transcriptsOf(dir, { sinceMs, maxBytes }) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return { files: [], skipped: 0 };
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
  return { files: files.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.name < b.name ? -1 : 1)), skipped };
}

/** `cwd` relative to the root as a POSIX path (`.` for the root itself), or null when it lies outside. */
function startDirOf({ root, realRoot }, cwd) {
  for (const base of new Set([root, realRoot])) {
    const rel = relative(base, resolve(cwd));
    if (rel === '') return '.';
    if (!isOutside(rel)) return rel.split(sep).join('/');
  }
  return null;
}

/** True when `rel` (a POSIX start directory below the root) lies in a nested git work tree: its own repository. */
function inNestedWorkTree(base, rel) {
  const parts = rel.split('/');
  for (let i = 1; i <= parts.length; i++) {
    if (existsSync(join(base, ...parts.slice(0, i), '.git'))) return true;
  }
  return false;
}

/**
 * The transcripts of this project's sessions, newest first, each with its start directory: `{files, skipped}`.
 * Claude Code names a session's folder after its working directory, turning every character that is not a letter or
 * digit into `-`, so the root's folder holds the sessions started at the root and `<slug>-<more>` folders those started
 * below it, but one folder can also hold another directory's sessions (`<root>/old` and a sibling `<root>.old`). Each
 * transcript is therefore placed by its own `cwd`: kept when it lies inside the root, with no `cwd` only in the root's
 * own folder. A start directory inside a nested work tree (a repository or worktree of its own) or in a folder git
 * ignores is not this repository's work and is left out.
 */
function projectTranscripts(where, home, opts) {
  const base = join(home, '.claude', 'projects');
  let names;
  try {
    names = readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return { files: [], skipped: 0 };
  }
  const slugs = memorySlugs(where.root);
  const own = slugs.find((s) => names.includes(s));
  const folders = [...(own === undefined ? [] : [own]), ...names.filter((n) => !slugs.includes(n) && slugs.some((s) => n.startsWith(`${s}-`))).sort()];
  const verdict = new Map(); // start directory → kept?
  const keep = (start) => {
    if (start === '.') return true;
    if (!verdict.has(start)) {
      const nested = [where.root, where.realRoot].some((b) => existsSync(join(b, ...start.split('/'))) && inNestedWorkTree(b, start));
      verdict.set(start, !nested && !isIgnored(where.root, `${start}/`));
    }
    return verdict.get(start);
  };
  const files = [];
  let skipped = 0;
  for (const name of folders) {
    const found = transcriptsOf(join(base, name), opts);
    skipped += found.skipped;
    for (const f of found.files) {
      const cwd = cwdOf(f.file);
      const start = cwd === null ? (name === own ? '.' : null) : startDirOf(where, cwd);
      if (start !== null && keep(start)) files.push({ ...f, start });
    }
  }
  return { files: files.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.name < b.name ? -1 : 1)), skipped };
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
 * Tool-use events of the sessions recorded for the project in `projectDir`, started at its root or in a directory below
 * it: `{sessions, skipped, starts, events}`. `starts` counts the sessions read per start directory (`.` for the root),
 * most first; it covers only this machine's history.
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
  const where = { root, realRoot, home };
  const { files, skipped: notRead } = projectTranscripts(where, home, { sinceMs, maxBytes });
  let skipped = notRead;

  const events = [];
  const starts = new Map();
  let sessions = 0;
  for (const f of files.slice(0, Math.max(0, max))) {
    let found;
    try {
      found = eventsOf(f.file, safeText(f.name, { oneLine: true }), where);
    } catch {
      skipped++; // unreadable file
      continue;
    }
    sessions++;
    starts.set(f.start, (starts.get(f.start) ?? 0) + 1);
    events.push(...found);
  }
  const byCount = [...starts].map(([dir, n]) => ({ dir: safeText(dir, { oneLine: true }), sessions: n }));
  byCount.sort((a, b) => b.sessions - a.sessions || (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));
  return { sessions, skipped, starts: byCount, events };
}
