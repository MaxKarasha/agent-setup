// The executive report: one self-contained HTML page (inline CSS, no scripts, no external requests) that a developer
// can forward to leadership, plus the numbers behind it (`reportMetrics`) that the terminal summary reuses, and the
// compact run history behind its trend table. The history lives in the user's cache, never in the target repository.
//
// Every string that reaches the page passes through `redactSecretsStrict` and then HTML escaping, although the scan
// result is already redacted. Every number is labelled estimated. Runtime imports: node:* and sibling modules only.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { byId, EFFORTS, SEVERITIES } from './catalog.mjs';
import { DEFAULTS } from './config.mjs';
import { contextShare, costOf, loadPricing, pricesFor } from './cost.mjs';
import { maturity } from './maturity.mjs';
import { redactSecretsStrict } from './settings.mjs';

const PACKAGE = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'));
export const PROJECT_URL = PACKAGE.homepage;
/** `owner/repo` of the plugin marketplace, from the same homepage. */
const MARKETPLACE = new URL(PROJECT_URL).pathname.replace(/^\/|\/$/g, '');
const PLUGIN = `${PACKAGE.name}@${PACKAGE.name}`;
const VERSION = PACKAGE.version;

export const CACHE_ENV = 'AGENT_SETUP_CACHE_DIR';
const TREND_RUNS = 5;
const TOP = 5;
const UNSEEN_IDS = new Set(['PB003', 'PB008', 'PB014']);
const STARTUP_EXCESS_IDS = new Set(['PB001', 'PB011']); // tokens that load at session start
const POINTER_EXCESS_IDS = new Set(['PB005', 'PB011']); // tokens behind a pointer that fires for almost any work
const CONFIDENCE = ['high', 'medium', 'low'];
// "Do nothing when" texts for finding variants whose catalog text covers another variant. PB003's catalog text starts
// with the 200K-only (medium) case; a cut on the configured window (high, critical) has only the second condition.
const WHEN_NOT_VARIANT = {
  PB003: { critical: 'Not while a safety rule sits past the cut; once it moves up, when the rest of the lost tail holds nothing anyone needs.', high: 'The lost tail holds nothing anyone needs.' },
};
const whenNotOf = (f) => WHEN_NOT_VARIANT[f.id]?.[f.severity] ?? byId(f.id)?.whenNot ?? null;
const DELIVERED = new Set(['ok', 'personal', 'external', 'truncated']);

// --- formatting ----------------------------------------------------------------------------------

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** `s` safe to place in HTML text or a quoted attribute. */
export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);
/** C0 and C1 control characters (ESC included), except tab and newline: never printed from repository text. */
export const stripControls = (s) => String(s).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');
// A token prefix and its characters, then control characters, TAB or newlines, then more token characters: one token
// split in two. Joined before the second redaction, so neither half reaches the output.
const SPLIT_TOKEN = /((?<![A-Za-z0-9])(?:gh[pousr]_|github_pat_|figd_|sk-|xox[abpr]-|AKIA)[A-Za-z0-9_-]*)[\u0000-\u001f\u007f-\u009f]+(?=[A-Za-z0-9_-])/g;

/**
 * Text safe to show. Token halves split by control characters, TAB or newlines are joined first (redacting before the
 * join would mask a long first half and leave the tail bare); then redacted; control characters removed (with
 * `oneLine`, TAB, CR and LF become spaces); redacted again.
 */
export function safeText(s, { oneLine = false } = {}) {
  let t = String(s ?? '');
  for (let prev = null; prev !== t; ) {
    prev = t;
    t = t.replace(SPLIT_TOKEN, '$1');
  }
  t = redactSecretsStrict(t);
  if (oneLine) t = t.replace(/[\t\n\r]/g, ' ');
  return redactSecretsStrict(stripControls(t));
}
/** `safeText`, then escaped: the only way text reaches the page. */
const h = (s) => escapeHtml(safeText(s));
/** `h`, with `backticked` spans as code (the spans are escaped first, so this adds no markup from the input). */
const md = (s) => h(s).replace(/`([^`]+)`/g, '<code>$1</code>');

export const fmt = (n) => Number(n).toLocaleString('en-US');
export const pct = (n) => `${Number(n).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`;

/** USD for people: whole dollars from $100, cents below, "< $0.01" for crumbs. Null stays null. */
export function usd(n) {
  if (n === null || n === undefined) return null;
  if (n === 0) return '$0';
  if (n < 0.01) return '< $0.01';
  if (n >= 100) return `$${Math.round(n).toLocaleString('en-US')}`;
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** 1000000 → "1M", 200000 → "200K", other sizes as tokens. */
export const windowName = (w) => (w % 1000000 === 0 ? `${w / 1000000}M` : w % 1000 === 0 ? `${w / 1000}K` : fmt(w));

const dirLabel = (d) => (d === '.' || d === '' ? 'the repository root' : `${d}/`);
const where = (f) => (f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : 'repository');

// --- numbers -------------------------------------------------------------------------------------

/** Windows a PB003 finding cuts on, read from its message ("on 1M-window models …", "On 200K-window models …"). */
function cutWindows(f) {
  return [...new Set([...f.message.matchAll(/\bon (\d+[KM])-window models/gi)].map((m) => m[1].toUpperCase()))];
}

const SMALL_WINDOW = 200000;

/**
 * Tokens of a lazy area that reach the model on a `win` window ('1M', '200K'): each file loses the share of its
 * characters that the cut for that window drops (`area.truncation`), so a cut file counts with what is delivered.
 */
function deliveredTokens(area, win) {
  let total = 0;
  for (const f of area.files) {
    const cut = (area.truncation ?? []).find((c) => c.path === f.path && c.window === win);
    const lost = cut && f.chars > 0 ? Math.min(cut.t.lostChars, f.chars) : 0;
    total += f.chars > 0 ? Math.round((f.tokens * (f.chars - lost)) / f.chars) : f.tokens;
  }
  return total;
}

/** The window name a cut is recorded under (as the load model names it): '200K' up to 200,000 tokens, else '1M'. */
export const cutWindowOf = (w) => (w <= SMALL_WINDOW ? '200K' : '1M');

/** Ordering of the proposals: severity, then confidence, then tokens. */
function rank(a, b) {
  const sev = SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity);
  if (sev) return sev;
  const conf = CONFIDENCE.indexOf(a.confidence) - CONFIDENCE.indexOf(b.confidence);
  if (conf) return conf;
  return (b.tokens ?? 0) - (a.tokens ?? 0);
}

/**
 * Excess context of a session started at the root, in tokens. The brief's sum (start tokens over the class budget, plus
 * the tokens of PB001/PB005/PB011) would count an eager import twice when the import is what puts the start over the
 * budget, so: the larger of (over budget, eager imports and history at start), plus what over-broad pointers pull in.
 * Only findings in files that a root session loads at start count: the rest load in other start directories.
 */
function excessOf(scan, rootDir) {
  if (!rootDir) return { tokens: 0, overBudget: 0, startup: 0, pointers: 0 };
  const startPaths = new Set(rootDir.startup.filter((f) => DELIVERED.has(f.status)).map((f) => f.path));
  const b = rootDir.budget;
  const overBudget = b.limit === null ? 0 : Math.max(0, b.tokens - b.limit);
  const inStart = (f) => f.file !== null && startPaths.has(f.file);
  // PB001 names the importer and PB011 (startup variant) the file itself: key both by the loaded file, count it once.
  const byFile = new Map();
  for (const f of scan.findings) {
    if (!STARTUP_EXCESS_IDS.has(f.id) || !inStart(f) || (f.id === 'PB011' && f.line !== null)) continue;
    const key = f.id === 'PB001' ? (f.importedPath ?? `${f.id}:${f.file}:${f.line}`) : f.file;
    byFile.set(key, Math.max(byFile.get(key) ?? 0, f.tokens ?? 0));
  }
  const startup = [...byFile.values()].reduce((n, t) => n + t, 0);
  // one pointer line may raise PB005 and PB011 at once: count its target once
  const byLine = new Map();
  for (const f of scan.findings) {
    if (!POINTER_EXCESS_IDS.has(f.id) || !inStart(f) || (f.id === 'PB011' && f.line === null)) continue;
    const key = `${f.file}:${f.line}`;
    byLine.set(key, Math.max(byLine.get(key) ?? 0, f.tokens ?? 0));
  }
  const pointers = [...byLine.values()].reduce((n, t) => n + t, 0);
  return { tokens: Math.max(overBudget, startup) + pointers, overBudget, startup, pointers };
}

/**
 * The numbers of the report. `cost` is `config.cost`, `prices` the price list (`loadPricing()`), `root` the repository
 * path (maturity needs it; without it the level is null), `history` earlier history records.
 */
export function reportMetrics(scan, { cost = DEFAULTS.cost, prices = loadPricing(), root = null, history = [] } = {}) {
  const findings = scan.findings ?? [];
  const rootDir = scan.startDirs.find((d) => d.dir === '.') ?? scan.startDirs[0] ?? null;
  const priceRow = pricesFor(prices, cost.model, cost.prices ?? {});

  const ex = excessOf(scan, rootDir);
  const excess = { ...ex, budget: rootDir?.budget ?? null, cost: costOf(ex.tokens, cost, priceRow) };

  const window = scan.facts?.contextWindow ?? DEFAULTS.contextWindow;
  const startTokens = rootDir?.tracked.tokens ?? 0;
  const largest = [...(rootDir?.lazy ?? [])].sort((a, b) => b.tokens - a.tokens || a.dir.localeCompare(b.dir))[0] ?? null;
  const areaTokens = largest ? deliveredTokens(largest, cutWindowOf(window)) : null;
  const touchTokens = largest ? startTokens + areaTokens : null;
  let small = null;
  if (window > SMALL_WINDOW) {
    const smallArea = largest ? deliveredTokens(largest, '200K') : null;
    small = {
      window: SMALL_WINDOW,
      atStart: contextShare(startTokens, SMALL_WINDOW),
      areaTokens: smallArea,
      afterTouch: largest ? contextShare(startTokens + smallArea, SMALL_WINDOW) : null,
    };
  }
  const share = {
    window,
    startTokens,
    atStart: contextShare(startTokens, window),
    area: largest?.dir ?? null,
    areaTokens,
    touchTokens,
    afterTouch: touchTokens === null ? null : contextShare(touchTokens, window),
    small,
    label: 'estimated',
  };

  const unseen = findings.filter((f) => UNSEEN_IDS.has(f.id)).sort(rank).map((f) => ({ ...f, windows: f.id === 'PB003' ? cutWindows(f) : null }));

  const mat = maturity(scan, { root });

  const top = [...findings].sort(rank).slice(0, TOP).map((f) => ({
    ...f,
    fix: byId(f.id)?.fix ?? null,
    whenNot: whenNotOf(f),
    effort: byId(f.id)?.effort ?? null,
  }));
  // A fix that cites other finding ids ("see PB001, PB002 … findings") names only those on this page.
  const onPage = new Set(top.map((f) => f.id));
  for (const f of top) {
    if (f.fix) f.fix = f.fix.replace(/ \(see ((?:PB\d{3}, )*PB\d{3}) findings for the largest pieces\)/, (_, list) => {
      const shown = list.split(', ').filter((id) => onPage.has(id));
      return shown.length ? ` (the largest pieces: ${shown.join(', ')} on this page)` : '';
    });
  }

  // Consistency: committed instructions of a root session vs everything personal (CLAUDE.local.md, untracked files,
  // ~/.claude of the machine that ran the scan).
  const repoTotal = rootDir?.total.tokens ?? 0;
  const homeTokens = (scan.personal ?? []).filter((f) => DELIVERED.has(f.status)).reduce((n, f) => n + (f.tokens ?? 0), 0);
  const committed = startTokens;
  const personal = Math.max(0, repoTotal - startTokens) + homeTokens;
  const all = committed + personal;
  const committedShare = all === 0 ? 0 : Math.round((committed / all) * 100);
  const consistency = { committed, personal, committedShare, personalShare: all === 0 ? 0 : 100 - committedShare, label: 'estimated' };

  const counts = Object.fromEntries(SEVERITIES.map((s) => [s, findings.filter((f) => f.severity === s).length]));
  const current = { date: scan.generatedAt, startupTokens: startupTokensOf(scan), findings: counts, maturity: mat.level };
  const trend = history.length ? [...history, current].slice(-TREND_RUNS) : [];

  return {
    repo: root ? basename(root) : null,
    date: scan.generatedAt,
    version: scan.tool?.version ?? VERSION,
    profile: scan.profile,
    git: scan.facts?.git ?? null,
    model: cost.model,
    pricing: { date: prices?.date ?? null, source: prices?.source ?? null, priced: priceRow !== null },
    otherStarts: scan.startDirs.filter((d) => d !== rootDir && d.budget.over).map((d) => ({ dir: d.dir, tokens: d.budget.tokens, limit: d.budget.limit })),
    excess,
    share,
    unseen,
    maturity: mat,
    top,
    findingCount: findings.length,
    counts,
    consistency,
    trend,
  };
}

// --- history -------------------------------------------------------------------------------------

const startupTokensOf = (scan) => Object.fromEntries(scan.startDirs.map((d) => [d.dir, d.tracked.tokens]));

/** The compact metrics of one run: date, committed startup tokens per start directory, findings by severity, maturity level. */
export function historyRecord(scan, { root = null } = {}) {
  return {
    date: scan.generatedAt,
    startupTokens: startupTokensOf(scan),
    findings: Object.fromEntries(SEVERITIES.map((s) => [s, scan.findings.filter((f) => f.severity === s).length])),
    maturity: maturity(scan, { root }).level,
  };
}

const isRecord = (r) => r !== null && typeof r === 'object' && typeof r.date === 'string' && r.startupTokens !== null && typeof r.startupTokens === 'object' && r.findings !== null && typeof r.findings === 'object';

/**
 * The agent-setup cache: `cacheDir`, else `$AGENT_SETUP_CACHE_DIR`, else `%LOCALAPPDATA%\\agent-setup` on Windows and
 * `${XDG_CACHE_HOME:-~/.cache}/agent-setup` elsewhere.
 */
export function cacheBase({ cacheDir = null, env = process.env } = {}) {
  if (cacheDir) return resolve(cacheDir);
  if (env[CACHE_ENV]) return resolve(env[CACHE_ENV]);
  if (process.platform === 'win32') return join(env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'agent-setup');
  return join(env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'agent-setup');
}

const realRoot = (root) => {
  try {
    return realpathSync(root);
  } catch {
    return resolve(root);
  }
};

/** Where the history of `root` lives: `<cache>/<first 16 hex of sha1(absolute root path)>/history`. */
export function historyDir(root, opts = {}) {
  const key = createHash('sha1').update(realRoot(root)).digest('hex').slice(0, 16);
  return join(cacheBase(opts), key, 'history');
}

/** Earlier runs of `root` from the cache (`historyDir`), oldest first; unreadable files are skipped. Options as `cacheBase`. */
export function readHistory(root, opts = {}) {
  const dir = historyDir(root, opts);
  let names;
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json')).sort();
  } catch {
    return [];
  }
  const out = [];
  for (const n of names) {
    try {
      const r = JSON.parse(readFileSync(join(dir, n), 'utf8'));
      if (isRecord(r)) out.push(r);
    } catch {
      // a broken history file only costs its row
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Writes `record` as `<historyDir>/<timestamp>.json` (no colons: valid on Windows). Returns the absolute path. */
export function appendHistory(root, record, opts = {}) {
  const dir = historyDir(root, opts);
  mkdirSync(dir, { recursive: true });
  const stamp = record.date.replace(/[:.]/g, '-');
  for (let i = 0; ; i++) {
    const name = `${stamp}${i ? `-${i}` : ''}.json`;
    try {
      writeFileSync(join(dir, name), `${JSON.stringify(record)}\n`, { flag: 'wx' });
      return join(dir, name);
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
}

// --- page ----------------------------------------------------------------------------------------

const CSS = `
:root{color-scheme:light;--ink:#16191d;--muted:#535a63;--line:#d8dce2;--panel:#f6f7f9;--accent:#1d4e89;
--crit:#8f1d1d;--crit-bg:#fbe9e9;--high:#7a4100;--high-bg:#fdf0dc;--med:#5a4b00;--med-bg:#f8f2d4;--low:#334155;--low-bg:#eceff3}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#fff;color:var(--ink);font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;font-variant-numeric:tabular-nums}
main{max-width:980px;margin:0 auto;padding:40px 28px 56px}
code,.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;font-size:.88em}
code{background:var(--panel);border:1px solid #e6e9ed;border-radius:3px;padding:0 .25em;overflow-wrap:break-word}
a{color:var(--accent)}
h1{font-size:28px;line-height:1.2;margin:4px 0 6px;letter-spacing:-.01em;overflow-wrap:anywhere}
h2{font-size:19px;margin:0 0 4px}
h3{font-size:13px;margin:0 0 10px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);font-weight:600}
p{margin:0 0 8px}
.eyebrow{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:0}
.meta{color:var(--muted);margin:0 0 4px}
.note{font-size:13px;color:var(--muted);margin:0}
header{border-bottom:2px solid var(--ink);padding-bottom:16px;margin-bottom:24px}
.tiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-bottom:36px}
.tile{border:1px solid var(--line);border-radius:6px;padding:18px 20px;background:#fff;break-inside:avoid}
.value{font-size:30px;font-weight:650;line-height:1.15;margin:0 0 6px;letter-spacing:-.01em}
.unit{font-size:14px;font-weight:400;color:var(--muted);letter-spacing:0}
.small{font-size:13px;color:var(--muted)}
.aside{font-size:13px;border-left:3px solid var(--line);padding-left:10px;color:var(--muted);margin:10px 0}
details{margin-top:10px;font-size:13px}
summary{cursor:pointer;color:var(--accent)}
details ul{margin:8px 0 0;padding-left:18px}
details li{margin-bottom:4px}
ul.plain{list-style:none;padding:0;margin:8px 0 0}
ul.plain li{padding:5px 0;border-top:1px solid #eceef1;font-size:13.5px}
ul.plain li:first-child{border-top:0}
.tag{display:inline-block;font-size:11.5px;font-weight:600;padding:0 6px;border-radius:3px;margin-right:4px;white-space:nowrap}
.sev-critical{color:var(--crit);background:var(--crit-bg)}.sev-high{color:var(--high);background:var(--high-bg)}
.sev-medium{color:var(--med);background:var(--med-bg)}.sev-low{color:var(--low);background:var(--low-bg)}
.lvl{display:grid;grid-template-columns:2.2em 1fr auto;gap:2px 8px;font-size:13.5px;padding:4px 0;border-top:1px solid #eceef1}
.lvl:first-of-type{border-top:0}
.lvl b{font-weight:650}
.ok{color:#1d5b2e}.miss{color:var(--crit)}.na{color:var(--muted)}
section{margin-bottom:36px}
.sub{color:var(--muted);font-size:13.5px;margin-bottom:14px}
ol.props{list-style:none;counter-reset:p;padding:0;margin:0}
.prop{border:1px solid var(--line);border-radius:6px;padding:16px 20px;margin-bottom:12px;break-inside:avoid}
.prop-head{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:baseline;margin-bottom:10px}
.prop-head .n{font-weight:650}
.prop dl{display:grid;grid-template-columns:8.5em 1fr;gap:6px 14px;margin:0;font-size:14px}
.prop dt{color:var(--muted)}
.prop dd{margin:0;min-width:0}
.ev{display:block;white-space:pre-wrap;padding:6px 8px}
.bar{display:flex;height:14px;border-radius:3px;overflow:hidden;background:var(--panel);border:1px solid var(--line);margin:10px 0 8px}
.bar .c{background:#2f5d8f}.bar .p{background:#c7d3e0}
table{border-collapse:collapse;width:100%;font-size:13.5px}
th,td{text-align:right;padding:6px 10px;border-bottom:1px solid var(--line)}
th:first-child,td:first-child{text-align:left}
th{color:var(--muted);font-weight:600}
footer{border-top:1px solid var(--line);padding-top:18px;font-size:14px}
footer p{margin-bottom:8px}
@media (max-width:720px){.tiles{grid-template-columns:1fr}.prop dl{grid-template-columns:1fr}.prop dt{margin-top:4px}main{padding:24px 16px}}
@media print{body{font-size:10.5pt}main{max-width:none;padding:0}.tile,.prop{border-color:#999}a{color:inherit}summary{color:inherit}.bar .c{background:#2f5d8f!important}.bar .p{background:#c7d3e0!important}@page{margin:14mm}}
@media print{details::details-content{content-visibility:visible;display:block}}
`;

function windowsText(u, configured) {
  if (!u.windows?.length) return '';
  if (!u.windows.includes(configured)) return `cut only on ${u.windows.join('/')}-window models; the configured ${configured} window gets the whole file`;
  if (u.windows.length === 1) return `cut on ${configured}-window models`;
  return `cut on ${u.windows.join('- and ')}-window models`;
}

const UNSEEN_PHRASE = {
  PB008: 'points to a file that only this machine has',
  PB014: 'states a version the code no longer uses',
};

function unseenItem(u, configured) {
  const why = u.id === 'PB003' ? windowsText(u, configured) : u.id === 'PB014' ? u.message : UNSEEN_PHRASE[u.id];
  return `<li><span class="tag sev-${h(u.severity)}">${h(u.id)}</span><code>${h(u.file ?? 'repository')}</code> ${md(why)}</li>`;
}

function moneyTile(m) {
  const { excess } = m;
  const amount = usd(excess.cost.perTeamMonth);
  const b = excess.budget;
  // The start part is max(over budget, eager): name the larger one, and the smaller only as "of which" / "counted once".
  const parts = [];
  const budget = b && b.limit !== null ? `the class ${h(b.class)} budget of ${fmt(b.limit)}` : null;
  if (excess.overBudget >= excess.startup && excess.overBudget > 0) {
    parts.push(`${fmt(excess.overBudget)} over ${budget}${excess.startup ? `, of which ${fmt(excess.startup)} are eager imports or decision history` : ''}`);
  } else if (excess.startup > 0) {
    parts.push(`${fmt(excess.startup)} in eager imports or decision history${excess.overBudget ? ` (the start is also ${fmt(excess.overBudget)} over ${budget}; the two overlap, so only the larger counts)` : budget ? ` (the start itself fits ${budget})` : ''}`);
  } else if (budget) {
    parts.push(`the start itself fits ${budget}`);
  }
  if (excess.pointers) parts.push(`plus ${fmt(excess.pointers)} behind pointers that fire for almost any work`);
  const value = amount === null
    ? `<p class="value">no dollar amount <span class="unit">(estimated)</span></p><p>${h(excess.cost.assumptions[0])}</p>`
    : `<p class="value">${h(amount)} <span class="unit">per team-month (estimated)</span></p>`;
  const tokens = excess.tokens === 0
    ? '<p>A session started at the repository root loads nothing beyond its budget, and no eager import or over-broad pointer was found.</p>'
    : `<p>${fmt(excess.tokens)} tokens per session started at the repository root (estimated): ${parts.join('; ')}.</p>`;
  const others = m.otherStarts.length
    ? `<p class="small">Only sessions started at the repository root are priced here. Sessions started in ${m.otherStarts.map((d) => `<code>${h(d.dir)}/</code> (${fmt(d.tokens)} tokens against ${fmt(d.limit)})`).join(', ')} load more at start; that excess is not included in the figure above (see the proposals).</p>`
    : '';
  const assumptions = [
    `<li>Excess = the larger of (tokens over the class budget, tokens of eager imports and decision history at start) plus tokens behind pointers that fire for almost any work, counted once each. Only imports and pointers in files that a session started at the repository root loads at start count. Those pointer targets are priced as if every session read them.</li>`,
    ...excess.cost.assumptions.map((a) => `<li>${md(a)}</li>`),
  ].join('');
  const source = m.pricing.source ? ` from <a href="${h(m.pricing.source)}">${h(m.pricing.source)}</a>` : '';
  return `<article class="tile">
<h3>Excess context</h3>
${value}
${tokens}
${others}
<p class="aside">With prompt caching, always-on instructions are cheap per turn; the larger costs are rules lost to truncation, earlier compaction and rework.</p>
<details><summary>Assumptions</summary><ul>${assumptions}</ul><p class="small">Model <code>${h(m.model)}</code>; prices of ${h(m.pricing.date ?? 'unknown date')}${source}. Override them in <code>.agent-setup.json</code> (<code>cost</code>).</p></details>
</article>`;
}

function shareTile(m) {
  const s = m.share;
  const touch = s.area === null
    ? '<p>No area adds instructions on first touch.</p>'
    : `<p><b>${h(pct(s.afterTouch))}</b> after first touch of <code>${h(s.area)}/</code>, the largest area (+${fmt(s.areaTokens)} tokens delivered).</p>`;
  const small = s.small
    ? `<p class="small">On a ${fmt(s.small.window)}-token window: ${h(pct(s.small.atStart))} at start${s.small.afterTouch === null ? '' : `, ${h(pct(s.small.afterTouch))} after that touch (+${fmt(s.small.areaTokens)} tokens delivered${s.small.areaTokens < s.areaTokens ? '; the size cap cuts the rest' : ''})`}.</p>`
    : '';
  return `<article class="tile">
<h3>Context share</h3>
<p class="value">${h(pct(s.atStart))} <span class="unit">of a ${fmt(s.window)}-token window at start (estimated)</span></p>
${touch}
${small}
<p class="small">Committed instructions of a session started at the repository root: ${fmt(s.startTokens)} tokens before the first prompt. The more of the window instructions take, the sooner auto-compaction arrives.</p>
</article>`;
}

function unseenTile(m) {
  const configured = cutWindowOf(m.share.window);
  const n = m.unseen.length;
  const only = m.unseen.filter((u) => u.id === 'PB003' && u.windows?.length && !u.windows.includes(configured)).length;
  const sub = only ? ` <span class="unit">(${only} only on smaller-window models)</span>` : '';
  const body = n === 0
    ? '<p>None found: no instruction file is cut by the size cap, no pointer leads to a file only this machine has, and no stated framework version is stale.</p>'
    : `<p>Cut off by the size cap (PB003), pointing to files teammates do not have (PB008), or stating versions the code no longer uses (PB014).</p><ul class="plain">${m.unseen.map((u) => unseenItem(u, configured)).join('')}</ul>`;
  return `<article class="tile">
<h3>Rules the agent may never see</h3>
<p class="value">${fmt(n)} <span class="unit">${n === 1 ? 'finding' : 'findings'}</span>${sub}</p>
${body}
</article>`;
}

const checkMark = (pass) => (pass === true ? '<span class="ok">pass</span>' : pass === false ? '<span class="miss">fail</span>' : '<span class="na">skipped</span>');
const levelState = (l) => (l.reached === true ? '<span class="ok">reached</span>' : l.reached === false ? '<span class="miss">not reached</span>' : '<span class="na">no check applies</span>');

function maturityTile(m) {
  const mat = m.maturity;
  const value = mat.level === null
    ? '<p class="value">needs the repository path</p><p>Some checks read CI files and <code>.agent-setup/</code>; without the repository path they are skipped and no level is given, because a level from part of the evidence could be too high.</p>'
    : `<p class="value">Level ${mat.level} of 5 <span class="unit">${mat.level === 0 ? 'no instruction file' : h(mat.levels[mat.level - 1].name)}</span></p>`;
  const rows = mat.levels.map((l) => `<div class="lvl"><b>L${l.n}</b><span>${h(l.name)}</span><span>${l.total ? `${l.passed}/${l.total}` : ''} ${levelState(l)}</span></div>`).join('');
  const checks = mat.levels.map((l) => `<li>L${l.n}<ul>${l.checks.map((c) => `<li>${h(c.name)}: ${checkMark(c.pass)}</li>`).join('')}</ul></li>`).join('');
  return `<article class="tile">
<h3>Maturity</h3>
${value}
<div>${rows}</div>
<details><summary>Checks</summary><ul>${checks}</ul><p class="small">A level is reached when 80% of its applicable checks pass and every lower level is reached. A skipped check has nothing to judge yet and counts neither way.</p></details>
<p class="small">Informational: it shows where the team is; nothing here pushes it upward.</p>
</article>`;
}

const EFFECT = {
  PB003: 'The text past the cut, rules included, reaches the model again.',
  PB004: 'The guardrail is read early instead of at the end of a long file.',
  PB007: 'The agent stops looking for a file that is not there.',
  PB008: 'Teammates, CI and a fresh clone get the same instructions as this machine.',
  PB014: 'The agent follows the version the code uses.',
  PB015: 'The credential no longer sits in a file every tool can read.',
};

// Dollars appear only in the money tile, so the page carries one figure; a proposal states its effect in tokens.
function effectOf(f) {
  if (f.tokens > 0) return `Up to ${fmt(f.tokens)} tokens per session (estimated) leave the context.`;
  return h(EFFECT[f.id] ?? 'Not measured in tokens; see the conclusion.');
}

function proposal(f, i) {
  return `<li class="prop">
<div class="prop-head"><span class="n">${i + 1}.</span><span class="tag sev-${h(f.severity)}">${h(f.severity)}</span><code>${h(f.id)}</code><span>${h(f.smell)}</span><code>${h(where(f))}</code></div>
<dl>
<dt>Conclusion</dt><dd>${md(f.message)}</dd>
<dt>Evidence</dt><dd><code class="ev">${h(f.evidence)}</code></dd>
<dt>Proposal</dt><dd>${md(f.fix ?? '')}</dd>
<dt>Cost to apply</dt><dd>${f.effort ? `${h(f.effort)}, ${h(EFFORTS[f.effort])} of work (estimated)` : 'not rated'}</dd>
<dt>Effect</dt><dd>${effectOf(f)}</dd>
<dt>Confidence</dt><dd>${h(f.confidence)}</dd>
<dt>Do nothing when</dt><dd>${md(f.whenNot ?? '')}</dd>
</dl>
</li>`;
}

function proposalsSection(m) {
  const rest = m.findingCount - m.top.length;
  const more = rest > 0 ? ` ${fmt(rest)} more ${rest === 1 ? 'finding' : 'findings'}: run <code>/agent-setup:audit</code> to see and act on all of them.` : '';
  const counts = SEVERITIES.filter((s) => m.counts[s]).map((s) => `${m.counts[s]} ${s}`).join(', ');
  const body = m.top.length === 0 ? '<p>No findings.</p>' : `<ol class="props">${m.top.map(proposal).join('')}</ol>`;
  return `<section>
<h2>Top five proposals</h2>
<p class="sub">${fmt(m.findingCount)} ${m.findingCount === 1 ? 'finding' : 'findings'}${counts ? ` (${counts})` : ''}, ordered by severity, then confidence, then tokens.${more} Nothing in the repository changes until someone picks an item.</p>
${body}
</section>`;
}

function consistencySection(m) {
  const c = m.consistency;
  const all = c.committed + c.personal;
  const bar = all === 0 ? '' : `<div class="bar" role="img" aria-label="${c.committedShare}% committed, ${c.personalShare}% personal"><span class="c" style="width:${c.committedShare}%"></span><span class="p" style="width:${c.personalShare}%"></span></div>`;
  const text = all === 0
    ? '<p>No instructions load at session start, committed or personal.</p>'
    : `<p><b>${c.committedShare}% committed</b> (${fmt(c.committed)} tokens, shared by the whole team) · <b>${c.personalShare}% personal</b> (${fmt(c.personal)} tokens, on this machine only).</p>`;
  return `<section>
<h2>Consistency</h2>
<p class="sub">Share of the startup instructions of a root session that every teammate gets, against what lives in personal files (<code>CLAUDE.local.md</code>, untracked files, <code>~/.claude</code> of the machine that ran this report). Estimated.</p>
${bar}
${text}
</section>`;
}

function trendSection(m) {
  if (m.trend.length === 0) return '';
  const num = (v) => (Number.isFinite(Number(v)) ? fmt(Number(v)) : '');
  const rows = m.trend.map((r) => `<tr><td>${h(String(r.date).slice(0, 16).replace('T', ' '))}</td><td>${num(r.startupTokens?.['.'])}</td>${SEVERITIES.map((s) => `<td>${num(r.findings?.[s] ?? 0)}</td>`).join('')}<td>${r.maturity === null || r.maturity === undefined ? '–' : `L${num(r.maturity)}`}</td></tr>`).join('');
  return `<section>
<h2>Trend</h2>
<p class="sub">The last ${m.trend.length} runs of <code>agent-setup scan --html</code> (UTC), kept in this machine's agent-setup cache, not in the repository.</p>
<table><thead><tr><th>Run</th><th>Start tokens (root)</th>${SEVERITIES.map((s) => `<th>${s}</th>`).join('')}<th>Maturity</th></tr></thead><tbody>${rows}</tbody></table>
</section>`;
}

function footer(m) {
  const pricing = m.pricing.source ? ` · prices: <a href="${h(m.pricing.source)}">${h(m.pricing.source)}</a>` : '';
  return `<footer>
<p><b>Next step.</b> In Claude Code, run <code>/agent-setup:audit</code> (plugin: <code>/plugin marketplace add ${h(MARKETPLACE)}</code>, then <code>/plugin install ${h(PLUGIN)}</code>). It turns this evidence into conclusions and proposals and applies only the items you pick, with a backup first.</p>
<p><b>Keep it.</b> <code>npx agent-setup check</code> in CI fails a merge request on new findings; record today's state once with <code>npx agent-setup check --update-baseline</code>.</p>
<p class="small">agent-setup ${h(m.version)} · <a href="${h(PROJECT_URL)}">${h(PROJECT_URL)}</a>${pricing}</p>
</footer>`;
}

/**
 * The executive report of `scan` as one HTML document. Options: `cost` (`config.cost`), `prices` (`loadPricing()`),
 * `root` (repository path: maturity needs it, and the page names the repository after its directory), `history`
 * (earlier history records, for the trend table), `lang` (only 'en' in v0.1).
 */
// v0.1 has English strings only: any `lang` renders English.
const htmlLang = () => 'en';

export function renderHtml(scan, { cost = DEFAULTS.cost, prices = loadPricing(), lang = 'en', root = null, history = [] } = {}) {
  const m = reportMetrics(scan, { cost, prices, root, history });
  const repo = m.repo ?? 'Repository';
  const date = String(m.date ?? '').slice(0, 10);
  const prof = m.profile ?? {};
  const facts = [date, `agent-setup ${m.version}`, prof.class ? `class ${prof.class}` : null, Number.isFinite(prof.files) ? `${fmt(prof.files)} files` : null, m.git === false ? 'not a git repository' : null].filter(Boolean);
  return `<!DOCTYPE html>
<html lang="${h(htmlLang(lang))}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${h(repo)}: agent instructions report</title>
<style>${CSS}</style>
</head>
<body>
<main>
<header>
<p class="eyebrow">Agent instructions report</p>
<h1>${h(repo)}</h1>
<p class="meta">${facts.map(h).join(' · ')}</p>
<p class="note">How this repository's Claude Code instructions load into context. All numbers are estimated unless marked otherwise. Reads the repository without changing it; nothing leaves this machine.</p>
</header>
<div class="tiles">
${moneyTile(m)}
${shareTile(m)}
${unseenTile(m)}
${maturityTile(m)}
</div>
${proposalsSection(m)}
${consistencySection(m)}
${trendSection(m)}
${footer(m)}
</main>
</body>
</html>
`;
}
