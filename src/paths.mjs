// POSIX path helpers shared by the scanner modules. Paths are relative to the scanned root; '' is the root.
// Runtime imports: node:* only.
import { sep } from 'node:path';

/** Directories whose contents are dependencies, build output or this tool's working folder, never the repository's own code. */
export const EXCLUDED_DIRS = new Set(['node_modules', 'vendor', 'dist', 'build', '.git', '.agent-setup']);

/** True when any segment of `rel` is an excluded directory. */
export const isExcluded = (rel) => rel.split('/').some((s) => EXCLUDED_DIRS.has(s));

/** Folder names of templates and scaffolds: files under them are copied elsewhere before anyone uses them. */
const TEMPLATE_DIR = /^(?:_?templates?|skeletons?|scaffold(?:s|ing)?|blueprints?|boilerplates?)$/i;

/**
 * True when a directory segment of `rel` (not the file name) is named like a template folder. The name alone does
 * not make a template (Django and Helm keep live code in `templates/`): the scan also needs an `@import` there that
 * resolves to nothing (`templateDirs` in src/scan.mjs).
 */
export const isTemplatePath = (rel) => rel.split('/').slice(0, -1).some((s) => TEMPLATE_DIR.test(s));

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

/**
 * An absolute path quoted for a hook command: forward slashes, in double quotes, which the shells hooks run in (sh or
 * bash on macOS and Linux; cmd or bash on Windows) read as one literal word. Null when the path holds a character one of
 * them would still interpret inside double quotes (`"`, `$`, a backtick, `%`, a backslash left after the conversion, or a
 * control character): such a path is refused, never escaped. PowerShell is not a target: it would also need `&` before
 * a quoted program, as in verify's command.
 */
export function quoteHookPath(abs) {
  const p = abs.replaceAll(sep, '/');
  return /["$`%\\\u0000-\u001f\u007f]/.test(p) ? null : `"${p}"`;
}

/** `path` with the user's home directory `home` shown as `~` (shared output must not carry it); other paths as they are. */
export function tildePath(path, home) {
  if (path === home) return '~';
  const prefix = home.endsWith(sep) ? home : home + sep;
  return path.startsWith(prefix) ? `~/${path.slice(prefix.length).split(sep).join('/')}` : path;
}

/** Directory an instruction file governs: `.claude/CLAUDE.md` belongs to its parent directory, `a/.claude/CLAUDE.md` to `a`. */
export function areaOf(rel) {
  const d = dirOf(rel);
  return d === '.claude' ? '' : d.endsWith('/.claude') ? d.slice(0, -'/.claude'.length) : d;
}
