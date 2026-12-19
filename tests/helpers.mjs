import { cpSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Copy tests/fixtures/<name> to a fresh temp dir (no git). */
export function materializeNoGit(name) {
  const dir = mkdtempSync(join(tmpdir(), `agent-setup-${name}-`));
  cpSync(join(ROOT, 'tests', 'fixtures', name), dir, { recursive: true });
  return dir;
}

/** Copy tests/fixtures/<name> to a fresh temp dir, `git init` and stage everything. */
export function materialize(name) {
  const dir = materializeNoGit(name);
  const opts = { cwd: dir, stdio: 'ignore' };
  execFileSync('git', ['init', '-q'], opts);
  execFileSync('git', ['add', '-A'], opts);
  return dir;
}
