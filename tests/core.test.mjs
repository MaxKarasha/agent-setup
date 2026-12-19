import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listFiles, isIgnored, readText, readTextState } from '../src/files.mjs';
import { scan } from '../src/scan.mjs';
import { main } from '../cli/agent-setup.mjs';
import { charCount, estimateTokens } from '../src/tokens.mjs';
import { parseFrontmatter } from '../src/frontmatter.mjs';
import { DEFAULTS, loadConfig } from '../src/config.mjs';
import { globToRegExp, matchesAny, isMixedConcern, ignoreMatcher } from '../src/globs.mjs';
import { makeRepo, materialize, materializeNoGit, tempDir } from './helpers.mjs';

const SKILL = '.claude/skills/demo/SKILL.md';

function tmp(prefix = 'agent-setup-core-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

// --- tokens ---------------------------------------------------------------

test('estimateTokens: latin 3.5 chars/token, cyrillic 2.5 chars/token', () => {
  assert.equal(estimateTokens('abcdefg'), 2);
  assert.equal(estimateTokens('абвгд'), 2);
  assert.equal(estimateTokens(''), 0);
});

test('estimateTokens rounds up and mixes scripts', () => {
  assert.equal(estimateTokens('a'), 1);
  assert.equal(estimateTokens('абв' + 'abcd'), 3); // 3/2.5 + 4/3.5 = 2.34 -> 3
});

test('charCount counts Unicode code points, not UTF-16 units', () => {
  assert.equal(charCount('a😀б'), 3);
  assert.equal(charCount(''), 0);
});

// --- files ----------------------------------------------------------------

test('listFiles without git walks the tree and reports git=false', () => {
  const root = materializeNoGit('crlf-bom');
  const res = listFiles(root);
  assert.equal(res.git, false);
  assert.ok(res.all.has(SKILL));
  assert.ok(res.all.has('CLAUDE.md'));
  assert.equal(res.tracked.size, 0);
});

test('listFiles without git skips .git and node_modules', () => {
  const root = tmp();
  mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true });
  writeFileSync(join(root, 'node_modules', 'pkg', 'index.js'), '');
  writeFileSync(join(root, 'a.md'), '');
  assert.deepEqual([...listFiles(root).all], ['a.md']);
});

test('listFiles with git separates tracked from untracked-not-ignored', () => {
  const root = materialize('crlf-bom');
  writeFileSync(join(root, 'untracked.md'), 'x');
  writeFileSync(join(root, '.gitignore'), 'ignored.md\n');
  writeFileSync(join(root, 'ignored.md'), 'x');
  const res = listFiles(root);
  assert.equal(res.git, true);
  assert.ok(res.tracked.has(SKILL));
  assert.ok(!res.tracked.has('untracked.md'));
  assert.ok(res.all.has('untracked.md'));
  assert.ok(!res.all.has('ignored.md'));
});

test('listFiles with git handles unusual file names', () => {
  const root = tmp();
  execFileSync('git', ['init', '-q'], { cwd: root });
  writeFileSync(join(root, 'проект docs.md'), 'x');
  const res = listFiles(root);
  assert.ok(res.all.has('проект docs.md'));
});

test('isIgnored follows .gitignore; without git nothing is ignored', () => {
  const root = materialize('crlf-bom');
  writeFileSync(join(root, '.gitignore'), 'ignored.md\n');
  assert.equal(isIgnored(root, 'ignored.md'), true);
  assert.equal(isIgnored(root, 'CLAUDE.md'), false);
  assert.equal(isIgnored(materializeNoGit('crlf-bom'), 'CLAUDE.md'), false);
});

test('readText strips BOM and converts CRLF to LF', () => {
  const root = materializeNoGit('crlf-bom');
  const text = readText(root, SKILL);
  assert.ok(text.startsWith('---\n'));
  assert.ok(!text.includes('\r'));
  assert.ok(!text.includes('\uFEFF'));
});

test('readText returns null for a missing file and for one over 4 MiB', () => {
  const root = tmp();
  assert.equal(readText(root, 'nope.md'), null);
  writeFileSync(join(root, 'big.md'), 'a'.repeat(4 * 1024 * 1024 + 1));
  assert.equal(readText(root, 'big.md'), null);
  writeFileSync(join(root, 'edge.md'), 'a'.repeat(4 * 1024 * 1024));
  assert.equal(readText(root, 'edge.md').length, 4 * 1024 * 1024);
});

test('readText returns null for a directory', () => {
  const root = tmp();
  mkdirSync(join(root, 'dir'));
  assert.equal(readText(root, 'dir'), null);
});

// --- frontmatter ----------------------------------------------------------

test('crlf-bom skill: description is one line, never ">-", flag is boolean true', () => {
  const root = materializeNoGit('crlf-bom');
  const { data, body, error } = parseFrontmatter(readText(root, SKILL));
  assert.equal(error, null);
  assert.equal(data.name, 'demo');
  assert.ok(!data.description.includes('\n'));
  assert.notEqual(data.description, '>-');
  assert.equal(
    data.description,
    'Reviews a pull request for style problems and reports them as a short checklist, one item per line.',
  );
  assert.equal(data['disable-model-invocation'], true);
  assert.ok(body.includes('# Demo'));
});

test('parseFrontmatter tolerates raw BOM and CRLF input', () => {
  const { data, error } = parseFrontmatter('\uFEFF---\r\nname: a\r\n---\r\nBody\r\n');
  assert.equal(error, null);
  assert.equal(data.name, 'a');
});

test('parseFrontmatter: no frontmatter gives data=null, no error, full body', () => {
  const r = parseFrontmatter('# Title\n\ntext\n');
  assert.deepEqual(r, { data: null, body: '# Title\n\ntext\n', error: null });
});

test('parseFrontmatter: unterminated block is an error', () => {
  const r = parseFrontmatter('---\nname: a\nBody\n');
  assert.equal(r.data, null);
  assert.match(r.error, /not closed/);
});

test('parseFrontmatter: scalars and quoted scalars', () => {
  const { data, error } = parseFrontmatter(
    [
      '---',
      'plain: hello world',
      'dq: "a \\"b\\" c # not a comment"',
      "sq: 'it''s'",
      'yes: true',
      'no: false',
      'num: 42',
      'nothing:',
      'tilde: ~',
      'trailing: value # comment',
      '# whole-line comment',
      'url: http://example.com/a#b',
      '---',
      '',
    ].join('\n'),
  );
  assert.equal(error, null);
  assert.equal(data.plain, 'hello world');
  assert.equal(data.dq, 'a "b" c # not a comment');
  assert.equal(data.sq, "it's");
  assert.equal(data.yes, true);
  assert.equal(data.no, false);
  assert.equal(data.num, 42);
  assert.equal(data.nothing, null);
  assert.equal(data.tilde, null);
  assert.equal(data.trailing, 'value');
  assert.equal(data.url, 'http://example.com/a#b');
});

test('parseFrontmatter: block scalars > >- | |-', () => {
  const { data, error } = parseFrontmatter(
    [
      '---',
      'folded: >',
      '  one',
      '  two',
      '',
      '  three',
      'foldedStrip: >-',
      '  one',
      '  two',
      'lit: |',
      '  a',
      '   b',
      '  c',
      'litStrip: |-',
      '  a',
      '  b',
      'after: x',
      '---',
      '',
    ].join('\n'),
  );
  assert.equal(error, null);
  assert.equal(data.folded, 'one two\nthree\n');
  assert.equal(data.foldedStrip, 'one two');
  assert.equal(data.lit, 'a\n b\nc\n');
  assert.equal(data.litStrip, 'a\nb');
  assert.equal(data.after, 'x');
});

test('parseFrontmatter: block list, flow list of 2, flow list keeps braces together', () => {
  const { data, error } = parseFrontmatter(
    [
      '---',
      'blockList:',
      '  - src/**/*.ts',
      '  - "docs/*.md"',
      'flat:',
      '- a',
      '- b',
      'flow: [src/**/*.ts, docs/*.md]',
      'braces: ["**/*.{ts,tsx}", other]',
      'bracesPlain: [**/*.{ts,tsx}]',
      'empty: []',
      '---',
      '',
    ].join('\n'),
  );
  assert.equal(error, null);
  assert.deepEqual(data.blockList, ['src/**/*.ts', 'docs/*.md']);
  assert.deepEqual(data.flat, ['a', 'b']);
  assert.equal(data.flow.length, 2);
  assert.deepEqual(data.flow, ['src/**/*.ts', 'docs/*.md']);
  assert.deepEqual(data.braces, ['**/*.{ts,tsx}', 'other']);
  assert.deepEqual(data.bracesPlain, ['**/*.{ts,tsx}']);
  assert.deepEqual(data.empty, []);
});

test('parseFrontmatter: malformed flow list `paths: [a` is an error', () => {
  const r = parseFrontmatter('---\npaths: [a\n---\nBody\n');
  assert.equal(r.data, null);
  assert.match(r.error, /paths/);
  assert.equal(r.body, 'Body\n');
});

test('parseFrontmatter: line without a key is an error; nested mapping is skipped', () => {
  assert.match(parseFrontmatter('---\nnot a pair\n---\n').error, /line 2/);
  const { data, error } = parseFrontmatter('---\nhooks:\n  Stop:\n    - run\nname: a\n---\n');
  assert.equal(error, null);
  assert.equal(data.name, 'a');
});

// --- config ---------------------------------------------------------------

test('loadConfig without a file returns defaults (independent copy)', () => {
  const root = tmp();
  const cfg = loadConfig(root);
  assert.deepEqual(cfg, DEFAULTS);
  cfg.budgets.S = 1;
  assert.equal(DEFAULTS.budgets.S, 2000);
});

test('DEFAULTS carry the measured values from the brief', () => {
  assert.equal(DEFAULTS.standardVersion, '0.1');
  assert.deepEqual(DEFAULTS.budgets, { S: 2000, M: 3500, L: 5000, XL: 6000 });
  assert.equal(DEFAULTS.contextWindow, 1000000);
  assert.equal(DEFAULTS.truncationLimit, 150000);
  assert.equal(DEFAULTS.truncationLimit200k, 40000);
  assert.equal(DEFAULTS.lazyCharWarn, 30000);
  assert.equal(DEFAULTS.rulesIndex, 'docs/rules/INDEX.md');
  assert.deepEqual(DEFAULTS.locales, ['en', 'uk']);
  assert.equal(DEFAULTS.cost.model, 'claude-opus-5-5');
  assert.deepEqual(DEFAULTS.facts, {
    inheritDotClaudeFromAncestors: true,
    grepTriggersPathRules: false,
    globTriggersPathRules: false,
    startupFilesTruncated: false,
    ancestorImportsLoad: false,
    sharedSettingsApplyBelowRoot: false,
    sharedDenyApplyBelowRoot: false,
  });
  assert.equal(DEFAULTS.factsMeasured, null, 'no project measurement: the defaults were measured on 2.1.353');
});

test('loadConfig merges nested objects: budgets S overridden, M kept', () => {
  const root = tmp();
  writeFileSync(join(root, '.agent-setup.json'), '{"budgets":{"S":1000}}');
  const cfg = loadConfig(root);
  assert.equal(cfg.budgets.S, 1000);
  assert.equal(cfg.budgets.M, 3500);
  assert.equal(cfg.budgets.XL, 6000);
});

test('loadConfig: arrays replace defaults, checks map is passed through', () => {
  const root = tmp();
  writeFileSync(
    join(root, '.agent-setup.json'),
    '{"locales":["de"],"checks":{"PB012":"off"},"facts":{"grepTriggersPathRules":true}}',
  );
  const cfg = loadConfig(root);
  assert.deepEqual(cfg.locales, ['de']);
  assert.deepEqual(cfg.checks, { PB012: 'off' });
  assert.equal(cfg.facts.grepTriggersPathRules, true);
  assert.equal(cfg.facts.inheritDotClaudeFromAncestors, true);
});

test('loadConfig: contextWindow <= 200000 alone lowers truncationLimit to 40000', () => {
  const root = tmp();
  writeFileSync(join(root, '.agent-setup.json'), '{"contextWindow":200000}');
  const cfg = loadConfig(root);
  assert.equal(cfg.contextWindow, 200000);
  assert.equal(cfg.truncationLimit, 40000);
});

test('loadConfig: explicit truncationLimit wins over the window rule', () => {
  const root = tmp();
  writeFileSync(join(root, '.agent-setup.json'), '{"contextWindow":200000,"truncationLimit":99000}');
  assert.equal(loadConfig(root).truncationLimit, 99000);
});

test('loadConfig: a window above 200000 keeps the 150000 default', () => {
  const root = tmp();
  writeFileSync(join(root, '.agent-setup.json'), '{"contextWindow":500000}');
  assert.equal(loadConfig(root).truncationLimit, 150000);
});

test('loadConfig: the 200k rule uses a user-set truncationLimit200k', () => {
  const root = tmp();
  writeFileSync(join(root, '.agent-setup.json'), '{"contextWindow":128000,"truncationLimit200k":30000}');
  assert.equal(loadConfig(root).truncationLimit, 30000);
});

test('loadConfig: invalid JSON throws a message naming the file', () => {
  const root = tmp();
  writeFileSync(join(root, '.agent-setup.json'), '{oops');
  assert.throws(() => loadConfig(root), /\.agent-setup\.json: invalid JSON/);
  writeFileSync(join(root, '.agent-setup.json'), '[1]');
  assert.throws(() => loadConfig(root), /must be a JSON object/);
});

// --- globs ----------------------------------------------------------------

test('isMixedConcern', () => {
  assert.equal(isMixedConcern('frontend/**/*.vue'), true);
  assert.equal(isMixedConcern('**/*.cshtml'), true);
  assert.equal(isMixedConcern('**/*.scss'), false);
  assert.equal(isMixedConcern('Migrations/**'), false);
  assert.equal(isMixedConcern('src/*.ts'), false);
});

test('matchesAny', () => {
  assert.equal(matchesAny('a/b/c.scss', ['**/*.scss']), true);
  assert.equal(matchesAny('c.scss', ['**/*.scss']), true);
  assert.equal(matchesAny('a.css', ['**/*.{scss,sass}']), false);
  assert.equal(matchesAny('a/b.sass', ['**/*.{scss,sass}']), true);
  assert.equal(matchesAny('a.css', []), false);
  assert.equal(matchesAny('a\\b\\c.scss', ['**/*.scss']), true);
});

test('globToRegExp: * stays inside a segment, ** crosses segments, ? is one char', () => {
  assert.equal(globToRegExp('src/*.ts').test('src/a.ts'), true);
  assert.equal(globToRegExp('src/*.ts').test('src/x/a.ts'), false);
  assert.equal(globToRegExp('src/**').test('src/x/y/a.ts'), true);
  assert.equal(globToRegExp('src/**').test('other/a.ts'), false);
  assert.equal(globToRegExp('a?.md').test('ab.md'), true);
  assert.equal(globToRegExp('a?.md').test('a/.md'), false);
  assert.equal(globToRegExp('src/**/a.ts').test('src/a.ts'), true);
  assert.equal(globToRegExp('*.md').test('docs/a.md'), false);
  assert.equal(globToRegExp('a.b+c').test('a.b+c'), true);
  assert.equal(globToRegExp('a.b+c').test('aXb+c'), false);
});

test('globToRegExp: nested braces and character classes', () => {
  assert.equal(globToRegExp('{a,b/{c,d}}.md').test('b/d.md'), true);
  assert.equal(globToRegExp('{a,b/{c,d}}.md').test('b/e.md'), false);
  assert.equal(globToRegExp('file[0-9].md').test('file7.md'), true);
  assert.equal(globToRegExp('file[0-9].md').test('filex.md'), false);
});

test('parseFrontmatter: quoted scalar may be followed by a comment; junk after it is an error', () => {
  assert.equal(parseFrontmatter('---\na: "x # y" # note\n---\n').data.a, 'x # y');
  assert.match(parseFrontmatter('---\na: "x" y\n---\n').error, /after closing quote/);
  assert.match(parseFrontmatter('---\na: "x\n---\n').error, /unterminated/);
});

// --- frontmatter: valid YAML that real rules and skills use ------------------

test('parseFrontmatter: multi-line flow list', () => {
  const { data, error } = parseFrontmatter(
    ['---', 'paths: [src/**/*.ts,', '  "docs/*.md",   # trailing note', '  other]', 'after: x', '---', ''].join('\n'),
  );
  assert.equal(error, null);
  assert.deepEqual(data.paths, ['src/**/*.ts', 'docs/*.md', 'other']);
  assert.equal(data.after, 'x');
});

test('parseFrontmatter: multi-line flow list with braces, a trailing comma and the bracket on its own line', () => {
  const { data, error } = parseFrontmatter(
    ['---', 'paths: [', '  "**/*.{ts,tsx}",', '  lib/**,', ']', '---', ''].join('\n'),
  );
  assert.equal(error, null);
  assert.deepEqual(data.paths, ['**/*.{ts,tsx}', 'lib/**']);
});

test('parseFrontmatter: a multi-line flow list that never closes is an error', () => {
  const r = parseFrontmatter('---\npaths: [a,\n  b\nname: x\n---\nBody\n');
  assert.equal(r.data, null);
  assert.match(r.error, /paths/);
  assert.match(r.error, /not closed/);
  assert.equal(r.body, 'Body\n');
  assert.match(parseFrontmatter('---\npaths: [a, b] junk\n---\n').error, /paths/);
});

test('parseFrontmatter: block scalar header with indentation indicator and/or trailing comment', () => {
  const { data, error } = parseFrontmatter(
    [
      '---',
      'a: >- # note',
      '  one',
      '  two',
      'b: |2',
      '    indented',
      '  flat',
      'c: >2-',
      '  x',
      '  y',
      'd: |+ # keep',
      '  kept',
      'e: |-2',
      '  z',
      'last: ok',
      '---',
      '',
    ].join('\n'),
  );
  assert.equal(error, null);
  assert.equal(data.a, 'one two');
  assert.equal(data.b, '  indented\nflat\n');
  assert.equal(data.c, 'x y');
  assert.equal(data.d, 'kept\n');
  assert.equal(data.e, 'z');
  assert.equal(data.last, 'ok');
});

test('parseFrontmatter: multi-line double-quoted and single-quoted scalars fold lines', () => {
  const { data, error } = parseFrontmatter(
    [
      '---',
      'description: "First part,',
      '  second part with \\"quotes\\"',
      '',
      '  after a blank line" # note',
      "single: 'it''s",
      "  folded'",
      'next: 1',
      '---',
      '',
    ].join('\n'),
  );
  assert.equal(error, null);
  assert.equal(data.description, 'First part, second part with "quotes"\nafter a blank line');
  assert.equal(data.single, "it's folded");
  assert.equal(data.next, 1);
});

test('parseFrontmatter: multi-line plain scalar folds indented continuation lines', () => {
  const { data, error } = parseFrontmatter(
    ['---', 'description: Use when reviewing', '  a pull request', '  for style', 'name: demo', '---', ''].join('\n'),
  );
  assert.equal(error, null);
  assert.equal(data.description, 'Use when reviewing a pull request for style');
  assert.equal(data.name, 'demo');
});

test('parseFrontmatter: still an error: indented line with no key above it, unterminated multi-line quote', () => {
  assert.match(parseFrontmatter('---\n  stray: 1\n---\n').error, /indentation/);
  assert.match(parseFrontmatter('---\na: "open\n  never closed\nb: 1\n---\n').error, /a:/);
});

// --- ignoreMatcher (.agent-setup.json ignore) -------------------------------------

test('ignoreMatcher: a pattern ending in / covers the directory and everything under it', () => {
  const ignored = ignoreMatcher(['tests/fixtures/']);
  assert.ok(ignored('tests/fixtures'));
  assert.ok(ignored('tests/fixtures/a/CLAUDE.md'));
  assert.ok(!ignored('tests/fixtures-old/a.md'));
  assert.ok(!ignored('tests/unit.test.mjs'));
});

test('ignoreMatcher: ./ prefixes and backslashes in patterns and paths are normalised', () => {
  const ignored = ignoreMatcher(['./examples/', 'docs\\generated\\', '**/*.snap.md']);
  assert.ok(ignored('examples/bloated-repo/CLAUDE.md'));
  assert.ok(ignored('./examples/report.md'));
  assert.ok(ignored('docs/generated/api.md'));
  assert.ok(ignored('docs\\generated\\api.md'));
  assert.ok(ignored('ui/a.snap.md'));
  assert.ok(!ignored('docs/guide.md'));
});

test('ignoreMatcher: a pattern without a trailing slash is a glob, not a prefix', () => {
  const ignored = ignoreMatcher(['vendor']);
  assert.ok(ignored('vendor'));
  assert.ok(!ignored('vendor/lib.md'));
  assert.ok(!ignoreMatcher([])('anything.md'));
  assert.ok(!ignoreMatcher(undefined)('anything.md'));
});

test('readText refuses a symlink that resolves outside the root and reads one that stays inside', () => {
  const root = makeRepo({ 'docs/real.md': 'inside\n' }, { git: false });
  const outside = tempDir('agent-setup-outside-');
  writeFileSync(join(outside, 'secret.md'), 'OUTSIDE-TEXT\n');
  mkdirSync(join(outside, 'dir'));
  writeFileSync(join(outside, 'dir', 'x.md'), 'OUTSIDE-DIR\n');
  try {
    symlinkSync(join(outside, 'secret.md'), join(root, 'CLAUDE.md'));
    mkdirSync(join(root, '.claude'));
    symlinkSync(join(outside, 'dir'), join(root, '.claude', 'rules'));
    symlinkSync(join(root, 'docs', 'real.md'), join(root, 'AGENTS.md'));
    symlinkSync(join(outside, 'secret.md'), join(root, 'notes.md'));
  } catch (e) {
    if (e.code === 'EPERM') return; // Windows without symlink rights
    throw e;
  }
  assert.equal(readText(root, 'CLAUDE.md'), null);
  assert.equal(readText(root, '.claude/rules/x.md'), null);
  assert.equal(readText(root, 'AGENTS.md'), 'inside\n', 'a link that stays inside is read');
  assert.deepEqual(readTextState(root, 'CLAUDE.md'), { state: 'outside' });
  assert.equal(readText(root, 'CLAUDE.md', { within: null }), 'OUTSIDE-TEXT\n', 'personal files may live anywhere');
  assert.equal(readText(root, 'notes.md'), 'OUTSIDE-TEXT\n', 'a file that is not an instruction or settings file reads as before');
  assert.equal(readText(root, 'notes.md', { within: root }), null, 'unless the caller holds it inside the root (an import)');
});

test('scan: an instruction file linked outside the repository is not read, is marked skipped and is counted', () => {
  const root = makeRepo({ 'README.md': 'x\n', 'app/CLAUDE.md': '# App\n@notes.md\n' });
  const outside = tempDir('agent-setup-outside-');
  writeFileSync(join(outside, 'CLAUDE.md'), '# Outside\nOUTSIDE-TEXT\n');
  try {
    symlinkSync(join(outside, 'CLAUDE.md'), join(root, 'CLAUDE.md'));
    symlinkSync(join(outside, 'CLAUDE.md'), join(root, 'app', 'notes.md'));
  } catch (e) {
    if (e.code === 'EPERM') return;
    throw e;
  }
  const r = scan(root, { home: tempDir('agent-setup-home-') });
  assert.ok(!JSON.stringify(r).includes('OUTSIDE-TEXT'));
  const rootStart = r.startDirs.find((d) => d.dir === '.');
  assert.deepEqual(rootStart.startup.filter((f) => f.path === 'CLAUDE.md').map((f) => [f.status, f.skipReason, f.chars]), [['skipped', 'outside-link', 0]]);
  const app = r.startDirs.find((d) => d.dir === 'app');
  assert.deepEqual(app.startup.filter((f) => f.path === 'app/notes.md').map((f) => [f.status, f.skipReason]), [['skipped', 'outside-link']]);
  assert.equal(r.profile.linksOutside, 2);
  assert.ok(!r.findings.some((f) => f.id === 'PB007'), 'a refused link is not a broken pointer');
});

test('scan: only instruction and settings files are held inside the root; a workspace package reads its linked node_modules', () => {
  const mono = makeRepo({
    'node_modules/.pnpm/react@19.0.0/node_modules/react/package.json': '{"name":"react","version":"19.0.0"}',
    'packages/web/package.json': '{"name":"web","dependencies":{"react":"^18.2.0"}}',
    'packages/web/CLAUDE.md': '# Web\n\nThis app uses React 19 with server components.\n',
  }, { git: false });
  const outside = tempDir('agent-setup-outside-');
  writeFileSync(join(outside, 'guide.md'), '# Guide\n');
  const web = join(mono, 'packages', 'web');
  try {
    mkdirSync(join(web, 'node_modules'));
    symlinkSync(join(mono, 'node_modules', '.pnpm', 'react@19.0.0', 'node_modules', 'react'), join(web, 'node_modules', 'react'));
    symlinkSync(join(outside, 'guide.md'), join(web, 'guide.md'));
  } catch (e) {
    if (e.code === 'EPERM') return;
    throw e;
  }
  const r = scan(web, { home: tempDir('agent-setup-home-') });
  assert.deepEqual(r.findings.filter((f) => f.id === 'PB014'), [], 'React 19 is installed: no stale claim');
  assert.equal(r.profile.linksOutside, 0, 'a linked dependency or document is not an instruction file');
});

test('explain shows why a file was skipped', () => {
  const root = makeRepo({ 'README.md': 'x\n' }, { git: false });
  const outside = tempDir('agent-setup-outside-');
  writeFileSync(join(outside, 'CLAUDE.md'), '# Outside\n');
  try {
    symlinkSync(join(outside, 'CLAUDE.md'), join(root, 'CLAUDE.md'));
  } catch (e) {
    if (e.code === 'EPERM') return;
    throw e;
  }
  let out = '';
  assert.equal(main(['explain', '.', '--root', root, '--home', tempDir('agent-setup-home-')], { stdout: (s) => (out += s), stderr: () => {} }), 0);
  assert.match(out, /\[skipped: outside-link\]/);
});
