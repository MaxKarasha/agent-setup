// Knowledge about this repository that lives only on this machine (PB029): notes in the project's auto memory,
// personal skills, rules and `~/.claude/CLAUDE.md` sections that name the repository, files under `.claude/` that git
// does not track, hooks only in a local settings file, and MCP servers the repository's instructions name that are
// configured only for this user. Personal text is read here and matched against the repository's own identifiers;
// only names, counts, line numbers and the matched repository identifiers leave this module, never personal text.
// Runtime imports: node:* and sibling modules only.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseFrontmatter } from './frontmatter.mjs';
import { readText } from './files.mjs';
import { matchesAny } from './globs.mjs';
import { readRules } from './loadmodel.mjs';
import { EXCLUDED_DIRS, joinPath } from './paths.mjs';
import { memorySlugs } from './settings.mjs';

/** Directory names too common to tie a text to one repository. */
const GENERIC = new Set(`src lib libs test tests spec specs e2e docs doc bin scripts script tools tool build dist out
public assets static config configs conf app apps packages package pkg internal cmd examples example vendor
node_modules github vscode idea claude ci types typings utils util helpers common shared core api web ui server client
frontend backend data fixtures mocks mock tmp temp cache logs log res resources include includes main java kotlin go
python js ts css styles images img fonts i18n locales migrations db sql deploy infra docker k8s scripts tasks jobs
components pages views models controllers services service handlers routes middleware hooks store stores plugins
plugin modules module features feature layouts templates template site website www home index readme changelog
license notes archive old new misc other extra local dev prod test-utils testing benchmark benchmarks bench`.split(/\s+/));
/** npm script names too common to identify a repository. */
const GENERIC_SCRIPTS = new Set(['test', 'build', 'lint', 'dev', 'start', 'format', 'prepare', 'serve', 'watch', 'clean', 'check', 'typecheck', 'preview', 'release', 'deploy', 'ci', 'coverage', 'e2e', 'fmt', 'install', 'postinstall', 'pretest', 'posttest', 'prebuild', 'postbuild']);
const MAX_IDS = 400;
const NOTE_TYPES = ['project', 'reference', 'feedback', 'user'];

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function gitOut(root, args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

/** Directory entries, or none when the directory cannot be read: a personal folder never stops the scan. */
function safeReaddir(abs, opts) {
  try {
    return readdirSync(abs, opts);
  } catch {
    return [];
  }
}

function readJsonFile(abs) {
  try {
    return JSON.parse(readFileSync(abs, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * The repository's identifiers: names (folder, `origin` remote, the root `package.json` name; matched as words) and
 * distinctive paths and the root `package.json`'s npm scripts (matched as written). Generic names (`src`, `docs`,
 * `test` …) are left out. Nested manifests add no name: a workspace or fixture package called `auth` or `demo` would
 * tie ordinary words to the repository.
 */
export function repoIdentifiers(root, files) {
  const names = new Set();
  const addName = (n) => {
    const v = String(n ?? '').replace(/^@[^/]+\//, '').trim();
    if (v.length >= 4 && !GENERIC.has(v.toLowerCase())) names.add(v);
  };
  let real = root;
  try {
    real = realpathSync(root);
  } catch {
    // keep root
  }
  addName(basename(real));
  const remote = gitOut(root, ['remote', 'get-url', 'origin']);
  const m = /[/:]([^/:]+?)(?:\.git)?$/.exec(remote);
  if (m) addName(m[1]);

  const scripts = new Set();
  const pkg = readJsonFile(join(root, 'package.json'));
  if (pkg?.name) addName(pkg.name);
  if (pkg?.scripts && typeof pkg.scripts === 'object') {
    for (const s of Object.keys(pkg.scripts)) if (!GENERIC_SCRIPTS.has(s) && s.length >= 4) scripts.add(s);
  }

  const pool = files.git ? files.tracked : files.all;
  const paths = new Set();
  for (const rel of pool) {
    if (paths.size >= MAX_IDS) break;
    const parts = rel.split('/');
    if (parts.length >= 2 && !parts[0].startsWith('.')) {
      const top = parts[0];
      if (!GENERIC.has(top.toLowerCase()) && top.length >= 4) paths.add(`${top}/`);
      if (parts.length >= 3 && !parts[1].startsWith('.')) {
        const two = `${parts[0]}/${parts[1]}`;
        if (!(GENERIC.has(parts[0].toLowerCase()) && GENERIC.has(parts[1].toLowerCase()))) paths.add(two);
      }
    }
  }
  return { names: [...names].sort(), paths: [...paths].sort().slice(0, MAX_IDS), scripts: [...scripts].sort() };
}

/**
 * Repository identifiers that occur in `text`: names as whole words, paths as written (a top-level folder only with its
 * trailing `/`, so `billing/` does not match the word "billing"), scripts after `npm run` and the like.
 */
export function matchIdentifiers(text, ids) {
  const hits = new Set();
  for (const n of ids.names) if (new RegExp(`(?<![\\w-])${esc(n)}(?![\\w-])`, 'i').test(text)) hits.add(n);
  for (const p of ids.paths) {
    const re = p.endsWith('/') ? `(?<![\\w./-])${esc(p)}` : `(?<![\\w./-])${esc(p)}(?:/|(?![\\w.-]))`;
    if (new RegExp(re).test(text)) hits.add(p);
  }
  for (const s of ids.scripts) if (new RegExp(`\\b(?:npm|pnpm|yarn|bun)\\s+(?:run\\s+)?${esc(s)}(?![\\w:-])`).test(text)) hits.add(`npm run ${s}`);
  return [...hits].sort();
}

/** A text names the repository when it matches one of its names, or two of its paths and scripts. */
function namesRepo(hits, ids) {
  const nameHits = hits.filter((h) => ids.names.includes(h));
  return nameHits.length > 0 || hits.length - nameHits.length >= 2;
}

/** `#`..`###` sections of a Markdown text, with their 1-based start line. */
function sections(text) {
  const out = [];
  let cur = { line: 1, lines: [] };
  out.push(cur);
  text.split('\n').forEach((line, i) => {
    if (/^#{1,3}\s+\S/.test(line)) {
      cur = { line: i + 1, lines: [] };
      out.push(cur);
    }
    cur.lines.push(line);
  });
  return out.map((s) => ({ line: s.line, heading: (s.lines[0] ?? '').trim(), text: s.lines.join('\n') })).filter((s) => s.text.trim() !== '');
}

/**
 * A memory note's type: top-level `type:`, or `type:` nested under `metadata:` (the layout Claude
 * Code writes). The frontmatter parser leaves nested mappings uninterpreted, so the nested key is
 * read from the raw lines.
 */
function noteType(text) {
  const fm = parseFrontmatter(text);
  if (typeof fm.data?.type === 'string') return fm.data.type.toLowerCase();
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text.replace(/^\uFEFF/, ''));
  if (!head) return '';
  let inMeta = false;
  for (const line of head[1].split(/\r?\n/)) {
    if (/^metadata:\s*$/.test(line)) inMeta = true;
    else if (/^\S/.test(line)) inMeta = false;
    else if (inMeta) {
      const m = /^\s+type:\s*["']?([A-Za-z]+)["']?\s*(?:#.*)?$/.exec(line);
      if (m) return m[1].toLowerCase();
    }
  }
  return '';
}

/** Notes of the project's auto memory, by type (the index file `MEMORY.md` excluded). */
const CODE_SPAN = /`([^`\n]+)`/g;
/** File extensions that make a backticked token a file name (`UserRole.Role`, `v0.1.3`, `example.com` are not). */
const FILE_EXT = /\.(?:md|mdx|txt|json|jsonc|ya?ml|toml|xml|ini|env|mjs|cjs|js|jsx|ts|tsx|vue|svelte|css|scss|less|html|cs|csproj|sln|props|fs|vb|py|rb|go|rs|java|kt|kts|swift|php|sh|ps1|sql|graphql|gql|proto|dockerfile|lock)$/i;
/** Glob, placeholder and template characters: such a token names a pattern, not one path. */
const PATTERN_CHARS = /[*?<>{}()[\],|]/;
// Credentials and incidents; a bare "token" is left out (in agent work it usually counts model tokens).
const SECURITY = /\b(?:incidents?|passwords?|passwd|secrets?|credentials?|vulnerab\w*|leak(?:s|ed|age)?|(?:private|ssh|signing)[ _-]?keys?|(?:api|access|auth|bearer|refresh|deploy)[ _-]?(?:tokens?|keys?))\b|інцидент|инцидент|парол|секрет|облікові дані|учетн\S* данн|витік|утечк|ключ\S* доступ|токен\S* доступ|приватн\S* ключ|ssh-ключ/i;
const MAX_STALE_NAMES = 5;

/**
 * Backticked tokens of `text` that name one repository path: a `/` in it, no spaces, no glob or placeholder
 * characters, not a URL, not outside the repository (`~`, `/`, `$`, `../`), not in a dependency folder or a dot folder
 * the repository lacks; and either a known file extension, or a first folder the repository has (`feat/new-core` is a
 * branch, `UserRole.Role` a member).
 */
function notePaths(text, folderNames) {
  const out = [];
  for (const m of text.matchAll(CODE_SPAN)) {
    // `src/a.ts:42`, `docs/guide.md#setup`: the file is what the note names
    const t = m[1].trim().replace(/^\.\//, '').replace(/#[\w-]*$/, '').replace(/:\d+(?::\d+)?$/, '').replace(/\/+$/, '');
    if (!t || /\s/.test(t) || PATTERN_CHARS.test(t) || /^(?:[~/$@]|\.\.\/)/.test(t) || /^[a-z][a-z0-9+.-]*:/i.test(t)) continue;
    if (t.split('/').some((seg) => EXCLUDED_DIRS.has(seg))) continue;
    if (!t.includes('/')) continue; // a bare file name could be anywhere, or nowhere on purpose
    const first = t.split('/')[0];
    if (first.startsWith('.') && !folderNames.has(first)) continue; // a tool's local folder (`.cache/…`)
    if (FILE_EXT.test(t) || folderNames.has(first)) out.push(t);
  }
  return out;
}

/**
 * A lookup for paths the repository has: a file, a folder above files, the tail of a file's path, or a path that
 * exists on disk (a gitignored draft is still there), plus the set of folder names the repository uses.
 */
function pathIndex(root, files) {
  const known = new Set();
  const folderNames = new Set();
  for (const f of files?.all ?? []) {
    const parts = f.split('/');
    for (let i = 0; i < parts.length; i++) {
      known.add(parts.slice(i).join('/')); // the file and every tail of it
      // every folder above it, and every tail of that folder (`src/components` for `packages/web/src/components`)
      for (let j = 0; j < i; j++) known.add(parts.slice(j, i).join('/'));
      if (i < parts.length - 1) folderNames.add(parts[i]);
    }
  }
  return { has: (path) => known.has(path) || existsSync(join(root, ...path.split('/'))), folderNames };
}

/**
 * Auto-memory notes of this project: counts by type, plus, for the notes that are not `user` notes, `classes`
 * (`security` when the text is about incidents or credentials, `personal` for a feedback note that names no path of
 * the repository, `team` otherwise) and `stale` (notes that name a path in backticks the repository no longer has:
 * their facts need checking against the code before anyone moves them). Only counts and note file names leave here.
 */
function memoryNotes(root, home, files) {
  const { has, folderNames } = pathIndex(root, files);
  for (const slug of memorySlugs(root)) {
    const dir = join(home, '.claude', 'projects', slug, 'memory');
    if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
    const byType = Object.fromEntries([...NOTE_TYPES, 'other'].map((t) => [t, 0]));
    const classes = { team: 0, security: 0, personal: 0 };
    const stale = [];
    let chars = 0;
    for (const name of safeReaddir(dir).sort()) {
      if (!name.endsWith('.md') || name === 'MEMORY.md') continue;
      const text = readText(dir, name, { within: null });
      if (text === null) continue;
      chars += text.length;
      const type = noteType(text);
      byType[NOTE_TYPES.includes(type) ? type : 'other'] += 1;
      if (type === 'user') continue;
      const paths = notePaths(text, folderNames);
      const present = paths.filter(has);
      if (paths.length > present.length) stale.push(name);
      if (SECURITY.test(text)) classes.security += 1;
      else if (type === 'feedback' && present.length === 0) classes.personal += 1;
      else classes.team += 1;
    }
    const total = Object.values(byType).reduce((a, b) => a + b, 0);
    if (total === 0) continue; // an empty folder under one slug; the notes may sit under another
    return { path: '~/.claude/projects/<project>/memory/', byType, total, chars, classes, stale: { count: stale.length, names: stale.slice(0, MAX_STALE_NAMES) } };
  }
  return null;
}

/** Personal skills whose text names this repository. */
function personalSkills(home, ids) {
  const base = join(home, '.claude', 'skills');
  if (!existsSync(base)) return [];
  const out = [];
  for (const name of safeReaddir(base).sort()) {
    if (name === 'synced') continue; // skills synced from claude.ai, not authored here
    const text = readText(base, `${name}/SKILL.md`, { within: null });
    if (text === null) continue;
    const hits = matchIdentifiers(text, ids);
    if (namesRepo(hits, ids)) out.push({ kind: 'skill', path: `~/.claude/skills/${name}/SKILL.md`, name, matched: hits.slice(0, 3) });
  }
  return out;
}

/**
 * True when the glob starts with literal folders that hold files of the repository (`dirs`) and not all of them are
 * generic: `billing/**` or `src/billing/**` is rooted in the repository; `src/**`, and a glob that starts with `**`,
 * are not.
 */
function ownsGlob(glob, dirs) {
  const segs = [];
  for (const seg of glob.replace(/^\.\//, '').split('/').slice(0, -1)) {
    if (/[*?[{]/.test(seg)) break;
    segs.push(seg);
  }
  return segs.length > 0 && dirs.has(segs.join('/')) && segs.some((s) => !GENERIC.has(s.toLowerCase()));
}

/** Every folder that holds a file of the pool, as a relative path. */
function folders(pool) {
  const out = new Set();
  for (const rel of pool) {
    const parts = rel.split('/');
    for (let n = 1; n < parts.length; n++) out.add(parts.slice(0, n).join('/'));
  }
  return out;
}

/** Personal rules that load in this repository through a `paths` glob rooted in it, or whose text names it. */
function personalRules(home, files, ids) {
  const pool = [...(files.git ? files.tracked : files.all)];
  const dirs = folders(pool);
  const out = [];
  for (const rule of readRules(home, '', { within: null })) {
    if (rule.skipped) continue;
    const path = `~/${rule.rel}`;
    // a broad glob (`**/*.ts`) fits every repository of its kind; only a glob rooted in a distinctive path of this one
    // (`billing/**`) ties the rule to it
    const own = rule.globs?.filter((g) => ownsGlob(g, dirs)) ?? [];
    if (own.length) {
      const hit = pool.find((rel) => matchesAny(rel, own));
      if (hit) {
        out.push({ kind: 'rule-paths', path, matched: [hit], globs: own.slice(0, 3) });
        continue;
      }
    }
    const hits = matchIdentifiers(rule.body ?? '', ids);
    if (namesRepo(hits, ids)) out.push({ kind: 'rule', path, matched: hits.slice(0, 3) });
  }
  return out;
}

/** Sections of `~/.claude/CLAUDE.md` that name this repository. */
function personalClaudeMd(home, ids) {
  const text = readText(home, '.claude/CLAUDE.md', { within: null });
  if (text === null) return [];
  const out = [];
  const seen = new Map();
  for (const s of sections(text)) {
    const nth = (seen.get(s.heading) ?? 0) + 1; // the same heading twice ("## Commands") stays two sections
    seen.set(s.heading, nth);
    const hits = matchIdentifiers(s.text, ids);
    // `section` (first line and its occurrence) only keys the fingerprint, which is a hash; it never enters the result
    if (namesRepo(hits, ids)) out.push({ kind: 'claude-md', path: '~/.claude/CLAUDE.md', line: s.line, section: `${s.heading}#${nth}`, matched: hits.slice(0, 3) });
  }
  return out;
}

const CLAUDE_DIRS = ['skills', 'rules', 'commands', 'agents'];

/**
 * Files under `<dir>/.claude/{skills,rules,commands,agents}` that git does not track. Git repositories only. Taken from
 * the inventory, so paths git ignores (`.DS_Store`, drafts in `.gitignore`) and paths `.agent-setup.json` excludes are
 * not counted.
 */
function untrackedClaudeFiles(files, dirs) {
  if (!files.git) return [];
  const out = [];
  for (const d of dirs) {
    for (const sub of CLAUDE_DIRS) {
      const rel = joinPath(d, `.claude/${sub}`);
      const found = [...files.all].filter((f) => f.startsWith(`${rel}/`) && !files.tracked.has(f)).sort();
      if (found.length) out.push({ kind: 'untracked', path: rel, count: found.length, matched: found.slice(0, 3) });
    }
  }
  return out;
}

/** Hook events in a start directory's `.claude/settings.local.json` that its shared settings do not have. */
function localOnlyHooks(settings) {
  const out = [];
  for (const s of settings) {
    const local = Object.keys(s.local?.hooks ?? {});
    const shared = new Set(Object.keys(s.shared?.hooks ?? {}));
    const only = local.filter((e) => !shared.has(e)).sort();
    if (only.length && !s.localTracked) out.push({ kind: 'local-hooks', path: s.localPath, matched: only.slice(0, 5) });
  }
  return out;
}

/**
 * True when `text` names the MCP server: `mcp__<name>` (a tool name), or the name as a word within 30 characters of
 * an upper-case `MCP` on the same line. `MCP` is case-sensitive so that the file name `.mcp.json` does not count.
 */
function namesServer(text, name) {
  if (new RegExp(`mcp__${esc(name)}(?:__|(?![\\w-]))`, 'i').test(text)) return true;
  const word = new RegExp(`(?<![\\w-])${esc(name)}(?![\\w-])`, 'i');
  for (const m of text.matchAll(/(?<![\w.])MCP(?![\w])/g)) {
    const lineStart = text.lastIndexOf('\n', m.index) + 1;
    const lineEnd = text.indexOf('\n', m.index) === -1 ? text.length : text.indexOf('\n', m.index);
    const window = text.slice(Math.max(lineStart, m.index - 30 - name.length), Math.min(lineEnd, m.index + 3 + 30 + name.length));
    if (word.test(window)) return true;
  }
  return false;
}

/** MCP server names the repository's instructions name that only this user's `~/.claude.json` configures. */
function personalMcp(root, home, texts) {
  const user = readJsonFile(join(home, '.claude.json'));
  if (!user || typeof user !== 'object') return [];
  const names = new Set(Object.keys(user.mcpServers ?? {}));
  for (const key of [resolve(root), (() => { try { return realpathSync(root); } catch { return root; } })()]) {
    for (const n of Object.keys(user.projects?.[key]?.mcpServers ?? {})) names.add(n);
  }
  const shared = new Set(Object.keys(readJsonFile(join(root, '.mcp.json'))?.mcpServers ?? {}));
  const out = [];
  for (const name of [...names].sort()) {
    if (shared.has(name) || name.length < 3) continue;
    const where = [...texts.keys()].sort().find((p) => namesServer(texts.get(p), name));
    if (where) out.push({ kind: 'mcp', path: '~/.claude.json', name, matched: [where] });
  }
  return out;
}

/**
 * Everything PB029 reports, from facts `collect` already holds plus the personal files it reads here.
 * `texts` maps repository instruction files to their text; `settings` are the per-directory settings of `collect`.
 */
export function personalKnowledge(root, { home, files, dirs, settings, texts }) {
  if (!home) return { ids: null, items: [] };
  const ids = repoIdentifiers(root, files);
  const items = [];
  const memory = memoryNotes(root, home, files);
  if (memory) items.push({ kind: 'memory', ...memory });
  items.push(...personalSkills(home, ids), ...personalRules(home, files, ids), ...personalClaudeMd(home, ids));
  items.push(...untrackedClaudeFiles(files, dirs), ...localOnlyHooks(settings), ...personalMcp(root, home, texts));
  return { ids: { names: ids.names.length, paths: ids.paths.length, scripts: ids.scripts.length }, items };
}
