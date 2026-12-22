// File inventory and safe text reads. Runtime imports: node:* only.
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';

export const MAX_TEXT_BYTES = 4 * 1024 * 1024;
// `.agent-setup` holds this tool's backups and logs: copies of instruction files there are not the repository's own.
const WALK_SKIP = new Set(['.git', 'node_modules', '.agent-setup']);

function git(root, args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

function isGitRepo(root) {
  try {
    return git(root, ['rev-parse', '--is-inside-work-tree']).trim() === 'true';
  } catch {
    return false;
  }
}

/** NUL-separated git output as paths, without those inside a WALK_SKIP folder (git lists untracked `.agent-setup/` files). */
function splitZ(out) {
  return out.split('\0').filter((f) => f && !f.split('/').some((s) => WALK_SKIP.has(s)));
}

function exists(root, rel) {
  try {
    lstatSync(join(root, rel));
    return true;
  } catch {
    return false;
  }
}

function walk(root, dir, out) {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!WALK_SKIP.has(entry.name)) walk(root, rel, out);
    } else if (entry.isFile()) {
      out.add(rel);
    }
  }
}

/**
 * Inventory of files under `root`, POSIX-style relative paths.
 * In a git work tree: `tracked` = `git ls-files`, `all` = tracked + untracked-not-ignored, both without `.agent-setup/`.
 * Otherwise: `all` = every file found by walking (skipping .git, node_modules and .agent-setup), `tracked` is empty.
 */
export function listFiles(root) {
  if (isGitRepo(root)) {
    const tracked = new Set(splitZ(git(root, ['ls-files', '-z'])).filter((f) => exists(root, f)));
    const untracked = splitZ(git(root, ['ls-files', '-z', '-o', '--exclude-standard']));
    const all = new Set(tracked);
    for (const f of untracked) if (exists(root, f)) all.add(f);
    return { git: true, tracked, all };
  }
  const all = new Set();
  walk(root, '', all);
  return { git: false, tracked: new Set(), all };
}

/**
 * Every path a glob may be about, without the filters of `listFiles`: in git the whole index (files a sparse checkout lacks and
 * tracked `node_modules` included) plus new files. `opaque` are index entries whose content git does not list: submodules and symlinks.
 */
export function scopePaths(root) {
  if (!isGitRepo(root)) return { files: [...listFiles(root).all], opaque: [] };
  const files = [];
  const opaque = [];
  for (const entry of git(root, ['ls-files', '-s', '-z']).split('\0')) {
    const tab = entry.indexOf('\t');
    if (tab === -1) continue;
    files.push(entry.slice(tab + 1));
    if (/^(?:160000|120000) /.test(entry)) opaque.push(entry.slice(tab + 1));
  }
  files.push(...git(root, ['ls-files', '-z', '-o', '--exclude-standard']).split('\0').filter(Boolean));
  return { files, opaque };
}

/** True when git ignores `rel`. Always false outside a git work tree. */
export function isIgnored(root, rel) {
  try {
    execFileSync('git', ['check-ignore', '-q', '--', rel], { cwd: root, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// Absolute paths of the files `readTextState` refused because a symlink sends them outside `within`; `takeLinksOutside` empties it.
const linksOutside = new Set();

/** The files refused since the last call (sorted absolute paths), and a fresh start. A scan calls it before and after. */
export function takeLinksOutside() {
  const out = [...linksOutside].sort();
  linksOutside.clear();
  return out;
}

/** True when `abs`, with every symlink resolved, lies outside `within` (also resolved). */
function resolvesOutside(abs, within) {
  const rel = relative(realpathSync(within), realpathSync(abs));
  return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

/**
 * True for an instruction or settings file, whose text reaches the model or the report: `CLAUDE.md`, `CLAUDE.local.md`,
 * `AGENTS.md`, `.mcp.json` and anything under a `.claude/` folder (rules, skills, settings). Only these are held inside the root
 * by default; a manifest, a linked dependency in `node_modules` or the tool's own config read through a symlink as before.
 */
export function isInstructionPath(rel) {
  const parts = rel.replaceAll('\\', '/').split('/');
  return ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.mcp.json'].includes(parts.at(-1)) || parts.slice(0, -1).includes('.claude');
}

/**
 * `{state, text}` of `<root>/<rel>`: `ok` with the text (BOM stripped, CRLF → LF), `missing` (absent, not a file,
 * unreadable), `skipped` (larger than 4 MiB) or `outside`: a symlink resolves it outside `within`, so it is not read, and
 * it is recorded for `takeLinksOutside`. `within` defaults to `root` for an instruction or settings file
 * (`isInstructionPath`) and to null, read wherever the path leads, for every other file; the load model passes `root`
 * for the files a repository instruction file imports.
 */
export function readTextState(root, rel, { within = isInstructionPath(rel) ? root : null } = {}) {
  const abs = join(root, rel);
  try {
    const st = statSync(abs);
    if (!st.isFile()) return { state: 'missing' };
    if (within !== null && resolvesOutside(abs, within)) {
      linksOutside.add(abs);
      return { state: 'outside' };
    }
    if (st.size > MAX_TEXT_BYTES) return { state: 'skipped' };
    return { state: 'ok', text: readFileSync(abs, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n') };
  } catch {
    return { state: 'missing' };
  }
}

/**
 * File text with BOM stripped and CRLF → LF; null if missing, not a file, larger than 4 MiB, or an instruction or
 * settings file that a symlink sends outside `within` (see `readTextState`).
 */
export function readText(root, rel, opts) {
  const r = readTextState(root, rel, opts);
  return r.state === 'ok' ? r.text : null;
}
