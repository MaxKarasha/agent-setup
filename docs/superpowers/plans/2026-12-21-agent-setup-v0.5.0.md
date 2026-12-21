# agent-setup 0.5.0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Knowledge that moves into the repository is checked first: auto-memory notes that name paths the repository
no longer has are flagged, notes are sorted by class, removing a data import names the rules that relied on it, and a
path rule whose globs miss the files it names becomes a candidate for the model.

**Architecture:** `src/personal-knowledge.mjs` (`memoryNotes`) gains a staleness check and classes, rendered by
`src/findings/personal.mjs`; `src/findings/loading.mjs` (`importFindings`) lists start-file lines that name keys of
an imported data file; `src/findings.mjs` (`candidatesOf`) emits PB113 candidates; `src/catalog.mjs` gets PB113.
Formats only gain fields.

**Tech Stack:** Node 20+, `node:*` only at runtime, `node:test`, esbuild for `dist/`.

**Spec:** block 2 of the 0.4.0 proposal (deferred list of `docs/superpowers/plans/2026-12-21-agent-setup-v0.4.0.md`).

## Global Constraints

- As in 0.4.0. PB029 output holds names, counts and line numbers only, never a note's text.
- A path counts as present when a tracked or untracked file has it, lies below it, or ends with it.

## Review Focus

- A note whose backticked tokens are not paths (`npm test`, `useState`) is not stale: Task 1 test.
- A note path that exists below another folder (`src/a.ts` for `packages/x/src/a.ts`) is not stale: Task 1 test.
- A YAML key that is a common word (`name`, `path`) must not flood PB001: only keys of 3+ characters named in backticks
  count, and generic keys are skipped: Task 2 test.
- A rule that names a file only as an example of what not to touch still yields only a candidate, never a finding:
  PB113 is model-judged.

---

### Task 1: PB029 flags stale notes and sorts notes by class

**Files:** `src/personal-knowledge.mjs` (`memoryNotes(root, home, files)`), `src/findings/personal.mjs` (memory
case), `docs/semantics.md` (PB029), `src/catalog.mjs` (PB029 signal), `plugin/skills/audit/references/apply.md`
(Personal-only knowledge); Test `tests/personal.test.mjs`.

- Paths in a note: backticked tokens without spaces that contain `/` or end in a file extension, not URLs, not
  starting with `~`, `/` or `$`. A note is stale when it names at least one path and one of them is absent.
- Classes for notes that are not `user`: `security` when the text matches
  `/\b(?:incident|password|passwd|secret|token|credential|vulnerab\w*|leak)\b|інцидент|пароль|токен|секрет/i`;
  else `personal` when its type is `feedback` and it names no path that exists in the repository; else `team`.
- The memory item gains `stale: {count, names}` (names: up to 5 note file names) and
  `classes: {team, security, personal}`; the PB029 message adds `; N of them name paths the repository no longer has`
  when N > 0, the evidence adds the classes and the stale note names.
- `apply.md`: before moving a note's fact into the repository, check it against the code (paths, names, numbers); a
  note listed as stale is checked line by line; `security` notes are not moved without the user's explicit yes.
- [ ] tests → fail → implement → `npm test` → docs → commit `PB029: stale auto-memory notes and note classes`.

### Task 2: PB001 names the start-file lines that rely on an imported data file

**Files:** `src/findings/loading.mjs` (`importFindings`), `docs/semantics.md` (PB001); Test `tests/scan.test.mjs`.

- For a PB001 on a `.yaml`, `.yml` or `.json` import: keys = YAML `key:` at any indentation and JSON `"key":`, 3+
  characters, not in `name path type id title description value key items list data`. Lines of the start files of the
  same start directory (the imported file excluded) with a backticked span that holds a key as a word.
- Message adds `` N start-file lines name its keys (`nda`, …): they lose that data when the import goes; move what
  they need into the start file. ``; evidence lists `file:line` (up to 5).
- [ ] tests → fail → implement → `npm test` → docs → commit `PB001: name the start-file lines that rely on an imported data file`.

### Task 3: PB113 candidate, a path rule whose globs miss the files it names

**Files:** `src/catalog.mjs` (PB113, EFFORT), `src/findings.mjs` (`candidatesOf`), `schema/report.schema.json` (two id
enums), `docs/semantics.md` (model-judged list), `plugin/skills/audit/references/smells.md` (generated); Test
`tests/noise.test.mjs`, `tests/scan.test.mjs` (catalog counts 30/13).

- For every `.claude/rules/**/*.md` with `paths`, backticked names in its body that resolve to repository files (a
  path: exact or by suffix; a bare file name: by basename, at most 3 matches). When a resolved file matches none of
  the rule's globs (relative to the folder that holds `.claude/`), one candidate per rule:
  `{id: 'PB113', file, line, detail: '<rule> names <file> but its paths (<globs>) do not match it'}`.
- Catalog: `llm('PB113', 'rule-misses-named-files', 'medium', …)`; when not to act: the file is named as an example
  or as something the rule does not cover.
- [ ] tests → fail → implement → `npm test` → regenerate smells doc → commit `PB113: candidate for a path rule whose globs miss the files it names`.

### Task 4: release 0.5.0

- [ ] CHANGELOG, `node tools/bump-version.mjs 0.5.0`, every CONTRIBUTING check, scan the audited monorepo read-only,
  `/code-review`, fix, push, PR. npm publish is the owner's step before the merge.
