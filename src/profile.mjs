// Repository profile and complexity class (S/M/L/XL): how big the repository is decides how much structure
// the tool proposes. Counts only; no author names or emails are read.
// Runtime imports: node:* and sibling modules only.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { basename, join, posix } from 'node:path';
import { MAX_TEXT_BYTES, readText } from './files.mjs';
import { areaOf, dirOf, isExcluded } from './paths.mjs';
import { charCount } from './tokens.mjs';

/** Lowest value of each measure that puts a repository in the class; a class needs any one of them. */
export const CLASS_THRESHOLDS = Object.freeze({
  M: Object.freeze({ files: 300, workspaces: 2, areas: 2 }),
  L: Object.freeze({ files: 3000, workspaces: 4 }),
  XL: Object.freeze({ workspaces: 15 }),
});

const CLASSES = ['S', 'M', 'L', 'XL'];
// Manifests under these directories are samples or test data, not projects of the repository.
const SAMPLE_DIRS = new Set(['fixtures', 'examples', 'samples', 'test', 'tests', '__tests__']);
const SHORTLOG_TIMEOUT_MS = 5000;

/** Source bytes read to count lines exactly; files past this budget are estimated from their size. */
export const LOC_BUDGET_BYTES = 50 * 1024 * 1024;
/**
 * Bytes per non-blank source line when nothing has been measured yet. Basis: hand-written code in common languages
 * averages 30-45 bytes per non-blank line including indentation; 40 sits in the middle. Once some files were read,
 * the ratio measured on them is used instead.
 */
const FALLBACK_BYTES_PER_LINE = 40;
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

const isSampleDir = (dir) => dir.split('/').some((s) => SAMPLE_DIRS.has(s));

/** Lines of `buf` that hold something besides spaces, tabs and CR; null for a binary file (NUL byte). No decoding. */
function codeLines(buf) {
  let n = 0;
  let content = false;
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b === 0) return null;
    if (b === 0x0a) {
      if (content) n++;
      content = false;
    } else if (b !== 0x20 && b !== 0x09 && b !== 0x0d) {
      content = true;
    }
  }
  return content ? n + 1 : n;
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
      timeout: SHORTLOG_TIMEOUT_MS,
    });
    const n = out.split('\n').filter((l) => l.trim() !== '').length;
    return n > 0 ? n : null;
  } catch {
    return null;
  }
}

/**
 * Profile of the repository.
 * - `files`: size of the inventory (`files.all`).
 * - `locByLang`: non-blank lines per language of known source extensions, largest first, without `node_modules`,
 *   `vendor`, `dist`, `build` and `.git`. Files are read as bytes until `locBudgetBytes` have been read; the rest are
 *   estimated from their size at the bytes-per-line ratio measured so far. `locExact` is false when any was estimated
 *   (label such numbers `estimated`). Files over 4 MiB and binary files count as 0.
 * - `workspaces`: directories below the root that hold a project manifest (package.json, *.csproj, go.mod, Cargo.toml,
 *   pyproject.toml, pom.xml, build.gradle[.kts]), same exclusions, and not under fixtures/, examples/, samples/,
 *   test/, tests/ or __tests__/. The root project is not a workspace.
 * - `maxDepth`: deepest directory level of a file (a file in the root is 0), same exclusions.
 * - `contributors`: distinct authors in `git shortlog -sn HEAD`, or null.
 * - `instructionChars`: characters of every CLAUDE.md and `.claude/rules/**.md`.
 * - `areas`: directories below the root that have their own CLAUDE.md.
 */
export function profile(root, files, config, { locBudgetBytes = LOC_BUDGET_BYTES } = {}) {
  const locByLang = new Map();
  const workspaces = new Set();
  const areas = new Set();
  let maxDepth = 0;
  let instructionChars = 0;
  let bytesRead = 0;
  let linesRead = 0;
  const estimate = []; // [lang, bytes] of files past the budget

  for (const rel of files.all) {
    if (isExcluded(rel)) continue;
    const name = basename(rel);
    if (name === 'CLAUDE.md' || (/(?:^|\/)\.claude\/rules\//.test(rel) && name.endsWith('.md'))) {
      const text = readText(root, rel);
      if (text !== null) instructionChars += charCount(text);
      if (name === 'CLAUDE.md' && areaOf(rel) !== '') areas.add(areaOf(rel));
    }
    maxDepth = Math.max(maxDepth, rel.split('/').length - 1);
    const dir = dirOf(rel);
    if ((MANIFESTS.has(name) || MANIFEST_EXT.test(name)) && dir !== '' && !isSampleDir(dir)) workspaces.add(dir);
    const ext = posix.extname(name).toLowerCase();
    const lang = LANGUAGES[ext];
    if (lang && !name.toLowerCase().endsWith(`.min${ext}`)) {
      let size;
      try {
        size = statSync(join(root, rel)).size;
      } catch {
        continue;
      }
      if (size === 0 || size > MAX_TEXT_BYTES) continue;
      if (bytesRead + size > locBudgetBytes) {
        estimate.push([lang, size]);
        continue;
      }
      let buf;
      try {
        buf = readFileSync(join(root, rel));
      } catch {
        continue;
      }
      bytesRead += buf.length;
      const n = codeLines(buf);
      if (n) {
        linesRead += n;
        locByLang.set(lang, (locByLang.get(lang) ?? 0) + n);
      }
    }
  }
  const bytesPerLine = linesRead > 0 ? bytesRead / linesRead : FALLBACK_BYTES_PER_LINE;
  for (const [lang, size] of estimate) locByLang.set(lang, (locByLang.get(lang) ?? 0) + Math.ceil(size / bytesPerLine));

  const p = {
    files: files.all.size,
    locExact: estimate.length === 0,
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
