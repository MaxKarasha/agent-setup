// Maturity level L1..L5 for the executive report. Informational: it shows where a team is and pushes nobody upward.
// A level is reached when at least 80% of its checks pass and every lower level is reached. A check that does not
// apply (nothing to judge yet, nothing to check) is skipped: it counts in neither `passed` nor `total`, and a level
// with no check left is not applicable, so it neither blocks nor lifts the levels around it.
// Runtime imports: node:* and sibling modules only.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { listFiles, readText } from './files.mjs';
import { isCiFile } from './registry.mjs';

const REACH_PERCENT = 80;
const CHECK_REFERENCE = /agent-setup-check\b|\bagent-setup(?:@\S+)?\s+(?:--?\S+\s+)*check\b/;
const EDIT_TIME_EVENTS = new Set(['PreToolUse', 'PostToolUse']);

const hasStartupFile = (d) => d.startup.some((f) => f.status === 'ok' && !f.personal) || d.pathRules.length > 0 || d.lazy.some((a) => a.files.some((f) => f.status === 'ok' && !f.personal));

/** True when a registry row names `review` among its checks (`review`, "`review`, `lint`"); prose such as "code review" is not the keyword. */
function enforcedByReview(cell) {
  return String(cell ?? '')
    .split(/\s*(?:,|;|\+|\/)\s*|\s+and\s+/i)
    .some((t) => t.trim().replace(/^`+|`+$/g, '').toLowerCase() === 'review');
}

/** Is the `agent-setup` check wired in? The vendored file exists, or a CI file runs it. null path → false. */
function checkInCi(root) {
  if (root === null) return false;
  const files = listFiles(root).all;
  if (files.has('tools/agent-setup-check.mjs')) return true;
  return [...files].some((p) => isCiFile(p) && CHECK_REFERENCE.test(readText(root, p) ?? ''));
}

const nonEmptyFile = (path) => {
  try {
    const st = statSync(path);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
};

/** Names in `.agent-setup/` that start with `retro`. */
function retroTraces(dir) {
  try {
    return readdirSync(dir).filter((n) => n.startsWith('retro'));
  } catch {
    return [];
  }
}

/**
 * Maturity of a scanned repository: `{level, levels}`; `level` is 0 when no instruction file exists, else 1..5.
 * Each of the five `levels` is `{n, name, passed, total, reached, checks: {name, pass}[]}`; `pass` is true, false, or
 * null (skipped); `reached` is true, false, or null (no check applies).
 *
 * Options: `root`, the repository path, for the checks the scan result cannot answer (CI files, `.agent-setup/`);
 * without it those checks fail instead of guessing. `judged` says whether the model judged the PB1xx candidates; by
 * default it is true when the scan's findings include any PB1xx finding. Not judged → the PB101 check is skipped.
 */
export function maturity(scan, { root = null, judged } = {}) {
  const findings = scan.findings ?? [];
  const has = (id) => findings.some((f) => f.id === id);
  const wasJudged = judged ?? findings.some((f) => /^PB1\d\d$/.test(f.id));
  const rows = scan.registry?.rows ?? [];
  const adrCount = scan.adr?.records?.length ?? 0;
  const agentDir = root === null ? null : join(root, '.agent-setup');

  const L1 = [['Instruction files exist', scan.startDirs.some(hasStartupFile)]];
  const L2 = [
    ['Every start directory fits its token budget', scan.startDirs.every((d) => !d.budget.over)],
    ['No instructions lost to truncation or unshared pointers (PB003, PB008)', !has('PB003') && !has('PB008')],
  ];
  const L3 = [
    ['Rule registry is consistent (no PB019)', scan.registry?.path ? !has('PB019') : null],
    ['Decisions view exists when there are 3 or more ADRs', adrCount >= 3 ? scan.adr.decisionsView != null : null],
    ['No confirmed rule a linter could enforce (PB101)', wasJudged ? !has('PB101') : null],
  ];
  const L4 = [
    ['The agent-setup check is vendored or runs in CI', checkInCi(root)],
    ['Rules index has a rule enforced by review', rows.some((r) => enforcedByReview(r.enforcedBy))],
    ['An edit-time hook (PreToolUse or PostToolUse) is in shared settings', (scan.hooks ?? []).some((h) => h.source === 'shared' && EDIT_TIME_EVENTS.has(h.event))],
  ];
  const L5 = [
    ['Load log .agent-setup/loads.jsonl has entries', agentDir !== null && nonEmptyFile(join(agentDir, 'loads.jsonl'))],
    ['A measure or retro trace exists', agentDir !== null && (existsSync(join(agentDir, 'measure.json')) || retroTraces(agentDir).length > 0)],
  ];

  const names = ['Instructions exist', 'Start fits the budget, nothing truncated', 'Rules have one tier and enforcement, decisions are findable', 'Review and CI gate changes', 'Measured and learning'];
  const levels = [L1, L2, L3, L4, L5].map((list, i) => {
    const checks = list.map(([name, pass]) => ({ name, pass }));
    const passed = checks.filter((c) => c.pass === true).length;
    const total = checks.filter((c) => c.pass !== null).length;
    const reached = total === 0 ? null : passed * 100 >= total * REACH_PERCENT;
    return { n: i + 1, name: names[i], passed, total, reached, checks };
  });

  let level = 0;
  for (const l of levels) {
    if (l.reached === false) break;
    if (l.reached === true) level = l.n;
  }
  return { level, levels };
}
