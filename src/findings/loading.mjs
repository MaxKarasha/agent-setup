// Findings about what loads and when: eager imports (PB001), bloat (PB002), truncation (PB003), late safety rules
// (PB004), path-rule globs (PB006, PB009, PB010), broken imports (PB007) and the startup budget (PB018).
// Runtime imports: node:* and sibling modules only.
import { posix } from 'node:path';
import { readText } from '../files.mjs';
import { parseFrontmatter } from '../frontmatter.mjs';
import { extractImports, stripHtmlCommentsMapped, truncation } from '../loadmodel.mjs';
import { proseLinesOf } from '../pointers.mjs';
import { isMixedConcern } from '../globs.mjs';
import { charCount } from '../tokens.mjs';
import { keptBy } from '../verdicts.mjs';
import { areaOf, dirOf, joinPath, showDir } from '../paths.mjs';
import { ARCHIVE_DIR, PROSE_EXT, atStartDir, finding, fmt, inTemplateDir, lineAt, lineOf, plural, quote } from './common.mjs';

const BIG_IMPORT_TOKENS = 1000;
const LATE_SHARE = 0.7;
/** PB004 looks only at lazy files at least this share of the configured window's truncation limit. */
const NEAR_CAP_SHARE = 0.5;


/** Line and written target of the `@import` in `importer` that resolves to `path`. */
function importSite(root, importer, path) {
  const disk = readText(root, importer);
  if (disk === null) return { line: null, target: path };
  const { text, lineMap } = stripHtmlCommentsMapped(disk);
  for (const { target, line } of extractImports(text)) {
    if (target.startsWith('~/') || target.startsWith('/')) continue;
    if (posix.normalize(posix.join(dirOf(importer), target)) === path) return { line: lineMap[line - 1] ?? line, target };
  }
  return { line: null, target: path };
}

/** The configured window's label, as `lazyAreas` names it. */
const configuredWindow = (config) => (config.contextWindow <= 200000 ? '200K' : '1M');

/** Every cut of every lazily loaded file, path rules included: Map path → {chars, cuts: {window, limit, t}[]}. */
function cutsByPath(core) {
  const { config, loc, root } = core;
  const out = new Map();
  const add = (path, chars, window, limit, t) => {
    if (!out.has(path)) out.set(path, { chars, cuts: [] });
    const e = out.get(path);
    if (!e.cuts.some((c) => c.window === window)) e.cuts.push({ window, limit, t });
  };
  const limitOf = (w) => (w === configuredWindow(config) ? config.truncationLimit : config.truncationLimit200k);
  for (const d of core.startDirs) {
    for (const a of d.lazy) {
      for (const c of a.truncation) {
        const f = a.files.find((x) => x.path === c.path);
        add(c.path, f?.chars ?? 0, c.window, limitOf(c.window), c.t);
      }
    }
    // Path rules are lazily loaded files too; `lazyAreas` does not cover them.
    for (const r of d.pathRules) {
      if (r.parseError || r.chars <= Math.min(config.truncationLimit, config.truncationLimit200k)) continue;
      const disk = readText(root, r.path);
      if (disk === null) continue;
      const fm = parseFrontmatter(disk);
      const offset = disk.split('\n').length - fm.body.split('\n').length;
      const { text, lineMap } = stripHtmlCommentsMapped(fm.body);
      const limits = [{ limit: config.truncationLimit, window: configuredWindow(config) }];
      if (config.truncationLimit200k < config.truncationLimit) limits.push({ limit: config.truncationLimit200k, window: '200K' });
      for (const { limit, window } of limits) {
        const t = truncation(text, limit, loc.safety);
        if (!t) continue;
        t.cutLine = (lineMap[t.cutLine - 1] ?? t.cutLine) + offset;
        for (const h of t.lostSafetyHits) h.line = (lineMap[h.line - 1] ?? h.line) + offset;
        add(r.path, r.chars, window, limit, t);
      }
    }
  }
  return out;
}

/** Lost safety hits grouped by line: [{line, words}]. */
function hitLines(hits) {
  const m = new Map();
  for (const h of hits) m.set(h.line, [...(m.get(h.line) ?? []), h.word]);
  return [...m].map(([line, words]) => ({ line, words })).sort((a, b) => a.line - b.line);
}

function truncationFindings(core, cuts) {
  const out = [];
  const win = configuredWindow(core.config);
  for (const [path, { chars, cuts: list }] of cuts) {
    const disk = readText(core.root, path) ?? '';
    const main = list.find((c) => c.window === win);
    if (main) {
      const lines = hitLines(main.t.lostSafetyHits);
      const other = list.find((c) => c !== main);
      const line = lines.length ? lines[0].line : main.t.cutLine + 1;
      let message = `${path} is ${fmt(chars)} chars; on ${win}-window models Claude Code delivers only lines 1-${fmt(main.t.cutLine)}, so ${fmt(main.t.lostChars)} chars never reach the model`;
      message += lines.length ? `, including ${plural(lines.length, 'safety rule line')}.` : '.';
      if (other) message += ` On ${other.window}-window models the cut comes after line ${fmt(other.t.cutLine)}.`;
      const evidence = lines.length
        ? `${path}:${lines[0].line}: ${quote(lineAt(disk, lines[0].line))} (past the cut at line ${main.t.cutLine}; limit ${fmt(main.limit)} chars)`
        : `${path}: ${fmt(chars)} chars delivered against a limit of ${fmt(main.limit)} (${win} window); cut after line ${main.t.cutLine}`;
      out.push(finding('PB003', { file: path, line, key: 'truncation', message, evidence, severity: lines.length ? 'critical' : 'high' }));
    } else {
      const c = list[0];
      const lines = hitLines(c.t.lostSafetyHits);
      let message = `${path} is ${fmt(chars)} chars; on ${c.window}-window models Claude Code cuts it after line ${fmt(c.t.cutLine)} (limit ${fmt(c.limit)} chars) and ${fmt(c.t.lostChars)} chars are lost`;
      message += lines.length ? `, including ${plural(lines.length, 'safety rule line')}.` : '.';
      message += ` Models with the configured ${win} window get the whole file.`;
      const evidence = lines.length
        ? `${path}:${lines[0].line}: ${quote(lineAt(disk, lines[0].line))} (past the ${c.window} cut at line ${c.t.cutLine})`
        : `${path}: ${fmt(chars)} chars against the ${c.window}-window limit of ${fmt(c.limit)}; cut after line ${c.t.cutLine}`;
      out.push(finding('PB003', { file: path, line: c.t.cutLine + 1, key: 'truncation', message, evidence, severity: 'medium' }));
    }
  }
  return out;
}

/**
 * True when `importer` is a `CLAUDE.md` (or `.claude/CLAUDE.md`) and `path` is the `AGENTS.md` that sits with it: the
 * documented bridge that keeps one instruction file for several tools (https://code.claude.com/docs/en/memory#agents-md).
 * Importing the instruction file itself is not an eager import of extra content.
 */
export function isAgentsMdBridge(importer, path) {
  if (posix.basename(importer) !== 'CLAUDE.md') return false;
  return path === joinPath(areaOf(importer), 'AGENTS.md') || path === joinPath(dirOf(importer), 'AGENTS.md');
}

const DATA_EXT = /\.(?:ya?ml|json)$/i;
/** Keys too common to tie a line to one data file. */
const GENERIC_KEYS = new Set(['name', 'path', 'type', 'id', 'title', 'description', 'value', 'key', 'items', 'list', 'data']);
const MAX_RELYING_LINES = 5;

/** Keys of a YAML or JSON data file: `key:` at any indentation, `"key":`; 3+ characters, not generic. */
function dataKeys(text) {
  const keys = new Set();
  for (const m of text.matchAll(/^[ \t-]*([A-Za-z_][\w-]{2,})\s*:(?!\/\/)/gm)) keys.add(m[1]); // `https://…` is a value
  for (const m of text.matchAll(/"([A-Za-z_][\w-]{2,})"\s*:/g)) keys.add(m[1]);
  for (const k of [...keys]) if (GENERIC_KEYS.has(k.toLowerCase())) keys.delete(k);
  return keys;
}

/**
 * Lines of the start files of `d` (the imported file excluded) whose backticked spans name one of `keys` as a word:
 * rules that read the imported data ("never name a client marked `confidential: true`") and lose it with the import.
 */
function linesRelyingOn(core, d, importedPath, keys) {
  const out = [];
  if (keys.size === 0) return out;
  for (const f of d.startup) {
    if (f.path === importedPath || f.status !== 'ok' || f.personal || !PROSE_EXT.test(f.path)) continue;
    const text = readText(core.root, f.path);
    if (text === null) continue;
    text.split('\n').forEach((line, i) => {
      const named = new Set();
      for (const m of line.matchAll(/`([^`]+)`/g)) {
        if (/\/|:\/\//.test(m[1])) continue; // a path or a URL (the data file itself) is not a key
        for (const w of m[1].match(/[A-Za-z_][\w-]*/g) ?? []) if (keys.has(w)) named.add(w);
      }
      if (named.size) out.push({ file: f.path, line: i + 1, keys: [...named] });
    });
  }
  return out;
}

function importFindings(core) {
  const out = [];
  const recordPaths = new Set(core.adr.records.map((r) => r.path));
  const embedded = new Set(core.adr.embedded.map((e) => e.path));
  const seenMissing = new Set();
  const seenEager = new Set();
  for (const d of core.startDirs) {
    for (const f of [...d.startup, ...d.lazy.flatMap((a) => a.files)]) {
      const key = `${f.importedBy}>${f.path}`;
      if (f.reason !== 'import' || f.personal || f.status !== 'missing' || seenMissing.has(key) || inTemplateDir(core, f.importedBy)) continue;
      seenMissing.add(key);
      const site = importSite(core.root, f.importedBy, f.path);
      out.push(finding('PB007', {
        key: `@${f.path}`,
        file: f.importedBy,
        line: site.line,
        message: `${f.importedBy} imports @${site.target}, which does not exist in the repository.`,
        evidence: `${f.importedBy}${site.line ? `:${site.line}` : ''}: @${site.target} → ${f.path} (not found)`,
      }));
    }
    // Only startup imports are eager: a lazy file's imports load with it, on first touch.
    for (const f of d.startup) {
      const key = `${f.importedBy}>${f.path}`;
      if (f.reason !== 'import' || f.personal || f.status !== 'ok' || seenEager.has(key)) continue;
      if (isAgentsMdBridge(f.importedBy, f.path)) continue;
      const data = !PROSE_EXT.test(f.path);
      const history = recordPaths.has(f.path) || embedded.has(f.path) || ARCHIVE_DIR.test(f.path);
      const big = f.tokens >= BIG_IMPORT_TOKENS;
      if (!data && !history && !big) continue;
      seenEager.add(key);
      const site = importSite(core.root, f.importedBy, f.path);
      const kind = history ? 'decision history or an archive' : data ? 'a data file' : 'a large document';
      // `importedPath`: the file the import loads (the finding's `file` is the importer), for consumers that count it.
      const relying = DATA_EXT.test(f.path) ? linesRelyingOn(core, d, f.path, dataKeys(readText(core.root, f.path) ?? '')) : [];
      const relyKeys = [...new Set(relying.flatMap((r) => r.keys))].slice(0, 3);
      const relyNote = relying.length
        ? ` ${plural(relying.length, 'start-file line')} ${relying.length === 1 ? 'names' : 'name'} its keys (${relyKeys.map((k) => `\`${k}\``).join(', ')}): ${relying.length === 1 ? 'it loses' : 'they lose'} that data when the import goes; move what ${relying.length === 1 ? 'it needs' : 'they need'} into the start file.`
        : '';
      out.push({ ...finding('PB001', {
        key: f.path,
        file: f.importedBy,
        line: site.line,
        message: `${f.importedBy} imports ${f.path} (${kind}) with @: its ${fmt(f.tokens)} estimated tokens load at every session start, and an import does not defer loading.${relyNote}`,
        evidence: `${f.importedBy}${site.line ? `:${site.line}` : ''}: @${site.target} → ${f.path}, ${fmt(f.chars)} chars, hop ${f.hop}${relying.length ? `; relies on its keys: ${relying.slice(0, MAX_RELYING_LINES).map((r) => `${r.file}:${r.line}`).join(', ')}${relying.length > MAX_RELYING_LINES ? ` and ${relying.length - MAX_RELYING_LINES} more` : ''}` : ''}`,
        tokens: f.tokens,
        severity: big ? 'high' : 'medium',
      }), importedPath: f.path });
    }
  }
  return out;
}

function bloatFindings(core, cuts) {
  const out = [];
  const { claudeMdLineWarn, lazyCharWarn } = core.config;
  const startup = new Map();
  const lazy = new Map();
  for (const d of core.startDirs) {
    for (const f of d.startup) if (f.status === 'ok' && !f.personal && PROSE_EXT.test(f.path)) startup.set(f.path, f);
    for (const a of d.lazy) for (const f of a.files) if (f.status === 'ok' && !f.personal && f.reason !== 'skill-listing') lazy.set(f.path, f);
  }
  // A file a root session loads at start costs every session; an area's CLAUDE.md costs only the sessions that start
  // in or touch that area (its share of a start directory's budget is PB018's), so its length is low.
  const root = core.startDirs.find((d) => d.dir === '');
  const everySession = root ? new Set(root.startup.map((f) => f.path)) : new Set(startup.keys());
  const done = new Set();
  for (const [path, f] of [...startup, ...lazy]) {
    if (done.has(path) || cuts.has(path)) continue;
    done.add(path);
    const isClaudeMd = path === 'CLAUDE.md' || path.endsWith('/CLAUDE.md');
    if ((startup.has(path) || isClaudeMd) && f.lines > claudeMdLineWarn) {
      out.push(finding('PB002', {
        key: 'lines',
        file: path,
        line: null,
        message: `${path} has ${fmt(f.lines)} lines (${fmt(f.tokens)} estimated tokens); the documented target is under ${claudeMdLineWarn} lines per CLAUDE.md file.`,
        evidence: `${path}: ${fmt(f.lines)} lines, ${fmt(f.chars)} chars as delivered${everySession.has(path) ? ', loaded at session start' : startup.has(path) ? ', loaded at session start only in its area, and on first touch of it' : ', loaded on first touch of its area'}`,
        tokens: f.tokens,
        severity: everySession.has(path) ? 'medium' : 'low',
      }));
    } else if (!startup.has(path) && f.chars > lazyCharWarn) {
      out.push(finding('PB002', {
        key: 'lazy-size',
        file: path,
        line: null,
        message: `${path} adds ${fmt(f.chars)} chars (${fmt(f.tokens)} estimated tokens) the first time the agent touches its area.`,
        evidence: `${path}: ${fmt(f.chars)} chars as delivered, warning threshold ${fmt(lazyCharWarn)}`,
        tokens: f.tokens,
      }));
    }
  }
  return out;
}

function lateSafetyFindings(core) {
  const out = [];
  // Only lazily loaded files (nested `CLAUDE.md`, their imports, path rules) between half of the configured cap and
  // the cap itself: their tail is what the cap cuts first if they grow. A file already over the cap is PB003's. The
  // size is that of the injected text (frontmatter and HTML comments stripped), as PB003 measures it. Startup files
  // were delivered whole up to 45,000 chars (measured; larger untested), and position itself has no measured effect on
  // adherence, so startup files are not checked.
  const limit = core.config.truncationLimit;
  const lazyFiles = core.startDirs.flatMap((d) => d.lazy.flatMap((a) => a.files.map((f) => f.path)));
  const rules = new Set(core.startDirs.flatMap((d) => d.pathRules.filter((r) => !r.parseError).map((r) => r.path)));
  const loaded = new Set([...lazyFiles, ...rules]);
  for (const [path, { text }] of core.texts) {
    if (!loaded.has(path)) continue;
    const injected = stripHtmlCommentsMapped(rules.has(path) ? parseFrontmatter(text).body : text).text;
    const chars = charCount(injected);
    if (chars < limit * NEAR_CAP_SHARE || chars > limit) continue;
    const total = text.replace(/\n$/, '').split('\n').length;
    if (total <= core.config.claudeMdLineWarn) continue;
    const from = Math.ceil(total * LATE_SHARE);
    const late = [];
    for (const { line, text: l } of proseLinesOf(new Map([[path, text]]))) {
      if (line <= from) continue;
      if (core.loc.safety.some((re) => re.test(l))) late.push({ line, text: l });
    }
    if (late.length === 0) continue;
    out.push(finding('PB004', {
      key: 'late-safety',
      file: path,
      line: late[0].line,
      message: `${path} has ${plural(late.length, 'safety rule line')} in its last 30% (after line ${fmt(from)} of ${fmt(total)}), and at ${fmt(chars)} chars it is past half of the ${fmt(limit)}-char cap that would cut that tail first.`,
      evidence: `${path}:${late[0].line}: ${quote(late[0].text)}`,
      confidence: 'medium',
    }));
  }
  return out;
}

function ruleFindings(core) {
  const out = [];
  const seen = new Set();
  for (const d of core.startDirs) {
    for (const r of d.pathRules) {
      if (seen.has(r.path)) continue;
      seen.add(r.path);
      const disk = readText(core.root, r.path) ?? '';
      if (r.parseError) {
        const line = Number(/^line (\d+)/.exec(r.parseError)?.[1] ?? 1);
        out.push(finding('PB010', {
          key: 'frontmatter',
          file: r.path,
          line,
          message: `${r.path} has frontmatter that does not parse, so its paths are ignored and the rule loads at every session start (${fmt(r.tokens)} estimated tokens).`,
          evidence: `${r.path}:${line}: ${r.parseError.replace(/^line \d+: /, '')}`,
          tokens: r.tokens,
        }));
        continue;
      }
      const pathsLine = lineOf(disk, /^paths\s*:/);
      for (const glob of r.globs.filter(isMixedConcern)) {
        out.push(finding('PB009', {
          key: `glob:${glob}`,
          file: r.path,
          line: pathsLine,
          message: `${r.path} loads on every ${glob} file; that file type mixes markup and logic, so the rule also loads for changes it is not about.`,
          evidence: `${r.path}${pathsLine ? `:${pathsLine}` : ''}: paths ${glob}, ${fmt(r.matchCount)} tracked files match`,
          confidence: 'medium',
        }));
      }
      if (r.matchCount > 30 && (r.mixedConcern || r.matchShare >= 0.5)) {
        const pct = Math.round(r.matchShare * 100);
        out.push(finding('PB006', {
          key: 'over-loading',
          file: r.path,
          line: pathsLine,
          message: `${r.path} (${fmt(r.tokens)} estimated tokens) loads on ${fmt(r.matchCount)} tracked files, ${pct}% of the files under its directory${r.mixedConcern ? ', through a mixed-concern glob' : ''}.`,
          evidence: `${r.path}: paths ${r.globs.join(', ')}; ${fmt(r.matchCount)} matches, share ${pct}%`,
          tokens: r.tokens,
          confidence: r.mixedConcern && r.tokens >= 500 ? 'medium' : 'low',
        }));
      }
    }
  }
  return out;
}

const MAX_BELOW_NAMED = 5;
/** `dir` is a strict ancestor of `other` ('' is the root). */
const isAncestor = (dir, other) => dir !== other && (dir === '' || other.startsWith(`${dir}/`));

/**
 * PB018, attributed: a start directory over its budget gets its own finding when nothing it inherits is already over
 * (its own files push it over) or when its own files alone are over. Otherwise the overrun is the same files' as the
 * nearest ancestor start directory's, and the directory is named in that ancestor's finding instead: a short
 * `CLAUDE.md` under an area that is already over adds no finding of its own. Inherited = the committed startup files
 * that the nearest ancestor start directory of the scan also loads; with no such ancestor, everything is own.
 */
function budgetFindings(core) {
  const committedOf = (d) => d.startup.filter((f) => f.status === 'ok' && !f.personal && (!core.files.git || core.files.tracked.has(f.path)));
  const over = core.startDirs.filter((d) => d.budget.limit !== null && d.budget.tokens > d.budget.limit);
  const parentOf = new Map();
  for (const d of core.startDirs) {
    const ancestors = core.startDirs.filter((p) => isAncestor(p.dir, d.dir));
    parentOf.set(d.dir, ancestors.sort((x, y) => y.dir.length - x.dir.length)[0] ?? null);
  }
  const reported = new Set();
  for (const d of over) {
    const parent = parentOf.get(d.dir);
    if (parent === null) {
      reported.add(d.dir);
      continue;
    }
    const fromParent = new Set(committedOf(parent).map((f) => f.path));
    const inherited = committedOf(d).filter((f) => fromParent.has(f.path)).reduce((n, f) => n + f.tokens, 0);
    const own = d.budget.tokens - inherited;
    if (inherited <= d.budget.limit || own > d.budget.limit) reported.add(d.dir);
  }
  // each directory not reported joins the finding of its nearest reported ancestor
  const below = new Map([...reported].map((dir) => [dir, []]));
  for (const d of over) {
    if (reported.has(d.dir)) continue;
    let up = parentOf.get(d.dir);
    while (up !== null && !reported.has(up.dir)) up = parentOf.get(up.dir);
    if (up === null) {
      reported.add(d.dir); // no reported ancestor: keep its own finding
      below.set(d.dir, []);
    } else below.get(up.dir).push(d.dir);
  }

  const byDir = new Map(over.map((d) => [d.dir, d]));
  const make = (d, dirs) => {
    const b = d.budget;
    const committed = committedOf(d);
    const own = joinPath(d.dir, 'CLAUDE.md');
    const file = committed.some((f) => f.path === own) ? own : (committed[0]?.path ?? null);
    const top = [...committed].sort((a, b2) => b2.tokens - a.tokens).slice(0, 3).map((f) => `${f.path} ${fmt(f.tokens)}`);
    const clearOf = (x) => x.budget.tokens > x.budget.limit * 1.2;
    const folded = dirs.map((x) => byDir.get(x));
    // the finding speaks for the folded directories too: high when any of them is clearly over
    const clear = clearOf(d) || folded.some(clearOf);
    const largest = folded.reduce((m, x) => (x.budget.tokens > (m?.budget.tokens ?? b.tokens) ? x : m), null);
    const named = dirs.slice(0, MAX_BELOW_NAMED).map(showDir).join(', ') + (dirs.length > MAX_BELOW_NAMED ? ` and ${dirs.length - MAX_BELOW_NAMED} more` : '');
    const tail = dirs.length
      ? ` The same files also load in ${plural(dirs.length, 'start directory', 'start directories')} below it (${named}), which add their own files on top${largest ? `; the largest, ${showDir(largest.dir)}, loads ${fmt(largest.budget.tokens)}` : ''}.`
      : '';
    return atStartDir(finding('PB018', {
      key: `start:${d.dir}`,
      file,
      line: null,
      message: `A session started in ${showDir(d.dir)} loads ${fmt(b.tokens)} estimated tokens of committed instructions before the first prompt; the class ${b.class} budget is ${fmt(b.limit)}${clearOf(d) ? '' : ' (over by less than the estimate\'s 20% error margin)'}.${tail}`,
      evidence: `largest startup files (estimated tokens): ${top.join('; ')}`,
      tokens: b.tokens - b.limit,
      severity: clear ? 'high' : 'medium',
      confidence: clear ? 'high' : 'medium',
    }), d.dir);
  };

  // A kept ancestor finding must not hide what was folded into it: those directories come back on their own.
  const kept = keptBy(core.config);
  const out = [];
  for (const d of over) {
    if (!reported.has(d.dir)) continue;
    const dirs = (below.get(d.dir) ?? []).sort();
    const f = make(d, dirs);
    out.push(f);
    if (dirs.length && kept(f)) for (const x of dirs) out.push(make(byDir.get(x), []));
  }
  return out;
}

export function loadingFindings(core) {
  const cuts = cutsByPath(core);
  return [
    ...importFindings(core),
    ...bloatFindings(core, cuts),
    ...truncationFindings(core, cuts),
    ...lateSafetyFindings(core),
    ...ruleFindings(core),
    ...budgetFindings(core),
  ];
}
