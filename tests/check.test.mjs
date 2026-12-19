import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { backup } from '../src/backup.mjs';
import { CATALOG } from '../src/catalog.mjs';
import { BASELINE_FILE, check, DEFAULT_ENFORCE, gate, modeOf } from '../src/check.mjs';
import { formatGithub, formatGitlab, formatSarif, formatText } from '../src/formats.mjs';
import { ESBUILD_SKIP, makeRepo, materialize, materializeBloated, parseYamlSubset, ROOT, tempDir } from './helpers.mjs';

const HOME = tempDir('agent-setup-home-'); // empty: the real ~/.claude never leaks into a test
const run = (root, opts = {}) => check(root, { home: HOME, ...opts });
/** PB007 warns by default; these tests need it to fail the gate. */
const enforcePb007 = (root, extra = {}) => writeFileSync(join(root, '.agent-setup.json'), JSON.stringify({ checks: { PB007: 'enforce' }, ...extra }));
const ids = (list) => [...new Set(list.map((f) => f.id))].sort();
const PACKAGE = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const DIST = join(ROOT, 'dist', 'agent-setup-check.mjs');
const BIN = join(ROOT, 'cli', 'agent-setup.mjs');
const node = (args, opts = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', ...opts });
const read = (root, rel) => readFileSync(join(root, rel), 'utf8');
const files = (dir) => readdirSync(dir, { recursive: true }).map(String).sort();

/** A finding shaped like the scanner's, for the formatters. */
const finding = (over = {}) => ({
  id: 'PB007',
  smell: 'broken-pointer',
  severity: 'medium',
  confidence: 'high',
  file: 'CLAUDE.md',
  line: 4,
  message: 'CLAUDE.md:4 points to docs/gone.md, which does not exist.',
  evidence: '"@docs/gone.md"',
  tokens: null,
  label: 'estimated',
  fingerprint: 'abcdef012345',
  ...over,
});
const outcome = (over = {}) => ({ errors: [], warnings: [], baselined: 0, pruned: 0, level: 3, minLevel: null, levelFailure: null, baseline: null, exitCode: 0, ...over });

// --- check ------------------------------------------------------------------------------------------

test('the default enforce list is the one the standard names', () => {
  assert.deepEqual(DEFAULT_ENFORCE, ['PB003', 'PB008', 'PB010', 'PB015', 'PB019']);
  assert.equal(modeOf({}, 'PB007'), 'warn', 'a broken pointer warns: 28% precision in the field study');
  assert.equal(modeOf({ PB007: 'enforce' }, 'PB007'), 'enforce');
});

test('a start directory over its budget warns by default: budgets are heuristics', () => {
  const r = run(materializeBloated());
  assert.ok(ids(r.warnings).includes('PB018'));
  assert.ok(!ids(r.errors).includes('PB018'));
});

test('a bloated repository fails on its enforced findings and lists the rest as warnings', () => {
  const r = run(materializeBloated());
  assert.equal(r.exitCode, 1);
  assert.ok(ids(r.errors).includes('PB003'));
  assert.ok(ids(r.errors).every((id) => DEFAULT_ENFORCE.includes(id)));
  assert.ok(ids(r.warnings).includes('PB009'));
  assert.ok(ids(r.warnings).every((id) => !DEFAULT_ENFORCE.includes(id)));
  assert.equal(r.baselined, 0);
  assert.equal(r.pruned, 0);
  assert.equal(typeof r.level, 'number');
});

test('check alone writes nothing into the repository', () => {
  const root = materializeBloated();
  const before = files(root);
  run(root);
  assert.deepEqual(files(root), before);
  assert.ok(!existsSync(join(root, BASELINE_FILE)));
});

test('--update-baseline records every finding as fingerprints only and the next run passes', () => {
  const root = materializeBloated();
  const first = run(root, { updateBaseline: true });
  assert.equal(first.exitCode, 0);
  assert.ok(first.baselined > 0);
  assert.deepEqual(first.errors, []);
  assert.deepEqual(first.warnings, []);
  const text = read(root, BASELINE_FILE);
  const baseline = JSON.parse(text);
  assert.deepEqual(Object.keys(baseline).sort(), ['fingerprints', 'generatedBy', 'version']);
  assert.equal(baseline.version, 1);
  assert.equal(baseline.generatedBy, `agent-setup ${PACKAGE.version}`);
  assert.ok(baseline.fingerprints.length > 0);
  assert.ok(baseline.fingerprints.every((f) => /^[0-9a-f]{12}$/.test(f)));
  assert.deepEqual(baseline.fingerprints, [...new Set(baseline.fingerprints)].sort());
  assert.ok(!/CLAUDE\.md|web\/|api\/|\.claude/.test(text), 'the baseline holds no paths or messages');
  assert.ok(text.endsWith('}\n'));
  const again = run(root);
  assert.equal(again.exitCode, 0);
  assert.equal(again.baselined, first.baselined);
});

test('a finding that moves to another line stays baselined', () => {
  const root = materializeBloated();
  run(root, { updateBaseline: true });
  const claude = read(root, 'CLAUDE.md');
  writeFileSync(join(root, 'CLAUDE.md'), `Two new lines.\n\n${claude}`);
  assert.equal(run(root).exitCode, 0);
});

test('after the baseline, a new broken pointer fails and only that one is reported', () => {
  const root = materializeBloated();
  enforcePb007(root);
  run(root, { updateBaseline: true });
  writeFileSync(join(root, 'CLAUDE.md'), `${read(root, 'CLAUDE.md')}\nSee [the new guide](docs/brand-new-guide.md) before changing the API.\n`);
  const r = run(root);
  assert.equal(r.exitCode, 1);
  assert.deepEqual(ids(r.errors), ['PB007']);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].message, /brand-new-guide/);
});

test('--prune drops the fingerprints whose findings are gone, and only those', () => {
  const root = materializeBloated();
  run(root, { updateBaseline: true });
  const before = JSON.parse(read(root, BASELINE_FILE)).fingerprints;
  rmSync(join(root, '.claude', 'rules', 'broken.md')); // the cause of the one PB010
  const r = run(root, { prune: true });
  assert.equal(r.pruned, 1);
  assert.equal(r.exitCode, 0);
  const after = JSON.parse(read(root, BASELINE_FILE)).fingerprints;
  assert.equal(after.length, before.length - 1);
  assert.ok(after.every((f) => before.includes(f)));
  assert.equal(run(root, { prune: true }).pruned, 0);
});

test('--prune never adds the findings that are new', () => {
  const root = materializeBloated();
  enforcePb007(root);
  run(root, { updateBaseline: true });
  const before = read(root, BASELINE_FILE);
  writeFileSync(join(root, 'CLAUDE.md'), `${read(root, 'CLAUDE.md')}\nSee [the new guide](docs/brand-new-guide.md).\n`);
  const r = run(root, { prune: true });
  assert.equal(r.exitCode, 1);
  assert.equal(read(root, BASELINE_FILE), before);
});

test('--update-baseline replaces the baseline and reports the stale entries it dropped', () => {
  const root = materializeBloated();
  run(root, { updateBaseline: true });
  rmSync(join(root, '.claude', 'rules', 'broken.md'));
  const r = run(root, { updateBaseline: true });
  assert.equal(r.pruned, 1);
  assert.equal(r.exitCode, 0);
});

test('--update-baseline also counts the entries it drops because their finding is now off', () => {
  const root = materializeBloated();
  const all = run(root);
  const offCount = [...all.errors, ...all.warnings].filter((f) => f.id === 'PB010').length;
  assert.ok(offCount > 0);
  const first = run(root, { updateBaseline: true });
  writeFileSync(join(root, '.agent-setup.json'), JSON.stringify({ checks: { PB010: 'off' } }));
  const r = run(root, { updateBaseline: true });
  assert.equal(r.pruned, offCount);
  assert.equal(r.baseline.entries, first.baseline.entries - offCount);
  assert.equal(r.exitCode, 0);
});

test('without a baseline file nothing is baselined', () => {
  const r = run(materializeBloated());
  assert.equal(r.baseline, null);
});

test('config.checks moves a finding between errors and warnings, or drops it', () => {
  const root = materializeBloated();
  writeFileSync(join(root, '.agent-setup.json'), JSON.stringify({ checks: { PB003: 'warn', PB009: 'enforce', PB010: 'off' } }));
  const r = run(root);
  assert.ok(!ids(r.errors).includes('PB003'));
  assert.ok(ids(r.warnings).includes('PB003'));
  assert.ok(ids(r.errors).includes('PB009'));
  assert.ok(![...r.errors, ...r.warnings].some((f) => f.id === 'PB010'));
  assert.equal(r.exitCode, 1); // PB009 is enforced now
});

test('a warn-only configuration passes', () => {
  const root = materializeBloated();
  const all = Object.fromEntries(DEFAULT_ENFORCE.map((id) => [id, 'warn']));
  writeFileSync(join(root, '.agent-setup.json'), JSON.stringify({ checks: all }));
  const r = run(root);
  assert.equal(r.exitCode, 0);
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.length > 0);
});

test('a keep verdict removes the finding before gating', () => {
  const root = materializeBloated();
  writeFileSync(join(root, 'CLAUDE.md'), `${read(root, 'CLAUDE.md')}\nSee [the new guide](docs/brand-new-guide.md).\n`);
  enforcePb007(root);
  const pb007 = run(root).errors.filter((f) => f.id === 'PB007');
  assert.equal(pb007.length, 1);
  writeFileSync(join(root, '.agent-setup.json'), JSON.stringify({ checks: { PB007: 'enforce' }, verdicts: pb007.map((f) => ({ fingerprint: f.fingerprint, decision: 'keep' })) }));
  const r = run(root);
  assert.ok(![...r.errors, ...r.warnings].some((f) => f.id === 'PB007'));
});

test('--min-level fails a repository below the level, passes one at it', () => {
  const root = materialize('healthy-nonstandard');
  const plain = run(root);
  assert.equal(plain.exitCode, 0);
  assert.deepEqual(plain.errors, []);
  assert.ok(plain.level >= 1 && plain.level < 5);
  const high = run(root, { minLevel: 5 });
  assert.equal(high.exitCode, 1);
  assert.deepEqual(high.errors, []);
  assert.equal(high.levelFailure.minLevel, 5);
  assert.match(high.levelFailure.message, /level/i);
  assert.equal(run(root, { minLevel: plain.level }).exitCode, 0);
  assert.equal(run(root, { minLevel: plain.level + 1 }).exitCode, 1);
});

test('a level that cannot be computed never passes a min-level gate and says why', () => {
  assert.equal(gate(null, 1, 'repository path required').ok, false);
  assert.match(gate(null, 1, 'repository path required').message, /repository path required/);
  assert.equal(gate(null, 0, 'x').ok, false);
  assert.equal(gate(3, 3).ok, true);
  assert.equal(gate(2, 3).ok, false);
  assert.equal(gate(5, null).ok, true);
  assert.equal(gate(null, null).ok, true);
});

test('invalid options and files are rejected with a message', () => {
  const root = materialize('healthy-nonstandard');
  for (const minLevel of [6, -1, 1.5, '3', NaN]) assert.throws(() => run(root, { minLevel }), /min-level/);
  writeFileSync(join(root, BASELINE_FILE), '{not json');
  assert.throws(() => run(root), /baseline/i);
  writeFileSync(join(root, BASELINE_FILE), JSON.stringify({ version: 2, fingerprints: [] }));
  assert.throws(() => run(root), /version/);
  writeFileSync(join(root, BASELINE_FILE), JSON.stringify({ version: 1, fingerprints: [1] }));
  assert.throws(() => run(root), /fingerprints/);
  writeFileSync(join(root, BASELINE_FILE), '[]');
  assert.throws(() => run(root), /baseline/i);
});

test('a baseline that cannot be looked up is an error, not "no baseline"', { skip: process.platform === 'win32' }, () => {
  const file = join(tempDir('agent-setup-notdir-'), 'a-file');
  writeFileSync(file, 'x');
  assert.throws(() => run(file), (e) => e.constructor.name === 'CheckError' && /ENOTDIR/.test(e.message) && e.message.includes(BASELINE_FILE));
});

test('the baseline is neither read nor written through a symlink, and a parse error quotes nothing', { skip: process.platform === 'win32' }, () => {
  const root = materialize('healthy-nonstandard');
  const target = join(tempDir('agent-setup-target-'), 'victim.txt');
  writeFileSync(target, 'keep me');
  symlinkSync(target, join(root, BASELINE_FILE));
  for (const opts of [{}, { updateBaseline: true }, { prune: true }]) assert.throws(() => run(root, opts), /symbolic link/);
  assert.equal(readFileSync(target, 'utf8'), 'keep me');
  rmSync(join(root, BASELINE_FILE));
  writeFileSync(join(root, BASELINE_FILE), 'sk-secret-looking text');
  assert.throws(() => run(root), (e) => !/secret-looking/.test(e.message));
});

// --- formats ------------------------------------------------------------------------------------------

test('github output: one workflow command per finding, errors and warnings apart', () => {
  const r = run(materializeBloated());
  const out = formatGithub(r);
  assert.match(out, /^::error file=web\/CLAUDE\.md,line=\d+::PB003 /m);
  assert.match(out, /^::warning file=\.claude\/rules\/style\.md,line=\d+::PB009 /m);
  assert.equal(out.split('\n').filter((l) => l.startsWith('::error ')).length, r.errors.length);
  assert.equal(out.split('\n').filter((l) => l.startsWith('::warning ')).length, r.warnings.length);
});

test('github output escapes the workflow-command metacharacters', () => {
  const f = finding({ file: 'dir,with:odd%name/CLAUDE.md', message: '100% sure,\nline two\r: done' });
  const out = formatGithub(outcome({ errors: [f], exitCode: 1 }));
  const line = out.split('\n').find((l) => l.startsWith('::error'));
  assert.ok(line.startsWith('::error file=dir%2Cwith%3Aodd%25name/CLAUDE.md,line=4::PB007 '), line);
  assert.ok(!/[\r]/.test(line));
  assert.ok(line.includes('100%25 sure,'), 'the data part escapes % but keeps a comma');
  assert.equal(out.split('\n').filter((l) => l.startsWith('::')).length, 1, 'a newline in a message cannot start another command');
  for (const bad of ['\nline two', '\r']) assert.ok(!out.includes(bad));
});

test('github output without a file or a line', () => {
  const out = formatGithub(outcome({ errors: [finding({ file: null, line: null }), finding({ line: null })], exitCode: 1 }));
  const cmds = out.split('\n').filter((l) => l.startsWith('::error'));
  assert.match(cmds[0], /^::error::PB007 /);
  assert.match(cmds[1], /^::error file=CLAUDE\.md::PB007 /);
});

test('github output reports a failed level gate', () => {
  const out = formatGithub(outcome({ exitCode: 1, level: 2, minLevel: 4, levelFailure: { minLevel: 4, level: 2, message: 'Maturity level 2 is below the required 4.' } }));
  assert.match(out, /^::error::Maturity level 2 is below the required 4\./m);
});

test('gitlab output is a Code Quality array with fingerprints', () => {
  const r = run(materializeBloated());
  const items = JSON.parse(formatGitlab(r));
  assert.ok(Array.isArray(items));
  assert.equal(items.length, r.errors.length + r.warnings.length);
  for (const item of items) {
    assert.match(item.fingerprint, /^[0-9a-f]{12}$/);
    assert.match(item.check_name, /^PB\d{3}$/);
    assert.ok(['blocker', 'major', 'minor', 'info'].includes(item.severity));
    assert.equal(typeof item.description, 'string');
    assert.equal(typeof item.location.path, 'string');
    assert.ok(Number.isInteger(item.location.lines.begin) && item.location.lines.begin >= 1);
  }
});

test('gitlab severities map critical→blocker, high→major, medium→minor, low→info', () => {
  const items = JSON.parse(formatGitlab(outcome({ errors: ['critical', 'high', 'medium', 'low'].map((severity) => finding({ severity, fingerprint: severity.padEnd(12, '0') })) })));
  assert.deepEqual(items.map((i) => i.severity), ['blocker', 'major', 'minor', 'info']);
});

test('gitlab output falls back to a path and line when the finding has none', () => {
  const [item] = JSON.parse(formatGitlab(outcome({ errors: [finding({ file: null, line: null })] })));
  assert.equal(item.location.path, '.');
  assert.equal(item.location.lines.begin, 1);
});

test('sarif output is SARIF 2.1.0 with one rule per catalog id', () => {
  const r = run(materializeBloated());
  const sarif = JSON.parse(formatSarif(r));
  assert.equal(sarif.version, '2.1.0');
  assert.equal(sarif.runs.length, 1);
  const [runOne] = sarif.runs;
  assert.ok(runOne.results.length > 0);
  assert.equal(runOne.results.length, r.errors.length + r.warnings.length);
  const driver = runOne.tool.driver;
  assert.equal(driver.name, 'agent-setup');
  assert.equal(driver.version, PACKAGE.version);
  assert.equal(driver.informationUri, PACKAGE.homepage);
  assert.deepEqual(driver.rules.map((x) => x.id), CATALOG.map((c) => c.id));
  for (const [i, rule] of driver.rules.entries()) {
    assert.equal(rule.shortDescription.text, CATALOG[i].name);
    assert.equal(rule.fullDescription.text, CATALOG[i].summary);
    assert.equal(rule.help.text, CATALOG[i].fix);
  }
  for (const res of runOne.results) {
    assert.ok(driver.rules.some((x) => x.id === res.ruleId));
    assert.equal(driver.rules[res.ruleIndex].id, res.ruleId);
    assert.ok(['error', 'warning', 'note'].includes(res.level));
    assert.equal(typeof res.message.text, 'string');
    assert.match(res.partialFingerprints.agentSetup, /^[0-9a-f]{12}$/);
  }
  const pb003 = runOne.results.find((x) => x.ruleId === 'PB003' && x.locations[0].physicalLocation.artifactLocation.uri === 'web/CLAUDE.md');
  assert.equal(pb003.level, 'error');
  assert.ok(pb003.locations[0].physicalLocation.region.startLine > 0);
});

test('sarif levels map critical/high→error, medium→warning, low→note; no location without a file', () => {
  const sarif = JSON.parse(formatSarif(outcome({ errors: ['critical', 'high', 'medium', 'low'].map((severity) => finding({ severity })), warnings: [finding({ file: null, line: null }), finding({ line: null, file: 'a b/CLAUDE.md' })] })));
  const results = sarif.runs[0].results;
  assert.deepEqual(results.slice(0, 4).map((x) => x.level), ['error', 'error', 'warning', 'note']);
  assert.equal(results[4].locations, undefined);
  assert.equal(results[5].locations[0].physicalLocation.artifactLocation.uri, 'a%20b/CLAUDE.md');
  assert.equal(results[5].locations[0].physicalLocation.region, undefined);
});

test('every text output redacts secrets and strips control characters', () => {
  const secret = 'ghp_0123456789abcdefghijklmnopqrstuvwxyzAB';
  const evil = finding({ message: `token ${secret} and \u001b[31mred\u001b[0m and a split ${secret.slice(0, 14)}\n${secret.slice(14)}`, file: `dir/${secret}.md` });
  const r = outcome({ errors: [evil], warnings: [{ ...evil, severity: 'low' }], exitCode: 1 });
  for (const [name, out] of [['text', formatText(r)], ['github', formatGithub(r)], ['gitlab', formatGitlab(r)], ['sarif', formatSarif(r)]]) {
    assert.ok(!out.includes(secret), `${name} leaks the token`);
    assert.ok(!out.includes(secret.slice(14)), `${name} leaks the tail of the split token`);
    assert.ok(!out.includes('\u001b'), `${name} keeps an escape character`);
    assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(out.replace(/\n/g, '')), `${name} keeps a control character`);
  }
});

test('text output names the findings, the counts and the way to adopt a baseline', () => {
  const r = run(materializeBloated());
  const out = formatText(r);
  assert.match(out, /error\s+PB003\s+critical\s+web\/CLAUDE\.md:\d+/);
  assert.match(out, /warning\s+PB009/);
  assert.match(out, new RegExp(`${r.errors.length} errors?`));
  assert.match(out, /--update-baseline/);
  assert.match(out, /level/i);
  const clean = formatText(run(materialize('healthy-nonstandard')));
  assert.match(clean, /no new findings/i);
  assert.ok(!/--update-baseline/.test(clean));
});

test('text output points to --prune when a baselined finding is gone', () => {
  const root = materializeBloated();
  run(root, { updateBaseline: true });
  rmSync(join(root, '.claude', 'rules', 'broken.md'));
  const r = run(root);
  assert.equal(r.stale, 1);
  assert.equal(r.exitCode, 0);
  assert.match(formatText(r), /1 baseline entry no longer matches a finding: run again with --prune/);
  assert.match(formatText(run(root, { prune: true })), /1 entry removed \(stale or switched off\)/);
});

test('text output warns when the directory is not a git work tree', () => {
  const files = { 'CLAUDE.md': '# Project\n\nRun the tests with npm test.\n' };
  const plain = run(makeRepo(files, { git: false }));
  assert.equal(plain.git, false);
  assert.match(formatText(plain), /not a git work tree/);
  assert.match(formatGithub(plain), /not a git work tree/);
  const inGit = run(makeRepo(files));
  assert.equal(inGit.git, true);
  assert.ok(!/git work tree/.test(formatText(inGit)));
});

test('text output says why a level gate failed', () => {
  const out = formatText(outcome({ exitCode: 1, level: 2, minLevel: 4, levelFailure: { minLevel: 4, level: 2, message: 'Maturity level 2 is below the required 4.' } }));
  assert.match(out, /Maturity level 2 is below the required 4\./);
});

// --- the command line ---------------------------------------------------------------------------------

test('agent-setup check and the vendored bundle give the same verdict', () => {
  const root = materializeBloated();
  const expected = ids(run(root).errors);
  const viaBin = node([BIN, 'check', root, '--format', 'github']);
  const viaDist = node([DIST, root, '--format', 'github']);
  assert.equal(viaBin.status, 1, viaBin.stderr);
  assert.equal(viaDist.status, 1, viaDist.stderr);
  const errorIds = (out) => [...new Set([...out.matchAll(/^::error [^:]*::(PB\d{3}) /gm)].map((m) => m[1]))].sort();
  assert.deepEqual(errorIds(viaDist.stdout), expected);
  assert.deepEqual(errorIds(viaBin.stdout), expected);
  assert.equal(viaDist.stdout, viaBin.stdout);
});

test('the vendored bundle runs from any directory, as tools/agent-setup-check.mjs, and imports only node:*', () => {
  const root = materialize('healthy-nonstandard');
  mkdirSync(join(root, 'tools'));
  copyFileSync(DIST, join(root, 'tools', 'agent-setup-check.mjs'));
  const elsewhere = tempDir('agent-setup-cwd-');
  const r = node([join(root, 'tools', 'agent-setup-check.mjs'), root], { cwd: elsewhere });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /no new findings/i);
  assert.deepEqual(files(elsewhere), [], 'a text check writes nothing');
  const text = readFileSync(DIST, 'utf8');
  const specs = [...text.matchAll(/(?:^|\n)\s*import\s[^;]*?from\s*["']([^"']+)["']/g), ...text.matchAll(/(?:^|\n)\s*import\s*["']([^"']+)["']/g)].map((m) => m[1]);
  assert.ok(specs.length > 0);
  assert.ok(specs.every((s) => s.startsWith('node:')), `non-node imports: ${specs.filter((s) => !s.startsWith('node:'))}`);
  assert.ok(!/\brequire\(|\bimport\(/.test(text), 'no dynamic loading');
  // the one use of the bundle's own location is the "am I the entry point" test; no file of the package is read
  assert.equal(text.match(/import\.meta\.url/g).length, 1);
  assert.ok(!/pricing\.json/.test(text));
});

test('the bundle carries the banner with the package version, and the same tool version', () => {
  const text = readFileSync(DIST, 'utf8');
  assert.equal(text.split('\n')[0], `// agent-setup-check v${PACKAGE.version}. Generated; do not edit. https://github.com/MaxKarasha/agent-setup`);
  assert.ok(statSync(DIST).size < 400 * 1024);
  const elsewhere = tempDir('agent-setup-cwd-');
  const out = node([DIST, '--version'], { cwd: elsewhere });
  assert.equal(out.stdout.trim(), PACKAGE.version);
});

// the CI job `checks` (ubuntu) runs the same comparison; a Windows checkout may differ in line endings
test('the committed bundle is what the build produces; a changed bundle is caught', { skip: process.platform === 'win32' ? 'line endings differ on Windows' : ESBUILD_SKIP }, () => {
  const ok = node([join(ROOT, 'tools', 'check-dist.mjs')]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const stale = join(tempDir('agent-setup-dist-'), 'agent-setup-check.mjs');
  writeFileSync(stale, `${readFileSync(DIST, 'utf8')}\n// edited by hand\n`);
  const bad = node([join(ROOT, 'tools', 'check-dist.mjs'), stale]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /npm run build/);
});

test('--update-baseline through the command line, then a clean run', () => {
  const root = materializeBloated();
  const first = node([DIST, root, '--update-baseline']);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /baseline/i);
  assert.ok(existsSync(join(root, BASELINE_FILE)));
  const second = node([DIST, root]);
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /baselined/);
});

test('--prune and --min-level through the command line', () => {
  const root = materialize('healthy-nonstandard');
  const low = node([BIN, 'check', root, '--min-level', '5']);
  assert.equal(low.status, 1);
  assert.match(low.stdout, /level/i);
  const ok = node([BIN, 'check', root, '--min-level', '1']);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const pruned = node([BIN, 'check', root, '--prune']);
  assert.equal(pruned.status, 0, pruned.stderr);
});

test('--format gitlab and sarif write their file and still print the summary', () => {
  const root = materializeBloated();
  const cwd = tempDir('agent-setup-cwd-');
  const gl = node([DIST, root, '--format', 'gitlab'], { cwd });
  assert.equal(gl.status, 1);
  assert.ok(Array.isArray(JSON.parse(readFileSync(join(cwd, 'agent-setup-codequality.json'), 'utf8'))));
  assert.match(gl.stdout, /PB003/);
  const sf = node([DIST, root, '--format', 'sarif'], { cwd });
  assert.equal(sf.status, 1);
  assert.equal(JSON.parse(readFileSync(join(cwd, 'agent-setup.sarif'), 'utf8')).version, '2.1.0');
  const custom = join(cwd, 'out', 'custom.sarif');
  assert.equal(node([DIST, root, '--format', 'sarif', '--out', custom]).status, 1);
  assert.equal(JSON.parse(readFileSync(custom, 'utf8')).version, '2.1.0');
  assert.deepEqual(files(root).filter((f) => /sarif|codequality/.test(f)), [], 'nothing is written into the checked repository');
});

test('the formats are the only way a file is written, and a write failure names its flag', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const root = materialize('healthy-nonstandard');
  const cwd = tempDir('agent-setup-cwd-');
  const locked = join(cwd, 'locked');
  mkdirSync(locked);
  chmodSync(locked, 0o500);
  try {
    const r = node([DIST, root, '--format', 'sarif', '--out', join(locked, 'x.sarif')]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /--out/);
    assert.match(r.stderr, /permission denied/);
    assert.ok(!/at .*\.mjs:\d+/.test(r.stderr), 'no stack trace for a refused write');
  } finally {
    chmodSync(locked, 0o700);
  }
});

test('usage errors exit 2 before anything is written', () => {
  const root = materialize('healthy-nonstandard');
  const cwd = tempDir('agent-setup-cwd-');
  const cases = [
    [[root, '--format', 'xml'], /--format/],
    [[root, '--min-level', 'high'], /--min-level/],
    [[root, '--min-level', '7'], /--min-level/],
    [[root, '--min-level'], /min-level/],
    [[root, '--out', 'x.json'], /--out/],
    [[root, '--format', 'sarif', '--out', ''], /--out/],
    [[root, '--nope'], /nope/],
    [['/does/not/exist'], /does not exist/],
    [[root, root], /one root/],
  ];
  for (const [args, re] of cases) {
    const r = node([DIST, ...args], { cwd });
    assert.equal(r.status, 2, `${args}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, re);
    assert.equal(r.stdout, '');
  }
  assert.deepEqual(files(cwd), []);
  assert.ok(!existsSync(join(root, BASELINE_FILE)));
});

test('an invalid configuration or baseline exits 2 and names the file', () => {
  const root = materialize('healthy-nonstandard');
  writeFileSync(join(root, '.agent-setup.json'), '{"checks": {"PB003": "loud"}}');
  const cfg = node([DIST, root]);
  assert.equal(cfg.status, 2);
  assert.match(cfg.stderr, /\.agent-setup\.json/);
  writeFileSync(join(root, '.agent-setup.json'), '{}');
  writeFileSync(join(root, BASELINE_FILE), '{oops');
  const base = node([DIST, root]);
  assert.equal(base.status, 2);
  assert.match(base.stderr, /\.agent-setup-baseline\.json/);
});

test('help lists the flags and both ways to run it', () => {
  for (const args of [[BIN, 'check', '--help'], [DIST, '--help']]) {
    const r = node(args);
    assert.equal(r.status, 0);
    for (const flag of ['--update-baseline', '--prune', '--min-level', '--format', '--out']) assert.ok(r.stdout.includes(flag), `${flag} in ${args[0]}`);
  }
  assert.match(node([BIN, '--help']).stdout, /agent-setup check/);
});

// --- the CI snippets ----------------------------------------------------------------------------------

test('the CI snippets carry the commands the brief names, and comments that explain them', () => {
  const gh = readFileSync(join(ROOT, 'ci', 'github-actions.yml'), 'utf8');
  assert.match(gh, /^\s+- uses: actions\/setup-node@v5$/m);
  assert.match(gh, /node-version: 22$/m);
  assert.match(gh, /^\s+run: node tools\/agent-setup-check\.mjs \. --format github$/m);
  assert.match(gh, /github\/codeql-action\/upload-sarif@v3/);
  assert.match(gh, /--format sarif/);
  const gl = readFileSync(join(ROOT, 'ci', 'gitlab-ci.yml'), 'utf8');
  assert.match(gl, /^\s+image: node:22-alpine$/m);
  assert.match(gl, /^\s+- node tools\/agent-setup-check\.mjs \. --format gitlab$/m);
  assert.match(gl, /codequality: agent-setup-codequality\.json/);
  assert.match(gl, /when: always/);
  for (const text of [gh, gl]) {
    const comments = text.split('\n').filter((l) => l.trim().startsWith('#')).length;
    assert.ok(comments >= 15, 'the snippet explains itself');
    assert.ok(!text.includes('\t'));
    assert.match(text, /--update-baseline/);
  }
});

test('every CI snippet parses as YAML (the strict subset parser of tests/helpers.mjs) into the expected jobs', () => {
  const doc = (name) => parseYamlSubset(readFileSync(join(ROOT, 'ci', name), 'utf8'));
  assert.equal(doc('github-actions.yml').jobs['agent-setup'].steps.at(-1).run, 'node tools/agent-setup-check.mjs . --format github');
  assert.deepEqual(doc('gitlab-ci.yml')['agent-setup'].script, ['node tools/agent-setup-check.mjs . --format gitlab']);
  assert.throws(() => parseYamlSubset('a:\n  b: 1\n c: 2\n'), /indentation|not a key|unparsed/);
  assert.throws(() => parseYamlSubset('a:\n\tb: 1\n'), /tab/);
});

test('the scheduled verify snippets: weekly and by hand, Claude Code from npm, verify --yes with the API key secret', () => {
  const gh = readFileSync(join(ROOT, 'ci', 'github-actions-verify.yml'), 'utf8');
  const g = parseYamlSubset(gh);
  assert.match(g.on.schedule[0].cron, /^\d+ \d+ \* \* \d$/, 'weekly cron');
  assert.ok('workflow_dispatch' in g.on);
  assert.deepEqual(g.permissions, { contents: 'read' });
  const steps = g.jobs.verify.steps;
  assert.equal(g.jobs.verify['runs-on'], 'ubuntu-latest');
  assert.match(steps.find((s) => s.name === 'Install Claude Code').run, /^npm install -g @anthropic-ai\/claude-code@latest$/m);
  const run = steps.find((s) => s.name === 'agent-setup verify');
  // The snippet pins the package's minor line, so a patch release reaches CI without an edit.
  const [major, minor] = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version.split('.');
  const pinned = new RegExp(`@maxkarasha/agent-setup@${major}\\.${minor} verify --yes --model haiku$`);
  assert.match(run.run, pinned);
  assert.equal(run.env.ANTHROPIC_API_KEY, '${{ secrets.ANTHROPIC_API_KEY }}');
  assert.equal(run.env.DISABLE_AUTOUPDATER, '1');
  const glText = readFileSync(join(ROOT, 'ci', 'gitlab-ci-verify.yml'), 'utf8');
  const gl = parseYamlSubset(glText)['agent-setup-verify'];
  assert.equal(gl.image, 'node:22', 'Debian image: git for the fixture');
  assert.ok(gl.before_script.includes('npm install -g @anthropic-ai/claude-code@latest'));
  assert.match(gl.script[0], pinned);
  assert.deepEqual(gl.rules.map((r) => r.if), ['$CI_PIPELINE_SOURCE == "schedule"', '$CI_PIPELINE_SOURCE == "web"']);
  for (const text of [gh, glText]) {
    assert.match(text, /half a cent per run on haiku/, 'cost');
    assert.match(text, /Nothing from your repository/, 'what is sent');
    assert.match(text, /~\/\.cache\/agent-setup\/verify\/<time>\), not to\s+(# )?\/tmp/, 'where it runs');
    assert.match(text, /ANTHROPIC_API_KEY/);
  }
  assert.ok(!existsSync(join(ROOT, '.github', 'workflows', 'agent-setup-verify.yml')), 'shipped as a snippet only: this repository has no key');
});

test('the snippets and the repository workflow run the checks the brief names', () => {
  const ci = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(ci, /node tools\/check-dist\.mjs/);
  assert.match(ci, /node tools\/gen-smells-doc\.mjs --check/);
  assert.ok(PACKAGE.files.includes('ci') && PACKAGE.files.includes('dist'));
  assert.equal(PACKAGE.devDependencies.esbuild, '0.28.2', 'esbuild is pinned to an exact version');
  assert.equal(PACKAGE.scripts.build, 'node tools/build.mjs');
  assert.deepEqual(Object.keys(PACKAGE.dependencies ?? {}), []);
});

test('a backup under .agent-setup/ adds no findings: the working folder is not part of the inventory', () => {
  const big = `# Rules\n\n${Array.from({ length: 1200 }, (_, i) => `- Rule ${i}: keep the build green and the API stable.`).join('\n')}\n`;
  assert.ok(big.length > 60 * 1024);
  for (const git of [true, false]) {
    const root = makeRepo({ 'CLAUDE.md': big }, { git });
    const first = run(root, { updateBaseline: true });
    assert.equal(first.exitCode, 0);
    backup(root, ['CLAUDE.md']);
    const after = run(root);
    assert.deepEqual([after.errors, after.warnings], [[], []], `git: ${git}`);
    assert.equal(after.baselined, first.baselined, `git: ${git}`);
  }
});

test('prose with token or secret keys is never PB015: the check passes and the output keeps it readable', () => {
  const text = '# Project\n\n## Data model\n- users.reset_token: sha256-hex, expires in 1h\n- sessions.token: uuid4-string\n- Counting uses token: claude-opus-5-5 by default.\n\n## Env\n- `npm_config_registry` points at the mirror.\n- export npm_package_version before release.\n- Local only: DB_PASSWORD=hunter2hunter2\n';
  const root = makeRepo({ 'CLAUDE.md': text });
  const r = run(root);
  assert.equal(r.exitCode, 0);
  assert.deepEqual([...r.errors, ...r.warnings].filter((f) => f.id === 'PB015'), []);
  const res = node([BIN, 'scan', root, '--home', HOME]);
  assert.equal(res.status, 0);
  assert.ok(!res.stdout.includes('hunter2hunter2'), 'a secret-looking value is masked in the output');
});
