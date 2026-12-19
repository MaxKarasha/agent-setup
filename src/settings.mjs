// Settings, hooks, secrets and the personal layer (`~/.claude`) of a repository.
// Hooks and settings are read from the starting directory only: Claude Code does not inherit them from
// ancestor directories (docs/research/2026-12-19-loading-facts.md, caveat 1 under the four facts).
// Runtime imports: node:* and sibling modules only.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { readText } from './files.mjs';
import { globToRegExp } from './globs.mjs';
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
    // the engine's message may quote the input (and a secret in it): keep only the position
    const pos = /position (\d+)/.exec(String(e?.message));
    return { data: null, error: pos ? `invalid JSON at position ${pos[1]}` : 'invalid JSON' };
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

// Known token formats. `sk-` needs a non-alphanumeric character before it, so words such as "task-force-..." do not match.
// What is shown of a match: its first four characters and `…`; a Bearer token keeps the word "Bearer".
const SECRET_PATTERNS = [
  ['figma', /figd_[A-Za-z0-9_-]{20,}/g],
  ['github', /gh[pousr]_[A-Za-z0-9]{30,}/g],
  ['github-pat', /github_pat_[A-Za-z0-9_]{40,}/g],
  ['gitlab', /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{20,}/g],
  ['npm', /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36}(?![A-Za-z0-9])/g],
  ['google', /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g],
  ['stripe', /(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g],
  ['sk', /(?<![A-Za-z0-9])sk-[A-Za-z0-9-_]{20,}/g],
  ['slack', /xox[abpr]-[A-Za-z0-9-]{10,}/g],
  ['slack-app', /(?<![A-Za-z0-9])xapp-[A-Za-z0-9-]{10,}/g],
  ['aws', /AKIA[0-9A-Z]{16}/g],
  ['jwt', /(?<![A-Za-z0-9_-])eyJ[\w-]+\.[\w-]+\.[\w-]+/g],
  ['bearer', /\b[Bb]earer\s+[A-Za-z0-9._~+/=-]{20,}/g],
  ['private-key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
];

const maskToken = (kind, text) => (kind === 'bearer' ? `${text.slice(0, text.search(/\s/))} …` : `${text.slice(0, 4)}…`);

// Masking only, never a finding (PB015 stays on the token formats above): `password=…`, `DB_PASS: "…"`, `"apiKey": "…"`.
// A key such as password, pass, secret, token, api_key, access_key, private_key or credentials (with an optional
// `PREFIX_`), then `=` or `:`, then a value of 8 or more characters.
const ASSIGNMENT = /(?<![A-Za-z0-9])(?<key>(?:[A-Za-z0-9]+[_.-])*(?<name>password|passwd|pwd|pass|api[_-]?key|access[_-]?key|private[_-]?key|secret|token|credentials?)(?:[_-]?key)?["']?\s*[=:]\s*["']?)(?<value>[^\s"'`,;()]{8,})/gi;
// Keys that name nothing but a secret: their values may be letters only or digits only (12 or more characters).
const EXPLICIT_SECRET = /^(?:password|passwd|pwd|pass|secret|private[_-]?key|access[_-]?key|credentials?)$/i;

/**
 * True when an assigned value reads as a secret: letters and digits (or, after an explicit secret key, 12 or more
 * characters of either), and not a reference (`$VAR`, `${VAR}`, `<placeholder>`, `%VAR%`), a URL, a file path, or a
 * lower-case name of several parts (`sha256-hex`, `uuid4-string`, `claude-opus-5-5`).
 */
function secretValue(v, name) {
  if (/^[$<{%[]/.test(v) || v.includes('://') || /^(?:\.{0,2}\/|~\/)/.test(v) || /\.[A-Za-z]{1,5}$/.test(v)) return false;
  if (/^[a-z0-9]+(?:[-_.][a-z0-9]+)+$/.test(v)) return false;
  if (/[0-9]/.test(v) && /[A-Za-z]/.test(v)) return true;
  return EXPLICIT_SECRET.test(name) && v.length >= 12;
}

// The password of URL userinfo (`scheme://user:pass@host`) and of `curl -u user:pass`: masking only.
const URL_PASSWORD = /(?<keep>\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)(?<value>[^\s/@]+)(?=@)/gi;
const CURL_USER = /(?<keep>\bcurl\b[^\n]*?\s(?:-u|--user)(?:\s+|=)["']?[^\s:"']+:)(?<value>[^\s"']+)/g;
const isReference = (v) => /^[$<{%]/.test(v);

/**
 * `str` with every known token replaced by its first four characters and `…`, and by `…` the value of a key=value
 * secret (the key stays) and the password of URL userinfo or `curl -u`. Everything the module returns about rules and
 * commands goes through this. Other secrets, such as a bare password with no key before it, are not recognised.
 */
export function redactSecrets(str) {
  let out = String(str);
  for (const [kind, re] of SECRET_PATTERNS) out = out.replace(re, (m) => maskToken(kind, m));
  out = out.replace(ASSIGNMENT, (m, ...args) => {
    const { key, name, value } = args.at(-1);
    return secretValue(value, name) ? `${key}…` : m;
  });
  for (const re of [URL_PASSWORD, CURL_USER]) out = out.replace(re, (m, ...args) => (isReference(args.at(-1).value) ? m : `${args.at(-1).keep}…`));
  return out;
}

// A known token prefix followed by 8 or more token characters (30 or more after `npm_`, so `npm_config_registry` stays
// readable): shorter than a full secret (a cut piece of one) still counts.
const TOKEN_FRAGMENT = /(?<![A-Za-z0-9])(?:(?:gh[pousr]_|github_pat_|glpat-|AIza|[sr]k_(?:live|test)_|figd_|sk-|xox[abpr]-|xapp-|eyJ|AKIA)[A-Za-z0-9_-]{8,}|npm_[A-Za-z0-9]{30,})/g;

/**
 * `redactSecrets`, plus any fragment that starts like a token (`ghp_`, `github_pat_`, `glpat-`, `npm_`, `AIza`, `sk_live_`,
 * `figd_`, `sk-`, `xoxb-`, `xapp-`, `eyJ`, `AKIA`) and continues for 8 or more token characters (30 after `npm_`). A
 * safety net for text that was cut before it was redacted.
 */
export function redactSecretsStrict(str) {
  return redactSecrets(str).replace(TOKEN_FRAGMENT, (m) => `${m.slice(0, 4)}…`);
}

/**
 * Secrets in a string, or in every string inside an array or object: the known token formats only (key=value secrets
 * are masked by `redactSecrets` but never reported: prose such as "token: uuid4-string" looks the same). `where` labels
 * the value (`permissions.allow[3]` below an object). `masked` is the first four characters and `…` (a Bearer token:
 * "Bearer …"): the secret never appears in the result. `digest` (first 12 hex digits of its SHA-256) tells two
 * secrets apart without revealing either.
 */
export function findSecrets(value, where = '') {
  if (typeof value === 'string') {
    const found = [];
    for (const [kind, re] of SECRET_PATTERNS) {
      for (const m of value.matchAll(re)) {
        found.push({ where, kind, masked: maskToken(kind, m[0]), digest: createHash('sha256').update(m[0]).digest('hex').slice(0, 12) });
      }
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

const PATH_TOOLS = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/**
 * True when the specifier `general` matches everything `specific` matches. For file tools a single `*` stays inside
 * a path segment and `**` crosses segments; for the others (Bash prefixes `git push:*`, `git push *`) `*` is a plain suffix wildcard.
 */
function specCovers(general, specific, pathTool) {
  if (general === specific) return true;
  if (pathTool) {
    if (general.endsWith('**') && !/[*?[{]/.test(general.slice(0, -2))) return specific.startsWith(general.slice(0, -2));
    return !/[*?[{]/.test(specific) && globToRegExp(general).test(specific);
  }
  if (general.endsWith(':*')) {
    const prefix = general.slice(0, -2);
    return specific === prefix || specific.startsWith(`${prefix} `) || specific.startsWith(`${prefix}:`);
  }
  if (general.endsWith('*') && !general.slice(0, -1).includes('*')) return specific.startsWith(general.slice(0, -1));
  return false;
}

/** True when rule `g` matches everything rule `s` matches. */
function covers(g, s) {
  if (familyOf(g.tool) !== familyOf(s.tool)) return false;
  return g.spec === null || (s.spec !== null && specCovers(g.spec, s.spec, PATH_TOOLS.has(g.tool)));
}

/** The rules of one list as parsed rules; `source` comes from `settings.sources` (see `mergePermissions`). */
const rulesOf = (settings, list) => {
  const raw = settings?.permissions?.[list];
  if (!Array.isArray(raw)) return [];
  const sources = settings?.sources?.[list];
  const out = [];
  raw.forEach((r, i) => {
    if (typeof r === 'string') out.push({ ...parseRule(r), source: sources?.[i] ?? null });
  });
  return out;
};

/**
 * The permission lists of the shared and local settings (either may be null) as one settings object:
 * `allow`, `ask` and `deny` concatenated, shared first, with `sources` giving 'shared' or 'local' for every entry.
 * Pass it to `settingsGotchas` to see shadowing across the two files.
 */
export function mergePermissions(shared, local) {
  const permissions = { allow: [], ask: [], deny: [] };
  const sources = { allow: [], ask: [], deny: [] };
  for (const [source, settings] of [['shared', shared], ['local', local]]) {
    for (const list of Object.keys(permissions)) {
      for (const rule of Array.isArray(settings?.permissions?.[list]) ? settings.permissions[list] : []) {
        permissions[list].push(rule);
        sources[list].push(source);
      }
    }
  }
  return { permissions, sources };
}

const where = (list, r) => (r.source ? `${list} (${r.source})` : list);

/**
 * Permission rules that do not do what they look like they do. Precedence is deny > ask > allow, whatever the file:
 * - `allow-shadowed-by-deny` / `allow-shadowed-by-ask`: an `allow` rule fully covered by a `deny` / `ask` rule never grants anything.
 * - `edit-covers-write`: a `Write(...)` rule next to an `Edit(...)` rule in the same list that already covers it
 *   (an `Edit` rule applies to every built-in tool that edits files).
 * Takes one settings object, or the result of `mergePermissions` to compare the shared and the local file.
 * Returns {kind, rule, detail}[]; secrets inside rules are redacted (`redactSecrets`).
 */
export function settingsGotchas(settings) {
  const out = [];
  const allow = rulesOf(settings, 'allow');
  const ask = rulesOf(settings, 'ask');
  const deny = rulesOf(settings, 'deny');
  const q = (r) => `"${redactSecrets(r.raw)}"`;
  const gotcha = (kind, rule, detail) => out.push({ kind, rule: redactSecrets(rule), detail });

  for (const a of allow) {
    const d = deny.find((r) => covers(r, a));
    if (d) {
      gotcha('allow-shadowed-by-deny', a.raw, `${q(a)} in ${where('allow', a)} never applies: ${q(d)} in ${where('deny', d)} covers it (deny > ask > allow).`);
      continue;
    }
    const k = ask.find((r) => covers(r, a));
    if (k) {
      gotcha('allow-shadowed-by-ask', a.raw, `${q(a)} in ${where('allow', a)} never applies: ${q(k)} in ${where('ask', k)} covers it, so Claude Code still asks (deny > ask > allow).`);
    }
  }

  for (const [list, rules] of [['allow', allow], ['ask', ask], ['deny', deny]]) {
    for (const w of rules.filter((r) => r.tool === 'Write')) {
      const e = rules.find((r) => r.tool === 'Edit' && covers(r, w) && r.source === w.source);
      if (e) {
        gotcha('edit-covers-write', w.raw, `${q(w)} in ${where(list, w)} is redundant: ${q(e)} already applies to every built-in tool that edits files, Write included.`);
      }
    }
  }
  return out;
}

// --- hooks -------------------------------------------------------------------------

/**
 * Command hooks of a settings object: {event, matcher, command}[]. A missing matcher is ''. `command` has secrets
 * redacted, so the list is safe to print; the original text sits in the non-enumerable `rawCommand` (not serialized),
 * which `runSessionStartHooks` executes.
 */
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
          const hook = { event, matcher: typeof group.matcher === 'string' ? group.matcher : '', command: redactSecrets(h.command) };
          Object.defineProperty(hook, 'rawCommand', { value: h.command, enumerable: false });
          out.push(hook);
        }
      }
    }
  }
  return out;
}

// `cat` followed by a file operand (not a here-document), anywhere in a command line.
const CAT_FILE = /(?:^|[\s;&|(])cat\s+(?!<<)(?:-\S+\s+)*[^\s;&|<>]+/;
// Anything that bounds the output: `head` or `tail` used as a command (not in a file name), or `cut -c`.
const BOUNDED = /(?:^|[|;&(])\s*(?:(?:head|tail)\b|cut\s+-c)/;

/**
 * SessionStart and UserPromptSubmit hooks that `cat` a file without limiting the output (`head`, `tail` or `cut -c` as a command):
 * the file's whole size goes into context every session (or every prompt), however much it grows.
 * Returns {command, reason}[] with secrets in `command` redacted.
 */
export function unboundedOutputHooks(hooks) {
  const out = [];
  for (const h of hooks) {
    if (h.event !== 'SessionStart' && h.event !== 'UserPromptSubmit') continue;
    const command = h.rawCommand ?? h.command;
    if (CAT_FILE.test(command) && !BOUNDED.test(command)) {
      out.push({ command: redactSecrets(h.command), reason: `${h.event} runs \`cat\` on a file with no limit (head, tail or -c): every run puts the whole file into context.` });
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
 * It never throws: a hook that fails to start or is killed gives `exitCode: null`.
 * `timedOut` is true only when the timeout killed it; the whole process tree is then killed too (POSIX: the shell runs as
 * its own process group and the group is killed; Windows: `taskkill /T /F`, best effort). `outputTruncated` is true when
 * stdout passed 16 MiB. JSON-formatted hook output is measured as plain text.
 * Returns {command, outChars, outTokens, exitCode, timedOut, outputTruncated}[]; `command` has secrets redacted.
 */
export function runSessionStartHooks(root, dir, { timeoutMs = 30000 } = {}) {
  try {
    const absRoot = resolve(root);
    const cwd = resolve(absRoot, normDir(dir));
    const back = relative(absRoot, cwd);
    if (back.startsWith('..') || isAbsolute(back)) return [];

    const s = readSettings(root, dir);
    const seen = new Set();
    const hooks = [];
    for (const h of [...hooksOf(s.shared), ...hooksOf(s.local)]) {
      if (h.event !== 'SessionStart' || !startupMatches(h.matcher) || seen.has(h.rawCommand)) continue;
      seen.add(h.rawCommand);
      hooks.push(h);
    }

    return hooks.map((h) => {
      const result = { command: h.command, outChars: 0, outTokens: 0, exitCode: null, timedOut: false, outputTruncated: false };
      try {
        const r = spawnSync(h.rawCommand, {
          cwd,
          shell: true,
          detached: process.platform !== 'win32', // own process group, so a timeout can kill the children too
          timeout: timeoutMs,
          killSignal: 'SIGKILL',
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          maxBuffer: 16 * 1024 * 1024,
          windowsHide: true,
          env: { ...process.env, CLAUDE_PROJECT_DIR: absRoot },
        });
        const out = typeof r.stdout === 'string' ? r.stdout : '';
        result.outChars = charCount(out);
        result.outTokens = estimateTokens(out);
        result.exitCode = r.status;
        result.timedOut = r.error?.code === 'ETIMEDOUT' && r.status === null;
        result.outputTruncated = r.error?.code === 'ENOBUFS';
        if ((result.timedOut || result.outputTruncated) && r.pid) killTree(r.pid);
      } catch {
        // keep the empty result
      }
      return result;
    });
  } catch {
    return [];
  }
}

/** Best-effort kill of a process and its children after `spawnSync` already killed the shell itself. */
function killTree(pid) {
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore', windowsHide: true });
    else process.kill(-pid, 'SIGKILL');
  } catch {
    // nothing left to kill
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
 * Folder names Claude Code may use for the project's auto memory: the absolute path with `/`, `\`, `:`, `.` and spaces
 * (strict) or every non-alphanumeric character (loose) replaced by `-`, with and without the leading `-`.
 */
export function memorySlugs(root) {
  const paths = new Set([resolve(root)]);
  try {
    paths.add(realpathSync(root));
  } catch {
    // keep the unresolved path only
  }
  const slugs = new Set();
  for (const p of paths) {
    for (const re of [/[/\\:.\s]/g, /[^A-Za-z0-9]/g]) {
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

  const claudeMd = readText(home, '.claude/CLAUDE.md', { within: null });
  if (claudeMd !== null) add('~/.claude/CLAUDE.md', stripHtmlComments(claudeMd), claudeMd);

  for (const rule of readRules(home, '', { within: null })) {
    const path = `~/${rule.rel}`;
    if (rule.skipped) out.push(loaded(path, { reason: 'personal', personal: true, status: 'skipped', skipReason: 'too-large' }));
    else if (rule.globs === null) add(path, rule.body, rule.text);
  }

  for (const slug of memorySlugs(root)) {
    const rel = `.claude/projects/${slug}/memory/MEMORY.md`;
    const abs = join(home, rel);
    if (!existsSync(abs) || !statSync(abs).isFile()) continue;
    const full = readText(home, rel, { within: null });
    if (full === null) continue;
    add(`~/${rel}`, capMemory(full), full);
    break;
  }
  return out;
}
