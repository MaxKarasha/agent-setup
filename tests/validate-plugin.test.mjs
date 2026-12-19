import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validatePlugin } from '../tools/validate-plugin.mjs';
import { ROOT } from './helpers.mjs';

/** Temp copy of the plugin-relevant parts of the repo, safe to mutate. */
function pluginCopy() {
  const dir = mkdtempSync(join(tmpdir(), 'agent-setup-plugin-'));
  for (const name of ['.claude-plugin', 'skills', 'package.json', 'README.md']) {
    cpSync(join(ROOT, name), join(dir, name), { recursive: true });
  }
  return dir;
}

test('repo plugin is valid', () => {
  assert.deepEqual(validatePlugin(ROOT), []);
});

test('skill without disable-model-invocation: true is rejected', () => {
  const dir = pluginCopy();
  mkdirSync(join(dir, 'skills', 'x'));
  writeFileSync(join(dir, 'skills', 'x', 'SKILL.md'), '---\nname: x\ndescription: Does x.\n---\nBody\n');
  assert.ok(validatePlugin(dir).includes('skills/x/SKILL.md: disable-model-invocation must be true'));
});

test('version drift between plugin.json and marketplace.json is reported', () => {
  const dir = pluginCopy();
  const file = join(dir, '.claude-plugin', 'marketplace.json');
  const market = JSON.parse(readFileSync(file, 'utf8'));
  market.plugins[0].version = '0.0.9';
  writeFileSync(file, JSON.stringify(market));
  assert.ok(validatePlugin(dir).some((e) => e.includes('version drift')));
});

test('agents/ directory is rejected', () => {
  const dir = pluginCopy();
  mkdirSync(join(dir, 'agents'));
  assert.ok(validatePlugin(dir).includes('agents/ is not allowed (idle context cost)'));
});

test('binary file inside the plugin is rejected', () => {
  const dir = pluginCopy();
  writeFileSync(join(dir, 'skills', 'run', 'logo.png'), 'x');
  assert.ok(validatePlugin(dir).includes('binary file not allowed: skills/run/logo.png'));
});

test('README under 40 words is rejected', () => {
  const dir = pluginCopy();
  writeFileSync(join(dir, 'README.md'), '# Tiny\n\nToo short.\n');
  assert.ok(validatePlugin(dir).includes('README must have at least 40 words'));
});
