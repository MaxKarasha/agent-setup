// 0.4.0: less noise on large repositories (PB018 attribution, template folders, PB108 tables, glob verdicts, PB002
// for lazy files, the next maturity level). Every repository here is synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scan } from '../src/scan.mjs';
import { makeRepo, tempDir } from './helpers.mjs';

const HOME = tempDir('agent-setup-home-');
const run = (root, opts = {}) => scan(root, { home: HOME, ...opts });
const ids = (r, id) => r.findings.filter((f) => f.id === id);
/** A CLAUDE.md of about `tokens` estimated tokens (3.5 Latin chars per token), in 100-char lines. */
const sized = (title, tokens) => `# ${title}\n\n${Array.from({ length: Math.ceil((tokens * 3.5) / 100) }, (_, i) => `Line ${String(i).padStart(4, '0')} ${'x'.repeat(89)}`).join('\n')}\n`;
const XL = JSON.stringify({ registries: [{ path: 'registry.yaml' }] }); // class XL: budget 6,000

/** svc/ is over by itself; svc/a and svc/b only add a little on top; svc/big is over by its own file. */
const budgetRepo = (extra = {}) => makeRepo({
  '.agent-setup.json': XL,
  'CLAUDE.md': '# Root\n\nShort.\n',
  'svc/CLAUDE.md': sized('Service', 8000),
  'svc/a/CLAUDE.md': '# A\n\nShort.\n',
  'svc/b/CLAUDE.md': '# B\n\nShort.\n',
  'svc/big/CLAUDE.md': sized('Big', 7000),
  ...extra,
});

test('PB018: one finding on the start directory whose own files cause the overrun, naming the directories below', () => {
  const r = run(budgetRepo());
  const found = ids(r, 'PB018');
  assert.deepEqual(found.map((f) => f.file).sort(), ['svc/CLAUDE.md', 'svc/big/CLAUDE.md']);
  const svc = found.find((f) => f.file === 'svc/CLAUDE.md');
  assert.match(svc.message, /also load in 2 start directories below it \(svc\/a, svc\/b\)/);
  assert.doesNotMatch(found.find((f) => f.file === 'svc/big/CLAUDE.md').message, /also load in/);
});

test('PB018: own files over the budget are reported on their own, even below an ancestor that is over', () => {
  const r = run(budgetRepo());
  assert.ok(ids(r, 'PB018').some((f) => f.file === 'svc/big/CLAUDE.md'));
});

test('PB018: with no ancestor start directory in the scan, each start directory is reported as before', () => {
  const r = run(budgetRepo(), { startDirs: ['svc/a'] });
  assert.deepEqual(ids(r, 'PB018').map((f) => f.file), ['svc/a/CLAUDE.md']);
});

const TEMPLATE_LINES = '# Project\n\n@platform/hub/PROJECT.md\n\nSee `platform/hub/projects.yaml`.\n';

test('a CLAUDE.md under a template folder is not a start directory and its pointers are not checked', () => {
  const r = run(makeRepo({ 'CLAUDE.md': '# Root\n', 'hub/templates/project/CLAUDE.md': TEMPLATE_LINES }));
  assert.deepEqual(r.startDirs.map((d) => d.dir), ['.']);
  assert.deepEqual(ids(r, 'PB007'), []);
});

test('a template folder named in startDirs is a start directory again', () => {
  const root = makeRepo({ 'CLAUDE.md': '# Root\n', 'hub/templates/project/CLAUDE.md': TEMPLATE_LINES });
  assert.deepEqual(run(root, { startDirs: ['', 'hub/templates/project'] }).startDirs.map((d) => d.dir), ['.', 'hub/templates/project']);
});

test('the same lines outside a template folder are still broken pointers (control)', () => {
  const r = run(makeRepo({ 'CLAUDE.md': '# Root\n', 'docs/CLAUDE.md': TEMPLATE_LINES.replace('platform/', 'docs/platform/') }));
  assert.ok(ids(r, 'PB007').length >= 1);
});

const pb108 = (claudeMd) => scan(makeRepo({ 'CLAUDE.md': claudeMd, 'docs/a.md': '# A\n' }), { home: HOME }).candidates.filter((c) => c.id === 'PB108');

test('PB108: no candidate for a row of a table whose header says when to read', () => {
  assert.deepEqual(pb108('# X\n\n| File | Read it when |\n|---|---|\n| `docs/a.md` | changing the API |\n'), []);
  assert.deepEqual(pb108('# X\n\n| Файл | Коли читати |\n|---|---|\n| `docs/a.md` | зміни API |\n'), []);
});

test('PB108: a two-column table without a trigger header still gives a candidate (control)', () => {
  assert.equal(pb108('# X\n\n| File | What |\n|---|---|\n| `docs/a.md` | the API |\n').length, 1);
});

/** The budget repo plus svc2/ (another area over the budget), so a glob can keep part of the PB018 findings. */
const withConfig = (config) => budgetRepo({ '.agent-setup.json': JSON.stringify({ registries: [{ path: 'registry.yaml' }], ...config }), 'svc2/CLAUDE.md': sized('Service 2', 8000) });
const GLOB_KEEP = { smell: 'PB018', paths: 'svc/**', decision: 'keep', reason: 'The team starts sessions at the repository root.' };

test('keep verdict by smell and path glob drops the matching findings of a smell that only warns', () => {
  const r = run(withConfig({ verdicts: [GLOB_KEEP] }));
  assert.deepEqual(ids(r, 'PB018').map((f) => f.file), ['svc2/CLAUDE.md']);
  const list = run(withConfig({ verdicts: [{ ...GLOB_KEEP, paths: ['svc/big/**', 'svc2/**'] }] }));
  assert.deepEqual(ids(list, 'PB018').map((f) => f.file), ['svc/CLAUDE.md']);
});

test('a glob verdict never drops a finding the team enforces', () => {
  const r = run(withConfig({ verdicts: [GLOB_KEEP], checks: { PB018: 'enforce' } }));
  assert.equal(ids(r, 'PB018').length, 3);
});

test('a glob verdict needs a reason, a known id, and an id that only warns by default', () => {
  const problem = (v) => {
    try {
      run(withConfig({ verdicts: [v] }));
      return null;
    } catch (e) {
      return e.message;
    }
  };
  assert.match(problem({ ...GLOB_KEEP, reason: '' }), /verdicts\[0\]\.reason/);
  assert.match(problem({ ...GLOB_KEEP, smell: 'PB999' }), /verdicts\[0\]\.smell/);
  assert.match(problem({ ...GLOB_KEEP, smell: 'PB003' }), /PB003 .*enforced by default/);
  assert.match(problem({ ...GLOB_KEEP, paths: 7 }), /verdicts\[0\]\.paths/);
  assert.match(problem({ decision: 'keep', reason: 'x' }), /verdicts\[0\] needs a fingerprint, or smell and paths/);
});

test('PB002: a long CLAUDE.md is medium at session start and low when it loads on first touch of its area', () => {
  const long = (t) => `# ${t}\n\n${Array.from({ length: 250 }, (_, i) => `- line ${i}`).join('\n')}\n`;
  const r = run(makeRepo({ 'CLAUDE.md': long('Root'), 'api/CLAUDE.md': long('Api') }));
  const sev = Object.fromEntries(ids(r, 'PB002').map((f) => [f.file, f.severity]));
  assert.deepEqual(sev, { 'CLAUDE.md': 'medium', 'api/CLAUDE.md': 'low' });
});

test('the summary and the page say what the next maturity level needs', async () => {
  const { renderSummary } = await import('../src/summary.mjs');
  const { renderHtml } = await import('../src/html-report.mjs');
  const root = budgetRepo();
  const r = run(root);
  const text = renderSummary(r, undefined, { root });
  assert.match(text, /^To reach level 2 \(Start fits the budget, nothing truncated\): Every start directory fits its token budget$/m);
  assert.match(renderHtml(r, { root }), /To reach level 2: Every start directory fits its token budget\./);
});
