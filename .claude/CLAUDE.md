# agent-setup

Contributor notes for this repository: a Node CLI (`cli/agent-setup.mjs`), a Claude Code plugin (`plugin/`) and a
standard (`STANDARD.md`) for how a repository's Claude Code instructions load into context. English only.

## Commands

- `npm test`: all unit tests (Node test runner over `tests/**/*.test.mjs`).
- `node --test tests/<name>.test.mjs`: one test file while iterating.
- `npm run build`: rebuild `dist/agent-setup-check.mjs` after any change in `src/`; `node tools/check-dist.mjs` fails
  CI when it is stale.
- `node tools/validate-plugin.mjs`, `node tools/gen-smells-doc.mjs --check`, `node tools/bump-version.mjs --check`,
  `node tools/make-icon.mjs --check`: the other CI checks.
- `node dist/agent-setup-check.mjs .`: the tool's own check on this repository; must exit 0.

## Map

- `cli/agent-setup.mjs`: CLI entry and argument parsing; `cli/measure-log.mjs` is the hook script `measure` installs.
- `src/`: the scanner. `src/scan.mjs` builds the result, `src/loadmodel.mjs` decides what loads per start
  directory, `src/findings/` holds the deterministic checks (PB0xx), `src/catalog.mjs` their metadata,
  `src/html-report.mjs` the page, `src/check-cli.mjs` the CI gate that `dist/` bundles. Runtime code imports `node:*`
  modules only.
- `plugin/`: the Claude Code plugin, Markdown, JSON and the icon only (the Claude Directory takes no code from an
  organization that is not Verified). `plugin/skills/` (`run`, `audit`, `measure`) run the CLI as
  `npx --yes @maxkarasha/agent-setup@<this version>`; `plugin/skills/audit/references/` holds the smell catalog,
  judgement guide and report template the audit reads. `.claude-plugin/marketplace.json` at the root points to it.
- `schema/`: JSON schemas of the scan result and the audit report.
- `tests/`: unit tests; `tests/fixtures/` holds synthetic repositories, several of them broken on purpose, so the
  repository's own check ignores them (`.agent-setup.json`) and Claude Code sessions skip their `CLAUDE.md` files
  (`claudeMdExcludes` in `.claude/settings.json`).
- `tools/`: build, release and validation scripts; `tools/hooks/` holds this repository's own Claude Code hooks.
- `ci/`: copy-paste CI jobs for users. `examples/`: a sample repository and the reports made from it.

## Where to read

| File | What it is | When to read |
|---|---|---|
| `STANDARD.md` | the standard: measured facts, budgets, triggers, review and CI | changing what a finding recommends, a budget or a threshold |
| `docs/semantics.md` | the documented or measured behaviour each check relies on | adding or changing a check in `src/findings/` |
| `docs/research/2026-12-19-loading-facts.md` | what Claude Code 2.1.353 loaded in headless sessions, with evidence and limits | any claim about loading, truncation, imports or settings in subdirectories |
| `docs/decisions/README.md` | current decisions, one line each | changing dependencies, how claims are worded, or what `check` enforces by default |
| `evals/README.md`, `evals/RESULTS.md` | plugin evals against a no-plugin baseline | changing a skill, or quoting eval numbers |
| `CONTRIBUTING.md` | setup and the checks before a pull request | opening a pull request |

## Rules

- Every claim about Claude Code behaviour cites its basis with its scope: a code.claude.com page, or a measurement in
  `docs/research/` with the version, platform and what was not tested. Do not widen a measured claim beyond what was
  measured (ADR-0002).
- Every number shown to a user carries a label: `estimated`, `calibrated` or `measured`.
- Fixtures are synthetic: no names, paths, code or numbers from a real repository.
- `scan`, `explain`, `check` and `sessions` never write into the scanned repository except files the user names.
- Skills keep `disable-model-invocation: true`; no `agents/` directory; the only binary file is
  `plugin/.claude-plugin/icon.png`, drawn by `tools/make-icon.mjs`. Nothing in `plugin/` runs or names a file of the
  plugin: the skills reach the CLI only through the pinned npm release, which `tools/bump-version.mjs` keeps in step.
- Before a pull request, run the checks in `CONTRIBUTING.md` and review the diff with `/code-review`.
