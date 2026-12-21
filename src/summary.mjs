// The terminal summary of the executive report: at most 20 plain lines (no colours) with the four numbers of the page
// and the path of the HTML file last. Every line passes through `safeText`: redacted, control characters (ESC and the
// rest of C0/C1) removed so a file name cannot drive the terminal, redacted again. Runtime imports: sibling modules only.
import { SEVERITIES } from './catalog.mjs';
import { DEFAULTS } from './config.mjs';
import { loadPricing } from './cost.mjs';
import { PACKAGE } from './package.mjs';
import { cutWindowOf, fmt, pct, reportMetrics, safeText, usd, windowName } from './html-report.mjs';

const WIDTH = 110;
const clean = (s) => safeText(s, { oneLine: true });
const clip = (s) => (s.length > WIDTH ? `${s.slice(0, WIDTH - 1)}…` : s);
const where = (f) => (f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : 'repository');

/**
 * Summary of `scan` for the terminal. `cost` is `config.cost`; options: `prices` (`loadPricing()`), `root` (the
 * repository path, for maturity), `htmlPath` (shown last, never clipped).
 */
export function renderSummary(scan, cost = DEFAULTS.cost, { prices = loadPricing(), root = null, htmlPath = null } = {}) {
  const m = reportMetrics(scan, { cost, prices, root });
  const win = cutWindowOf(m.share.window); // the name PB003 cuts are recorded under
  const lines = [`agent-setup ${m.version}${m.repo ? ` · ${m.repo}` : ''} · ${String(m.date).slice(0, 10)} · all numbers estimated`];

  const amount = usd(m.excess.cost.perTeamMonth);
  lines.push(amount === null
    ? `Excess context: ${fmt(m.excess.tokens)} tokens per root session at start; lazy loads not counted; no price for ${m.model}, so no dollar amount`
    : `Excess context: ${amount} per team-month (${fmt(m.excess.tokens)} tokens per root session at start; lazy loads not counted; ${m.model}, prices of ${m.pricing.date})`);

  const touch = m.share.area === null ? '' : `; ${pct(m.share.afterTouch)} after first touch of ${m.share.area}/`;
  lines.push(`Context share: ${pct(m.share.atStart)} of a ${windowName(m.share.window)} window at start${touch}`);

  const unseen = m.unseen.map((u) => {
    if (u.id !== 'PB003' || !u.windows?.length) return `${u.id} ${u.file ?? 'repository'}`;
    return `${u.id} ${u.file} ${u.windows.includes(win) ? `on ${u.windows.join('+')}` : `only on ${u.windows.join('+')}`}`;
  });
  lines.push(`Rules the agent may never see: ${m.unseen.length}${unseen.length ? ` (${unseen.slice(0, 3).join('; ')}${unseen.length > 3 ? '; …' : ''})` : ''}`);

  const mat = m.maturity;
  lines.push(mat.level === null
    ? 'Maturity: needs the repository path'
    : `Maturity: level ${mat.level} of 5${mat.level > 0 ? ` (${mat.levels[mat.level - 1].name})` : ' (no instruction file)'}`);
  if (mat.next?.missing.length) lines.push(`To reach level ${mat.next.n} (${mat.next.name}): ${mat.next.missing.join('; ')}`);

  const counts = SEVERITIES.filter((s) => m.counts[s]).map((s) => `${m.counts[s]} ${s}`).join(', ');
  lines.push(`Findings: ${m.findingCount}${counts ? ` (${counts})` : ''}`);
  if (m.top.length) {
    lines.push('Top proposals:');
    m.top.forEach((f, i) => lines.push(`  ${i + 1}. ${f.severity} ${f.id} ${f.smell} · ${where(f)}`));
  }
  lines.push(`Next: /agent-setup:audit in Claude Code; keep it with \`npx ${PACKAGE.name} check\` in CI`);
  const out = lines.map((l) => clip(clean(l)));
  if (htmlPath) out.push(`Report: ${clean(htmlPath)}`);
  return `${out.join('\n')}\n`;
}
