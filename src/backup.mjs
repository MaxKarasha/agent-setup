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
// Directories no backup, apply or revert may touch.
const FORBIDDEN_TOP = new Set(['.agent-setup', '.git']);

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

const isForbidden = (segment) => FORBIDDEN_TOP.has(segment.toLowerCase());

/**
 * Checks `rel` and returns `{path, abs}`: `path` is the POSIX relative path, `abs` the file under the real root.
 * Rejects absolute paths, `..`, anything under `.agent-setup/` or `.git/`, and a path that resolves through a symlink outside the root.
 */
function checkPath(rootReal, rel) {
  const segments = segmentsOf(rel);
  if (isForbidden(segments[0])) throw new BackupError(`${display(rel)}: ${segments[0]}/ is not part of what an apply may change`);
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
  if (isForbidden(inside.split(sep)[0])) throw new BackupError(`${display(rel)}: the path resolves into ${inside.split(sep)[0]}/`);
  return { path: segments.join('/'), abs: join(rootReal, ...segments) };
}

function realRoot(root) {
  try {
    return realpathSync(root);
  } catch {
    throw new BackupError(`root ${display(root)} does not exist`);
  }
}

function checkId(id) {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new BackupError(`"${display(id)}" is not a backup id (expected YYYYMMDDTHHMMSSmmmZ)`);
}

const backupDir = (rootReal, id) => join(rootReal, ...BACKUP_DIR.split('/'), id);

function readManifest(rootReal, id) {
  checkId(id);
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(backupDir(rootReal, id), 'manifest.json'), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') throw new BackupError(`no backup ${id} in ${BACKUP_DIR}/`);
    throw new BackupError(`the manifest of backup ${id} is unreadable`);
  }
  if (!manifest || manifest.id !== id || !Array.isArray(manifest.entries)) throw new BackupError(`the manifest of backup ${id} is damaged`);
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
  const manifest = readManifest(rootReal, id);
  const applied = manifest.entries.map((entry) => {
    const { path, abs } = checkPath(rootReal, entry.path);
    const bytes = readIfExists(abs, path);
    return { path, sha256: bytes === null ? null : sha256(bytes) };
  });
  manifest.applied = applied;
  writeManifest(rootReal, id, manifest);
  return applied;
}

/**
 * Restores the originals of backup `id`. A file whose current hash differs from the one recorded after the apply is skipped
 * ("changed since apply") unless `force`. Without `recordApplied` it throws unless `force`.
 * Returns `{restored: string[], skipped: {path, reason}[]}`.
 */
export function revert(root, id, { force = false } = {}) {
  const rootReal = realRoot(root);
  const manifest = readManifest(rootReal, id);
  if (!Array.isArray(manifest.applied) && !force) throw new BackupError('apply not recorded; use --force');
  const dir = backupDir(rootReal, id);
  // the manifest lives in the repository: its paths are checked like the user's, all before any file is written
  const plan = manifest.entries.map((entry) => {
    if (!entry || typeof entry !== 'object') throw new BackupError(`the manifest of backup ${id} is damaged`);
    return { ...checkPath(rootReal, entry.path), existed: entry.existed === true, sha256: entry.sha256 };
  });
  const restored = [];
  const skipped = [];
  for (const item of plan) {
    const current = readIfExists(item.abs, item.path);
    const currentHash = current === null ? null : sha256(current);
    if (!force) {
      const record = (manifest.applied ?? []).find((a) => a && a.path === item.path);
      if (!record) {
        skipped.push({ path: item.path, reason: 'apply not recorded for this file' });
        continue;
      }
      if (currentHash !== record.sha256) {
        skipped.push({ path: item.path, reason: 'changed since apply' });
        continue;
      }
    }
    if (!item.existed) {
      if (current !== null) unlinkSync(item.abs);
      restored.push(item.path);
      continue;
    }
    let original;
    try {
      original = readFileSync(join(dir, 'files', ...item.path.split('/')));
    } catch {
      original = null;
    }
    if (original === null || sha256(original) !== item.sha256) {
      skipped.push({ path: item.path, reason: 'backup copy is missing or damaged' });
      continue;
    }
    mkdirSync(dirname(item.abs), { recursive: true });
    writeFileSync(item.abs, original);
    restored.push(item.path);
  }
  return { restored, skipped };
}
