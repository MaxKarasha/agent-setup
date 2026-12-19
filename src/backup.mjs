// Backups before an apply, and revert. `backup` copies the files an apply is about to edit into
// `.agent-setup/backups/<id>/` (originals under `files/`, plus `manifest.json` with path, SHA-256 and whether the file existed),
// `recordApplied` stores the hashes after the apply, `revert` restores the originals and refuses to overwrite a file
// that was changed by hand since the apply (unless `force`). The only writes are under `<root>/.agent-setup/` and the restored files.
// Runtime imports: node:* only.
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

export const BACKUP_DIR = '.agent-setup/backups';
const ID_PATTERN = /^[0-9]{8}T[0-9]{9}Z(-[0-9]+)?$/;
// Directories no backup, apply or revert may touch: `.agent-setup` at the root, `.git` at any depth (a submodule's too).
const FORBIDDEN_TOP = '.agent-setup';
const FORBIDDEN_ANY = '.git';

/** The input cannot be used: a bad path or id, a missing backup, an apply that was not recorded. */
export class BackupError extends Error {}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const display = (s) => String(s).replace(/[\u0000-\u001f\u007f-\u009f]/g, '?');

/** Reads `file` (a symlink is followed; checkPath already kept it inside the root): the bytes, or null when it does not exist. */
function readIfExists(file, rel) {
  let st;
  try {
    st = statSync(file);
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
    throw e;
  }
  if (!st.isFile()) throw new BackupError(`${display(rel)} is not a regular file`);
  return readFileSync(file);
}

/** `rel` as a clean list of path segments, or a BackupError when it is not a relative path inside the root. */
function segmentsOf(rel) {
  if (typeof rel !== 'string' || rel === '') throw new BackupError('a file path is empty');
  const text = sep === '\\' ? rel.replaceAll('\\', '/') : rel;
  if (text.startsWith('/') || text.startsWith('\\') || /^[A-Za-z]:/.test(text) || isAbsolute(text)) {
    throw new BackupError(`${display(rel)}: the path must be relative to the root`);
  }
  const segments = text.split('/').filter((s) => s !== '' && s !== '.');
  if (segments.length === 0) throw new BackupError(`${display(rel)}: the path names no file`);
  if (segments.includes('..')) throw new BackupError(`${display(rel)}: the path leaves the root`);
  if (segments.some((s) => s.includes('\0'))) throw new BackupError(`${display(rel)}: the path is not valid`);
  return segments;
}

/** The forbidden directory among `segments`: `.agent-setup` as the first segment or `.git` as any segment; null when there is none. */
function forbiddenIn(segments) {
  if (segments[0].toLowerCase() === FORBIDDEN_TOP) return segments[0];
  return segments.find((s) => s.toLowerCase() === FORBIDDEN_ANY) ?? null;
}

/**
 * Checks `rel` and returns `{path, abs}`: `path` is the POSIX relative path, `abs` the file under the real root.
 * Rejects absolute paths, `..`, anything under `.agent-setup/` or under a `.git/` at any depth, and a path that resolves
 * through a symlink outside the root.
 */
function checkPath(rootReal, rel) {
  const segments = segmentsOf(rel);
  const named = forbiddenIn(segments);
  if (named) throw new BackupError(`${display(rel)}: ${display(named)}/ is not part of what an apply may change`);
  let real = rootReal;
  for (let i = 0; i < segments.length; i++) {
    const next = join(real, segments[i]);
    let st;
    try {
      st = lstatSync(next);
    } catch (e) {
      if (e.code === 'ENOENT') {
        real = join(real, ...segments.slice(i));
        break;
      }
      if (e.code === 'ENOTDIR') throw new BackupError(`${display(rel)}: a parent is not a directory`);
      throw e;
    }
    if (st.isSymbolicLink()) {
      try {
        real = realpathSync(next);
      } catch {
        throw new BackupError(`${display(rel)}: a symlink on the path is dangling`);
      }
    } else {
      real = next;
    }
  }
  const inside = relative(rootReal, real);
  if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw new BackupError(`${display(rel)}: the path resolves outside the root`);
  }
  const into = forbiddenIn(inside.split(sep));
  if (into) throw new BackupError(`${display(rel)}: the path resolves into ${display(into)}/`);
  return { path: segments.join('/'), abs: join(rootReal, ...segments) };
}

function realRoot(root) {
  try {
    return realpathSync(root);
  } catch {
    throw new BackupError(`root ${display(root)} does not exist`);
  }
}

/**
 * Refuses (BackupError) when `<root>/.agent-setup`, or with `backups` also `.agent-setup/backups`, exists as anything but a
 * real directory inside the root: a symlink there would send the writes of a backup, a revert or `measure` elsewhere.
 * A directory that does not exist yet is fine.
 */
export function guardWorkDir(root, { backups = false } = {}) {
  const rootReal = realRoot(root);
  for (const rel of backups ? ['.agent-setup', BACKUP_DIR] : ['.agent-setup']) {
    const abs = join(rootReal, ...rel.split('/'));
    let st;
    try {
      st = lstatSync(abs);
    } catch (e) {
      if (e.code === 'ENOENT') return;
      throw e;
    }
    if (st.isSymbolicLink()) throw new BackupError(`${rel} is a symlink; remove it or replace it with a directory, then run the command again`);
    if (!st.isDirectory()) throw new BackupError(`${rel} is not a directory`);
    const inside = relative(rootReal, realpathSync(abs));
    if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) throw new BackupError(`${rel} resolves outside the root`);
  }
}

function checkId(id) {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new BackupError(`"${display(id)}" is not a backup id (expected YYYYMMDDTHHMMSSmmmZ)`);
}

const backupDir = (rootReal, id) => join(rootReal, ...BACKUP_DIR.split('/'), id);

/** Refuses (BackupError) a backup folder or manifest that is a symlink: the manifest is rewritten in place. */
function guardBackup(rootReal, id) {
  const dir = backupDir(rootReal, id);
  for (const [path, what] of [[dir, `${BACKUP_DIR}/${id}`], [join(dir, 'manifest.json'), `${BACKUP_DIR}/${id}/manifest.json`]]) {
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw new BackupError(`${what} is a symlink; remove it, nothing was changed`);
  }
}

function readManifest(rootReal, id) {
  checkId(id);
  guardBackup(rootReal, id);
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(backupDir(rootReal, id), 'manifest.json'), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') throw new BackupError(`no backup ${id} in ${BACKUP_DIR}/`);
    throw new BackupError(`the manifest of backup ${id} is unreadable`);
  }
  const isEntry = (e) => e !== null && typeof e === 'object' && !Array.isArray(e) && typeof e.path === 'string';
  if (!manifest || manifest.id !== id || !Array.isArray(manifest.entries) || !manifest.entries.every(isEntry)) throw new BackupError(`the manifest of backup ${id} is damaged`);
  return manifest;
}

function writeManifest(rootReal, id, manifest) {
  writeFileSync(join(backupDir(rootReal, id), 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

/** Creates `<backups>/<id>` for the current UTC time; a taken id gets `-2`, `-3` … */
function createBackupDir(rootReal) {
  const parent = join(rootReal, ...BACKUP_DIR.split('/'));
  mkdirSync(parent, { recursive: true });
  const base = new Date().toISOString().replace(/[-:.]/g, '');
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    try {
      mkdirSync(join(parent, id));
      return id;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
}

/**
 * Backs up `files` (paths relative to `root`) before an apply. A file that does not exist yet is recorded `existed: false`.
 * Returns `{id, dir, entries: {path, sha256, existed}[]}`; `dir` is the backup directory relative to the root.
 */
export function backup(root, files) {
  const rootReal = realRoot(root);
  guardWorkDir(rootReal, { backups: true });
  if (!Array.isArray(files) || files.length === 0) throw new BackupError('nothing to back up: name at least one file');
  // every path is checked before anything is written
  const checked = [];
  for (const f of files) {
    const c = checkPath(rootReal, f);
    if (!checked.some((x) => x.path === c.path)) checked.push(c);
  }
  const loaded = checked.map((c) => ({ ...c, bytes: readIfExists(c.abs, c.path) }));
  const id = createBackupDir(rootReal);
  const dir = backupDir(rootReal, id);
  try {
    const entries = loaded.map(({ path, bytes }) => {
      if (bytes === null) return { path, sha256: null, existed: false };
      const copy = join(dir, 'files', ...path.split('/'));
      mkdirSync(dirname(copy), { recursive: true });
      writeFileSync(copy, bytes);
      return { path, sha256: sha256(bytes), existed: true };
    });
    writeManifest(rootReal, id, { id, createdAt: new Date().toISOString(), entries });
    return { id, dir: `${BACKUP_DIR}/${id}`, entries };
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

/** Stores the hash of every backed-up file as it is now (after the apply); null for a file that does not exist. */
export function recordApplied(root, id) {
  const rootReal = realRoot(root);
  guardWorkDir(rootReal, { backups: true });
  const manifest = readManifest(rootReal, id);
  const applied = manifest.entries.map((entry) => {
    const { path, abs } = checkPath(rootReal, entry.path);
    const bytes = readIfExists(abs, path);
    return { path, sha256: bytes === null ? null : sha256(bytes) };
  });
  manifest.applied = applied;
  delete manifest.revertedAt; // a new apply on this backup: it can be reverted again
  writeManifest(rootReal, id, manifest);
  return applied;
}

/**
 * Restores the originals of backup `id`. A file whose current hash differs from the one recorded after the apply is skipped
 * ("changed since apply") unless `force`. Without `recordApplied` it throws unless `force`.
 * Every read and check happens before the first write; a file that cannot be read or written is reported in `skipped`
 * with the reason and the others are still restored. A revert that skipped nothing marks the manifest `revertedAt`; reverting
 * the same id again then does nothing (`alreadyReverted: true`) unless `force`.
 * Returns `{restored: string[], skipped: {path, reason}[], alreadyReverted?: true}`.
 */
export function revert(root, id, { force = false } = {}) {
  const rootReal = realRoot(root);
  guardWorkDir(rootReal, { backups: true });
  const manifest = readManifest(rootReal, id);
  if (manifest.revertedAt !== undefined && !force) return { restored: [], skipped: [], alreadyReverted: true };
  if (!Array.isArray(manifest.applied) && !force) throw new BackupError('apply not recorded; use --force');
  const dir = backupDir(rootReal, id);
  // the manifest lives in the repository: its paths are checked like the user's, before any file is touched
  const plan = manifest.entries.map((entry) => ({ ...checkPath(rootReal, entry.path), existed: entry.existed === true, sha256: entry.sha256 }));

  // phase 1: reads and decisions only
  const decided = plan.map((item) => {
    const skip = (reason) => ({ item, reason });
    let current;
    try {
      current = readIfExists(item.abs, item.path);
    } catch (e) {
      return skip(e instanceof BackupError ? 'not a regular file' : `cannot be read (${e.code ?? 'error'})`);
    }
    if (!force) {
      const record = (manifest.applied ?? []).find((a) => a && a.path === item.path);
      if (!record) return skip('apply not recorded for this file');
      if ((current === null ? null : sha256(current)) !== record.sha256) return skip('changed since apply');
    }
    if (!item.existed) return { item, remove: current !== null };
    let original = null;
    try {
      const copy = join(dir, 'files', ...item.path.split('/'));
      if (lstatSync(copy).isFile()) original = readFileSync(copy); // a symlinked copy is not read
    } catch {
      // reported below
    }
    if (original === null || sha256(original) !== item.sha256) return skip('backup copy is missing or damaged');
    return { item, original };
  });

  // phase 2: writes
  const restored = [];
  const skipped = [];
  for (const d of decided) {
    if (d.reason) {
      skipped.push({ path: d.item.path, reason: d.reason });
      continue;
    }
    try {
      if (d.original) {
        mkdirSync(dirname(d.item.abs), { recursive: true });
        writeFileSync(d.item.abs, d.original);
      } else if (d.remove) {
        unlinkSync(d.item.abs);
      }
      restored.push(d.item.path);
    } catch (e) {
      skipped.push({ path: d.item.path, reason: `cannot be restored (${e.code ?? 'error'})` });
    }
  }
  if (skipped.length === 0) {
    manifest.revertedAt = new Date().toISOString();
    try {
      writeManifest(rootReal, id, manifest);
    } catch {
      // the files are restored; without the mark a repeated revert only reports them as changed since the apply
    }
  }
  return { restored, skipped };
}
