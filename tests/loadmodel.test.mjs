import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listFiles } from '../src/files.mjs';
import { loadConfig } from '../src/config.mjs';
import { locales } from '../src/locales/index.mjs';
import { extractImports, lazyAreas, pathRules, startupSet, stripHtmlComments, truncation } from '../src/loadmodel.mjs';
import { makeRepo, materializeBloated } from './helpers.mjs';

const tmpHome = () => mkdtempSync(join(tmpdir(), 'agent-setup-home-'));

/** Context as the scanner builds it; `home` keeps the tests away from the real home directory. */
function ctxFor(root, { config = loadConfig(root), home = tmpHome(), ...rest } = {}) {
  return { config, files: listFiles(root), loc: locales(config.locales), home, ...rest };
}

const byPath = (files, path) => files.find((f) => f.path === path);

// --- locales ----------------------------------------------------------------

test('locales: en pack carries the brief values verbatim', () => {
  const loc = locales(['en']);
  assert.deepEqual(
    loc.safety.map(String),
    [
      '/\\bgit (commit|push|add|checkout|reset)\\b/',
      '/\\bnever\\b/i',
      '/\\bdo not\\b/i',
      '/\\bprod(uction)?\\b/i',
      '/\\b(secret|token|password)s?\\b/i',
      '/\\b(delete|drop)\\b/i',
      '/--force\\b/',
    ],
  );
  assert.deepEqual(
    loc.overBroad.map(String),
    [
      '/before (editing|changing|touching) any (file|code)/i',
      '/always read/i',
      '/before (any|every) (change|edit|task)/i',
      '/before planning/i',
    ],
  );
});

test('locales: uk pack is added to en, language-independent patterns are shared', () => {
  const loc = locales(['en', 'uk']);
  assert.equal(loc.safety.length, 12);
  assert.equal(loc.overBroad.length, 7);
  assert.ok(loc.safety.some((r) => r.test('ніколи не коміть')));
  assert.ok(loc.overBroad.some((r) => r.test('Перед будь-яким редагуванням прочитай усе')));
  assert.ok(loc.overBroad.some((r) => r.test('Завжди читай ADR')));
  assert.ok(locales(['uk']).safety.length === 5 && !locales(['uk']).safety.some((r) => r.test('never')));
  assert.deepEqual([...'## ADR-12 Use queues'.matchAll(loc.adrHeading)].map((m) => m[1]), ['12']);
  assert.ok(loc.placeholder.test('⚠️ TODO ⚠️') && loc.placeholder.test('fill <fill in>') && loc.placeholder.test('TBD'));
  assert.ok(loc.archive.test('docs/archive/x.md') && loc.archive.test('notes/2024-01-02-plan.md'));
  assert.ok(!loc.archive.test('docs/plan.md'));
});

test('locales: unknown names are ignored and reported; each call returns fresh RegExp objects', () => {
  const loc = locales(['de', 'en']);
  assert.deepEqual(loc.unknown, ['de']);
  assert.equal(loc.safety.length, 7);
  const again = locales(['en']);
  assert.notEqual(again.adrHeading, loc.adrHeading);
  assert.equal(again.adrHeading.lastIndex, 0);
});

// --- extractImports ----------------------------------------------------------

test('extractImports: targets with 1-based lines; punctuation trimmed', () => {
  const text = 'intro\n@docs/a.md\nsee (@b.md), and @~/.claude/me.md.\nlast @../x.md!\n';
  assert.deepEqual(extractImports(text), [
    { target: 'docs/a.md', line: 2 },
    { target: 'b.md', line: 3 },
    { target: '~/.claude/me.md', line: 3 },
    { target: '../x.md', line: 4 },
  ]);
});

test('extractImports: fenced blocks and inline code are not followed', () => {
  const text = [
    '@a.md',
    '```',
    '@fenced.md',
    '```',
    '~~~~',
    '@tilde.md',
    '~~~',
    '@still-inside.md',
    '~~~~',
    'text `@inline.md` and ``@double.md`` then @after.md',
    '',
  ].join('\n');
  assert.deepEqual(
    extractImports(text).map((i) => i.target),
    ['a.md', 'after.md'],
  );
});

test('extractImports: mentions, addresses and bare words are not imports', () => {
  assert.deepEqual(extractImports('ping @maintainer or me@example.com or (@team)'), []);
  assert.deepEqual(
    extractImports('@docs/GUIDE').map((i) => i.target),
    ['docs/GUIDE'],
  );
});

// --- truncation --------------------------------------------------------------

test('truncation: null at or under the limit (code points, not UTF-16 units)', () => {
  assert.equal(truncation('abc\n', 4, []), null);
  assert.equal(truncation('😀😀😀😀', 4, []), null);
  assert.notEqual(truncation('😀😀😀😀😀', 4, []), null);
});

test('truncation: cuts at a line boundary, reports the last delivered line and the lost chars', () => {
  const text = Array.from({ length: 10 }, (_, i) => `line${String(i + 1).padStart(2, '0')}xx`).join('\n') + '\n'; // 10 lines x 9 chars = 90
  const t = truncation(text, 40, []);
  assert.equal(t.cutLine, 4); // 4 lines x 9 = 36 <= 40, a fifth would make 45
  assert.equal(t.lostChars, 90 - 36);
  assert.deepEqual(t.lostSafetyHits, []);
});

test('truncation: a file of exactly the limit is not cut', () => {
  assert.equal(truncation('a'.repeat(100), 100, []), null);
  assert.notEqual(truncation('a'.repeat(101), 100, []), null);
});

test('truncation: safety words only count in the lost part, with line and matched word', () => {
  const lines = ['never early', 'filler', 'filler', 'Never run git commit now', 'plain', 'do not touch prod'];
  const safety = locales(['en']).safety;
  const t = truncation(lines.join('\n') + '\n', 30, safety);
  assert.equal(t.cutLine, 3); // 12 + 7 + 7 = 26 <= 30; the fourth line would make 51
  assert.deepEqual(
    t.lostSafetyHits.map((h) => [h.line, h.word]),
    [
      [4, 'git commit'],
      [4, 'Never'],
      [6, 'do not'],
      [6, 'prod'],
    ],
  );
});

test('truncation: a first line longer than the limit still reports a cut', () => {
  const t = truncation('x'.repeat(50) + '\nnever more\n', 10, locales(['en']).safety);
  assert.equal(t.cutLine, 1);
  assert.equal(t.lostChars, 62 - 10);
  assert.deepEqual(t.lostSafetyHits.map((h) => h.line), [2]);
});

// --- startupSet on the bloated fixture ----------------------------------------

test('startupSet from the root: ancestor, imports, personal, external, skipped, rules', () => {
  const root = materializeBloated();
  const set = startupSet(root, '', ctxFor(root));

  const claude = byPath(set, 'CLAUDE.md');
  assert.equal(claude.reason, 'ancestor');
  assert.equal(claude.status, 'ok');
  assert.equal(claude.personal, false);
  assert.ok(claude.chars > 0 && claude.tokens > 0 && claude.lines > 5);

  const registry = byPath(set, 'docs/registry.yaml');
  assert.equal(registry.reason, 'import');
  assert.equal(registry.hop, 1);
  assert.equal(registry.importedBy, 'CLAUDE.md');
  assert.equal(registry.chars, 9000);

  assert.equal(set.filter((f) => f.path === 'notes/a.md').length, 1);
  assert.equal(set.filter((f) => f.path === 'notes/b.md').length, 1);
  assert.equal(byPath(set, 'notes/a.md').hop, 1);
  assert.equal(byPath(set, 'notes/b.md').hop, 2);
  assert.equal(byPath(set, 'notes/b.md').importedBy, 'notes/a.md');

  const personal = byPath(set, '~/.claude/personal.md');
  assert.equal(personal.status, 'personal');
  assert.equal(personal.personal, true);
  assert.equal(personal.chars, 0);

  assert.equal(byPath(set, '../outside.md').status, 'external');
  const huge = byPath(set, 'web/huge.bin');
  assert.equal(huge.status, 'skipped');
  assert.equal(huge.skipReason, 'too-large');
  assert.equal(huge.chars, 0);

  assert.equal(byPath(set, '.claude/rules/always.md').reason, 'rule');
  assert.ok(byPath(set, '.claude/rules/broken.md'));
  assert.equal(byPath(set, '.claude/rules/style.md'), undefined);
  assert.equal(set.find((f) => /(^|\/)[xy]\.md$/.test(f.path)), undefined);
  assert.equal(set.find((f) => f.path === 'web/CLAUDE.md'), undefined);
});

test('startupSet from web/: ancestors load, imports of the ancestor CLAUDE.md do not', () => {
  const root = materializeBloated();
  const set = startupSet(root, 'web', ctxFor(root));
  assert.equal(byPath(set, 'CLAUDE.md').reason, 'ancestor');
  const own = byPath(set, 'web/CLAUDE.md');
  assert.equal(own.reason, 'ancestor');
  assert.equal(own.chars, 160000); // startup files are modelled whole: delivered whole up to 45,000 chars (measured); larger untested
  assert.equal(byPath(set, 'docs/registry.yaml'), undefined);
  assert.equal(byPath(set, 'notes/a.md'), undefined);
  assert.ok(byPath(set, '.claude/rules/always.md'));
  assert.ok(byPath(set, '.claude/rules/broken.md'));
});

test('startupSet from web/ with facts.ancestorImportsLoad: ancestor imports load too', () => {
  const root = materializeBloated();
  const config = loadConfig(root);
  config.facts.ancestorImportsLoad = true;
  const set = startupSet(root, 'web', ctxFor(root, { config }));
  assert.equal(byPath(set, 'docs/registry.yaml').importedBy, 'CLAUDE.md');
});

test('startupSet: startDir spelled "." or "web/" is the same as "" and "web"', () => {
  const root = materializeBloated();
  const ctx = ctxFor(root);
  assert.deepEqual(startupSet(root, '.', ctx), startupSet(root, '', ctx));
  assert.deepEqual(startupSet(root, './web/', ctx), startupSet(root, 'web', ctx));
});

test('startupSet: inheritDotClaudeFromAncestors=false drops ancestor rules, keeps ancestor CLAUDE.md', () => {
  const root = materializeBloated();
  const config = loadConfig(root);
  config.facts.inheritDotClaudeFromAncestors = false;
  const set = startupSet(root, 'web', ctxFor(root, { config }));
  assert.ok(byPath(set, 'CLAUDE.md'));
  assert.equal(byPath(set, '.claude/rules/always.md'), undefined);
});

test('startupSet: CLAUDE.local.md is personal and found even when git ignores it', () => {
  const root = makeRepo({ 'CLAUDE.md': '# Root\n', '.gitignore': 'CLAUDE.local.md\n', 'CLAUDE.local.md': 'mine\n' });
  const ctx = ctxFor(root);
  assert.equal(ctx.files.all.has('CLAUDE.local.md'), false);
  const local = byPath(startupSet(root, '', ctx), 'CLAUDE.local.md');
  assert.equal(local.personal, true);
  assert.equal(local.reason, 'personal');
  assert.equal(local.status, 'personal');
  assert.equal(local.chars, 5);
});

test('startupSet: a ~/ import is measured from the home directory when the file exists', () => {
  const root = makeRepo({ 'CLAUDE.md': '@~/notes/me.md\n' });
  const home = tmpHome();
  mkdirSync(join(home, 'notes'));
  writeFileSync(join(home, 'notes', 'me.md'), 'hello\n');
  const f = byPath(startupSet(root, '', ctxFor(root, { home })), '~/notes/me.md');
  assert.equal(f.status, 'personal');
  assert.equal(f.chars, 6);
});

test('startupSet: missing imports are reported; extensionless non-files are not imports', () => {
  const root = makeRepo({ 'CLAUDE.md': 'see @docs/gone.md and @angular/core and @docs/\n' });
  const set = startupSet(root, '', ctxFor(root));
  assert.equal(byPath(set, 'docs/gone.md').status, 'missing');
  assert.equal(byPath(set, 'angular/core'), undefined);
});

test('startupSet: imports follow up to 4 hops; hop 5 is reported skipped, not loaded', () => {
  const root = makeRepo({
    'CLAUDE.md': '@h1.md\n',
    'h1.md': '@h2.md\n',
    'h2.md': '@h3.md\n',
    'h3.md': '@h4.md\n',
    'h4.md': '@h5.md\n',
    'h5.md': '@h6.md\n',
    'h6.md': 'end\n',
  });
  const set = startupSet(root, '', ctxFor(root));
  assert.equal(byPath(set, 'h4.md').status, 'ok');
  assert.equal(byPath(set, 'h4.md').hop, 4);
  const h5 = byPath(set, 'h5.md');
  assert.equal(h5.status, 'skipped');
  assert.equal(h5.skipReason, 'max-hops');
  assert.equal(h5.hop, 5);
  assert.equal(byPath(set, 'h6.md'), undefined);
});

test('startupSet: a file imported twice, or an import cycle through the root, loads once', () => {
  const root = makeRepo({ 'CLAUDE.md': '@a.md\n@b.md\n', 'a.md': '@shared.md\n', 'b.md': '@shared.md\n@CLAUDE.md\n', 'shared.md': 's\n' });
  const set = startupSet(root, '', ctxFor(root));
  for (const p of ['CLAUDE.md', 'a.md', 'b.md', 'shared.md']) assert.equal(set.filter((f) => f.path === p).length, 1, p);
  assert.equal(byPath(set, 'shared.md').importedBy, 'a.md');
});

test('startupSet: imports resolve relative to the importing file', () => {
  const root = makeRepo({ 'CLAUDE.md': '@docs/index.md\n', 'docs/index.md': '@../shared/x.md\n@sibling.md\n', 'shared/x.md': 'x\n', 'docs/sibling.md': 's\n' });
  const set = startupSet(root, '', ctxFor(root));
  assert.equal(byPath(set, 'shared/x.md').status, 'ok');
  assert.equal(byPath(set, 'docs/sibling.md').status, 'ok');
});

test('startupSet: a rule delivers its body; unparseable frontmatter keeps the whole file; paths rules stay out', () => {
  const root = makeRepo({
    'CLAUDE.md': '# R\n',
    '.claude/rules/described.md': '---\ndescription: Team habits\n---\nBe kind.\n',
    '.claude/rules/nested/deep.md': 'Deep rule.\n',
    '.claude/rules/scoped.md': '---\npaths:\n  - src/**\n---\nOnly for src.\n',
    '.claude/rules/empty-paths.md': '---\npaths:\n---\nStill always on.\n',
    '.claude/rules/broken.md': '---\npaths: [a\n---\nBroken.\n',
    '.claude/rules/not-md.txt': 'ignored\n',
  });
  const set = startupSet(root, '', ctxFor(root));
  assert.equal(byPath(set, '.claude/rules/described.md').chars, 'Be kind.\n'.length);
  assert.ok(byPath(set, '.claude/rules/nested/deep.md'));
  assert.equal(byPath(set, '.claude/rules/scoped.md'), undefined);
  assert.ok(byPath(set, '.claude/rules/empty-paths.md'));
  assert.equal(byPath(set, '.claude/rules/broken.md').chars, '---\npaths: [a\n---\nBroken.\n'.length);
  assert.equal(byPath(set, '.claude/rules/not-md.txt'), undefined);
});

test('startupSet: an oversize CLAUDE.md is reported skipped, not dropped', () => {
  const root = makeRepo({ 'CLAUDE.md': 'a'.repeat(4 * 1024 * 1024 + 1) });
  const f = byPath(startupSet(root, '', ctxFor(root)), 'CLAUDE.md');
  assert.equal(f.status, 'skipped');
  assert.equal(f.skipReason, 'too-large');
});

// --- pathRules ------------------------------------------------------------------

test('pathRules on the bloated fixture: style.md matches 40 vue files, mixed concern', () => {
  const root = materializeBloated();
  const ctx = ctxFor(root);
  const rules = pathRules(root, '', ctx);
  const style = rules.find((r) => r.path === '.claude/rules/style.md');
  assert.deepEqual(style.globs, ['**/*.vue']);
  assert.equal(style.matchCount, 40);
  assert.equal(style.mixedConcern, true);
  assert.equal(style.parseError, null);
  assert.ok(style.chars > 0 && style.tokens > 0);
  assert.equal(style.chars, '# Vue style\n\nUse the composition API and keep templates flat.\n'.length);
  // literal prefix of **/*.vue is the repo root: share = vue files / tracked files
  assert.equal(style.matchShare, 40 / ctx.files.tracked.size);
  assert.equal(rules.find((r) => r.path === '.claude/rules/always.md'), undefined);
});

test('pathRules: a rule with unparseable frontmatter is listed with its parse error', () => {
  const root = materializeBloated();
  const broken = pathRules(root, '', ctxFor(root)).find((r) => r.path === '.claude/rules/broken.md');
  assert.match(broken.parseError, /paths/);
  assert.deepEqual(broken.globs, []);
  assert.equal(broken.matchCount, 0);
  assert.equal(broken.mixedConcern, false);
});

test('pathRules: matchShare divides by tracked files under the deepest literal directory prefix', () => {
  const root = makeRepo({
    '.claude/rules/ts.md': '---\npaths: ["web/src/**/*.ts", "web/src/lib/*.ts"]\n---\nTs rule\n',
    'web/src/a.ts': '',
    'web/src/b.ts': '',
    'web/src/lib/c.ts': '',
    'web/src/readme.md': '',
    'web/other.txt': '',
    'api/x.ts': '',
  });
  const [rule] = pathRules(root, '', ctxFor(root));
  assert.equal(rule.matchCount, 3);
  assert.equal(rule.matchShare, 3 / 4); // 4 tracked files under web/src
});

test('pathRules: a literal path glob and braces degrade to the nearest literal directory', () => {
  const root = makeRepo({
    '.claude/rules/one.md': '---\npaths: ["docs/guide.md"]\n---\nx\n',
    '.claude/rules/two.md': '---\npaths: "{a,b}/**/*.ts, c/*.ts"\n---\nx\n',
    'docs/guide.md': '',
    'docs/other.md': '',
    'a/x.ts': '',
    'c/y.ts': '',
    'z.txt': '',
  });
  const rules = pathRules(root, '', ctxFor(root));
  const one = rules.find((r) => r.path.endsWith('one.md'));
  const two = rules.find((r) => r.path.endsWith('two.md'));
  assert.equal(one.matchCount, 1);
  assert.equal(one.matchShare, 1 / 2);
  assert.deepEqual(two.globs, ['{a,b}/**/*.ts', 'c/*.ts']);
  assert.equal(two.matchCount, 2);
  assert.equal(two.matchShare, 2 / 7); // no common literal prefix: every tracked file
});

test('pathRules: without git the walked files count', () => {
  const root = makeRepo(
    { '.claude/rules/r.md': '---\npaths: ["**/*.ts"]\n---\nr\n', 'a.ts': '', 'b/c.ts': '', 'd.md': '' },
    { git: false },
  );
  const [rule] = pathRules(root, '', ctxFor(root));
  assert.equal(rule.matchCount, 2);
});

test('pathRules from a subdirectory: ancestor rules apply when .claude is inherited', () => {
  const root = materializeBloated();
  const ctx = ctxFor(root);
  assert.ok(pathRules(root, 'web', ctx).some((r) => r.path === '.claude/rules/style.md'));
  const config = loadConfig(root);
  config.facts.inheritDotClaudeFromAncestors = false;
  assert.deepEqual(pathRules(root, 'web', ctxFor(root, { config })), []);
});

// --- lazyAreas --------------------------------------------------------------------

test('lazyAreas: web is cut on 1M and 200K windows, the lost tail holds "git commit"', () => {
  const root = materializeBloated();
  const areas = lazyAreas(root, '', ctxFor(root));
  assert.deepEqual(
    areas.map((a) => a.dir),
    ['api', 'web'],
  );
  const web = areas.find((a) => a.dir === 'web');
  assert.deepEqual(web.files.map((f) => f.path), ['web/CLAUDE.md']);
  assert.equal(web.files[0].chars, 160000);
  assert.equal(web.chars, 160000);
  assert.equal(web.tokens, web.files[0].tokens);

  const big = web.truncation.find((x) => x.window === '1M');
  assert.equal(big.path, 'web/CLAUDE.md');
  assert.equal(big.t.cutLine, 3000); // header line (11 chars) + 2,999 lines of 50 chars = 149,961 <= 150,000
  assert.equal(big.t.lostChars, 160000 - 149961);
  assert.ok(big.t.lostSafetyHits.some((h) => h.word === 'git commit' && h.line === 3101));
  assert.ok(big.t.lostSafetyHits.every((h) => h.line > big.t.cutLine));

  const small = web.truncation.find((x) => x.window === '200K');
  assert.ok(small.t.lostChars > big.t.lostChars);
  assert.equal(web.truncation.length, 2);
});

test('lazyAreas: api (45,000 chars) is cut only on 200K-window models', () => {
  const root = materializeBloated();
  const api = lazyAreas(root, '', ctxFor(root)).find((a) => a.dir === 'api');
  assert.deepEqual(api.truncation.map((x) => x.window), ['200K']);
  assert.equal(api.truncation[0].path, 'api/CLAUDE.md');
  assert.ok(api.truncation[0].t.lostSafetyHits.some((h) => h.word === 'Do not'));
});

test('lazyAreas: a 200K-window config reports a single 200K entry per cut file', () => {
  const root = materializeBloated();
  writeFileSync(join(root, '.agent-setup.json'), '{"contextWindow":200000}');
  const areas = lazyAreas(root, '', ctxFor(root));
  assert.deepEqual(areas.find((a) => a.dir === 'api').truncation.map((x) => x.window), ['200K']);
  assert.deepEqual(areas.find((a) => a.dir === 'web').truncation.map((x) => x.window), ['200K']);
});

test('lazyAreas: only areas below the start directory; the start directory itself is startup', () => {
  const root = materializeBloated();
  assert.deepEqual(lazyAreas(root, 'web', ctxFor(root)), []);
  assert.deepEqual(lazyAreas(root, 'api', ctxFor(root)), []);
});

test('lazyAreas: imports load with the area file; files already loaded at startup are not counted again', () => {
  const root = makeRepo({
    'CLAUDE.md': '@shared/common.md\n',
    'shared/common.md': 'common\n',
    'app/CLAUDE.md': '@../shared/common.md\n@local.md\n',
    'app/local.md': 'local rules\n',
  });
  const [app] = lazyAreas(root, '', ctxFor(root));
  assert.deepEqual(app.files.map((f) => [f.path, f.reason]), [
    ['app/CLAUDE.md', 'ancestor'],
    ['app/local.md', 'import'],
  ]);
  assert.equal(app.chars, app.files[0].chars + app.files[1].chars);
  assert.deepEqual(app.truncation, []);
});

test('lazyAreas: skills of an area come from ctx.listSkills (optional, model-invocable only)', () => {
  const root = makeRepo({ 'app/CLAUDE.md': '# App\n', 'app/.claude/skills/x/SKILL.md': 'x', 'lib/.claude/skills/y/SKILL.md': 'y' });
  assert.deepEqual(lazyAreas(root, '', ctxFor(root)).map((a) => a.dir), ['app']);
  const calls = [];
  const listSkills = (r, dir) => {
    calls.push(dir);
    if (dir === 'app') {
      return [
        { name: 'x', path: 'app/.claude/skills/x/SKILL.md', modelInvocable: true, descChars: 120, tokens: 30, parseError: null },
        { name: 'quiet', path: 'app/.claude/skills/quiet/SKILL.md', modelInvocable: false, descChars: 90, tokens: 0, parseError: null },
      ];
    }
    return [{ name: 'y', path: 'lib/.claude/skills/y/SKILL.md', modelInvocable: true, descChars: 50, tokens: 12, parseError: null }];
  };
  const areas = lazyAreas(root, '', ctxFor(root, { listSkills }));
  assert.deepEqual(areas.map((a) => a.dir), ['app', 'lib']);
  assert.deepEqual(calls.sort(), ['app', 'lib']);
  const app = areas[0];
  const skill = byPath(app.files, 'app/.claude/skills/x/SKILL.md');
  assert.equal(skill.reason, 'skill-listing');
  assert.equal(skill.tokens, 30);
  assert.equal(skill.diskChars, 120);
  assert.equal(byPath(app.files, 'app/.claude/skills/quiet/SKILL.md'), undefined);
  assert.equal(app.tokens, byPath(app.files, 'app/CLAUDE.md').tokens + 30);
  assert.deepEqual(areas[1].files.map((f) => f.reason), ['skill-listing']);
});

// --- Cyrillic word boundaries (R15a) ------------------------------------------------

test('uk safety: "прод" is the production environment as a whole word, "продукт" is not', () => {
  const prod = locales(['uk']).safety.find((r) => r.test('на проді'));
  assert.ok(prod, 'a pattern must match "на проді"');
  for (const yes of ['не деплой на проді', 'не чіпай прод', 'з прода', 'тільки на проду.', 'прод-середовище', 'Продакшн закритий', 'у продакшені']) {
    assert.ok(locales(['uk']).safety.some((r) => r.test(yes)), yes);
  }
  for (const no of ['продукт готовий', 'продуктивність', 'продавець', 'виробництво', 'репрод']) {
    assert.ok(!prod.test(no), no);
  }
  assert.ok(!locales(['uk']).safety.some((r) => r.test('продукт готовий')));
});

// --- .claude/CLAUDE.md, block HTML comments, nested CLAUDE.local.md (R15b, R15c, ruling 4) ---

test('startupSet: .claude/CLAUDE.md loads like CLAUDE.md, ancestors included, with its imports', () => {
  const root = makeRepo({ 'CLAUDE.md': '# Root\n', '.claude/CLAUDE.md': '@../notes.md\n', 'notes.md': 'n\n', 'web/.claude/CLAUDE.md': '# Web\n' });
  const set = startupSet(root, 'web', ctxFor(root));
  assert.equal(byPath(set, '.claude/CLAUDE.md').reason, 'ancestor');
  assert.equal(byPath(set, 'web/.claude/CLAUDE.md').reason, 'ancestor');
  assert.equal(byPath(set, 'notes.md'), undefined); // ancestor imports do not load
  assert.equal(byPath(startupSet(root, '', ctxFor(root)), 'notes.md').importedBy, '.claude/CLAUDE.md');
});

test('lazyAreas: an area can be introduced by .claude/CLAUDE.md; nested CLAUDE.local.md joins as personal', () => {
  const root = makeRepo({
    'app/.claude/CLAUDE.md': '# App rules\n',
    'lib/CLAUDE.md': '# Lib\n',
    'lib/CLAUDE.local.md': 'my notes\n@mine.md\n',
    'lib/mine.md': 'm\n',
    '.gitignore': 'lib/CLAUDE.local.md\n',
  });
  const areas = lazyAreas(root, '', ctxFor(root));
  assert.deepEqual(areas.map((a) => a.dir), ['app', 'lib']);
  assert.deepEqual(areas[0].files.map((f) => f.path), ['app/.claude/CLAUDE.md']);
  const local = byPath(areas[1].files, 'lib/CLAUDE.local.md');
  assert.equal(local.personal, true);
  assert.equal(local.status, 'personal');
  assert.equal(byPath(areas[1].files, 'lib/mine.md').importedBy, 'lib/CLAUDE.local.md');
});

test('stripHtmlComments: removes block comments, keeps fenced ones, inline ones and unclosed ones', () => {
  const text = [
    'keep 1',
    '<!-- one line -->',
    '<!--',
    'multi',
    'line -->',
    '  <!-- indented -->',
    'text <!-- inline --> more',
    '<!-- trailing --> text',
    '```',
    '<!-- in fence -->',
    '```',
    '<!-- never closed',
    'tail',
  ].join('\n');
  assert.equal(
    stripHtmlComments(text),
    ['keep 1', 'text <!-- inline --> more', '<!-- trailing --> text', '```', '<!-- in fence -->', '```', '<!-- never closed', 'tail'].join('\n'),
  );
});

test('a 2,000-char block HTML comment costs nothing; one inside a fence still counts; diskChars keeps the file size', () => {
  const comment = `<!--\n${'maintainer note '.repeat(133)}\n-->\n`;
  const fenced = `\`\`\`\n${comment}\`\`\`\n`;
  const root = makeRepo({ 'CLAUDE.md': `# T\n\n${comment}Rule.\n`, 'web/CLAUDE.md': `# T\n\n${fenced}Rule.\n` });
  const ctx = ctxFor(root);
  assert.ok(comment.length > 1990);
  const plain = byPath(startupSet(root, '', ctx), 'CLAUDE.md');
  assert.equal(plain.chars, '# T\n\nRule.\n'.length);
  assert.equal(plain.diskChars, plain.chars + comment.length);
  assert.ok(plain.tokens <= 4);
  const [area] = lazyAreas(root, '', ctx);
  const f = area.files[0];
  assert.equal(f.chars, f.diskChars);
  assert.ok(f.chars > 2000 && f.tokens > 500);
});

test('diskChars: frontmatter is stripped from a rule but its disk size is kept; unloaded entries have 0', () => {
  const root = makeRepo({ 'CLAUDE.md': '@gone.md\n', '.claude/rules/r.md': '---\ndescription: x\n---\nBody\n' });
  const set = startupSet(root, '', ctxFor(root));
  const rule = byPath(set, '.claude/rules/r.md');
  assert.equal(rule.chars, 5);
  assert.equal(rule.diskChars, '---\ndescription: x\n---\nBody\n'.length);
  assert.equal(byPath(set, 'gone.md').diskChars, 0);
});

// --- review fixes: disk line numbers, import targets ---------------------------------

test('lazyAreas: truncation lines are disk lines even when a block comment precedes the cut', () => {
  const body = Array.from({ length: 30 }, (_, i) => `fill${String(i).padStart(2, '0')}`.padEnd(9, '.')).join('\n');
  const root = makeRepo({
    '.agent-setup.json': '{"truncationLimit":100,"truncationLimit200k":100}',
    'app/CLAUDE.md': `<!--\na\nb\nc\n-->\n${body}\nnever touch prod\n`,
  });
  const [area] = lazyAreas(root, '', ctxFor(root));
  assert.equal(area.truncation.length, 1);
  const { t } = area.truncation[0];
  assert.equal(t.cutLine, 5 + 10); // 10 injected lines of 10 chars fit; 5 comment lines come first on disk
  assert.deepEqual(
    t.lostSafetyHits.map((h) => [h.line, h.word]),
    [
      [36, 'never'],
      [36, 'prod'],
    ],
  );
});

test('extractImports: a markdown link target is not part of the import; targets stop at brackets', () => {
  assert.deepEqual(extractImports('see [@docs/a.md](docs/a.md) and (@b.md)'), [
    { target: 'docs/a.md', line: 1 },
    { target: 'b.md', line: 1 },
  ]);
});

test('startupSet: prose like @user.name or @config.toml is not a missing import; real pointers are', () => {
  const root = makeRepo({
    'CLAUDE.md': 'ask @user.name or @angular/core; see @config.toml, @gone.md and @docs/gone.toml and @./x.cfg\n',
    'real.cfg': '',
  });
  const set = startupSet(root, '', ctxFor(root));
  assert.deepEqual(
    set.filter((f) => f.status === 'missing').map((f) => f.path),
    ['gone.md', 'docs/gone.toml', 'x.cfg'],
  );
});

test('startupSet: an existing bare file without a document extension still loads', () => {
  const root = makeRepo({ 'CLAUDE.md': 'see @config.toml\n', 'config.toml': 'a = 1\n' });
  assert.equal(byPath(startupSet(root, '', ctxFor(root)), 'config.toml').status, 'ok');
});
