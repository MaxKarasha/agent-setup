import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { listFiles } from '../src/files.mjs';
import { locales } from '../src/locales/index.mjs';
import { extractPointers, isArchivePointer, isOverBroad, placeholders, resolvePointer, resolvePointerPath } from '../src/pointers.mjs';
import { materialize, materializeNoGit, makeRepo, ROOT, tempDir } from './helpers.mjs';

const FIXTURE = join(ROOT, 'tests', 'fixtures', 'pointers');
const raw = readFileSync(join(FIXTURE, 'CLAUDE.md'), 'utf8');
const loc = locales(['en', 'uk']);
const byTarget = (ps, target) => ps.find((p) => p.target === target);

test('fixture: CLAUDE.md is CRLF on disk and in the index, the linked files have the stated sizes', () => {
  assert.ok(raw.includes('\r\n'));
  const eol = execFileSync('git', ['ls-files', '--eol', 'tests/fixtures/pointers/CLAUDE.md'], { cwd: ROOT, encoding: 'utf8' });
  assert.match(eol, /^i\/crlf\s+w\/crlf/);
  assert.equal(readFileSync(join(FIXTURE, 'STYLE.md'), 'utf8').length, 20000);
  assert.equal(readFileSync(join(FIXTURE, 'GUIDE.md'), 'utf8').length, 12000);
});

// --- extractPointers --------------------------------------------------------

test('extractPointers: 6 pointers from the fixture, URL excluded, 1-based lines on CRLF', () => {
  const ps = extractPointers(raw);
  assert.deepEqual(
    ps.map((p) => [p.line, p.target]),
    [
      [3, 'STYLE.md'],
      [4, 'docs/style.md'],
      [5, 'docs/missing.md'],
      [6, 'private/notes.md'],
      [7, 'GUIDE.md'],
      [8, 'handoffs/2026-11-02-sprint.md'],
    ],
  );
  assert.equal(byTarget(ps, 'STYLE.md').lineText, 'Read [STYLE.md](STYLE.md) before editing any file.');
  assert.ok(!ps.some((p) => p.lineText.includes('\r')));
  assert.ok(!ps.some((p) => p.target.includes('example.com')));
  assert.ok(!ps.some((p) => p.target.includes('style>')), '`<style>` is not a pointer');
});

test('extractPointers: LF text gives the same result as CRLF', () => {
  assert.deepEqual(extractPointers(raw.replace(/\r\n/g, '\n')), extractPointers(raw));
});

test('extractPointers: fenced blocks and block HTML comments are skipped, lines stay on-disk numbers', () => {
  const text = [
    '<!--',
    'See `hidden/a.md`',
    '-->',
    '```',
    'See `fenced/b.md`',
    '```',
    '~~~md',
    '[x](fenced/c.md)',
    '~~~',
    'Read `real/d.md`.',
  ].join('\n');
  assert.deepEqual(
    extractPointers(text).map((p) => [p.line, p.target]),
    [[10, 'real/d.md']],
  );
});

const withFiles = (...paths) => ({ git: true, tracked: new Set(paths), all: new Set(paths) });

test('extractPointers: link forms and non-pointers', () => {
  const ps = extractPointers(
    [
      '[a](docs/a.md#section) and [b](<docs/my file.md>) and [c](docs/c.md "Title")', // 1
      '[top](#top) [mail](mailto:a@b.c) [site](https://x.dev/y.md) [proto](//cdn.x/y.md)', // 2
      '![img](img/logo.png) and `https://x.dev/z.md`', // 3
      'Globs `src/**/*.ts`, commands `npm run build`, tilde `~/.claude/x.md`, scoped `@scope/pkg`', // 4
      '[`docs/d.md`](docs/d.md) and `docs/d.md` again', // 5
      'Example: `[a](docs/e.md)`', // 6
      'Plain `package.json`, `src/`, `src/app.ts:42`, `docs/f.md#sec`, `word`', // 7
      '@docs/imported.md', // 8
      'Also `@docs/imported2.md` and [g](docs/g%20h.md)', // 9
    ].join('\n'),
    withFiles('src/app.ts', 'docs/a.md'),
  );
  assert.deepEqual(
    ps.map((p) => [p.line, p.target]),
    [
      [1, 'docs/a.md'],
      [1, 'docs/my file.md'],
      [1, 'docs/c.md'],
      [5, 'docs/d.md'],
      [7, 'package.json'],
      [7, 'src/'],
      [7, 'src/app.ts'],
      [7, 'docs/f.md'],
      [9, 'docs/g h.md'],
    ],
  );
});

test('extractPointers: MIME types, and/or and system paths in backticks are not pointers', () => {
  const text = 'Send `application/json` or `text/html`, `and/or` both; run `/usr/bin/env`.';
  assert.deepEqual(extractPointers(text, withFiles('src/app.ts', 'docs/a.md')), []);
  assert.deepEqual(extractPointers(text), []);
});

test('extractPointers: a token without extension is a pointer when it starts with ./, ../ or an existing top-level name', () => {
  const text = 'See `src/utils/`, `./local`, `../up/dir`, `lib/gone/` and `src`.';
  assert.deepEqual(
    extractPointers(text, withFiles('src/app.ts')).map((p) => p.target),
    ['src/utils/', './local', '../up/dir'],
    '`lib/` does not exist at the top; a bare word with no slash is not a path',
  );
  assert.deepEqual(
    extractPointers(text).map((p) => p.target),
    ['./local', '../up/dir'],
    'without a file list only explicit relative paths remain',
  );
  assert.deepEqual(
    extractPointers('Read `docs/gone.md` and `src/gone.ts`', withFiles()).map((p) => p.target),
    ['docs/gone.md', 'src/gone.ts'],
    'a known extension is enough: a missing file is a real finding',
  );
});

// --- resolvePointer ---------------------------------------------------------

test('resolvePointer: ok, missing and unshared (gitignored) in a git work tree', () => {
  const root = materialize('pointers');
  const files = listFiles(root);
  assert.ok(!files.tracked.has('private/notes.md'), 'fixture .gitignore keeps private/notes.md out of the index');
  const status = (t) => resolvePointer(root, 'CLAUDE.md', t, files);
  assert.equal(status('STYLE.md'), 'ok');
  assert.equal(status('docs/style.md'), 'ok');
  assert.equal(status('docs/missing.md'), 'missing');
  assert.equal(status('private/notes.md'), 'unshared');
  assert.equal(status('GUIDE.md'), 'ok');
  assert.equal(status('handoffs/2026-11-02-sprint.md'), 'ok');
  assert.equal(status('handoffs/'), 'ok', 'a directory with tracked files');
  assert.equal(status('private/'), 'unshared', 'a gitignored directory');
  assert.equal(status('/docs/style.md'), 'ok', 'leading slash means the root');
  assert.equal(status('../outside.md'), 'missing');
});

test('resolvePointer: untracked file is unshared, relative target resolves from the file, then from the root', () => {
  const root = makeRepo({ 'CLAUDE.md': '', 'pkg/CLAUDE.md': '', 'pkg/local.md': '', 'docs/shared.md': '' });
  writeFileSync(join(root, 'pkg', 'draft.md'), 'x'); // written after `git add -A`: untracked
  const files = listFiles(root);
  assert.equal(resolvePointer(root, 'pkg/CLAUDE.md', 'local.md', files), 'ok');
  assert.equal(resolvePointer(root, 'pkg/CLAUDE.md', '../docs/shared.md', files), 'ok');
  assert.equal(resolvePointer(root, 'pkg/CLAUDE.md', 'docs/shared.md', files), 'ok', 'root-relative fallback');
  assert.equal(resolvePointer(root, 'pkg/CLAUDE.md', 'draft.md', files), 'unshared');
  assert.equal(resolvePointer(root, 'pkg/CLAUDE.md', 'nope.md', files), 'missing');
});

test('resolvePointer: a name that differs only in letter case is missing, also on a case-insensitive disk', () => {
  const root = makeRepo({ 'CLAUDE.md': '', 'docs/Style.md': 'x' });
  const files = listFiles(root);
  assert.equal(resolvePointer(root, 'CLAUDE.md', 'docs/Style.md', files), 'ok');
  assert.equal(resolvePointer(root, 'CLAUDE.md', 'docs/style.md', files), 'missing');
  assert.equal(resolvePointer(root, 'CLAUDE.md', 'Docs/Style.md', files), 'missing');
  const plain = makeRepo({ 'CLAUDE.md': '', 'docs/Style.md': 'x' }, { git: false });
  assert.equal(resolvePointer(plain, 'CLAUDE.md', 'docs/style.md', listFiles(plain)), 'missing');
});

test('resolvePointerPath: the resolved path comes with the status', () => {
  const root = makeRepo({ 'pkg/CLAUDE.md': '', 'pkg/local.md': '', 'docs/shared.md': '' });
  const files = listFiles(root);
  assert.deepEqual(resolvePointerPath(root, 'pkg/CLAUDE.md', 'local.md', files), { status: 'ok', path: 'pkg/local.md' });
  assert.deepEqual(resolvePointerPath(root, 'pkg/CLAUDE.md', 'docs/shared.md', files), { status: 'ok', path: 'docs/shared.md' });
  assert.deepEqual(resolvePointerPath(root, 'pkg/CLAUDE.md', 'nope.md', files), { status: 'missing', path: 'pkg/nope.md' });
});

test('resolvePointer: outside git every existing file is ok', () => {
  const root = materializeNoGit('pointers');
  const files = listFiles(root);
  assert.equal(files.git, false);
  assert.equal(resolvePointer(root, 'CLAUDE.md', 'private/notes.md', files), 'ok');
  assert.equal(resolvePointer(root, 'CLAUDE.md', 'docs/missing.md', files), 'missing');
});

// --- isOverBroad ------------------------------------------------------------

test('isOverBroad: STYLE and GUIDE lines are over-broad, the SCSS line is not', () => {
  const ps = extractPointers(raw);
  assert.equal(isOverBroad(byTarget(ps, 'STYLE.md').lineText, loc), true);
  assert.equal(isOverBroad(byTarget(ps, 'GUIDE.md').lineText, loc), true);
  assert.equal(isOverBroad(byTarget(ps, 'docs/style.md').lineText, loc), false);
  assert.equal(isOverBroad(byTarget(ps, 'docs/missing.md').lineText, loc), false);
});

test('isOverBroad: uk text matches with the uk pack alone, en text does not', () => {
  const uk = locales(['uk']);
  const en = locales(['en']);
  const guide = 'Перед будь-якою правкою читай [GUIDE](GUIDE.md).';
  assert.equal(isOverBroad(guide, uk), true);
  assert.equal(isOverBroad(guide, en), false);
  assert.equal(isOverBroad('Завжди читай docs/a.md', uk), true);
  assert.equal(isOverBroad('Before editing any file read it', uk), false);
  assert.equal(isOverBroad('Перед правкою auth-модуля читай docs/auth.md', uk), false);
});

// --- isArchivePointer -------------------------------------------------------

test('isArchivePointer: handoff target is an archive pointer, live docs are not', () => {
  assert.equal(isArchivePointer('handoffs/2026-11-02-sprint.md', loc), true);
  assert.equal(isArchivePointer('docs/archive/design.md', loc), true);
  assert.equal(isArchivePointer('notes/2026-11-02-retro.md', loc), true);
  assert.equal(isArchivePointer('STYLE.md', loc), false);
  assert.equal(isArchivePointer('docs/style.md', loc), false);
  assert.equal(isArchivePointer('docs\\old\\x.md', loc), true, 'backslashes are normalised');
});

// --- placeholders -----------------------------------------------------------

test('placeholders: finds the TBD line of the fixture, 1-based on CRLF', () => {
  assert.deepEqual(placeholders(raw, loc), [{ line: 9, text: 'TBD: deployment notes' }]);
});

test('placeholders: TODO, <fill …>, skips fenced blocks, comments and inline code', () => {
  const text = [
    'TODO: write this', // 1
    'Use <fill owner> here', // 2
    'Mark unfinished work with `TODO`', // 3
    '```', // 4
    'TBD in a sample', // 5
    '```', // 6
    '<!--', // 7
    'TODO hidden', // 8
    '-->', // 9
    'Nothing to see', // 10
  ].join('\n');
  assert.deepEqual(
    placeholders(text, loc).map((p) => p.line),
    [1, 2],
  );
});

// --- pointers into paths the repository ignores in .agent-setup.json -------

test('a pointer into a path excluded by .agent-setup.json ignore is neither PB008 nor PB007', async () => {
  const { scan } = await import('../src/scan.mjs');
  const root = makeRepo({
    '.agent-setup.json': JSON.stringify({ ignore: ['tests/fixtures/', '**/*.snap.md'] }),
    'CLAUDE.md': '# Notes\n\nThe repositories under `tests/fixtures/` are broken on purpose.\nSee `tests/fixtures/gone.md`, `ui/a.snap.md` and `docs/missing.md`.\n',
    'tests/fixtures/sample/CLAUDE.md': '# Sample\n',
    'tests/unit.test.mjs': '// test\n',
    'ui/a.snap.md': 'x\n',
    'ui/index.md': '# UI\n',
  });
  const r = scan(root, { home: tempDir('agent-setup-home-') });
  const pointerIds = r.findings.filter((f) => f.id === 'PB007' || f.id === 'PB008').map((f) => `${f.id} ${f.message}`);
  assert.deepEqual(pointerIds, ['PB007 CLAUDE.md points to docs/missing.md, which does not exist in the repository.']);
});
