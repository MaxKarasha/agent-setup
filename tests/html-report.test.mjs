import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { DEFAULTS } from '../src/config.mjs';
import { loadPricing } from '../src/cost.mjs';
import { CATALOG } from '../src/catalog.mjs';
import { cacheBase, historyDir, historyRecord, renderHtml, reportMetrics } from '../src/html-report.mjs';
import { renderSummary } from '../src/summary.mjs';
import { scan } from '../src/scan.mjs';
import { makeRepo, materialize, materializeBloated, materializeNoGit, ROOT, tempDir } from './helpers.mjs';

const HOME = tempDir('agent-setup-home-'); // empty: the real ~/.claude never leaks into a test
const PRICING = loadPricing();
const PROJECT_URL = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).homepage;
const CLI = join(ROOT, 'cli', 'agent-setup.mjs');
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
  // web/CLAUDE.md: 160,000 chars, 45,715 tokens. Each window counts only what its cut delivers:
  // 1M cut at 150,000 chars loses 10,039 chars; the 200K cut at 40,000 chars loses 120,039.
  assert.equal(m.share.areaTokens, Math.round((45715 * (160000 - 10039)) / 160000)); // 42,847
  assert.equal(m.share.touchTokens, 2760 + 42847);
  assert.equal(m.share.window, 1000000);
  assert.equal(m.share.atStart, 0.3);
  assert.equal(m.share.afterTouch, 4.6);
  assert.equal(m.share.small.areaTokens, Math.round((45715 * (160000 - 120039)) / 160000)); // 11,418
  assert.equal(m.share.small.afterTouch, 7.1); // (2,760 + 11,418) / 200,000, not the 24.2% of the whole file
  const page = html('bloated');
  assert.match(page, /1,000,000-token window/);
  assert.match(page, /first touch of <code>web\/<\/code>/);
  assert.match(page, /On a 200,000-token window: 1\.4% at start, 7\.1% after that touch \(\+11,418 tokens delivered; the size cap cuts the rest\)/);
});

test('context share: a non-default window (500K) uses the cut of the 1M rule, not the whole area', () => {
  const root = materializeBloated();
  writeFileSync(join(root, '.agent-setup.json'), '{"contextWindow": 500000}');
  const result = scan(root, { home: HOME });
  const area = result.startDirs.find((d) => d.dir === '.').lazy.find((a) => a.dir === 'web');
  const cut = area.truncation.find((c) => c.window === '1M');
  assert.ok(cut, 'loadmodel records the cut under 1M for a 500K window');
  const m = reportMetrics(result, { cost: DEFAULTS.cost, prices: PRICING, root });
  assert.equal(m.share.window, 500000);
  assert.equal(m.share.areaTokens, Math.round((45715 * (160000 - cut.t.lostChars)) / 160000));
  assert.ok(m.share.areaTokens < 45715);
  assert.equal(m.share.small.areaTokens, Math.round((45715 * (160000 - 120039)) / 160000));
  const text = renderSummary(result, DEFAULTS.cost, { prices: PRICING, root, htmlPath: 'r.html' });
  assert.match(text, /of a 500K window at start/);
});

test('context share: an area nobody cuts counts in full on both windows', () => {
  const { root, result } = scanned('drift');
  const m = reportMetrics(result, { cost: DEFAULTS.cost, prices: PRICING, root });
  assert.equal(m.share.area, 'api');
  assert.equal(m.share.areaTokens, 7);
  assert.equal(m.share.small.areaTokens, 7);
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

// --- excess context ------------------------------------------------------------------------------

const prose = (n) => 'Keep handlers small and name things for what they do.\n'.repeat(n);
const adr = (n, title, k) => `# ${n}. ${title}\n\nStatus: accepted\n\n## Context\n\n${'We weighed the options for this decision carefully.\n'.repeat(k)}\n## Decision\n\nUse it.\n`;
const adrs = { 'docs/adr/0002-use-y.md': adr(2, 'Use Y', 2), 'docs/adr/0003-use-z.md': adr(3, 'Use Z', 2) };
const metricsOf = (files) => {
  const root = makeRepo(files);
  const result = scan(root, { home: HOME });
  const opts = { cost: DEFAULTS.cost, prices: PRICING, root };
  return { result, m: reportMetrics(result, opts), page: renderHtml(result, opts) };
};
const moneyText = (page) => page.slice(page.indexOf('<h3>Excess context</h3>'), page.indexOf('<details>'));

test('excess: over budget beyond an eager import counts the budget excess once, the import as "of which"', () => {
  // the review probe: class S, a start of about 7,800 tokens with one eager import
  const { result, m, page } = metricsOf({ '.agent-setup.json': '{"class":"S"}', 'CLAUDE.md': `# P\n\n@docs/data.yaml\n\n${prose(228)}`, 'docs/data.yaml': 'key: value-of-some-length-here\n'.repeat(480) });
  const b = m.excess.budget;
  const eager = result.findings.find((f) => f.id === 'PB001').tokens;
  assert.equal(b.limit, 2000);
  assert.ok(b.tokens > 7700 && b.tokens < 7900, `start ${b.tokens}`);
  assert.equal(m.excess.overBudget, b.tokens - 2000);
  assert.ok(m.excess.overBudget > eager);
  assert.equal(m.excess.tokens, m.excess.overBudget); // max, not the sum
  const text = moneyText(page);
  assert.ok(text.includes(`${m.excess.overBudget.toLocaleString('en-US')} over the class S budget of 2,000, of which ${eager.toLocaleString('en-US')} are eager imports or decision history`), text);
});

test('excess: an imported decision record raising PB001 and PB011 counts once; the budget excess is not added', () => {
  const { result, m, page } = metricsOf({ '.agent-setup.json': '{"class":"S"}', 'CLAUDE.md': `# P\n\n@docs/adr/0001-use-x.md\n\n${prose(40)}`, 'docs/adr/0001-use-x.md': adr(1, 'Use X', 200), ...adrs });
  const pb001 = result.findings.find((f) => f.id === 'PB001');
  const pb011 = result.findings.find((f) => f.id === 'PB011');
  assert.equal(pb011.line, null); // the startup variant
  assert.equal(pb011.file, 'docs/adr/0001-use-x.md');
  assert.equal(pb001.importedPath, 'docs/adr/0001-use-x.md'); // structured, not parsed from the evidence
  assert.match(pb001.evidence, /→ docs\/adr\/0001-use-x\.md, [\d,]+ chars, hop 1$/); // evidence unchanged
  assert.equal(pb001.tokens, pb011.tokens);
  const b = m.excess.budget;
  assert.ok(m.excess.overBudget > 0 && m.excess.overBudget < pb001.tokens);
  assert.equal(m.excess.startup, pb001.tokens); // the record once, not twice
  assert.ok(m.excess.startup < b.tokens - 500, 'the start file\'s own prose is not counted as eager');
  assert.equal(m.excess.tokens, pb001.tokens);
  assert.equal(m.excess.pointers, 0);
  assert.match(moneyText(page), /the two overlap, so only the larger counts/);
});

test('excess: one over-broad pointer that raises PB005 and PB011 counts its target once', () => {
  const { result, m, page } = metricsOf({ 'CLAUDE.md': '# P\n\nAlways read [decisions](docs/adr/0001-use-x.md).\n', 'docs/adr/0001-use-x.md': adr(1, 'Use X', 250), ...adrs });
  const pb005 = result.findings.find((f) => f.id === 'PB005');
  const pb011 = result.findings.find((f) => f.id === 'PB011');
  assert.equal(pb011.line, pb005.line); // the pointer variant, same line
  assert.equal(m.excess.startup, 0);
  assert.equal(m.excess.pointers, pb005.tokens);
  assert.equal(m.excess.tokens, pb005.tokens);
  assert.match(moneyText(page), /plus [\d,]+ behind pointers/);
});

test('excess: other start directories over budget are named but not priced', () => {
  const { root, result } = scanned('bloated');
  const m = reportMetrics(result, { cost: DEFAULTS.cost, prices: PRICING, root });
  assert.deepEqual(m.otherStarts, [{ dir: 'api', tokens: 13026, limit: 3500 }, { dir: 'web', tokens: 45883, limit: 3500 }]);
  assert.equal(m.excess.tokens, 2572);
  assert.match(moneyText(html('bloated')), /not included in the figure above/);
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

test('consistency: CLAUDE.local.md and untracked instruction files count as personal (git)', () => {
  const root = makeRepo({ 'CLAUDE.md': `# Project\n\n${prose(20)}`, 'CLAUDE.local.md': `# Mine\n\n${prose(10)}` });
  writeFileSync(join(root, 'notes.md'), 'x'); // unrelated untracked file: not an instruction
  mkdirSync(join(root, '.claude', 'rules'), { recursive: true });
  writeFileSync(join(root, '.claude', 'rules', 'draft.md'), `# Draft\n\n${prose(5)}`); // untracked always-on rule
  const result = scan(root, { home: HOME });
  const d = result.startDirs.find((x) => x.dir === '.');
  const m = reportMetrics(result, { cost: DEFAULTS.cost, prices: PRICING, root });
  assert.equal(m.consistency.committed, d.tracked.tokens);
  assert.equal(m.consistency.personal, d.total.tokens - d.tracked.tokens);
  const local = d.startup.find((f) => f.path === 'CLAUDE.local.md').tokens;
  const draft = d.startup.find((f) => f.path === '.claude/rules/draft.md').tokens;
  assert.equal(m.consistency.personal, local + draft);
});

test('consistency: without git only CLAUDE.local.md and ~/.claude are personal', () => {
  const root = makeRepo({ 'CLAUDE.md': `# Project\n\n${prose(20)}`, 'CLAUDE.local.md': `# Mine\n\n${prose(10)}`, '.claude/rules/draft.md': `# Draft\n\n${prose(5)}` }, { git: false });
  const home = tempDir('agent-setup-home-');
  mkdirSync(join(home, '.claude'), { recursive: true });
  writeFileSync(join(home, '.claude', 'CLAUDE.md'), `# Mine\n\n${prose(3)}`);
  const result = scan(root, { home });
  const d = result.startDirs.find((x) => x.dir === '.');
  const m = reportMetrics(result, { cost: DEFAULTS.cost, prices: PRICING, root });
  const local = d.startup.find((f) => f.path === 'CLAUDE.local.md').tokens;
  const homeTokens = result.personal.reduce((n, f) => n + f.tokens, 0);
  assert.ok(homeTokens > 0);
  assert.equal(m.consistency.committed, d.tracked.tokens); // CLAUDE.md and the rule: no git, so nothing is untracked
  assert.equal(m.consistency.personal, Math.max(0, d.total.tokens - d.tracked.tokens) + homeTokens);
  assert.equal(m.consistency.personal, local + homeTokens);
});

// --- proposals: cost to apply and cited ids ------------------------------------------------------

test('every catalog entry has an effort, and a card shows it as the cost to apply', () => {
  for (const c of CATALOG) assert.ok(['S', 'M', 'L'].includes(c.effort), `${c.id} effort ${c.effort}`);
  const page = html('bloated');
  assert.match(page, /<dt>Cost to apply<\/dt><dd>M, a few hours to a day of work \(estimated\)<\/dd>/); // PB003
  assert.match(page, /<dt>Cost to apply<\/dt><dd>S, under an hour of work \(estimated\)<\/dd>/); // PB001
});

test('the PB018 proposal names only finding ids that are on the page', () => {
  const page = html('bloated'); // top five: PB003, PB018 ×2, PB001, PB010
  assert.ok(page.includes('(the largest pieces: PB001 on this page)'));
  assert.ok(!page.includes('PB002, PB005'));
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

test('a control character inside a token cannot hide it from redaction', () => {
  const { root, result } = scanned('bloated');
  const tainted = structuredClone(result);
  tainted.findings[0].evidence = 'key ghp_abcd\x1befghijklmnopqrstuvwxyz0123456789 here';
  tainted.findings[0].file = 'ghp_abcd\u0007efghijklmnopqrstuvwxyz0123456789.md';
  const page = renderHtml(tainted, { cost: DEFAULTS.cost, prices: PRICING, root });
  const text = renderSummary(tainted, DEFAULTS.cost, { prices: PRICING, root, htmlPath: 'r.html' });
  for (const out of [page, text]) {
    assert.ok(!out.includes('efghijklmnop'), 'the token is redacted');
    assert.ok(out.includes('ghp_…'));
  }
});

test('CLI: explain prints no control characters from file names', { skip: process.platform === 'win32' && 'file names cannot hold control characters on Windows' }, () => {
  const root = makeRepo({ 'CLAUDE.md': '# P\n', '.claude/rules/a\x1b[2Jb.md': '# Rule\n\nKeep it short.\n' });
  const res = cli(['explain', '.', '--root', root, '--home', HOME], root);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes('.claude/rules/a[2Jb.md'));
  assert.doesNotMatch(res.stdout, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
});

test('a TAB or newline inside a token carries no fragment past redaction (page and summary)', () => {
  const { root, result } = scanned('bloated');
  const body = 'abcdefghijklmnopqrstuvwxyz0123456789'; // 36 characters
  for (const sep of ['\t', '\n', '\r\n', '\x1b']) {
    const tainted = structuredClone(result);
    tainted.findings[0].evidence = `key ghp_${body.slice(0, 4)}${sep}${body.slice(4)} here`;
    tainted.findings[0].message = `split ghp_${body.slice(0, 20)}${sep}${body.slice(20)} twice${sep}ghp_${body.slice(0, 9)}${sep}${body.slice(9, 30)}${sep}${body.slice(30)}`;
    tainted.findings[0].file = `ghp_${body.slice(0, 4)}${sep}${body.slice(4)}.md`;
    const outputs = {
      page: renderHtml(tainted, { cost: DEFAULTS.cost, prices: PRICING, root }),
      summary: renderSummary(tainted, DEFAULTS.cost, { prices: PRICING, root, htmlPath: 'r.html' }),
    };
    for (const [name, out] of Object.entries(outputs)) {
      for (let i = 0; i + 12 <= body.length; i++) {
        assert.ok(!out.includes(body.slice(i, i + 12)), `${name} (${JSON.stringify(sep)}) leaks ${body.slice(i, i + 12)}`);
      }
    }
  }
});

test('summary: control characters from repository text never reach the terminal', () => {
  const { root, result } = scanned('bloated');
  const tainted = structuredClone(result);
  tainted.findings[0].file = 'web/\x1b[2J\x1b]0;pwned\x07CLAUDE.md';
  tainted.findings[0].smell = 'trunc\u009bation';
  const text = renderSummary(tainted, DEFAULTS.cost, { prices: PRICING, root, htmlPath: 'r\x1b[1m.html' });
  assert.doesNotMatch(text, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
  assert.ok(text.includes('web/[2J]0;pwnedCLAUDE.md'));
  const page = renderHtml(tainted, { cost: DEFAULTS.cost, prices: PRICING, root });
  assert.doesNotMatch(page, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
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
    assert.match(res.stderr, /^agent-setup: cannot write the --html file agent-setup-report\.html \(permission denied\)/);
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

test('CLI: the report is not part of the next scan: two runs count the same files', () => {
  const root = materialize('pointers');
  const files = () => JSON.parse(cli(['scan', '.', '--home', HOME], root).stdout).profile.files;
  const first = files();
  assert.equal(cli([], root).status, 0);
  assert.equal(cli(['scan', '.', '--html', 'docs/report.html', '--home', HOME], root).status, 0);
  assert.equal(files(), first + 1, 'only docs/report.html is new to a plain scan');
  // the run that writes a file skips it
  const res = cli(['scan', '.', '--html', 'docs/report.html', '--out', 'docs/scan.json', '--home', HOME], root);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(readFileSync(join(root, 'docs', 'scan.json'), 'utf8')).profile.files, first);
});

test('CLI: arguments are checked before anything is written', () => {
  const root = materialize('pointers');
  const before = status(root);
  for (const args of [['scan', '.', '--html', ''], ['scan', '.', '--html', 'r.html', '--out', ''], ['scan', '.', '--html', 'r.html', '--out', 'r.html']]) {
    const res = cli(args, root);
    assert.equal(res.status, 2, `${args.join(' ')}: ${res.stderr}`);
    assert.match(res.stderr, /^agent-setup: /);
    assert.deepEqual(added(before, root), []);
  }
  assert.equal(history(root).length, 0);
});

test('CLI: a file name that is too long fails with a clear message naming the flag', { skip: process.platform === 'win32' && 'Windows reports long paths differently' }, () => {
  const root = materializeNoGit('empty');
  const res = cli(['scan', '.', '--html', `${'x'.repeat(300)}.html`], root);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /^agent-setup: cannot write the --html file x+\.html \(file name too long\)/);
  assert.doesNotMatch(res.stderr, /\n\s+at /);
});

test('commands in the report: npx uses the scoped npm package, the plugin keeps its own name', () => {
  const { root, result } = scanned('drift');
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.name, '@maxkarasha/agent-setup');
  assert.deepEqual(Object.keys(pkg.bin), ['agent-setup']);
  const html = renderHtml(result, { cost: DEFAULTS.cost, prices: PRICING, root });
  assert.ok(html.includes('/plugin install agent-setup@agent-setup'));
  assert.ok(html.includes('<code>npx @maxkarasha/agent-setup check</code>'));
  assert.ok(!html.includes('npx agent-setup'));
  assert.ok(!html.includes('@maxkarasha/agent-setup@@'));
  const text = renderSummary(result, DEFAULTS.cost, { prices: PRICING, root, htmlPath: 'r.html' });
  assert.ok(text.includes('`npx @maxkarasha/agent-setup check`'));
});

test('the excess-context figure says it prices root sessions at start and leaves lazy loads out', () => {
  const { root, result } = scanned('bloated');
  const text = renderSummary(result, DEFAULTS.cost, { prices: PRICING, root, htmlPath: 'r.html' });
  assert.match(text, /^Excess context: .*tokens per root session at start; lazy loads not counted/m);
  const page = html('bloated');
  assert.match(page, /Instructions that load later, when a session reads or edits a file \(nested <code>CLAUDE\.md<\/code> files, path rules\), are not counted/);
});
