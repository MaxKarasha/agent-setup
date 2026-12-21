// Maturity level L1..L5 for the executive report. Informational: it shows where a team is and pushes nobody upward.
// A level is reached when at least 80% of its checks pass and every lower level is reached. A check that does not
// apply (nothing to judge yet, nothing to check) is skipped: it counts in neither `passed` nor `total`, and a level
// with no check left is not applicable, so it neither blocks nor lifts the levels around it.
//
// How the checks are read (quote these in the report and in STANDARD.md):
// - Level 0 means no instruction file exists at all. Informational only; no check exists to push a team upward.
// - PB101 ("no rule a linter could enforce is confirmed") is judged by the model, not by the scanner. It counts only
//   when the PB1xx findings were judged: `opts.judged`, else any PB1xx finding in the scan. Otherwise it is skipped.
// - Checks with nothing to check are skipped too: PB019 without a rules index, the decisions view with fewer than 3 ADRs.
//   A level left with no check is not applicable (`reached: null`) and does not block the levels above it.
// - Checks that read the repository (CI files, `.agent-setup/`) need `opts.root`. Without it they are skipped, never failed,
//   and the result has `level: null` and `reason: 'repository path required'`: no number is better than an inflated one.
//   Exception: level 0 (no instruction file at all) is known from the scan and is returned either way.
// - L4 "check is wired in": `tools/agent-setup-check.mjs` exists, or a CI file runs `agent-setup check` / names
//   `agent-setup-check`. A CI file that only mentions `.agent-setup.json` does not count.
// - L4 "review step" needs no rules index (outcomes over layout). It holds when any of these does: a registry row names
//   `review` as its check (prose such as "code review" does not count); a tracked instruction file (CLAUDE.md, .claude/rules,
//   project skills) names `/code-review`, `/agent-setup:review`, `agent-setup review`, or a line that says to review against the
//   rules index; a CI file runs `claude -p` and mentions review. Otherwise false, and null without `root` (unless a row proves it).
// - L4 "edit-time hook": a PreToolUse or PostToolUse hook in the shared settings of any start directory.
// - L5 "retro trace": no retro layout is fixed yet (v0.2). `.agent-setup/measure.json` or any `.agent-setup/retro*`
//   entry counts. An empty `loads.jsonl` is no evidence.
// Runtime imports: node:* and sibling modules only.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { listFiles, readText } from './files.mjs';
import { isExcluded } from './paths.mjs';
import { checkNames, isCiFile } from './registry.mjs';

const REACH_PERCENT = 80;
const REASON_NO_ROOT = 'repository path required';
const CHECK_REFERENCE = /agent-setup-check\b|\bagent-setup(?:@\S+)?\s+(?:--?\S+\s+)*check\b/;
const INSTRUCTION_FILE = /(?:^|\/)(?:CLAUDE\.md|\.claude\/rules\/.+\.md|\.claude\/skills\/[^/]+\/SKILL\.md)$/;
// A review step an instruction names: a review command, or a line that says to review against the rules index.
const REVIEW_COMMAND = /(?<![\w./-])\/(?:code-review|agent-setup:review)\b|\bagent-setup\s+review\b/;
const REVIEW_LINE = /review/i;
const RULES_INDEX = /rules?[ -]index|\bINDEX\.md\b/i;
const CLAUDE_HEADLESS = /\bclaude\s+(?:-p|--print)\b/;
const EDIT_TIME_EVENTS = new Set(['PreToolUse', 'PostToolUse']);

const hasStartupFile = (d) => d.startup.some((f) => f.status === 'ok' && !f.personal) || d.pathRules.length > 0 || d.lazy.some((a) => a.files.some((f) => f.status === 'ok' && !f.personal));

/** True when a registry row names `review` among its checks (`review`, "`review` (PR template)"); prose such as "code review" is not the keyword. */
const enforcedByReview = (cell) => checkNames(String(cell ?? '')).some((t) => t.toLowerCase() === 'review');

/** Is the `agent-setup` check wired in? The vendored file exists, or a CI file runs it. */
function checkInCi(root) {
  const files = listFiles(root).all;
  if (files.has('tools/agent-setup-check.mjs')) return true;
  return [...files].some((p) => isCiFile(p) && CHECK_REFERENCE.test(readText(root, p) ?? ''));
}

/** Does the repository name a review step: an instruction file with a review command or a line reviewing against the rules index, or a CI file that runs `claude -p` with a review? */
function reviewStepInFiles(root) {
  const files = listFiles(root);
  const tracked = files.git ? files.tracked : files.all;
  for (const p of [...tracked].sort()) {
    if (isExcluded(p)) continue;
    if (INSTRUCTION_FILE.test(p)) {
      const text = readText(root, p) ?? '';
      if (REVIEW_COMMAND.test(text) || text.split('\n').some((l) => REVIEW_LINE.test(l) && RULES_INDEX.test(l))) return true;
    } else if (isCiFile(p)) {
      const text = readText(root, p) ?? '';
      if (CLAUDE_HEADLESS.test(text) && /review/i.test(text)) return true;
    }
  }
  return false;
}

/** L4 review step: a registry row enforced by `review` (no root needed), else the files above; unknown (null) without a root. */
function reviewStep(rows, root) {
  if (rows.some((r) => enforcedByReview(r.enforcedBy))) return true;
  return root === null ? null : reviewStepInFiles(root);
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
 * Maturity of a scanned repository: `{level, levels, next}`; `level` is 0 when no instruction file exists, else 1..5;
 * `next` is `{n, name, missing}` for the lowest level not reached (its failed checks), or null.
 * Each of the five `levels` is `{n, name, passed, total, reached, checks: {name, pass}[]}`; `pass` is true, false, or
 * null (skipped); `reached` is true, false, or null (no check applies).
 *
 * Options: `root`, the repository path, for the checks the scan result cannot answer (CI files, `.agent-setup/`);
 * without it those checks are skipped (null) and `level` is null with `reason: 'repository path required'`: a level
 * computed from part of the evidence could be too high. The one exception is level 0 (no instruction file), which the
 * scan alone proves. `judged` says whether the model judged the PB1xx candidates; by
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
    ['The agent-setup check is vendored or runs in CI', root === null ? null : checkInCi(root)],
    ['A review step checks changes against the rules', reviewStep(rows, root)],
    ['An edit-time hook (PreToolUse or PostToolUse) is in shared settings', (scan.hooks ?? []).some((h) => h.source === 'shared' && EDIT_TIME_EVENTS.has(h.event))],
  ];
  const L5 = [
    ['Load log .agent-setup/loads.jsonl has entries', agentDir === null ? null : nonEmptyFile(join(agentDir, 'loads.jsonl'))],
    ['A measure or retro trace exists', agentDir === null ? null : existsSync(join(agentDir, 'measure.json')) || retroTraces(agentDir).length > 0],
  ];

  const names = ['Instructions exist', 'Start fits the budget, nothing truncated', 'Rules have one tier and enforcement, decisions are findable', 'Review and CI gate changes', 'Measured and learning'];
  const levels = [L1, L2, L3, L4, L5].map((list, i) => {
    const checks = list.map(([name, pass]) => ({ name, pass }));
    const passed = checks.filter((c) => c.pass === true).length;
    const total = checks.filter((c) => c.pass !== null).length;
    const reached = total === 0 ? null : passed * 100 >= total * REACH_PERCENT;
    return { n: i + 1, name: names[i], passed, total, reached, checks };
  });

  if (L1[0][1] === false) return { level: 0, levels, next: nextLevel(levels, 0) }; // the scan alone proves there are no instructions
  if (root === null) return { level: null, reason: REASON_NO_ROOT, levels, next: null }; // an inflated level is worse than none
  let level = 0;
  for (const l of levels) {
    if (l.reached === false) break;
    if (l.reached === true) level = l.n;
  }
  return { level, levels, next: nextLevel(levels, level) };
}

/** The lowest level above `level` that is not reached, with the names of its failed checks; null when none is left. */
function nextLevel(levels, level) {
  const l = levels.find((x) => x.n > level && x.reached === false);
  return l ? { n: l.n, name: l.name, missing: l.checks.filter((c) => c.pass === false).map((c) => c.name) } : null;
}
