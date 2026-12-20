import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ESBUILD_SKIP, ROOT, tempDir } from './helpers.mjs';

/** Temp copy of what a version bump touches and needs, safe to mutate. node_modules is linked for esbuild unless `deps` is false. */
function releaseCopy({ deps = true } = {}) {
  const dir = tempDir('agent-setup-bump-');
  for (const name of ['.claude-plugin', 'plugin', 'ci', 'tools', 'src', 'dist', 'package.json', 'package-lock.json']) {
    cpSync(join(ROOT, name), join(dir, name), { recursive: true });
  }
  if (deps) symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'junction');
  return dir;
}

function bump(dir, ...args) {
  return spawnSync(process.execPath, [join(dir, 'tools', 'bump-version.mjs'), ...args], { encoding: 'utf8' });
}

const json = (dir, rel) => JSON.parse(readFileSync(join(dir, rel), 'utf8'));

test('bump sets the version in the three manifests and rebuilds the dist bundle', { skip: ESBUILD_SKIP }, () => {
  const dir = releaseCopy();
  const res = bump(dir, '0.1.1');
  assert.equal(res.status, 0, res.stderr);
  assert.equal(json(dir, 'package.json').version, '0.1.1');
  assert.equal(json(dir, 'package-lock.json').version, '0.1.1');
  assert.equal(json(dir, 'package-lock.json').packages[''].version, '0.1.1');
  assert.equal(json(dir, 'plugin/.claude-plugin/plugin.json').version, '0.1.1');
  const pkgName = json(dir, 'package.json').name;
  for (const skill of ['run', 'audit', 'measure']) {
    const text = readFileSync(join(dir, 'plugin', 'skills', skill, 'SKILL.md'), 'utf8');
    assert.ok(text.includes(`${pkgName}@0.1.1`), `${skill} pins the new version`);
    assert.ok(!/@maxkarasha\/agent-setup@0\.(?!1\.1)\d+\.\d+/.test(text), `${skill} keeps no old pin`);
  }
  assert.equal(json(dir, '.claude-plugin/marketplace.json').plugins[0].version, '0.1.1');
  for (const ci of ['github-actions-verify.yml', 'gitlab-ci-verify.yml']) {
    const text = readFileSync(join(dir, 'ci', ci), 'utf8');
    assert.ok(text.includes(`${pkgName}@0.1 verify`), `${ci} pins the new major.minor`);
    assert.ok(!/@maxkarasha\/agent-setup@0\.(?!1\b)\d+\b/.test(text), `${ci} keeps no old pin`);
  }
  const banner = readFileSync(join(dir, 'dist', 'agent-setup-check.mjs'), 'utf8').split('\n')[0];
  assert.match(banner, /^\/\/ agent-setup-check v0\.1\.1\. /);
  assert.equal(bump(dir, '--check').status, 0);
});

test('--check exits 1 when the manifests disagree', () => {
  const dir = releaseCopy();
  const file = join(dir, 'plugin', '.claude-plugin', 'plugin.json');
  writeFileSync(file, JSON.stringify({ ...json(dir, 'plugin/.claude-plugin/plugin.json'), version: '0.0.9' }, null, 2));
  const res = bump(dir, '--check');
  assert.equal(res.status, 1);
  assert.match(res.stderr, /plugin\.json=0\.0\.9/);
});

test('--check exits 1 when the dist banner lags the manifests', () => {
  const dir = releaseCopy();
  const file = join(dir, 'dist', 'agent-setup-check.mjs');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/^\/\/ agent-setup-check v[^.]+\.[^.]+\.[^.]+\./, '// agent-setup-check v9.9.9.'));
  const res = bump(dir, '--check');
  assert.equal(res.status, 1);
  assert.match(res.stderr, /dist=9\.9\.9/);
});

test('a version that is not semver is refused and nothing changes', () => {
  const dir = releaseCopy();
  const before = readFileSync(join(dir, 'package.json'), 'utf8');
  const res = bump(dir, 'v1');
  assert.equal(res.status, 2);
  assert.equal(readFileSync(join(dir, 'package.json'), 'utf8'), before);
});

test('--check exits 1 when the lockfile root package disagrees with the lockfile header', () => {
  const dir = releaseCopy();
  const lock = json(dir, 'package-lock.json');
  lock.packages[''].version = '0.0.9';
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify(lock, null, 2));
  const res = bump(dir, '--check');
  assert.equal(res.status, 1);
  assert.match(res.stderr, /package-lock\.json=\d+\.\d+\.\d+\/0\.0\.9/);
});

test('--check needs no devDependencies (a fresh clone before npm ci)', () => {
  const res = bump(releaseCopy({ deps: false }), '--check');
  assert.equal(res.status, 0, res.stderr);
});

test('--check exits 1 when a skill pins another npm version', () => {
  const dir = releaseCopy({ deps: false });
  const file = join(dir, 'plugin', 'skills', 'run', 'SKILL.md');
  const name = json(dir, 'package.json').name;
  writeFileSync(file, readFileSync(file, 'utf8').replace(new RegExp(`${name.replace('/', '\\/')}@[0-9.]+`), `${name}@0.0.9`));
  const res = bump(dir, '--check');
  assert.equal(res.status, 1);
  assert.match(res.stderr, /skills=/);
});

test('a prerelease leaves the CI snippets pinned to the last release line', { skip: ESBUILD_SKIP }, () => {
  const dir = releaseCopy();
  const before = readFileSync(join(dir, 'ci', 'github-actions-verify.yml'), 'utf8');
  const res = bump(dir, '0.9.0-rc.1');
  assert.equal(res.status, 0, res.stderr);
  assert.equal(readFileSync(join(dir, 'ci', 'github-actions-verify.yml'), 'utf8'), before);
});
