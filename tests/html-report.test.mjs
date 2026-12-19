import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { DEFAULTS } from '../src/config.mjs';
import { loadPricing } from '../src/cost.mjs';
import { cacheBase, historyDir, historyRecord, renderHtml, reportMetrics } from '../src/html-report.mjs';
import { renderSummary } from '../src/summary.mjs';
import { scan } from '../src/scan.mjs';
import { makeRepo, materialize, materializeBloated, materializeNoGit, ROOT, tempDir } from './helpers.mjs';

const HOME = tempDir('agent-setup-home-'); // empty: the real ~/.claude never leaks into a test
const PRICING = loadPricing();
const PROJECT_URL = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).homepage;
const CLI = join(ROOT, 'bin', 'agent-setup.mjs');
const CACHE = tempDir('agent-setup-cache-'); // the real ~/.cache is never touched
const cli = (args, cwd, env = {}) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: { ...process.env, HOME, USERPROFILE: HOME, AGENT_SETUP_CACHE_DIR: CACHE, ...env } });
const history = (root) => {
  const dir = historyDir(root, { cacheDir: CACHE });
  return existsSync(dir) ? readdirSync(dir) : [];
};
// Fixtures are staged, not committed: compare `git status` before and after a run.
const status = (root) => execFileSync('git', ['status', '--porcelain', '--untracked-files=all', '--ignored'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
const added = (before, root) => status(root).filter((l) => !before.includes(l));
const TILES = ['Excess context', 'Context share', 'Rules the agent may never see', 'Maturity'];

const cache = new Map();
function scanned(name) {
  if (!cache.has(name)) {
    const root = name === 'bloated' ? materializeBloated() : materialize(name);
    cache.set(name, { root, result: scan(root, { home: HOME }) });
  }
  return cache.get(name);
}
const html = (name, opts = {}) => {
  const { root, result } = scanned(name);
  return renderHtml(result, { cost: DEFAULTS.cost, prices: PRICING, root, ...opts });
};

// --- the page ------------------------------------------------------------------------------------

test('bloated: the page names PB003, the four tiles and says the numbers are estimated', () => {
  const page = html('bloated');
  assert.match(page, /^<!DOCTYPE html>/);
  assert.ok(page.includes('PB003'));
  for (const label of TILES) assert.ok(page.includes(label), `missing tile "${label}"`);
  assert.match(page, /estimated/);
  assert.match(page, /per team-month \(estimated\)/);
  assert.ok(page.includes('/agent-setup:audit'));
  assert.match(page, /agent-setup check/);
});

test('the page is self-contained: no scripts, no external requests, links only to the project and the pricing source', () => {
  const page = html('bloated');
  assert.doesNotMatch(page, /<script/i);
  assert.doesNotMatch(page, /<(?:link|img|iframe|object|embed|video|audio|source)\b|\ssrc=/i);
  const style = page.match(/<style>([\s\S]*?)<\/style>/)[1];
  assert.doesNotMatch(style, /@import|url\(|@font-face/i);
  assert.equal((page.match(/<style>/g) ?? []).length, 1);
  const urls = page.match(/https?:\/\/[^\s"'<>)]+/g) ?? [];
  assert.ok(urls.length >= 2);
  for (const u of urls) assert.ok(u === PROJECT_URL || u === PRICING.source, `unexpected URL ${u}`);
  const hrefs = [...page.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(hrefs)].sort(), [PRICING.source, PROJECT_URL].sort());
});

test('money tile: excess = start tokens over the budget plus PB001/PB005/PB011 tokens, priced with assumptions, model and pricing date', () => {
  const { root, result } = scanned('bloated');
  const m = reportMetrics(result, { cost: DEFAULTS.cost, prices: PRICING, root });
  // root start fits the class M budget (2,760 ≤ 3,500); PB001 imports 2,572 tokens
  assert.equal(m.excess.tokens, 2572);
  assert.equal(m.excess.cost.label, 'estimated');
  assert.ok(m.excess.cost.perTeamMonth > 0);
  const page = html('bloated');
  assert.match(page, /<details[^>]*>\s*<summary>Assumptions/);
  assert.ok(page.includes(DEFAULTS.cost.model));
  assert.ok(page.includes(PRICING.date));
  assert.match(page, /prompt caching/i);
  assert.match(page, /truncation/);
});

test('an unpriced model shows no dollar amount and says why', () => {
  const page = html('bloated', { cost: { ...DEFAULTS.cost, model: 'claude-unknown' } });
  assert.match(page, /no price for claude-unknown/);
  assert.doesNotMatch(page, /\$\d[\d,.]* per team-month/);
});

test('truncation is shown per window: a cut that only 200K-window models make is never claimed for the 1M window', () => {
  const { root, result } = scanned('bloated');
  const m = reportMetrics(result, { cost: DEFAULTS.cost, prices: PRICING, root });
  const pb003 = m.unseen.filter((u) => u.id === 'PB003');
  assert.deepEqual(pb003.map((u) => [u.file, u.windows]).sort(), [['api/CLAUDE.md', ['200K']], ['web/CLAUDE.md', ['1M', '200K']]]);
  const page = html('bloated');
  assert.match(page, /api\/CLAUDE\.md<\/code>[^<]*only on 200K-window models/);
  assert.match(page, /web\/CLAUDE\.md<\/code>[^<]*on 1M- and 200K-window models/);
});

test('rules the agent may never see counts PB003, PB008 and PB014', () => {
  const count = (name) => reportMetrics(scanned(name).result, { cost: DEFAULTS.cost, prices: PRICING, root: scanned(name).root }).unseen.length;
  assert.equal(count('bloated'), 2); // two PB003
  assert.equal(count('pointers'), 1); // PB008
  assert.equal(count('drift'), 2); // two PB014
  assert.equal(count('healthy-nonstandard'), 0);
});

test('context share: at start and after first touch of the largest area, with the window size', () => {
  const { root, result } = scanned('bloated');
  const m = reportMetrics(result, { cost: DEFAULTS.cost, prices: PRICING, root });
  assert.equal(m.share.startTokens, 2760);
  assert.equal(m.share.area, 'web');
  assert.equal(m.share.touchTokens, 2760 + 45715);
  assert.equal(m.share.window, 1000000);
  assert.equal(m.share.atStart, 0.3);
  assert.equal(m.share.afterTouch, 4.8);
  const page = html('bloated');
  assert.match(page, /1,000,000-token window/);
  assert.match(page, /first touch of <code>web\/<\/code>/);
});

test('maturity: each level with passed/total, skipped checks as skipped; no root means "needs the repository path"', () => {
  const page = html('bloated');
  assert.match(page, /Level \d of 5/);
  assert.match(page, /skipped/);
  const { result } = scanned('bloated');
  const noRoot = renderHtml(result, { cost: DEFAULTS.cost, prices: PRICING });
  assert.match(noRoot, /needs the repository path/);
  assert.doesNotMatch(noRoot, /Level \d of 5/);
});

test('top five proposals: highest severity, then confidence, then tokens; each with evidence, conclusion, fix, effect', () => {
  const { root, result } = scanned('bloated');
  const m = reportMetrics(result, { cost: DEFAULTS.cost, prices: PRICING, root });
  assert.equal(m.top.length, 5);
  assert.equal(m.top[0].id, 'PB003');
  assert.equal(m.top[0].severity, 'critical');
  // high/high findings ordered by tokens: PB018 web (42,383) > PB018 api (9,526) > PB001 (2,572) > PB010 (34)
  assert.deepEqual(m.top.slice(1).map((f) => [f.id, f.tokens]), [['PB018', 42383], ['PB018', 9526], ['PB001', 2572], ['PB010', 34]]);
  const page = html('bloated');
  const section = page.slice(page.indexOf('Top five proposals'));
  for (const part of ['Evidence', 'Conclusion', 'Proposal', 'Effect', 'Confidence', 'Do nothing when']) assert.ok(section.includes(part), `missing "${part}"`);
  assert.match(section, /42,383 tokens per session \(estimated\)/);
  assert.doesNotMatch(section.slice(0, section.indexOf('Consistency')), /\$\d/, 'dollars appear only in the money tile');
  // "Do nothing when" fits the variant: a cut on the configured window never shows the 200K-only condition
  assert.doesNotMatch(m.top[0].whenNot, /smaller window/);
  assert.match(m.top[0].whenNot, /safety rule/);
  const medium = { ...result.findings.find((f) => f.id === 'PB003' && f.severity === 'medium') };
  const onlyMedium = renderHtml({ ...result, findings: [medium] }, { cost: DEFAULTS.cost, prices: PRICING, root });
  assert.match(onlyMedium, /smaller window \(medium findings only\)/);
});

test('consistency: committed vs personal share of startup tokens', () => {
  const root = makeRepo({ 'CLAUDE.md': `# Project\n\n${'Run npm test before a commit.\n'.repeat(20)}` });
  const home = tempDir('agent-setup-home-');
  mkdirSync(join(home, '.claude'), { recursive: true });
  writeFileSync(join(home, '.claude', 'CLAUDE.md'), `# Mine\n\n${'Prefer short answers.\n'.repeat(20)}`);
  const result = scan(root, { home });
  const m = reportMetrics(result, { cost: DEFAULTS.cost, prices: PRICING, root });
  assert.ok(m.consistency.committed > 0 && m.consistency.personal > 0);
  assert.equal(m.consistency.committedShare + m.consistency.personalShare, 100);
  const page = renderHtml(result, { cost: DEFAULTS.cost, prices: PRICING, root });
  assert.match(page, /Consistency/);
  assert.match(page, /committed/);
  assert.match(page, /personal/);
});

// --- escaping and secrets ------------------------------------------------------------------------

test('settings fixture: the page and the summary never carry the token', () => {
  const { root, result } = scanned('settings');
  const page = html('settings');
  assert.ok(!page.includes('ABCDEFGHIJ'));
  assert.ok(!renderSummary(result, DEFAULTS.cost, { prices: PRICING, root, htmlPath: 'r.html' }).includes('ABCDEFGHIJ'));
});

test('secrets in any string are redacted before escaping (defence in depth)', () => {
  const { root, result } = scanned('bloated');
  const tainted = structuredClone(result);
  tainted.findings[0].evidence = 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789 here';
  const page = renderHtml(tainted, { cost: DEFAULTS.cost, prices: PRICING, root });
  assert.ok(!page.includes('abcdefghijklmnop'));
});

test('a pointer to a file named <img src=x onerror=1>.md is escaped', () => {
  const name = '<img src=x onerror=1>.md';
  const { root, result } = scanned('pointers');
  const tainted = structuredClone(result);
  const f = tainted.findings.find((x) => x.id === 'PB008');
  Object.assign(f, { file: name, message: `${name} points to ${name}`, evidence: `${name}:1: "see ${name}"` });
  const page = renderHtml(tainted, { cost: DEFAULTS.cost, prices: PRICING, root });
  assert.ok(!page.includes('<img'));
  assert.ok(page.includes('&lt;img src=x onerror=1&gt;.md'));
});

test('repository text quoted in evidence is escaped', () => {
  const root = makeRepo({ 'CLAUDE.md': '# Project\n\nRead [notes](docs/missing.md) <img src=x onerror=1> first.\n' });
  const result = scan(root, { home: HOME });
  assert.ok(result.findings.some((f) => f.id === 'PB007'));
  const page = renderHtml(result, { cost: DEFAULTS.cost, prices: PRICING, root });
  assert.ok(!page.includes('<img'));
  assert.ok(page.includes('&lt;img src=x onerror=1&gt;'));
});

test('an area whose directory name is markup is escaped', { skip: process.platform === 'win32' && 'file names cannot hold < or > on Windows' }, () => {
  const dir = '<img src=x onerror=1>';
  const root = makeRepo({ 'CLAUDE.md': '# Project\n', [`${dir}/CLAUDE.md`]: `# Area\n\n${'Keep handlers small.\n'.repeat(50)}` });
  const result = scan(root, { home: HOME });
  const page = renderHtml(result, { cost: DEFAULTS.cost, prices: PRICING, root });
  assert.ok(!page.includes('<img'));
  assert.ok(page.includes('&lt;img src=x onerror=1&gt;'));
});

// --- terminal summary ----------------------------------------------------------------------------

test('summary: at most 20 plain lines with the four numbers, ending with the HTML path', () => {
  for (const name of ['bloated', 'settings', 'pointers', 'drift', 'healthy-nonstandard']) {
    const { root, result } = scanned(name);
    const text = renderSummary(result, DEFAULTS.cost, { prices: PRICING, root, htmlPath: 'agent-setup-report.html' });
    const lines = text.trimEnd().split('\n');
    assert.ok(lines.length <= 20, `${name}: ${lines.length} lines`);
    for (const label of TILES) assert.ok(text.includes(label), `${name}: missing "${label}"`);
    assert.match(lines.at(-1), /agent-setup-report\.html$/);
    assert.doesNotMatch(text, /\x1b\[/); // no colour codes
  }
});

// --- history -------------------------------------------------------------------------------------

test('history record: date, startup tokens per dir, finding counts by severity, maturity level', () => {
  const { root, result } = scanned('bloated');
  const rec = historyRecord(result, { root });
  assert.equal(rec.date, result.generatedAt);
  assert.deepEqual(rec.startupTokens, { '.': 2760, api: 13026, web: 45883 });
  assert.deepEqual(Object.keys(rec.findings), ['critical', 'high', 'medium', 'low']);
  assert.equal(rec.findings.critical, 1);
  assert.equal(typeof rec.maturity, 'number');
});

test('trend: earlier runs appear in a table of the last five runs', () => {
  const { root, result } = scanned('bloated');
  const earlier = Array.from({ length: 7 }, (_, i) => ({
    date: `2026-12-0${i + 1}T10:00:00.000Z`,
    startupTokens: { '.': 5000 - i * 100 },
    findings: { critical: 2, high: 3, medium: 1, low: 0 },
    maturity: 1,
  }));
  const page = renderHtml(result, { cost: DEFAULTS.cost, prices: PRICING, root, history: earlier });
  assert.match(page, /Trend/);
  assert.ok(!page.includes('2026-12-03'), 'only the last five runs, the current one included');
  assert.ok(page.includes('2026-12-04') && page.includes('2026-12-07'));
  assert.doesNotMatch(html('bloated'), /Trend/);
});

// --- CLI -----------------------------------------------------------------------------------------

test('CLI: no arguments in a fixture writes agent-setup-report.html, one history file, prints the summary, exits 0', () => {
  const root = materialize('bloated');
  const before = status(root);
  const res = cli([], root);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stderr, '');
  assert.ok(existsSync(join(root, 'agent-setup-report.html')));
  const lines = res.stdout.trimEnd().split('\n');
  assert.ok(lines.length <= 20);
  assert.match(lines.at(-1), /agent-setup-report\.html$/);
  const hist = history(root);
  assert.equal(hist.length, 1);
  assert.match(hist[0], /^\d{4}-\d{2}-\d{2}T[\d-]+Z\.json$/);
  const rec = JSON.parse(readFileSync(join(historyDir(root, { cacheDir: CACHE }), hist[0]), 'utf8'));
  assert.ok(rec.startupTokens['.'] > 0);
  // the repository gains the requested HTML file and nothing else
  assert.deepEqual(added(before, root), ['?? agent-setup-report.html']);
  // a second run shows the first in the trend table
  assert.equal(cli([], root).status, 0);
  assert.equal(history(root).length, 2);
  assert.match(readFileSync(join(root, 'agent-setup-report.html'), 'utf8'), /Trend/);
  assert.deepEqual(added(before, root), ['?? agent-setup-report.html']);
});

test('CLI: no arguments works in a non-git directory and an empty repository', () => {
  for (const root of [materializeNoGit('empty'), tempDir('agent-setup-bare-')]) {
    const res = cli([], root);
    assert.equal(res.status, 0, res.stderr);
    assert.ok(existsSync(join(root, 'agent-setup-report.html')));
    assert.match(readFileSync(join(root, 'agent-setup-report.html'), 'utf8'), /Level 0 of 5/);
  }
});

test('CLI: scan --html writes the page and history; plain scan writes nothing', () => {
  const root = materialize('pointers');
  const before = status(root);
  const plain = cli(['scan', '.', '--home', HOME], root);
  assert.equal(plain.status, 0, plain.stderr);
  assert.deepEqual(added(before, root), []);
  assert.equal(history(root).length, 0);
  const out = tempDir('agent-setup-out-');
  const res = cli(['scan', root, '--html', join(out, 'r.html'), '--home', HOME], out);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(existsSync(join(out, 'r.html')));
  assert.equal(history(root).length, 1);
  assert.deepEqual(status(root), before, 'scan --html writes nothing into the repository');
  assert.match(res.stdout.trimEnd().split('\n').at(-1), /r\.html$/);
});

test('history lives in the user cache: option, then AGENT_SETUP_CACHE_DIR, then XDG_CACHE_HOME or ~/.cache', () => {
  const root = tempDir('agent-setup-root-');
  const key = createHash('sha1').update(realpathSync(root)).digest('hex').slice(0, 16);
  assert.equal(historyDir(root, { cacheDir: '/c' }), join(resolve('/c'), key, 'history'));
  assert.equal(cacheBase({ env: { AGENT_SETUP_CACHE_DIR: '/e' } }), resolve('/e'));
  assert.equal(cacheBase({ cacheDir: '/c', env: { AGENT_SETUP_CACHE_DIR: '/e' } }), resolve('/c'));
  if (process.platform === 'win32') {
    assert.equal(cacheBase({ env: { LOCALAPPDATA: 'C:\\L' } }), join('C:\\L', 'agent-setup'));
  } else {
    assert.equal(cacheBase({ env: { XDG_CACHE_HOME: '/x' } }), join('/x', 'agent-setup'));
    assert.match(cacheBase({ env: {} }), /[/\\]\.cache[/\\]agent-setup$/);
  }
});

const noChmod = (process.platform === 'win32' && 'chmod does not deny writes on Windows') || (process.getuid?.() === 0 && 'root ignores permissions');

test('CLI: a directory without write permission fails with a clear message, not a stack trace', { skip: noChmod }, () => {
  const root = materializeNoGit('empty');
  chmodSync(root, 0o555);
  try {
    const res = cli([], root);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /^agent-setup: cannot write agent-setup-report\.html \(permission denied\)/);
    assert.doesNotMatch(res.stderr, /\n\s+at /);
  } finally {
    chmodSync(root, 0o755);
  }
});

test('CLI: an unwritable cache only skips the history', { skip: noChmod }, () => {
  const root = materializeNoGit('empty');
  const cache = tempDir('agent-setup-ro-cache-');
  chmodSync(cache, 0o555);
  try {
    const res = cli([], root, { AGENT_SETUP_CACHE_DIR: cache });
    assert.equal(res.status, 0, res.stderr);
    assert.ok(existsSync(join(root, 'agent-setup-report.html')));
    assert.match(res.stderr, /history was not saved/);
  } finally {
    chmodSync(cache, 0o755);
  }
});
