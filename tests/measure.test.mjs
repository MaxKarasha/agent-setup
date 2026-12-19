import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { measureStatus, MeasureError, startMeasure, stopMeasure, summarize } from '../src/measure.mjs';
import { main } from '../bin/agent-setup.mjs';
import { ROOT, tempDir } from './helpers.mjs';

const LOGGER = join(ROOT, 'bin', 'measure-log.mjs');
const settingsOf = (dir) => JSON.parse(readFileSync(join(dir, '.claude', 'settings.local.json'), 'utf8'));
const hookCount = (s) => (s.hooks?.InstructionsLoaded ?? []).length;

/** A repo whose `.claude/settings.local.json` holds `settings`. */
function repoWith(settings) {
  const dir = tempDir('agent-setup-measure-');
  mkdirSync(join(dir, '.claude'));
  if (settings !== undefined) writeFileSync(join(dir, '.claude', 'settings.local.json'), `${JSON.stringify(settings, null, 2)}\n`);
  return dir;
}

/** Runs the logger like Claude Code does: payload on stdin. */
function log(payload, cwd) {
  return spawnSync(process.execPath, [LOGGER], { input: typeof payload === 'string' ? payload : JSON.stringify(payload), cwd, encoding: 'utf8' });
}

test('start keeps existing keys and adds one InstructionsLoaded entry', () => {
  const dir = repoWith({ permissions: { allow: ['Bash(ls)'] } });
  const r = startMeasure(dir, { pluginRoot: ROOT });
  const s = settingsOf(dir);
  assert.deepEqual(s.permissions, { allow: ['Bash(ls)'] });
  assert.equal(hookCount(s), 1);
  assert.deepEqual(s.hooks.InstructionsLoaded[0], { hooks: [{ type: 'command', command: `node "${LOGGER}"` }] });
  assert.equal(r.command, s.hooks.InstructionsLoaded[0].hooks[0].command);
  assert.equal(r.settingsPath, join(dir, '.claude', 'settings.local.json'));
  assert.ok(existsSync(join(dir, '.agent-setup', 'measure.json')));
  assert.ok(readFileSync(r.settingsPath, 'utf8').endsWith('}\n'));
});

test('start twice still leaves one entry', () => {
  const dir = repoWith({ permissions: {} });
  startMeasure(dir, { pluginRoot: ROOT });
  startMeasure(dir, { pluginRoot: ROOT });
  assert.equal(hookCount(settingsOf(dir)), 1);
  stopMeasure(dir);
  assert.deepEqual(settingsOf(dir), { permissions: {} });
});

test('start in a repo without settings creates the file, stop removes what start created', () => {
  const dir = tempDir('agent-setup-measure-');
  startMeasure(dir, { pluginRoot: ROOT });
  assert.equal(hookCount(settingsOf(dir)), 1);
  stopMeasure(dir);
  assert.equal(existsSync(join(dir, '.claude', 'settings.local.json')), false);
  assert.equal(existsSync(join(dir, '.agent-setup', 'measure.json')), false);
});

test('stop removes exactly the recorded entry and leaves other hooks', () => {
  const other = { hooks: [{ type: 'command', command: 'echo mine' }] };
  const dir = repoWith({ permissions: { allow: ['Read'] }, hooks: { InstructionsLoaded: [other], SessionStart: [other] } });
  startMeasure(dir, { pluginRoot: ROOT });
  assert.equal(hookCount(settingsOf(dir)), 2);
  stopMeasure(dir);
  assert.deepEqual(settingsOf(dir), { permissions: { allow: ['Read'] }, hooks: { InstructionsLoaded: [other], SessionStart: [other] } });
});

test('a settings file that is not JSON is an error and stays untouched', () => {
  const dir = repoWith();
  const file = join(dir, '.claude', 'settings.local.json');
  writeFileSync(file, '{ "permissions": ');
  assert.throws(() => startMeasure(dir, { pluginRoot: ROOT }), MeasureError);
  assert.equal(readFileSync(file, 'utf8'), '{ "permissions": ');
  assert.equal(existsSync(join(dir, '.agent-setup', 'measure.json')), false);
});

test('logger: two payloads give two lines, paths are relative to cwd, nothing on stdout', () => {
  const dir = tempDir('agent-setup-measure-');
  const a = log({ session_id: 's1', cwd: dir, file_path: join(dir, 'CLAUDE.md'), load_reason: 'session_start', memory_type: 'Project' }, dir);
  const b = log({ session_id: 's1', cwd: dir, file_path: join(dir, '.claude', 'rules', 'a.md'), load_reason: 'path_glob_match', memory_type: 'Project', globs: ['**/*.ts'], trigger_file_path: join(dir, 'src', 'x.ts') }, dir);
  for (const r of [a, b]) {
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
  }
  const lines = readFileSync(join(dir, '.agent-setup', 'loads.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].file_path, 'CLAUDE.md');
  assert.equal(lines[0].session_id, 's1');
  assert.equal(lines[0].trigger_file_path, null);
  assert.equal(lines[1].file_path, '.claude/rules/a.md');
  assert.equal(lines[1].trigger_file_path, 'src/x.ts');
  assert.deepEqual(lines[1].globs, ['**/*.ts']);
  assert.match(lines[1].ts, /^\d{4}-\d\d-\d\dT/);
});

test('logger: junk input, a payload without file_path and a missing cwd all exit 0 and write nothing', () => {
  const dir = tempDir('agent-setup-measure-');
  for (const input of ['', 'not json', '[]', '{"cwd":"' + dir.replace(/\\/g, '\\\\') + '"}', '{"file_path":42}']) {
    const r = log(input, dir);
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
  }
  assert.equal(existsSync(join(dir, '.agent-setup', 'loads.jsonl')), false);
  const gone = log({ cwd: join(dir, 'no', 'such'), file_path: 'x.md' }, dir);
  assert.equal(gone.status, 0);
  assert.equal(existsSync(join(dir, 'no')), false);
});

test('summarize: sessions, loads sorted by count × tokens, byReason', () => {
  const dir = tempDir('agent-setup-measure-');
  writeFileSync(join(dir, 'big.md'), 'x'.repeat(350));
  writeFileSync(join(dir, 'small.md'), 'y'.repeat(35));
  const row = (session_id, file_path, load_reason) => JSON.stringify({ ts: 't', session_id, file_path, load_reason });
  const lines = [
    row('a', 'small.md', 'session_start'),
    row('b', 'small.md', 'session_start'),
    row('b', 'small.md', 'session_start'),
    row('a', 'big.md', 'path_glob_match'),
    'garbage',
    '',
    row('a', 'gone.md', 'include'),
  ];
  const s = summarize(lines, dir);
  assert.equal(s.sessions, 2);
  assert.deepEqual(s.loads.map((l) => [l.path, l.reason, l.count, l.chars, l.tokens]), [
    ['big.md', 'path_glob_match', 1, 350, 100],
    ['small.md', 'session_start', 3, 35, 10],
    ['gone.md', 'include', 1, 0, 0],
  ]);
  assert.deepEqual(s.byReason, {
    path_glob_match: { loads: 1, tokens: 100 },
    session_start: { loads: 3, tokens: 30 },
    include: { loads: 1, tokens: 0 },
  });
});

test('stop summarizes the log: sessions === 1', () => {
  const dir = repoWith({ permissions: { allow: ['Read'] } });
  writeFileSync(join(dir, 'CLAUDE.md'), '# hi\n');
  startMeasure(dir, { pluginRoot: ROOT });
  assert.deepEqual(measureStatus(dir), { on: true, lines: 0 });
  log({ session_id: 's1', cwd: dir, file_path: join(dir, 'CLAUDE.md'), load_reason: 'session_start' }, dir);
  log({ session_id: 's1', cwd: dir, file_path: join(dir, 'CLAUDE.md'), load_reason: 'session_start' }, dir);
  assert.deepEqual(measureStatus(dir), { on: true, lines: 2 });
  const summary = stopMeasure(dir);
  assert.equal(summary.sessions, 1);
  assert.equal(summary.loads[0].count, 2);
  assert.deepEqual(settingsOf(dir), { permissions: { allow: ['Read'] } });
  assert.deepEqual(measureStatus(dir), { on: false, lines: 2 });
});

test('CLI: measure start, status, stop; a bad subcommand is a usage error', () => {
  const dir = tempDir('agent-setup-measure-');
  const run = (args) => {
    const o = [];
    const e = [];
    const code = main(args, { stdout: (s) => o.push(s), stderr: (s) => e.push(s) });
    return { code, out: o.join(''), err: e.join('') };
  };
  const start = run(['measure', 'start', dir]);
  assert.equal(start.code, 0);
  assert.match(start.out, /\.agent-setup\//);
  assert.match(start.out, /\.gitignore/);
  assert.match(run(['measure', 'status', dir]).out, /measuring: on, 0 loads logged/);
  const stop = run(['measure', 'stop', dir]);
  assert.equal(stop.code, 0);
  assert.match(stop.out, /sessions: 0/);
  assert.equal(run(['measure', 'status', dir]).out.includes('measuring: off'), true);
  assert.equal(run(['measure', 'bogus', dir]).code, 2);
  const bad = repoWith();
  writeFileSync(join(bad, '.claude', 'settings.local.json'), '{');
  const r = run(['measure', 'start', bad]);
  assert.equal(r.code, 2);
  assert.match(r.err, /not valid JSON/);
});
