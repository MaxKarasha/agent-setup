#!/usr/bin/env node
// The InstructionsLoaded hook of `agent-setup measure`: reads the event from stdin and appends one line to
// <cwd>/.agent-setup/loads.jsonl. It runs inside a session, so it never prints, never throws and always exits 0.
// Self-contained on purpose: `measure start` copies this file into the repository, so it imports node:* only.
import { appendFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

const MAX_INPUT = 1024 * 1024;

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

/** `path` as a POSIX path relative to `cwd` when it lies inside it; anything else stays as it is. */
function rel(cwd, path) {
  if (typeof path !== 'string' || path === '') return null;
  if (!isAbsolute(path)) return path;
  const r = relative(cwd, path);
  return r === '' || r === '..' || r.startsWith(`..${sep}`) || isAbsolute(r) ? path : r.split(sep).join('/');
}

async function run() {
  const text = await readStdin();
  if (!text) return;
  const payload = JSON.parse(text);
  if (payload === null || typeof payload !== 'object' || typeof payload.file_path !== 'string' || payload.file_path === '') return;
  const cwd = resolve(typeof payload.cwd === 'string' && payload.cwd !== '' ? payload.cwd : process.cwd());
  if (!existsSync(cwd) || !statSync(cwd).isDirectory()) return;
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
  const dir = join(cwd, '.agent-setup');
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, 'loads.jsonl'), `${JSON.stringify(line)}\n`);
}

try {
  await run();
} catch {
  // a hook must never disturb the session
}
process.exitCode = 0;
