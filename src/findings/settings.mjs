// Findings about settings, hooks and skills: secrets (PB015), personal permission sprawl (PB016), skill listing
// cost (PB017), heavy hook output (PB020), missing edit-time checks (PB022) and settings gotchas (PB026).
// Every string here comes from the redacted views (`findSecrets`, `hooksOf`, `settingsGotchas`); raw settings are
// read for counts only. Settings are evaluated per start directory: Claude Code reads them from the start directory only. Runtime imports: node:* and sibling modules only.
import { basename } from 'node:path';
import { readText } from '../files.mjs';
import { isExcluded, joinPath, showDir } from '../paths.mjs';
import { unboundedOutputHooks } from '../settings.mjs';
import { finding, fmt, lineOf, permissionCount, plural, quote } from './common.mjs';

const SECRET_NAMES = {
  figma: 'Figma token',
  github: 'GitHub token',
  'github-pat': 'GitHub token',
  gitlab: 'GitLab token',
  npm: 'access token (npm_…)',
  google: 'Google API key',
  stripe: 'Stripe key',
  sk: 'API key (sk-…)',
  slack: 'Slack token',
  'slack-app': 'Slack app token',
  aws: 'AWS access key',
  jwt: 'JSON Web Token',
  bearer: 'Bearer token',
  'private-key': 'private key',
  assignment: 'secret in a key=value pair',
};
const LOCAL_ALLOW_SPRAWL = 20;
const EDIT_HOOK_EVENTS = new Set(['PreToolUse', 'PostToolUse']);
// Configuration files of linters and formatters an edit-time hook could run.
const LINT_CONFIG = /^(?:\.eslintrc(?:\.\w+)?|eslint\.config\.[cm]?[jt]s|\.prettierrc(?:\.\w+)?|prettier\.config\.[cm]?[jt]s|biome\.jsonc?|\.stylelintrc(?:\.\w+)?|stylelint\.config\.[cm]?js|ruff\.toml|\.ruff\.toml|\.golangci\.ya?ml|\.rubocop\.yml|\.clang-format|rustfmt\.toml|\.rustfmt\.toml|\.swiftlint\.yml|\.php-cs-fixer(?:\.dist)?\.php|\.editorconfig-checker\.json)$/;
const LINT_SCRIPT = /^(?:lint|format|fmt|check|prettier|eslint|stylelint|biome)(?::|$)/;

const placeOf = (d) => (d === '' ? 'at the repository root' : `in ${d}`);
const sessionsIn = (d) => `sessions started ${placeOf(d)}`;
/** "sessions started at the repository root, in api and in web". */
function sessionsInAll(dirs) {
  const places = [...dirs].sort().map(placeOf);
  return `sessions started ${places.length === 1 ? places[0] : `${places.slice(0, -1).join(', ')} and ${places[places.length - 1]}`}`;
}

function secretFindings(core) {
  return core.secrets.map((s) => {
    const where = !core.files.git
      ? '; anyone with a copy of this directory gets the credential'
      : s.tracked
        ? '; git tracks the file, so the credential is published with the repository'
        : '; the file is not tracked, but every tool and backup that reads it gets the credential';
    return finding('PB015', {
      file: s.file,
      line: s.line,
      key: `${s.kind}:${s.digest}`,
      message: `${s.file} holds a ${SECRET_NAMES[s.kind] ?? 'credential'} (${s.masked})${where}.`,
      evidence: `${s.file}:${s.line}: ${s.masked} (${s.kind}, masked)${s.placeholder ? '; the line has a long run of one character, which looks like a placeholder' : ''}`,
      confidence: s.placeholder ? 'low' : 'high',
    });
  });
}

function permissionFindings(core) {
  const out = [];
  for (const s of core.settings) {
    const localAllow = permissionCount(s.local, 'allow');
    if (localAllow <= LOCAL_ALLOW_SPRAWL || permissionCount(s.shared, 'allow') > 0 || permissionCount(s.shared, 'deny') > 0) continue;
    out.push(finding('PB016', {
      file: s.localPath,
      line: lineOf(s.localText, /"allow"\s*:/),
      key: 'sprawl',
      message: `${plural(localAllow, 'allow rule')} live only in ${s.localPath}; the shared ${s.sharedPath} has no allow or deny rules, so each teammate builds the same list alone.`,
      evidence: `${s.localPath}: ${fmt(localAllow)} allow rules; ${s.sharedPath}: ${s.shared === null ? 'absent' : '0 allow, 0 deny'}`,
    }));
  }
  return out;
}

function skillFindings(core) {
  const out = [];
  for (const sk of core.skills) {
    if (!sk.modelInvocable || sk.descChars <= core.config.skillDescWarn) continue;
    const text = readText(core.root, sk.path);
    out.push(finding('PB017', {
      file: sk.path,
      line: lineOf(text, /^description\s*:/),
      key: 'description',
      message: `Skill ${sk.name} is model-invocable with a ${fmt(sk.descChars)}-char description, which sits in context on every turn (${fmt(sk.tokens)} estimated tokens).`,
      evidence: `${sk.path}: description and when_to_use ${fmt(sk.descChars)} chars, warning threshold ${fmt(core.config.skillDescWarn)}`,
      tokens: sk.tokens,
    }));
  }
  return out;
}

function hookFindings(core) {
  const out = [];
  for (const h of core.hooks) {
    for (const u of unboundedOutputHooks([h])) {
      out.push(finding('PB020', {
        file: h.file,
        line: h.line,
        key: `unbounded:${h.event}:${h.rawCommand ?? h.command}`,
        message: `${h.event} hook ${quote(u.command)} of ${sessionsIn(h.startDir)} prints a whole file with no limit: its cost grows with the file, in every ${h.event === 'SessionStart' ? 'session' : 'prompt'}.`,
        evidence: `${h.file}${h.line ? `:${h.line}` : ''}: ${u.reason}`,
        confidence: 'medium',
      }));
    }
  }
  for (const r of core.hookRuns ?? []) {
    if (r.outChars <= core.config.hookOutputWarn) continue;
    const h = core.hooks.find((x) => x.startDir === r.startDir && x.event === 'SessionStart' && x.command === r.command);
    out.push(finding('PB020', {
      file: h?.file ?? core.settings.find((s) => s.dir === r.startDir)?.sharedPath ?? null,
      line: h?.line ?? null,
      key: `run:${h?.rawCommand ?? r.command}`,
      message: `SessionStart hook ${quote(r.command)} printed ${fmt(r.outChars)} chars into ${sessionsIn(r.startDir)} at startup (measured by running it).`,
      evidence: `ran ${quote(r.command)} in ${showDir(r.startDir)}: ${fmt(r.outChars)} chars of stdout, exit code ${r.exitCode ?? 'none'}${r.timedOut ? ', timed out' : ''}; warning threshold ${fmt(core.config.hookOutputWarn)}`,
      label: 'measured',
    }));
  }
  return out;
}

/** The first linter or formatter configuration found, or null. */
function lintConfig(core) {
  for (const rel of [...core.files.all].sort()) {
    if (isExcluded(rel)) continue;
    if (LINT_CONFIG.test(basename(rel))) return rel;
  }
  const pkg = readText(core.root, 'package.json');
  if (pkg !== null) {
    try {
      const scripts = JSON.parse(pkg)?.scripts ?? {};
      const name = Object.keys(scripts).find((k) => LINT_SCRIPT.test(k));
      if (name) return `package.json (script "${name}")`;
    } catch {
      // an unparsable package.json names no script
    }
  }
  return null;
}

/**
 * One finding per repository (ruling R19) listing the start directories whose own shared settings run no check on edit,
 * while a linter or formatter is configured. When the root's shared settings have an edit hook, a start directory
 * without one is a guardrail lost in that subdirectory: PB027 reports it (the root hook does not apply there, measured
 * for an `InstructionsLoaded` hook), so this finding is silent then and the gap is reported once.
 */
function editTimeFindings(core) {
  if (core.texts.size === 0) return [];
  const tool = lintConfig(core);
  if (tool === null) return [];
  const hasEditHook = (dir) => core.hooks.some((h) => h.startDir === dir && h.source === 'shared' && EDIT_HOOK_EVENTS.has(h.event));
  if (hasEditHook('')) return [];
  const lacking = core.startDirs.map((d) => d.dir).filter((d) => !hasEditHook(d));
  if (lacking.length === 0) return [];
  const claudeMd = (d) => joinPath(d, 'CLAUDE.md');
  const file = [claudeMd(lacking[0]), 'CLAUDE.md'].find((f) => core.files.all.has(f)) ?? (tool.startsWith('package.json') ? 'package.json' : tool);
  const where = sessionsInAll(lacking);
  return [
    finding('PB022', {
      file,
      line: null,
      key: 'edit-time-checks', // one finding per repository: a keep verdict holds while the list of directories changes
      message: `${tool} configures a linter or formatter, but ${where} have no shared PreToolUse or PostToolUse hook that runs a check when the agent edits.`,
      evidence: lacking
        .map((d) => {
          const st = core.settings.find((x) => x.dir === d);
          return `${st.sharedPath}: ${st.shared === null ? 'absent' : 'no PreToolUse or PostToolUse hook'}`;
        })
        .join('; '),
      confidence: 'medium',
    }),
  ];
}

function gotchaFindings(core) {
  const out = [];
  for (const s of core.settings) {
    for (const g of s.gotchas) {
      // `detail` starts with the quoted rule, then "in <list> (<source>)" when both files were merged
      const local = /^ in \w+ \(local\)/.test(g.detail.slice(g.rule.length + 2));
      const file = local ? s.localPath : s.sharedPath;
      const text = local ? s.localText : s.sharedText;
      const needle = JSON.stringify(g.rule);
      out.push(finding('PB026', {
        file,
        line: lineOf(text, { test: (l) => l.includes(needle) }),
        key: `${g.kind}:${g.rule}`,
        message: g.detail,
        evidence: `${file}: ${quote(g.rule)} (${g.kind})`,
      }));
    }
    for (const [path, error] of [[s.sharedPath, s.sharedError], [s.localPath, s.localError]]) {
      if (error === null) continue;
      out.push(finding('PB026', { file: path, line: null, key: 'invalid-json', message: `${path} does not parse (${error}), so Claude Code ignores every setting in it.`, evidence: `${path}: ${error}` }));
    }
    if (s.localTracked) {
      out.push(finding('PB026', {
        file: s.localPath,
        line: null,
        key: 'local-tracked',
        message: `git tracks ${s.localPath}, the personal settings file, so one person's permissions and hooks reach everyone who clones the repository.`,
        evidence: `${s.localPath}: tracked by git`,
      }));
    }
  }
  return out;
}

export function settingsFindings(core) {
  return [...secretFindings(core), ...permissionFindings(core), ...skillFindings(core), ...hookFindings(core), ...editTimeFindings(core), ...gotchaFindings(core)];
}
