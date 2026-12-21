import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOG } from '../src/catalog.mjs';
import { fingerprint } from '../src/findings.mjs';
import { scan } from '../src/scan.mjs';
import { explain } from '../src/explain.mjs';
import { redactSecrets, redactSecretsStrict } from '../src/settings.mjs';
import { gitInit, makeRepo, materialize, materializeBloated, materializeNoGit, ROOT, tempDir } from './helpers.mjs';

const HOME = tempDir('agent-setup-home-'); // empty: the real ~/.claude never leaks into a test
const run = (root, opts = {}) => scan(root, { home: HOME, ...opts });
const byId = (r, id) => r.findings.filter((f) => f.id === id);
const ids = (r) => new Set(r.findings.map((f) => f.id));
const CLI = join(ROOT, 'cli', 'agent-setup.mjs');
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
  assert.equal(CATALOG.filter((c) => c.kind === 'det').length, 30);
  assert.equal(CATALOG.filter((c) => c.kind === 'llm').length, 13);
});

test('fingerprint: 12 hex digits of id, file and identity key', () => {
  const a = fingerprint('PB007', 'CLAUDE.md', 'docs/a.md');
  assert.match(a, /^[0-9a-f]{12}$/);
  assert.equal(a, fingerprint('PB007', 'CLAUDE.md', 'docs/a.md'));
  assert.notEqual(a, fingerprint('PB007', 'CLAUDE.md', 'docs/b.md'));
  assert.notEqual(a, fingerprint('PB007', 'web/CLAUDE.md', 'docs/a.md'));
});

test('fingerprints survive edits that move lines and change numbers', () => {
  const text = '# X\n\nSee `docs/missing.md`.\nTBD: notes\n';
  const before = run(makeRepo({ 'CLAUDE.md': text }));
  const after = run(makeRepo({ 'CLAUDE.md': `# X\n\nIntro line one.\nIntro line two.\n${text.slice(4)}` }));
  const fp = (r) => r.findings.map((f) => `${f.id}:${f.fingerprint}`).sort();
  assert.notDeepEqual(before.findings.map((f) => f.line), after.findings.map((f) => f.line));
  assert.deepEqual(fp(after), fp(before));
});

test('fingerprints tell apart two registry rows with the same issue and two secrets in one file', () => {
  const root = makeRepo({
    'docs/rules/INDEX.md': '| ID | Rule | Enforced by |\n|---|---|---|\n| R-001 | A | `guard:x` |\n| R-002 | B | `guard:x` |\n',
    'CLAUDE.md': `# X\n\nA: ghp_${'A1'.repeat(18)}\nB: ghp_${'B2'.repeat(18)}\n`,
  });
  const r = run(root);
  const pb019 = byId(r, 'PB019');
  const pb015 = byId(r, 'PB015');
  assert.equal(pb019.length, 2);
  assert.equal(pb015.length, 2);
  assert.notEqual(pb019[0].fingerprint, pb019[1].fingerprint);
  assert.notEqual(pb015[0].fingerprint, pb015[1].fingerprint);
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

test('long-claude-md: a root CLAUDE.md over 200 lines is context bloat (PB002)', () => {
  const r = result('long-claude-md');
  const pb002 = byId(r, 'PB002');
  assert.deepEqual(pb002.map((f) => [f.file, f.severity]), [['CLAUDE.md', 'medium']]);
  assert.match(pb002[0].message, /CLAUDE\.md has 236 lines/);
  assert.match(pb002[0].evidence, /loaded at session start/);
});

test('PB002 also fires for a lazy nested CLAUDE.md under 200 lines but over 30,000 chars (sessions start at the root)', () => {
  const nested = `# Web\n\n${`- ${'Keep every web component small, typed and covered by a test. '.repeat(4)}\n`.repeat(150)}`;
  assert.ok(nested.length > 30000 && nested.length < 40000);
  const r = run(makeRepo({ 'CLAUDE.md': '# X\n', 'web/CLAUDE.md': nested, 'web/a.ts': 'x\n' }), { startDirs: [''] });
  const pb002 = byId(r, 'PB002');
  assert.deepEqual(pb002.map((f) => f.file), ['web/CLAUDE.md']);
  assert.match(pb002[0].message, /the first time the agent touches its area/);
});

test('adr-inconsistent: a missing status, a dangling "superseded by" and an unknown status (PB013)', () => {
  const r = result('adr-inconsistent');
  const pb013 = byId(r, 'PB013').map((f) => [f.file, f.message]);
  assert.equal(pb013.length, 3);
  assert.match(pb013.find(([file]) => file.endsWith('0002-retry-policy.md'))[1], /has no status/);
  assert.match(pb013.find(([file]) => file.endsWith('0003-job-ids.md'))[1], /superseded by 0009, but no record has that number/);
  assert.match(pb013.find(([file]) => file.endsWith('0004-dead-letters.md'))[1], /not one of proposed, accepted/);
  assert.equal(byId(r, 'PB012').length, 0, 'the README lists the records');
});

test('PB021: an untouched /init CLAUDE.md with one commit and 20 later commits is a fossil; with 19 it is not', () => {
  const header = '# CLAUDE.md\n\nThis file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.\n\n## Commands\n\n- npm test\n';
  const fossil = (later) => {
    const root = tempDir('agent-setup-fossil-');
    const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'ignore' });
    git('init', '-q');
    writeFileSync(join(root, 'CLAUDE.md'), header);
    git('add', 'CLAUDE.md');
    git('commit', '-q', '-m', 'init');
    for (let i = 1; i <= later; i++) {
      writeFileSync(join(root, 'work.txt'), `change ${i}\n`);
      git('add', 'work.txt');
      git('commit', '-q', '-m', `work ${i}`);
    }
    return run(root);
  };
  const pb021 = byId(fossil(20), 'PB021');
  assert.deepEqual(pb021.map((f) => [f.file, f.line, f.severity]), [['CLAUDE.md', 3, 'low']]);
  assert.match(pb021[0].message, /20 commits came after it/);
  assert.deepEqual(byId(fossil(19), 'PB021'), []);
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
  assert.ok(area.findings.every((f) => f.file !== null && f.file.startsWith('api/')));
  const web = run(root).startDirs.find((d) => d.dir === 'web');
  assert.ok(web.budget.over && web.budget.label === 'estimated');
});

test('--area keeps only findings on files under the area; ancestor files stay with the root', () => {
  const root = materializeBloated();
  const full = run(root);
  assert.ok(full.findings.some((f) => f.file === 'CLAUDE.md'), 'control: the root file has findings');
  const web = run(root, { area: 'web' });
  assert.ok(web.findings.length > 0);
  assert.ok(web.findings.every((f) => f.file !== null && f.file.startsWith('web/')), web.findings.map((f) => f.file).join(', '));
  assert.ok(web.findings.some((f) => f.id === 'PB018'), 'the area keeps its own budget finding');
  assert.ok(web.candidates.every((c) => c.file.startsWith('web/')));
});

test('config.ignore removes paths from the scan: globs and directory prefixes', () => {
  const files = { 'CLAUDE.md': '# X\n', 'tests/fixtures/a/CLAUDE.md': 'TBD\nSee `missing.md`.\n', 'samples/CLAUDE.md': 'TODO\n' };
  assert.ok(run(makeRepo(files)).findings.some((f) => f.file.startsWith('tests/fixtures/')), 'control');
  const r = run(makeRepo({ ...files, '.agent-setup.json': JSON.stringify({ ignore: ['tests/fixtures/', 'samples/**'] }) }));
  assert.deepEqual(r.findings, []);
  assert.deepEqual(r.startDirs.map((d) => d.dir), ['.']);
});

test('settings and hooks are read per start directory, as Claude Code does', () => {
  const hooks = (h) => JSON.stringify({ hooks: h });
  const root = makeRepo({
    'CLAUDE.md': '# Root\n',
    '.prettierrc': '{}',
    'web/CLAUDE.md': '# Web\n',
    'web/STATUS.md': 'ok\n',
    'web/.claude/settings.json': hooks({
      PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'npm run lint' }] }],
      SessionStart: [{ hooks: [{ type: 'command', command: 'cat STATUS.md' }, { type: 'command', command: `node -e "process.stdout.write('x'.repeat(3000))"` }] }],
    }),
  });
  const r = run(root, { runHooks: true });
  assert.ok(r.hooks.every((h) => h.startDir === 'web' && h.file === 'web/.claude/settings.json'));
  assert.deepEqual(r.settings.byStartDir.map((s) => s.dir), ['.', 'web']);
  const pb020 = byId(r, 'PB020');
  assert.ok(pb020.some((f) => f.file === 'web/.claude/settings.json' && /cat STATUS\.md/.test(f.message) && /started in web/.test(f.message)));
  assert.ok(pb020.some((f) => f.label === 'measured' && /started in web/.test(f.message)), 'the hook ran with web as its start directory');
  assert.deepEqual(byId(r, 'PB022').map((f) => f.message.includes('sessions started at the repository root have no')), [true], 'only the root lacks an edit hook');

});

test('PB022 is one finding per repository naming every start directory without an edit hook (R19)', () => {
  const root = makeRepo({
    'CLAUDE.md': '# Root\n',
    '.prettierrc': '{}',
    'web/CLAUDE.md': '# Web\n',
    'api/CLAUDE.md': '# Api\n',
  });
  const pb022 = byId(run(root), 'PB022');
  assert.equal(pb022.length, 1);
  assert.equal(pb022[0].file, 'CLAUDE.md');
  assert.match(pb022[0].message, /sessions started at the repository root, in api and in web have no/);
  assert.match(pb022[0].evidence, /\.claude\/settings\.json: absent; api\/\.claude\/settings\.json: absent; web\/\.claude\/settings\.json: absent/);
  const both = byId(run(makeRepo({ 'CLAUDE.md': '# Root\n', '.prettierrc': '{}', 'web/CLAUDE.md': '# Web\n' })), 'PB022');
  assert.match(both[0].message, /sessions started at the repository root and in web have no/);
});

test('PB022 leaves a root edit hook that subdirectories lack to PB027 (one report per gap)', () => {
  const hook = { PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'npm run lint' }] }] };
  const root = makeRepo({
    'CLAUDE.md': '# Root\n',
    '.prettierrc': '{}',
    'web/CLAUDE.md': '# Web\n',
    'api/CLAUDE.md': '# Api\n',
    '.claude/settings.json': JSON.stringify({ hooks: hook }),
  });
  const r = run(root);
  assert.equal(byId(r, 'PB022').length, 0);
  assert.deepEqual(byId(r, 'PB027').map((f) => f.message.match(/started in (\S+)/)[1]).sort(), ['api', 'web']);
});

test('PB008: Claude Code personal files are not reported; untracked is high confidence, gitignored low', () => {
  const root = makeRepo({
    'CLAUDE.md': '# X\n\nPut overrides in `CLAUDE.local.md` and `.claude/settings.local.json`.\nNotes: `notes/draft.md`.\nLocal: `private/keys.md`.\nApp: `web/CLAUDE.local.md`.\n',
    '.gitignore': 'private/\nCLAUDE.local.md\n.claude/settings.local.json\n',
  });
  for (const rel of ['CLAUDE.local.md', '.claude/settings.local.json', 'notes/draft.md', 'private/keys.md']) {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), 'x');
  }
  const r = run(root);
  assert.deepEqual(byId(r, 'PB008').map((f) => [f.line, f.confidence]), [[4, 'high'], [5, 'low']]);
  assert.deepEqual(byId(r, 'PB007'), [], 'a missing web/CLAUDE.local.md is not a broken pointer');
});

test('PB015 outside git does not claim that git tracks the file', () => {
  const r = run(makeRepo({ 'CLAUDE.md': `# X\n\nkey ghp_${'C3'.repeat(18)}\n` }, { git: false }));
  assert.equal(r.facts.git, false);
  const [f] = byId(r, 'PB015');
  assert.doesNotMatch(f.message, /git tracks/);
  assert.match(f.message, /anyone with a copy/);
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

test('PB024: a whole-line placeholder, a placeholder label, or a placeholder ending a line after a colon', () => {
  const lines = [
    '# X',
    'TODO', // 2: whole line
    '- TBD', // 3: whole list item
    'Deploy: TODO', // 4: after a colon, ends the line
    'TBD: deployment notes', // 5: a label
    'Release notes: TODO.', // 6: punctuation only after it
    'We never leave a TODO in merged code.', // prose
    '- [ ] TODO write tests', // prose after it
    'Release notes: TODO after v2.', // prose after it
    'TODO comments need a ticket link.', // a rule about placeholders
    'Use `TODO` markers sparingly.', // inline code
  ];
  assert.deepEqual(byId(run(makeRepo({ 'CLAUDE.md': lines.join('\n') })), 'PB024').map((f) => f.line), [2, 3, 4, 5, 6]);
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

test('no raw secret anywhere in the result: pointer line, registry row, ADR title, config overlap candidate', () => {
  const token = `ghp_${'Q7'.repeat(18)}`;
  const root = makeRepo({
    'CLAUDE.md': `# X\n\n- Deploy: \`scripts/deploy.sh\` with ${token}\n- Use 2-space indentation ${token}\n`,
    'scripts/deploy.sh': 'echo deploy\n',
    '.editorconfig': 'root = true\n[*]\nindent_size = 2\n',
    'docs/rules/INDEX.md': `| ID | Rule | Enforced by |\n|---|---|---|\n| R-1 ${token} | Rule | \`guard:${token}\` |\n`,
    'docs/adr/0001-a.md': `# 1. Use ${token}\n\n## Status\n\nAccepted\n`,
  });
  const r = run(root);
  assert.ok(r.candidates.length > 0 && r.registry.rows.length === 1 && r.adr.records.length === 1, 'the token sits in every part');
  const json = JSON.stringify(r);
  assert.ok(!json.includes(token), 'raw token in the result');
  assert.ok(!json.includes(token.slice(4)), 'token body in the result');
});

test('a token cut by the 160-char quote limit is still redacted, in findings and candidates', () => {
  const body = 'R5'.repeat(18);
  const token = `ghp_${body}`;
  const pad = 'z'.repeat(104);
  const root = makeRepo({
    // the token starts near char 125 of each line, so a cut at 157 chars would split it
    'CLAUDE.md': `# X\n\nSee \`docs/missing.md\` ${pad} ${token}\nNotes \`docs/notes.md\` ${pad} ${token}\n`,
    'docs/notes.md': 'n\n',
  });
  const r = run(root);
  assert.ok(byId(r, 'PB007').length === 1 && r.candidates.some((c) => c.id === 'PB108'), 'both lines are quoted');
  const json = JSON.stringify(r);
  for (let i = 0; i + 12 <= body.length; i++) assert.ok(!json.includes(body.slice(i, i + 12)), `fragment ${body.slice(i, i + 12)}`);
});

test('redactSecretsStrict masks a cut token fragment that the full patterns miss', () => {
  const cut = `ghp_${'K9'.repeat(7)}`; // 14 body chars: shorter than a full GitHub token
  assert.equal(redactSecrets(cut), cut);
  assert.equal(redactSecretsStrict(`x ${cut} y`), 'x ghp_… y');
  assert.equal(redactSecretsStrict('task-force-alignment-notes'), 'task-force-alignment-notes', 'sk- inside a word is not a prefix');
});

test('PB024: identical placeholder lines in one file have different fingerprints', () => {
  const r = run(makeRepo({ 'CLAUDE.md': '# X\n\nTBD\n\nTBD\n' }));
  const fps = byId(r, 'PB024').map((f) => f.fingerprint);
  assert.equal(fps.length, 2);
  assert.notEqual(fps[0], fps[1]);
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
  assert.deepEqual(explain(root, 'web', { home: HOME }).entries[1], { order: 2, path: 'web/CLAUDE.md', reason: 'ancestor', chars: 160000, tokens: 45715, status: 'ok', via: 'session start', phase: 'start' });
  assert.deepEqual([...new Set(r.entries.map((e) => e.phase))], ['start', 'touch']);
});

test('explain: a lazily loaded file over the limit shows what is delivered, status truncated', () => {
  const r = explain(materializeBloated(), 'web/src/a.vue', { home: HOME });
  const web = r.entries.find((e) => e.path === 'web/CLAUDE.md');
  assert.equal(web.status, 'truncated');
  assert.equal(web.cutLine, 3000);
  assert.equal(web.fullChars, 160000);
  assert.ok(web.chars > 149000 && web.chars <= 150000, String(web.chars));
  assert.ok(web.tokens < 45715);
  assert.match(web.via, /cut after line 3000/);
});

test('CLI explain <dir> prints the startup total and the first-touch total', () => {
  const out = cli(['explain', '.', '--root', materializeBloated(), '--home', HOME]).stdout;
  assert.match(out, /At session start: 2,760 tokens\. On first touch of areas and rules, up to: [\d,]+ tokens more/);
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

test('CLI: paths lists the shipped files a skill copies, every one exists and is in the npm package', () => {
  const r = cli(['paths'], { cwd: tempDir('agent-setup-paths-') });
  assert.equal(r.status, 0, r.stderr);
  const p = JSON.parse(r.stdout);
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(realpathSync(p.root), realpathSync(ROOT));
  const files = [p.check, ...Object.values(p.ci), ...Object.values(p.schema)];
  assert.equal(files.length, 7);
  for (const f of files) {
    assert.ok(readFileSync(f, 'utf8').length > 0, f);
    const top = f.slice(p.root.length + 1).split(/[\\/]/)[0];
    assert.ok(pkg.files.includes(top), `${top} is shipped in package.json files`);
  }
  assert.match(readFileSync(p.check, 'utf8'), /^#!|agent-setup/);
});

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
  assert.equal(cli(['--help']).status, 0); // no command writes the HTML report: tests/html-report.test.mjs runs it in temp dirs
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
    ['{"verdicts": [{"decision": "keep"}]}', 'verdicts[0] needs a fingerprint, or smell and paths'],
    ['{"verdicts": [{"fingerprint": 7, "decision": "keep"}]}', 'verdicts[0].fingerprint must be a string'],
    ['{"checks": {"PB003": "loud"}}', 'checks.PB003 must be "off", "warn" or "enforce"'],
    ['{"facts": {"grepTriggersPathRules": "no"}}', 'facts.grepTriggersPathRules must be true or false'],
  ]) {
    const dir = makeRepo({ '.agent-setup.json': text }, { git: false });
    assert.match(cli(['scan', dir, '--home', HOME]).stderr, new RegExp(reason.replace(/[[\].*+?^${}()|\\"]/g, '\\$&')), text);
  }
});

test('PB004: a late safety rule is low in a lazily loaded file near the cap and not reported in a startup file', () => {
  // 1,500 lines of 54 chars ≈ 81,000 chars: over half of the default 150,000-char cap.
  const long = (tail, n = 1500) => `# Notes\n\n${Array.from({ length: n }, (_, i) => `- Note ${String(i).padStart(4, '0')}: keep the build green and the logs quiet.`).join('\n')}\n${tail}\n`;
  const late = '- Never run `terraform apply` against prod.';
  const startup = run(makeRepo({ 'CLAUDE.md': long(late), 'src/a.js': 'x\n' }));
  assert.equal(byId(startup, 'PB004').length, 0);
  const lazy = run(makeRepo({ 'CLAUDE.md': '# X\n', 'api/CLAUDE.md': long(late), 'api/a.js': 'x\n' }));
  const found = byId(lazy, 'PB004');
  assert.equal(found.length, 1);
  assert.equal(found[0].file, 'api/CLAUDE.md');
  assert.equal(found[0].severity, 'low');
  const rule = run(makeRepo({ 'CLAUDE.md': '# X\n', '.claude/rules/infra.md': `---\npaths:\n  - "infra/**"\n---\n${long(late)}`, 'infra/main.tf': 'x\n' }));
  assert.equal(byId(rule, 'PB004').length, 1);
});

test('PB004: a lazy file far from the cap is not reported', () => {
  const short = `# Notes\n\n${Array.from({ length: 300 }, (_, i) => `- Note ${i}: keep the build green.`).join('\n')}\n- Never run \`terraform apply\` against prod.\n`;
  assert.equal(byId(run(makeRepo({ 'CLAUDE.md': '# X\n', 'api/CLAUDE.md': short, 'api/a.js': 'x\n' })), 'PB004').length, 0);
});

test('PB004: a rule whose frontmatter does not parse loads at start, so it is not reported', () => {
  // 1,500 lines ≈ 81,000 chars: past half of the cap, so only the parse-error exclusion keeps PB004 away.
  const body = `${Array.from({ length: 1500 }, (_, i) => `- Note ${String(i).padStart(4, '0')}: keep the build green and the logs quiet.`).join('\n')}\n- Never run \`terraform apply\` against prod.\n`;
  const r = run(makeRepo({ 'CLAUDE.md': '# X\n', '.claude/rules/infra.md': `---\npaths: [unclosed\n---\n${body}`, 'infra/main.tf': 'x\n' }));
  assert.equal(byId(r, 'PB010').length, 1);
  assert.equal(byId(r, 'PB004').length, 0);
});

// A lazy file of exactly `chars` characters (as injected), over 200 lines, with a safety rule in its last 30%.
function lateSafetyFile(chars, { comment = '' } = {}) {
  const tail = '- Never run `terraform apply` against prod.\n';
  const lines = Array.from({ length: 400 }, (_, i) => `- Note ${String(i).padStart(3, '0')}: keep the build green.`);
  const head = `# Notes\n${comment}`;
  const fixed = head.length - comment.length + lines.join('\n').length + 1 + tail.length;
  const pad = chars - fixed - 1; // one more newline after the padding line
  assert.ok(pad > 0, 'file too small for the fixture');
  return `${head}${'x'.repeat(pad)}\n${lines.join('\n')}\n${tail}`;
}

test('PB004: the near-cap threshold is half of the configured limit, measured on the injected text', () => {
  const at = (chars, opts) => byId(run(makeRepo({ 'CLAUDE.md': '# X\n', 'api/CLAUDE.md': lateSafetyFile(chars, opts), 'api/a.js': 'x\n' })), 'PB004').length;
  assert.equal(at(75000), 1, 'exactly half of 150,000 is reported');
  assert.equal(at(74999), 0, 'just under half is not');
  // An HTML comment is stripped before injection, so it does not count: 70,000 injected chars, about 80,000 on disk.
  assert.equal(at(70000, { comment: `<!--\n${'c'.repeat(10000)}\n-->\n` }), 0);
});

test('PB004: the threshold follows the configured truncationLimit', () => {
  const config = JSON.stringify({ contextWindow: 200000, truncationLimit: 100000 });
  const at = (chars) => byId(run(makeRepo({ '.agent-setup.json': config, 'CLAUDE.md': '# X\n', 'api/CLAUDE.md': lateSafetyFile(chars), 'api/a.js': 'x\n' })), 'PB004').length;
  assert.equal(at(45000), 0, 'under half of the configured 100,000');
  assert.equal(at(55000), 1);
});

test('scan --home <empty dir> reads no personal layer: no personal entries, no personal tokens', () => {
  const root = makeRepo({ 'CLAUDE.md': '# X\n' });
  const home = tempDir('agent-setup-home-');
  mkdirSync(join(home, '.claude', 'rules'), { recursive: true });
  writeFileSync(join(home, '.claude', 'CLAUDE.md'), '# Personal\n');
  writeFileSync(join(home, '.claude', 'rules', 'mine.md'), '# Mine\n');
  const withHome = JSON.parse(cli(['scan', root, '--home', home]).stdout);
  assert.equal(withHome.personal.length, 2);
  const empty = tempDir('agent-setup-empty-home-');
  const res = cli(['scan', root, '--home', empty]);
  assert.equal(res.status, 0, res.stderr);
  const r = JSON.parse(res.stdout);
  assert.deepEqual(r.personal, []);
  assert.ok(r.startDirs.every((d) => d.startup.every((f) => !f.personal || f.status !== 'ok')));
});

test('CLI: --start, --area and the explain target outside the root are usage errors (exit 2)', () => {
  const root = makeRepo({ 'CLAUDE.md': '# X\n', 'app/CLAUDE.md': '# App\n' }, { git: false });
  const outside = tempDir('agent-setup-outside-');
  for (const args of [
    ['scan', root, '--start', '..'],
    ['scan', root, '--start', 'app', '--start', '../..'],
    ['scan', root, '--start', outside],
    ['scan', root, '--area', '../x'],
    ['explain', '..', '--root', root],
    ['explain', outside, '--root', root],
    ['explain', 'app', '--root', root, '--start', '..'],
  ]) {
    const r = cli([...args, '--home', HOME]);
    assert.equal(r.status, 2, `${args.slice(1).join(' ')}: ${r.stderr}`);
    assert.match(r.stderr, /outside the root/, args.join(' '));
    assert.equal(r.stdout, '');
  }
  assert.equal(cli(['scan', root, '--start', 'app', '--home', HOME]).status, 0);
  assert.equal(cli(['scan', root, '--start', join(root, 'app'), '--home', HOME]).status, 0, 'an absolute path inside the root is fine');
  assert.equal(cli(['explain', 'app', '--root', root, '--home', HOME]).status, 0);
});
