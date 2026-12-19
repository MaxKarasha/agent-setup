// The installed Claude Code version and the notice `scan` and `check` print when the loading facts of
// `.agent-setup.json` were measured on another version (`agent-setup verify --write` records it). The `claude` CLI is
// asked at most once per process, and only when the configuration has `factsMeasured`; when it is absent nothing is
// printed and nothing fails. Bundled into the vendored check: runtime imports node:* only.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** `X.Y.Z` from the output of `claude --version` ("2.1.353 (Claude Code)"), or the start of its first line; null when empty. */
export function parseVersion(text) {
  const first = String(text ?? '').trim().split('\n')[0] ?? '';
  return /\d+\.\d+\.\d+(?:[-+][\w.]+)?/.exec(first)?.[0] ?? (first.slice(0, 40) || null);
}

/**
 * How to start `claude`: `{command, args}` to put before its own arguments, or null when it cannot be found. Elsewhere
 * than Windows this is `claude` on PATH. On Windows a spawn without a shell finds `claude.exe` but not npm's `claude.cmd`
 * shim, so the shim is read and the script it starts (`cli.js`, run with this Node) or binary is started directly.
 */
export function resolveClaude({ env = process.env, platform = process.platform } = {}) {
  if (platform !== 'win32') return { command: 'claude', args: [] };
  const dirs = String(env.PATH ?? env.Path ?? '').split(';').filter(Boolean);
  for (const dir of dirs) if (existsSync(join(dir, 'claude.exe'))) return { command: join(dir, 'claude.exe'), args: [] };
  for (const dir of dirs) {
    const shim = join(dir, 'claude.cmd');
    if (!existsSync(shim)) continue;
    let text = '';
    try {
      text = readFileSync(shim, 'utf8');
    } catch {
      continue;
    }
    // npm's cmd-shim first tests for "%dp0%\node.exe" (a Node next to the shim), then starts the script: take the script
    const found = [...text.matchAll(/"%~?dp0%?\\?([^"%]+\.(?:js|exe))"/gi)].map((m) => m[1]).filter((t) => !/(^|[\\/])node\.exe$/i.test(t));
    const rel = found.find((t) => /\.js$/i.test(t)) ?? found.at(-1);
    if (!rel) continue;
    const target = join(dir, ...rel.split(/[\\/]/));
    if (!existsSync(target)) continue;
    return target.toLowerCase().endsWith('.js') ? { command: process.execPath, args: [target] } : { command: target, args: [] };
  }
  return null;
}

/** Runs `claude --version`; the version, or null when the CLI is absent or fails. */
export function askClaudeVersion({ env = process.env } = {}) {
  const claude = resolveClaude({ env });
  if (claude === null) return null;
  const r = spawnSync(claude.command, [...claude.args, '--version'], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, env });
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
