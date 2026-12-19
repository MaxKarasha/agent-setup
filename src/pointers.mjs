// Pointers: references from an instruction file to other files, how broad their trigger is, whether the
// target is an archive, and placeholder lines. Judging sizes and costs is the caller's job.
// Runtime imports: node:* and sibling modules only.
import { readdirSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { FENCE, stripHtmlCommentsMapped } from './loadmodel.mjs';
import { dirOf } from './paths.mjs';

const LINK = /(!?)\[[^\]]*\]\(\s*(<[^>]*>|[^)\s]*)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;
const CODE = /(`+)(.+?)\1(?!`)/g;
const URL_LIKE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const FILE_EXT = /\.(?:md|mdx|txt|json|yaml|yml|mjs|js|ts|sh)$/i;
const NOT_A_PATH = /[\s<>*?{}|"']/;

/** Lines the model reads as prose: block HTML comments and fenced blocks removed, CRLF as LF, `line` 1-based on disk. */
function proseLines(text) {
  const { text: kept, lineMap } = stripHtmlCommentsMapped(text.replace(/\r\n/g, '\n'));
  const out = [];
  let fence = null;
  kept.split('\n').forEach((line, i) => {
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1][0] === fence.char && f[1].length >= fence.len && f[2].trim() === '') fence = null;
      return;
    }
    if (f && !(f[1][0] === '`' && f[2].includes('`'))) {
      fence = { char: f[1][0], len: f[1].length };
      return;
    }
    out.push({ line: lineMap[i], text: line });
  });
  return out;
}

/**
 * Prose lines of every instruction file in `texts` (a Map of path → text or path → {text, lineMap}), as
 * `{path, line, text}` with `line` 1-based on disk. A `lineMap` is the one `lazyAreas` records for text it has
 * already stripped of block HTML comments.
 */
export function* proseLinesOf(texts) {
  for (const [path, entry] of texts ?? []) {
    const { text, lineMap } = typeof entry === 'string' ? { text: entry, lineMap: null } : entry;
    for (const l of proseLines(text)) yield { path, line: lineMap?.[l.line - 1] ?? l.line, text: l.text };
  }
}

/** A path to look up, or null when `raw` is a URL, a bare anchor, or something that cannot be a repository path. */
function cleanTarget(raw, { backticked, topLevel }) {
  let t = raw.trim().replace(/^<|>$/g, '');
  if (backticked) t = t.replace(/:\d+(?:[-:]\d+)*$/, '');
  t = t.replace(/[#?].*$/, '');
  if (t === '' || URL_LIKE.test(t) || t.startsWith('~')) return null;
  if (!backticked) {
    try {
      t = decodeURI(t);
    } catch {
      // keep the raw text: a malformed escape is still a path someone wrote
    }
    return t;
  }
  if (NOT_A_PATH.test(t) || t.startsWith('@') || /^\.[A-Za-z0-9]+$/.test(t)) return null; // `.md` names an extension, not a file
  // Backticks are also used for MIME types, `and/or` and system paths, so a token without a known extension
  // counts only when it is explicitly relative or starts with a name that exists at the top of the repository.
  if (FILE_EXT.test(t) || t.startsWith('./') || t.startsWith('../')) return t;
  return t.includes('/') && topLevel.has(t.split('/')[0]) ? t : null;
}

/**
 * References to files, as written in prose: markdown links with a non-URL target (anchor and query stripped,
 * images ignored) and backticked tokens that end in a known file extension, start with `./` or `../`, or start
 * with the name of a top-level file or directory that exists in the repository. Fenced blocks, block HTML
 * comments and plain `@import` lines are not pointers. `line` is 1-based in the file as stored.
 * `files` is `listFiles(root)`: its `all` set (tracked + untracked-not-ignored) supplies the top-level names.
 * Without it the third kind of token (`src/utils/`) is never a pointer; the other kinds do not depend on it.
 */
export function extractPointers(text, files) {
  const topLevel = new Set([...(files?.all ?? [])].map((f) => f.split('/')[0]));
  const out = [];
  for (const { line, text: lineText } of proseLines(text)) {
    const codes = [...lineText.matchAll(CODE)].map((m) => [m.index, m.index + m[0].length, m[2]]);
    const inCode = (i) => codes.some(([s, e]) => i > s && i < e);
    const links = [];
    const targets = [];
    for (const m of lineText.matchAll(LINK)) {
      links.push([m.index, m.index + m[0].length]);
      if (inCode(m.index)) continue;
      const t = m[1] === '!' ? null : cleanTarget(m[2], { backticked: false, topLevel });
      if (t !== null) targets.push(t);
    }
    // A code span inside a link's text, or around a link written as an example, is not a path of its own.
    for (const [s, e, body] of codes) {
      if (links.some(([ls, le]) => s < le && e > ls)) continue;
      const t = cleanTarget(body, { backticked: true, topLevel });
      if (t !== null) targets.push(t);
    }
    for (const target of new Set(targets)) out.push({ line, target, lineText });
  }
  return out;
}

/**
 * True when `rel` exists under `root` with exactly this spelling. A case-insensitive file system (macOS, Windows) would
 * also find `style.md` for `STYLE.md`, but a fresh clone on Linux would not, so every segment is compared by name.
 */
function onDiskExact(root, rel) {
  try {
    statSync(join(root, rel));
  } catch {
    return false;
  }
  let dir = '';
  for (const seg of rel.split('/')) {
    try {
      if (!readdirSync(join(root, dir)).includes(seg)) return false;
    } catch {
      return false;
    }
    dir = dir ? `${dir}/${seg}` : seg;
  }
  return true;
}

function hasUnder(set, rel) {
  const prefix = rel === '' ? '' : `${rel}/`;
  for (const f of set) if (f.startsWith(prefix)) return true;
  return false;
}

/** Status of one repository-relative path: a file, or a directory holding at least one file. Names compare case-exactly. */
function statusOf(root, rel, files) {
  const shared = files.git ? files.tracked : files.all;
  if (shared.has(rel) || hasUnder(shared, rel)) return 'ok';
  if (!files.git) return rel !== '' && onDiskExact(root, rel) ? 'ok' : 'missing';
  // In a git work tree anything that exists but is not tracked (untracked or ignored) is missing for a fresh clone.
  return files.all.has(rel) || (rel !== '' && onDiskExact(root, rel)) ? 'unshared' : 'missing';
}

/**
 * Where a pointer leads: `{status, path}`. `status` is `ok` (the target exists and a fresh clone has it: tracked;
 * outside git: present on disk), `unshared` (it exists here but is untracked or gitignored) or `missing` (it exists
 * nowhere under `root`, or only with a different letter case). `path` is the root-relative target that gave the status
 * (the first candidate when missing). A relative target is tried against the directory of `fromFile`, then against
 * the root; a leading `/` means the root. `files` is `listFiles(root)`; `fromFile` is root-relative with `/`.
 */
export function resolvePointerPath(root, fromFile, target, files) {
  const t = target.replace(/\\/g, '/');
  const candidates = t.startsWith('/') ? [t.slice(1)] : [posix.join(dirOf(fromFile), t), t];
  let best = null;
  let first = null;
  for (const raw of new Set(candidates)) {
    const rel = posix.normalize(raw).replace(/^(\.\/)+/, '').replace(/\/+$/, '');
    if (rel === '..' || rel.startsWith('../') || rel.startsWith('/')) continue;
    const path = rel === '.' ? '' : rel;
    first ??= path;
    const status = statusOf(root, path, files);
    if (status === 'ok') return { status, path };
    if (status === 'unshared' && best === null) best = { status, path };
  }
  return best ?? { status: 'missing', path: first };
}

/** Status of a pointer (`ok`, `unshared` or `missing`); see `resolvePointerPath`. */
export function resolvePointer(root, fromFile, target, files) {
  return resolvePointerPath(root, fromFile, target, files).status;
}

/** True when the line tells the agent to read something before any work: the trigger is wider than the content. */
export function isOverBroad(lineText, loc) {
  return loc.overBroad.some((re) => {
    re.lastIndex = 0;
    return re.test(lineText);
  });
}

/** True when `target` lives in an archive-like place (archive/, handoffs/, old/, deprecated/, or a dated file). */
export function isArchivePointer(target, loc) {
  loc.archive.lastIndex = 0;
  return loc.archive.test(target.replace(/\\/g, '/'));
}

/** Lines holding a placeholder (`TODO`, `TBD`, `<fill …>`), outside fenced blocks, comments and inline code. */
export function placeholders(text, loc) {
  const out = [];
  for (const { line, text: lineText } of proseLines(text)) {
    const visible = lineText.replace(CODE, (m) => ' '.repeat(m.length));
    loc.placeholder.lastIndex = 0;
    if (loc.placeholder.test(visible)) out.push({ line, text: lineText.trim() });
  }
  return out;
}
