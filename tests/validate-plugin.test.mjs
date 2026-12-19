import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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

test('the listing icon .claude-plugin/icon.png is the one binary file allowed', () => {
  const dir = pluginCopy();
  writeFileSync(join(dir, '.claude-plugin', 'icon.png'), 'x');
  writeFileSync(join(dir, '.claude-plugin', 'other.png'), 'x');
  const errors = validatePlugin(dir);
  assert.ok(!errors.some((e) => e.includes('icon.png')));
  assert.ok(errors.includes('binary file not allowed: .claude-plugin/other.png'));
});

test('README under 40 words is rejected', () => {
  const dir = pluginCopy();
  writeFileSync(join(dir, 'README.md'), '# Tiny\n\nToo short.\n');
  assert.ok(validatePlugin(dir).includes('README must have at least 40 words'));
});

test('folded description over 400 characters is rejected (read as its real text)', () => {
  const dir = pluginCopy();
  mkdirSync(join(dir, 'skills', 'long'));
  const words = 'word '.repeat(100).trim(); // 499 characters
  const folded = words.replace(/(.{60}) /g, '$1\n  ');
  writeFileSync(
    join(dir, 'skills', 'long', 'SKILL.md'),
    `---\nname: long\ndescription: >-\n  ${folded}\ndisable-model-invocation: true\n---\nBody\n`,
  );
  assert.ok(validatePlugin(dir).includes('skills/long/SKILL.md: description must be at most 400 characters'));
});

test('folded description within the limit is accepted', () => {
  const dir = pluginCopy();
  mkdirSync(join(dir, 'skills', 'ok'));
  writeFileSync(
    join(dir, 'skills', 'ok', 'SKILL.md'),
    '---\nname: ok\ndescription: >-\n  Short text\n  on two lines.\ndisable-model-invocation: true\n---\nBody\n',
  );
  assert.deepEqual(validatePlugin(dir), []);
});

test('malformed skill frontmatter is reported with the parser error', () => {
  const dir = pluginCopy();
  mkdirSync(join(dir, 'skills', 'bad'));
  writeFileSync(join(dir, 'skills', 'bad', 'SKILL.md'), '---\nname: bad\npaths: [a\n---\nBody\n');
  assert.ok(validatePlugin(dir).some((e) => e.startsWith('skills/bad/SKILL.md: invalid frontmatter')));
});

test('skill directory without SKILL.md is reported', () => {
  const dir = pluginCopy();
  mkdirSync(join(dir, 'skills', 'empty'));
  assert.ok(validatePlugin(dir).includes('skills/empty: SKILL.md missing'));
});

test('.DS_Store anywhere is rejected', () => {
  const dir = pluginCopy();
  writeFileSync(join(dir, 'skills', '.DS_Store'), 'x');
  assert.ok(validatePlugin(dir).includes('.DS_Store file not allowed: skills/.DS_Store'));
});

test('jpeg, webp and pdf count as binary files', () => {
  const dir = pluginCopy();
  for (const ext of ['jpeg', 'webp', 'pdf']) writeFileSync(join(dir, 'skills', 'run', `a.${ext}`), 'x');
  const errors = validatePlugin(dir);
  for (const ext of ['jpeg', 'webp', 'pdf']) {
    assert.ok(errors.includes(`binary file not allowed: skills/run/a.${ext}`), ext);
  }
});

test('in a git repo only tracked files are scanned for binaries', () => {
  const dir = pluginCopy();
  const opts = { cwd: dir, stdio: 'ignore' };
  execFileSync('git', ['init', '-q'], opts);
  execFileSync('git', ['add', '-A'], opts);
  writeFileSync(join(dir, 'skills', 'run', 'untracked.png'), 'x');
  assert.deepEqual(validatePlugin(dir), []);
  execFileSync('git', ['add', '-A'], opts);
  assert.ok(validatePlugin(dir).includes('binary file not allowed: skills/run/untracked.png'));
});

test('files in private working directories are scanned when tracked', () => {
  const dir = pluginCopy();
  mkdirSync(join(dir, '.private'));
  writeFileSync(join(dir, '.private', 'secret.png'), 'x');
  assert.ok(validatePlugin(dir).includes('binary file not allowed: .private/secret.png'));
});
