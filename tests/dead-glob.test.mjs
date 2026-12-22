// PB031 dead-glob: a scope that matches no file, in a path rule's `paths` or in the scope column of the decision index
// or the rule registry. Every repository here is synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { scan } from '../src/scan.mjs';
import { check, modeOf } from '../src/check.mjs';
import { makeRepo, tempDir } from './helpers.mjs';

const execGit = (cwd, args) => execFileSync('git', args, { cwd, stdio: 'ignore' });
const HOME = tempDir('agent-setup-home-');
const dead = (files, opts) => scan(makeRepo(files, opts), { home: HOME }).findings.filter((f) => f.id === 'PB031');
const rule = (...globs) => `---\npaths:\n${globs.map((g) => `  - '${g}'`).join('\n')}\n---\n# API\n\nReturn problem+json.\n`;
const base = { 'CLAUDE.md': '# X\n', 'server/a.js': 'export const a = 1;\n' };
const RULE = '.claude/rules/api.md';
const INDEX = 'docs/decisions/README.md';
const adr = (rows, head = '| ID | Decision | Status | Applies to |\n|---|---|---|---|') => ({
  ...base,
  'docs/decisions/0007-money.md': '# ADR-0007 Money\n\nStatus: accepted\n\n## Alternatives\n\nFloats.\n',
  [INDEX]: `# Decisions\n\n${head}\n${rows}\n`,
});

test('PB031: a path rule none of whose globs match a file is medium: it never loads', () => {
  const [f, ...rest] = dead({ ...base, [RULE]: rule('api/**') });
  assert.equal(rest.length, 0);
  assert.deepEqual([f.file, f.line, f.severity], [RULE, 2, 'medium']);
  assert.match(f.message, /`api\/\*\*`/);
  assert.match(f.message, /never loads/);
});

test('PB031: one dead glob next to a live one is low and names only the dead one', () => {
  const [f, ...rest] = dead({ ...base, [RULE]: rule('server/**', 'api/**') });
  assert.equal(rest.length, 0);
  assert.equal(f.severity, 'low');
  assert.match(f.message, /`api\/\*\*`/);
  assert.doesNotMatch(f.message, /`server\/\*\*`/);
});

test('PB031: patterns Claude Code matches are alive (any depth without a slash, a leading slash, braces, a folder)', () => {
  for (const g of ['*.js', '/server/*.js', '**/*.{ts,js}', 'server/', 'server', './server/**', 'server/[a-c].js']) {
    assert.deepEqual(dead({ ...base, [RULE]: rule(g) }), [], g);
  }
  assert.equal(dead({ ...base, [RULE]: rule('/*.js') }).length, 1, 'a leading slash anchors to the base folder');
});

test('PB031: globs are relative to the folder that holds .claude/', () => {
  const area = { ...base, 'web/CLAUDE.md': '# Web\n', 'web/src/a.js': '1\n' };
  assert.deepEqual(dead({ ...area, 'web/.claude/rules/x.md': rule('src/**') }), []);
  assert.equal(dead({ ...area, 'web/.claude/rules/x.md': rule('web/src/**') }).length, 1);
});

test('PB031: files git ignores, negated and escaped patterns are not judged', () => {
  assert.deepEqual(dead({ ...base, '.gitignore': 'gen/\n*.log\n', [RULE]: rule('gen/**/*.ts', '*.log') }), []);
  assert.deepEqual(dead({ ...base, [RULE]: rule('server/**', '!api/**') }), []);
  assert.deepEqual(dead({ ...base, [RULE]: rule('photos \\[2024/**') }), []);
});

test('PB031: works without git', () => {
  assert.equal(dead({ ...base, [RULE]: rule('api/**') }, { git: false }).length, 1);
  assert.deepEqual(dead({ ...base, [RULE]: rule('server/**') }, { git: false }), []);
});

test('PB031: a decision whose "Applies to" globs match nothing, at the row', () => {
  const [f, ...rest] = dead(adr('| ADR-0007 | Money | accepted | `api/**` |'));
  assert.equal(rest.length, 0);
  assert.deepEqual([f.file, f.line, f.severity], [INDEX, 5, 'medium']);
  assert.match(f.message, /ADR-0007/);
  assert.deepEqual(dead(adr('| ADR-0007 | Money | accepted | `server/**` |')), []);
});

test('PB031: the index id column may be called ADR, and the glob may be bare text', () => {
  const head = '| ADR | Decision | Applies to |\n|---|---|---|';
  assert.equal(dead(adr('| [ADR-0007](0007-money.md) | Money | api/**, server/** |', head))[0].severity, 'low');
});

test('PB031: a decision no longer in force is not checked', () => {
  const files = adr('| ADR-0007 | Money | superseded by 0008 | `api/**` |');
  files['docs/decisions/0007-money.md'] = files['docs/decisions/0007-money.md'].replace('accepted', 'superseded by 0008');
  files['docs/decisions/0008-cents.md'] = '# ADR-0008 Cents\n\nStatus: accepted\n\n## Alternatives\n\nFloats.\n';
  files[INDEX] += '| ADR-0008 | Cents | accepted | `server/**` |\n';
  assert.deepEqual(dead(files), []);
});

test('PB031: topics, prose, packages and URLs in a scope cell are not globs', () => {
  assert.deepEqual(dead(adr('| ADR-0007 | Money | accepted | everything, topic `money`, `@acme/ui`, input/output, https://x.dev/a/*, `/v1/users` |')), []);
});

test('PB031: the rule registry scope column is checked too', () => {
  const [f, ...rest] = dead({ ...base, 'docs/rules/INDEX.md': '# Rules\n\n| ID | Rule | Scope | Enforced by |\n|---|---|---|---|\n| R-1 | Cents | `api/**`, topic `money` | review |\n| R-2 | Logs | `server/**` | review |\n' });
  assert.equal(rest.length, 0);
  assert.deepEqual([f.file, f.line], ['docs/rules/INDEX.md', 5]);
});

test('PB031: a glob into a submodule is not dead', () => {
  const root = makeRepo({ ...base, [RULE]: rule('lib/dep/src/**', 'lib/*/src/**', '**/*.ts') });
  const sub = makeRepo({ 'src/a.js': '1\n' });
  execGit(sub, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x']);
  execGit(root, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'lib/dep']);
  assert.deepEqual(scan(root, { home: HOME }).findings.filter((f) => f.id === 'PB031'), []);
});

test('PB031: folders in the `ignore` configuration still hold files', () => {
  assert.deepEqual(dead({ ...base, '.agent-setup.json': '{"ignore":["fix/"]}', 'fix/a.js': '1\n', [RULE]: rule('fix/**') }), []);
});

test('PB031: a scope cell may list globs with commas only, bare or in one pair of backticks', () => {
  for (const cell of ['server/**,docs/**', '`server/**,docs/**`', '`server/*.{js,ts},docs/**`', '`./`']) {
    assert.deepEqual(dead(adr(`| ADR-0007 | Money | accepted | ${cell} |`)), [], cell);
  }
  assert.equal(dead(adr('| ADR-0007 | Money | accepted | api/**,server/** |')).length, 1);
});

test('PB031: bold text and dotted code names are not globs', () => {
  assert.deepEqual(dead(adr('| ADR-0007 | Money | accepted | **Node.js**, **API/UI**, and/or? |')), []);
  assert.deepEqual(dead(adr('| ADR-0007 | Money | accepted | `System.Text.Json.*`, `process.env.*` |')), []);
});

test('PB031: an exclusion does not keep a rule alive', () => {
  const [f, ...rest] = dead({ ...base, [RULE]: rule('api/**', '!api/gen/**') });
  assert.equal(rest.length, 0);
  assert.equal(f.severity, 'medium');
  assert.match(f.message, /never loads/);
});

test('PB031: one finding per glob, so fixing one keeps the fingerprint of the other', () => {
  const both = dead({ ...base, [RULE]: rule('api/**', 'old/**') });
  assert.equal(both.length, 2);
  const [left] = dead({ ...base, [RULE]: rule('server/**', 'old/**') });
  assert.ok(both.some((f) => f.fingerprint === left.fingerprint));
});

test('PB031: ignored output is recognised by a bare folder name and by any brace alternative', () => {
  assert.deepEqual(dead({ ...base, '.gitignore': 'dist/\n', [RULE]: rule('dist') }), []);
  assert.deepEqual(dead({ ...base, '.gitignore': 'dist/\n', [RULE]: rule('{lib,dist}/**') }), []);
});

test('PB031: a status written only in the index counts', () => {
  const files = adr('| ADR-0007 | Money | superseded by 0008 | `api/**` |');
  files['docs/decisions/0007-money.md'] = '# ADR-0007 Money\n\n## Alternatives\n\nFloats.\n';
  assert.deepEqual(dead(files), []);
});

test('PB031: the decision index is checked next to a rule registry that cites the decision', () => {
  const found = dead({ ...adr('| ADR-0007 | Money | accepted | `api/**` |'), 'docs/rules/INDEX.md': '| ID | Rule | Scope | Source |\n|---|---|---|---|\n| R-1 | Cents | `server/**` | ADR-0007 |\n' });
  assert.deepEqual(found.map((f) => f.file), [INDEX]);
});

test('PB031: check warns by default and fails when enforced', () => {
  assert.equal(modeOf({}, 'PB031'), 'warn');
  const files = { ...base, [RULE]: rule('api/**') };
  const warn = check(makeRepo(files), { home: HOME });
  assert.equal(warn.exitCode, 0);
  assert.ok(warn.warnings.some((f) => f.id === 'PB031'));
  assert.equal(check(makeRepo({ ...files, '.agent-setup.json': '{"checks":{"PB031":"enforce"}}' }), { home: HOME }).exitCode, 1);
});
