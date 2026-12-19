import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOG } from '../src/catalog.mjs';
import { fingerprint } from '../src/findings.mjs';
import { scan } from '../src/scan.mjs';
import { explain } from '../src/explain.mjs';
import { gitInit, makeRepo, materialize, materializeBloated, materializeNoGit, ROOT, tempDir } from './helpers.mjs';

const HOME = tempDir('agent-setup-home-'); // empty: the real ~/.claude never leaks into a test
const run = (root, opts = {}) => scan(root, { home: HOME, ...opts });
const byId = (r, id) => r.findings.filter((f) => f.id === id);
const ids = (r) => new Set(r.findings.map((f) => f.id));
const CLI = join(ROOT, 'bin', 'agent-setup.mjs');
const cli = (args, opts = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', ...opts });

// Results are reused across tests: each scan materializes a fixture and runs git.
const cache = new Map();
function result(name, opts) {
  const key = `${name}${opts ? JSON.stringify(opts) : ''}`;
  if (!cache.has(key)) cache.set(key, run(name === 'bloated' ? materializeBloated() : materialize(name), opts));
  return cache.get(key);
}

// --- a minimal JSON Schema check (the subset schema/scan.schema.json uses) -----------------------

function typeOk(v, t) {
  if (t === 'null') return v === null;
  if (t === 'integer') return Number.isInteger(v);
  if (t === 'array') return Array.isArray(v);
  if (t === 'object') return v !== null && typeof v === 'object' && !Array.isArray(v);
  return typeof v === t;
}

function check(schema, v, root, at = '$', errors = []) {
  if (schema.$ref) return check(root.$defs[schema.$ref.replace('#/$defs/', '')], v, root, at, errors);
  if (schema.const !== undefined && v !== schema.const) errors.push(`${at}: expected ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.includes(v)) errors.push(`${at}: ${JSON.stringify(v)} not in enum`);
  if (schema.type) {
    const types = [].concat(schema.type);
    if (!types.some((t) => typeOk(v, t))) {
      errors.push(`${at}: expected ${types.join('|')}, got ${JSON.stringify(v)?.slice(0, 40)}`);
      return errors;
    }
  }
  if (typeof v === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern).test(v)) errors.push(`${at}: "${v}" does not match ${schema.pattern}`);
    if (schema.minLength && v.length < schema.minLength) errors.push(`${at}: shorter than ${schema.minLength}`);
  }
  if (Array.isArray(v) && schema.items) v.forEach((x, i) => check(schema.items, x, root, `${at}[${i}]`, errors));
  if (typeOk(v, 'object')) {
    for (const k of schema.required ?? []) if (!(k in v)) errors.push(`${at}: missing ${k}`);
    for (const [k, s] of Object.entries(schema.properties ?? {})) if (k in v) check(s, v[k], root, `${at}.${k}`, errors);
    if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
      for (const [k, x] of Object.entries(v)) if (!(k in (schema.properties ?? {}))) check(schema.additionalProperties, x, root, `${at}.${k}`, errors);
    }
  }
  return errors;
}

// --- catalog ------------------------------------------------------------------

test('catalog: ids are unique, PB0xx deterministic and PB1xx model-judged, every field filled', () => {
  const seen = new Set();
  for (const c of CATALOG) {
    assert.ok(!seen.has(c.id), `duplicate ${c.id}`);
    seen.add(c.id);
    assert.equal(c.kind, c.id.startsWith('PB0') ? 'det' : 'llm', c.id);
    assert.ok(['critical', 'high', 'medium', 'low'].includes(c.severity), c.id);
    for (const k of ['name', 'summary', 'fix', 'signal', 'whenNot', 'docRef']) assert.ok(c[k], `${c.id}.${k}`);
  }
  assert.equal(CATALOG.filter((c) => c.kind === 'det').length, 26);
  assert.equal(CATALOG.filter((c) => c.kind === 'llm').length, 12);
});

test('fingerprint: 12 hex digits, stable when only the numbers in the message change', () => {
  const a = fingerprint({ id: 'PB002', file: 'CLAUDE.md', message: 'CLAUDE.md has 250 lines' });
  const b = fingerprint({ id: 'PB002', file: 'CLAUDE.md', message: 'CLAUDE.md has 310 lines' });
  const c = fingerprint({ id: 'PB002', file: 'web/CLAUDE.md', message: 'CLAUDE.md has 250 lines' });
  assert.match(a, /^[0-9a-f]{12}$/);
  assert.equal(a, b);
  assert.notEqual(a, c);
});

// --- fixtures -------------------------------------------------------------------

test('bloated: eager import, critical truncation, over-loading, mixed-concern glob, broken frontmatter', () => {
  const r = result('bloated');
  const pb001 = byId(r, 'PB001');
  assert.deepEqual(pb001.map((f) => [f.file, f.line, f.severity]), [['CLAUDE.md', 7, 'high']]);
  assert.match(pb001[0].message, /docs\/registry\.yaml/);
  assert.equal(pb001[0].tokens, 2572);

  const web = byId(r, 'PB003').find((f) => f.file === 'web/CLAUDE.md');
  assert.equal(web.severity, 'critical');
  assert.equal(web.line, 3101);
  assert.match(web.evidence, /Never run git commit/);
  const api = byId(r, 'PB003').find((f) => f.file === 'api/CLAUDE.md');
  assert.equal(api.severity, 'medium', 'cut only for 200K-window models');
  assert.match(api.message, /200K-window/);

  assert.ok(byId(r, 'PB006').some((f) => f.file === '.claude/rules/style.md'));
  assert.ok(byId(r, 'PB009').some((f) => f.file === '.claude/rules/style.md' && f.message.includes('**/*.vue')));
  const pb010 = byId(r, 'PB010');
  assert.deepEqual(pb010.map((f) => [f.file, f.severity]), [['.claude/rules/broken.md', 'high']]);
  assert.ok(!byId(r, 'PB001').some((f) => f.message.includes('notes/a.md')), 'a 10-token prose import is not eager-import');
});

test('every finding has evidence, a label, a confidence and a 12-char fingerprint', () => {
  for (const name of ['bloated', 'settings', 'pointers', 'adr-standard', 'drift']) {
    for (const f of result(name).findings) {
      assert.ok(typeof f.evidence === 'string' && f.evidence.length > 0, `${name} ${f.id} evidence`);
      assert.ok(['estimated', 'calibrated', 'measured'].includes(f.label), `${name} ${f.id} label`);
      assert.ok(['high', 'medium', 'low'].includes(f.confidence), `${name} ${f.id} confidence`);
      assert.match(f.fingerprint, /^[0-9a-f]{12}$/);
      assert.equal(f.fingerprint, fingerprint(f));
      assert.equal(f.smell, CATALOG.find((c) => c.id === f.id).name);
    }
  }
});

test('settings: secret, permission sprawl, skill listing, hook output, gotcha; no raw secret anywhere in the result', () => {
  const r = result('settings', { runHooks: true });
  for (const id of ['PB015', 'PB016', 'PB017', 'PB020', 'PB026']) assert.ok(ids(r).has(id), id);
  assert.equal(byId(r, 'PB015')[0].severity, 'critical');
  assert.equal(byId(r, 'PB015')[0].file, '.claude/settings.local.json');
  const pb020 = byId(r, 'PB020');
  assert.ok(pb020.some((f) => f.label === 'measured' && f.message.includes('node print.mjs')), 'measured run over 2,000 chars');
  assert.ok(pb020.some((f) => f.message.includes('cat docs/STATUS.md')), 'unbounded cat');
  assert.ok(byId(r, 'PB026').some((f) => f.message.includes('Bash(git push:*)')));
  const json = JSON.stringify(r);
  assert.ok(!json.includes('ABCDEFGHIJ'), 'the Figma token never appears');
  assert.ok(json.includes('figd…'));
  assert.equal(r.settings.localAllowCount, 25);
  assert.ok(!('permissions' in r.settings.shared) && !('permissions' in r.settings.local), 'counts only');
});

test('pointers: over-broad trigger, broken, unshared, archive, placeholder', () => {
  const r = result('pointers');
  assert.deepEqual(byId(r, 'PB005').map((f) => f.line).sort(), [3, 7]);
  assert.deepEqual(byId(r, 'PB007').map((f) => [f.line, f.confidence]), [[5, 'high']]);
  assert.deepEqual(byId(r, 'PB008').map((f) => [f.line, f.severity]), [[6, 'high']]);
  const pb023 = byId(r, 'PB023');
  assert.deepEqual(pb023.map((f) => [f.line, f.confidence]), [[8, 'medium']], 'a hand-off directory is medium confidence');
  assert.deepEqual(byId(r, 'PB024').map((f) => f.line), [9]);
});

test('adr-standard: registry issues and a record without rejected alternatives', () => {
  const r = result('adr-standard');
  assert.deepEqual(byId(r, 'PB019').map((f) => f.line), [6, 7, 8]);
  assert.deepEqual(byId(r, 'PB025').map((f) => f.file), ['docs/adr/0002-hand-written-sql.md']);
});

test('adr-embedded: sections inside a large document are not checked for alternatives or a decisions view', () => {
  const r = result('adr-embedded');
  assert.ok(r.adr.records.length >= 10);
  assert.equal(byId(r, 'PB025').length, 0);
  assert.equal(byId(r, 'PB012').length, 0);
});

test('drift: stale framework claims', () => {
  const r = result('drift');
  assert.deepEqual(byId(r, 'PB014').map((f) => `${f.file}:${f.line}`).sort(), ['CLAUDE.md:3', 'api/CLAUDE.md:3']);
});

test('interop: a generated CLAUDE.md gets no content smells; the same text written by hand does', () => {
  // a placeholder and a broken pointer (text checks) and a data-file import (a startup check)
  const extra = '\nTBD: fill this in\nSee `docs/missing.md`.\n\n@config/data.json\n';
  const generated = materializeNoGit('interop');
  writeFileSync(join(generated, 'CLAUDE.md'), readFileSync(join(generated, 'CLAUDE.md'), 'utf8') + extra);
  mkdirSync(join(generated, 'config'));
  writeFileSync(join(generated, 'config', 'data.json'), '{"a": 1}\n');
  gitInit(generated);
  const r = run(generated);
  assert.deepEqual(r.interop.generated, ['CLAUDE.md']);
  assert.deepEqual(r.findings.filter((f) => f.file === 'CLAUDE.md'), []);

  const manual = makeRepo({ 'CLAUDE.md': `# Shared instructions\n${extra}`, 'config/data.json': '{"a": 1}\n' });
  const m = run(manual);
  for (const id of ['PB024', 'PB007', 'PB001']) assert.equal(byId(m, id).length, 1, `control: ${id} fires on a hand-written file`);
});

test('healthy-nonstandard: no critical or high finding, no decisions-view finding', () => {
  const r = result('healthy-nonstandard');
  assert.deepEqual(r.findings.filter((f) => f.severity === 'critical' || f.severity === 'high'), []);
  assert.equal(byId(r, 'PB012').length, 0);
  assert.equal(r.adr.decisionsView, 'doc/adr/README.md');
  assert.equal(byId(r, 'PB022').length, 0, 'the PostToolUse lint hook counts as an edit-time check');
});

test('empty: class S and at most PB022', () => {
  const r = result('empty');
  assert.equal(r.profile.class, 'S');
  assert.deepEqual(r.findings.filter((f) => f.id !== 'PB022'), []);
});

test('a keep verdict in .agent-setup.json removes the finding with that fingerprint', () => {
  const root = materializeBloated();
  const before = run(root);
  const pb009 = byId(before, 'PB009')[0];
  writeFileSync(join(root, '.agent-setup.json'), JSON.stringify({ verdicts: [{ fingerprint: pb009.fingerprint, decision: 'keep', reason: 'one style rule for all SFCs', by: 'test', date: '2026-12-19' }] }));
  const after = run(root);
  assert.equal(byId(after, 'PB009').length, 0);
  assert.ok(byId(after, 'PB006').length > 0, 'other findings stay');
});

test('scan writes nothing into the repository', () => {
  const root = materialize('pointers');
  const status = () => execFileSync('git', ['status', '--porcelain', '--ignored'], { cwd: root, encoding: 'utf8' });
  const before = status();
  run(root);
  assert.equal(status(), before);
});

test('scan JSON passes the structural check against schema/scan.schema.json', () => {
  const schema = JSON.parse(readFileSync(join(ROOT, 'schema', 'scan.schema.json'), 'utf8'));
  for (const [name, opts] of [['bloated'], ['settings', { runHooks: true }], ['pointers'], ['adr-standard'], ['healthy-nonstandard'], ['empty']]) {
    const r = JSON.parse(JSON.stringify(result(name, opts)));
    assert.deepEqual(check(schema, r, schema), [], name);
  }
});

test('start directories: the root plus every area; --start and --area narrow them', () => {
  const root = materializeBloated();
  assert.deepEqual(run(root).startDirs.map((d) => d.dir), ['.', 'api', 'web']);
  assert.deepEqual(run(root, { startDirs: ['web'] }).startDirs.map((d) => d.dir), ['web']);
  const area = run(root, { area: 'api' });
  assert.equal(area.area, 'api');
  assert.ok(area.findings.every((f) => f.file === null || f.file.startsWith('api/') || area.startDirs[0].startup.some((s) => s.path === f.file)));
  const web = run(root).startDirs.find((d) => d.dir === 'web');
  assert.ok(web.budget.over && web.budget.label === 'estimated');
});

test('config.ignore removes paths from the scan: globs and directory prefixes', () => {
  const files = { 'CLAUDE.md': '# X\n', 'tests/fixtures/a/CLAUDE.md': 'TBD\nSee `missing.md`.\n', 'samples/CLAUDE.md': 'TODO\n' };
  assert.ok(run(makeRepo(files)).findings.some((f) => f.file.startsWith('tests/fixtures/')), 'control');
  const r = run(makeRepo({ ...files, '.agent-setup.json': JSON.stringify({ ignore: ['tests/fixtures/', 'samples/**'] }) }));
  assert.deepEqual(r.findings, []);
  assert.deepEqual(r.startDirs.map((d) => d.dir), ['.']);
});

// --- precision rules (R17, R18) ------------------------------------------------------

test('PB023: a dated file outside an archive directory is low confidence; a line that calls it history is skipped', () => {
  const root = makeRepo({
    'CLAUDE.md': '# X\n\nPlan: see `docs/2026-01-05-plan.md`.\nBackground (superseded): `archive/old.md`.\n',
    'docs/2026-01-05-plan.md': 'plan',
    'archive/old.md': 'old',
  });
  const pb023 = byId(run(root), 'PB023');
  assert.deepEqual(pb023.map((f) => [f.line, f.confidence]), [[3, 'low']]);
});

test('PB024: only a placeholder that starts the line, follows a list marker or a colon, or is the whole line', () => {
  const root = makeRepo({
    'CLAUDE.md': ['# X', 'TODO', '- TBD', 'Deploy: TODO', 'We never leave a TODO in merged code.', '- [ ] TODO write tests', 'Use `TODO` markers sparingly.'].join('\n'),
  });
  assert.deepEqual(byId(run(root), 'PB024').map((f) => f.line), [2, 3, 4, 6]);
});

test('PB007 and PB008: bare names are low confidence, build output is not an unshared pointer', () => {
  const root = makeRepo({ 'CLAUDE.md': '# X\n\nSee [notes](NOTES.md).\nBundle: `dist/app.js`.\nScratch: `tmp/scratch.md`.\n', '.gitignore': 'dist/\ntmp/\n' });
  // build output and a scratch file exist on disk but are gitignored
  for (const rel of ['dist/app.js', 'tmp/scratch.md']) {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), 'x');
  }
  const r = run(root);
  assert.deepEqual(byId(r, 'PB007').map((f) => [f.line, f.confidence]), [[3, 'low']]);
  assert.deepEqual(byId(r, 'PB008').map((f) => f.line), [5], 'dist/app.js is build output, tmp/scratch.md is not');
});

test('PB025 applies to ADR files only; PB012 needs three records and no index', () => {
  const adr = (n) => `# ${n}. Decision ${n}\n\n## Status\n\nAccepted\n\n## Decision\n\nDo it.\n`;
  const root = makeRepo({ 'docs/adr/0001-a.md': adr(1), 'docs/adr/0002-b.md': adr(2), 'docs/adr/0003-c.md': adr(3), 'CLAUDE.md': '# X\n' });
  const r = run(root);
  assert.equal(byId(r, 'PB012').length, 1);
  assert.equal(byId(r, 'PB025').length, 3);
  const indexed = makeRepo({ 'docs/adr/0001-a.md': adr(1), 'docs/adr/0002-b.md': adr(2), 'docs/adr/0003-c.md': adr(3), 'docs/adr/README.md': '- ADR-1\n- ADR-2\n- ADR-3\n' });
  assert.equal(byId(run(indexed), 'PB012').length, 0);
});

test('PB018: over budget by less than 20% is medium, by more is high', () => {
  const big = (chars) => `# X\n\n${'word '.repeat(Math.ceil(chars / 5))}\n`;
  // class S budget 2,000 tokens ≈ 7,000 chars of ASCII
  assert.equal(byId(run(makeRepo({ 'CLAUDE.md': big(7700) })), 'PB018')[0].severity, 'medium');
  assert.equal(byId(run(makeRepo({ 'CLAUDE.md': big(10000) })), 'PB018')[0].severity, 'high');
  assert.equal(byId(run(makeRepo({ 'CLAUDE.md': big(6000) })), 'PB018').length, 0);
});

test('PB022: a lint config without an edit hook; nothing for a repository without instructions', () => {
  assert.equal(byId(run(makeRepo({ 'CLAUDE.md': '# X\n', '.prettierrc': '{}' })), 'PB022').length, 1);
  assert.equal(byId(run(makeRepo({ '.prettierrc': '{}', 'README.md': 'x' })), 'PB022').length, 0);
});

test('secrets in instruction files are reported masked and never quoted raw; a placeholder is low confidence', () => {
  const token = `ghp_${'A1'.repeat(18)}`;
  const fake = `sk-${'x'.repeat(24)}`;
  const r = run(makeRepo({ 'CLAUDE.md': `# X\n\nUse token ${token} for the API.\nSet OPENAI_KEY=${fake} in your shell.\n` }));
  assert.deepEqual(byId(r, 'PB015').map((f) => [f.file, f.line, f.confidence]), [['CLAUDE.md', 3, 'high'], ['CLAUDE.md', 4, 'low']]);
  assert.ok(!JSON.stringify(r).includes(token));
});

test('personal layer: the auto-memory folder name (an absolute path) is hidden in the result', () => {
  const root = makeRepo({ 'CLAUDE.md': '# X\n' });
  const home = tempDir('agent-setup-home-');
  const slug = realpathSync(root).replace(/[^A-Za-z0-9]/g, '-');
  mkdirSync(join(home, '.claude', 'projects', slug, 'memory'), { recursive: true });
  writeFileSync(join(home, '.claude', 'projects', slug, 'memory', 'MEMORY.md'), '# Memory\n');
  const r = scan(root, { home });
  assert.deepEqual(r.personal.map((f) => f.path), ['~/.claude/projects/<project>/memory/MEMORY.md']);
  assert.ok(!JSON.stringify(r).includes(slug));
});

// --- explain --------------------------------------------------------------------

test('explain: touching web/src/a.vue loads the nested web/CLAUDE.md and the path rule style.md', () => {
  const root = materializeBloated();
  const r = explain(root, 'web/src/a.vue', { home: HOME });
  assert.equal(r.kind, 'file');
  assert.deepEqual(r.entries.map((e) => [e.path, e.reason]), [['web/CLAUDE.md', 'nested'], ['.claude/rules/style.md', 'path-rule']]);
  assert.deepEqual(r.entries.map((e) => e.order), [1, 2]);
});

test('explain: a directory lists its startup set first, then what first touches add', () => {
  const root = materializeBloated();
  const r = explain(root, '.', { home: HOME });
  assert.equal(r.kind, 'dir');
  assert.equal(r.entries[0].path, 'CLAUDE.md');
  assert.equal(r.entries[0].reason, 'ancestor');
  const nested = r.entries.findIndex((e) => e.reason === 'nested');
  assert.ok(nested > r.entries.findIndex((e) => e.path === 'docs/registry.yaml'));
  assert.ok(r.entries.some((e) => e.path === '.claude/rules/broken.md' && /does not parse/.test(e.via)));
  assert.deepEqual(explain(root, 'web', { home: HOME }).entries[1], { order: 2, path: 'web/CLAUDE.md', reason: 'ancestor', chars: 160000, tokens: 45715, status: 'ok', via: 'session start' });
});

// --- docs -----------------------------------------------------------------------

test('docs/semantics.md has a section for every PB0xx id, at the catalog docRef anchor', () => {
  const doc = readFileSync(join(ROOT, 'docs', 'semantics.md'), 'utf8');
  for (const c of CATALOG.filter((x) => x.kind === 'det')) {
    assert.ok(doc.includes(`\n## ${c.id} ${c.name}\n`), `${c.id} section`);
    assert.equal(c.docRef, `#${c.id.toLowerCase()}-${c.name}`);
  }
  assert.ok(doc.includes('\n## Model-judged smells\n'));
});

test('gen-smells-doc --check exits 0', () => {
  const res = spawnSync(process.execPath, [join(ROOT, 'tools', 'gen-smells-doc.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
});

// --- CLI ------------------------------------------------------------------------

test('CLI: version, scan --out, explain, usage errors', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(cli(['version']).stdout.trim(), pkg.version);

  const root = materialize('pointers');
  const out = join(tempDir('agent-setup-out-'), 'nested', 'scan.json');
  const s = cli(['scan', root, '--out', out, '--home', HOME]);
  assert.equal(s.status, 0, s.stderr);
  assert.match(s.stdout, /wrote .*scan\.json: \d+ findings/);
  const json = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(json.schemaVersion, 1);
  assert.equal(json.tool.name, 'agent-setup');

  const e = cli(['explain', 'web/src/a.vue', '--root', materializeBloated(), '--home', HOME]);
  assert.equal(e.status, 0, e.stderr);
  assert.match(e.stdout, /web\/CLAUDE\.md/);
  assert.match(e.stdout, /\.claude\/rules\/style\.md/);
  assert.match(e.stdout, /estimated/);

  assert.equal(cli(['frobnicate']).status, 2);
  assert.equal(cli(['scan', '--bogus']).status, 2);
  assert.equal(cli(['scan', join(root, 'nope')]).status, 2);
  assert.equal(cli([]).status, 0, 'no command: usage until Task 11 adds the HTML default');
});

test('CLI: runs through a symlink, as npm installs it in node_modules/.bin', { skip: process.platform === 'win32' && 'npm uses cmd shims on Windows' }, () => {
  const link = join(tempDir('agent-setup-bin-'), 'agent-setup');
  symlinkSync(CLI, link);
  const r = spawnSync(process.execPath, [link, 'version'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^\d+\.\d+\.\d+\n$/);
});

test('CLI: an invalid .agent-setup.json is reported with its reason and exit code 2', () => {
  const bad = makeRepo({ '.agent-setup.json': '{"budgets": {"S": "big"}}' }, { git: false });
  const r = cli(['scan', bad, '--home', HOME]);
  assert.equal(r.status, 2);
  assert.equal(r.stderr.trim(), 'agent-setup: invalid .agent-setup.json: budgets.S must be a positive number, got string');
  const broken = makeRepo({ '.agent-setup.json': '{oops' }, { git: false });
  assert.match(cli(['scan', broken, '--home', HOME]).stderr, /^agent-setup: invalid \.agent-setup\.json: invalid JSON/);
  for (const [text, reason] of [
    ['{"lazyCharWarn": "x"}', 'lazyCharWarn must be a positive number'],
    ['{"locales": "en"}', 'locales must be an array'],
    ['{"verdicts": [{"decision": "keep"}]}', 'verdicts[0].fingerprint must be a string'],
    ['{"checks": {"PB003": "loud"}}', 'checks.PB003 must be "off", "warn" or "enforce"'],
    ['{"facts": {"grepTriggersPathRules": "no"}}', 'facts.grepTriggersPathRules must be true or false'],
  ]) {
    const dir = makeRepo({ '.agent-setup.json': text }, { git: false });
    assert.match(cli(['scan', dir, '--home', HOME]).stderr, new RegExp(reason.replace(/[[\].*+?^${}()|\\"]/g, '\\$&')), text);
  }
});
