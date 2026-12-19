import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../cli/agent-setup.mjs';
import { materializeNoGit, tempDir } from './helpers.mjs';

const git = (dir, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8' });

/** A fixture copied to a temp dir and committed, so "git status --porcelain" shows any file the commands add or change. */
function committed(name) {
  const dir = materializeNoGit(name);
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'fixture');
  return dir;
}

const run = (args) => {
  const o = { out: '', err: '' };
  const code = main(args, { stdout: (s) => (o.out += s), stderr: (s) => (o.err += s) });
  return { code, ...o };
};

for (const fixture of ['healthy-nonstandard', 'bloated', 'drift']) {
  test(`scan, explain, check and sessions leave the ${fixture} repository untouched`, () => {
    const root = committed(fixture);
    // an empty home: the commands must never read or write the real one
    const home = tempDir('agent-setup-home-');
    mkdirSync(join(home, '.claude'), { recursive: true });
    const before = git(root, 'status', '--porcelain', '--ignored');
    assert.equal(before, '', 'the fixture starts clean');

    assert.equal(run(['scan', root, '--home', home]).code, 0);
    assert.equal(run(['explain', '.', '--root', root, '--home', home, '--json']).code, 0);
    const check = run(['check', root]);
    assert.ok([0, 1].includes(check.code), check.err);
    assert.equal(run(['sessions', root, '--home', home]).code, 0);

    assert.equal(git(root, 'status', '--porcelain', '--ignored'), '', 'no file was added, changed or ignored-created');
  });
}
