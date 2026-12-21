import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../src/check.mjs';
import { scan } from '../src/scan.mjs';
import { makeRepo, tempDir } from './helpers.mjs';

const HOME = tempDir('agent-setup-home-');
const pb030 = (result) => result.findings.filter((f) => f.id === 'PB030');

/** `.claude/` contents ignored except skills: rules written there never reach the team. */
const ignoringRepo = () => makeRepo({
  '.gitignore': '**/.claude/*\n!**/.claude/skills/\n',
  'CLAUDE.md': '# Root\n',
  '.claude/rules/api.md': '---\npaths: ["api/**"]\n---\nAPI rule.\n',
  '.claude/rules/db.md': 'DB rule.\n',
  '.claude/skills/s/SKILL.md': '---\nname: s\ndescription: d\n---\nBody.\n',
  'web/CLAUDE.md': '# Web\n',
  'web/.claude/rules/ui.md': 'UI rule.\n',
});

test('PB030: instruction files git ignores are reported per directory, with the pattern that ignores them', () => {
  const r = scan(ignoringRepo(), { home: HOME });
  assert.deepEqual(r.gitignored.dirs, ['.claude/rules', 'web/.claude/rules']);
  assert.deepEqual(r.gitignored.files.map((f) => f.path).sort(), ['.claude/rules/api.md', '.claude/rules/db.md', 'web/.claude/rules/ui.md']);
  const found = pb030(r);
  assert.deepEqual(found.map((f) => f.file), ['.claude/rules', 'web/.claude/rules']);
  assert.ok(found.every((f) => f.severity === 'high'));
  assert.match(found[0].message, /^2 files under \.claude\/rules exist here but git ignores them \(\.gitignore:1: \*\*\/\.claude\/\*\)/);
  assert.match(found[1].message, /^1 file under web\/\.claude\/rules exists here but git ignores it/);
});

test('PB030: a single ignored instruction file at the root is its own group', () => {
  const r = scan(makeRepo({ '.gitignore': 'AGENTS.md\n', 'CLAUDE.md': '# Root\n', 'AGENTS.md': '# Agents\n' }), { home: HOME });
  assert.deepEqual(pb030(r).map((f) => f.file), ['AGENTS.md']);
  assert.match(pb030(r)[0].message, /^AGENTS\.md exists here but git ignores it/);
  assert.deepEqual(r.gitignored.dirs, []);
});

test('PB030: nothing ignored, nothing reported', () => {
  const r = scan(makeRepo({ 'CLAUDE.md': '# Root\n', '.claude/rules/a.md': 'A.\n' }), { home: HOME });
  assert.deepEqual(r.gitignored, { dirs: [], files: [] });
  assert.deepEqual(pb030(r), []);
});

test('PB030: no git, no PB030 and no gitignore facts', () => {
  const r = scan(makeRepo({ '.gitignore': '.claude/\n', 'CLAUDE.md': '# Root\n', '.claude/rules/a.md': 'A.\n' }, { git: false }), { home: HOME });
  assert.deepEqual(r.gitignored, { dirs: [], files: [] });
  assert.deepEqual(pb030(r), []);
});

test('PB030: an ignored directory without files is a fact for apply, not a finding', () => {
  const r = scan(makeRepo({ '.gitignore': '.claude/rules/\n', 'CLAUDE.md': '# Root\n' }), { home: HOME });
  assert.deepEqual(r.gitignored.dirs, ['.claude/rules']);
  assert.deepEqual(pb030(r), []);
});

test('PB030: check never reports it (the files exist only on this machine)', () => {
  const root = ignoringRepo();
  assert.equal(pb030(scan(root, { home: HOME })).length, 2, 'the scan sees them');
  const r = check(root, { home: HOME });
  assert.ok(![...r.errors, ...r.warnings].some((f) => f.id === 'PB030'));
});

test('PB030: OS junk and dependency or cache folders inside .claude are not instructions', () => {
  const root = makeRepo({
    '.gitignore': '.DS_Store\nnode_modules/\n__pycache__/\n',
    'CLAUDE.md': '# Root\n',
    '.claude/skills/s/SKILL.md': '---\nname: s\ndescription: d\n---\nBody.\n',
    '.claude/skills/.DS_Store': 'x',
    '.claude/skills/s/node_modules/dep/index.js': 'x',
    '.claude/skills/s/scripts/__pycache__/a.pyc': 'x',
  });
  const r = scan(root, { home: HOME });
  assert.deepEqual(r.gitignored.files, []);
  assert.deepEqual(pb030(r), []);
});
