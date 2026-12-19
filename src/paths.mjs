// POSIX path helpers shared by the scanner modules. Paths are relative to the scanned root; '' is the root.
// Runtime imports: none.

/** Directories whose contents are dependencies or build output, never the repository's own code. */
export const EXCLUDED_DIRS = new Set(['node_modules', 'vendor', 'dist', 'build', '.git']);

/** True when any segment of `rel` is an excluded directory. */
export const isExcluded = (rel) => rel.split('/').some((s) => EXCLUDED_DIRS.has(s));

/** Parent directory of `rel`: 'a/b/c.md' → 'a/b', 'c.md' → ''. */
export const dirOf = (rel) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');

/** How a directory is shown in output: '.' for the root. */
export const showDir = (d) => (d === '' ? '.' : d);

/** `name` inside `dir` ('' is the root). */
export const joinPath = (dir, name) => (dir ? `${dir}/${name}` : name);

/** Directories from the root down to `dir`: '', 'a', 'a/b'. Reverse it for nearest-first. */
export function chainOf(dir) {
  const out = [''];
  let cur = '';
  for (const part of dir ? dir.split('/') : []) {
    cur = joinPath(cur, part);
    out.push(cur);
  }
  return out;
}

/** `dir` and its ancestors, nearest first, ending with the root ''. */
export const chainUp = (dir) => chainOf(dir).reverse();

/** Directory an instruction file governs: `.claude/CLAUDE.md` belongs to its parent directory, `a/.claude/CLAUDE.md` to `a`. */
export function areaOf(rel) {
  const d = dirOf(rel);
  return d === '.claude' ? '' : d.endsWith('/.claude') ? d.slice(0, -'/.claude'.length) : d;
}
