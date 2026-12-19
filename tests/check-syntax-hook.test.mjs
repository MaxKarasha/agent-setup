import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, tempDir } from './helpers.mjs';

const HOOK = join(ROOT, 'tools', 'hooks', 'check-syntax.mjs');

/** Runs the hook with a PostToolUse payload for `file` (or raw `input`). */
function hook(file, input = JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: file } })) {
  return spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8' });
}

function project(files) {
  const dir = tempDir('agent-setup-hook-');
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}

test('a valid .mjs file passes silently', () => {
  const dir = project({ 'a.mjs': 'export const x = 1;\n' });
  const res = hook(join(dir, 'a.mjs'));
  assert.equal(res.status, 0);
  assert.equal(res.stderr, '');
});

test('a syntax error in a .mjs file exits 2 and names the file', () => {
  const dir = project({ 'bad.mjs': 'const x = ;\n' });
  const res = hook(join(dir, 'bad.mjs'));
  assert.equal(res.status, 2);
  assert.match(res.stderr, /bad\.mjs failed/);
});

test('a .js file is checked only inside an ES module package', () => {
  const esm = project({ 'package.json': '{"type":"module"}', 'src/bad.js': 'const x = ;\n' });
  assert.equal(hook(join(esm, 'src', 'bad.js')).status, 2);
  const cjs = project({ 'package.json': '{}', 'src/esm-syntax.js': "import x from './x.js';\nexport default x;\n" });
  assert.equal(hook(join(cjs, 'src', 'esm-syntax.js')).status, 0);
});

test('other files, missing files and malformed input are ignored', () => {
  const dir = project({ 'notes.md': '# x\n' });
  assert.equal(hook(join(dir, 'notes.md')).status, 0);
  assert.equal(hook(join(dir, 'gone.mjs')).status, 0);
  assert.equal(hook(null, 'not json').status, 0);
  assert.equal(hook(null, '{}').status, 0);
});
