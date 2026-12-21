// Instruction files that git ignores: they exist on this machine but never reach a teammate or CI (PB030), and the
// `.claude/` directories where a new rule or skill would be ignored too (`gitignored.dirs`, read by the audit before it
// writes a file). Git repositories only. Runtime imports: node:* and sibling modules only.
import { execFileSync } from 'node:child_process';
import { joinPath } from './paths.mjs';

/** Folders of a start directory whose files are instructions (rules, skills, commands, subagents). */
const CLAUDE_DIRS = ['rules', 'skills', 'commands', 'agents'];
/** Single instruction files of a start directory. */
const SINGLE_FILES = ['CLAUDE.md', '.claude/CLAUDE.md', 'AGENTS.md', '.claude/settings.json'];
/** Where the audit writes new instruction files, probed with a name nobody uses. */
const PROBES = [
  ['rules', 'agent-setup-probe.md'],
  ['skills', 'agent-setup-probe/SKILL.md'],
];

/** Output of `git <args>`, fed `input` on stdin. Exit code 1 (git's "nothing matched") still gives the output; other failures give ''. */
function gitOut(root, args, input) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024, stdio: ['pipe', 'pipe', 'ignore'] });
  } catch (e) {
    return e.status === 1 && typeof e.stdout === 'string' ? e.stdout : '';
  }
}

const splitZ = (out) => out.split('\0').filter(Boolean);

/** Folders inside a skill or rule folder that hold dependencies, caches or build output, not instructions. */
const JUNK_DIRS = new Set(['node_modules', '__pycache__', '.venv', 'venv', '.cache', 'dist', 'build']);

/**
 * True for a file that carries instructions: Markdown (rules, skills and their references, commands, subagents,
 * `CLAUDE.md`, `AGENTS.md`) or the shared settings, outside dependency and cache folders. OS files (`.DS_Store`),
 * caches and a skill's installed dependencies are ignored on purpose and lose nothing.
 */
function isInstruction(path) {
  const segments = path.split('/');
  if (segments.some((seg) => JUNK_DIRS.has(seg))) return false;
  return /\.md$/i.test(path) || /(?:^|\/)\.claude\/settings\.json$/.test(path);
}

/** Path → `<source>:<line>: <pattern>` of the rule that ignores it, for every path of `rels` git ignores (one git call). */
function patternsOf(root, rels) {
  const out = new Map();
  if (rels.length === 0) return out;
  const parts = splitZ(gitOut(root, ['check-ignore', '-v', '-z', '--stdin'], `${rels.join('\0')}\0`));
  for (let i = 0; i + 3 < parts.length; i += 4) {
    const [source, line, pattern, path] = parts.slice(i, i + 4);
    out.set(path, `${source}:${line}: ${pattern}`);
  }
  return out;
}

/**
 * The group an ignored file is reported under: `<dir>/.claude/<sub>` for files in one of the instruction folders,
 * else the file itself.
 */
function groupOf(path, dirs) {
  for (const d of dirs) {
    for (const sub of CLAUDE_DIRS) {
      const folder = joinPath(d, `.claude/${sub}`);
      if (path.startsWith(`${folder}/`)) return folder;
    }
  }
  return path;
}

/**
 * `{dirs, files, groups}` for the start directories `dirs` ('' is the root):
 * `dirs` — `<d>/.claude/rules` and `<d>/.claude/skills` where a new file would be ignored;
 * `files` — instruction files present on disk that git ignores, `{path, pattern}`;
 * `groups` — the same files as `{path, count, files, pattern}`, one per folder or single file, sorted by path.
 * Outside git all three are empty.
 */
export function ignoredInstructions(root, files, dirs) {
  const none = { dirs: [], files: [], groups: [] };
  if (!files.git) return none;
  const starts = [...new Set(dirs)].sort();

  const probes = starts.flatMap((d) => PROBES.map(([sub, name]) => ({ dir: joinPath(d, `.claude/${sub}`), probe: joinPath(d, `.claude/${sub}/${name}`) })));
  const hit = new Set(splitZ(gitOut(root, ['check-ignore', '-z', '--stdin'], probes.map((p) => p.probe).join('\0') + '\0')));
  const ignoredDirs = probes.filter((p) => hit.has(p.probe)).map((p) => p.dir);

  const specs = starts.flatMap((d) => [...CLAUDE_DIRS.map((sub) => joinPath(d, `.claude/${sub}`)), ...SINGLE_FILES.map((f) => joinPath(d, f))]);
  const found = [...new Set(splitZ(gitOut(root, ['ls-files', '-z', '-o', '-i', '--exclude-standard', '--', ...specs])))].filter(isInstruction).sort();
  const byGroup = new Map();
  for (const path of found) {
    const g = groupOf(path, starts);
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g).push(path);
  }
  const patterns = patternsOf(root, found);
  const groups = [...byGroup].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, list]) => ({ path, count: list.length, files: list, pattern: patterns.get(list[0]) ?? null }));
  return { dirs: ignoredDirs, files: found.map((path) => ({ path, pattern: patterns.get(path) ?? null })), groups };
}
