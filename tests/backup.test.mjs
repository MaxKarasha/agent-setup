import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { backup, BackupError, recordApplied, revert } from '../src/backup.mjs';
import { main } from '../cli/agent-setup.mjs';
import { MeasureError, startMeasure, stopMeasure } from '../src/measure.mjs';
import { ROOT, tempDir } from './helpers.mjs';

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
  const root = repo({ 'CLAUDE.md': 'inside\n', '.git/config': 'c\n' });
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
  assert.throws(() => backup(root, ['gitlink/config']), /resolves into \.git/);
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

test('revert reads everything before it writes; a file that cannot be read is skipped, the others are restored', () => {
  const root = repo({ 'a.md': 'a\n', 'b.md': 'b\n', 'c.md': 'c\n' });
  const b = backup(root, ['a.md', 'b.md', 'c.md']);
  for (const f of ['a.md', 'b.md', 'c.md']) writeFileSync(join(root, f), 'applied\n');
  recordApplied(root, b.id);
  unlinkSync(join(root, 'b.md'));
  mkdirSync(join(root, 'b.md')); // now a directory: reading it fails
  const r = revert(root, b.id, { force: true });
  assert.deepEqual(r.restored, ['a.md', 'c.md']);
  assert.deepEqual(r.skipped, [{ path: 'b.md', reason: 'not a regular file' }]);
  assert.equal(read(root, 'a.md'), 'a\n');
  assert.equal(read(root, 'c.md'), 'c\n');
});

test('a write that fails is reported in skipped, not thrown', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const root = repo({ 'ro/a.md': 'a\n', 'b.md': 'b\n' });
  const b = backup(root, ['ro/a.md', 'b.md']);
  writeFileSync(join(root, 'ro/a.md'), 'applied\n');
  writeFileSync(join(root, 'b.md'), 'applied\n');
  recordApplied(root, b.id);
  chmodSync(join(root, 'ro/a.md'), 0o444);
  try {
    const r = revert(root, b.id);
    assert.deepEqual(r.restored, ['b.md']);
    assert.equal(r.skipped.length, 1);
    assert.equal(r.skipped[0].path, 'ro/a.md');
    assert.match(r.skipped[0].reason, /cannot be restored \(EACCES\)/);
    assert.equal(b.id.length > 0 && readFileSync(join(root, b.dir, 'manifest.json'), 'utf8').includes('revertedAt'), false, 'a revert that skipped something is not marked done');
  } finally {
    chmodSync(join(root, 'ro/a.md'), 0o644);
  }
});

test('a .agent-setup or backups directory that is a symlink is refused, and nothing is written outside the root', () => {
  const outside = tempDir('agent-setup-out-');
  const root = repo();
  try {
    symlinkSync(outside, join(root, '.agent-setup'));
  } catch (e) {
    if (e.code === 'EPERM') return;
    throw e;
  }
  assert.throws(() => backup(root, ['CLAUDE.md']), /\.agent-setup is a symlink/);
  assert.throws(() => recordApplied(root, '20261219T101112345Z'), /symlink/);
  assert.throws(() => revert(root, '20261219T101112345Z'), /symlink/);
  assert.deepEqual(readdirSync(outside), []);

  const root2 = repo();
  mkdirSync(join(root2, '.agent-setup'));
  symlinkSync(outside, join(root2, '.agent-setup', 'backups'));
  assert.throws(() => backup(root2, ['CLAUDE.md']), /backups is a symlink/);
  assert.deepEqual(readdirSync(outside), []);

  const root3 = repo({ 'CLAUDE.md': 'x\n', '.agent-setup': 'a file\n' });
  assert.throws(() => backup(root3, ['CLAUDE.md']), /not a directory/);
});

test('measure start and stop refuse a .agent-setup symlink and write nothing through it', () => {
  const outside = tempDir('agent-setup-out-');
  const root = repo();
  try {
    symlinkSync(outside, join(root, '.agent-setup'));
  } catch (e) {
    if (e.code === 'EPERM') return;
    throw e;
  }
  assert.throws(() => startMeasure(root, { pluginRoot: ROOT }), (e) => e instanceof MeasureError && /symlink/.test(e.message));
  assert.throws(() => stopMeasure(root), MeasureError);
  assert.deepEqual(readdirSync(outside), []);
  assert.equal(existsSync(join(root, '.claude')), false);
  const r = run(['measure', 'start', root]);
  assert.equal(r.code, 2);
});

test('recordApplied and revert refuse a manifest with a null or malformed entry (BackupError, not TypeError)', () => {
  for (const bad of [null, 5, 'x', [], { existed: true }, { path: 7 }]) {
    const root = repo();
    const b = backup(root, ['CLAUDE.md']);
    const file = join(root, b.dir, 'manifest.json');
    const m = JSON.parse(readFileSync(file, 'utf8'));
    m.entries.push(bad);
    writeFileSync(file, JSON.stringify(m));
    assert.throws(() => recordApplied(root, b.id), BackupError, JSON.stringify(bad));
    assert.throws(() => revert(root, b.id, { force: true }), BackupError, JSON.stringify(bad));
  }
});

test('a second revert of the same id reports "already reverted" (exit 0) unless --force; a new recordApplied re-arms it', () => {
  const root = repo();
  const id = run(['backup', 'CLAUDE.md', '--root', root]).out.trim();
  writeFileSync(join(root, 'CLAUDE.md'), 'applied\n');
  run(['backup', '--applied', id, '--root', root]);
  assert.equal(run(['revert', id, '--root', root]).code, 0);
  assert.match(JSON.parse(read(root, `.agent-setup/backups/${id}/manifest.json`)).revertedAt, /^\d{4}-\d{2}-\d{2}T/);
  writeFileSync(join(root, 'CLAUDE.md'), 'edited after revert\n');
  const again = run(['revert', id, '--root', root]);
  assert.equal(again.code, 0);
  assert.match(again.out, /already reverted/);
  assert.equal(read(root, 'CLAUDE.md'), 'edited after revert\n');
  assert.equal(revert(root, id).alreadyReverted, true);
  const forced = run(['revert', id, '--root', root, '--force']);
  assert.equal(forced.code, 0);
  assert.match(forced.out, /restored CLAUDE\.md/);
  assert.equal(read(root, 'CLAUDE.md'), 'original\n');
  // a new apply on the same backup
  writeFileSync(join(root, 'CLAUDE.md'), 'applied again\n');
  recordApplied(root, id);
  assert.equal(JSON.parse(read(root, `.agent-setup/backups/${id}/manifest.json`)).revertedAt, undefined);
  assert.deepEqual(revert(root, id).restored, ['CLAUDE.md']);
});

test('CLI: the backup message counts de-duplicated files', () => {
  const root = repo();
  const r = run(['backup', 'CLAUDE.md', './CLAUDE.md', 'CLAUDE.md', '--root', root]);
  assert.match(r.err, /backed up 1 file to/);
});

test('a backup folder or manifest that is a symlink is refused, and its target is not rewritten', () => {
  const outside = tempDir('agent-setup-out-');
  const root = repo();
  const b = backup(root, ['CLAUDE.md']);
  const manifest = readFileSync(join(root, b.dir, 'manifest.json'), 'utf8');
  writeFileSync(join(outside, 'manifest.json'), manifest);
  const idDir = join(root, b.dir);
  const moved = `${idDir}-real`;
  renameSync(idDir, moved);
  try {
    symlinkSync(outside, idDir);
  } catch (e) {
    if (e.code === 'EPERM') return;
    throw e;
  }
  assert.throws(() => recordApplied(root, b.id), (e) => e instanceof BackupError && /symlink/.test(e.message));
  assert.throws(() => revert(root, b.id, { force: true }), (e) => e instanceof BackupError && /symlink/.test(e.message));
  assert.equal(readFileSync(join(outside, 'manifest.json'), 'utf8'), manifest);

  unlinkSync(idDir);
  renameSync(moved, idDir);
  unlinkSync(join(idDir, 'manifest.json'));
  symlinkSync(join(outside, 'manifest.json'), join(idDir, 'manifest.json'));
  assert.throws(() => recordApplied(root, b.id), (e) => e instanceof BackupError && /symlink/.test(e.message));
  assert.equal(readFileSync(join(outside, 'manifest.json'), 'utf8'), manifest);
});

test('a backup copy that is a symlink is not restored', () => {
  const outside = tempDir('agent-setup-out-');
  const root = repo();
  const b = backup(root, ['CLAUDE.md']);
  writeFileSync(join(root, 'CLAUDE.md'), 'applied\n');
  recordApplied(root, b.id);
  writeFileSync(join(outside, 'secret.md'), 'original\n'); // same bytes as the original: the hash alone would pass
  unlinkSync(join(root, b.dir, 'files', 'CLAUDE.md'));
  try {
    symlinkSync(join(outside, 'secret.md'), join(root, b.dir, 'files', 'CLAUDE.md'));
  } catch (e) {
    if (e.code === 'EPERM') return;
    throw e;
  }
  const r = revert(root, b.id);
  assert.deepEqual(r.skipped, [{ path: 'CLAUDE.md', reason: 'backup copy is missing or damaged' }]);
  assert.equal(read(root, 'CLAUDE.md'), 'applied\n');
});

test('.git is forbidden at any depth, also through a symlink', () => {
  const root = repo({ 'CLAUDE.md': 'x\n', 'sub/.git/config': 'c\n', 'sub/.GIT/hooks/pre-commit': 'h\n' });
  for (const bad of ['sub/.git/config', 'sub/.GIT/hooks/pre-commit', 'a/b/.git/new']) {
    assert.throws(() => backup(root, [bad]), (e) => e instanceof BackupError && /\.git/i.test(e.message), bad);
  }
  try {
    symlinkSync(join(root, 'sub', '.git'), join(root, 'gitdir'));
  } catch (e) {
    if (e.code === 'EPERM') return;
    throw e;
  }
  assert.throws(() => backup(root, ['gitdir/config']), /\.git/);
  assert.equal(existsSync(join(root, '.agent-setup')), false);
});
