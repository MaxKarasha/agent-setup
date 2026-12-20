import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers.mjs';

// Temp directories made outside tests/helpers.mjs are never removed: one full run used to leave about 600 of them.
test('tests make temp directories only through tempDir() in helpers.mjs, which removes them on exit', () => {
  const dir = join(ROOT, 'tests');
  const offenders = readdirSync(dir)
    .filter((f) => f.endsWith('.mjs') && f !== 'helpers.mjs')
    .filter((f) => /\bmkdtemp(Sync)?\s*\(/.test(readFileSync(join(dir, f), 'utf8')));
  assert.deepEqual(offenders, []);
});
