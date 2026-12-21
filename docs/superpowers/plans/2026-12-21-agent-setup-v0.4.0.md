# agent-setup 0.4.0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Less noise on large repositories: a budget overrun is reported once, on the file that causes it; template
folders are not start directories; table rows that say when to read are not PB108 candidates; a team can keep a
heuristic finding for a whole folder; long lazy `CLAUDE.md` files are low; the report says what the next maturity
level needs.

**Architecture:** Changes stay in the owning modules: `src/findings/loading.mjs` (PB018, PB002), `src/paths.mjs` and
`src/scan.mjs` (template folders), `src/findings/pointers.mjs` and `src/findings/loading.mjs` (PB007 in templates),
`src/findings.mjs` (PB108, glob verdicts), `src/config.mjs` (verdict validation), `src/maturity.mjs`,
`src/summary.mjs` and `src/html-report.mjs` (next level). `DEFAULT_ENFORCE` moves to `src/catalog.mjs` so that
`config.mjs` can use it without importing `check.mjs`; `check.mjs` re-exports it. Formats only gain fields.

**Tech Stack:** Node 20+, `node:*` only at runtime, `node:test`, esbuild for `dist/`.

**Spec:** block 1 of the 0.4.0 proposal in this session (deferred list at the end of
`docs/superpowers/plans/2026-12-21-agent-setup-v0.3.1.md`).

## Global Constraints

- Same as 0.3.1: `node:*` only, claims scoped (ADR-0002), synthetic fixtures, no writes into the scanned repository,
  labels on numbers, `npm run build` after `src/` changes, every CONTRIBUTING check before the PR, CHANGELOG without
  repository names.
- Fingerprints of findings that stay reported do not change (existing `keep` verdicts keep working).
- `check` behaviour (ADR-0003): no glob verdict may silence a finding whose mode is `enforce`.

## Review Focus

- A start directory whose own files alone exceed the budget must still be reported even when its ancestor is over:
  Task 1 test `own files over the budget are reported on their own`.
- `--start` / `--area` scans with no ancestor start directory in the set keep today's per-directory PB018: Task 1 test.
- A glob verdict for an id the team set to `enforce`, or one in `DEFAULT_ENFORCE`, is ignored: Task 4 test.
- A real `templates/` folder with instructions people start in can be brought back with `startDirs`: Task 2 test.
- A two-column table without a trigger header still yields a PB108 candidate: Task 3 test.

---

### Task 1: PB018 once, on the file that causes the overrun

**Files:** Modify `src/findings/loading.mjs` (`budgetFindings`), `src/catalog.mjs` (PB018 signal), `docs/semantics.md`
(PB018); Test `tests/scan.test.mjs`.

Rule: for a start directory `d` over its budget, let `P` be the nearest start directory of the scan that is an
ancestor of `d`. `inherited` = estimated tokens of `d`'s committed startup files that `P` also loads; `own` = the rest.
`d` gets its own finding when there is no `P`, when `inherited <= limit` (its own files push it over), or when
`own > limit`. Otherwise `d` is attached to the finding of the nearest ancestor that is reported, whose message ends
`` The same files also load in N start directories below it (a, b, c, …), which add their own files on top. `` (at
most 5 names, then `and N more`). Keys stay `start:<dir>`.

- [ ] Tests (fixture built with `makeRepo`, XL class via `.agent-setup.json` `registries: ["x"]` so the budget is 6,000):
  root `CLAUDE.md` small; `svc/CLAUDE.md` about 8,000 tokens; `svc/a/CLAUDE.md`, `svc/b/CLAUDE.md` small;
  `svc/big/CLAUDE.md` about 7,000 tokens. Expect PB018 files `['svc/CLAUDE.md', 'svc/big/CLAUDE.md']`, the first
  message matching `/also load in 2 start directories below it \(svc\/a, svc\/b\)/`. With `startDirs: ['svc/a']`
  only, PB018 is on `svc/a/CLAUDE.md`.
- [ ] Run, see them fail; implement; run `npm test`.
- [ ] Docs: PB018 signal and semantics say how the overrun is attributed.
- [ ] Commit `PB018: one finding on the start directory whose own files cause the overrun`.

### Task 2: template folders are not start directories

**Files:** Modify `src/paths.mjs` (`isTemplatePath`), `src/scan.mjs` (`areaDirs`), `src/findings/pointers.mjs`
and `src/findings/loading.mjs` (PB007 skipped in templates), `docs/semantics.md` (start directories, PB007),
`src/catalog.mjs` (PB007 signal); Test `tests/scan.test.mjs`, `tests/pointer-prose.test.mjs`.

`isTemplatePath(rel)`: a directory segment of `rel` matches
`/^(?:_?templates?|skeletons?|scaffold(?:s|ing)?|blueprints?|boilerplates?)$/i`. A `CLAUDE.md` under such a folder
is a template to copy, not a place sessions start: it is not a default start directory (`startDirs` can still name
it) and its pointers and `@imports` are not checked for PB007 (they resolve only after copying).

- [ ] Tests: `hub/templates/project/CLAUDE.md` with `@platform/x.md` and `` See `platform/y.yaml`. `` → no start
  directory `hub/templates/project`, no PB007; with `startDirs: ['', 'hub/templates/project']` the start directory is
  there. `docs/CLAUDE.md` with the same lines still gives PB007 (control).
- [ ] Run, fail, implement, `npm test`, docs, commit `Template folders are not start directories; their pointers are not checked`.

### Task 3: PB108 skips table rows whose table says when to read

**Files:** Modify `src/findings.mjs` (`candidatesOf`); Test `tests/scan.test.mjs`.

For a pointer line that is a table row, find its table's header row (walk up the raw file while lines start with
`|`, first such line). When a header cell matches
`/\bwhen\b|\btrigger|\bread (?:it )?(?:when|before|if)\b|коли|тригер/i`, no PB108 candidate.

- [ ] Tests: always-on `CLAUDE.md` with `| File | Read it when |` table and a row `` | `docs/a.md` | changing the API | ``
  → no PB108; `| File | What |` table with `` | `docs/a.md` | the API | `` → one PB108 (control).
- [ ] Run, fail, implement, `npm test`, commit `PB108: no candidate for a row of a table that says when to read`.

### Task 4: `keep` verdicts by smell and path glob

**Files:** Modify `src/catalog.mjs` (export `DEFAULT_ENFORCE`), `src/check.mjs` (import and re-export it),
`src/config.mjs` (validation), `src/findings.mjs` (`deterministicFindings`), `STANDARD.md` (verdicts),
`plugin/skills/audit/references/apply.md` (Verdicts); Test `tests/check.test.mjs` or `tests/scan.test.mjs`.

Shape: `{"smell": "PB018", "paths": "frontend/**" | ["a/**", "b/**"], "decision": "keep", "reason": "…", "by", "date"}`.
Validation: either `fingerprint` (as today) or `smell` + `paths`; `smell` must be a deterministic catalog id not in
`DEFAULT_ENFORCE`; `reason` must be a non-empty string for the glob form. Matching uses `ignoreMatcher(paths)` on the
finding's `file`. A glob verdict never drops a finding whose mode is `enforce` (`config.checks[id]`, or
`DEFAULT_ENFORCE`).

- [ ] Tests: two PB018 under `svc/` dropped by `{smell: 'PB018', paths: 'svc/**', reason: 'team starts at root'}`;
  config error for `smell: 'PB003'`, for a missing `reason`, for an unknown id; with `checks: {PB018: 'enforce'}` the
  glob verdict is ignored.
- [ ] Run, fail, implement, `npm test`, docs, commit `keep verdicts by smell and path glob for findings that only warn`.

### Task 5: PB002 is low for a lazily loaded `CLAUDE.md`

**Files:** Modify `src/findings/loading.mjs` (`bloatFindings`), `src/catalog.mjs` (PB002 signal), `docs/semantics.md`;
Test `tests/scan.test.mjs`.

The 200-line finding keeps medium for start files; for a `CLAUDE.md` that loads on first touch it is `low` (its
cost is paid only in sessions that touch the area; size and truncation are still PB002 `lazy-size` and PB003).

- [ ] Test: an area `CLAUDE.md` of 250 short lines → PB002 severity `low`; a root `CLAUDE.md` of 250 lines → `medium`.
- [ ] Run, fail, implement, `npm test`, docs, commit `PB002: a long CLAUDE.md that loads on first touch is low`.

### Task 6: the report says what the next maturity level needs

**Files:** Modify `src/maturity.mjs` (`next` in the result), `src/summary.mjs`, `src/html-report.mjs`; Test
`tests/html-report.test.mjs`.

`maturity()` adds `next: {n, name, missing: string[]} | null`: the lowest level not reached, with the names of its
failed checks (`pass === false`). Summary: a line `Next level: L2 (Start fits the budget, nothing truncated) needs: <a>; <b>`.
HTML maturity tile: `<p>To reach level 2: …</p>`. Null at level 5 or when the level is null.

- [ ] Tests: bloated fixture → summary matches `/^Next level: L2 .* needs: Every start directory fits its token budget/m`;
  page contains `To reach level 2`.
- [ ] Run, fail, implement, `npm test`, commit `report: what the next maturity level needs`.

### Task 7: the audit uses observed starts as evidence, not as a verdict

**Files:** Modify `plugin/skills/audit/references/judgement.md`.

- [ ] Add under the scan-finding verdicts: for PB018, PB027 and PB028 in a directory, `sessions.json` `starts` says
  whether this user ever started there. A directory with no observed start is evidence for "When not to act", not
  proof: the history is one person's. Ask the user whether the team starts there before a `keep`.
- [ ] `node tools/validate-plugin.mjs`; commit `audit: observed start directories as evidence for start-directory findings`.

### Task 8: release 0.4.0

- [ ] CHANGELOG `## 0.4.0 (2026-12-21)`, one bullet per task, no repository names.
- [ ] `node tools/bump-version.mjs 0.4.0`; every CONTRIBUTING check.
- [ ] Rescan the audited monorepo (output in the scratchpad) and compare PB018/PB002/PB007 counts with 0.3.1.
- [ ] `/code-review`, fix, push, PR. npm publish is the owner's step before the merge.

## Deferred to 0.5.0

PB029 staleness check and note classes with a mandatory fact check in `apply.md`; PB001 lists the start-file lines
that rely on the removed import's keys; a PB1xx candidate for path rules whose globs miss the files the rule names.
