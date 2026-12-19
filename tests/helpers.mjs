import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Skip reason for tests that rebuild dist/ with esbuild (a devDependency), or false when it is installed. */
export const ESBUILD_SKIP = (() => {
  try {
    createRequire(import.meta.url).resolve('esbuild');
    return false;
  } catch {
    return 'esbuild is not installed: run npm ci';
  }
})();

const made = [];
process.once('exit', () => {
  // best effort: on Windows a child process (a hook from a timeout test) may still hold a directory, and a leftover
  // temp dir must never fail the suite
  for (const dir of made) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // ignored
    }
  }
});

/** Temp dir that is removed when the test process exits. */
export function tempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}

/** Copy tests/fixtures/<name> to a fresh temp dir (no git). */
export function materializeNoGit(name) {
  const dir = tempDir(`agent-setup-${name}-`);
  cpSync(join(ROOT, 'tests', 'fixtures', name), dir, { recursive: true });
  return dir;
}

/** `git init` and stage everything in `dir`. */
export function gitInit(dir) {
  const opts = { cwd: dir, stdio: 'ignore' };
  execFileSync('git', ['init', '-q'], opts);
  execFileSync('git', ['add', '-A'], opts);
}

/** Copy tests/fixtures/<name> to a fresh temp dir, `git init` and stage everything. */
export function materialize(name) {
  const dir = materializeNoGit(name);
  gitInit(dir);
  return dir;
}

/** Temp dir holding `files` ({relPath: text}); git-initialised and staged unless `git` is false. */
export function makeRepo(files, { git = true } = {}) {
  const dir = tempDir('agent-setup-repo-');
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  if (git) gitInit(dir);
  return dir;
}

/** The `bloated` fixture plus `web/huge.bin` (5 MiB), which is generated here and never committed. */
export function materializeBloated() {
  const dir = materializeNoGit('bloated');
  writeFileSync(join(dir, 'web', 'huge.bin'), Buffer.alloc(5 * 1024 * 1024, 0x61));
  gitInit(dir);
  return dir;
}
