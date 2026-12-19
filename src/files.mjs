// File inventory and safe text reads. Runtime imports: node:* only.
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const MAX_TEXT_BYTES = 4 * 1024 * 1024;
const WALK_SKIP = new Set(['.git', 'node_modules']);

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

function splitZ(out) {
  return out.split('\0').filter(Boolean);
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
 * In a git work tree: `tracked` = `git ls-files`, `all` = tracked + untracked-not-ignored.
 * Otherwise: `all` = every file found by walking (skipping .git and node_modules), `tracked` is empty.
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

/** True when git ignores `rel`. Always false outside a git work tree. */
export function isIgnored(root, rel) {
  try {
    execFileSync('git', ['check-ignore', '-q', '--', rel], { cwd: root, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** File text with BOM stripped and CRLF → LF; null if missing, not a file, or larger than 4 MiB. */
export function readText(root, rel) {
  const abs = join(root, rel);
  try {
    const st = statSync(abs);
    if (!st.isFile() || st.size > MAX_TEXT_BYTES) return null;
    return readFileSync(abs, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  } catch {
    return null;
  }
}
