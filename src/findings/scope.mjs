// PB031 dead-glob: a scope that matches no file. Three places state one: the `paths` of a path rule, the "Applies to"
// column of the file that lists the decisions, and the "Scope" column of the rule registry.
// Runtime imports: sibling modules only.
import { isInactiveStatus } from '../adr.mjs';
import { isIgnored, readText } from '../files.mjs';
import { globToRegExp } from '../globs.mjs';
import { parseRulesIndex } from '../registry.mjs';
import { finding, inTemplateDir, lineAt, lineOf, plural, quote } from './common.mjs';

const ADR_ID_COLUMN = /^(?:id|#|№|(?:adr|decision|rule)\s*(?:id|#|№)|adr)$/;
const joinDir = (dir, rel) => (dir ? `${dir}/${rel}` : rel);
const codeList = (globs) => globs.map((g) => `\`${g}\``).join(', ');

/**
 * The patterns a glob stands for, relative to its base folder. As in the memory documentation, a leading `/` anchors to the
 * base folder and a pattern without a slash matches at any depth. A pattern that may name a folder also covers its files.
 */
function variants(glob) {
  let g = glob.replace(/^\.\//, '');
  const anchored = g.startsWith('/');
  g = g.replace(/^\/+/, '');
  const folder = g.replace(/\/+$/, '');
  const at = anchored || folder.includes('/') ? folder : `**/${folder}`;
  return g.endsWith('/') ? [`${at}/**`] : [at, `${at}/**`];
}

/** A path the glob could match, to ask git whether such files are ignored. */
const probe = (glob) =>
  variants(glob)[0]
    .replace(/\{([^{},]*)[^{}]*\}/g, '$1')
    .replace(/\*\*\//g, '')
    .replace(/\[[^\]]*\]|\*+|\?/g, 'x');

/** Leading path segments without glob characters. */
function literalPrefix(glob) {
  const segs = glob.replace(/^\.?\/+/, '').split('/');
  const n = segs.findIndex((s) => /[*?[{]/.test(s));
  return (n === -1 ? segs : segs.slice(0, n)).filter(Boolean).join('/');
}

/**
 * True when no file matches `glob`, read relative to `base`. False when that cannot be told: a negated or escaped
 * pattern, one that does not compile, files git ignores (another machine may have them) and paths inside a submodule
 * (git lists the submodule, not its files).
 */
function isDead(core, base, glob) {
  if (glob.startsWith('!') || glob.includes('\\')) return false;
  let res;
  try {
    res = variants(glob).map(globToRegExp);
  } catch {
    return false;
  }
  const prefix = literalPrefix(glob);
  for (const f of core.files.all) {
    if (base && !f.startsWith(`${base}/`)) continue;
    const rel = base ? f.slice(base.length + 1) : f;
    if (res.some((re) => re.test(rel)) || prefix === rel || prefix.startsWith(`${rel}/`)) return false;
  }
  return !(core.files.git && isIgnored(core.root, joinDir(base, probe(glob))));
}

function pathRuleFindings(core) {
  const out = [];
  const seen = new Set();
  for (const r of core.startDirs.flatMap((d) => d.pathRules)) {
    if (seen.has(r.path) || r.parseError || inTemplateDir(core, r.path)) continue;
    seen.add(r.path);
    const at = r.path.indexOf('.claude/');
    const base = at > 0 ? r.path.slice(0, at - 1) : '';
    const dead = r.globs.filter((g) => isDead(core, base, g));
    if (dead.length === 0) continue;
    const all = dead.length === r.globs.length;
    const line = lineOf(readText(core.root, r.path), /^paths\s*:/);
    out.push(finding('PB031', {
      key: `paths:${[...dead].sort().join('|')}`,
      file: r.path,
      line,
      severity: all ? 'medium' : 'low',
      message: all
        ? `${r.path} never loads: no file in the repository matches its paths (${codeList(dead)}).`
        : `${r.path}: no file in the repository matches ${codeList(dead)}; the rule loads only through its other ${plural(r.globs.length - dead.length, 'glob')}.`,
      evidence: `${r.path}${line ? `:${line}` : ''}: paths ${r.globs.join(', ')}; 0 files match ${dead.join(', ')}`,
    }));
  }
  return out;
}

/**
 * Path globs written in a scope cell: tokens in backticks, else the comma-separated text. A token counts only when it has a
 * glob character or ends in `/`, so a topic tag, a package name or prose is not one; URLs and routes (`/v1/*`) are not either.
 */
function scopeGlobs(cell) {
  const quoted = [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  const raw = quoted.length > 0 ? quoted : cell.split(/[,;]\s+|<br\s*\/?>|\s+/i);
  return raw.map((t) => t.trim()).filter((t) => /^[^\s/@:]+$|^[^\s/@:][^\s:]*$/.test(t) && /[*?]|\/$/.test(t) && /[/.]/.test(t));
}

/** Rows of the decision index and the rule registry that state a scope: [{path, id, scope, line}], decisions in force only. */
function scopedRows(core) {
  const out = core.registry.rows.map((r) => ({ path: core.registry.path, ...r }));
  const view = core.adr.decisionsView;
  if (view !== null && view !== core.registry.path) {
    const inactive = new Set(core.adr.records.filter((r) => isInactiveStatus(r.status)).map((r) => parseInt(r.id.slice(4), 10)));
    for (const r of parseRulesIndex(readText(core.root, view) ?? '', { idColumn: ADR_ID_COLUMN }).rows) {
      const n = parseInt(/\d+/.exec(r.id)?.[0] ?? '', 10);
      if (!inactive.has(n)) out.push({ path: view, ...r, id: Number.isNaN(n) ? r.id : `ADR-${String(n).padStart(4, '0')}` });
    }
  }
  return out;
}

function indexFindings(core) {
  const out = [];
  for (const r of scopedRows(core)) {
    const globs = scopeGlobs(r.scope);
    const dead = globs.filter((g) => isDead(core, '', g));
    if (dead.length === 0) continue;
    const all = dead.length === globs.length;
    out.push(finding('PB031', {
      key: `row:${r.id}:${[...dead].sort().join('|')}`,
      file: r.path,
      line: r.line,
      severity: all ? 'medium' : 'low',
      message: `${r.path} row ${r.id}: no file in the repository matches ${codeList(dead)}${all ? ', so the row points at code that is not there' : ''}.`,
      evidence: `${r.path}:${r.line}: ${quote(lineAt(readText(core.root, r.path), r.line))}`,
    }));
  }
  return out;
}

export function scopeFindings(core) {
  return [...pathRuleFindings(core), ...indexFindings(core)];
}
