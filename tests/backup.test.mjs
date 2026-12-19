import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { backup, BackupError, recordApplied, revert } from '../src/backup.mjs';
import { main } from '../bin/agent-setup.mjs';
import { tempDir } from './helpers.mjs';

const repo = (files = { 'CLAUDE.md': 'original\n', 'docs/guide.md': 'guide\n' }) => {
  const root = tempDir('agent-setup-bk-');
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  return root;
};
const read = (root, rel) => readFileSync(join(root, rel), 'utf8');

const run = (args) => {
  const o = { out: '', err: '' };
  const code = main(args, { stdout: (s) => (o.out += s), stderr: (s) => (o.err += s) });
  return { code, ...o };
};

test('backup, edit, recordApplied, revert restores the original', () => {
  const root = repo();
  const b = backup(root, ['CLAUDE.md', 'docs/guide.md']);
  assert.match(b.id, /^[0-9]{8}T[0-9]{9}Z$/);
  assert.equal(b.dir, `.agent-setup/backups/${b.id}`);
  assert.deepEqual(b.entries.map((e) => [e.path, e.existed]), [['CLAUDE.md', true], ['docs/guide.md', true]]);
  assert.match(b.entries[0].sha256, /^[0-9a-f]{64}$/);
  writeFileSync(join(root, 'CLAUDE.md'), 'edited\n');
  writeFileSync(join(root, 'docs/guide.md'), 'edited too\n');
  recordApplied(root, b.id);
  const r = revert(root, b.id);
  assert.deepEqual(r, { restored: ['CLAUDE.md', 'docs/guide.md'], skipped: [] });
  assert.equal(read(root, 'CLAUDE.md'), 'original\n');
  assert.equal(read(root, 'docs/guide.md'), 'guide\n');
});

test('the manifest holds id, createdAt, entries and the applied hashes', () => {
  const root = repo();
  const b = backup(root, ['CLAUDE.md', 'new.md']);
  writeFileSync(join(root, 'CLAUDE.md'), 'edited\n');
  writeFileSync(join(root, 'new.md'), 'made\n');
  recordApplied(root, b.id);
  const m = JSON.parse(read(root, `${b.dir}/manifest.json`));
  assert.equal(m.id, b.id);
  assert.match(m.createdAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(m.entries, b.entries);
  assert.deepEqual(m.entries[1], { path: 'new.md', sha256: null, existed: false });
  assert.equal(m.applied.length, 2);
  assert.match(m.applied[0].sha256, /^[0-9a-f]{64}$/);
  assert.equal(read(root, `${b.dir}/files/CLAUDE.md`), 'original\n');
  assert.equal(existsSync(join(root, b.dir, 'files', 'new.md')), false);
});

test('a hand edit after the apply is skipped with "changed since apply" and kept', () => {
  const root = repo();
  const b = backup(root, ['CLAUDE.md', 'docs/guide.md']);
  writeFileSync(join(root, 'CLAUDE.md'), 'applied\n');
  writeFileSync(join(root, 'docs/guide.md'), 'applied guide\n');
  recordApplied(root, b.id);
  writeFileSync(join(root, 'CLAUDE.md'), 'hand edit\n');
  const r = revert(root, b.id);
  assert.deepEqual(r.skipped, [{ path: 'CLAUDE.md', reason: 'changed since apply' }]);
  assert.deepEqual(r.restored, ['docs/guide.md']);
  assert.equal(read(root, 'CLAUDE.md'), 'hand edit\n');
  assert.equal(read(root, 'docs/guide.md'), 'guide\n');
});

test('--force restores a hand-edited file too', () => {
  const root = repo();
  const b = backup(root, ['CLAUDE.md']);
  writeFileSync(join(root, 'CLAUDE.md'), 'applied\n');
  recordApplied(root, b.id);
  writeFileSync(join(root, 'CLAUDE.md'), 'hand edit\n');
  const r = revert(root, b.id, { force: true });
  assert.deepEqual(r, { restored: ['CLAUDE.md'], skipped: [] });
  assert.equal(read(root, 'CLAUDE.md'), 'original\n');
});

test('a file created by the apply is deleted on revert; one that was never created is not an error', () => {
  const root = repo();
  const b = backup(root, ['CLAUDE.md', 'rules/new.md', 'never.md']);
  assert.equal(b.entries[1].existed, false);
  mkdirSync(join(root, 'rules'));
  writeFileSync(join(root, 'rules/new.md'), 'created by apply\n');
  recordApplied(root, b.id);
  const r = revert(root, b.id);
  assert.deepEqual(r.skipped, []);
  assert.deepEqual(r.restored, ['CLAUDE.md', 'rules/new.md', 'never.md']);
  assert.equal(existsSync(join(root, 'rules/new.md')), false);
  assert.equal(existsSync(join(root, 'never.md')), false);
});

test('a created file edited by hand after the apply is skipped; one deleted by hand after the apply too', () => {
  const root = repo();
  const b = backup(root, ['made.md', 'CLAUDE.md']);
  writeFileSync(join(root, 'made.md'), 'v1\n');
  writeFileSync(join(root, 'CLAUDE.md'), 'applied\n');
  recordApplied(root, b.id);
  writeFileSync(join(root, 'made.md'), 'v2 by hand\n');
  unlinkSync(join(root, 'CLAUDE.md'));
  const r = revert(root, b.id);
  assert.deepEqual(r.skipped.map((s) => [s.path, s.reason]), [['made.md', 'changed since apply'], ['CLAUDE.md', 'changed since apply']]);
  assert.equal(read(root, 'made.md'), 'v2 by hand\n');
});

test('revert without recordApplied throws unless --force', () => {
  const root = repo();
  const b = backup(root, ['CLAUDE.md']);
  writeFileSync(join(root, 'CLAUDE.md'), 'applied\n');
  assert.throws(() => revert(root, b.id), (e) => e instanceof BackupError && e.message === 'apply not recorded; use --force');
  assert.equal(read(root, 'CLAUDE.md'), 'applied\n');
  assert.deepEqual(revert(root, b.id, { force: true }).restored, ['CLAUDE.md']);
  assert.equal(read(root, 'CLAUDE.md'), 'original\n');
});

test('recordApplied records null for a file that does not exist after the apply', () => {
  const root = repo();
  const b = backup(root, ['CLAUDE.md']);
  unlinkSync(join(root, 'CLAUDE.md'));
  assert.deepEqual(recordApplied(root, b.id), [{ path: 'CLAUDE.md', sha256: null }]);
  assert.deepEqual(revert(root, b.id).restored, ['CLAUDE.md']);
  assert.equal(read(root, 'CLAUDE.md'), 'original\n');
});

test('ids are unique within one millisecond: a taken id gets -2, -3', () => {
  const root = repo();
  const real = Date.prototype.toISOString;
  Date.prototype.toISOString = () => '2026-12-19T10:11:12.345Z';
  try {
    const ids = [backup(root, ['CLAUDE.md']).id, backup(root, ['CLAUDE.md']).id, backup(root, ['CLAUDE.md']).id];
    assert.deepEqual(ids, ['20261219T101112345Z', '20261219T101112345Z-2', '20261219T101112345Z-3']);
  } finally {
    Date.prototype.toISOString = real;
  }
  assert.equal(readdirSync(join(root, '.agent-setup/backups')).length, 3);
});

test('revert validates the id (no path traversal)', () => {
  const root = repo();
  for (const id of ['../x', '..', '20261219T101112345Z/..', 'abc', '', '20261219T101112345Z-', '/etc']) {
    assert.throws(() => revert(root, id), BackupError, id);
    assert.throws(() => recordApplied(root, id), BackupError, id);
  }
  assert.throws(() => revert(root, '20261219T101112345Z'), /no backup/);
});

test('paths: absolute, .., .agent-setup/, .git/, empty and a directory are rejected', () => {
  const root = repo({ 'CLAUDE.md': 'x\n', '.git/config': 'c\n', 'dir/a.md': 'a\n' });
  for (const bad of ['/etc/passwd', '../outside.md', 'a/../../x', '.agent-setup/state.json', '.git/config', '.GIT/config', 'C:/x', '', '.', 'dir']) {
    assert.throws(() => backup(root, [bad]), BackupError, `"${bad}"`);
  }
  assert.throws(() => backup(root, []), BackupError);
  assert.equal(existsSync(join(root, '.agent-setup')), false, 'a rejected request leaves nothing behind');
});

test('a symlink that resolves outside the root is rejected; one that stays inside is followed', () => {
  const root = repo({ 'CLAUDE.md': 'inside\n' });
  const outside = tempDir('agent-setup-out-');
  writeFileSync(join(outside, 'secret.md'), 'secret\n');
  mkdirSync(join(outside, 'dir'));
  try {
    symlinkSync(join(outside, 'secret.md'), join(root, 'link.md'));
    symlinkSync(join(outside, 'dir'), join(root, 'linkdir'));
    symlinkSync(join(root, 'CLAUDE.md'), join(root, 'alias.md'));
    symlinkSync(join(root, '.git'), join(root, 'gitlink'));
    symlinkSync(join(root, 'missing-target'), join(root, 'dangling.md'));
  } catch (e) {
    if (e.code === 'EPERM') return; // Windows without symlink rights
    throw e;
  }
  assert.throws(() => backup(root, ['link.md']), /outside the root/);
  assert.throws(() => backup(root, ['linkdir/new.md']), /outside the root/);
  assert.throws(() => backup(root, ['gitlink/config']), BackupError);
  assert.throws(() => backup(root, ['dangling.md']), /dangling/);
  assert.equal(backup(root, ['alias.md']).entries[0].existed, true);
});

test('paths are normalised and de-duplicated; bytes are kept exactly', () => {
  const root = repo({ 'CLAUDE.md': 'x\n' });
  writeFileSync(join(root, 'bin.dat'), Buffer.from([0, 255, 13, 10, 200]));
  const b = backup(root, ['./CLAUDE.md', 'CLAUDE.md', 'bin.dat']);
  assert.deepEqual(b.entries.map((e) => e.path), ['CLAUDE.md', 'bin.dat']);
  writeFileSync(join(root, 'bin.dat'), 'changed');
  recordApplied(root, b.id);
  revert(root, b.id);
  assert.deepEqual([...readFileSync(join(root, 'bin.dat'))], [0, 255, 13, 10, 200]);
});

test('a damaged backup copy is skipped, not restored', () => {
  const root = repo();
  const b = backup(root, ['CLAUDE.md']);
  writeFileSync(join(root, 'CLAUDE.md'), 'applied\n');
  recordApplied(root, b.id);
  writeFileSync(join(root, b.dir, 'files', 'CLAUDE.md'), 'tampered\n');
  const r = revert(root, b.id);
  assert.deepEqual(r.skipped, [{ path: 'CLAUDE.md', reason: 'backup copy is missing or damaged' }]);
  assert.equal(read(root, 'CLAUDE.md'), 'applied\n');
});

test('a manifest with a path outside the root is refused before anything is written', () => {
  const root = repo();
  const b = backup(root, ['CLAUDE.md']);
  const file = join(root, b.dir, 'manifest.json');
  const m = JSON.parse(readFileSync(file, 'utf8'));
  m.entries.push({ path: '../escape.md', sha256: null, existed: false });
  writeFileSync(file, JSON.stringify(m));
  writeFileSync(join(root, 'CLAUDE.md'), 'applied\n');
  assert.throws(() => revert(root, b.id, { force: true }), BackupError);
  assert.equal(read(root, 'CLAUDE.md'), 'applied\n');
});

test('CLI: backup prints the id, backup --applied records, revert restores and exits 0', () => {
  const root = repo();
  const b = run(['backup', 'CLAUDE.md', '--root', root]);
  assert.equal(b.code, 0);
  const id = b.out.trim();
  assert.match(id, /^[0-9]{8}T[0-9]{9}Z$/);
  assert.match(b.err, /\.agent-setup\//);
  writeFileSync(join(root, 'CLAUDE.md'), 'applied\n');
  const a = run(['backup', '--applied', id, '--root', root]);
  assert.equal(a.code, 0, a.err);
  const r = run(['revert', id, '--root', root]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /restored CLAUDE\.md/);
  assert.equal(read(root, 'CLAUDE.md'), 'original\n');
});

test('CLI: revert exits 1 when a file was skipped, 2 on a bad id or an unrecorded apply, and --force restores', () => {
  const root = repo();
  const id = run(['backup', 'CLAUDE.md', '--root', root]).out.trim();
  writeFileSync(join(root, 'CLAUDE.md'), 'applied\n');
  const unrecorded = run(['revert', id, '--root', root]);
  assert.equal(unrecorded.code, 2);
  assert.match(unrecorded.err, /apply not recorded; use --force/);
  run(['backup', '--applied', id, '--root', root]);
  writeFileSync(join(root, 'CLAUDE.md'), 'hand edit\n');
  const skipped = run(['revert', id, '--root', root]);
  assert.equal(skipped.code, 1);
  assert.match(skipped.out, /skipped CLAUDE\.md: changed since apply/);
  assert.equal(run(['revert', '../x', '--root', root]).code, 2);
  const forced = run(['revert', id, '--root', root, '--force']);
  assert.equal(forced.code, 0);
  assert.equal(read(root, 'CLAUDE.md'), 'original\n');
});

test('CLI: usage errors', () => {
  const root = repo();
  assert.equal(run(['backup', '--root', root]).code, 2);
  assert.equal(run(['backup', '../x', '--root', root]).code, 2);
  assert.equal(run(['backup', '--applied', '20261219T101112345Z', 'CLAUDE.md', '--root', root]).code, 2);
  assert.equal(run(['revert', '--root', root]).code, 2);
  assert.equal(run(['backup', 'CLAUDE.md', '--root', join(root, 'nope')]).code, 2);
  assert.match(run(['help']).out, /agent-setup backup /);
  assert.match(run(['help']).out, /agent-setup revert /);
});
