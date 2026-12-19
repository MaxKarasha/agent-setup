import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { CATALOG } from '../src/catalog.mjs';
import { DO_NOTHING, isScanResult, MIN_SUBSTANCE, validateReport } from '../src/report.mjs';
import { scan } from '../src/scan.mjs';
import { makeRepo, ROOT, tempDir } from './helpers.mjs';

const CLI = join(ROOT, 'cli', 'agent-setup.mjs');
const cli = (args, opts = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', ...opts });
const HOME = tempDir('agent-setup-home-'); // empty: the real ~/.claude never leaks into a test
const schema = JSON.parse(readFileSync(join(ROOT, 'schema', 'report.schema.json'), 'utf8'));

const finding = (over = {}) => ({
  id: 'PB007',
  severity: 'medium',
  file: 'CLAUDE.md',
  line: 4,
  title: 'A pointer leads nowhere',
  evidence: 'CLAUDE.md:4 points to docs/gone.md, which does not exist.',
  conclusion: 'The agent reads a dead link on every session start.',
  proposal: 'Fix the path or delete the line.',
  effect: 'About 20 tokens less per session; no dead link.',
  cost: 'S',
  alternatives: ['Delete the line and the link.', 'Do nothing: the line is harmless.'],
  confidence: 'high',
  label: 'estimated',
  fingerprint: 'abcdef012345',
  verdict: 'proposed',
  ...over,
});

const report = (over = {}) => ({
  schemaVersion: 1,
  language: 'en',
  generatedAt: '2026-12-19T10:00:00.000Z',
  profile: { class: 'M', files: 120, workspaces: 1 },
  summary: { costBefore: 12.5, costAfter: 8, contextShareBefore: 3.2, contextShareAfter: 2.1, unseenRules: 0, maturity: 2, label: 'estimated' },
  startup: [{ dir: '.', tokensBefore: 3000, tokensProjected: 2000, label: 'estimated' }],
  findings: [finding()],
  goodPractices: [{ title: 'Short start file', evidence: 'CLAUDE.md has 80 lines.' }],
  plan: [{ order: 1, findingIds: ['PB007'], summary: 'Fix the dead pointer first.' }],
  builtins: ['/doctor prompt-audit'],
  notVerified: ['Model-judged findings were not run against session history.'],
  ...over,
});

const withFinding = (over) => {
  const f = finding(over);
  return report({ findings: [f], plan: [{ order: 1, findingIds: [typeof f.id === 'string' && /^PB\d{3}$/.test(f.id) ? f.id : 'PB007'], summary: 'Do it.' }] });
};
const has = (errors, re) => assert.ok(errors.some((e) => re.test(e)), `${re} in ${JSON.stringify(errors)}`);

// --- validateReport ---------------------------------------------------------------------------------

test('a minimal valid report has no errors, with and without findings', () => {
  assert.deepEqual(validateReport(report()), []);
  assert.deepEqual(validateReport(report({ findings: [], plan: [], goodPractices: [], builtins: [], notVerified: [] })), []);
});

test('an unknown finding id is an error; model-judged and deterministic ids are accepted', () => {
  const unknown = validateReport(withFinding({ id: 'PB999' }));
  has(unknown, /^findings\[0\]\.id is not a known finding id$/);
  assert.ok(!unknown.some((e) => /^findings\[0\]\.id.*PB999/.test(e)), 'the value is not quoted');
  for (const c of CATALOG) assert.deepEqual(validateReport(withFinding({ id: c.id, fingerprint: c.kind === 'llm' ? null : 'abcdef012345' })), [], c.id);
});

test('a finding without a "do nothing" alternative is an error', () => {
  has(validateReport(withFinding({ alternatives: ['Delete the line and the link.'] })), /alternatives needs a "do nothing" entry/);
  has(validateReport(withFinding({ alternatives: [] })), /alternatives needs a "do nothing" entry/);
  has(validateReport(withFinding({ alternatives: ['Nothing to do here.', 'We do nothing'] })), /alternatives needs a "do nothing" entry/);
});

test('"do nothing" is accepted in any case and as the [do-nothing] marker of another language', () => {
  for (const alt of ['do nothing: the line is harmless', 'DO NOTHING: keep it as it is now', 'Do nothing. The target is generated nightly.', '  Do nothing - the link is harmless', '[do-nothing] Нічого не змінювати: рядок безпечний', '[DO-NOTHING] Nichts tun, die Zeile ist harmlos']) {
    assert.deepEqual(validateReport(withFinding({ alternatives: ['Delete the line and the link.', alt] })), [], alt);
  }
  assert.ok(!DO_NOTHING.test('Нічого не змінювати'));
  assert.ok(!DO_NOTHING.test('do nothingness is not a decision'));
  has(validateReport(withFinding({ alternatives: ['Delete the line and the link.', 'Do nothingness, a long enough text'] })), /needs a "do nothing" entry/);
});

test('content-free fields are errors in any language: "n/a", "see above", "-"', () => {
  for (const key of ['evidence', 'conclusion', 'proposal', 'effect']) {
    for (const text of ['n/a', 'see above', '-', 'Немає даних', '   see   above   ']) {
      has(validateReport(withFinding({ [key]: text })), new RegExp(`^findings\\[0\\]\\.${key} must have at least 15 characters other than whitespace$`));
    }
  }
  // 14 characters other than whitespace fail, 15 pass; whitespace does not count; code points, not UTF-16 units
  has(validateReport(withFinding({ proposal: 'a b c d e f g h i j k l m n' })), /proposal must have at least 15/);
  assert.deepEqual(validateReport(withFinding({ proposal: 'a b c d e f g h i j k l m n o' })), []);
  assert.deepEqual(validateReport(withFinding({ proposal: '😀 '.repeat(15) })), []);
});

test('every alternative gives a reason; a bare "do nothing" is not one', () => {
  const rule = /^findings\[0\]\.alternatives\[1\] must give a reason/;
  has(validateReport(withFinding({ alternatives: ['Delete the line and the link.', 'do nothing'] })), rule);
  has(validateReport(withFinding({ alternatives: ['Delete the line and the link.', 'Do nothing: fine'] })), rule);
  has(validateReport(withFinding({ alternatives: ['Delete the line and the link.', '[do-nothing]'] })), rule);
  has(validateReport(withFinding({ alternatives: ['Delete the line and the link.', '[do-nothing] Нічого'] })), rule);
  has(validateReport(withFinding({ alternatives: ['Delete it.', 'Do nothing: the line is harmless.'] })), /^findings\[0\]\.alternatives\[0\] must give a reason/);
  assert.deepEqual(validateReport(withFinding({ alternatives: ['do nothing: the file is generated and rewritten nightly'] })), []);
});

test('the evidence names the finding\'s file path or its file name', () => {
  const rule = /^findings\[0\]\.evidence must contain the finding's file path or its file name$/;
  has(validateReport(withFinding({ file: 'docs/guide/setup.md', evidence: 'The pointer leads to a file that does not exist.' })), rule);
  assert.deepEqual(validateReport(withFinding({ file: 'docs/guide/setup.md', evidence: 'docs/guide/setup.md:4 points to a missing file.' })), []);
  assert.deepEqual(validateReport(withFinding({ file: 'docs/guide/setup.md', evidence: 'Line 4 of setup.md points to a missing file.' })), []);
  assert.deepEqual(validateReport(withFinding({ file: null, line: null, evidence: 'The repository keeps four decision records and no index.' })), []);
});

test('a report in Ukrainian with the [do-nothing] marker is valid', () => {
  const uk = report({
    language: 'uk',
    findings: [finding({
      title: 'Посилання веде в нікуди',
      evidence: 'CLAUDE.md:4 посилається на docs/gone.md, якого немає в репозиторії.',
      conclusion: 'Агент на кожному старті читає мертве посилання і марно витрачає контекст.',
      proposal: 'Виправити шлях або видалити рядок із CLAUDE.md.',
      effect: 'Приблизно на 20 токенів менше за сесію, жодного мертвого посилання.',
      alternatives: ['Видалити рядок і посилання на документ.', '[do-nothing] Нічого не змінювати: посилання не шкодить роботі.'],
    })],
    goodPractices: [{ title: 'Короткий стартовий файл', evidence: 'CLAUDE.md має 80 рядків.' }],
    plan: [{ order: 1, findingIds: ['PB007'], summary: 'Спершу виправити мертве посилання.' }],
    notVerified: ['Судження моделі не звіряли з історією сесій.'],
  });
  assert.deepEqual(validateReport(uk), []);
});

test('empty evidence, conclusion, proposal, effect and title are errors', () => {
  for (const key of ['evidence', 'conclusion', 'proposal', 'effect', 'title']) {
    has(validateReport(withFinding({ [key]: '' })), new RegExp(`findings\\[0\\]\\.${key} must not be empty`));
    has(validateReport(withFinding({ [key]: '   \n' })), new RegExp(`findings\\[0\\]\\.${key} must not be empty`));
    has(validateReport(withFinding({ [key]: 5 })), new RegExp(`findings\\[0\\]\\.${key} must not be empty`));
  }
});

test('a missing key is named', () => {
  for (const key of Object.keys(finding())) {
    const f = finding();
    delete f[key];
    has(validateReport(report({ findings: [f] })), new RegExp(`findings\\[0\\]\\.${key} is missing`));
  }
  for (const key of Object.keys(report())) {
    const r = report();
    delete r[key];
    assert.ok(validateReport(r).length > 0, key);
  }
  assert.deepEqual(validateReport([]), ['the report must be a JSON object']);
  assert.deepEqual(validateReport(null), ['the report must be a JSON object']);
});

test('bad severity, label, confidence, cost, verdict, line and fingerprint are errors', () => {
  has(validateReport(withFinding({ severity: 'urgent' })), /findings\[0\]\.severity must be one of critical, high, medium, low/);
  has(validateReport(withFinding({ label: 'guessed' })), /findings\[0\]\.label must be one of estimated, calibrated, measured/);
  has(validateReport(withFinding({ confidence: 'certain' })), /findings\[0\]\.confidence must be one of high, medium, low/);
  has(validateReport(withFinding({ cost: 'XL' })), /findings\[0\]\.cost must be one of S, M, L/);
  has(validateReport(withFinding({ cost: 'under an hour' })), /findings\[0\]\.cost must be one of S, M, L/);
  has(validateReport(withFinding({ verdict: 'done' })), /findings\[0\]\.verdict must be one of proposed, keep, apply/);
  has(validateReport(withFinding({ line: 0 })), /findings\[0\]\.line must be a line number or null/);
  has(validateReport(withFinding({ fingerprint: 'XYZ' })), /findings\[0\]\.fingerprint must be 12 hex characters or null/);
  has(validateReport(report({ summary: { ...report().summary, label: 'guessed' } })), /summary\.label/);
  has(validateReport(report({ startup: [{ dir: '.', tokensBefore: -1, tokensProjected: 1, label: 'estimated' }] })), /startup\[0\]\.tokensBefore/);
  has(validateReport(report({ profile: { class: 'XXL', files: 1, workspaces: 0 } })), /profile\.class/);
  has(validateReport({ ...report(), schemaVersion: 2 }), /schemaVersion must be 1/);
});

test('the cost may differ from the catalog effort, but must be S, M or L; the maturity may be null', () => {
  assert.equal(CATALOG.find((c) => c.id === 'PB007').effort, 'S');
  assert.deepEqual(validateReport(withFinding({ cost: 'L' })), []);
  assert.deepEqual(validateReport(report({ summary: { ...report().summary, maturity: null } })), []);
  has(validateReport(report({ summary: { ...report().summary, maturity: 6 } })), /summary\.maturity/);
});

test('a deterministic finding needs its fingerprint; a model-judged one may have null', () => {
  has(validateReport(withFinding({ fingerprint: null })), /findings\[0\]\.fingerprint is null: a PB007 finding comes from the scan/);
  assert.deepEqual(validateReport(withFinding({ id: 'PB104', fingerprint: null })), []);
});

test('plan ids must be known and belong to a finding of the report', () => {
  has(validateReport(report({ plan: [{ order: 1, findingIds: ['PB999'], summary: 'x' }] })), /^plan\[0\]\.findingIds\[0\] is not a known finding id$/);
  has(validateReport(report({ plan: [{ order: 1, findingIds: ['PB003'], summary: 'x' }] })), /plan\[0\]\.findingIds\[0\] PB003 is not a finding of this report/);
  has(validateReport(report({ plan: [{ order: 1, findingIds: [], summary: 'x' }] })), /plan\[0\]\.findingIds must be a non-empty list/);
  has(validateReport(report({ plan: [{ order: 0, findingIds: ['PB007'], summary: '' }] })), /plan\[0\]\.order/);
});

test('error messages carry no report prose and no control characters', () => {
  const errors = validateReport(withFinding({ id: 'PB\u001b[31m999 sk-abcdefghijklmnopqrstuvwxyz0123456789' }));
  assert.ok(errors.length > 0);
  for (const e of errors) {
    assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(e), e);
    assert.ok(!/abcdefghijklmnopqrstuvwxyz0123456789/.test(e), e);
  }
});

// --- coverage -----------------------------------------------------------------------------------------

/** A report that covers every scan finding. */
function coveringReport(result) {
  const findings = result.findings.map((f) => finding({ id: f.id, severity: f.severity, file: f.file, line: f.line, fingerprint: f.fingerprint }));
  return report({ findings, plan: [{ order: 1, findingIds: [findings[0].id], summary: 'First.' }] });
}

const brokenRepo = () => makeRepo({
  'CLAUDE.md': '# Project\n\nSee [the guide](docs/gone.md) and [another](docs/also-gone.md).\n',
});

test('with the scan, a report that covers every scan finding is valid', () => {
  const result = scan(brokenRepo(), { home: HOME });
  assert.ok(result.findings.length >= 2);
  assert.deepEqual(validateReport(coveringReport(result), result), []);
});

test('with the scan, a scan finding absent from the report is a coverage error naming its id and file', () => {
  const result = scan(brokenRepo(), { home: HOME });
  const full = coveringReport(result);
  const dropped = result.findings[0];
  const partial = { ...full, findings: full.findings.slice(1), plan: [{ order: 1, findingIds: [full.findings[1].id], summary: 'x' }] };
  const errors = validateReport(partial, result);
  assert.deepEqual(errors, [`missing scan finding ${dropped.id} ${dropped.file} (fingerprint ${dropped.fingerprint})`]);
  assert.deepEqual(validateReport(partial), [], 'without the scan there is no coverage check');
});

test('a finding with a "keep" verdict covers its scan finding; model-judged findings need no scan finding', () => {
  const result = scan(brokenRepo(), { home: HOME });
  const full = coveringReport(result);
  const kept = { ...full, findings: [...full.findings.map((f) => ({ ...f, verdict: 'keep' })), finding({ id: 'PB104', fingerprint: null })] };
  assert.deepEqual(validateReport(kept, result), []);
});

test('a scan finding without a file is reported with a dash; a malformed scan is an error', () => {
  const noFile = { findings: [{ id: 'PB012', file: null, fingerprint: '0123456789ab' }] };
  assert.deepEqual(validateReport(report({ findings: [], plan: [] }), noFile), ['missing scan finding PB012 - (fingerprint 0123456789ab)']);
  assert.deepEqual(validateReport(report(), {}), ['the scan has no findings list']);
  assert.equal(isScanResult({ findings: [] }), true);
  assert.equal(isScanResult({}), false);
  assert.equal(isScanResult(null), false);
});

test('with the scan, a deterministic finding whose fingerprint is not in the scan is made up', () => {
  const result = scan(brokenRepo(), { home: HOME });
  const full = coveringReport(result);
  const made = { ...full, findings: [...full.findings, finding({ id: 'PB007', fingerprint: 'ffffffffffff' })] };
  assert.deepEqual(validateReport(made, result), [`findings[${full.findings.length}] PB007 has a fingerprint that is not in the scan`]);
  assert.deepEqual(validateReport(made), [], 'without the scan the report is judged on its own');
  const judged = { ...full, findings: [...full.findings, finding({ id: 'PB104', fingerprint: 'ffffffffffff' })] };
  assert.deepEqual(validateReport(judged, result), [], 'a model-judged finding may be unknown to the scan');
});

test('with the scan, a scan fingerprint under another id is a mismatch and does not cover the scan finding', () => {
  const result = scan(brokenRepo(), { home: HOME });
  const full = coveringReport(result);
  const other = result.findings[0].id === 'PB003' ? 'PB004' : 'PB003';
  const swapped = { ...full, findings: [{ ...full.findings[0], id: other }, ...full.findings.slice(1)], plan: [{ order: 1, findingIds: [other], summary: 'x' }] };
  const errors = validateReport(swapped, result);
  assert.deepEqual(errors, [
    `findings[0] ${other} carries the fingerprint of scan finding ${result.findings[0].id}`,
    `missing scan finding ${result.findings[0].id} ${result.findings[0].file} (fingerprint ${result.findings[0].fingerprint})`,
  ]);
});

test('two findings with one fingerprint are an error', () => {
  const f = finding();
  has(validateReport(report({ findings: [f, { ...f }] })), /^findings\[1\]\.fingerprint repeats findings\[0\]/);
  assert.deepEqual(validateReport(report({ findings: [finding({ id: 'PB104', fingerprint: null }), finding({ id: 'PB105', fingerprint: null })], plan: [] })), []);
});

// --- schema -------------------------------------------------------------------------------------------

test('the schema file agrees with the validator', () => {
  assert.deepEqual(schema.$defs.finding.properties.id.enum, CATALOG.map((c) => c.id));
  assert.deepEqual(schema.properties.plan.items.properties.findingIds.items.enum, CATALOG.map((c) => c.id));
  assert.deepEqual([...schema.required].sort(), Object.keys(report()).sort());
  assert.deepEqual([...schema.$defs.finding.required].sort(), Object.keys(finding()).sort());
  assert.deepEqual([...schema.properties.summary.required].sort(), Object.keys(report().summary).sort());
  assert.deepEqual([...schema.properties.startup.items.required].sort(), Object.keys(report().startup[0]).sort());
  assert.deepEqual([...schema.properties.plan.items.required].sort(), Object.keys(report().plan[0]).sort());
  assert.match(schema.description, /do nothing/);
  assert.match(schema.description, /\[do-nothing\]/);
  const pattern = new RegExp(schema.$defs.finding.properties.alternatives.contains.pattern);
  for (const alt of ['do nothing', 'Do Nothing', '[do-nothing] x', 'delete it', 'nothing', '[do nothing]', 'do nothingness', 'Do nothing: ok']) assert.equal(pattern.test(alt), DO_NOTHING.test(alt), alt);
  const floor = new RegExp(schema.$defs.substance.pattern);
  for (const text of ['n/a', 'see above', 'a b c d e f g h i j k l m n', 'a b c d e f g h i j k l m n o', 'Не застосовується до цього']) assert.equal(floor.test(text), [...text.replace(/\s/gu, '')].length >= MIN_SUBSTANCE, text);
  for (const key of ['evidence', 'conclusion', 'proposal', 'effect']) assert.equal(schema.$defs.finding.properties[key].$ref, '#/$defs/substance', key);
  assert.equal(schema.$defs.finding.properties.file.minLength, 1);
});

// --- validate-report ----------------------------------------------------------------------------------

const write = (dir, name, data) => {
  const file = join(dir, name);
  writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data, null, 2));
  return file;
};

test('validate-report: a valid report exits 0', () => {
  const dir = tempDir('agent-setup-report-');
  const r = cli(['validate-report', write(dir, 'report.json', report())]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /is valid \(1 finding\)/);
  assert.equal(r.stderr, '');
});

test('validate-report: errors go to stdout one per line and exit 1', () => {
  const dir = tempDir('agent-setup-report-');
  const bad = report({ findings: [finding({ id: 'PB999', evidence: '', alternatives: ['Delete the line and the link.'] })] });
  const r = cli(['validate-report', write(dir, 'report.json', bad)]);
  assert.equal(r.status, 1);
  const lines = r.stdout.trimEnd().split('\n');
  assert.equal(lines.length, 3 + 1, r.stdout); // id, evidence, alternatives, plan id PB007 not in the report
  assert.ok(lines.some((l) => /^findings\[0\]\.id is not a known finding id$/.test(l)));
  assert.ok(lines.some((l) => /findings\[0\]\.evidence must not be empty/.test(l)));
  assert.ok(lines.some((l) => /do nothing/.test(l)));
});

test('validate-report --scan: coverage through the command line', () => {
  const dir = tempDir('agent-setup-report-');
  const repo = brokenRepo();
  const scanFile = join(dir, 'scan.json');
  const made = cli(['scan', repo, '--out', scanFile, '--home', HOME]);
  assert.equal(made.status, 0, made.stderr);
  const result = JSON.parse(readFileSync(scanFile, 'utf8'));
  const ok = cli(['validate-report', write(dir, 'full.json', coveringReport(result)), '--scan', scanFile]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /all 2 scan findings covered/);
  const full = coveringReport(result);
  const partial = write(dir, 'partial.json', { ...full, findings: full.findings.slice(1), plan: [{ order: 1, findingIds: [full.findings[1].id], summary: 'x' }] });
  const miss = cli(['validate-report', partial, '--scan', scanFile]);
  assert.equal(miss.status, 1);
  assert.equal(miss.stdout, `missing scan finding ${result.findings[0].id} ${result.findings[0].file} (fingerprint ${result.findings[0].fingerprint})\n`);
});

test('validate-report: a missing file, invalid JSON or a wrong scan file exit 2 and quote no file content', () => {
  const dir = tempDir('agent-setup-report-');
  const missing = cli(['validate-report', join(dir, 'nope.json')]);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /cannot read the report .*nope\.json.*does not exist/);
  assert.equal(missing.stdout, '');
  const broken = cli(['validate-report', write(dir, 'broken.json', '{ "secret": sk-abcdefghijklmnopqrstuvwxyz0123456789 ')]);
  assert.equal(broken.status, 2);
  assert.match(broken.stderr, /is not valid JSON/);
  assert.ok(!/secret|abcdefghijkl/.test(broken.stderr + broken.stdout));
  const good = write(dir, 'report.json', report());
  const notScan = cli(['validate-report', good, '--scan', write(dir, 'other.json', { hello: 'world' })]);
  assert.equal(notScan.status, 2);
  assert.match(notScan.stderr, /is not a scan result/);
  const noScan = cli(['validate-report', good, '--scan', join(dir, 'gone-scan.json')]);
  assert.equal(noScan.status, 2);
  assert.match(noScan.stderr, /cannot read the scan file/);
  const big = join(dir, 'big.json');
  writeFileSync(big, ' '.repeat(4 * 1024 * 1024 + 1));
  const tooBig = cli(['validate-report', big]);
  assert.equal(tooBig.status, 2);
  assert.match(tooBig.stderr, /is larger than 4 MiB/);
  const dirArg = cli(['validate-report', dir]);
  assert.equal(dirArg.status, 2);
  assert.match(dirArg.stderr, /is a directory/);
});

test('validate-report: a file with a byte order mark is read', () => {
  const dir = tempDir('agent-setup-report-');
  assert.equal(cli(['validate-report', write(dir, 'bom.json', `\uFEFF${JSON.stringify(report())}`)]).status, 0);
});

test('validate-report: wrong arguments exit 2', () => {
  assert.equal(cli(['validate-report']).status, 2);
  assert.equal(cli(['validate-report', 'a.json', 'b.json']).status, 2);
  const r = cli(['validate-report', 'a.json', '--bogus']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /bogus/);
  const empty = cli(['validate-report', 'a.json', '--scan', '']);
  assert.equal(empty.status, 2);
  assert.match(empty.stderr, /--scan needs a file name/);
  assert.match(cli(['--help']).stdout, /validate-report <report\.json> \[--scan <scan\.json>\]/);
});
