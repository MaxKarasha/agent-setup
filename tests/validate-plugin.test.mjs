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
  for (const name of ['.claude-plugin', 'plugin', 'package.json', 'README.md']) {
    cpSync(join(ROOT, name), join(dir, name), { recursive: true });
  }
  return dir;
}

test('repo plugin is valid', () => {
  assert.deepEqual(validatePlugin(ROOT), []);
});

test('skill without disable-model-invocation: true is rejected', () => {
  const dir = pluginCopy();
  mkdirSync(join(dir, 'plugin', 'skills', 'x'));
  writeFileSync(join(dir, 'plugin', 'skills', 'x', 'SKILL.md'), '---\nname: x\ndescription: Does x.\n---\nBody\n');
  assert.ok(validatePlugin(dir).includes('plugin/skills/x/SKILL.md: disable-model-invocation must be true'));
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
  writeFileSync(join(dir, 'plugin', 'skills', 'run', 'logo.png'), 'x');
  assert.ok(validatePlugin(dir).includes('binary file not allowed: plugin/skills/run/logo.png'));
});

test('the listing icon plugin/.claude-plugin/icon.png is the one binary file allowed', () => {
  const dir = pluginCopy();
  writeFileSync(join(dir, 'plugin', '.claude-plugin', 'icon.png'), 'x');
  writeFileSync(join(dir, 'plugin', '.claude-plugin', 'other.png'), 'x');
  const errors = validatePlugin(dir);
  assert.ok(!errors.some((e) => e.includes('icon.png')));
  assert.ok(errors.includes('binary file not allowed: plugin/.claude-plugin/other.png'));
});

test('README under 40 words is rejected', () => {
  const dir = pluginCopy();
  writeFileSync(join(dir, 'README.md'), '# Tiny\n\nToo short.\n');
  assert.ok(validatePlugin(dir).includes('README must have at least 40 words'));
});

test('folded description over 400 characters is rejected (read as its real text)', () => {
  const dir = pluginCopy();
  mkdirSync(join(dir, 'plugin', 'skills', 'long'));
  const words = 'word '.repeat(100).trim(); // 499 characters
  const folded = words.replace(/(.{60}) /g, '$1\n  ');
  writeFileSync(
    join(dir, 'plugin', 'skills', 'long', 'SKILL.md'),
    `---\nname: long\ndescription: >-\n  ${folded}\ndisable-model-invocation: true\n---\nBody\n`,
  );
  assert.ok(validatePlugin(dir).includes('plugin/skills/long/SKILL.md: description must be at most 400 characters'));
});

test('folded description within the limit is accepted', () => {
  const dir = pluginCopy();
  mkdirSync(join(dir, 'plugin', 'skills', 'ok'));
  writeFileSync(
    join(dir, 'plugin', 'skills', 'ok', 'SKILL.md'),
    '---\nname: ok\ndescription: >-\n  Short text\n  on two lines.\ndisable-model-invocation: true\n---\nBody\n',
  );
  assert.deepEqual(validatePlugin(dir), []);
});

test('malformed skill frontmatter is reported with the parser error', () => {
  const dir = pluginCopy();
  mkdirSync(join(dir, 'plugin', 'skills', 'bad'));
  writeFileSync(join(dir, 'plugin', 'skills', 'bad', 'SKILL.md'), '---\nname: bad\npaths: [a\n---\nBody\n');
  assert.ok(validatePlugin(dir).some((e) => e.startsWith('plugin/skills/bad/SKILL.md: invalid frontmatter')));
});

test('skill directory without SKILL.md is reported', () => {
  const dir = pluginCopy();
  mkdirSync(join(dir, 'plugin', 'skills', 'empty'));
  assert.ok(validatePlugin(dir).includes('plugin/skills/empty: SKILL.md missing'));
});

test('.DS_Store anywhere is rejected', () => {
  const dir = pluginCopy();
  writeFileSync(join(dir, 'plugin', 'skills', '.DS_Store'), 'x');
  assert.ok(validatePlugin(dir).includes('.DS_Store file not allowed: plugin/skills/.DS_Store'));
});

test('jpeg, webp and pdf count as binary files', () => {
  const dir = pluginCopy();
  for (const ext of ['jpeg', 'webp', 'pdf']) writeFileSync(join(dir, 'plugin', 'skills', 'run', `a.${ext}`), 'x');
  const errors = validatePlugin(dir);
  for (const ext of ['jpeg', 'webp', 'pdf']) {
    assert.ok(errors.includes(`binary file not allowed: plugin/skills/run/a.${ext}`), ext);
  }
});

test('in a git repo only tracked files are scanned for binaries', () => {
  const dir = pluginCopy();
  const opts = { cwd: dir, stdio: 'ignore' };
  execFileSync('git', ['init', '-q'], opts);
  execFileSync('git', ['add', '-A'], opts);
  writeFileSync(join(dir, 'plugin', 'skills', 'run', 'untracked.png'), 'x');
  assert.deepEqual(validatePlugin(dir), []);
  execFileSync('git', ['add', '-A'], opts);
  assert.ok(validatePlugin(dir).includes('binary file not allowed: plugin/skills/run/untracked.png'));
});

test('files in private working directories are scanned when tracked', () => {
  const dir = pluginCopy();
  mkdirSync(join(dir, '.private'));
  writeFileSync(join(dir, '.private', 'secret.png'), 'x');
  assert.ok(validatePlugin(dir).includes('binary file not allowed: .private/secret.png'));
});

// --- what the Claude Directory accepts in plugin/ ----------------------------------------------------------------

test('code inside the plugin folder is rejected', () => {
  const dir = pluginCopy();
  writeFileSync(join(dir, 'plugin', 'skills', 'run', 'helper.mjs'), 'export {};\n');
  writeFileSync(join(dir, 'plugin', 'skills', 'run', 'go.sh.md'), '#!/bin/sh\necho hi\n');
  const errors = validatePlugin(dir);
  assert.ok(errors.includes('plugin file type not allowed (Markdown, JSON, YAML or text only): plugin/skills/run/helper.mjs'));
  assert.ok(errors.includes('plugin file starts with #!: plugin/skills/run/go.sh.md'));
});

test('an instruction file or a CLAUDE_PLUGIN_ROOT command inside the plugin is rejected', () => {
  const dir = pluginCopy();
  writeFileSync(join(dir, 'plugin', 'CLAUDE.md'), '# notes\n');
  writeFileSync(join(dir, 'plugin', 'skills', 'run', 'extra.md'), 'Run `node "${CLAUDE_PLUGIN_ROOT}/cli/x.mjs"`.\n');
  const errors = validatePlugin(dir);
  assert.ok(errors.includes('instruction file not allowed in the plugin: plugin/CLAUDE.md'));
  assert.ok(errors.includes('plugin file runs code from the plugin folder: plugin/skills/run/extra.md'));
});

test('the npm pin in the skills must match package.json', () => {
  const dir = pluginCopy();
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  writeFileSync(join(dir, 'plugin', 'skills', 'run', 'old.md'), `Run \`npx --yes ${pkg.name}@0.0.1 scan\`.\n`);
  assert.ok(validatePlugin(dir).includes(`plugin/skills/run/old.md: pins ${pkg.name}@0.0.1, package.json is ${pkg.version}`));
});

test('the marketplace must point at the plugin folder', () => {
  const dir = pluginCopy();
  const file = join(dir, '.claude-plugin', 'marketplace.json');
  const market = JSON.parse(readFileSync(file, 'utf8'));
  market.plugins[0].source = './';
  writeFileSync(file, JSON.stringify(market));
  assert.ok(validatePlugin(dir).includes('marketplace.json: plugins[0].source must be "./plugin"'));
});

test('the plugin folder needs its own README of 40 words or more', () => {
  const dir = pluginCopy();
  writeFileSync(join(dir, 'plugin', 'README.md'), '# Tiny\n');
  assert.ok(validatePlugin(dir).includes('plugin/README.md must have at least 40 words'));
});
