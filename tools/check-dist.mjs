// Fails when the committed bundle is not what the build produces from the sources: rebuilds to a temporary file and
// compares the bytes. Usage: node tools/check-dist.mjs [bundle]   (default dist/agent-setup-check.mjs)
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle, DIST, ROOT } from './build.mjs';

/** True when `committed` holds the bytes the build produces. */
export async function distIsCurrent(committed = DIST) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-setup-dist-'));
  try {
    const fresh = join(dir, 'agent-setup-check.mjs');
    await bundle(fresh);
    let have;
    try {
      have = readFileSync(committed);
    } catch {
      return false;
    }
    return have.equals(readFileSync(fresh));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2] ? resolve(process.argv[2]) : DIST;
  if (await distIsCurrent(file)) {
    console.log(`${relative(ROOT, file) || file} is current`);
  } else {
    console.error(`${relative(ROOT, file) || file} is missing or differs from the build of the sources. Run "npm run build" and commit the result.`);
    process.exit(1);
  }
}
