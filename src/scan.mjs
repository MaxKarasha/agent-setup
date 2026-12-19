// `scan`: every scanner module run over one repository, assembled into the ScanResult that reports, the CI check and
// the audit skill read. The result never holds a raw secret: settings appear as counts and redacted strings only.
// Nothing is written into the repository. Runtime imports: node:* and sibling modules only.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listFiles, readText } from './files.mjs';
import { loadConfig } from './config.mjs';
import { globToRegExp } from './globs.mjs';
import { locales } from './locales/index.mjs';
import { lazyAreas, pathRules, startupSet } from './loadmodel.mjs';
import { listSkills } from './skills.mjs';
import { findSecrets, hooksOf, personalLayer, readSettings, runSessionStartHooks, settingsGotchas, mergePermissions } from './settings.mjs';
import { extractPointers, isArchivePointer, isOverBroad, resolvePointerPath } from './pointers.mjs';
import { detectAdrs } from './adr.mjs';
import { parseRulesIndex, validateRegistry } from './registry.mjs';
import { profile } from './profile.mjs';
import { frameworkDrift } from './drift.mjs';
import { interop } from './interop.mjs';
import { configOverlap } from './overlap.mjs';
import { areaOf, isExcluded, joinPath } from './paths.mjs';
import { charCount, estimateTokens } from './tokens.mjs';
import { deterministicFindings, candidatesOf } from './findings.mjs';

export const TOOL_NAME = 'agent-setup';

/** Version from package.json, read once. */
export const VERSION = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')).version;

const PROSE_EXT = /\.(?:md|mdx|markdown|txt)$/i;
const RULE_FILE = /(?:^|\/)\.claude\/rules\/.+\.md$/;
const SKILL_FILE = /^(?:(.*)\/)?\.claude\/skills\/[^/]+\/SKILL\.md$/;
const SETTINGS_FILE = /(?:^|\/)\.claude\/settings(?:\.local)?\.json$/;
const ARCHIVE_DIR = /(?:^|\/)(?:archive|archived|handoffs?|old|deprecated)\//i;

/** '' for the root, POSIX, no leading './' or trailing '/'. */
export function normDir(dir) {
  const d = String(dir ?? '')
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/\/+$/, '');
  return d === '.' ? '' : d;
}

/** How a directory is shown in output: '.' for the root. */
export const showDir = (d) => (d === '' ? '.' : d);

/** Inventory without the paths `config.ignore` names (globs; a pattern ending in '/' is a directory prefix). */
export function inventory(root, config) {
  const files = listFiles(root);
  const patterns = (config.ignore ?? []).map((g) => (g.endsWith('/') ? { prefix: g } : { re: globToRegExp(g) }));
  if (patterns.length === 0) return files;
  const keep = (rel) => !patterns.some((p) => (p.prefix ? rel.startsWith(p.prefix) : p.re.test(rel)));
  return { git: files.git, tracked: new Set([...files.tracked].filter(keep)), all: new Set([...files.all].filter(keep)) };
}

/** Directories with their own CLAUDE.md (or .claude/CLAUDE.md), below the root. */
function areaDirs(files) {
  const out = new Set();
  for (const rel of files.all) {
    if (isExcluded(rel) || basename(rel) !== 'CLAUDE.md') continue;
    const a = areaOf(rel);
    if (a !== '') out.add(a);
  }
  return [...out].sort();
}

/** Sum of entries that reach the model (status ok, personal or external). */
function sum(entries) {
  const delivered = entries.filter((f) => f.status === 'ok' || f.status === 'personal' || f.status === 'external');
  return { chars: delivered.reduce((n, f) => n + f.chars, 0), tokens: delivered.reduce((n, f) => n + f.tokens, 0), label: 'estimated' };
}

/** Load model for one start directory. */
function startDirOf(root, dir, ctx, cls) {
  const startup = startupSet(root, dir, ctx);
  const tracked = startup.filter((f) => f.status === 'ok' && !f.personal && (!ctx.files.git || ctx.files.tracked.has(f.path)));
  const limit = ctx.config.budgets[cls] ?? null;
  const t = sum(tracked);
  return {
    dir,
    startup,
    total: sum(startup),
    tracked: t,
    budget: { class: cls, limit, tokens: t.tokens, over: limit !== null && t.tokens > limit, label: 'estimated' },
    pathRules: pathRules(root, dir, ctx),
    lazy: lazyAreas(root, dir, ctx),
  };
}

/**
 * Instruction files whose text the content checks read: every CLAUDE.md and `.claude/rules` file, and the prose files
 * startup sets and lazy areas import. Generated files (Ruler, rulesync) and personal files are left out: their fix
 * belongs elsewhere. Returns Map path → {text, alwaysOn}.
 */
function instructionTexts(root, files, dirs, generated) {
  const paths = new Set();
  for (const rel of files.all) {
    if (isExcluded(rel)) continue;
    if (basename(rel) === 'CLAUDE.md' || RULE_FILE.test(rel)) paths.add(rel);
  }
  const alwaysOn = new Set();
  for (const d of dirs) {
    for (const f of d.startup) {
      if (f.status !== 'ok' || f.personal) continue;
      alwaysOn.add(f.path);
      if (f.reason === 'import' && PROSE_EXT.test(f.path)) paths.add(f.path);
    }
    for (const a of d.lazy) for (const f of a.files) if (f.reason === 'import' && f.status === 'ok' && !f.personal && PROSE_EXT.test(f.path)) paths.add(f.path);
  }
  const out = new Map();
  for (const p of [...paths].sort()) {
    if (generated.has(p)) continue;
    const text = readText(root, p);
    if (text !== null) out.set(p, { text, alwaysOn: alwaysOn.has(p) });
  }
  return out;
}

/** Pointers of every instruction file, resolved, with their trigger and target facts. */
function pointersOf(root, files, texts, loc) {
  const sizes = new Map();
  const sizeOf = (path) => {
    if (!sizes.has(path)) {
      const t = path ? readText(root, path) : null;
      sizes.set(path, t === null ? null : { chars: charCount(t), tokens: estimateTokens(t) });
    }
    return sizes.get(path);
  };
  const out = [];
  for (const [file, { text }] of texts) {
    for (const p of extractPointers(text, files)) {
      const r = resolvePointerPath(root, file, p.target, files);
      const size = r.status === 'missing' || r.path === null ? null : sizeOf(r.path);
      const archived = isArchivePointer(p.target, loc);
      out.push({
        file,
        line: p.line,
        target: p.target,
        path: r.path,
        status: r.status,
        overBroad: isOverBroad(p.lineText, loc),
        archive: archived ? (ARCHIVE_DIR.test(p.target.replace(/\\/g, '/')) ? 'dir' : 'dated') : null,
        targetChars: size?.chars ?? null,
        targetTokens: size?.tokens ?? null,
        lineText: p.lineText,
      });
    }
  }
  return out;
}

/** Hooks of the root settings with where they are defined. `rawCommand` stays non-enumerable (never serialized). */
function hooksWithSource(s, sharedText, localText) {
  const out = [];
  for (const [source, data, file, text] of [['shared', s.shared, s.sharedPath, sharedText], ['local', s.local, s.localPath, localText]]) {
    for (const h of hooksOf(data)) {
      const needle = JSON.stringify(h.rawCommand).slice(1, -1);
      const idx = (text ?? '').split('\n').findIndex((l) => l.includes(needle));
      const hook = { event: h.event, matcher: h.matcher, command: h.command, source, file, line: idx === -1 ? null : idx + 1 };
      Object.defineProperty(hook, 'rawCommand', { value: h.rawCommand, enumerable: false });
      out.push(hook);
    }
  }
  return out;
}

/** Secrets in agent configuration and instruction files, one entry per occurrence, masked. */
function secretsOf(root, files, areas) {
  const paths = new Set();
  for (const rel of files.all) {
    if (isExcluded(rel)) continue;
    const name = basename(rel);
    if (SETTINGS_FILE.test(rel) || name === '.mcp.json' || name === 'CLAUDE.md' || name === 'CLAUDE.local.md' || RULE_FILE.test(rel) || SKILL_FILE.test(rel)) paths.add(rel);
  }
  // personal files are usually gitignored, so they are not in the inventory
  for (const d of ['', ...areas]) for (const name of ['CLAUDE.local.md', '.claude/settings.local.json']) paths.add(joinPath(d, name));
  const out = [];
  for (const file of [...paths].sort()) {
    const text = readText(root, file);
    if (text === null) continue;
    text.split('\n').forEach((lineText, i) => {
      // a run of 8 identical characters ("sk-xxxxxxxx…") reads as a documentation placeholder, not a live credential
      const placeholder = /([A-Za-z0-9])\1{7,}/.test(lineText);
      for (const s of findSecrets(lineText)) out.push({ file, line: i + 1, kind: s.kind, masked: s.masked, tracked: files.git ? files.tracked.has(file) : true, placeholder });
    });
  }
  return out;
}

/** Every skill of the repository: the root `.claude/skills` and those of subdirectories. */
function skillsOf(root, files) {
  const dirs = new Set(['']);
  for (const rel of files.all) {
    const m = SKILL_FILE.exec(rel);
    if (m && !isExcluded(rel)) dirs.add(m[1] ?? '');
  }
  return [...dirs].sort().flatMap((d) => listSkills(root, d));
}

function registryOf(root, files, config, adr) {
  const path = normDir(config.rulesIndex);
  if (path === '' || !files.all.has(path)) return { path: null, rows: [], issues: [] };
  const { rows, errors } = parseRulesIndex(readText(root, path) ?? '');
  const issues = [
    ...errors.map((e) => ({ code: 'parse', id: null, line: e.line, detail: e.detail })),
    ...validateRegistry(rows, { root, files, adr }),
  ];
  return { path, rows, issues };
}

/**
 * Everything the checks need, including values that never leave the process (instruction texts, raw settings).
 * `scan` serializes the safe part.
 */
export function collect(root, { runHooks = false, startDirs = null, area = null, home = homedir() } = {}) {
  const config = loadConfig(root);
  const files = inventory(root, config);
  const loc = locales(config.locales);
  const ctx = { config, files, loc, listSkills, home };
  const prof = profile(root, files, config);
  const areas = areaDirs(files);
  const requested = area !== null ? [area] : (startDirs ?? config.startDirs ?? ['', ...areas]);
  const dirs = [...new Set(requested.map(normDir))].map((d) => startDirOf(root, d, ctx, prof.class));

  const inter = interop(root, files);
  const texts = instructionTexts(root, files, dirs, new Set(inter.generated));
  const plainTexts = new Map([...texts].map(([p, v]) => [p, v.text]));
  const adr = detectAdrs(root, files, config, loc);

  const s = readSettings(root, '');
  const sharedText = readText(root, s.sharedPath);
  const localText = readText(root, s.localPath);
  const hooks = hooksWithSource(s, sharedText, localText);

  return {
    root,
    config,
    files,
    loc,
    home,
    area: area === null ? null : normDir(area),
    profile: prof,
    areas,
    startDirs: dirs,
    personal: personalLayer(root, { home }),
    skills: skillsOf(root, files),
    texts,
    pointers: pointersOf(root, files, texts, loc),
    adr,
    registry: registryOf(root, files, config, adr),
    drift: frameworkDrift(root, files, plainTexts),
    interop: inter,
    overlap: configOverlap(root, files, plainTexts),
    settings: { ...s, sharedText, localText, gotchas: settingsGotchas(mergePermissions(s.shared, s.local)) },
    hooks,
    hookRuns: runHooks ? runSessionStartHooks(root, '') : null,
    secrets: secretsOf(root, files, areas),
  };
}

const count = (settings, list) => (Array.isArray(settings?.permissions?.[list]) ? settings.permissions[list].length : 0);

/** Settings as counts and redacted strings: never the raw files. */
function settingsView(core) {
  const s = core.settings;
  const summary = (data, path, error) => ({
    path,
    present: data !== null || error !== null,
    error,
    allowCount: count(data, 'allow'),
    askCount: count(data, 'ask'),
    denyCount: count(data, 'deny'),
  });
  return {
    shared: summary(s.shared, s.sharedPath, s.sharedError),
    local: { ...summary(s.local, s.localPath, s.localError), tracked: s.localTracked },
    localAllowCount: count(s.local, 'allow'),
    secrets: core.secrets.map((x) => ({ file: x.file, line: x.line, kind: x.kind, masked: x.masked, tracked: x.tracked, placeholder: x.placeholder })),
    gotchas: s.gotchas.map((g) => ({ kind: g.kind, rule: g.rule, detail: g.detail })),
  };
}

/**
 * Scan `root`. Options: `runHooks` runs SessionStart hooks (the caller has the user's consent), `startDirs` replaces
 * the default start directories (`.` plus every directory with its own CLAUDE.md, or `config.startDirs`), `area` limits
 * the scan to one area (its start directory and findings in it), `home` replaces the user's home directory.
 * Throws a ConfigError when `.agent-setup.json` is invalid.
 */
export function scan(root, opts = {}) {
  const core = collect(root, opts);
  const { findings, candidates } = resultFindings(core);
  const p = core.profile;
  return {
    schemaVersion: 1,
    tool: { name: TOOL_NAME, version: VERSION },
    root: '.',
    area: core.area === null ? null : showDir(core.area),
    generatedAt: new Date().toISOString(),
    facts: {
      ...core.config.facts,
      git: core.files.git,
      contextWindow: core.config.contextWindow,
      truncationLimit: core.config.truncationLimit,
      truncationLimit200k: core.config.truncationLimit200k,
    },
    profile: { ...p, locLabel: p.locExact ? 'measured' : 'estimated' },
    startDirs: core.startDirs.map((d) => ({
      dir: showDir(d.dir),
      startup: d.startup,
      total: d.total,
      tracked: d.tracked,
      budget: d.budget,
      pathRules: d.pathRules,
      lazy: d.lazy,
    })),
    personal: core.personal.map((f) => ({ ...f, path: f.path.replace(/^~\/\.claude\/projects\/[^/]+\//, '~/.claude/projects/<project>/') })),
    skills: core.skills,
    settings: settingsView(core),
    hooks: core.hooks.map((h) => ({ event: h.event, matcher: h.matcher, command: h.command, source: h.source, file: h.file, line: h.line })),
    hookRuns: core.hookRuns === null ? null : core.hookRuns.map((r) => ({ ...r, label: 'measured' })),
    adr: core.adr,
    registry: core.registry,
    pointers: core.pointers.map(({ lineText, ...rest }) => rest),
    drift: core.drift,
    interop: core.interop,
    overlap: core.overlap,
    findings,
    candidates,
  };
}

/** Findings and candidates; with `area` set, only those in the area or its startup set. */
function resultFindings(core) {
  let findings = deterministicFindings(core, { config: core.config });
  let candidates = candidatesOf(core);
  if (core.area !== null) {
    const inArea = new Set(core.startDirs.flatMap((d) => d.startup.map((f) => f.path)));
    const keep = (file) => file === null || inArea.has(file) || core.area === '' || file.startsWith(`${core.area}/`);
    findings = findings.filter((f) => keep(f.file));
    candidates = candidates.filter((c) => keep(c.file));
  }
  return { findings, candidates };
}
