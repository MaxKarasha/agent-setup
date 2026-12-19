#!/usr/bin/env node
// The InstructionsLoaded hook of `agent-setup measure`: reads the event from stdin and appends one line to the
// `loads.jsonl` next to this file. `measure start` copies this file to `<root>/.agent-setup/measure-log.mjs`, so the log
// is `<root>/.agent-setup/loads.jsonl` and paths are relative to `<root>`, also for a session started in a subdirectory.
// Run from anywhere but a `.agent-setup` folder it writes nothing. It runs inside a session, so it never prints, never
// throws and always exits 0. Self-contained on purpose (it is copied into the repository): it imports node:* only.
import { appendFileSync, lstatSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_INPUT = 1024 * 1024;
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE);

async function readStdin() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > MAX_INPUT) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const inside = (r) => !(r === '' || r === '..' || r.startsWith(`..${sep}`) || isAbsolute(r));

/** `abs` with symlinks resolved (this file's own path is the real one: macOS /var is /private/var), through its nearest existing ancestor. */
function real(abs) {
  const rest = [];
  for (let dir = abs; ; dir = dirname(dir)) {
    try {
      return join(realpathSync(dir), ...rest);
    } catch {
      if (dirname(dir) === dir) return abs;
      rest.unshift(basename(dir));
    }
  }
}

/** `path` (a relative one is taken from `cwd`) as a POSIX path relative to the root when it lies inside it; anything else stays as it is. */
function rel(cwd, path) {
  if (typeof path !== 'string' || path === '') return null;
  const abs = isAbsolute(path) ? path : resolve(cwd, path);
  let r = relative(ROOT, abs);
  if (!inside(r)) r = relative(ROOT, real(abs));
  return inside(r) ? r.split(sep).join('/') : path;
}

/** True when `file` may be appended to: it does not exist yet or is a regular file, never a symlink. */
function writable(file) {
  try {
    return lstatSync(file).isFile();
  } catch (e) {
    return e.code === 'ENOENT';
  }
}

async function run() {
  if (basename(HERE) !== '.agent-setup') return;
  const text = await readStdin();
  if (!text) return;
  const payload = JSON.parse(text);
  if (payload === null || typeof payload !== 'object' || typeof payload.file_path !== 'string' || payload.file_path === '') return;
  const cwd = resolve(typeof payload.cwd === 'string' && payload.cwd !== '' ? payload.cwd : process.cwd());
  if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) return;
  const str = (v) => (typeof v === 'string' ? v : null);
  const line = {
    ts: new Date().toISOString(),
    session_id: str(payload.session_id),
    file_path: rel(cwd, payload.file_path),
    load_reason: str(payload.load_reason),
    memory_type: str(payload.memory_type),
    trigger_file_path: rel(cwd, payload.trigger_file_path),
    parent_file_path: rel(cwd, payload.parent_file_path),
    globs: Array.isArray(payload.globs) ? payload.globs.filter((g) => typeof g === 'string') : null,
  };
  const file = join(HERE, 'loads.jsonl');
  if (writable(file)) appendFileSync(file, `${JSON.stringify(line)}\n`);
}

try {
  await run();
} catch {
  // a hook must never disturb the session
}
process.exitCode = 0;
