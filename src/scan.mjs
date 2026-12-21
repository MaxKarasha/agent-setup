// `scan`: every scanner module run over one repository, assembled into the ScanResult that reports, the CI check and
// the audit skill read. The result never holds a raw secret: settings appear as counts and redacted strings only, and
// every string of the result passes through `redactSecretsStrict` at the end. Nothing is written into the repository. Runtime imports: node:* and sibling modules only.
import { homedir } from 'node:os';
import { basename, posix } from 'node:path';
import { listFiles, readText, takeLinksOutside } from './files.mjs';
import { loadConfig } from './config.mjs';
import { PACKAGE } from './package.mjs';
import { ignoreMatcher } from './globs.mjs';
import { locales } from './locales/index.mjs';
import { extractImports, lazyAreas, pathRules, startupSet, stripHtmlComments } from './loadmodel.mjs';
import { listSkills } from './skills.mjs';
import { personalKnowledge } from './personal-knowledge.mjs';
import { ignoredInstructions } from './ignored-instructions.mjs';
import { findSecrets, hooksOf, personalLayer, readSettings, redactSecretsStrict, runSessionStartHooks, settingsGotchas, mergePermissions } from './settings.mjs';
import { extractPointers, isArchivePointer, isOverBroad, resolvePointerPath } from './pointers.mjs';
import { detectAdrs } from './adr.mjs';
import { parseRulesIndex, validateRegistry } from './registry.mjs';
import { profile } from './profile.mjs';
import { frameworkDrift } from './drift.mjs';
import { interop } from './interop.mjs';
import { configOverlap } from './overlap.mjs';
import { areaOf, dirOf, isExcluded, isTemplatePath, joinPath } from './paths.mjs';
import { charCount, estimateTokens } from './tokens.mjs';
import { deterministicFindings, candidatesOf } from './findings.mjs';
import { ARCHIVE_DIR, PROSE_EXT, permissionCount } from './findings/common.mjs';

export const TOOL_NAME = 'agent-setup';

/** Version from package.json, read once. */
export const VERSION = PACKAGE.version;

const RULE_FILE = /(?:^|\/)\.claude\/rules\/.+\.md$/;
const SKILL_FILE = /^(?:(.*)\/)?\.claude\/skills\/[^/]+\/SKILL\.md$/;
const SETTINGS_FILE = /(?:^|\/)\.claude\/settings(?:\.local)?\.json$/;

/** '' for the root, POSIX, no leading './' or trailing '/'. */
export function normDir(dir) {
  const d = String(dir ?? '')
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/\/+$/, '');
  return d === '.' ? '' : d;
}

/** How a directory is shown in output: '.' for the root. */
export { showDir } from './paths.mjs';
import { showDir } from './paths.mjs';

/** The report `agent-setup` with no command writes into the scanned directory. */
export const REPORT_FILE = 'agent-setup-report.html';

/**
 * Inventory without the paths `config.ignore` names (globs; a pattern ending in '/' is a directory prefix), without
 * our own report (`REPORT_FILE` at the root) and without the repo-relative paths in `exclude` (an `--html` target
 * inside the repository): a second run counts the same files as the first.
 */
export function inventory(root, config, exclude = []) {
  const files = listFiles(root);
  const own = new Set([REPORT_FILE, ...exclude]);
  const ignored = ignoreMatcher(config.ignore);
  const keep = (rel) => !own.has(rel) && !ignored(rel);
  return { git: files.git, tracked: new Set([...files.tracked].filter(keep)), all: new Set([...files.all].filter(keep)) };
}

/**
 * Template folders: a `CLAUDE.md` under a folder named like a template (`templates/`, `scaffold/` …, not inside
 * `.claude/`) that has an `@import` resolving to nothing. Its imports resolve only after the folder is copied into
 * another repository, so it is not a place sessions start and its pointers are not checked. A folder that is only
 * named `templates` (Django views, Helm charts) has imports that resolve, or none, and stays a normal area.
 */
function templateDirs(root, files) {
  const out = new Set();
  for (const rel of files.all) {
    if (basename(rel) !== 'CLAUDE.md' || isExcluded(rel) || !isTemplatePath(rel) || rel.split('/').includes('.claude')) continue;
    const text = readText(root, rel);
    if (text === null) continue;
    const dir = dirOf(rel);
    const missing = extractImports(stripHtmlComments(text)).some(({ target }) => {
      if (target.startsWith('~/') || target.startsWith('/')) return false;
      const path = posix.normalize(posix.join(dir, target));
      return !files.all.has(path) && ![...files.all].some((f) => f.startsWith(`${path}/`));
    });
    if (missing) out.add(dir);
  }
  return out;
}

/** True when `rel` lies in one of the template folders `dirs`. */
const inTemplates = (dirs, rel) => [...dirs].some((d) => rel === d || rel.startsWith(`${d}/`));

/** Directories with their own CLAUDE.md (or .claude/CLAUDE.md), below the root; not those inside a template folder. */
function areaDirs(files, templates = new Set()) {
  const out = new Set();
  for (const rel of files.all) {
    if (isExcluded(rel) || inTemplates(templates, rel) || basename(rel) !== 'CLAUDE.md') continue;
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

/** Hooks of one start directory's settings with where they are defined. `rawCommand` stays non-enumerable (never serialized). */
function hooksWithSource(dir, s, sharedText, localText) {
  const out = [];
  for (const [source, data, file, text] of [['shared', s.shared, s.sharedPath, sharedText], ['local', s.local, s.localPath, localText]]) {
    for (const h of hooksOf(data)) {
      const needle = JSON.stringify(h.rawCommand).slice(1, -1);
      const idx = (text ?? '').split('\n').findIndex((l) => l.includes(needle));
      const hook = { startDir: dir, event: h.event, matcher: h.matcher, command: h.command, source, file, line: idx === -1 ? null : idx + 1 };
      Object.defineProperty(hook, 'rawCommand', { value: h.rawCommand, enumerable: false });
      out.push(hook);
    }
  }
  return out;
}

/**
 * Settings of each directory a session can start in, read from that directory's `.claude/settings.json` and
 * `.claude/settings.local.json`. Measured: the shared root `.claude/settings.json` does not apply to a session started
 * in a subdirectory, while a root `.claude/settings.local.json` hook was logged for it in a git repository
 * (`InstructionsLoaded` only). This model does not yet apply the root local file to subdirectory start directories.
 * The root is always read too. Raw objects stay inside the process.
 */
function settingsDirs(root, dirs) {
  return [...new Set(['', ...dirs])].map((dir) => {
    const s = readSettings(root, dir);
    const sharedText = readText(root, s.sharedPath);
    const localText = readText(root, s.localPath);
    return { dir, ...s, sharedText, localText, gotchas: settingsGotchas(mergePermissions(s.shared, s.local)), hooks: hooksWithSource(dir, s, sharedText, localText) };
  });
}

/** Secrets in agent configuration and instruction files, one entry per occurrence, masked. */
function secretsOf(root, files, dirs) {
  const paths = new Set();
  for (const rel of files.all) {
    if (isExcluded(rel)) continue;
    const name = basename(rel);
    if (SETTINGS_FILE.test(rel) || name === '.mcp.json' || name === 'CLAUDE.md' || name === 'CLAUDE.local.md' || RULE_FILE.test(rel) || SKILL_FILE.test(rel)) paths.add(rel);
  }
  // personal files are usually gitignored, so they are not in the inventory
  for (const d of dirs) for (const name of ['CLAUDE.local.md', '.claude/settings.local.json']) paths.add(joinPath(d, name));
  const out = [];
  for (const file of [...paths].sort()) {
    const text = readText(root, file);
    if (text === null) continue;
    text.split('\n').forEach((lineText, i) => {
      // a run of 8 identical characters ("sk-xxxxxxxx…") reads as a documentation placeholder, not a live credential
      const placeholder = /([A-Za-z0-9])\1{7,}/.test(lineText);
      for (const s of findSecrets(lineText)) out.push({ file, line: i + 1, kind: s.kind, masked: s.masked, digest: s.digest, tracked: files.git && files.tracked.has(file), placeholder });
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
export function collect(root, { runHooks = false, startDirs = null, area = null, home = homedir(), exclude = [], machineOnly = true } = {}) {
  const config = loadConfig(root);
  const files = inventory(root, config, exclude);
  const loc = locales(config.locales);
  const ctx = { config, files, loc, listSkills, home };
  const prof = profile(root, files, config);
  const named = area !== null ? [area] : (startDirs ?? config.startDirs ?? null);
  // a template folder the user names as a start directory is a live folder to them
  const templates = new Set([...templateDirs(root, files)].filter((d) => !(named ?? []).map(normDir).some((n) => n === d || n.startsWith(`${d}/`))));
  const areas = areaDirs(files, templates);
  const requested = named ?? ['', ...areas];
  const dirs = [...new Set(requested.map(normDir))].map((d) => startDirOf(root, d, ctx, prof.class));

  const inter = interop(root, files);
  const texts = instructionTexts(root, files, dirs, new Set(inter.generated));
  const plainTexts = new Map([...texts].map(([p, v]) => [p, v.text]));
  const adr = detectAdrs(root, files, config, loc);

  const settings = settingsDirs(root, dirs.map((d) => d.dir));
  const ignored = ignoredInstructions(root, files, ['', ...areas, ...dirs.map((d) => d.dir)]);

  return {
    root,
    config,
    files,
    loc,
    home,
    area: area === null ? null : normDir(area),
    templateDirs: [...templates].sort(),
    profile: prof,
    areas,
    startDirs: dirs,
    personal: personalLayer(root, { home }),
    // PB029 reads personal files; `check` turns it off, since it never reports machine-only findings.
    personalKnowledge: !machineOnly ? { ids: null, items: [] } : personalKnowledge(root, { home, files, dirs: dirs.map((d) => d.dir), settings, texts: plainTexts }),
    // PB030: files that exist only here; `check` turns it off like PB029. The directory facts stay for the audit.
    gitignored: { dirs: ignored.dirs, files: machineOnly ? ignored.files : [] },
    ignoredGroups: machineOnly ? ignored.groups : [],
    skills: skillsOf(root, files),
    texts,
    pointers: pointersOf(root, files, texts, loc),
    adr,
    registry: registryOf(root, files, config, adr),
    drift: frameworkDrift(root, files, plainTexts),
    interop: inter,
    overlap: configOverlap(root, files, plainTexts),
    settings,
    hooks: settings.flatMap((s) => s.hooks),
    hookRuns: runHooks ? dirs.flatMap((d) => runSessionStartHooks(root, d.dir).map((r) => ({ startDir: d.dir, ...r }))) : null,
    secrets: secretsOf(root, files, [...new Set(['', ...areas, ...dirs.map((d) => d.dir)])]),
  };
}

/** One directory's settings as counts and redacted strings: never the raw files. */
function settingsSummary(s) {
  const summary = (data, path, error) => ({
    path,
    present: data !== null || error !== null,
    error,
    allowCount: permissionCount(data, 'allow'),
    askCount: permissionCount(data, 'ask'),
    denyCount: permissionCount(data, 'deny'),
  });
  return {
    shared: summary(s.shared, s.sharedPath, s.sharedError),
    local: { ...summary(s.local, s.localPath, s.localError), tracked: s.localTracked },
    localAllowCount: permissionCount(s.local, 'allow'),
    gotchas: s.gotchas.map((g) => ({ kind: g.kind, rule: g.rule, detail: g.detail })),
  };
}

/** The root's settings at the top level (as before), each start directory's in `byStartDir`, secrets of every file. */
function settingsView(core) {
  const root = core.settings.find((s) => s.dir === '');
  const startDirs = new Set(core.startDirs.map((d) => d.dir));
  return {
    ...settingsSummary(root),
    byStartDir: core.settings.filter((s) => startDirs.has(s.dir)).map((s) => ({ dir: showDir(s.dir), ...settingsSummary(s) })),
    secrets: core.secrets.map((x) => ({ file: x.file, line: x.line, kind: x.kind, masked: x.masked, tracked: x.tracked, placeholder: x.placeholder })),
  };
}

/**
 * A deep copy of `value` with every string passed through `redactSecretsStrict` (whole secrets and cut fragments): the one place that guarantees no
 * credential reaches the result, whatever a module quoted (pointer targets, ADR titles, registry rows, candidates).
 */
function redactDeep(value) {
  if (typeof value === 'string') return redactSecretsStrict(value);
  if (Array.isArray(value)) return value.map(redactDeep);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [redactSecretsStrict(k), redactDeep(v)]));
  return value;
}

/**
 * Scan `root`. Options: `runHooks` runs SessionStart hooks (the caller has the user's consent), `startDirs` replaces
 * the default start directories (`.` plus every directory with its own CLAUDE.md, or `config.startDirs`), `area` limits
 * the scan to one area (its start directory and findings in it), `home` replaces the user's home directory, `exclude`
 * lists repo-relative files to leave out (the `--html` report when it is written inside the repository).
 * Throws a ConfigError when `.agent-setup.json` is invalid.
 */
export function scan(root, opts = {}) {
  takeLinksOutside(); // a fresh count for this scan
  const core = collect(root, opts);
  const { findings, candidates } = resultFindings(core);
  const linksOutside = takeLinksOutside().length;
  const p = core.profile;
  return redactDeep({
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
    factsMeasured: core.config.factsMeasured,
    profile: { ...p, locLabel: p.locExact ? 'measured' : 'estimated', linksOutside },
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
    hooks: core.hooks.map((h) => ({ startDir: showDir(h.startDir), event: h.event, matcher: h.matcher, command: h.command, source: h.source, file: h.file, line: h.line })),
    hookRuns: core.hookRuns === null ? null : core.hookRuns.map((r) => ({ ...r, startDir: showDir(r.startDir), label: 'measured' })),
    adr: core.adr,
    registry: core.registry,
    pointers: core.pointers.map(({ lineText, ...rest }) => rest),
    drift: core.drift,
    interop: core.interop,
    overlap: core.overlap,
    gitignored: core.gitignored,
    findings,
    candidates,
  });
}

/**
 * Findings and candidates; with `area` set, only those on files under the area. Findings on ancestor files (the root
 * `CLAUDE.md`, the root settings) and findings without a file belong to the root, whose owner judges them from the full
 * scan: an area scan that repeated them would give every area the same verdicts to write.
 */
function resultFindings(core) {
  let findings = deterministicFindings(core, { config: core.config });
  let candidates = candidatesOf(core);
  if (core.area !== null) {
    const keep = (file) => core.area === '' || (typeof file === 'string' && file.startsWith(`${core.area}/`));
    findings = findings.filter((f) => keep(f.file));
    candidates = candidates.filter((c) => keep(c.file));
  }
  return { findings, candidates };
}
