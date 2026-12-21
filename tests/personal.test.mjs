import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { check } from '../src/check.mjs';
import { listFiles } from '../src/files.mjs';
import { matchIdentifiers, repoIdentifiers } from '../src/personal-knowledge.mjs';
import { scan } from '../src/scan.mjs';
import { makeRepo, tempDir } from './helpers.mjs';

const SECRET = 'PERSONAL-TEXT-NEVER-REPORTED';

/** Write files under a fresh synthetic home directory. */
function makeHome(files = {}) {
  const home = tempDir('agent-setup-home-');
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(home, rel, '..'), { recursive: true });
    writeFileSync(join(home, rel), text);
  }
  return home;
}

const memoryDir = (root) => `.claude/projects/${realpathSync(root).replace(/[^A-Za-z0-9]/g, '-')}/memory`;
const pb029 = (r) => r.findings.filter((f) => f.id === 'PB029');
const REPO = {
  'package.json': JSON.stringify({ name: '@acme/ledgerly', scripts: { test: 'node --test', 'seed-ledger': 'node seed.mjs' } }),
  'CLAUDE.md': '# Ledgerly\n\nRun `npm test`.\n',
  'billing/invoices/a.mjs': 'export {};\n',
};

test('repoIdentifiers: package name without scope, distinctive paths and scripts; generic names left out', () => {
  const root = makeRepo({ ...REPO, 'src/utils/x.mjs': '' });
  const ids = repoIdentifiers(root, listFiles(root));
  assert.ok(ids.names.includes('ledgerly'));
  assert.ok(ids.paths.includes('billing/'));
  assert.ok(ids.paths.includes('billing/invoices'));
  assert.ok(!ids.paths.includes('src/utils'));
  assert.deepEqual(ids.scripts, ['seed-ledger']);
});

test('matchIdentifiers: names as whole words, paths as written, scripts after npm run', () => {
  const ids = { names: ['ledgerly'], paths: ['billing/', 'billing/invoices'], scripts: ['seed-ledger'] };
  assert.deepEqual(matchIdentifiers('Work on Ledgerly here', ids), ['ledgerly']);
  assert.deepEqual(matchIdentifiers('ledgerly-cloud is another product', ids), []);
  assert.deepEqual(matchIdentifiers('see billing/invoices/a.mjs', ids), ['billing/', 'billing/invoices']);
  assert.deepEqual(matchIdentifiers('then npm run seed-ledger', ids), ['npm run seed-ledger']);
});

test('PB029 memory: notes typed under metadata are counted by type; MEMORY.md is not a note', () => {
  const root = makeRepo(REPO);
  const dir = memoryDir(root);
  const home = makeHome({
    [`${dir}/MEMORY.md`]: '- [a](a.md)\n',
    [`${dir}/a.md`]: `---\nname: a\nmetadata:\n  node_type: memory\n  type: project\n---\n${SECRET}\n`,
    [`${dir}/b.md`]: `---\nname: b\ntype: feedback\n---\n${SECRET}\n`,
    [`${dir}/c.md`]: `---\nname: c\nmetadata:\n  type: user\n---\n${SECRET}\n`,
  });
  const [f, ...rest] = pb029(scan(root, { home }));
  assert.equal(rest.length, 0);
  assert.equal(f.severity, 'medium');
  assert.equal(f.file, '~/.claude/projects/<project>/memory/');
  assert.match(f.message, /^2 notes about this repository live only in your auto memory \(project 1, feedback 1\)/);
  assert.match(f.evidence, /3 notes/);
});

test('PB029 memory: only user notes give no finding', () => {
  const root = makeRepo(REPO);
  const home = makeHome({ [`${memoryDir(root)}/u.md`]: '---\nname: u\nmetadata:\n  type: user\n---\nx\n' });
  assert.equal(pb029(scan(root, { home })).length, 0);
});

test('PB029 skills, rules and ~/.claude/CLAUDE.md: reported when they name the repository', () => {
  const root = makeRepo(REPO);
  const home = makeHome({
    '.claude/skills/ship-ledgerly/SKILL.md': `---\nname: ship-ledgerly\ndescription: d\n---\nDeploy ledgerly. ${SECRET}\n`,
    '.claude/skills/other/SKILL.md': '---\nname: other\ndescription: d\n---\nNothing about this repo.\n',
    '.claude/skills/synced/SKILL.md': '---\nname: synced\ndescription: d\n---\nledgerly\n',
    '.claude/rules/billing.md': `---\npaths:\n  - "billing/**"\n---\n${SECRET}\n`,
    '.claude/rules/named.md': `Edit billing/invoices before npm run seed-ledger. ${SECRET}\n`,
    '.claude/rules/unrelated.md': 'Prefer small functions.\n',
    '.claude/CLAUDE.md': `# Global\n\nBe brief.\n\n## Ledgerly\n\n${SECRET}\n`,
  });
  const fs = pb029(scan(root, { home }));
  const keys = fs.map((f) => f.file).sort();
  assert.deepEqual(keys, ['~/.claude/CLAUDE.md', '~/.claude/rules/billing.md', '~/.claude/rules/named.md', '~/.claude/skills/ship-ledgerly/SKILL.md']);
  const md = fs.find((f) => f.file === '~/.claude/CLAUDE.md');
  assert.equal(md.line, 5);
  assert.equal(md.severity, 'low');
  assert.match(fs.find((f) => f.file === '~/.claude/rules/billing.md').message, /loads in this repository through its paths/);
});

test('PB029 untracked .claude files and local-only hooks', () => {
  const root = makeRepo({ ...REPO, '.claude/settings.json': JSON.stringify({ hooks: { Stop: [] } }) });
  mkdirSync(join(root, '.claude', 'skills', 'draft'), { recursive: true });
  writeFileSync(join(root, '.claude', 'skills', 'draft', 'SKILL.md'), `---\nname: draft\ndescription: d\n---\n${SECRET}\n`);
  writeFileSync(join(root, '.claude', 'settings.local.json'), JSON.stringify({ hooks: { Stop: [], PostToolUse: [] } }));
  const fs = pb029(scan(root, { home: makeHome() }));
  const untracked = fs.find((f) => f.file === '.claude/skills');
  assert.match(untracked.message, /^1 file under \.claude\/skills exist/);
  assert.match(untracked.evidence, /\.claude\/skills\/draft\/SKILL\.md/);
  const hooks = fs.find((f) => f.file === '.claude/settings.local.json');
  assert.match(hooks.message, /`PostToolUse`/);
  assert.doesNotMatch(hooks.message, /`Stop`/);
});

test('PB029 untracked: a directory that is not a git repository gives no finding', () => {
  const root = makeRepo(REPO, { git: false });
  mkdirSync(join(root, '.claude', 'skills', 'draft'), { recursive: true });
  writeFileSync(join(root, '.claude', 'skills', 'draft', 'SKILL.md'), '---\nname: draft\ndescription: d\n---\nx\n');
  assert.equal(pb029(scan(root, { home: makeHome() })).filter((f) => f.file === '.claude/skills').length, 0);
});

test('PB029 MCP: a server the instructions name that only ~/.claude.json configures', () => {
  const root = makeRepo({ ...REPO, 'CLAUDE.md': '# Ledgerly\n\nQuery the issue tracker with the trackr MCP server.\nUse mcp__shared-db__query for data.\n', '.mcp.json': JSON.stringify({ mcpServers: { 'shared-db': {} } }) });
  const home = makeHome({ '.claude.json': JSON.stringify({ mcpServers: { trackr: { command: SECRET }, 'shared-db': {}, unnamed: {} } }) });
  const fs = pb029(scan(root, { home }));
  assert.equal(fs.length, 1);
  assert.equal(fs[0].file, 'CLAUDE.md');
  assert.match(fs[0].message, /`trackr`/);
});

test('PB029 privacy: no personal text and no home path in the result', () => {
  const root = makeRepo(REPO);
  const home = makeHome({
    [`${memoryDir(root)}/a.md`]: `---\nname: a\ntype: project\n---\n${SECRET}\n`,
    '.claude/skills/ship-ledgerly/SKILL.md': `---\nname: ship-ledgerly\ndescription: ${SECRET}\n---\nledgerly ${SECRET}\n`,
    '.claude/CLAUDE.md': `# Ledgerly\n\n${SECRET}\n`,
  });
  const r = scan(root, { home });
  assert.ok(pb029(r).length >= 3);
  const json = JSON.stringify(r);
  assert.ok(!json.includes(SECRET));
  assert.ok(!json.includes(home));
});

test('PB029 needs a home: an empty home gives no finding', () => {
  const root = makeRepo(REPO);
  assert.equal(pb029(scan(root, { home: makeHome() })).length, 0);
});

test('check: PB029 never gates and never enters the result', () => {
  const root = makeRepo(REPO);
  const home = makeHome({ [`${memoryDir(root)}/a.md`]: '---\nname: a\ntype: project\n---\nx\n' });
  assert.equal(pb029(scan(root, { home })).length, 1);
  const r = check(root, { home });
  assert.ok(!JSON.stringify(r).includes('"PB029"'));
});

// --- regressions from review ----------------------------------------------------------------------

test('matchIdentifiers: a top-level folder needs its slash, so the plain word does not match', () => {
  const ids = { names: [], paths: ['billing/', 'reports/'], scripts: [] };
  assert.deepEqual(matchIdentifiers('ask the billing team before changing reports', ids), []);
  assert.deepEqual(matchIdentifiers('edit billing/ and reports/ only', ids), ['billing/', 'reports/']);
});

test('repoIdentifiers: only the root package.json gives a name; nested manifests do not', () => {
  const root = makeRepo({ ...REPO, 'packages/auth/package.json': '{"name":"@acme/auth"}', 'test/fixtures/demo/package.json': '{"name":"demo"}' });
  const ids = repoIdentifiers(root, listFiles(root));
  assert.ok(ids.names.includes('ledgerly'));
  assert.ok(!ids.names.includes('auth'));
  assert.ok(!ids.names.includes('demo'));
});

test('repoIdentifiers: the root name and scripts survive the path cap', () => {
  const files = Object.fromEntries(Array.from({ length: 450 }, (_, i) => [`area${String(i).padStart(3, '0')}/x/a.md`, '']));
  const root = makeRepo({ ...files, ...REPO });
  const ids = repoIdentifiers(root, listFiles(root));
  assert.ok(ids.paths.length <= 400);
  assert.ok(ids.names.includes('ledgerly'));
  assert.deepEqual(ids.scripts, ['seed-ledger']);
});

test('PB029 rule-paths: a broad glob is not tied to the repository; a glob rooted in its folder is', () => {
  const root = makeRepo(REPO);
  const home = makeHome({
    '.claude/rules/mjs.md': '---\npaths:\n  - "**/*.mjs"\n---\nMy style.\n',
    '.claude/rules/billing.md': '---\npaths:\n  - "billing/**"\n---\nx\n',
  });
  assert.deepEqual(pb029(scan(root, { home })).map((f) => f.file), ['~/.claude/rules/billing.md']);
});

test('PB029 untracked: files git ignores are not counted', () => {
  const root = makeRepo({ ...REPO, '.gitignore': '.DS_Store\n.claude/skills/draft/\n' });
  mkdirSync(join(root, '.claude', 'skills', 'draft'), { recursive: true });
  writeFileSync(join(root, '.claude', 'skills', '.DS_Store'), 'x');
  writeFileSync(join(root, '.claude', 'skills', 'draft', 'SKILL.md'), '---\nname: draft\ndescription: d\n---\nx\n');
  assert.equal(pb029(scan(root, { home: makeHome() })).length, 0);
});

test('PB029 MCP: the file name .mcp.json near a server name is not a mention of MCP', () => {
  const root = makeRepo({ ...REPO, 'CLAUDE.md': '# Ledgerly\n\nProject servers live in .mcp.json; github access uses gh.\n' });
  const home = makeHome({ '.claude.json': JSON.stringify({ mcpServers: { github: {} } }) });
  assert.equal(pb029(scan(root, { home })).length, 0);
});

test('PB029 claude-md: two sections with the same matches get different fingerprints', () => {
  const root = makeRepo(REPO);
  const home = makeHome({ '.claude/CLAUDE.md': '# One\n\nledgerly\n\n# Two\n\nledgerly\n' });
  const fps = pb029(scan(root, { home })).map((f) => f.fingerprint);
  assert.equal(fps.length, 2);
  assert.notEqual(fps[0], fps[1]);
});

test('PB029 memory: an empty folder under one slug does not hide notes under another', () => {
  const root = makeRepo(REPO);
  const real = realpathSync(root);
  const home = makeHome({
    [`.claude/projects/${real.replace(/[/\\:.\s]/g, '-')}/memory/.keep`]: '',
    [`.claude/projects/${real.replace(/[^A-Za-z0-9]/g, '-').replace(/^-/, '')}/memory/a.md`]: '---\nname: a\ntype: project\n---\nx\n',
  });
  assert.equal(pb029(scan(root, { home })).length, 1);
});

test('PB029: an unreadable personal folder does not stop the scan', () => {
  const root = makeRepo(REPO);
  const home = makeHome({ '.claude/skills': 'a file, not a folder' });
  assert.equal(pb029(scan(root, { home })).length, 0);
});

test('PB029 rule-paths: a short folder, and a folder past the identifier cap, still root a rule in the repository', () => {
  const files = Object.fromEntries(Array.from({ length: 450 }, (_, i) => [`area${String(i).padStart(3, '0')}/x/a.md`, '']));
  const root = makeRepo({ ...files, ...REPO, 'ops/deploy.sh': '', 'zeta-billing/a.md': '' });
  const home = makeHome({
    '.claude/rules/ops.md': '---\npaths:\n  - "ops/**"\n---\nx\n',
    '.claude/rules/zeta.md': '---\npaths:\n  - "zeta-billing/**"\n---\nx\n',
    '.claude/rules/src.md': '---\npaths:\n  - "src/**"\n---\nx\n',
  });
  assert.deepEqual(pb029(scan(root, { home })).map((f) => f.file).sort(), ['~/.claude/rules/ops.md', '~/.claude/rules/zeta.md']);
});

test('PB029 claude-md: two sections with the same heading get different fingerprints', () => {
  const root = makeRepo(REPO);
  const home = makeHome({ '.claude/CLAUDE.md': '# A\n\n## Commands\n\nledgerly\n\n# B\n\n## Commands\n\nledgerly\n' });
  const fps = pb029(scan(root, { home })).map((f) => f.fingerprint);
  assert.equal(fps.length, 2);
  assert.notEqual(fps[0], fps[1]);
});

test('PB029 memory: notes that name paths the repository no longer has are stale; notes are sorted by class', () => {
  const root = makeRepo({ 'CLAUDE.md': '# X\n', '.gitignore': 'scratch/\n', 'scratch/plan.md': 'x\n', 'packages/api/src/client.ts': 'x\n', 'docs/guide.md': 'x\n' });
  const dir = memoryDir(root);
  const note = (type, body) => `---\nname: n\ntype: ${type}\n---\n${body}\n`;
  const home = makeHome({
    [`${dir}/live.md`]: note('project', 'The client lives in `src/client.ts`; see `docs/guide.md`.'),
    [`${dir}/gone.md`]: note('project', 'Deploys read `deploy/old-stands.yaml` and `docs/guide.md`.'),
    [`${dir}/commands.md`]: note('reference', 'Run `npm test` and `useState` patterns; the budget is 6,000 tokens.'),
    [`${dir}/not-paths.md`]: note('project', 'Globs `packages/**` and `api/<name>/x.ts`, tag `release-v0.1.3`, branch `feat/new-core`, member `UserRole.Role`, host `example.com`, route `api/items/{id}`, sibling `../other/x.md`, cache `node_modules/.cache/vite`.'),
    [`${dir}/ignored.md`]: note('project', 'Drafts live in `scratch/plan.md`.'),
    [`${dir}/incident.md`]: note('project', 'The token leak incident of March.'),
    [`${dir}/style.md`]: note('feedback', 'Answer briefly.'),
    [`${dir}/me.md`]: note('user', 'About me.'),
  });
  const [f] = scan(root, { home }).findings.filter((x) => x.id === 'PB029');
  assert.match(f.message, /^7 notes about this repository .*; 1 of them names paths the repository no longer has/);
  assert.match(f.evidence, /classes: team 5, security 1, personal 1/);
  assert.match(f.evidence, /stale: gone\.md/);
  assert.ok(!f.message.includes('old-stands') && !f.evidence.includes('old-stands'), 'the note text never enters the finding');
});

test('PB029 memory: a line suffix, an anchor or a folder named by its tail keeps a note fresh; security in any language', () => {
  const root = makeRepo({ 'CLAUDE.md': '# X\n', 'packages/web/src/components/Button.tsx': 'x\n', 'docs/guide.md': 'x\n', 'src/client.ts': 'x\n' });
  const dir = memoryDir(root);
  const note = (type, body) => `---\nname: n\ntype: ${type}\n---\n${body}\n`;
  const home = makeHome({
    [`${dir}/a.md`]: note('project', 'See `src/client.ts:42` and `docs/guide.md#setup`; components live in `src/components`.'),
    [`${dir}/b.md`]: note('project', 'Инцидент: утечка ключа доступа.'),
    [`${dir}/c.md`]: note('project', 'A private key was committed once.'),
    [`${dir}/d.md`]: note('project', 'Витік токена доступу в логах.'),
  });
  const [f] = scan(root, { home }).findings.filter((x) => x.id === 'PB029');
  assert.doesNotMatch(f.message, /no longer has/);
  assert.match(f.evidence, /classes: team 1, security 3, personal 0/);
});
