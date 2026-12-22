// PB031 dead-glob: a scope that matches no file. Three places state one: the `paths` of a path rule, the "Applies to"
// column of the file that lists the decisions, and the "Scope" column of the rule registry.
// Runtime imports: node:* and sibling modules only.
import { basename, posix } from 'node:path';
import { INDEX_NAMES, isInactiveStatus, normaliseStatus } from '../adr.mjs';
import { isIgnored, readText, scopePaths } from '../files.mjs';
import { globToRegExp } from '../globs.mjs';
import { parseRulesIndex } from '../registry.mjs';
import { finding, inTemplateDir, lineAt, lineOf, quote } from './common.mjs';

const ADR_ID_COLUMN = /^(?:id|#|№|(?:adr|decision|rule)\s*(?:id|#|№)|adr)$/;
const MAX_EXPANDED = 64;
const joinDir = (dir, rel) => (dir ? `${dir}/${rel}` : rel);

/** `{a,b}` alternatives written out, innermost first; null when there are too many to judge. */
function expandBraces(glob) {
  let done = [glob];
  for (;;) {
    const next = done.flatMap((g) => {
      const m = /\{([^{}]*)\}/.exec(g);
      return m === null ? [g] : m[1].split(',').map((alt) => g.slice(0, m.index) + alt + g.slice(m.index + m[0].length));
    });
    if (next.length > MAX_EXPANDED) return null;
    if (next.every((g, i) => g === done[i])) return next;
    done = next;
  }
}

/**
 * The patterns a brace-free glob stands for, relative to its base folder. As in the memory documentation, a leading `/`
 * anchors to the base folder and a pattern without a slash matches at any depth. A pattern that may name a folder also
 * covers its files. `./`, `.` and `/` are the base folder itself.
 */
function variants(glob) {
  const g = glob.replace(/^(?:\.\/)+/, '');
  const folder = g.replace(/^\/+|\/+$/g, '');
  if (folder === '' || folder === '.') return ['**'];
  const at = g.startsWith('/') || folder.includes('/') ? folder : `**/${folder}`;
  return g.endsWith('/') ? [`${at}/**`] : [at, `${at}/**`];
}

/** Paths the pattern could match, to ask git whether it ignores such files: the path itself and one below it. */
function probes(pattern) {
  const p = pattern.replace(/\*\*\//g, '').replace(/\[[^\]]*\]|\*+|\?/g, 'x');
  return [p, `${p}/x`];
}

/** Could `pattern` match a path below the folder `dir`? */
function reachesBelow(pattern, dir) {
  const segs = pattern.split('/');
  const parts = dir.split('/');
  for (let i = 0; i < parts.length; i++) {
    if (segs[i] === '**') return true;
    if (segs[i] === undefined || !globToRegExp(segs[i]).test(parts[i])) return false;
  }
  return segs.length > parts.length;
}

/**
 * `live` when a file matches `glob` (read relative to `base`), `dead` when none does, `unknown` when that cannot be told:
 * an escaped pattern, too many alternatives, files git ignores (another machine may have them), and paths inside a
 * submodule, a linked folder or a folder the scan does not list.
 */
function judge(core, paths, base, glob) {
  const expanded = glob.includes('\\') ? null : expandBraces(glob);
  if (expanded === null) return 'unknown';
  const patterns = expanded.flatMap(variants);
  const inBase = (list) => (base ? list.filter((f) => f.startsWith(`${base}/`)).map((f) => f.slice(base.length + 1)) : list);
  try {
    const res = patterns.map(globToRegExp);
    if (inBase(paths.files).some((f) => res.some((re) => re.test(f)))) return 'live';
    if (inBase(paths.opaque).some((d) => patterns.some((p) => reachesBelow(p, d)))) return 'unknown';
  } catch {
    return 'unknown'; // a pattern that does not compile
  }
  if (!core.files.git) return /(?:^|\/)(?:node_modules|\.agent-setup)(?:\/|$)/.test(glob) ? 'unknown' : 'dead';
  const asked = [...new Set(patterns.flatMap(probes))];
  return asked.some((p) => isIgnored(core.root, joinDir(base, p))) ? 'unknown' : 'dead';
}

/** The dead globs of a list, and whether they are all it has. A negated pattern only excludes, so it is not counted. */
function deadOf(core, paths, base, globs) {
  const positive = [...new Set(globs)].filter((g) => !g.startsWith('!'));
  const dead = positive.filter((g) => judge(core, paths, base, g) === 'dead');
  return { dead, all: dead.length === positive.length };
}

function pathRuleFindings(core, paths) {
  const out = [];
  const seen = new Set();
  for (const r of core.startDirs.flatMap((d) => d.pathRules)) {
    if (seen.has(r.path) || r.parseError || inTemplateDir(core, r.path)) continue;
    seen.add(r.path);
    const at = r.path.indexOf('.claude/');
    const { dead, all } = deadOf(core, paths(), at > 0 ? r.path.slice(0, at - 1) : '', r.globs);
    const line = dead.length > 0 ? lineOf(readText(core.root, r.path), /^paths\s*:/) : null;
    for (const glob of dead) {
      out.push(finding('PB031', {
        key: `glob:${glob}`,
        file: r.path,
        line,
        severity: all ? 'medium' : 'low',
        message: `${r.path}: no file in the repository matches \`${glob}\`${all ? `${dead.length > 1 ? ' or its other globs' : ''}, so the rule never loads` : ''}.`,
        evidence: `${r.path}${line ? `:${line}` : ''}: paths ${r.globs.join(', ')}; 0 files match ${glob}`,
      }));
    }
  }
  return out;
}

/**
 * Path globs written in a scope cell: the tokens in backticks, else the words of the cell. A token counts only when it is a
 * path pattern (`api/**`, `api/`, `*.sql`), so a topic tag, a code name (`System.Text.*`), a package, prose, a URL and
 * a route (`/v1/*`) are not.
 */
function scopeGlobs(cell) {
  const quoted = [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  const text = cell
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*(?=[\p{L}\p{N}])([^*]*[^*/\s])\*\*/gu, '$1'); // bold, not `**/x/**`
  const bare = quoted.length === 0;
  return (bare ? text.split(/<br\s*\/?>|\s+/i) : quoted)
    .flatMap((t) => t.split(/[,;](?![^{]*\})/))
    .map((t) => (bare ? t.replace(/^\(+|[).]+$/g, '') : t).trim())
    .filter((t) => !/^[/@]|[\s:<>]/.test(t) && (/\*|\/$/.test(t) || (!bare && t.includes('?'))) && (t.includes('/') || /^\*+\.[\w{]/.test(t)));
}

/** The files that list decisions: an index next to the records, and the decisions view when it is another file. */
function decisionIndexes(core) {
  const beside = [...core.files.all].filter((f) => core.adr.locations.includes(posix.dirname(f)) && INDEX_NAMES.includes(basename(f).toLowerCase()));
  return [...new Set([...beside.sort(), core.adr.decisionsView])].filter((f) => f !== null && f !== core.registry.path);
}

/** Rows of the decision index and the rule registry that state a scope: [{path, id, scope, line}], decisions in force only. */
function scopedRows(core) {
  const out = core.registry.rows.map((r) => ({ path: core.registry.path, ...r }));
  const inactive = new Set(core.adr.records.filter((r) => isInactiveStatus(r.status)).map((r) => parseInt(r.id.slice(4), 10)));
  for (const path of decisionIndexes(core)) {
    for (const r of parseRulesIndex(readText(core.root, path) ?? '', { idColumn: ADR_ID_COLUMN }).rows) {
      const n = parseInt(/\d+/.exec(r.id)?.[0] ?? '', 10);
      if (inactive.has(n) || isInactiveStatus(normaliseStatus(r.status))) continue;
      out.push({ path, ...r, id: Number.isNaN(n) ? r.id : `ADR-${String(n).padStart(4, '0')}` });
    }
  }
  return out;
}

function indexFindings(core, paths) {
  const out = [];
  for (const r of scopedRows(core)) {
    const globs = scopeGlobs(r.scope);
    if (globs.length === 0) continue;
    const { dead, all } = deadOf(core, paths(), '', globs);
    for (const glob of dead) {
      out.push(finding('PB031', {
        key: `row:${r.id}:${glob}`,
        file: r.path,
        line: r.line,
        severity: all ? 'medium' : 'low',
        message: `${r.path} row ${r.id}: no file in the repository matches \`${glob}\`.`,
        evidence: `${r.path}:${r.line}: ${quote(lineAt(readText(core.root, r.path), r.line))}`,
      }));
    }
  }
  return out;
}

export function scopeFindings(core) {
  let listed = null;
  const paths = () => (listed ??= scopePaths(core.root)); // only a repository that states a scope pays for the listing
  return [...pathRuleFindings(core, paths), ...indexFindings(core, paths)];
}
