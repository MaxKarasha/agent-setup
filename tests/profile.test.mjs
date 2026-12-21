import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { listFiles, readText } from '../src/files.mjs';
import { DEFAULTS } from '../src/config.mjs';
import { CLASS_THRESHOLDS, classify, profile } from '../src/profile.mjs';
import { frameworkDrift } from '../src/drift.mjs';
import { interop } from '../src/interop.mjs';
import { configOverlap } from '../src/overlap.mjs';
import { makeRepo, materialize, materializeNoGit, tempDir } from './helpers.mjs';

const cfg = (over = {}) => ({ ...structuredClone(DEFAULTS), ...over });

/** Instruction texts as the scanner passes them: path → text, for every CLAUDE.md in the inventory. */
function textsOf(root, files = listFiles(root)) {
  const texts = new Map();
  for (const f of files.all) if (f.endsWith('CLAUDE.md')) texts.set(f, readText(root, f));
  return texts;
}

const drift = (root) => {
  const files = listFiles(root);
  return frameworkDrift(root, files, textsOf(root, files));
};

// --- profile / classify -------------------------------------------------------

test('classify: S, M, L, XL by the thresholds', () => {
  const p = (over) => ({ files: 10, workspaces: 0, areas: 0, ...over });
  assert.equal(classify(p({}), cfg()), 'S');
  assert.equal(classify(p({ files: 299 }), cfg()), 'S');
  assert.equal(classify(p({ files: 300 }), cfg()), 'M');
  assert.equal(classify(p({ workspaces: 2 }), cfg()), 'M');
  assert.equal(classify(p({ areas: 2 }), cfg()), 'M');
  assert.equal(classify(p({ files: 2999 }), cfg()), 'M');
  assert.equal(classify(p({ files: 3000 }), cfg()), 'L');
  assert.equal(classify(p({ workspaces: 4 }), cfg()), 'L');
  assert.equal(classify(p({ workspaces: 14 }), cfg()), 'L');
  assert.equal(classify(p({ workspaces: 15 }), cfg()), 'XL');
  assert.equal(classify(p({}), cfg({ registries: [{ path: 'x' }] })), 'XL');
  assert.deepEqual(CLASS_THRESHOLDS, { M: { files: 300, workspaces: 2, areas: 2 }, L: { files: 3000, workspaces: 4 }, XL: { workspaces: 15 } });
});

test('classify: a class pinned in the config wins over the measurement', () => {
  assert.equal(classify({ files: 5000, workspaces: 20, areas: 9 }, cfg({ class: 'S' })), 'S');
  assert.equal(classify({ files: 5, workspaces: 0, areas: 0 }, cfg({ class: 'huge' })), 'S');
});

test('profile: counts files, LOC by language, workspaces, depth and instruction size', () => {
  const root = makeRepo({
    'package.json': '{}',
    'CLAUDE.md': 'x'.repeat(100),
    'src/a.ts': 'const a = 1;\n\nconst b = 2;\n',
    'src/deep/er/est/b.mjs': 'export {};\n',
    'api/Api.csproj': '<Project />',
    'api/CLAUDE.md': 'y'.repeat(50),
    'api/Program.cs': 'class P {}\n',
    'web/package.json': '{}',
    'web/.claude/CLAUDE.md': 'z'.repeat(10),
    '.claude/rules/style.md': 'r'.repeat(5),
    'node_modules/dep/package.json': '{}',
    'node_modules/dep/index.js': 'x\nx\nx\nx\n',
    'vendor/lib/package.json': '{}',
    'dist/app/package.json': '{}',
    'build/out/package.json': '{}',
  });
  const files = listFiles(root);
  const p = profile(root, files, cfg());
  assert.equal(p.files, files.all.size);
  assert.deepEqual(p.locByLang, { TypeScript: 2, 'C#': 1, JavaScript: 1 });
  // api and web; root, node_modules, vendor, dist and build do not count
  assert.equal(p.workspaces, 2);
  assert.equal(p.maxDepth, 4);
  assert.equal(p.instructionChars, 100 + 50 + 10 + 5);
  assert.equal(p.areas, 2);
  assert.equal(p.class, 'M');
  assert.equal(p.contributors, null);
});

test('profile: contributors are counted from git history, names never read; null without commits or git', () => {
  const root = makeRepo({ 'a.txt': 'a' });
  assert.equal(profile(root, listFiles(root), cfg()).contributors, null, 'no commits yet');
  const git = (args, env = {}) => execFileSync('git', args, { cwd: root, stdio: 'ignore', env: { ...process.env, ...env } });
  const commit = (name, n) => {
    writeFileSync(join(root, 'a.txt'), String(n));
    git(['add', '-A']);
    git(['commit', '-q', '-m', `c${n}`], {
      GIT_AUTHOR_NAME: name,
      GIT_AUTHOR_EMAIL: `${name}@example.test`,
      GIT_COMMITTER_NAME: name,
      GIT_COMMITTER_EMAIL: `${name}@example.test`,
    });
  };
  commit('ann', 1);
  commit('bob', 2);
  commit('ann', 3);
  const p = profile(root, listFiles(root), cfg());
  assert.equal(p.contributors, 2);
  assert.ok(!JSON.stringify(p).includes('ann') && !JSON.stringify(p).includes('example.test'));

  const plain = makeRepo({ 'a.txt': 'a' }, { git: false });
  assert.equal(profile(plain, listFiles(plain), cfg()).contributors, null, 'no git');
});

test('profile: an empty directory is class S with zeros', () => {
  const root = tempDir('agent-setup-empty-');
  const p = profile(root, listFiles(root), cfg());
  assert.deepEqual(
    { files: p.files, locByLang: p.locByLang, workspaces: p.workspaces, maxDepth: p.maxDepth, instructionChars: p.instructionChars, areas: p.areas, class: p.class },
    { files: 0, locByLang: {}, workspaces: 0, maxDepth: 0, instructionChars: 0, areas: 0, class: 'S' },
  );
});

test('profile: LOC is exact within the byte budget and estimated from size past it', () => {
  const root = makeRepo(
    {
      'a.ts': `${'x'.repeat(19)}\n`.repeat(10), // 10 lines, 200 bytes
      'b.ts': 'x\n'.repeat(100), // 100 lines, 200 bytes
      'c.ts': '\n\n  \n\t\r\nlast line without newline',
    },
    { git: false },
  );
  const files = listFiles(root);
  const exact = profile(root, files, cfg());
  assert.equal(exact.locExact, true);
  assert.deepEqual(exact.locByLang, { TypeScript: 10 + 100 + 1 });
  // Budget 200 bytes: a.ts is read (10 lines, 20 bytes per line), b.ts and c.ts are estimated from their size.
  const est = profile(root, files, cfg(), { locBudgetBytes: 200 });
  assert.equal(est.locExact, false);
  assert.deepEqual(est.locByLang, { TypeScript: 10 + Math.ceil(200 / 20) + Math.ceil(28 / 20) });
});

test('profile: with nothing read yet, the estimate uses the fallback bytes-per-line', () => {
  const root = makeRepo({ 'a.ts': 'y'.repeat(400) }, { git: false });
  const p = profile(root, listFiles(root), cfg(), { locBudgetBytes: 0 });
  assert.equal(p.locExact, false);
  assert.deepEqual(p.locByLang, { TypeScript: 10 });
});

test('profile: binary files and files over 4 MiB add no lines', () => {
  const root = makeRepo({ 'bin.js': 'a\n\0b\n', 'ok.js': 'a\nb\n' }, { git: false });
  writeFileSync(join(root, 'huge.js'), Buffer.alloc(5 * 1024 * 1024, 0x61));
  assert.deepEqual(profile(root, listFiles(root), cfg()).locByLang, { JavaScript: 2 });
});

test('profile: manifests under fixtures, examples, samples, test and tests are not workspaces', () => {
  const files = { 'package.json': '{}', 'real/package.json': '{}' };
  for (const d of ['fixtures', 'examples', 'samples', 'test', 'tests', '__tests__', 'packages/x/tests/fixtures']) {
    for (let i = 0; i < 3; i++) files[`${d}/p${i}/package.json`] = '{}';
  }
  const root = makeRepo(files, { git: false });
  const p = profile(root, listFiles(root), cfg());
  assert.equal(p.workspaces, 1);
  assert.equal(p.class, 'S');
});

// --- frameworkDrift -----------------------------------------------------------

test('frameworkDrift: Nuxt 3 → 4 and .NET 8 → 9 on the fixture, with lines; range and fenced claims ignored', () => {
  const found = drift(materialize('drift'));
  assert.deepEqual(found, [
    { path: 'CLAUDE.md', line: 3, name: 'nuxt', claimed: 3, actual: 4 },
    { path: 'api/CLAUDE.md', line: 3, name: '.NET', claimed: 8, actual: 9 },
  ]);
});

test('frameworkDrift: no git needed; matching majors are silent', () => {
  const root = makeRepo(
    { 'package.json': '{"dependencies":{"nuxt":"^3.12.0","react":"~18.2.0"}}', 'CLAUDE.md': 'Nuxt 3 and React 18 are used.\n' },
    { git: false },
  );
  assert.deepEqual(drift(root), []);
});

test('frameworkDrift: installed version in node_modules beats the declared range', () => {
  const root = makeRepo(
    { 'package.json': '{"dependencies":{"react":"^18.0.0"}}', 'CLAUDE.md': 'We use React 18.\n' },
    { git: false },
  );
  assert.deepEqual(drift(root), []);
  mkdirSync(join(root, 'node_modules/react'), { recursive: true });
  writeFileSync(join(root, 'node_modules/react/package.json'), '{"version":"19.1.0"}');
  assert.deepEqual(drift(root), [{ path: 'CLAUDE.md', line: 1, name: 'react', claimed: 18, actual: 19 }]);
});

test('frameworkDrift: ranges, migration notes, negations and unversioned ranges are not claims', () => {
  const lines = [
    'Nuxt 3+ is required.',
    'Works with Vue 2/3.',
    'Supports React 16-18.',
    'Migrating from Nuxt 3 to Nuxt 4 is planned.',
    'Do not use Vue 2 patterns.',
    'Never Vite 4 plugins.',
    'Angular 14 and 15 are both fine.',
    '`Next 14 steps` is prose, Next 14 has no dot-js here.',
  ];
  const root = makeRepo(
    {
      'package.json': '{"dependencies":{"nuxt":"^4.0.0","vue":"^3.4.0","react":"^19.0.0","vite":"^6.0.0","@angular/core":"^19.0.0","next":"^15.0.0"}}',
      'CLAUDE.md': `${lines.join('\n')}\n`,
    },
    { git: false },
  );
  assert.deepEqual(drift(root), []);
});

test('frameworkDrift: framework names, @angular/core, typescript, vite, next; unresolvable ranges skipped', () => {
  const root = makeRepo(
    {
      'package.json': '{"dependencies":{"@angular/core":"^19.1.0","next":"15.0.0"},"devDependencies":{"typescript":"~5.6.0","vite":"latest","vue":"workspace:*"}}',
      'CLAUDE.md': 'Angular 17.\nNext.js 14.\nTypeScript 4.\nVite 5.\nVue 2.\n',
    },
    { git: false },
  );
  assert.deepEqual(
    drift(root).map((d) => [d.line, d.name, d.claimed, d.actual]),
    [
      [1, '@angular/core', 17, 19],
      [2, 'next', 14, 15],
      [3, 'typescript', 4, 5],
    ],
  );
});

test('frameworkDrift: the nearest manifest above the instruction file decides', () => {
  const root = makeRepo(
    {
      'package.json': '{"dependencies":{"vue":"^3.0.0"}}',
      'legacy/package.json': '{"dependencies":{"vue":"^2.7.0"}}',
      'legacy/CLAUDE.md': 'Legacy app on Vue 2.\n',
      'app/CLAUDE.md': 'App on Vue 2.\n',
    },
    { git: false },
  );
  assert.deepEqual(drift(root), [{ path: 'app/CLAUDE.md', line: 1, name: 'vue', claimed: 2, actual: 3 }]);
});

test('frameworkDrift: a root claim about a package declared only in sub-projects needs all of them to agree', () => {
  const mk = (a, b) =>
    makeRepo(
      { 'CLAUDE.md': 'Frontends use React 18.\n', 'a/package.json': `{"dependencies":{"react":"${a}"}}`, 'b/package.json': `{"dependencies":{"react":"${b}"}}` },
      { git: false },
    );
  assert.deepEqual(drift(mk('^19.0.0', '^19.2.0')), [{ path: 'CLAUDE.md', line: 1, name: 'react', claimed: 18, actual: 19 }]);
  assert.deepEqual(drift(mk('^19.0.0', '^18.0.0')), []);
});

test('frameworkDrift: csproj with several target frameworks; claims below net5 ignored; texts as {text, lineMap}', () => {
  const root = makeRepo(
    {
      'svc/Svc.csproj': '<Project><PropertyGroup><TargetFrameworks>net8.0;net9.0-windows</TargetFrameworks></PropertyGroup></Project>',
      'svc/CLAUDE.md': '.NET 8 service.\n.NET 7 is gone.\n.NET Framework 4.8 is legacy.\n',
    },
    { git: false },
  );
  const files = listFiles(root);
  assert.deepEqual(frameworkDrift(root, files, textsOf(root, files)), [{ path: 'svc/CLAUDE.md', line: 2, name: '.NET', claimed: 7, actual: 9 }]);
  const texts = new Map([['svc/CLAUDE.md', { text: '.NET 7 here', lineMap: [12] }]]);
  assert.deepEqual(frameworkDrift(root, files, texts), [{ path: 'svc/CLAUDE.md', line: 12, name: '.NET', claimed: 7, actual: 9 }]);
});

test('frameworkDrift: a separator is a range only before a number; pipes, dashes and years are not', () => {
  const root = makeRepo(
    {
      'package.json': '{"dependencies":{"nuxt":"^4.0.0","vue":"^3.4.0"}}',
      'CLAUDE.md': ['| Nuxt 3 | SSR |', 'Nuxt 3 — SSR enabled.', 'Nuxt 3-based app.', 'Nuxt 3-4 are supported.', 'Vue 2024 roadmap.'].join('\n'),
    },
    { git: false },
  );
  assert.deepEqual(
    drift(root).map((d) => [d.line, d.name, d.claimed]),
    [
      [1, 'nuxt', 3],
      [2, 'nuxt', 3],
      [3, 'nuxt', 3],
    ],
  );
});

// --- interop ------------------------------------------------------------------

test('interop: ruler fixture marks the generated root CLAUDE.md; AGENTS.md below a CLAUDE.md is not effective', () => {
  const root = materialize('interop');
  assert.deepEqual(interop(root, listFiles(root)), { ruler: true, rulesync: false, generated: ['CLAUDE.md'], agentsMdEffective: [] });
});

test('interop: AGENTS.md counts only when no CLAUDE.md sits in its directory or above', () => {
  const root = makeRepo(
    {
      'AGENTS.md': 'root',
      'a/AGENTS.md': 'a',
      'b/CLAUDE.md': 'b',
      'b/AGENTS.md': 'b agents',
      'b/c/AGENTS.md': 'under b',
      'd/.claude/CLAUDE.md': 'd',
      'd/AGENTS.md': 'd agents',
    },
    { git: false },
  );
  assert.deepEqual(interop(root, listFiles(root)).agentsMdEffective, ['AGENTS.md', 'a/AGENTS.md']);
  writeFileSync(join(root, 'CLAUDE.md'), 'root claude');
  assert.deepEqual(interop(root, listFiles(root)).agentsMdEffective, []);
});

test('interop: rulesync, generator lines beyond the fifth ignored, "ruler" the word is not a generator', () => {
  const root = makeRepo(
    {
      '.rulesync/rules/overview.md': 'x',
      'CLAUDE.md': '# Title\n\nThe ruler of the realm.\n',
      'AGENTS.md': '<!-- This file is generated by rulesync. -->\n',
      'docs/CLAUDE.md': 'a\nb\nc\nd\ne\nGenerated by Ruler\n',
      '.cursor/rules/x.mdc': 'Auto-generated by rulesync from .rulesync/rules\n',
    },
    { git: false },
  );
  assert.deepEqual(interop(root, listFiles(root)), {
    ruler: false,
    rulesync: true,
    generated: ['.cursor/rules/x.mdc', 'AGENTS.md'],
    agentsMdEffective: [],
  });
});

test('interop: nothing present means all false and empty', () => {
  const root = makeRepo({ 'CLAUDE.md': 'plain\n' }, { git: false });
  assert.deepEqual(interop(root, listFiles(root)), { ruler: false, rulesync: false, generated: [], agentsMdEffective: [] });
});

// --- configOverlap ------------------------------------------------------------

test('configOverlap: three candidates on the fixture, the composition line is not one', () => {
  const root = materializeNoGit('overlap');
  const files = listFiles(root);
  const found = configOverlap(root, files, textsOf(root, files));
  assert.deepEqual(found, [
    { path: 'CLAUDE.md', line: 3, ruleText: 'Use 2-space indentation', enforcedBy: '.editorconfig indent_size = 2' },
    { path: 'CLAUDE.md', line: 4, ruleText: 'No semicolons', enforcedBy: '.prettierrc semi = false' },
    { path: 'CLAUDE.md', line: 5, ruleText: 'Enable TypeScript strict mode', enforcedBy: 'tsconfig.json strict = true' },
  ]);
});

test('configOverlap: no tool config means no candidates; rules inside fences are ignored', () => {
  const root = makeRepo({ 'CLAUDE.md': '- No semicolons\n- Use 4-space indentation\n' }, { git: false });
  const files = listFiles(root);
  assert.deepEqual(configOverlap(root, files, textsOf(root, files)), []);
  const fenced = makeRepo({ '.prettierrc': '{"semi": true}', 'CLAUDE.md': '```\nAlways use semicolons\n```\n' }, { git: false });
  const f2 = listFiles(fenced);
  assert.deepEqual(configOverlap(fenced, f2, textsOf(fenced, f2)), []);
});

test('configOverlap: quotes, trailing commas, line length, tab width, nullable from a JS prettier config', () => {
  const root = makeRepo(
    {
      'prettier.config.mjs': "export default { printWidth: 100, tabWidth: 4, singleQuote: true, trailingComma: 'all' };\n",
      '.editorconfig': 'root = true\n[*]\nmax_line_length = 100\n',
      'api/Api.csproj': '<Project><PropertyGroup><Nullable>enable</Nullable></PropertyGroup></Project>',
      'CLAUDE.md': [
        'Prefer single quotes.',
        'Always use trailing commas.',
        'Keep line length under 100 characters.',
        'Indent with 4 spaces.',
        'Enable nullable reference types.',
        'Prefer composition over inheritance.',
      ].join('\n'),
    },
    { git: false },
  );
  const files = listFiles(root);
  const found = configOverlap(root, files, textsOf(root, files));
  assert.deepEqual(
    found.map((c) => [c.line, c.enforcedBy]),
    [
      [1, 'prettier.config.mjs singleQuote = true'],
      [2, 'prettier.config.mjs trailingComma = "all"'],
      [3, '.editorconfig max_line_length = 100; prettier.config.mjs printWidth = 100'],
      [4, 'prettier.config.mjs tabWidth = 4'],
      [5, 'api/Api.csproj Nullable = enable'],
    ],
  );
});

test('configOverlap: prettier reads one config per directory, package.json first, as prettier does', () => {
  const root = makeRepo(
    {
      'package.json': '{"prettier":{"singleQuote":true}}',
      'prettier.config.mjs': 'export default { tabWidth: 4 };\n',
      'CLAUDE.md': 'Prefer single quotes.\nIndent with 4 spaces.\n',
    },
    { git: false },
  );
  const files = listFiles(root);
  assert.deepEqual(
    configOverlap(root, files, textsOf(root, files)).map((c) => [c.line, c.enforcedBy]),
    [[1, 'package.json singleQuote = true']],
  );
});

test('configOverlap: a config in an ancestor directory applies to a nested instruction file', () => {
  const root = makeRepo({ '.prettierrc': '{"semi": false}', 'web/CLAUDE.md': 'No semicolons.\n' }, { git: false });
  const files = listFiles(root);
  assert.deepEqual(
    configOverlap(root, files, textsOf(root, files)).map((c) => [c.path, c.enforcedBy]),
    [['web/CLAUDE.md', '.prettierrc semi = false']],
  );
});

test('frameworkDrift: a line about a version the repository moved off is history, in English and Ukrainian', () => {
  const lines = [
    'The services moved off .NET 7 last year.',
    'No image is on Vue 2 any more.',
    'React 16 is no longer used.',
    'We used to pin Nuxt 3 here.',
    'Сервіси більше не на .NET 7.',
    'Ми перейшли з Nuxt 3 на поточну версію.',
  ];
  const root = makeRepo(
    {
      'package.json': '{"dependencies":{"nuxt":"^4.0.0","vue":"^3.4.0","react":"^19.0.0"}}',
      'Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net9.0</TargetFramework></PropertyGroup></Project>\n',
      'CLAUDE.md': `${lines.join('\n')}\nThe API runs on .NET 7.\n`,
    },
    { git: false },
  );
  assert.deepEqual(drift(root), [{ path: 'CLAUDE.md', line: 7, name: '.NET', claimed: 7, actual: 9 }]);
});

test('frameworkDrift: "is used to" is the present tense, not history', () => {
  const root = makeRepo({ 'package.json': '{"devDependencies":{"vite":"^6.0.0"}}', 'CLAUDE.md': 'Vite 4 is used to build the frontend.\n' }, { git: false });
  assert.deepEqual(drift(root), [{ path: 'CLAUDE.md', line: 1, name: 'vite', claimed: 4, actual: 6 }]);
});
