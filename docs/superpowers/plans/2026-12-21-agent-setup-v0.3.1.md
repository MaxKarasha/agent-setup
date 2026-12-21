# agent-setup 0.3.1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix what a full audit of a large monorepo showed the scanner and the audit skill get wrong, without new
concepts: false PB007/PB014 hits, session history that misses sessions started in subdirectories, instruction files
that `.gitignore` silently keeps from the team, area scans that hand ancestor findings to every area, a money figure
that does not say what it leaves out, and two gaps in the skills.

**Architecture:** Each fix stays in the module that owns the behaviour (`src/sessions.mjs`, `src/drift.mjs`,
`src/findings/pointers.mjs`, `src/scan.mjs`, `src/summary.mjs`, `src/html-report.mjs`). One new module,
`src/ignored-instructions.mjs`, gathers the gitignore facts behind the new finding PB030. Result formats only gain
fields; `schemaVersion` stays 1.

**Tech Stack:** Node 20+, `node:*` modules only at runtime, `node:test`, esbuild for `dist/`.

**Spec:** the review of the monorepo run (owner's notes, not in the repository) as triaged in this session; the 0.4.0
items are listed at the end and are not part of this plan.

## Global Constraints

- Runtime code imports `node:*` and sibling modules only (ADR-0001).
- Claims about Claude Code cite a documented or measured basis with its scope (ADR-0002); a git behaviour cites git's
  documentation.
- Fixtures and tests are synthetic: no names, paths or numbers from the audited repository.
- `scan`, `explain`, `check` and `sessions` never write into the scanned repository.
- Findings that depend on the machine never gate `check` (`MACHINE_ONLY` in `src/check.mjs`).
- Every number shown carries `estimated`, `calibrated` or `measured`.
- CHANGELOG says what changed; it names no repository. Testing may be described only as "on a large monorepo".
- After a change in `src/`: `npm run build`; before the PR, every check in `CONTRIBUTING.md`.

## Review Focus

- A sibling repository whose folder name extends this one's (`repo` and `repo-old`) must not leak its sessions into
  `sessions` output: Task 1 test `a sibling folder with a longer name is not this repository`.
- A real stale version claim on a line that also says "any more" about something else is lost: accepted as the cost of
  the line-level rule `HISTORY` already uses; Task 2 keeps the existing positive tests green.
- A real missing repository path whose first folder has dots (`app.web/src/x.ts`) must still be reported: Task 3 test
  `a dotted folder that is not a domain is still a pointer`.
- `git check-ignore` on a repository without `.gitignore`, or outside git, must yield no PB030 and no error: Task 4
  tests `no git, no PB030` and `nothing ignored, nothing reported`.
- An area scan must still return the area's own PB018 and PB003 findings: Task 5 test.

---

### Task 1: `sessions` reads sessions started in subdirectories

**Files:**
- Modify: `src/sessions.mjs` (`projectFolder` → `projectFolders`, `extractSessions`)
- Modify: `plugin/skills/audit/references/evidence.md:7` (document `starts`)
- Test: `tests/sessions.test.mjs`

**Interfaces:**
- Produces: `extractSessions(projectDir, opts)` returns `{sessions, skipped, starts, events}`; `starts` is
  `{dir: string, sessions: number}[]`, `dir` relative to the root (`.` for the root), sorted by sessions desc then dir.

Claude Code names a session's history folder after its working directory, so a session started in `<root>/web` lives
in `<slug>-web`. Candidate folders: the root's slug folder (as today) plus every folder under `~/.claude/projects/`
whose name starts with `<slug>-`. A candidate other than the root's own folder is kept only when the `cwd` field in the
first 50 lines of its newest transcript resolves inside the root (same check as `isOutside`); this drops a sibling
repository whose name extends the root's. The newest `max` sessions are taken across all kept folders. A session's
start directory is its first `cwd` relative to the root, or `.` when the transcript has none.

- [ ] **Step 1: Write the failing tests**

```js
test('sessions started in a subdirectory are read and counted by start directory', () => {
  // fake home: root folder with the 3 fixture sessions; `<slug>-web` with one transcript whose lines carry cwd <root>/web
  const r = extractSessions(root, { home });
  assert.equal(r.sessions, 4);
  assert.deepEqual(r.starts, [{ dir: '.', sessions: 3 }, { dir: 'web', sessions: 1 }]);
});
test('a sibling folder with a longer name is not this repository', () => {
  // `<slug>-old` whose transcript cwd is `<root>-old`: ignored
  assert.equal(extractSessions(root, { home }).sessions, 3);
});
```

- [ ] **Step 2: Run** `node --test tests/sessions.test.mjs` — expect both new tests to FAIL (`starts` undefined, 3 ≠ 4).
- [ ] **Step 3: Implement** in `src/sessions.mjs`.
- [ ] **Step 4: Run** `node --test tests/sessions.test.mjs` — all PASS.
- [ ] **Step 5: Update** `evidence.md` line 7: `{sessions, skipped, starts, events}`; `starts` counts sessions per start
  directory of this user's history only (one person's history, not the team's).
- [ ] **Step 6: Commit** `sessions: read sessions started in subdirectories; count them by start directory`.

### Task 2: PB014 skips lines about a version the repository left

**Files:**
- Modify: `src/drift.mjs:28` (`HISTORY`)
- Test: `tests/profile.test.mjs` (`frameworkDrift: ranges, migration notes, …`)

Add to `HISTORY`: `moved (?:off|away from)`, `any ?more`, `no longer`, `used to`, `більше не`, `вже не`,
`перейшли з`, `переїхали з`. `was`/`were` stay out: "Nuxt 3 was chosen" is still a claim.

- [ ] **Step 1: Add lines to the existing negative test:** `'The services moved off .NET 7 last year.'`,
  `'No image is on Vue 2 any more.'`, `'React 16 is no longer used.'`, `'Сервіси більше не на .NET 7.'`,
  `'Ми перейшли з Nuxt 3 на поточну версію.'`; add `<Project><PropertyGroup><TargetFramework>net9.0</TargetFramework>`
  in a `.csproj` so .NET has a version in force (see the drift fixture for the shape).
- [ ] **Step 2: Run** `node --test tests/profile.test.mjs` — FAIL.
- [ ] **Step 3: Extend `HISTORY`.**
- [ ] **Step 4: Run** — PASS, the positive drift tests unchanged.
- [ ] **Step 5: Commit** `PB014: lines about a version the repository moved off are history`.

### Task 3: PB007 skips URL patterns, domains and files of a separate repository

**Files:**
- Modify: `src/findings/pointers.mjs` (`proseReason`)
- Modify: `src/catalog.mjs` PB007 `signal` text (the list of prose rules), `docs/semantics.md` PB007 section
- Test: `tests/pointer-prose.test.mjs`

New reasons in `proseReason`, checked before `existsBySuffix`:
- `route or URL pattern`: a segment starts with `:` followed by a letter (`users/:id/x.json`).
- `domain`: the first segment is a host name: at least three dot-separated labels, or two labels whose last is one of
  `com org net io dev app design cloud ai co edu gov` (case-insensitive), and the segment is not a top-level entry of
  the repository (`index.topLevel`).
- `URL path`: the target starts with `/` and the same line contains a word from
  `\b(?:URL|endpoint|serves?|served|route)\b|віддає|роздає|маршрут`.
- `another repository` also when, within the 12 words before the target on the same line (ignoring clause cuts), the
  line says `(?:separate|another|other|different|its own) repo(?:sitory)?`, `окрем\w* репозитор`, `інш\w* репозитор`.

- [ ] **Step 1: Write the failing test**

```js
test('PB007: URL patterns, host names, served URL paths and separate repositories are not pointers', () => {
  assert.deepEqual(broken('The mock answers `cdn.example.design/:prefix.json`.'), []);
  assert.deepEqual(broken('Handlers: `api/:tenant/users.json`.'), []);
  assert.deepEqual(broken('The server serves the bundle at `/widget/index.js`.'), []);
  assert.deepEqual(broken('Сервер віддає збірку за `/widget/index.js`.'), []);
  assert.deepEqual(broken('The portal is a separate repository (`web/apps/portal/README.md`).'), []);
  assert.deepEqual(broken('Портал живе в окремому репозиторії (`web/apps/portal/README.md`).'), []);
});
test('PB007: a dotted folder that is not a domain is still a pointer', () => {
  assert.equal(broken('See `app.web/src/missing.md`.', { 'app.web/src/a.md': 'x\n' }).length, 1);
  assert.equal(broken('See `docs/missing.md` for the served pages.').length, 1, 'a relative path is not a URL path');
});
```

- [ ] **Step 2: Run** `node --test tests/pointer-prose.test.mjs` — FAIL.
- [ ] **Step 3: Implement the four reasons.**
- [ ] **Step 4: Run** `node --test tests/pointer-prose.test.mjs tests/pointer-recall.test.mjs` — PASS (recall unchanged).
- [ ] **Step 5: Update** the PB007 `signal` in `src/catalog.mjs` and the PB007 section of `docs/semantics.md`; run
  `node tools/gen-smells-doc.mjs` and `node tools/gen-smells-doc.mjs --check`.
- [ ] **Step 6: Commit** `PB007: URL patterns, host names, served URL paths and separate repositories are prose`.

### Task 4: PB030 ignored-instruction-file, and the gitignore fact for apply

**Files:**
- Create: `src/ignored-instructions.mjs`
- Create: `src/findings/ignored.mjs`
- Modify: `src/scan.mjs` (collect the facts; `gitignored` in the result), `src/findings.mjs` (wire the builder),
  `src/check.mjs:27` (`MACHINE_ONLY` gains `PB030`), `src/catalog.mjs` (entry and `EFFORT`), `schema/scan.schema.json`
  (`gitignored`), `docs/semantics.md` (PB030 section), `plugin/skills/audit/references/apply.md` (pre-flight),
  `plugin/skills/audit/references/smells.md` (generated)
- Test: `tests/ignored.test.mjs`

**Interfaces:**
- Produces: `ignoredInstructions(root, files, dirs) → {dirs: string[], files: {path: string, pattern: string|null}[]}`.
  `dirs`: of `<d>/.claude/rules`, `<d>/.claude/skills` for each start directory `d`, those a new file would be ignored
  in (probe `git check-ignore --stdin -z` with `<dir>/agent-setup-probe.md`). `files`: instruction files that exist on
  disk and git ignores — `git ls-files -z -o -i --exclude-standard --` over `<d>/.claude/{rules,skills,commands,agents}`,
  `<d>/.claude/settings.json`, `<d>/CLAUDE.md`, `<d>/.claude/CLAUDE.md`, `<d>/AGENTS.md`; `pattern` is
  `<source>:<line>: <pattern>` from `git check-ignore -v` on the first file of each group. Outside git: both empty.
- Scan result gains `gitignored: {dirs, files}` (paths only).
- PB030 (severity high, kind det): one finding per group (`<d>/.claude/<sub>` or the single file), `file` = the group
  path, `key` = group path, message
  `` `N files under <group> exist here but git ignores them (<pattern>): teammates and CI never get them.` ``.
  Collected only when `machineOnly` is true (as PB029); `check` drops it.

Basis for `docs/semantics.md`: gitignore documentation, "A gitignore file specifies intentionally untracked files that
Git should ignore. Files already tracked by Git are not affected" (https://git-scm.com/docs/gitignore). Not measured:
that teammates lack the files follows from git; no session was run.

- [ ] **Step 1: Write the failing tests** in `tests/ignored.test.mjs` with `makeRepo` (git on):
  - `.gitignore` `**/.claude/*` + `!**/.claude/skills/`; files `.claude/rules/api.md`, `.claude/skills/s/SKILL.md`,
    `web/CLAUDE.md`, `web/.claude/rules/ui.md` → `scan(root,{home}).gitignored.dirs` deep-equals
    `['.claude/rules', 'web/.claude/rules']`; PB030 findings for `.claude/rules` and `web/.claude/rules`, high, message
    includes `.gitignore:1`; none for skills.
  - `nothing ignored, nothing reported`: no `.gitignore` → `gitignored` `{dirs: [], files: []}`, no PB030.
  - `no git, no PB030`: `makeRepo(…, {git: false})` → same.
  - `check drops PB030`: `runCheck` on the first repo has no PB030 in its findings.
- [ ] **Step 2: Run** `node --test tests/ignored.test.mjs` — FAIL.
- [ ] **Step 3: Implement** the module, the builder, the wiring, `MACHINE_ONLY`, the catalog entry (`signal` and
  `whenNot`: "the file is personal on purpose: move it to `~/.claude/` or `CLAUDE.local.md`, or record a `keep`
  verdict"), the schema property and the semantics section.
- [ ] **Step 4: Run** `npm test` — PASS; `node tools/gen-smells-doc.mjs --check` — PASS after regenerating.
- [ ] **Step 5: apply.md pre-flight:** before writing any file under `.claude/`, look up `scan.gitignored.dirs`; when
  the target directory is listed, the first change of the plan is a `.gitignore` exception (`!**/.claude/rules/`) shown
  to the user, or the content goes to a tracked place instead. After applying, run `git check-ignore` on every new
  file and report any that is ignored.
- [ ] **Step 6: Commit** `PB030: instruction files that git ignores; apply checks .gitignore before writing`.

### Task 5: an area scan owns only the area's files

**Files:**
- Modify: `src/scan.mjs` (`resultFindings`), `cli/agent-setup.mjs` help line for `--area` if it says otherwise
- Test: `tests/scan.test.mjs` (`start directories: the root plus every area; --start and --area narrow them`)

`--area <dir>` keeps a finding or candidate only when its `file` is under `<dir>/`; findings on ancestor files
(the root `CLAUDE.md`, the root settings) and findings without a file belong to the root and come from the full scan.
`--area .` keeps everything, as today.

- [ ] **Step 1: Change the assertion** to `area.findings.every((f) => f.file !== null && f.file.startsWith('api/'))`
  and add `assert.ok(area.findings.some((f) => f.id === 'PB018' || f.id === 'PB002'))` on a fixture area that has one.
- [ ] **Step 2: Run** `node --test tests/scan.test.mjs` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test` — PASS.
- [ ] **Step 5: Commit** `scan --area: findings on ancestor files stay with the root`.

### Task 6: the money figure says what it leaves out

**Files:**
- Modify: `src/summary.mjs:24-27`, `src/html-report.mjs` (Excess context assumptions)
- Test: `tests/html-report.test.mjs`, `tests/scan.test.mjs` (summary line assertions)

Summary line becomes
`Excess context: $X per team-month (N tokens per root session at start; lazy loads not counted; <model>, prices of <date>)`
(and the no-price variant gains `per root session at start; lazy loads not counted`). The HTML assumptions list gains:
`<li>Instructions that load later, when a session reads or edits a file (nested CLAUDE.md files, path rules), are not counted: they depend on the work done. agent-setup measure records them.</li>`

- [ ] **Step 1: Update the assertions** that match the summary line and add one for the new HTML bullet.
- [ ] **Step 2: Run** the two test files — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test` — PASS.
- [ ] **Step 5: Commit** `report: the excess-context figure says lazy loads are not counted`.

### Task 7: skills — fan-out ids and ownership, consent before `measure start`

**Files:**
- Modify: `plugin/skills/audit/references/fan-out.md`, `plugin/skills/measure/SKILL.md`, and the audit `SKILL.md`
  step that offers measuring, if it runs `measure start` itself

- [ ] **Step 1: fan-out.md, Dispatch:** add "A finding the area finds that is not in its scan JSON gets a PB1xx id
  (`smells.md`) and a fingerprint per `report-template.md`; never a PB0xx id: those come only from the scanner." and
  "The area scan holds only findings on files under the area; findings on ancestor files are yours."
- [ ] **Step 2: measure SKILL.md step 3:** before `measure start`, ask the user to confirm, saying that it adds one
  temporary hook to `.claude/settings.local.json` and that `measure stop` removes exactly that hook; run it only after
  a yes (Claude Code's auto mode may block a write to settings files that the user did not ask for).
- [ ] **Step 3: Run** `node tools/validate-plugin.mjs` — PASS.
- [ ] **Step 4: Commit** `skills: PB1xx ids for model findings in fan-out; ask before measure start`.

### Task 8: release 0.3.1

**Files:** `CHANGELOG.md`, version files via `tools/bump-version.mjs`, `dist/agent-setup-check.mjs`

- [ ] **Step 1:** `CHANGELOG.md` `## 0.3.1 (2026-12-21)`: one bullet per task, what changed, no repository named;
  the fixes came from an audit "of a large monorepo".
- [ ] **Step 2:** `node tools/bump-version.mjs 0.3.1`.
- [ ] **Step 3:** run every check in `CONTRIBUTING.md`; all pass, `node dist/agent-setup-check.mjs .` exits 0.
- [ ] **Step 4:** run the scanner on the audited repository locally (output to the scratchpad only) and compare the
  PB007, PB014 and PB030 counts with 0.3.0.
- [ ] **Step 5:** commit `Release 0.3.1`; review the branch with `/code-review`; open the PR. npm publish is the
  owner's step and comes before the merge.

## Deferred to 0.4.0

PB018 reported once on the file that causes the excess (not per start directory) and observed starts in the report;
template directories (`templates/` with missing `@imports`); PB029 staleness check and note classes; PB001 lists the
start-file lines that rely on the removed import's keys; PB1xx candidate for path rules whose globs miss the files the
rule names; PB108 noise (table rows with a trigger column); maturity "missing for the next level" line; `keep`
verdicts by smell and directory glob for warn-only smells; PB002 low for lazy files.
