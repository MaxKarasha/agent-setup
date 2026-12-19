import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listFiles, readText } from '../src/files.mjs';
import { loadConfig } from '../src/config.mjs';
import { locales } from '../src/locales/index.mjs';
import { detectAdrs } from '../src/adr.mjs';
import { parseRulesIndex, validateRegistry } from '../src/registry.mjs';
import { makeRepo, materialize, materializeNoGit } from './helpers.mjs';

const loc = locales(['en', 'uk']);

function detect(root) {
  const config = loadConfig(root);
  const files = listFiles(root);
  return { config, files, adr: detectAdrs(root, files, config, loc) };
}

function registryIssues(root) {
  const { config, files, adr } = detect(root);
  const { rows } = parseRulesIndex(readText(root, config.rulesIndex));
  return validateRegistry(rows, { root, files, adr });
}

// --- detectAdrs -------------------------------------------------------------

test('standard layout: 3 records, statuses, rejected alternatives, decisions view', () => {
  const { adr } = detect(materialize('adr-standard'));
  assert.deepEqual(adr.locations, ['docs/adr']);
  assert.deepEqual(
    adr.records.map((r) => [r.id, r.status, r.path, r.line, r.hasRejectedAlternatives]),
    [
      ['ADR-0001', 'accepted', 'docs/adr/0001-use-postgres.md', 1, true],
      ['ADR-0002', 'superseded by 0003', 'docs/adr/0002-hand-written-sql.md', 1, false],
      ['ADR-0003', 'accepted', 'docs/adr/0003-query-builder.md', 1, true],
    ],
  );
  assert.equal(adr.records[0].title, 'Use PostgreSQL for storage');
  assert.deepEqual(adr.embedded, []);
  assert.equal(adr.decisionsView, 'docs/rules/INDEX.md');
});

test('embedded: 12 records inside a playbook, mixed English and Ukrainian statuses, no decisions view', () => {
  const { adr } = detect(materialize('adr-embedded'));
  assert.deepEqual(adr.locations, []);
  assert.equal(adr.embedded.length, 1);
  assert.equal(adr.embedded[0].path, 'PLAYBOOK.md');
  assert.equal(adr.embedded[0].count, 12);
  assert.ok(adr.embedded[0].chars > 500);
  assert.ok(adr.statusVocab.length >= 2, adr.statusVocab.join(','));
  assert.deepEqual([...adr.statusVocab].sort(), ['Accepted', 'прийнято']);
  assert.ok(adr.records.every((r) => r.status === 'accepted'));
  assert.equal(adr.records.length, 12);
  assert.equal(adr.records[6].id, 'ADR-0007');
  assert.equal(adr.records[0].title, 'Trunk-based development');
  assert.equal(adr.decisionsView, null);
});

test('non-standard layout: doc/adr with adr-tools status section and a README index', () => {
  const { adr } = detect(materialize('adr-nonstandard'));
  assert.deepEqual(adr.locations, ['doc/adr']);
  assert.equal(adr.records.length, 1);
  assert.equal(adr.records[0].id, 'ADR-0001');
  assert.equal(adr.records[0].status, 'accepted');
  assert.equal(adr.records[0].title, 'Record architecture decisions');
  assert.equal(adr.decisionsView, 'doc/adr/README.md');
});

test('works without git: untracked files are scanned the same way', () => {
  const { adr } = detect(materializeNoGit('adr-standard'));
  assert.equal(adr.records.length, 3);
});

test('no ADRs anywhere: empty result, nothing invented', () => {
  const { adr } = detect(makeRepo({ 'README.md': '# Hello\n' }));
  assert.deepEqual(adr, { locations: [], records: [], embedded: [], statusVocab: [], decisionsView: null });
});

test('a document with fewer than 3 ADR headings is not embedded', () => {
  const { adr } = detect(makeRepo({ 'NOTES.md': '### ADR-001 One\n\n### ADR-002 Two\n' }));
  assert.deepEqual(adr.embedded, []);
  assert.deepEqual(adr.records, []);
});

test('.adr-dir target, config.adrDirs and docs/decisions are all found; Ukrainian statuses are normalised', () => {
  const root = makeRepo({
    '.adr-dir': 'architecture/records\n',
    'architecture/records/0001-a.md': '# 1. A\n\n## Статус\n\nПрийнято\n',
    'architecture/records/0002-b.md': '# 2. B\n\nСтатус: замінено ADR-0003\n',
    'custom/log/0001-c.md': '# ADR-0001: C\n\nStatus: Rejected\n',
    'docs/decisions/0005-e.md': '---\nstatus: deprecated\n---\n# E\n',
    '.agent-setup.json': '{"adrDirs":["custom/log"]}',
  });
  const { adr } = detect(root);
  assert.deepEqual(adr.locations.sort(), ['architecture/records', 'custom/log', 'docs/decisions']);
  const by = (p) => adr.records.find((r) => r.path.endsWith(p));
  assert.equal(by('records/0001-a.md').status, 'accepted');
  assert.equal(by('records/0002-b.md').status, 'superseded by 0003');
  assert.equal(by('log/0001-c.md').status, 'rejected');
  assert.equal(by('decisions/0005-e.md').status, 'deprecated');
});

test('decisions view: index file counts only when it references at least half of the records', () => {
  const records = { 'docs/adr/0001-a.md': '# A\nStatus: accepted\n', 'docs/adr/0002-b.md': '# B\nStatus: accepted\n', 'docs/adr/0003-c.md': '# C\nStatus: accepted\n' };
  const weak = detect(makeRepo({ ...records, 'docs/adr/README.md': 'See [a](0001-a.md).\n' }));
  assert.equal(weak.adr.decisionsView, null);
  const ok = detect(makeRepo({ ...records, 'docs/adr/index.md': 'ADR-0001, ADR-2\n' }));
  assert.equal(ok.adr.decisionsView, 'docs/adr/index.md');
});

test('decisions view: a rules index with no ADR reference is not a view', () => {
  const { adr } = detect(makeRepo({ 'docs/adr/0001-a.md': '# A\nStatus: accepted\n', 'docs/rules/INDEX.md': '# Rules\n\nnone yet\n' }));
  assert.equal(adr.decisionsView, null);
});

test('rejected-alternatives label may be a bold label or a Ukrainian heading; plain prose does not count', () => {
  const root = makeRepo({
    'docs/adr/0001-a.md': '# A\nStatus: accepted\n\n**Considered options**\n- x\n',
    'docs/adr/0002-b.md': '# B\nStatus: accepted\n\n## Відхилені альтернативи\n- x\n',
    'docs/adr/0003-c.md': '# C\nStatus: accepted\n\nWe talked about rejected alternatives at length.\n',
  });
  const { adr } = detect(root);
  assert.deepEqual(adr.records.map((r) => r.hasRejectedAlternatives), [true, true, false]);
});

// --- parseRulesIndex --------------------------------------------------------

test('parseRulesIndex: columns by header, 1-based lines, CRLF-safe', () => {
  const text = readFileSync(join(materialize('adr-standard'), 'docs/rules/INDEX.md'), 'utf8').replace(/\n/g, '\r\n');
  const { rows, errors } = parseRulesIndex(text);
  assert.deepEqual(errors, []);
  assert.deepEqual(rows.map((r) => [r.id, r.line]), [['R-001', 5], ['R-001', 6], ['R-003', 7], ['R-004', 8]]);
  assert.deepEqual(rows[0], {
    id: 'R-001',
    rule: 'Style files pass the stylesheet linter',
    scope: '`**/*.css`',
    tier: 'T1',
    enforcedBy: '`lint:styles`',
    source: 'ADR-0001',
    line: 5,
  });
});

test('parseRulesIndex: reordered columns, escaped pipes, short rows and missing table reported', () => {
  const ok = parseRulesIndex('| Source | ID | Enforced by | Rule |\n|---|---|---|---|\n| ADR-1 | R-9 | `a\\|b` | Rule |\n');
  assert.deepEqual(ok.errors, []);
  assert.deepEqual([ok.rows[0].id, ok.rows[0].source, ok.rows[0].enforcedBy, ok.rows[0].rule], ['R-9', 'ADR-1', '`a|b`', 'Rule']);
  const bad = parseRulesIndex('| ID | Rule |\n|---|---|\n| R-1 |\n|  | text |\n');
  assert.equal(bad.rows.length, 1);
  assert.equal(bad.errors.length, 2);
  assert.match(bad.errors[0].detail, /columns/);
  assert.match(bad.errors[1].detail, /id/i);
  const none = parseRulesIndex('# Rules\n\nNo table here.\n');
  assert.deepEqual(none.rows, []);
  assert.equal(none.errors.length, 1);
});

test('parseRulesIndex: a table inside a fenced block is ignored', () => {
  const { rows } = parseRulesIndex('```\n| ID | Rule |\n|---|---|\n| R-1 | x |\n```\n');
  assert.deepEqual(rows, []);
});

// --- validateRegistry -------------------------------------------------------

test('standard registry: exactly dup-id, inactive-adr (R-003) and missing-check (R-004)', () => {
  const issues = registryIssues(materialize('adr-standard'));
  assert.deepEqual(
    issues.map((i) => [i.code, i.id, i.line]),
    [
      ['dup-id', 'R-001', 6],
      ['inactive-adr', 'R-003', 7],
      ['missing-check', 'R-004', 8],
    ],
  );
  assert.match(issues[0].detail, /line 5/);
  assert.match(issues[1].detail, /ADR-0002/);
  assert.match(issues[2].detail, /guard:missing/);
});

test('validateRegistry: missing-adr for an ADR id that has no record', () => {
  const root = makeRepo({
    'docs/adr/0001-a.md': '# A\nStatus: accepted\n',
    'docs/rules/INDEX.md': '| ID | Rule | Scope | Tier | Enforced by | Source |\n|--|--|--|--|--|--|\n| R-1 | x | * | T2 | review | ADR-0001, ADR-0042 |\n| R-2 | y | * | T2 | review | docs/style.md |\n',
  });
  const issues = registryIssues(root);
  assert.deepEqual(issues.map((i) => [i.code, i.id]), [['missing-adr', 'R-1']]);
  assert.match(issues[0].detail, /ADR-0042/);
});

test('validateRegistry: check names match whole tokens in package.json, CI files and hook commands', () => {
  const root = makeRepo({
    'package.json': JSON.stringify({ scripts: { 'lint:styles': 'x', test: 'node --test', build: 'tsc' } }),
    '.github/workflows/ci.yml': 'jobs:\n  a:\n    steps:\n      - run: npm run typecheck\n',
    'gitlab-ci/jobs.yml': 'audit:\n  script: [npm run audit-deps]\n',
    '.claude/settings.json': JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'node tools/guard-secrets.mjs' }] }] } }),
    'tools/own-check.mjs': '',
    'docs/rules/INDEX.md': [
      '| ID | Rule | Scope | Tier | Enforced by | Source |',
      '|--|--|--|--|--|--|',
      '| R-1 | a | * | T2 | `lint` | |',
      '| R-2 | b | * | T2 | `lint:styles` | |',
      '| R-3 | c | * | T2 | `typecheck`, `test` | |',
      '| R-4 | d | * | T2 | `audit-deps` | |',
      '| R-5 | e | * | T2 | `guard-secrets` | |',
      '| R-6 | f | * | T2 | `tools/own-check.mjs` | |',
      '| R-7 | g | * | T2 | `npm run build` | |',
      '| R-8 | h | * | T2 | human | |',
      '| R-9 | i | * | T2 | `typechecker` | |',
      '| R-10 | j | * | T2 | code review by the tech lead | |',
      '',
    ].join('\n'),
  });
  const issues = registryIssues(root);
  assert.deepEqual(issues.map((i) => [i.code, i.id]), [['missing-check', 'R-1'], ['missing-check', 'R-9']]);
});

test('validateRegistry: an empty registry gives no issues', () => {
  const root = makeRepo({ 'README.md': '# x\n' });
  const { files, adr } = detect(root);
  assert.deepEqual(validateRegistry([], { root, files, adr }), []);
});

test('validateRegistry: only workflow and GitLab CI files count as CI; a lookalike token is not a match', () => {
  const table = (check) =>
    `| ID | Rule | Scope | Tier | Enforced by | Source |\n|--|--|--|--|--|--|\n| R-1 | x | * | T2 | \`${check}\` | |\n`;
  const repo = (check, extra) => makeRepo({ 'docs/rules/INDEX.md': table(check), ...extra });
  assert.deepEqual(registryIssues(repo('scan', { '.gitlab-ci.yml': 'job:\n  script: npm run scan\n' })), []);
  assert.deepEqual(registryIssues(repo('scan', { 'notes/ci.yml': 'script: npm run scan\n' })).map((i) => i.code), ['missing-check']);
  assert.deepEqual(registryIssues(repo('lint', { '.github/workflows/ci.yml': 'run: npm run lint:styles\n' })).map((i) => i.code), ['missing-check']);
  assert.deepEqual(registryIssues(repo('lint', { '.github/workflows/ci.yml': 'run: npm run lint -- --fix\n' })), []);
});

// --- fix round 1 -------------------------------------------------------------

test('rejected-alternatives: bare Alternatives, Options considered, Ukrainian headings count; a prose sentence does not', () => {
  const rec = (body) => `# T\nStatus: accepted\n\n${body}\n`;
  const root = makeRepo({
    'docs/adr/0001-a.md': rec('## Alternatives\n- x'),
    'docs/adr/0002-b.md': rec('## Options considered\n- x'),
    'docs/adr/0003-c.md': rec('## Альтернативи\n- x'),
    'docs/adr/0004-d.md': rec('## Rejected options\n- x'),
    'docs/adr/0005-e.md': rec('## Варіанти\n- x'),
    'docs/adr/0006-f.md': rec('We looked at several alternatives and chose this one.'),
  });
  assert.deepEqual(detect(root).adr.records.map((r) => r.hasRejectedAlternatives), [true, true, true, true, true, false]);
});

test('parseRulesIndex: one-dash separator cells and tables without a leading pipe', () => {
  const a = parseRulesIndex('| ID | Rule |\n|-|-|\n| R-1 | x |\n');
  assert.deepEqual(a.rows.map((r) => r.id), ['R-1']);
  const b = parseRulesIndex('| ID | Rule |\n|:-:|:-|\n| R-1 | x |\n');
  assert.deepEqual(b.rows.map((r) => r.id), ['R-1']);
  const c = parseRulesIndex('ID | Rule\n---|---\nR-1 | x\nR-2 | y\n\nafter | table\n');
  assert.deepEqual(c.rows.map((r) => [r.id, r.rule, r.line]), [['R-1', 'x', 3], ['R-2', 'y', 4]]);
  assert.deepEqual(c.errors, []);
});

test('parseRulesIndex: "Rule ID", "#" and "Rule #" headers are the id column', () => {
  for (const h of ['Rule ID', '#', 'Rule #', '№']) {
    const { rows } = parseRulesIndex(`| ${h} | Rule |\n|--|--|\n| R-1 | x |\n`);
    assert.deepEqual([rows[0]?.id, rows[0]?.rule], ['R-1', 'x'], h);
  }
});

test('validateRegistry: prose enforcement words are not check names', () => {
  const words = ['manual', 'CI', 'tests', 'code-review', 'ревʼю', "рев'ю", 'людина', 'вручну', 'Human'];
  const table = ['| ID | Rule | Scope | Tier | Enforced by | Source |', '|--|--|--|--|--|--|', ...words.map((w, i) => `| R-${i + 1} | x | * | T2 | ${w} | |`), ''].join('\n');
  assert.deepEqual(registryIssues(makeRepo({ 'docs/rules/INDEX.md': table })), []);
});

test('validateRegistry: no missing-adr when no ADR was found anywhere; inactive/missing still reported otherwise', () => {
  const table = '| ID | Rule | Scope | Tier | Enforced by | Source |\n|--|--|--|--|--|--|\n| R-1 | x | * | T2 | review | ADR-0007 |\n';
  assert.deepEqual(registryIssues(makeRepo({ 'docs/rules/INDEX.md': table })), []);
});

test('date-prefixed files are not read as ADR-2024; a "# N." title number wins', () => {
  const root = makeRepo({
    'docs/adr/2024-03-01-notes.md': '# Meeting notes\nStatus: accepted\n',
    'docs/adr/2024-03-02-decision.md': '# 7. Use queues\nStatus: accepted\n',
    'docs/adr/0003-x.md': '# 3. X\nStatus: accepted\n',
  });
  assert.deepEqual(detect(root).adr.records.map((r) => r.id).sort(), ['ADR-0003', 'ADR-0007']);
});

test('status: "Accepted, superseded by 0005" is superseded; "supersedes" does not make a record superseded', () => {
  const root = makeRepo({
    'docs/adr/0001-a.md': '# A\nStatus: Accepted, superseded by 0005\n',
    'docs/adr/0002-b.md': '# B\nStatus: Accepted (supersedes ADR-0001)\n',
    'docs/adr/0003-c.md': '# C\nСтатус: прийнято, замінено ADR-0006\n',
  });
  assert.deepEqual(detect(root).adr.records.map((r) => r.status), ['superseded by 0005', 'accepted', 'superseded by 0006']);
});

// --- fix round 2 -------------------------------------------------------------

test('rejected-alternatives: a bold word inside prose is not a label; a bold label is', () => {
  const rec = (body) => `# T\nStatus: accepted\n\n${body}\n`;
  const root = makeRepo({
    'docs/adr/0001-a.md': rec('We weighed **alternatives** A and B.'),
    'docs/adr/0002-b.md': rec('**Alternatives** A and B were weighed.'),
    'docs/adr/0003-c.md': rec('**Alternatives**\n- x'),
    'docs/adr/0004-d.md': rec('**Alternatives:** A, B'),
    'docs/adr/0005-e.md': rec('- **Alternatives**: A, B'),
  });
  assert.deepEqual(detect(root).adr.records.map((r) => r.hasRejectedAlternatives), [false, false, true, true, true]);
});

test('status: negations and unrelated "replaced" stay accepted; exact and linked superseded forms are superseded', () => {
  const st = (s) => `# T\nStatus: ${s}\n`;
  const root = makeRepo({
    'docs/adr/0001-a.md': st('Accepted; replaced the legacy cache'),
    'docs/adr/0002-b.md': st('Accepted, not superseded'),
    'docs/adr/0003-c.md': st('Superseded'),
    'docs/adr/0004-d.md': st('Superseded by the new design'),
    'docs/adr/0005-e.md': st('Replaced by ADR-0009'),
    'docs/adr/0006-f.md': '# T\n\n## Status\n\nSuperseded by [9. Queue](0009-queue.md)\n',
    'docs/adr/0007-g.md': st('Заміщено'),
    'docs/adr/0008-h.md': st('Accepted, superseded by the new design'),
  });
  assert.deepEqual(detect(root).adr.records.map((r) => r.status), [
    'accepted',
    'accepted',
    'superseded',
    'superseded',
    'superseded by 0009',
    'superseded by 9',
    'superseded',
    'accepted',
  ]);
});

test('validateRegistry: a backticked `test`, `ci` or `manual` is a check name and is verified; bare words are not', () => {
  const row = (n, c) => `| R-${n} | x | * | T2 | ${c} | |`;
  const head = '| ID | Rule | Scope | Tier | Enforced by | Source |\n|--|--|--|--|--|--|\n';
  const root = makeRepo({
    'package.json': JSON.stringify({ scripts: { test: 'node --test' } }),
    'docs/rules/INDEX.md': `${head}${[row(1, '`test`'), row(2, '`ci`'), row(3, '`manual`'), row(4, 'ci'), row(5, '`review`')].join('\n')}\n`,
  });
  assert.deepEqual(registryIssues(root).map((i) => [i.code, i.id]), [['missing-check', 'R-2'], ['missing-check', 'R-3']]);
});
