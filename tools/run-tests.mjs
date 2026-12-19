#!/usr/bin/env node
// Runs every tests/**/*.test.mjs (fixtures excluded) with the Node test runner.
// `node --test tests/` treats the directory as a file on Node 22+, and globs are
// unsupported on Node 20, so the file list is built here.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const testsDir = join(root, 'tests');

function* findTests(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'fixtures') yield* findTests(abs);
    } else if (entry.name.endsWith('.test.mjs')) {
      yield relative(root, abs);
    }
  }
}

const files = [...findTests(testsDir)].sort();
if (files.length === 0) {
  console.error('no tests found');
  process.exit(1);
}
const result = spawnSync(process.execPath, ['--test', ...files], { cwd: root, stdio: 'inherit' });
process.exit(result.status ?? 1);
