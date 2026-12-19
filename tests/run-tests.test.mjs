import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT } from './helpers.mjs';

test('run-tests exits 1 with "no tests found" when there is nothing to run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-setup-runner-'));
  mkdirSync(join(dir, 'tools'));
  mkdirSync(join(dir, 'tests'));
  copyFileSync(join(ROOT, 'tools', 'run-tests.mjs'), join(dir, 'tools', 'run-tests.mjs'));
  const res = spawnSync(process.execPath, [join(dir, 'tools', 'run-tests.mjs')], { encoding: 'utf8' });
  assert.equal(res.status, 1);
  assert.match(res.stderr, /no tests found/);
});
