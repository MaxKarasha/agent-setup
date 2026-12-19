// Settings, hooks, secrets and the personal layer (`~/.claude`) of a repository.
// Hooks and settings are read from the starting directory only: Claude Code does not inherit them from
// ancestor directories (docs/research/2026-12-19-loading-facts.md, caveat 1 under the four facts).
// Runtime imports: node:* and sibling modules only.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { readText } from './files.mjs';
import { loaded, readRules, stripHtmlComments } from './loadmodel.mjs';
import { charCount, estimateTokens } from './tokens.mjs';

const SETTINGS = '.claude/settings.json';
const SETTINGS_LOCAL = '.claude/settings.local.json';

function normDir(dir) {
  const d = String(dir ?? '')
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/\/+$/, '');
  return d === '.' ? '' : d;
}

const at = (dir, name) => (dir ? `${dir}/${name}` : name);

// --- settings files --------------------------------------------------------------

/** {data, error}: `data` is null when the file is missing or does not hold a JSON object. */
function readJson(root, rel) {
  const text = readText(root, rel);
  if (text === null) return { data: null, error: null };
  try {
    const data = JSON.parse(text);
    if (data === null || typeof data !== 'object' || Array.isArray(data)) return { data: null, error: 'settings file is not a JSON object' };
    return { data, error: null };
  } catch (e) {
    return { data: null, error: e.message };
  }
}

/** True when git tracks `rel`. False outside a git work tree. */
function isTracked(root, rel) {
  try {
    execFileSync('git', ['ls-files', '--error-unmatch', '--', rel], { cwd: root, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * `.claude/settings.json` (shared) and `.claude/settings.local.json` (local) of `dir`. A file that is missing gives null;
 * one that does not parse gives null and its message in `sharedError` / `localError`. `localTracked` is true when git
 * tracks the local file, which would publish it. Settings of ancestor directories are not read: Claude Code does not inherit them.
 */
export function readSettings(root, dir) {
  const d = normDir(dir);
  const sharedPath = at(d, SETTINGS);
  const localPath = at(d, SETTINGS_LOCAL);
  const shared = readJson(root, sharedPath);
  const local = readJson(root, localPath);
  return {
    shared: shared.data,
    local: local.data,
    sharedPath,
    localPath,
    sharedError: shared.error,
    localError: local.error,
    localTracked: local.data !== null && isTracked(root, localPath),
  };
}

// --- secrets -----------------------------------------------------------------------

// `sk-` needs a non-alphanumeric character before it, so words such as "task-force-..." do not match.
const SECRET_PATTERNS = [
  ['figma', /figd_[A-Za-z0-9_-]{20,}/g],
  ['github', /gh[pousr]_[A-Za-z0-9]{30,}/g],
  ['github-pat', /github_pat_[A-Za-z0-9_]{40,}/g],
  ['sk', /(?<![A-Za-z0-9])sk-[A-Za-z0-9-_]{20,}/g],
  ['slack', /xox[abpr]-[A-Za-z0-9-]{10,}/g],
  ['aws', /AKIA[0-9A-Z]{16}/g],
  ['private-key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
];

/**
 * Secrets in a string, or in every string inside an array or object. `where` labels the value
 * (`permissions.allow[3]` below an object). `masked` is the first four characters and `…`: the secret never appears in the result.
 */
export function findSecrets(value, where = '') {
  if (typeof value === 'string') {
    const found = [];
    for (const [kind, re] of SECRET_PATTERNS) {
      for (const m of value.matchAll(re)) found.push({ where, kind, masked: `${m[0].slice(0, 4)}…` });
    }
    return found;
  }
  if (Array.isArray(value)) return value.flatMap((v, i) => findSecrets(v, `${where}[${i}]`));
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => findSecrets(v, where ? `${where}.${k}` : k));
  }
  return [];
}

// --- permission rules ----------------------------------------------------------------

/** `Tool(spec)` or `Tool`: {raw, tool, spec}; spec is null for a bare tool. */
function parseRule(raw) {
  const m = /^([^(]+?)\s*(?:\(([\s\S]*)\))?$/.exec(String(raw).trim());
  return m ? { raw: String(raw), tool: m[1], spec: m[2] ?? null } : { raw: String(raw), tool: String(raw), spec: null };
}

/** Claude Code applies `Edit` rules to every built-in tool that edits files, so Write counts as Edit. */
const familyOf = (tool) => (tool === 'Write' ? 'Edit' : tool);

/** True when the specifier `general` matches everything `specific` matches. */
function specCovers(general, specific) {
  if (general === specific) return true;
  if (general.endsWith(':*')) {
    const prefix = general.slice(0, -2);
    return specific === prefix || specific.startsWith(`${prefix} `) || specific.startsWith(`${prefix}:`);
  }
  if (general.endsWith('**')) return specific.startsWith(general.slice(0, -2));
  if (general.endsWith('*') && !general.slice(0, -1).includes('*')) return specific.startsWith(general.slice(0, -1));
  return false;
}

/** True when rule `g` matches everything rule `s` matches. */
function covers(g, s) {
  if (familyOf(g.tool) !== familyOf(s.tool)) return false;
  return g.spec === null || (s.spec !== null && specCovers(g.spec, s.spec));
}

const rulesOf = (settings, list) => (Array.isArray(settings?.permissions?.[list]) ? settings.permissions[list].filter((r) => typeof r === 'string') : []);

/**
 * Permission rules that do not do what they look like they do. Precedence is deny > ask > allow, whatever the file:
 * - `allow-shadowed-by-deny` / `allow-shadowed-by-ask`: an `allow` rule fully covered by a `deny` / `ask` rule never grants anything.
 * - `edit-covers-write`: a `Write(...)` rule next to an `Edit(...)` rule in the same list that already covers it
 *   (an `Edit` rule applies to every built-in tool that edits files).
 * Takes one settings object; to check shared against local rules, pass them merged (`permissions` lists concatenated).
 * Returns {kind, rule, detail}[].
 */
export function settingsGotchas(settings) {
  const out = [];
  const allow = rulesOf(settings, 'allow').map(parseRule);
  const ask = rulesOf(settings, 'ask').map(parseRule);
  const deny = rulesOf(settings, 'deny').map(parseRule);

  for (const a of allow) {
    const d = deny.find((r) => covers(r, a));
    if (d) {
      out.push({ kind: 'allow-shadowed-by-deny', rule: a.raw, detail: `"${a.raw}" in allow never applies: "${d.raw}" in deny covers it (deny > ask > allow).` });
      continue;
    }
    const k = ask.find((r) => covers(r, a));
    if (k) {
      out.push({ kind: 'allow-shadowed-by-ask', rule: a.raw, detail: `"${a.raw}" in allow never applies: "${k.raw}" in ask covers it, so Claude Code still asks (deny > ask > allow).` });
    }
  }

  for (const [list, rules] of [['allow', allow], ['ask', ask], ['deny', deny]]) {
    for (const w of rules.filter((r) => r.tool === 'Write')) {
      const e = rules.find((r) => r.tool === 'Edit' && covers(r, w));
      if (e) {
        out.push({ kind: 'edit-covers-write', rule: w.raw, detail: `"${w.raw}" in ${list} is redundant: "${e.raw}" already applies to every built-in tool that edits files, Write included.` });
      }
    }
  }
  return out;
}

// --- hooks -------------------------------------------------------------------------

/** Command hooks of a settings object: {event, matcher, command}[]. A missing matcher is ''. */
export function hooksOf(settings) {
  const out = [];
  const hooks = settings?.hooks;
  if (hooks === null || typeof hooks !== 'object' || Array.isArray(hooks)) return out;
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      if (group === null || typeof group !== 'object' || !Array.isArray(group.hooks)) continue;
      for (const h of group.hooks) {
        if (h && typeof h.command === 'string' && (h.type === undefined || h.type === 'command')) {
          out.push({ event, matcher: typeof group.matcher === 'string' ? group.matcher : '', command: h.command });
        }
      }
    }
  }
  return out;
}

// `cat` followed by a file operand (not a here-document), anywhere in a command line.
const CAT_FILE = /(?:^|[\s;&|(])cat\s+(?!<<)(?:-\S+\s+)*[^\s;&|<>]+/;
// Anything that bounds the output: `head`, `tail`, or a byte count (`-c 2000`).
const BOUNDED = /\b(?:head|tail)\b|\s-c\s*\d/;

/**
 * SessionStart and UserPromptSubmit hooks that `cat` a file without limiting the output: the file's whole size
 * goes into context every session (or every prompt), however much it grows. Returns {command, reason}[].
 */
export function unboundedOutputHooks(hooks) {
  const out = [];
  for (const h of hooks) {
    if (h.event !== 'SessionStart' && h.event !== 'UserPromptSubmit') continue;
    if (CAT_FILE.test(h.command) && !BOUNDED.test(h.command)) {
      out.push({ command: h.command, reason: `${h.event} runs \`cat\` on a file with no limit (head, tail or -c): every run puts the whole file into context.` });
    }
  }
  return out;
}

const startupMatches = (matcher) => {
  if (matcher === '' || matcher === '*') return true;
  try {
    return new RegExp(`^(?:${matcher})$`).test('startup');
  } catch {
    return false;
  }
};

/**
 * Runs the SessionStart command hooks of `dir`'s settings (shared and local) that fire on `startup`, and measures their stdout.
 *
 * WARNING: this executes commands taken from the repository's settings. Callers MUST ask the user's consent first;
 * the CLI flag `--run-hooks` is that consent. Safeguards: each command runs through the shell with `cwd` inside `root`
 * (a `dir` that leaves `root` runs nothing), a timeout, captured output and no stdin; `CLAUDE_PROJECT_DIR` is set to `root`.
 * It never throws: a hook that fails to start or times out gives `exitCode: null` (`timedOut` tells which).
 * A command that spawns background children may outlive the timeout. JSON-formatted hook output is measured as plain text.
 * Returns {command, outChars, outTokens, exitCode, timedOut}[].
 */
export function runSessionStartHooks(root, dir, { timeoutMs = 30000 } = {}) {
  try {
    const absRoot = resolve(root);
    const cwd = resolve(absRoot, normDir(dir));
    const back = relative(absRoot, cwd);
    if (back.startsWith('..') || isAbsolute(back)) return [];

    const s = readSettings(root, dir);
    const seen = new Set();
    const commands = [];
    for (const h of [...hooksOf(s.shared), ...hooksOf(s.local)]) {
      if (h.event !== 'SessionStart' || !startupMatches(h.matcher) || seen.has(h.command)) continue;
      seen.add(h.command);
      commands.push(h.command);
    }

    return commands.map((command) => {
      try {
        const r = spawnSync(command, {
          cwd,
          shell: true,
          timeout: timeoutMs,
          killSignal: 'SIGKILL',
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          maxBuffer: 16 * 1024 * 1024,
          windowsHide: true,
          env: { ...process.env, CLAUDE_PROJECT_DIR: absRoot },
        });
        const out = typeof r.stdout === 'string' ? r.stdout : '';
        return { command, outChars: charCount(out), outTokens: estimateTokens(out), exitCode: r.status, timedOut: r.error?.code === 'ETIMEDOUT' };
      } catch {
        return { command, outChars: 0, outTokens: 0, exitCode: null, timedOut: false };
      }
    });
  } catch {
    return [];
  }
}

// --- personal layer ----------------------------------------------------------------

const MEMORY_MAX_LINES = 200;
const MEMORY_MAX_BYTES = 25 * 1024;

/** First 200 lines or 25 KB of auto memory, cut at a line boundary. */
function capMemory(text) {
  const lines = text.replace(/\n$/, '').split('\n').slice(0, MEMORY_MAX_LINES);
  const kept = [];
  let bytes = 0;
  for (const line of lines) {
    bytes += Buffer.byteLength(line) + 1;
    if (bytes > MEMORY_MAX_BYTES) break;
    kept.push(line);
  }
  return kept.join('\n');
}

/**
 * Folder names Claude Code may use for the project's auto memory: the absolute path with `/`, `.` and spaces
 * (strict) or every non-alphanumeric character (loose) replaced by `-`, with and without the leading `-`.
 */
function memorySlugs(root) {
  const paths = new Set([resolve(root)]);
  try {
    paths.add(realpathSync(root));
  } catch {
    // keep the unresolved path only
  }
  const slugs = new Set();
  for (const p of paths) {
    for (const re of [/[/.\s]/g, /[^A-Za-z0-9]/g]) {
      const slug = p.replace(re, '-');
      slugs.add(slug);
      slugs.add(slug.replace(/^-/, ''));
    }
  }
  return [...slugs];
}

/**
 * What loads from the user's own `~/.claude` for a session in `root`: `CLAUDE.md`, `rules/*.md` without `paths`
 * (a rule whose frontmatter does not parse loads too) and the project's auto memory `MEMORY.md` (first 200 lines or 25 KB).
 * Every file is `personal: true`, `reason: 'personal'`; paths are shown as `~/...`. Imports are not followed.
 * `home` replaces the real home directory (tests always pass it).
 */
export function personalLayer(root, { home = homedir() } = {}) {
  const out = [];
  const add = (path, text, disk = text) => out.push(loaded(path, { reason: 'personal', personal: true, status: 'personal', text, disk }));

  const claudeMd = readText(home, '.claude/CLAUDE.md');
  if (claudeMd !== null) add('~/.claude/CLAUDE.md', stripHtmlComments(claudeMd), claudeMd);

  for (const rule of readRules(home, '')) {
    const path = `~/${rule.rel}`;
    if (rule.skipped) out.push(loaded(path, { reason: 'personal', personal: true, status: 'skipped', skipReason: 'too-large' }));
    else if (rule.globs === null) add(path, rule.body, rule.text);
  }

  for (const slug of memorySlugs(root)) {
    const rel = `.claude/projects/${slug}/memory/MEMORY.md`;
    const abs = join(home, rel);
    if (!existsSync(abs) || !statSync(abs).isFile()) continue;
    const full = readText(home, rel);
    if (full === null) continue;
    add(`~/${rel}`, capMemory(full), full);
    break;
  }
  return out;
}
