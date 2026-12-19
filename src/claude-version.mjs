// The installed Claude Code version and the notice `scan` and `check` print when the loading facts of
// `.agent-setup.json` were measured on another version (`agent-setup verify --write` records it). The `claude` CLI is
// asked at most once per process, and only when the configuration has `factsMeasured`; when it is absent nothing is
// printed and nothing fails. Bundled into the vendored check: runtime imports node:* only.
import { spawnSync } from 'node:child_process';

/** `X.Y.Z` from the output of `claude --version` ("2.1.353 (Claude Code)"), or the start of its first line; null when empty. */
export function parseVersion(text) {
  const first = String(text ?? '').trim().split('\n')[0] ?? '';
  return /\d+\.\d+\.\d+(?:[-+][\w.]+)?/.exec(first)?.[0] ?? (first.slice(0, 40) || null);
}

/** Runs `claude --version`; the version, or null when the CLI is absent or fails. */
export function askClaudeVersion() {
  const r = spawnSync('claude', ['--version'], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  return r.error || r.status !== 0 ? null : parseVersion(r.stdout);
}

let cached;

/** `askClaudeVersion`, asked once per process. */
export function installedClaudeVersion() {
  if (cached === undefined) cached = askClaudeVersion();
  return cached;
}

/**
 * The one-line notice when the facts were measured on another Claude Code version than the installed one, else null.
 * `version` returns the installed version or null; it is called only when `factsMeasured` names a version.
 */
export function factsNotice(factsMeasured, version = installedClaudeVersion) {
  const measured = typeof factsMeasured?.claudeVersion === 'string' ? factsMeasured.claudeVersion : null;
  if (measured === null) return null;
  const installed = version();
  if (installed === null || installed === parseVersion(measured)) return null;
  return `agent-setup: facts were measured on ${clean(measured)}; installed ${clean(installed)} — run \`agent-setup verify\`\n`;
}

const clean = (s) => String(s).replace(/[^\w.+\- ()]/g, '').slice(0, 40);
