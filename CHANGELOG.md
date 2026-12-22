# Changelog

## 0.6.0 (2026-12-22)

- New check PB031 dead-glob: a scope that matches no file, usually after a folder was renamed. It reads the `paths` of path
  rules, the "Applies to" column of the decision index and the "Scope" column of the rule registry. Medium when none of
  the globs match, low when others still do; `check` warns by default. Suggested by a reader of the article.

## 0.5.0 (2026-12-21)

Knowledge that moves into the repository is checked first.

- PB029 sorts this project's auto-memory notes into classes (team, security, personal) and flags stale notes: notes
  that name, in backticks, a repository path that no longer exists. The finding gives the counts and up to five stale
  note file names, never their text. The audit checks every fact against the code before it moves a note into the
  repository, and moves security notes only after the user's explicit yes. On a large monorepo it flagged 10 of 33
  notes, about as many as a manual review had found out of date.
- PB001 on a YAML or JSON import lists the start-file lines that name the file's keys in backticks: rules that read
  the imported data and lose it when the import is replaced by a routing row.
- New model-judged smell PB113 rule-misses-named-files: the scanner lists, as candidates, path rules that name
  repository files their own `paths` globs do not match, so the rule does not load while those files are edited.

## 0.4.0 (2026-12-21)

Less noise on large repositories. On a large monorepo the scan went from 35 findings to 18, and PB018 from 20 high
findings to 3.

- PB018 is reported once, on the start directory whose own files cause the overrun. A directory below a start
  directory that is already over, whose own files stay within the budget, is named in that ancestor's finding ("the
  same files also load in N start directories below it") instead of getting its own, so a short `CLAUDE.md` in a
  project folder adds no finding. A directory whose own files alone exceed the budget is still reported; the
  ancestor's finding is high when any directory in it is clearly over; keeping it brings those directories back.
- Template folders are not default start directories, and pointers and `@imports` in them are not checked for
  PB007: a folder named `templates`, `skeleton`, `scaffold`, `blueprint` or `boilerplate` whose `CLAUDE.md` has an
  `@import` that resolves only after the template is copied. A folder that is only named `templates` stays a normal
  area, and `startDirs` can still name a template folder.
- `keep` verdicts by smell and path glob: `{"smell": "PB018", "paths": "packages/**", "decision": "keep", "reason":
  "…"}` keeps every finding of that smell whose file or start directory matches the glob. The reason is required; the verdict is refused for the
  smells `check` enforces by default and has no effect on a smell a team sets to `enforce`.
- PB002 for a `CLAUDE.md` over 200 lines is low when the file is an area's (it costs only the sessions that start in
  or touch the area), and stays medium for a file every root session loads.
- PB108 gives no candidate for a row of a table whose header says when to read ("Read it when", "Коли читати").
- The summary and the HTML report say what the next maturity level needs ("To reach level 2 (…): …").
- The audit treats the start directories seen in `sessions.json` as evidence for start-directory findings, not as a
  verdict: the history is one person's.

## 0.3.1 (2026-12-21)

Fixes found by a full audit of a large monorepo.

- PB030 ignored-instruction-file: Markdown rules, skills, commands, subagents, `CLAUDE.md`, `AGENTS.md` and the shared
  `.claude/settings.json` that exist on this machine but that git ignores, so teammates and CI never get them. One
  finding per folder or file, with the `.gitignore` line that ignores it. `check` drops it like PB029. The scan result
  also lists in `gitignored.dirs` the `.claude/rules` and `.claude/skills` folders where git would ignore a new file,
  and the audit checks it before it moves text into a new file.
- `agent-setup sessions` also reads sessions started in a subdirectory of the repository (Claude Code keeps them in a
  separate history folder) and counts sessions per start directory in a new `starts` field. Each transcript is placed
  by its own working directory, so a sibling repository whose folder name only extends this one's is left out, and so
  are sessions in a nested repository or worktree and in folders git ignores.
- PB007 no longer reports route templates (`users/:id`), paths that start with a host name (`cdn.example.com/x.json`),
  URL paths the application serves (`/widget/index.js` on a line about a URL or a route), or a path that a sentence
  places in a separate repository, in English or Ukrainian.
- PB014 skips lines about a version the repository moved off ("moved off", "no longer", "any more", "used to",
  "більше не", "перейшли з").
- `scan --area <dir>` returns only findings on files under that directory; findings on the root and other ancestor
  files stay with the full scan, so parallel area reviews no longer repeat them.
- The excess-context figure says that it prices sessions started at the root, at start, and that instructions loaded
  later on file touch are not counted.
- The audit's fan-out gives findings a subagent adds a PB1xx id, never a PB0xx one, and the measure skill asks before
  `measure start` writes its temporary hook.

## 0.3.0 (2026-12-20)

- PB029 personal-only knowledge: knowledge about the repository that lives only on this machine. The scan reports
  this project's auto-memory notes (by type; `user` notes left out), personal skills, rules and `~/.claude/CLAUDE.md`
  sections that name the repository (its folder, remote or root package name, or two of its distinctive paths and
  npm scripts), personal rules whose `paths` glob is rooted in one of its folders, `.claude/` skills, rules, commands
  and agents git neither tracks nor ignores, hook events only in an untracked `settings.local.json`, and MCP servers
  the instructions name that only `~/.claude.json` configures. Only names, counts, line numbers and matched repository identifiers enter the result,
  never personal text. `check` drops PB029, so CI results do not depend on the machine; `--home <empty dir>` turns it
  off.
- `tools/bump-version.mjs` also updates the `@<major>.<minor>` pin in the CI snippets under `ci/` (not for a
  prerelease).

## 0.2.0 (2026-12-19)

- The plugin moved to `plugin/` and holds only Markdown, JSON and its icon, so it can be listed in the Claude
  Directory. Its skills run the CLI as `npx --yes @maxkarasha/agent-setup@0.2.0` instead of the copy that used to ship
  inside the plugin: the first run downloads it from npm and needs Node 20 or newer. Installing, the skill names and the
  commands are unchanged; `.claude-plugin/marketplace.json` now points to `./plugin`.
- `agent-setup paths` prints where the installed CLI keeps the files a team copies into its repository (the
  single-file CI check, the CI snippets, the JSON schemas). The audit uses it to set up the CI check.
- The npm package is `@maxkarasha/agent-setup` (npm refused the unscoped name); the HTML report's plugin install line
  and the SARIF tool name keep `agent-setup`.

## 0.1.0 (2026-12-19)

First release. The npm package is `@maxkarasha/agent-setup`; the command it installs is `agent-setup`.

- `npx @maxkarasha/agent-setup`: scans a repository and writes a one-page HTML report (excess context in dollars with its
  assumptions, context share, rules the agent may never see, maturity level, top proposals) plus a terminal summary.
  `scan --out` writes the full JSON result.
- Load model per start directory, built on behaviour measured on Claude Code 2.1.353: path rules and nested
  `CLAUDE.md` load on Read and Write but not on Grep or Glob; lazy files are cut at about 150,000 chars on 1M-window
  models (40,000 on 200K windows, per the docs); root `@imports` and the shared root `.claude/settings.json` do not
  reach sessions started in a subdirectory (measured for an
  `InstructionsLoaded` hook and a `Read` deny rule). See `docs/research/2026-12-19-loading-facts.md`.
- 28 deterministic findings (PB001–PB028) and 12 model-judged ones (PB101–PB112), each documented in
  `plugin/skills/audit/references/smells.md` with the behaviour it relies on in `docs/semantics.md`.
- Paths a repository excludes with `ignore` in `.agent-setup.json` are left out of the scan, and pointers into them
  are not reported as broken or unshared.
- `explain <dir|file>`: what loads for a session started in a directory, or what touching a file adds.
- `check`: the CI gate, also shipped as the single-file `dist/agent-setup-check.mjs`. Baseline without line numbers,
  per-finding `off`/`warn`/`enforce`, `--min-level`, text, GitHub, GitLab Code Quality and SARIF output. Snippets in
  `ci/`.
- `validate-report`: checks that every finding of an audit report has evidence, conclusion, proposal, effect, cost,
  alternatives including doing nothing, and confidence, and that every scan finding is covered.
- `measure start|stop|status`: logs real loads with an `InstructionsLoaded` hook in `.claude/settings.local.json`.
- `calibrate`: compares the token estimate with the Anthropic API's count (sends text only when run with a key).
- `verify`: re-measures the loading facts on the installed Claude Code with four headless `claude -p` sessions on a
  synthetic repository in the user cache, and prints probe, expected, observed and match (exit 0 all match, 1 a
  difference). `--write` stores the observed facts and `factsMeasured` (version, model, date) in `.agent-setup.json`;
  `scan` and `check` then print one line when the installed version differs. New facts `sharedSettingsApplyBelowRoot`
  and `sharedDenyApplyBelowRoot` (both default false): when true, PB027 stops counting the root's hook events or deny
  rules.
- `ci/github-actions-verify.yml` and `ci/gitlab-ci-verify.yml`: run `verify` weekly with an API key, so the job fails
  when Claude Code starts loading differently. `verify` never asks for confirmation when `CI` is set.
- `sessions`: Bash commands and edits from local Claude Code transcripts; known token formats and values of keys such
  as password, secret, token, api_key, private_key are masked; other secrets may not be.
- `backup` and `revert`, with SHA-256 manifests; revert refuses to overwrite hand edits unless forced.
- No write goes through a symlink: `measure`, `verify --write`, `backup` and `revert` refuse a target that is one.
  The scan does not read an instruction or settings file that a symlink sends outside the repository; it marks it
  `skipped` (`outside-link`) and counts it in `profile.linksOutside`.
- Claude Code plugin with three skills, all `disable-model-invocation: true`: `/agent-setup:run`,
  `/agent-setup:audit`, `/agent-setup:measure`. The CLI lives in `cli/`, since claude.ai refuses plugins with files in
  `bin/`.
- `STANDARD.md` v0.1, eval cases in `evals/` with results, and a worked example in `examples/`.
- Field study of 60 public repositories (`docs/research/2026-12-19-field-study.md`, `tools/field-study.mjs`) and the
  scanner changes it caused: PB001 no longer reports `@AGENTS.md` imported by the `CLAUDE.md` next to it; PB028 says
  when the file is only a bridge to `AGENTS.md` and is high then; PB007 skips prose that only names a file (679 findings
  in 31 repositories became 32 in 9, with 8 real by hand check, and a constructed set of 28 broken pointers is all reported); PB027 counts deny rules and blocking hooks as
  guardrails and reports other hooks as low.
- `check` enforces PB003, PB008, PB010, PB015 and PB019 by default. PB007 (broken pointer) warns: its precision in
  the field study was 25%, too low for a check that fails a merge request. Enforce it per repository with
  `"checks": {"PB007": "enforce"}`.
- This repository's own setup: `.claude/CLAUDE.md` (kept out of the plugin root, where the plugin validator flags a
  `CLAUDE.md`), `.claude/settings.json` (fixture exclusions, an edit-time syntax
  check), decisions in `docs/decisions/`; `tools/bump-version.mjs` and `tools/make-icon.mjs`.
