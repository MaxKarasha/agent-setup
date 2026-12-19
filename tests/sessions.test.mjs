import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { extractSessions } from '../src/sessions.mjs';
import { main } from '../bin/agent-setup.mjs';
import { ROOT, tempDir } from './helpers.mjs';

const FIXTURES = join(ROOT, 'tests', 'fixtures', 'transcripts');
const slugOf = (root) => resolve(root).replace(/[/.\s]/g, '-');
const DAY = 86400;

/** A fake home with the three fixture sessions of project `root` (`__ROOT__` replaced), mtimes one day apart: commit newest. */
function fakeHome(root, { slug = slugOf(root) } = {}) {
  const home = tempDir('agent-setup-home-');
  const dir = join(home, '.claude', 'projects', slug);
  mkdirSync(dir, { recursive: true });
  const now = Date.now() / 1000;
  const age = { 'commit-session.jsonl': 1, 'edit-session.jsonl': 2, 'clean-session.jsonl': 3 };
  for (const name of readdirSync(FIXTURES)) {
    writeFileSync(join(dir, name), readFileSync(join(FIXTURES, name), 'utf8').replaceAll('__ROOT__', root));
    utimesSync(join(dir, name), now - age[name] * DAY, now - age[name] * DAY);
  }
  return { home, dir };
}

const run = (args) => {
  const o = { out: '', err: '' };
  const code = main(args, { stdout: (s) => (o.out += s), stderr: (s) => (o.err += s) });
  return { code, ...o };
};

test('three sessions give four tool events, newest session first', () => {
  const root = tempDir('agent-setup-proj-');
  const { home } = fakeHome(root);
  const r = extractSessions(root, { home });
  assert.equal(r.sessions, 3);
  assert.equal(r.events.length, 4);
  assert.deepEqual(r.events.map((e) => e.session), ['commit-session', 'commit-session', 'edit-session', 'clean-session']);
});

test('Bash events carry the command; Edit events the path relative to the root and the new text', () => {
  const root = tempDir('agent-setup-proj-');
  const { home } = fakeHome(root);
  const { events } = extractSessions(root, { home });
  const add = events.find((e) => e.command === 'git add -A');
  const commit = events.find((e) => e.tool === 'Bash' && e.command.startsWith('git commit'));
  assert.ok(add && commit);
  assert.equal(commit.snippet, commit.command);
  assert.equal(commit.ts, '2026-03-01T10:00:10.000Z');
  const edit = events.find((e) => e.tool === 'Edit');
  assert.equal(edit.path, 'web/src/a.vue');
  assert.match(edit.snippet, /<v-btn/);
  assert.equal(edit.command, undefined);
});

test('no prose, thinking or tool result of the transcripts reaches the output; Read and Grep are skipped', () => {
  const root = tempDir('agent-setup-proj-');
  const { home } = fakeHome(root);
  const json = JSON.stringify(extractSessions(root, { home }));
  for (const marker of ['ASSISTANT-PROSE-MARKER', 'USER-PROSE-MARKER', 'THINKING-MARKER', 'RESULT-MARKER', 'README', 'TODO']) {
    assert.ok(!json.includes(marker), marker);
  }
});

test('--since filters sessions by file mtime; max keeps the newest', () => {
  const root = tempDir('agent-setup-proj-');
  const { home } = fakeHome(root);
  const cut = extractSessions(root, { home, since: new Date(Date.now() + DAY * 1000).toISOString().slice(0, 10) });
  assert.deepEqual(cut, { sessions: 0, events: [] });
  const one = extractSessions(root, { home, max: 1 });
  assert.equal(one.sessions, 1);
  assert.deepEqual(one.events.map((e) => e.session), ['commit-session', 'commit-session']);
});

test('--since is inclusive of the whole day by mtime', () => {
  const root = tempDir('agent-setup-proj-');
  const { home, dir } = fakeHome(root);
  const old = Date.UTC(2026, 0, 10, 12) / 1000;
  utimesSync(join(dir, 'clean-session.jsonl'), old, old);
  utimesSync(join(dir, 'edit-session.jsonl'), old, old);
  assert.equal(extractSessions(root, { home, since: '2026-01-10' }).sessions, 3);
  assert.equal(extractSessions(root, { home, since: '2026-01-11' }).sessions, 1);
});

test('a project without sessions, or a home without .claude, gives nothing', () => {
  const root = tempDir('agent-setup-proj-');
  assert.deepEqual(extractSessions(root, { home: tempDir('agent-setup-home-') }), { sessions: 0, events: [] });
});

test('the project folder is found by the loose slug (every non-alphanumeric becomes a dash) too', () => {
  const root = tempDir('agent-setup-proj-');
  const { home } = fakeHome(root, { slug: resolve(root).replace(/[^A-Za-z0-9]/g, '-') });
  assert.equal(extractSessions(root, { home }).sessions, 3);
});

test('paths outside the project stay absolute; MultiEdit uses the first edit; Write the content; long text is cut', () => {
  const root = tempDir('agent-setup-proj-');
  const home = tempDir('agent-setup-home-');
  const dir = join(home, '.claude', 'projects', slugOf(root));
  mkdirSync(dir, { recursive: true });
  const use = (name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });
  const lines = [
    use('Write', { file_path: '/elsewhere/x.txt', content: 'w'.repeat(500) }),
    use('MultiEdit', { file_path: join(root, 'src', 'm.js'), edits: [{ old_string: 'a', new_string: 'FIRST' }, { old_string: 'b', new_string: 'SECOND' }] }),
    use('Bash', { command: 'c'.repeat(300) }),
  ];
  writeFileSync(join(dir, 's.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n'));
  const { events } = extractSessions(root, { home });
  assert.deepEqual(events.map((e) => [e.tool, e.path]), [['Write', '/elsewhere/x.txt'], ['MultiEdit', 'src/m.js'], ['Bash', undefined]]);
  assert.equal(events[0].snippet.length, 300);
  assert.equal(events[1].snippet, 'FIRST');
  assert.equal(events[2].snippet.length, 200);
  assert.equal(events[2].command.length, 200);
  assert.equal(events[0].ts, undefined);
});

test('secrets are masked before the text is cut: no half of a token survives the cut', () => {
  const root = tempDir('agent-setup-proj-');
  const home = tempDir('agent-setup-home-');
  const dir = join(home, '.claude', 'projects', slugOf(root));
  mkdirSync(dir, { recursive: true });
  const token = `ghp_${'a1B2'.repeat(9)}`;
  const lines = [
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: `${'x'.repeat(190)} ${token}` } }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: 'k.env', content: `KEY=${token}\n${'y'.repeat(400)}` } }] } },
  ];
  writeFileSync(join(dir, 's.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n'));
  const json = JSON.stringify(extractSessions(root, { home }));
  assert.ok(!json.includes('a1B2a1B2'), 'token characters leaked');
  assert.ok(json.includes('ghp_…'));
});

test('control characters in a command do not reach the output', () => {
  const root = tempDir('agent-setup-proj-');
  const home = tempDir('agent-setup-home-');
  const dir = join(home, '.claude', 'projects', slugOf(root));
  mkdirSync(dir, { recursive: true });
  const line = { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'echo \u001b[31mred' } }] } };
  writeFileSync(join(dir, 's.jsonl'), JSON.stringify(line));
  assert.ok(!extractSessions(root, { home }).events[0].command.includes('\u001b'));
});

test('sessions: CLI prints JSON, writes --out, rejects bad --since and --max', () => {
  const root = tempDir('agent-setup-proj-');
  const { home } = fakeHome(root);
  const r = run(['sessions', root, '--home', home]);
  assert.equal(r.code, 0);
  assert.equal(JSON.parse(r.out).events.length, 4);
  const outFile = join(tempDir('agent-setup-out-'), 'ev.json');
  const w = run(['sessions', root, '--home', home, '--max', '1', '--out', outFile]);
  assert.equal(w.code, 0);
  assert.equal(JSON.parse(readFileSync(outFile, 'utf8')).sessions, 1);
  assert.ok(!w.out.includes('{'));
  for (const bad of [['--since', 'yesterday'], ['--since', '2026-13-40'], ['--max', '0'], ['--max', 'x']]) {
    const e = run(['sessions', root, '--home', home, ...bad]);
    assert.equal(e.code, 2, bad.join(' '));
  }
  assert.equal(run(['sessions', join(root, 'missing')]).code, 2);
  assert.match(run(['--help']).out, /agent-setup sessions \[root\]/);
});
