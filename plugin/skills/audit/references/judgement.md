# Judgement

How to turn scan facts into findings. Read it in step 5; fan-out subagents read it too.

## No evidence, no finding

A finding stands on *evidence* the reader can check: a file and line, a number from `scan.json`, `explain` output, or
one quoted line. A suspicion without evidence goes into the report's `notVerified`, never into `findings`. A finding
exists because of what happens in a session of this repository, never because the repository lacks this standard's
layout.

Each scan finding gets a verdict:
- Confirm when the file, read at the cited line, shows what the message says. Add the *conclusion* the scanner
  cannot draw: which work suffers, which rule is lost, who is affected (everyone, or only sessions started in an area).
- Dismiss when the smell's "When not to act" in `smells.md` holds here, or the file shows the signal misfired
  (a keyword in a code sample, a dated file name that is not history). Keep the finding in the report with
  `verdict: "keep"`, the reason as its conclusion, and "no change" as its proposal, so the validator sees it covered
  and the user can record the verdict.
- Start-directory findings (PB018, PB027, PB028) assume sessions start in that directory. `sessions.json` `starts`
  shows where this user's sessions started. A directory with no observed start is evidence for "When not to act",
  not proof: the history is one person's, on one machine. Ask whether the team starts sessions there before a
  `keep`, and when the answer covers a whole folder, offer one glob verdict (`apply.md`, Verdicts).

## Loading consequences

Measured on Claude Code 2.1.353 with the model `haiku` (`docs/research/2026-12-19-loading-facts.md` in the
agent-setup repository) unless marked otherwise. These are the consequences authors rarely see; a finding that rests
on one names it.

| Fact | Consequence to look for |
|---|---|
| Grep and Glob do not trigger path rules or nested `CLAUDE.md` (measured) | Knowledge needed to *find* code (where X lives, naming) behind a path rule or an area file never reaches a session that only searches: Q&A, review, planning. Locating knowledge belongs in T1 (L0 map); path rules carry edit-time knowledge. |
| A lazy file over about 150,000 chars was cut at a line boundary (measured); the docs give 40,000 on 200K windows, 200,000 for Opus 4.6 and Sonnet 4.6 on 1M, 150,000 for later 1M-window models | Whatever sits past the cut, rules included, never arrives; the scan lists safety lines past the cut. Startup files were delivered whole up to 45,000 chars (measured; larger not tested): a big root file is paid in full. |
| A session started in a subdirectory did not get three things from the root: `@imports` inside an ancestor `CLAUDE.md`, and the shared root `.claude/settings.json`: its hooks (measured for `InstructionsLoaded`) and its `permissions.deny` (measured for a `Read` rule; Bash and Edit rules untested). A root `.claude/settings.local.json` hook was logged there, in a git repository (`InstructionsLoaded` hook only; a local deny rule was not tested) | For everyone who starts in a package or service directory, content moved into imports "to keep the root small" is missing, and the team's shared hooks and deny guardrails may not hold. Compare `explain <area>` with `explain .`. |
| Sessions whose working directory is in a system temp directory load no project `CLAUDE.md`, `CLAUDE.local.md` or rules (measured 2026-12-19 on macOS only; Linux `/tmp` and CI runners untested; unstable: an earlier run on the same version loaded them) | CI or scripts that clone into `mktemp -d` or `/tmp` and run `claude -p` work without the project's instructions. Look for `claude -p` or a Claude action next to `mktemp`/`/tmp` in CI files and scripts. |
| `.claude/rules` frontmatter that does not parse makes the rule always-on (Claude Code docs; PB010) | A rule meant for one file type costs every session. |
| Built-in Explore and Plan subagents start without `CLAUDE.md` (Claude Code docs) | Rules relied on during exploration or planning are absent there; they reach those subagents only through the prompt the main agent writes. |
| Lazy material is dropped at compaction and returns on the next trigger; the root `CLAUDE.md` is re-injected (Claude Code docs) | A guard in an area file that protects a non-file action (a deploy command) is gone after compaction until the next file touch in that area. Such guards belong in T1 or in `permissions.deny`. |
| Block-level HTML comments are stripped before injection (Claude Code docs) | Maintainer notes and agent-setup annotations in `<!-- -->` cost no context. |

## Tiers and triggers

Proposals name tiers: T1 start (every session), T2 task (path or work-type trigger), T3 enforced (hooks,
permissions, lint, types, tests, CI), T4 review (diff-scoped), T5 learn.

- Path trigger only for single-concern files: `*.scss`, `*.stories.*`, `*.test.*`, `locales/**`,
  `Migrations/**`, `appsettings*.json`, CI files, one directory. Mixed-concern files (`*.vue`, `*.svelte`, `*.tsx`
  with CSS-in-JS, `*.cs` for layer rules) need a work-type trigger: a routed pointer line or a skill ("Changing
  the look: layout, spacing, colour, a `<style>` block → `docs/rules/style.md` §2").
- A pointer to a large document routes by section ("SCSS → §6, stories → §10"), and a routing row has three parts:
  file, what it is, when to read it.
- A path rule fires deterministically; a routed row depends on the agent matching its trigger, which is not measured.
  Propose a row only where no single-concern glob fits.

## Outcomes over layout

Judge outcomes, not conformance: current decisions reachable without loading history, each rule on one tier with one
enforcement, startup within budget, nothing truncated, nothing unshared. ADRs in `doc/adr`, `docs/decisions`,
log4brains or headings inside one document are healthy when those outcomes hold. Propose moving files only when a
measured finding needs a home (no decisions view at all, a file past the cap), never as a finding by itself. A
repository can declare its locations in `.agent-setup.json` (`adrDirs`, `rulesIndex`, `registries`, `startDirs`).

## Code versus documentation

Agents tend to follow a stale instruction over the code. Two checks:
- An instruction that contradicts the code (a version, a folder, an API the code no longer uses) is a conflict even
  when the scanner's drift check is silent; quote both sides.
- A rule that deliberately departs from existing code needs a legacy marker: "Old code in `src/legacy/` uses X;
  new code uses Y (R-031)". Without it the agent copies the dominant pattern (PB109). Count both patterns before
  claiming dominance.

## Claims to leave out

Splitting a file saves cost and raises relevance; adherence gains from splitting are unproven, so no effect line
claims them. Capital letters and "IMPORTANT" are not a fix. A fixed instruction count ("models follow 150 rules") has
no source. Effects are tokens, rules that start or stop reaching the agent, and work removed from review.

## Fields of a finding

- Severity: the catalog default. Raise or lower it with the reason in the conclusion (a truncated file whose cut
  part holds only examples is lower; a rule lost for every session started in the main area is higher).
- Confidence: `high` when a scan fact or a measurement is confirmed by reading the file; `medium` when the
  judgement rests on the quoted line and the sections around it; `low` when it rests on structure or an estimate near
  a threshold.
- Cost: S under an hour, M a few hours to a day, L more than a day, for this repository.
- Label: `measured` for loads from `loads.jsonl`, pasted `/context`, and counts of characters, lines and session
  events; `calibrated` after `agent-setup calibrate`; `estimated` for tokens and projections.
- Projected effect: from the scan's own numbers (the tokens of the file or section that moves), never a
  percentage from elsewhere.

## Model-judged findings: true and false positives

Each PB1xx finding needs the evidence its signal names. A false positive example shows what to dismiss.

- PB101 lint-leakage. True: "Imports: standard library, then packages, then local" in `CLAUDE.md`, ESLint present
  without an import-order rule. False: "Name hooks after the domain event, not the widget": no linter expresses it.
- PB102 skill-leakage. True: a 12-step "Adding a payment provider" section in the root file. False: "Before
  committing: `npm run lint && npm test`", two lines every session uses.
- PB103 conflicting-instructions. True: root says "use pnpm", an unscoped rule says "run `npm install` after
  pulling". False: root says tabs, `web/CLAUDE.md` says "this area keeps 2 spaces (legacy app)": scoped, and says so.
- PB104 no-op-instruction. True: "Write clean, maintainable code and follow best practices." False: "Keep PRs
  under 400 lines: review is the bottleneck here": a project fact that changes behaviour.
- PB105 rule-without-reason. True: "Never use `DateTime.Now`" with no reason, so tests and logging become guesses.
  False: "Never commit `.env`": the reason is the rule.
- PB106 task-only-material-always-on. True: a 300-line release-process section in the root file, while
  `sessions.json` shows releases in 2 of 50 sessions. False: a 40-line domain glossary in a repository where most
  sessions touch the domain (check edit paths or `loads.jsonl` before claiming "rarely").
- PB107 duplication. True: "Never push to main" in the root file and in an unscoped rule, both always-on. False:
  the same line in `api/CLAUDE.md` and `web/CLAUDE.md`, which load in different sessions.
- PB108 blind-reference. True: "See `docs/architecture.md`" in a list of links. False: "Migrations follow
  `docs/db.md` §3" inside a rule whose scope is already migrations.
- PB109 legacy-pattern-unmarked. True: 40 services extend `BaseService`, the last 6 and the newest ADR use plain
  functions, no line says which is current. False: two styles live in two areas by design, and each area file says so.
- PB110 missing-review-step. True: 25 judgement rules (layering, naming), no review skill, CI job or PR checklist
  applies them. False: a PR template checklist names those rules and `CODEOWNERS` routes the paths to reviewers.
- PB111 dead-rule-config-overlap. True: "Indent with 2 spaces" and `.editorconfig` `indent_size = 2`. False: prose
  says 4, `.editorconfig` says 2: that is a conflict (PB103), report it as one.
- PB112 rule-violated-in-sessions. True: "Never `git push --force`" and `sessions.json` holds that command in 3
  sessions. False: `git log --format=%cs --no-patch -L <line>,<line>:<file> | tail -1` dates the rule after those
  sessions.
- PB113 rule-misses-named-files. True: an auth rule with `paths: ["api/auth/**"]` says how `UserRepository.cs` must
  read claims, and that file lives in `api/users/`: editing it never loads the rule. False: the rule says "unlike
  `UserRepository.cs`, handlers here …": the file is a contrast, not a place the rule governs.
