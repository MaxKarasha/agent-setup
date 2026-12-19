// Load model: what Claude Code puts into context at session start (`startupSet`), what it adds on
// the first touch of a file (`pathRules`, `lazyAreas`), and what a size cap cuts off (`truncation`).
// The facts behind it are measured in docs/research/2026-12-19-loading-facts.md and held in `config.facts`.
// Not modelled (unverified): `.claude/rules` files inside subdirectories that might load lazily with the area.
// Runtime imports: node:* and sibling modules only.
import { readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { readTextState } from './files.mjs';
import { charCount, estimateTokens } from './tokens.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { globToRegExp, isMixedConcern } from './globs.mjs';
import { areaOf, chainOf, joinPath } from './paths.mjs';

/** `@import` depth limit (config constraint): hop 1 is an import of a loaded file, hop 4 the last one followed. */
export const MAX_HOPS = 4;
const RULES_DIR = '.claude/rules';
const RULES_DEPTH = 5;

// A context `ctx` is {config, files, loc, listSkills?, home?}: `files` is listFiles(root), `loc` is
// locales(config.locales), `listSkills(root, dir)` is Task 5's (default: no skills), `home` replaces ~ (default: os.homedir()).

// --- imports -------------------------------------------------------------------

export const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const IMPORT = /(?<![^\s(["'])@([^\s()[\]]+)/g;

/** Imports written as `@path`, outside fenced blocks and inline code. `line` is 1-based. */
export function extractImports(text) {
  const out = [];
  let fence = null;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1][0] === fence.char && f[1].length >= fence.len && f[2].trim() === '') fence = null;
      continue;
    }
    if (f && !(f[1][0] === '`' && f[2].includes('`'))) {
      fence = { char: f[1][0], len: f[1].length };
      continue;
    }
    const visible = line.replace(/(`+)(.+?)\1(?!`)/g, (m) => ' '.repeat(m.length));
    for (const m of visible.matchAll(IMPORT)) {
      const target = m[1].replace(/[.,;:!?)\]}>"'`]+$/, '');
      if (target !== '' && /[/.]/.test(target)) out.push({ target, line: i + 1 });
    }
  }
  return out;
}

// --- reading -------------------------------------------------------------------

const toPosix = (p) => p.split(sep).join('/');

function normDir(dir) {
  const d = String(dir ?? '')
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/\/+$/, '');
  return d === '.' ? '' : d;
}

function lineCount(text) {
  return text === '' ? 0 : text.replace(/\n$/, '').split('\n').length;
}

/**
 * Claude Code removes block-level HTML comments (a `<!-- ... -->` that starts and ends its own lines, outside
 * fenced code) before it injects an instruction file. A comment that never closes is kept.
 * Returns the injected text and `lineMap`: for each kept line (0-based) its 1-based line number in the file on disk.
 */
export function stripHtmlCommentsMapped(text) {
  const lines = text.split('\n');
  const out = [];
  const lineMap = [];
  const keep = (i) => {
    out.push(lines[i]);
    lineMap.push(i + 1);
  };
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1][0] === fence.char && f[1].length >= fence.len && f[2].trim() === '') fence = null;
      keep(i);
      continue;
    }
    if (f && !(f[1][0] === '`' && f[2].includes('`'))) {
      fence = { char: f[1][0], len: f[1].length };
      keep(i);
      continue;
    }
    if (/^ {0,3}<!--/.test(line)) {
      let end = -1;
      for (let j = i; j < lines.length; j++) {
        const from = j === i ? line.indexOf('<!--') + 4 : 0;
        const k = lines[j].indexOf('-->', from);
        if (k !== -1) {
          if (lines[j].slice(k + 3).trim() === '') end = j;
          break;
        }
      }
      if (end !== -1) {
        i = end;
        continue;
      }
    }
    keep(i);
  }
  return { text: out.join('\n'), lineMap };
}

/** The text Claude Code injects for a file: `text` without block-level HTML comments. */
export function stripHtmlComments(text) {
  return stripHtmlCommentsMapped(text).text;
}

/**
 * {state: 'ok', text} | {state: 'missing'} (absent, not a file, unreadable) | {state: 'skipped'} (over 4 MiB) |
 * {state: 'outside'} (a symlink resolves it outside `within`, the repository root; not read). `within: null` for files
 * outside the repository by design: personal and external imports.
 */
function readAbs(abs, within) {
  return readTextState(dirname(abs), basename(abs), { within });
}

/**
 * A LoadedFile. `chars`, `tokens` and `lines` describe `text`, the part the model receives (frontmatter and
 * block HTML comments removed); `diskChars` is the size of the file as stored (`disk`, default `text`).
 */
export function loaded(path, { reason, status = 'ok', personal = false, text = '', disk = text, importedBy, hop, skipReason }) {
  const f = {
    path,
    reason,
    chars: charCount(text),
    diskChars: charCount(disk),
    tokens: estimateTokens(text),
    lines: lineCount(text),
    personal,
    status,
  };
  if (importedBy !== undefined) f.importedBy = importedBy;
  if (hop !== undefined) f.hop = hop;
  if (skipReason !== undefined) f.skipReason = skipReason;
  return f;
}

const tooLarge = (path, opts) => loaded(path, { ...opts, status: 'skipped', skipReason: 'too-large' });
const linkedOutside = (path, opts) => loaded(path, { ...opts, status: 'skipped', skipReason: 'outside-link' });

/** Where an `@target` found in the file `parentRel` points: repo file, `~/` file (personal) or outside the repo. */
function resolveTarget(root, parentRel, target, home) {
  if (target.startsWith('~/')) return { kind: 'personal', abs: join(home, target.slice(2)), path: target };
  const abs = isAbsolute(target) ? target : resolve(root, dirname(parentRel), target);
  const rel = toPosix(relative(root, abs));
  const external = rel === '..' || rel.startsWith('../') || isAbsolute(rel);
  return { kind: external ? 'external' : 'repo', abs, path: rel };
}

/**
 * True for an `@target` that is clearly meant as a file, so a missing one is worth reporting: an explicit
 * `./`, `../`, `~/` or `/` path, a path with a directory and an extension, or a bare name with a document extension.
 * `@user.name` or `@angular/core` in prose is not.
 */
const looksLikePath = (target) =>
  /^(\.{1,2}\/|~\/|\/)/.test(target) ||
  (target.includes('/') ? /\.[A-Za-z0-9]{1,8}$/ : /\.(md|mdx|txt|json|ya?ml)$/i).test(target);

/**
 * Follow the imports of `parents` ({path, text}) breadth-first so each file gets its smallest hop.
 * Appends LoadedFile entries to `out`, records the text of loaded repo files in `texts` and adds every
 * entry to `seen`. A file in `seen` is not loaded twice. Imports of personal and external files are not followed.
 */
function expandImports(root, parents, seen, ctx, out, texts) {
  const home = ctx.home ?? homedir();
  const queue = parents.map((p) => ({ ...p, hop: 0 }));
  for (let q = 0; q < queue.length; q++) {
    const parent = queue[q];
    const hop = parent.hop + 1;
    for (const { target } of extractImports(parent.text)) {
      const r = resolveTarget(root, parent.path, target, home);
      if (seen.has(r.path)) continue;
      const res = readAbs(r.abs, r.kind === 'repo' ? root : null);
      const meta = { reason: 'import', importedBy: parent.path, hop };
      if (res.state === 'missing' && r.kind === 'repo' && !looksLikePath(target)) continue; // a mention, not a pointer
      seen.add(r.path);
      if (r.kind !== 'repo') {
        const personal = r.kind === 'personal';
        if (res.state === 'skipped') out.push(tooLarge(r.path, { ...meta, personal }));
        else {
          const text = res.state === 'ok' ? stripHtmlComments(res.text) : '';
          out.push(loaded(r.path, { ...meta, personal, status: r.kind, text, disk: res.state === 'ok' ? res.text : '' }));
        }
      } else if (res.state === 'outside') {
        out.push(linkedOutside(r.path, meta));
      } else if (res.state === 'missing') {
        out.push(loaded(r.path, { ...meta, status: 'missing' }));
      } else if (hop > MAX_HOPS) {
        out.push(loaded(r.path, { ...meta, status: 'skipped', skipReason: 'max-hops' }));
      } else if (res.state === 'skipped') {
        out.push(tooLarge(r.path, meta));
      } else {
        const { text, lineMap } = stripHtmlCommentsMapped(res.text);
        out.push(loaded(r.path, { ...meta, text, disk: res.text }));
        texts?.set(r.path, { text, lineMap });
        queue.push({ path: r.path, text, hop });
      }
    }
  }
}

// --- rules ---------------------------------------------------------------------

function walkRules(abs, rel, depth, out) {
  let entries;
  try {
    entries = readdirSync(abs, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    const childAbs = join(abs, e.name);
    const childRel = `${rel}/${e.name}`;
    let isDir = e.isDirectory();
    let isFile = e.isFile();
    if (e.isSymbolicLink()) {
      try {
        const st = statSync(childAbs);
        isDir = st.isDirectory();
        isFile = st.isFile();
      } catch {
        continue;
      }
    }
    if (isDir) {
      if (depth < RULES_DEPTH) walkRules(childAbs, childRel, depth + 1, out);
    } else if (isFile && e.name.endsWith('.md')) {
      out.push(childRel);
    }
  }
}

/** Comma-separated globs, commas inside `{}` stay together. */
function splitGlobs(value) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const c of value) {
    if (c === '{') depth++;
    else if (c === '}') depth = Math.max(0, depth - 1);
    if (c === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** The `paths` globs of a rule, or null when it has none (it loads at session start). */
function ruleGlobs(data) {
  const v = data?.paths;
  let list = null;
  if (Array.isArray(v)) list = v.filter((x) => x !== null && x !== '').map(String);
  else if (typeof v === 'string') list = splitGlobs(v);
  return list && list.length > 0 ? list : null;
}

/**
 * Rules of `<dir>/.claude/rules/**.md`. `body` is what the model receives (frontmatter stripped);
 * a rule whose frontmatter does not parse delivers the whole file, and has `globs: null`: it loads at session start.
 * A rule that a symlink sends outside `within` (default `root`) is left out; `within: null` reads it (personal rules).
 */
export function readRules(root, dir, { within = root } = {}) {
  const rels = [];
  walkRules(join(root, joinPath(dir, RULES_DIR)), joinPath(dir, RULES_DIR), 0, rels);
  const rules = [];
  for (const rel of rels) {
    const res = readAbs(join(root, rel), within);
    if (res.state === 'missing' || res.state === 'outside') continue; // a rule linked outside is counted, not modelled
    if (res.state === 'skipped') {
      rules.push({ rel, skipped: true });
      continue;
    }
    const fm = parseFrontmatter(res.text);
    const globs = fm.error ? null : ruleGlobs(fm.data);
    rules.push({ rel, text: res.text, body: stripHtmlComments(fm.error ? res.text : fm.body), error: fm.error, globs });
  }
  return rules;
}

/** Directories whose `.claude/rules` apply to a session started in `dir`. */
function ruleDirs(dir, ctx) {
  return ctx.config.facts.inheritDotClaudeFromAncestors ? chainOf(dir) : [dir];
}

// --- memory files ---------------------------------------------------------------

// Project memory of a directory: `CLAUDE.md` or its documented twin `.claude/CLAUDE.md`, plus the personal `CLAUDE.local.md`.
const MEMORY_FILES = [
  ['CLAUDE.md', 'ancestor', false],
  ['.claude/CLAUDE.md', 'ancestor', false],
  ['CLAUDE.local.md', 'personal', true],
];

/** Load the memory files of directory `d` into `out`; texts of loaded files go to `texts` and, if `follow`, to `parents`. */
function loadMemoryFiles(root, d, { out, seen, parents, texts, follow }) {
  for (const [name, reason, personal] of MEMORY_FILES) {
    const rel = joinPath(d, name);
    const res = readAbs(join(root, rel), root);
    if (res.state === 'missing') continue;
    seen.add(rel);
    if (res.state === 'skipped' || res.state === 'outside') {
      out.push((res.state === 'skipped' ? tooLarge : linkedOutside)(rel, { reason, personal }));
      continue;
    }
    const { text, lineMap } = stripHtmlCommentsMapped(res.text);
    out.push(loaded(rel, { reason, personal, status: personal ? 'personal' : 'ok', text, disk: res.text }));
    texts?.set(rel, { text, lineMap });
    if (follow) parents.push({ path: rel, text });
  }
}

// --- startup -------------------------------------------------------------------

/**
 * Everything a session started in `startDir` has in context before the first prompt (repository part):
 * `CLAUDE.md` and `CLAUDE.local.md` from the root down to `startDir`, the `.claude/rules` files without
 * `paths` (or whose frontmatter does not parse), and their `@imports`. Imports of ancestor files are not
 * expanded unless `facts.ancestorImportsLoad` (measured). Startup files are modelled whole
 * (`facts.startupFilesTruncated`): delivered whole up to 45,000 chars (measured); larger untested.
 */
export function startupSet(root, startDir, ctx) {
  const dir = normDir(startDir);
  const facts = ctx.config.facts;
  const importsLoad = (d) => d === dir || facts.ancestorImportsLoad;
  const out = [];
  const seen = new Set();
  const parents = [];

  for (const d of chainOf(dir)) loadMemoryFiles(root, d, { out, seen, parents, texts: null, follow: importsLoad(d) });

  for (const d of ruleDirs(dir, ctx)) {
    for (const rule of readRules(root, d)) {
      if (rule.skipped) {
        seen.add(rule.rel);
        out.push(tooLarge(rule.rel, { reason: 'rule' }));
      } else if (rule.globs === null) {
        seen.add(rule.rel);
        out.push(loaded(rule.rel, { reason: 'rule', text: rule.body, disk: rule.text }));
        if (importsLoad(d)) parents.push({ path: rule.rel, text: rule.body });
      }
    }
  }

  expandImports(root, parents, seen, ctx, out, null);
  return out;
}

// --- path rules ----------------------------------------------------------------

/** Tracked files (all walked files outside a git work tree). */
function trackedList(files) {
  return [...(files.git ? files.tracked : files.all)];
}

/** Directory segments before the first glob character; the last segment (the file part) never counts. */
function literalDirPrefix(glob) {
  const segs = glob.replace(/\\/g, '/').replace(/^\.\//, '').split('/');
  const out = [];
  for (let i = 0; i < segs.length - 1; i++) {
    if (/[*?[\]{}]/.test(segs[i])) break;
    out.push(segs[i]);
  }
  return out;
}

/** The deepest directory that is a literal prefix of every glob. */
function commonPrefix(globs) {
  const all = globs.map(literalDirPrefix);
  const first = all[0] ?? [];
  let n = 0;
  while (n < first.length && all.every((p) => p[n] === first[n])) n++;
  return first.slice(0, n).join('/');
}

/**
 * Rules with `paths`, which load on the first Read/Write/Edit of a matching file, plus rules whose frontmatter
 * does not parse (`parseError` set, no globs: they load at session start instead). `matchCount` is the number of
 * tracked files matching; `matchShare` divides it by the tracked files under the deepest literal directory prefix of the globs.
 */
export function pathRules(root, startDir, ctx) {
  const dir = normDir(startDir);
  const tracked = trackedList(ctx.files);
  const out = [];
  for (const d of ruleDirs(dir, ctx)) {
    // globs are relative to the directory that holds `.claude`
    const scope = d === '' ? tracked : tracked.filter((f) => f.startsWith(`${d}/`)).map((f) => f.slice(d.length + 1));
    for (const rule of readRules(root, d)) {
      if (rule.skipped) continue;
      const base = { path: rule.rel, chars: charCount(rule.body), tokens: estimateTokens(rule.body) };
      if (rule.error) {
        out.push({ ...base, globs: [], matchCount: 0, matchShare: 0, mixedConcern: false, parseError: rule.error });
      } else if (rule.globs !== null) {
        const res = rule.globs.map(globToRegExp);
        const matchCount = scope.filter((f) => res.some((re) => re.test(f))).length;
        const prefix = commonPrefix(rule.globs);
        const under = prefix === '' ? scope.length : scope.filter((f) => f.startsWith(`${prefix}/`)).length;
        out.push({
          ...base,
          globs: rule.globs,
          matchCount,
          matchShare: under === 0 ? 0 : matchCount / under,
          mixedConcern: rule.globs.some(isMixedConcern),
          parseError: null,
        });
      }
    }
  }
  return out;
}

// --- truncation ----------------------------------------------------------------

/**
 * What a size cap cuts off. Null when `text` has at most `limit` chars (code points). Otherwise the model gets
 * the whole lines that fit (a newline counts), measured as a cut at a line boundary. `cutLine` is the last
 * delivered line (1-based; if even the first line is longer than the limit, it is delivered in part and `cutLine` is 1),
 * `lostChars` the rest, `lostSafetyHits` every `safety` pattern found on a lost line ({line, word: matched text}).
 */
export function truncation(text, limit, safety = []) {
  const total = charCount(text);
  if (total <= limit) return null;
  const parts = text.split('\n');
  const endsWithNewline = parts[parts.length - 1] === '';
  if (endsWithNewline) parts.pop();
  let used = 0;
  let cut = 0;
  for (; cut < parts.length; cut++) {
    const len = charCount(parts[cut]) + (cut < parts.length - 1 || endsWithNewline ? 1 : 0);
    if (used + len > limit) break;
    used += len;
  }
  if (cut === 0) {
    cut = 1;
    used = limit;
  }
  const patterns = safety.map((re) => (re.global || re.sticky ? new RegExp(re.source, re.flags.replace(/[gy]/g, '')) : re));
  const lostSafetyHits = [];
  for (let i = cut; i < parts.length; i++) {
    for (const re of patterns) {
      const m = re.exec(parts[i]);
      if (m) lostSafetyHits.push({ line: i + 1, word: m[0] });
    }
  }
  return { cutLine: cut, lostChars: total - used, lostSafetyHits };
}

// --- lazy areas ----------------------------------------------------------------

/**
 * Directories below `startDir` whose `CLAUDE.md`, `.claude/CLAUDE.md` and `CLAUDE.local.md` (with their imports, and the model-invocable skills of
 * `ctx.listSkills`) join the context when the agent first reads, writes or edits a file there. Files already
 * loaded at startup are not counted again. `files[].chars` is the injected size (block HTML comments removed) and
 * `diskChars` the size on disk; `chars` and `tokens` of the area sum the files. `truncation` is computed on the
 * injected text, but `cutLine` and hit lines are translated to line numbers in the file on disk; `lostChars` counts injected chars. `truncation` lists every cut, against `config.truncationLimit` (window `1M`, or `200K` when
 * `contextWindow` is 200000 or less) and, when it is stricter, against `config.truncationLimit200k`.
 */
export function lazyAreas(root, startDir, ctx) {
  const dir = normDir(startDir);
  const cfg = ctx.config;
  const safety = ctx.loc?.safety ?? [];
  const below = (d) => d !== '' && d !== dir && (dir === '' || d.startsWith(`${dir}/`));

  const dirs = new Set();
  for (const f of ctx.files.all) {
    if (basename(f) === 'CLAUDE.md') {
      const area = areaOf(f);
      if (below(area)) dirs.add(area);
    }
    if (ctx.listSkills) {
      const m = /^(.+?)\/\.claude\/skills\//.exec(f);
      if (m && below(m[1])) dirs.add(m[1]);
    }
  }

  const limits = [{ limit: cfg.truncationLimit, window: cfg.contextWindow <= 200000 ? '200K' : '1M' }];
  if (cfg.truncationLimit200k < cfg.truncationLimit) limits.push({ limit: cfg.truncationLimit200k, window: '200K' });

  const atStartup = startupSet(root, dir, ctx).map((f) => f.path);
  const areas = [];
  for (const d of [...dirs].sort()) {
    const files = [];
    const texts = new Map();
    const seen = new Set(atStartup);
    const parents = [];
    loadMemoryFiles(root, d, { out: files, seen, parents, texts, follow: true });
    expandImports(root, parents, seen, ctx, files, texts);

    for (const s of ctx.listSkills ? ctx.listSkills(root, d) : []) {
      if (!s.modelInvocable) continue;
      files.push({ path: s.path, reason: 'skill-listing', chars: s.descChars, diskChars: s.descChars, tokens: s.tokens, lines: 1, personal: false, status: 'ok' });
    }

    const cuts = [];
    for (const [path, { text, lineMap }] of texts) {
      for (const { limit, window } of limits) {
        const t = truncation(text, limit, safety);
        if (!t) continue;
        // `truncation` counts lines of the injected text; findings cite the file on disk
        t.cutLine = lineMap[t.cutLine - 1] ?? t.cutLine;
        for (const h of t.lostSafetyHits) h.line = lineMap[h.line - 1] ?? h.line;
        cuts.push({ path, t, window });
      }
    }
    areas.push({
      dir: d,
      files,
      chars: files.reduce((n, f) => n + f.chars, 0),
      tokens: files.reduce((n, f) => n + f.tokens, 0),
      truncation: cuts,
    });
  }
  return areas;
}
