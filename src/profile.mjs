// Repository profile and complexity class (S/M/L/XL): how big the repository is decides how much structure
// the tool proposes. Counts only; no author names or emails are read.
// Runtime imports: node:* and sibling modules only.
import { execFileSync } from 'node:child_process';
import { basename, posix } from 'node:path';
import { readText } from './files.mjs';
import { charCount } from './tokens.mjs';

/** Lowest value of each measure that puts a repository in the class; a class needs any one of them. */
export const CLASS_THRESHOLDS = Object.freeze({
  M: Object.freeze({ files: 300, workspaces: 2, areas: 2 }),
  L: Object.freeze({ files: 3000, workspaces: 4 }),
  XL: Object.freeze({ workspaces: 15 }),
});

const CLASSES = ['S', 'M', 'L', 'XL'];
const EXCLUDED = new Set(['node_modules', 'vendor', 'dist', 'build', '.git']);
const MANIFESTS = new Set(['package.json', 'go.mod', 'Cargo.toml', 'pyproject.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts']);
const MANIFEST_EXT = /\.(?:csproj|fsproj)$/;

const LANGUAGES = {
  '.ts': 'TypeScript', '.tsx': 'TypeScript', '.mts': 'TypeScript', '.cts': 'TypeScript',
  '.js': 'JavaScript', '.jsx': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript',
  '.vue': 'Vue', '.svelte': 'Svelte', '.astro': 'Astro',
  '.cs': 'C#', '.fs': 'F#', '.vb': 'Visual Basic',
  '.py': 'Python', '.go': 'Go', '.rs': 'Rust', '.rb': 'Ruby', '.php': 'PHP',
  '.java': 'Java', '.kt': 'Kotlin', '.kts': 'Kotlin', '.scala': 'Scala', '.swift': 'Swift',
  '.c': 'C', '.h': 'C', '.cc': 'C++', '.cpp': 'C++', '.hpp': 'C++',
  '.dart': 'Dart', '.ex': 'Elixir', '.exs': 'Elixir', '.lua': 'Lua', '.sh': 'Shell', '.ps1': 'PowerShell',
  '.sql': 'SQL', '.css': 'CSS', '.scss': 'SCSS', '.html': 'HTML', '.razor': 'Razor',
};

const isExcluded = (rel) => rel.split('/').some((s) => EXCLUDED.has(s));
const dirOf = (rel) => (rel.includes('/') ? posix.dirname(rel) : '');

/** Lines that hold something besides whitespace; null for text with a NUL byte (binary). */
function codeLines(text) {
  if (text === null || text.includes('\0')) return null;
  let n = 0;
  for (const line of text.split('\n')) if (line.trim() !== '') n++;
  return n;
}

/** Number of distinct authors in the history of HEAD; null without git, without commits, or on any failure. */
function contributors(root, isGit) {
  if (!isGit) return null;
  try {
    const out = execFileSync('git', ['shortlog', '-sn', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const n = out.split('\n').filter((l) => l.trim() !== '').length;
    return n > 0 ? n : null;
  } catch {
    return null;
  }
}

/** Directory a CLAUDE.md governs: `.claude/CLAUDE.md` belongs to its parent directory. */
function areaOf(rel) {
  const d = dirOf(rel);
  return d === '.claude' ? '' : d.endsWith('/.claude') ? d.slice(0, -'/.claude'.length) : d;
}

/**
 * Profile of the repository.
 * - `files`: size of the inventory (`files.all`).
 * - `locByLang`: non-blank lines per language of known source extensions, largest first, without `node_modules`,
 *   `vendor`, `dist`, `build` and `.git`.
 * - `workspaces`: directories below the root that hold a project manifest (package.json, *.csproj, go.mod, Cargo.toml,
 *   pyproject.toml, pom.xml, build.gradle[.kts]), same exclusions. The root project is not a workspace.
 * - `maxDepth`: deepest directory level of a file (a file in the root is 0), same exclusions.
 * - `contributors`: distinct authors in `git shortlog -sn HEAD`, or null.
 * - `instructionChars`: characters of every CLAUDE.md and `.claude/rules/**.md`.
 * - `areas`: directories below the root that have their own CLAUDE.md.
 */
export function profile(root, files, config) {
  const locByLang = new Map();
  const workspaces = new Set();
  const areas = new Set();
  let maxDepth = 0;
  let instructionChars = 0;

  for (const rel of files.all) {
    if (isExcluded(rel)) continue;
    const name = basename(rel);
    if (name === 'CLAUDE.md' || (/(?:^|\/)\.claude\/rules\//.test(rel) && name.endsWith('.md'))) {
      const text = readText(root, rel);
      if (text !== null) instructionChars += charCount(text);
      if (name === 'CLAUDE.md' && areaOf(rel) !== '') areas.add(areaOf(rel));
    }
    maxDepth = Math.max(maxDepth, rel.split('/').length - 1);
    if ((MANIFESTS.has(name) || MANIFEST_EXT.test(name)) && dirOf(rel) !== '') workspaces.add(dirOf(rel));
    const ext = posix.extname(name).toLowerCase();
    const lang = LANGUAGES[ext];
    if (lang && !name.toLowerCase().endsWith(`.min${ext}`)) {
      const n = codeLines(readText(root, rel));
      if (n) locByLang.set(lang, (locByLang.get(lang) ?? 0) + n);
    }
  }

  const p = {
    files: files.all.size,
    locByLang: Object.fromEntries([...locByLang].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))),
    workspaces: workspaces.size,
    maxDepth,
    contributors: contributors(root, files.git),
    instructionChars,
    areas: areas.size,
  };
  return { ...p, class: classify(p, config) };
}

/** The class pinned in `config.class` when it is S, M, L or XL; otherwise the first match from XL down. */
export function classify(p, config) {
  if (CLASSES.includes(config?.class)) return config.class;
  const { M, L, XL } = CLASS_THRESHOLDS;
  if (p.workspaces >= XL.workspaces || (config?.registries?.length ?? 0) > 0) return 'XL';
  if (p.files >= L.files || p.workspaces >= L.workspaces) return 'L';
  if (p.files >= M.files || p.workspaces >= M.workspaces || p.areas >= M.areas) return 'M';
  return 'S';
}
