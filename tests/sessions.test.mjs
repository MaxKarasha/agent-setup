import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { extractSessions } from '../src/sessions.mjs';
import { memorySlugs } from '../src/settings.mjs';
import { main } from '../cli/agent-setup.mjs';
import { ROOT, tempDir } from './helpers.mjs';

const FIXTURES = join(ROOT, 'tests', 'fixtures', 'transcripts');
// the folder name Claude Code gives the project: the first (strict) candidate of the production rule, `C--Users-x` on Windows
const slugOf = (root) => memorySlugs(root)[0];
const DAY = 86400;

/** A fake home with the three fixture sessions of project `root` (`__ROOT__` replaced), mtimes one day apart: commit newest. */
function fakeHome(root, { slug = slugOf(root) } = {}) {
  const home = tempDir('agent-setup-home-');
  const dir = join(home, '.claude', 'projects', slug);
  mkdirSync(dir, { recursive: true });
  const now = Date.now() / 1000;
  const age = { 'commit-session.jsonl': 1, 'edit-session.jsonl': 2, 'clean-session.jsonl': 3 };
  for (const name of readdirSync(FIXTURES)) {
    writeFileSync(join(dir, name), readFileSync(join(FIXTURES, name), 'utf8').replaceAll('__ROOT__', JSON.stringify(root).slice(1, -1)));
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
  assert.deepEqual(cut, { sessions: 0, skipped: 0, starts: [], events: [] });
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
  assert.deepEqual(extractSessions(root, { home: tempDir('agent-setup-home-') }), { sessions: 0, skipped: 0, starts: [], events: [] });
});

test('the project folder is found by the loose slug (every non-alphanumeric becomes a dash) too', () => {
  const root = tempDir('agent-setup-proj-');
  const { home } = fakeHome(root, { slug: resolve(root).replace(/[^A-Za-z0-9]/g, '-') });
  assert.equal(extractSessions(root, { home }).sessions, 3);
});

test('paths outside the project stay absolute; MultiEdit gives one event per edit; Write the content; long text is cut', () => {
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
  assert.deepEqual(events.map((e) => [e.tool, e.path]), [['Write', '/elsewhere/x.txt'], ['MultiEdit', 'src/m.js'], ['MultiEdit', 'src/m.js'], ['Bash', undefined]]);
  assert.equal(events[0].snippet.length, 300);
  assert.deepEqual([events[1].snippet, events[2].snippet], ['FIRST', 'SECOND']);
  assert.equal(events[3].snippet.length, 200);
  assert.equal(events[3].command.length, 200);
  assert.equal(events[0].ts, undefined);
});

test('MultiEdit edits are masked and cut one by one', () => {
  const root = tempDir('agent-setup-proj-');
  const home = tempDir('agent-setup-home-');
  const dir = join(home, '.claude', 'projects', slugOf(root));
  mkdirSync(dir, { recursive: true });
  const token = `ghp_${'a1B2'.repeat(9)}`;
  const edits = [{ new_string: `${'p'.repeat(290)} ${token}` }, { new_string: 'q'.repeat(400) }, { old_string: 'no new text' }];
  writeFileSync(join(dir, 's.jsonl'), JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'MultiEdit', input: { file_path: 'a.js', edits } }] } }));
  const { events } = extractSessions(root, { home });
  assert.equal(events.length, 2);
  assert.ok(!JSON.stringify(events).includes('a1B2a1B2'));
  assert.equal(events[1].snippet.length, 300);
});

test('a symlinked root still gives relative paths; ..cache inside the root is not outside; a sibling of the root is', { skip: process.platform === 'win32' }, () => {
  const real = realpathSync(tempDir('agent-setup-proj-'));
  const link = join(tempDir('agent-setup-link-'), 'link');
  try {
    symlinkSync(real, link, 'dir');
  } catch {
    return; // cannot create a symlink here
  }
  const home = tempDir('agent-setup-home-');
  const dir = join(home, '.claude', 'projects', slugOf(link));
  mkdirSync(dir, { recursive: true });
  const w = (file_path) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path, content: 'x' } }] } });
  const lines = [w(join(real, 'src', 'a.js')), w(join(link, 'src', 'b.js')), w(join(link, '..cache', 'c.js')), w(`${real}-sibling/d.js`)];
  writeFileSync(join(dir, 's.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n'));
  const paths = extractSessions(link, { home }).events.map((e) => e.path);
  assert.deepEqual(paths.slice(0, 3), ['src/a.js', 'src/b.js', '..cache/c.js']);
  assert.equal(paths[3], `${real}-sibling/d.js`);
});

test('a folder named ..cache inside the root stays relative', () => {
  const root = tempDir('agent-setup-proj-');
  const home = tempDir('agent-setup-home-');
  const dir = join(home, '.claude', 'projects', slugOf(root));
  mkdirSync(dir, { recursive: true });
  const w = (file_path) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path, content: 'x' } }] } });
  writeFileSync(join(dir, 's.jsonl'), [w(join(root, '..cache', 'x.js')), w(join(root, '..', 'up.js'))].map((l) => JSON.stringify(l)).join('\n'));
  const paths = extractSessions(root, { home }).events.map((e) => e.path);
  assert.equal(paths[0], '..cache/x.js');
  assert.equal(paths[1], join(root, '..', 'up.js'));
});

test('transcripts over the size limit and unreadable project folders are counted or ignored', () => {
  const root = tempDir('agent-setup-proj-');
  const { home, dir } = fakeHome(root);
  writeFileSync(join(dir, 'huge.jsonl'), 'x'.repeat(50));
  const r = extractSessions(root, { home, maxBytes: 40 });
  assert.equal(r.sessions, 0);
  assert.equal(r.skipped, 4);
  const r2 = extractSessions(root, { home });
  assert.equal(r2.skipped, 0);
  assert.equal(r2.sessions, 4);
  // the slug entry is a file, not a folder: nothing to read
  const odd = tempDir('agent-setup-home-');
  mkdirSync(join(odd, '.claude', 'projects'), { recursive: true });
  writeFileSync(join(odd, '.claude', 'projects', slugOf(root)), 'not a folder');
  assert.deepEqual(extractSessions(root, { home: odd }), { sessions: 0, skipped: 0, starts: [], events: [] });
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
  assert.equal(JSON.parse(r.out).skipped, 0);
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

test('a path outside the root but under the home directory is shown as ~/…', () => {
  const root = tempDir('agent-setup-proj-');
  const home = tempDir('agent-setup-home-');
  const dir = join(home, '.claude', 'projects', slugOf(root));
  mkdirSync(dir, { recursive: true });
  const edit = (file_path) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path, content: 'x' } }] } });
  const elsewhere = join(tempDir('agent-setup-else-'), 'x.md');
  writeFileSync(join(dir, 's.jsonl'), [edit(join(home, 'notes', 'todo.md')), edit(join(root, 'a.md')), edit(elsewhere)].join('\n'));
  const paths = extractSessions(root, { home }).events.map((e) => e.path);
  assert.deepEqual(paths.sort(), ['a.md', '~/notes/todo.md', elsewhere].sort());
  assert.ok(!JSON.stringify(paths).includes(home));
});

test('sessions --out that cannot be written names the sessions command and strips control characters from the path', () => {
  const root = tempDir('agent-setup-proj-');
  const { home } = fakeHome(root);
  const base = tempDir('agent-setup-out-');
  const name = process.platform === 'win32' ? 'f' : 'f\u001b[31m'; // Windows file names cannot hold control characters
  writeFileSync(join(base, name), 'a file, not a folder');
  const r = run(['sessions', root, '--home', home, '--out', join(base, name, 'ev.json')]);
  assert.equal(r.code, 1);
  assert.match(r.err, /cannot write the --out file .*\(a parent is not a directory\)/);
  assert.ok(!r.err.includes('\u001b'), r.err);
  assert.match(r.err, /agent-setup sessions \[root\] --out <file>/);
  assert.doesNotMatch(r.err, /agent-setup scan/);
});

/** One transcript in `<home>/.claude/projects/<folder>/<name>.jsonl` whose lines say the session ran in `cwd`. */
function writeSession(home, folder, name, cwd, { ageDays = 0 } = {}) {
  const dir = join(home, '.claude', 'projects', folder);
  mkdirSync(dir, { recursive: true });
  const line = (o) => JSON.stringify({ cwd, ...o });
  const file = join(dir, `${name}.jsonl`);
  writeFileSync(file, [
    line({ type: 'user', message: { content: 'hi' } }),
    line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: `echo ${name}` } }] } }),
  ].join('\n'));
  const t = Date.now() / 1000 - ageDays * DAY;
  utimesSync(file, t, t);
}

test('sessions started in a subdirectory are read and counted by start directory', () => {
  const root = tempDir('agent-setup-proj-');
  const { home } = fakeHome(root);
  writeSession(home, `${slugOf(root)}-web`, 'web-session', join(root, 'web'));
  const r = extractSessions(root, { home });
  assert.equal(r.sessions, 4);
  assert.deepEqual(r.starts, [{ dir: '.', sessions: 3 }, { dir: 'web', sessions: 1 }]);
  assert.ok(r.events.some((e) => e.command === 'echo web-session'));
});

test('a sibling folder with a longer name is not this repository', () => {
  const root = tempDir('agent-setup-proj-');
  const { home } = fakeHome(root);
  writeSession(home, `${slugOf(root)}-old`, 'sibling', `${root}-old`);
  writeSession(home, `${slugOf(root)}-nocwd`, 'unknown', undefined);
  const r = extractSessions(root, { home });
  assert.equal(r.sessions, 3);
  assert.deepEqual(r.starts, [{ dir: '.', sessions: 3 }]);
  assert.ok(!r.events.some((e) => e.command === 'echo sibling' || e.command === 'echo unknown'));
});

test('max keeps the newest sessions across the root and its subdirectories', () => {
  const root = tempDir('agent-setup-proj-');
  const { home } = fakeHome(root); // fixture sessions are 1 to 3 days old
  writeSession(home, `${slugOf(root)}-api`, 'api-new', join(root, 'api'), { ageDays: 0 });
  const r = extractSessions(root, { home, max: 2 });
  assert.equal(r.sessions, 2);
  assert.deepEqual(r.starts, [{ dir: '.', sessions: 1 }, { dir: 'api', sessions: 1 }]);
});

test('no history: starts is empty', () => {
  const root = tempDir('agent-setup-proj-');
  const home = tempDir('agent-setup-home-');
  assert.deepEqual(extractSessions(root, { home }), { sessions: 0, skipped: 0, starts: [], events: [] });
});

test('each transcript is placed by its own cwd: a folder shared with a sibling repository is split, not taken whole', () => {
  const root = tempDir('agent-setup-proj-');
  const { home } = fakeHome(root);
  const folder = `${slugOf(root)}-old`; // <root>/old and the sibling <root>.old share one slug
  writeSession(home, folder, 'inside', join(root, 'old'), { ageDays: 1 });
  writeSession(home, folder, 'sibling', `${root}.old`, { ageDays: 0 });
  const r = extractSessions(root, { home });
  assert.deepEqual(r.starts, [{ dir: '.', sessions: 3 }, { dir: 'old', sessions: 1 }]);
  assert.ok(r.events.some((e) => e.command === 'echo inside'));
  assert.ok(!r.events.some((e) => e.command === 'echo sibling'));
});

test('sessions in a nested repository or worktree, or in a folder git ignores, are not this repository\'s', () => {
  const root = tempDir('agent-setup-proj-');
  execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'ignore' });
  writeFileSync(join(root, '.gitignore'), 'scratch/\n');
  mkdirSync(join(root, 'scratch', 'tmp'), { recursive: true });
  mkdirSync(join(root, 'tools', 'nested', '.git'), { recursive: true });
  mkdirSync(join(root, 'web'), { recursive: true });
  const { home } = fakeHome(root);
  writeSession(home, `${slugOf(root)}-scratch-tmp`, 'scratch', join(root, 'scratch', 'tmp'));
  writeSession(home, `${slugOf(root)}-tools-nested`, 'nested', join(root, 'tools', 'nested'));
  writeSession(home, `${slugOf(root)}-web`, 'web', join(root, 'web'));
  const r = extractSessions(root, { home });
  assert.deepEqual(r.starts, [{ dir: '.', sessions: 3 }, { dir: 'web', sessions: 1 }]);
});
