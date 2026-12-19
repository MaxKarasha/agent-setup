import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULTS, loadConfig } from '../src/config.mjs';
import { contextShare, costOf, loadPricing, pricesFor } from '../src/cost.mjs';
import { maturity } from '../src/maturity.mjs';
import { scan } from '../src/scan.mjs';
import { makeRepo, materialize, materializeBloated, ROOT, tempDir } from './helpers.mjs';

const HOME = tempDir('agent-setup-home-'); // empty: the real ~/.claude never leaks into a test
const run = (root, opts = {}) => scan(root, { home: HOME, ...opts });
const OPUS = { input: 4, cacheWrite5m: 5, cacheRead: 0.2 };
const CFG = { turnsPerSession: 40, cacheExpiriesPerSession: 2, sessionsPerDevDay: 6, workDaysPerMonth: 21, developers: 10 };
const near = (actual, expected, eps = 1e-9) => assert.ok(Math.abs(actual - expected) < eps, `${actual} is not ${expected}`);

// --- pricing.json --------------------------------------------------------------------------------

test('pricing.json holds the dated prices and their source', () => {
  const p = JSON.parse(readFileSync(join(ROOT, 'pricing.json'), 'utf8'));
  assert.equal(p.date, '2026-12-19');
  assert.equal(p.source, 'https://platform.claude.com/docs/en/about-claude/pricing');
  assert.equal(p.unit, 'USD per MTok');
  assert.deepEqual(p.models, {
    'claude-opus-5-5': { input: 4, cacheWrite5m: 5, cacheRead: 0.2 },
    'claude-sonnet-5-5': { input: 2, cacheWrite5m: 2.5, cacheRead: 0.1 },
    'claude-haiku-5-5': { input: 0.1, cacheWrite5m: 0.125, cacheRead: 0.01 },
  });
  assert.match(p.notes.join(' '), /30%/);
  assert.match(p.notes.join(' '), /100k/);
});

test('loadPricing reads pricing.json; pricesFor finds the configured model and nothing else', () => {
  const pricing = loadPricing();
  assert.equal(pricing.date, '2026-12-19');
  assert.deepEqual(pricesFor(pricing, DEFAULTS.cost.model), OPUS);
  assert.equal(pricesFor(pricing, 'claude-unknown'), null);
  assert.equal(pricesFor(pricing, '__proto__'), null);
});

// --- costOf --------------------------------------------------------------------------------------

test('costOf: 10000 tokens on Opus 5.5 is $0.224 a session and $282.24 a team-month', () => {
  const c = costOf(10000, CFG, OPUS);
  assert.equal(c.label, 'estimated');
  near(c.perSession, 0.224, 5e-4);
  assert.equal(c.perSession.toFixed(3), '0.224');
  near(c.perDevMonth, 0.224 * 6 * 21);
  near(c.perTeamMonth, 282.24);
  assert.ok(Array.isArray(c.assumptions) && c.assumptions.length > 0);
});

test('costOf: assumptions state the inputs, the caching model and that the numbers are estimates', () => {
  const text = costOf(10000, CFG, OPUS).assumptions.join('\n');
  for (const part of ['10,000', '40 turns', '2 cache', '6 sessions', '21 working days', '10 developers', 'estimated', 'cache read']) {
    assert.ok(text.includes(part), `assumptions lack "${part}":\n${text}`);
  }
  assert.match(text, /30%/); // tokenizer note
});

test('costOf: zero tokens cost nothing; more tokens never cost less', () => {
  const zero = costOf(0, CFG, OPUS);
  assert.equal(zero.perSession, 0);
  assert.equal(zero.perTeamMonth, 0);
  assert.ok(costOf(2000, CFG, OPUS).perTeamMonth < costOf(4000, CFG, OPUS).perTeamMonth);
});

test('costOf: cache writes never exceed the turns of a session, and reads are never negative', () => {
  const short = costOf(1000, { ...CFG, turnsPerSession: 2, cacheExpiriesPerSession: 5 }, OPUS);
  near(short.perSession, (1000 * 2 * 5) / 1e6); // 2 turns: 2 writes, no reads
  assert.match(short.assumptions.join('\n'), /\b2 cache writes\b.*\b0 cache reads\b/);
  near(costOf(1000, { ...CFG, turnsPerSession: 1 }, OPUS).perSession, (1000 * 1 * 5) / 1e6); // one write, nothing to read
  assert.equal(costOf(1000, { ...CFG, turnsPerSession: 0 }, OPUS).perSession, 0);
  const brief = costOf(10000, CFG, OPUS).assumptions.join('\n');
  assert.match(brief, /\b3 cache writes\b.*\b37 cache reads\b/);
});

test('costOf: the default config prices a 3,000-token start well under a dollar a session', () => {
  const c = costOf(3000, DEFAULTS.cost, pricesFor(loadPricing(), DEFAULTS.cost.model));
  assert.ok(c.perSession < 0.1);
  assert.ok(c.perTeamMonth > 0);
});

test('costOf: without a usable price the amounts are null, with a "no price" line, and it never throws', () => {
  for (const prices of [null, undefined, { input: 4 }, { input: 4, cacheWrite5m: 5, cacheRead: 'x' }]) {
    const c = costOf(1000, { ...CFG, model: 'claude-future-9' }, prices);
    assert.equal(c.perSession, null);
    assert.equal(c.perDevMonth, null);
    assert.equal(c.perTeamMonth, null);
    assert.equal(c.label, 'estimated');
    assert.deepEqual(c.assumptions.length, 1);
    assert.match(c.assumptions[0], /no price for claude-future-9/);
  }
});

test('pricesFor: cost.prices lays over the shipped price of a known model, key by key', () => {
  const pricing = loadPricing();
  assert.deepEqual(pricesFor(pricing, 'claude-opus-5-5', { 'claude-opus-5-5': { cacheRead: 0.5 } }), { input: 4, cacheWrite5m: 5, cacheRead: 0.5 });
  assert.deepEqual(pricesFor(pricing, 'claude-opus-5-5', { 'claude-sonnet-5-5': { input: 9 } }), OPUS); // another model's override
});

test('pricesFor: an unknown model needs a complete override', () => {
  const pricing = loadPricing();
  assert.equal(pricesFor(pricing, 'in-house', { 'in-house': { input: 1 } }), null);
  const full = { input: 1, cacheWrite5m: 1.25, cacheRead: 0.1 };
  assert.deepEqual(pricesFor(pricing, 'in-house', { 'in-house': full }), full);
  const c = costOf(10000, { ...CFG, model: 'in-house', prices: { 'in-house': full } }, pricesFor(pricing, 'in-house', { 'in-house': full }));
  assert.equal(typeof c.perTeamMonth, 'number');
  assert.match(c.assumptions.join('\n'), /overridden in \.agent-setup\.json/);
  assert.equal(pricesFor(pricing, 'in-house'), null);
});

test('cost.prices in .agent-setup.json is loaded, merged and validated', () => {
  const load = (cost) => loadConfig(makeRepo({ '.agent-setup.json': JSON.stringify({ cost }) }, { git: false }));
  const cfg = load({ prices: { 'claude-opus-5-5': { cacheRead: 0.3 } } });
  assert.deepEqual(cfg.cost.prices, { 'claude-opus-5-5': { cacheRead: 0.3 } });
  assert.equal(cfg.cost.developers, 10); // the rest of cost keeps its defaults
  assert.deepEqual(DEFAULTS.cost.prices, {});
  assert.throws(() => load({ prices: [] }), /cost\.prices must be an object/);
  assert.throws(() => load({ prices: { m: 4 } }), /cost\.prices\.m must be an object/);
  assert.throws(() => load({ prices: { m: { input: -1 } } }), /cost\.prices\.m\.input must be a number of 0 or more/);
  assert.throws(() => load({ prices: { m: { input: '4' } } }), /cost\.prices\.m\.input/);
  assert.throws(() => load({ prices: { m: { cachRead: 1 } } }), /not a price key/);
});

// --- contextShare --------------------------------------------------------------------------------

test('contextShare is a percent with one decimal', () => {
  assert.equal(contextShare(5000, 200000), 2.5);
  assert.equal(contextShare(2760, 1000000), 0.3);
  assert.equal(contextShare(0, 200000), 0);
  assert.equal(contextShare(1234, 200000), 0.6);
});

test('contextShare defaults to the configured context window', () => {
  assert.equal(contextShare(10000), contextShare(10000, DEFAULTS.contextWindow));
  assert.equal(contextShare(10000), 1);
});

// --- maturity ------------------------------------------------------------------------------------

test('maturity: a repository without instruction files is level 0, with or without the path', () => {
  const r = run(materialize('empty'));
  assert.equal(maturity(r, { root: materialize('empty') }).level, 0);
  const m = maturity(r);
  assert.equal(m.level, 0);
  assert.equal(m.reason, undefined);
  assert.equal(m.levels.length, 5);
  assert.equal(m.levels[0].checks[0].pass, false);
});

test('maturity: the healthy fixture reaches at least level 2, each check named and answered', () => {
  const root = materialize('healthy-nonstandard');
  const m = maturity(run(root), { root });
  assert.ok(m.level >= 2, `level ${m.level}`);
  for (const level of m.levels) {
    assert.ok(level.checks.length > 0);
    for (const c of level.checks) {
      assert.match(c.name, /^[A-Z]/);
      assert.ok(c.pass === true || c.pass === false || c.pass === null);
    }
  }
});

test('maturity: bloated is held at level 1 by budget and truncation', () => {
  const root = materializeBloated();
  const m = maturity(run(root), { root });
  assert.equal(m.level, 1);
  assert.equal(m.levels[1].reached, false);
  assert.ok(m.levels[1].checks.every((c) => c.pass === false));
});

test('maturity: skipped checks count in neither passed nor total', () => {
  const root = materialize('healthy-nonstandard');
  const l3 = maturity(run(root), { root }).levels[2];
  const skipped = l3.checks.filter((c) => c.pass === null).length;
  assert.ok(skipped >= 1);
  assert.equal(l3.total, l3.checks.length - skipped);
  assert.equal(l3.passed, l3.checks.filter((c) => c.pass === true).length);
});

test('maturity: PB101 is skipped until the findings were judged, then a confirmed one fails L3', () => {
  const r = run(materialize('healthy-nonstandard'));
  const pb101 = (m) => m.levels[2].checks.find((c) => /PB101/.test(c.name));
  assert.equal(pb101(maturity(r)).pass, null);
  assert.equal(pb101(maturity(r, { judged: true })).pass, true);
  const confirmed = { ...r, findings: [...r.findings, { id: 'PB101', severity: 'medium', file: 'CLAUDE.md', line: 3 }] };
  assert.equal(pb101(maturity(confirmed)).pass, false); // a PB1xx finding means the model judged
});

test('maturity: three ADRs without a decisions view fail that check; fewer than three are not applicable', () => {
  const adr = (n) => `# ADR-000${n}: Choice ${n}\n\nStatus: accepted\n\n## Alternatives considered\n\nNone.\n`;
  const files = { 'CLAUDE.md': '# Project\n\nUse the build script.\n' };
  for (const n of [1, 2, 3]) files[`docs/adr/000${n}-choice.md`] = adr(n);
  const view = (r) => maturity(r).levels[2].checks.find((c) => /decisions view/i.test(c.name));
  assert.equal(view(run(makeRepo(files))).pass, false);
  assert.equal(view(run(makeRepo({ ...files, 'docs/adr/README.md': '# Decisions\n\n- ADR-0001\n- ADR-0002\n- ADR-0003\n' }))).pass, true);
  delete files['docs/adr/0003-choice.md'];
  assert.equal(view(run(makeRepo(files))).pass, null);
});

// L4 and L5 read the repository: the scan carries no CI files or `.agent-setup/` entries.
const REGISTRY = '| ID | Rule | Scope | Tier | Enforced by | Source |\n| --- | --- | --- | --- | --- | --- |\n| R1 | Name the owner in every handler | api | T2 | `review` | - |\n';
const HOOK_SETTINGS = JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'node lint.mjs' }] }] } });
const CI = 'jobs:\n  check:\n    steps:\n      - run: npx agent-setup check\n';
const L4_FILES = {
  'CLAUDE.md': '# Project\n\nRun the tests before you finish.\n',
  'docs/rules/INDEX.md': REGISTRY,
  '.claude/settings.json': HOOK_SETTINGS,
  '.github/workflows/ci.yml': CI,
};
const l4 = (files, opts = {}) => {
  const root = makeRepo(files);
  return maturity(run(root), { root, ...opts }).levels[3];
};
const passes = (level) => level.checks.map((c) => c.pass);

test('maturity L4: CI check, review-enforced rule and edit-time hook together reach level 4', () => {
  const root = makeRepo(L4_FILES);
  const m = maturity(run(root), { root });
  assert.deepEqual(passes(m.levels[3]), [true, true, true]);
  assert.equal(m.levels[3].reached, true);
  assert.equal(m.level, 4);
});

test('maturity L4: two of three checks is 67%, not reached', () => {
  for (const drop of ['.github/workflows/ci.yml', 'docs/rules/INDEX.md', '.claude/settings.json']) {
    const files = { ...L4_FILES };
    delete files[drop];
    const level = l4(files);
    assert.equal(level.passed, 2, drop);
    assert.equal(level.reached, false, drop);
  }
});

test('maturity L4: the vendored check file counts; a CI file that only names the config does not', () => {
  const vendored = { ...L4_FILES, 'tools/agent-setup-check.mjs': '// check\n' };
  delete vendored['.github/workflows/ci.yml'];
  assert.equal(l4(vendored).checks[0].pass, true);
  assert.equal(l4({ ...L4_FILES, '.github/workflows/ci.yml': 'steps:\n  - run: cat .agent-setup.json\n' }).checks[0].pass, false);
  assert.equal(l4({ ...L4_FILES, '.github/workflows/ci.yml': 'steps:\n  - run: node tools/agent-setup-check.mjs\n' }).checks[0].pass, true);
  assert.equal(l4({ ...L4_FILES, '.gitlab-ci.yml': 'check:\n  script: npx agent-setup@0.1 check --format github\n', '.github/workflows/ci.yml': 'x: 1\n' }).checks[0].pass, true);
});

const NO_REGISTRY = (extra) => {
  const files = { ...L4_FILES, ...extra };
  delete files['docs/rules/INDEX.md'];
  return files;
};

test('maturity L4 review step: an instruction file naming a review command counts without a rules index', () => {
  for (const [file, text] of [
    ['CLAUDE.md', '# Project\n\nBefore a merge run /code-review on the diff.\n'],
    ['CLAUDE.md', '# Project\n\nRun /agent-setup:review before merging.\n'],
    ['.claude/rules/process.md', '# Process\n\nRun `npx agent-setup review` on every branch.\n'],
    ['.claude/skills/ship/SKILL.md', '---\nname: ship\ndescription: Ship a branch\n---\n\nReview the diff against the rules index first.\n'],
    ['api/CLAUDE.md', '# API\n\nPR review: compare the change with docs/rules/INDEX.md.\n'],
  ]) {
    assert.equal(l4(NO_REGISTRY({ [file]: text })).checks[1].pass, true, `${file}: ${text}`);
  }
});

test('maturity L4 review step: a CI file running claude -p with a review counts', () => {
  const ci = (text) => l4(NO_REGISTRY({ '.github/workflows/review.yml': text })).checks[1].pass;
  assert.equal(ci('steps:\n  - run: claude -p "review this pull request against docs/rules"\n'), true);
  assert.equal(ci('steps:\n  - run: claude --print "$PROMPT" # code review\n'), true);
  assert.equal(ci('steps:\n  - run: claude -p "summarize the changelog"\n'), false);
  assert.equal(ci('steps:\n  - run: echo review\n'), false);
});

test('maturity L4 review step: a mention that is not a review step does not count', () => {
  const at = (file, text) => l4(NO_REGISTRY({ [file]: text })).checks[1].pass;
  assert.equal(at('CLAUDE.md', '# Project\n\nSee docs/code-review for history.\n'), false);
  assert.equal(at('CLAUDE.md', '# Project\n\nWe review things sometimes.\n'), false);
  assert.equal(at('docs/notes.md', '# Notes\n\nRun /code-review.\n'), false); // not an instruction file
  assert.equal(l4(NO_REGISTRY({})).checks[1].pass, false);
});

test('maturity L4 review step: a registry row still counts, with a note after the keyword; unread files give null without a root', () => {
  const noted = { ...L4_FILES, 'docs/rules/INDEX.md': REGISTRY.replace('`review`', '`review` (PR template)') };
  assert.equal(l4(noted).checks[1].pass, true);
  const files = NO_REGISTRY({});
  assert.equal(maturity(run(makeRepo(files))).levels[3].checks[1].pass, null);
  assert.equal(maturity(run(makeRepo(L4_FILES))).levels[3].checks[1].pass, true); // the row proves it without reading files
});

test('maturity L4: the hook must be in shared settings, and a rule enforced only by prose does not count', () => {
  const localOnly = { ...L4_FILES };
  delete localOnly['.claude/settings.json'];
  localOnly['.claude/settings.local.json'] = HOOK_SETTINGS;
  assert.equal(l4(localOnly).checks[2].pass, false);
  const wrongEvent = { ...L4_FILES, '.claude/settings.json': HOOK_SETTINGS.replace('PostToolUse', 'SessionStart') };
  assert.equal(l4(wrongEvent).checks[2].pass, false);
  const preHook = { ...L4_FILES, '.claude/settings.json': HOOK_SETTINGS.replace('PostToolUse', 'PreToolUse') };
  assert.equal(l4(preHook).checks[2].pass, true);
  const prose = { ...L4_FILES, 'docs/rules/INDEX.md': REGISTRY.replace('`review`', 'code review') };
  assert.equal(l4(prose).checks[1].pass, false);
});

test('maturity: without the repository path, the checks that read files are skipped, never failed', () => {
  const files = { ...L4_FILES, '.agent-setup/loads.jsonl': '{"ts":"x"}\n', '.agent-setup/measure.json': '{}' };
  const r = run(makeRepo(files));
  const without = maturity(r);
  assert.deepEqual(passes(without.levels[3]), [null, true, true]);
  assert.equal(without.levels[3].total, 2);
  assert.equal(without.levels[3].reached, true);
  assert.deepEqual(passes(without.levels[4]), [null, null]);
  assert.equal(without.levels[4].reached, null);
  assert.equal(without.level, null); // no number from part of the evidence
  assert.equal(without.reason, 'repository path required');
  // with the path the same repository is judged on the files too, and passes them
  const root = makeRepo(files);
  assert.equal(maturity(run(root), { root }).level, 5);
  // a repository without the CI file: with the path it is level 3, without it no level at all
  const noCi = { ...L4_FILES };
  delete noCi['.github/workflows/ci.yml'];
  const noCiRoot = makeRepo(noCi);
  const noCiScan = run(noCiRoot);
  assert.equal(maturity(noCiScan, { root: noCiRoot }).level, 3); // with the files read, the missing CI check keeps L4 out
  assert.equal(maturity(noCiScan).level, null); // a level from the checks the scan can see alone would read 4: too high
});

test('maturity L5: needs a load log and a measure or retro trace', () => {
  const base = { ...L4_FILES };
  const at = (extra) => {
    const root = makeRepo({ ...base, ...extra });
    return maturity(run(root), { root });
  };
  const log = '{"ts":"2026-12-19T10:00:00Z","file_path":"CLAUDE.md","load_reason":"session_start"}\n';
  assert.equal(at({ '.agent-setup/loads.jsonl': log }).level, 4);
  const m = at({ '.agent-setup/loads.jsonl': log, '.agent-setup/measure.json': '{}' });
  assert.equal(m.level, 5);
  assert.deepEqual(passes(m.levels[4]), [true, true]);
  assert.equal(at({ '.agent-setup/loads.jsonl': log, '.agent-setup/retro/2026-12-19.md': '# Retro\n' }).level, 5);
  assert.equal(at({ '.agent-setup/loads.jsonl': '', '.agent-setup/measure.json': '{}' }).level, 4); // an empty log is no evidence
});

test('maturity: a level is reached only when every level below it is', () => {
  const files = { ...L4_FILES, 'CLAUDE.md': `# Project\n\n${'Long instruction text goes here. '.repeat(400)}\n` };
  const root = makeRepo(files);
  const r = run(root);
  assert.equal(r.startDirs[0].budget.over, true);
  const m = maturity(r, { root });
  assert.equal(m.levels[3].reached, true); // L4 checks alone would pass
  assert.equal(m.level, 1); // but L2 fails
});

test('maturity: a level with nothing to evaluate is not applicable and does not block the next', () => {
  const root = makeRepo({ 'CLAUDE.md': '# Project\n\nRun the tests.\n', '.claude/settings.json': HOOK_SETTINGS, '.github/workflows/ci.yml': CI, 'docs/rules/INDEX.md': REGISTRY });
  const l3 = maturity(run(root), { root }).levels[2];
  assert.equal(l3.total, 1); // only the registry check applies
  const bareRoot = makeRepo({ 'CLAUDE.md': '# Project\n\nRun the tests.\n', '.claude/settings.json': HOOK_SETTINGS });
  const bare = maturity(run(bareRoot), { root: bareRoot });
  assert.equal(bare.levels[2].total, 0);
  assert.equal(bare.levels[2].reached, null);
  assert.equal(bare.level, 2);
});
