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

test('a template folder (template name and an @import that resolves only after the copy) is not a start directory and is not checked', () => {
  const r = run(makeRepo({ 'CLAUDE.md': '# Root\n', 'hub/templates/project/CLAUDE.md': TEMPLATE_LINES }));
  assert.deepEqual(r.startDirs.map((d) => d.dir), ['.']);
  assert.deepEqual(ids(r, 'PB007'), []);
});

test('a template folder named in startDirs is a start directory again, and is checked', () => {
  const root = makeRepo({ 'CLAUDE.md': '# Root\n', 'hub/templates/project/CLAUDE.md': TEMPLATE_LINES });
  const r = run(root, { startDirs: ['', 'hub/templates/project'] });
  assert.deepEqual(r.startDirs.map((d) => d.dir), ['.', 'hub/templates/project']);
  assert.ok(ids(r, 'PB007').length >= 1);
});

test('a live folder named templates (all imports resolve) is still a start directory and is checked', () => {
  const r = run(makeRepo({ 'CLAUDE.md': '# Root\n', 'app/templates/CLAUDE.md': '# Views\n\n@notes.md\n\nSee `app/templates/missing.md`.\n', 'app/templates/notes.md': 'Notes.\n' }));
  assert.deepEqual(r.startDirs.map((d) => d.dir), ['.', 'app/templates']);
  assert.equal(ids(r, 'PB007').length, 1);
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

test('PB018: a folded directory that is clearly over makes the ancestor finding high', () => {
  // root is over by less than 20% (medium on its own); svc adds 4,000 on top: 75% over
  const r = run(makeRepo({ '.agent-setup.json': XL, 'CLAUDE.md': sized('Root', 6500), 'svc/CLAUDE.md': sized('Service', 4000) }));
  const found = ids(r, 'PB018');
  assert.deepEqual(found.map((f) => f.file), ['CLAUDE.md']);
  assert.equal(found[0].severity, 'high');
  assert.match(found[0].message, /also load in 1 start directory below it \(svc\)/);
});

test('PB018: keeping the ancestor finding brings the folded directories back as findings of their own', async () => {
  const { fingerprint } = await import('../src/findings.mjs');
  const keep = { fingerprint: fingerprint('PB018', 'svc/CLAUDE.md', 'start:svc'), decision: 'keep', reason: 'accepted' };
  const r = run(budgetRepo({ '.agent-setup.json': JSON.stringify({ registries: [{ path: 'registry.yaml' }], verdicts: [keep] }) }));
  assert.deepEqual(ids(r, 'PB018').map((f) => f.file).sort(), ['svc/a/CLAUDE.md', 'svc/b/CLAUDE.md', 'svc/big/CLAUDE.md']);
});

test('a glob verdict matches the start directory of a start-directory finding, not only its file', () => {
  const settings = JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'true' }] }] } });
  const repo = (verdicts) => makeRepo({
    '.agent-setup.json': JSON.stringify({ verdicts }),
    'CLAUDE.md': '# Root\n',
    '.claude/settings.json': settings,
    'packages/web/CLAUDE.md': '# Web\n',
    'packages/api/CLAUDE.md': '# Api\n',
  });
  assert.equal(ids(run(repo([])), 'PB027').length, 2, 'control');
  assert.deepEqual(ids(run(repo([{ smell: 'PB027', paths: 'packages/**', decision: 'keep', reason: 'root only' }])), 'PB027'), []);
});

test('a verdict with a fingerprint and smell or paths is validated as a glob verdict too', () => {
  const problem = (v) => {
    try {
      run(withConfig({ verdicts: [v] }));
      return null;
    } catch (e) {
      return e.message;
    }
  };
  assert.match(problem({ fingerprint: 'abc', smell: 'PB018', paths: 7, decision: 'keep', reason: 'x' }), /verdicts\[0\]\.paths/);
  assert.match(problem({ fingerprint: 'abc', smell: 'PB003', paths: '**', decision: 'keep', reason: 'x' }), /PB003 .*enforced by default/);
});

test('PB001: removing a data import names the start-file lines that rely on its keys', () => {
  const yaml = `projects:\n${Array.from({ length: 40 }, (_, i) => `  - name: p${i}\n    location: repo\n    confidential: ${i % 2 === 0}\n    path: x/${i}`).join('\n')}\n`;
  const r = run(makeRepo({
    'CLAUDE.md': '# Root\n\n@hub/projects.yaml\n\nNever name a client marked `confidential: true` in a commit.\nEach project has a `name` and a `path`.\n',
    'hub/projects.yaml': yaml,
  }));
  const [f] = ids(r, 'PB001');
  assert.ok(f, 'control: the data import is reported');
  assert.match(f.message, /1 start-file line names its keys \(`confidential`\): it loses that data when the import goes/);
  assert.match(f.evidence, /relies on its keys: CLAUDE\.md:5/);
  assert.doesNotMatch(f.evidence, /CLAUDE\.md:6/, 'generic keys (name, path) do not count');
});

const pb113 = (files) => run(makeRepo({ 'CLAUDE.md': '# Root\n', ...files })).candidates.filter((c) => c.id === 'PB113');
const AUTH_FILES = {
  'api/auth/ClaimsHandler.cs': 'x\n',
  'api/users/UserRepository.cs': 'x\n',
  'api/users/ContactRepository.cs': 'x\n',
};

test('PB113: a path rule whose globs miss a file the rule names is a candidate', () => {
  const found = pb113({
    ...AUTH_FILES,
    '.claude/rules/auth.md': '---\npaths: ["api/auth/**"]\n---\n# Auth\n\nClaims come from `ClaimsHandler.cs`.\nUsers are read in `UserRepository.cs` and `api/users/ContactRepository.cs`.\n',
  });
  assert.equal(found.length, 1);
  assert.equal(found[0].file, '.claude/rules/auth.md');
  assert.equal(found[0].line, 7);
  assert.match(found[0].detail, /names api\/users\/UserRepository\.cs, api\/users\/ContactRepository\.cs but its paths \(api\/auth\/\*\*\) do not match/);
});

test('PB113: no candidate when the globs cover every named file, or the names resolve to nothing', () => {
  assert.deepEqual(pb113({ ...AUTH_FILES, '.claude/rules/auth.md': '---\npaths: ["api/**"]\n---\nSee `UserRepository.cs` and `ClaimsHandler.cs`.\n' }), []);
  assert.deepEqual(pb113({ ...AUTH_FILES, '.claude/rules/auth.md': '---\npaths: ["api/auth/**"]\n---\nNever add `LegacyHandler.cs` again.\n' }), []);
  assert.deepEqual(pb113({ ...AUTH_FILES, '.claude/rules/all.md': 'No paths: `UserRepository.cs`.\n' }), [], 'a rule without paths loads always');
});

test('PB001: naming the data file itself or a URL is not relying on its keys', () => {
  const yaml = `projects:\n${Array.from({ length: 40 }, (_, i) => `  - site: https://example.com/${i}\n    confidential: true`).join('\n')}\n`;
  const r = run(makeRepo({
    'CLAUDE.md': '# Root\n\n@hub/projects.yaml\n\nThe list is in `hub/projects.yaml`; the portal is `https://example.com`.\n',
    'hub/projects.yaml': yaml,
  }));
  const [f] = ids(r, 'PB001');
  assert.ok(f);
  assert.doesNotMatch(f.message, /start-file line/);
});

test('PB113: a bare name that also has a copy inside the globs is covered', () => {
  assert.deepEqual(pb113({ 'api/auth/Handler.cs': 'x\n', 'web/auth/Handler.cs': 'x\n', '.claude/rules/auth.md': '---\npaths: ["api/auth/**"]\n---\nClaims are read in `Handler.cs`.\n' }), []);
});
