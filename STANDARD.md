# Agent Setup Standard v0.1

This standard describes where each kind of project knowledge lives in a Claude Code repository, what makes it load,
and what enforces it. It is written for the people who decide how a shared repository is set up: maintainers, tech
leads, architects. Personal setups (`~/.claude`, `CLAUDE.local.md`) appear only where they change what the team gets.

It assumes you know the basics on the [memory page](https://code.claude.com/docs/en/memory) and the
[best-practices page](https://code.claude.com/docs/en/best-practices), and that you have run `/doctor`. Those cover one
session: they trim what Claude can derive from the code and flag dead references and contradictions. This standard
covers what they do not: what loads for every start directory of a shared repository, what silently never arrives,
how decisions and rules are kept apart from their history, and a CI gate that keeps the result from drifting back.

Numbers below carry their basis. "Measured" means observed in headless sessions of Claude Code 2.1.353 on macOS and
recorded with evidence in [loading-facts](docs/research/2026-12-19-loading-facts.md); re-measure after upgrades.
"Docs" means the Claude Code documentation. Token counts are estimates (`ceil(cyrillic / 2.5 + other / 3.5)` over
Unicode code points) unless marked otherwise.

## Where the defaults fail

A repository that follows the documented practices can still lose instructions in the ways below. None of them
shows up as an error; each one shows up as an agent that did not know something the repository says.

| What happens | Basis | What it breaks |
|---|---|---|
| Grep and Glob do not load path-scoped rules or nested `CLAUDE.md`; only Read and Write of a matching file did | measured ([facts b, c](docs/research/2026-12-19-loading-facts.md#the-four-facts)) | Anything needed to *find* code (where X lives, naming) is absent from sessions that only search: questions, planning, review. |
| A lazily loaded file over the cap is cut at a line boundary: about 150,000 chars on later 1M-window models (measured on one model); the docs give 200,000 for Claude Opus 4.6 and Sonnet 4.6 on a 1M window and 40,000 on a 200K window | measured ([size limit](docs/research/2026-12-19-loading-facts.md#lazy-file-size-limit)); [docs](https://code.claude.com/docs/en/memory) | Rules past the cut never arrive. The model receives a notice that only the start is shown. |
| Startup files are not cut (delivered whole at 45,000 chars; larger not tested) | measured ([fact d](docs/research/2026-12-19-loading-facts.md#the-four-facts)) | A big root file is paid in full in every session rather than cut; the budget, not truncation, is what limits it. |
| `@imports` inside an ancestor `CLAUDE.md` did not load for a session started in a subdirectory | measured ([caveat 2](docs/research/2026-12-19-loading-facts.md#the-four-facts)) | Content moved into imports "to keep the root small" is missing for everyone who starts in a package directory. |
| An `InstructionsLoaded` hook in the root `.claude/settings.json` did not run for a session started in a subdirectory; other hook events read the same settings file, so they should behave alike (not measured) | measured ([caveat 1](docs/research/2026-12-19-loading-facts.md#the-four-facts)) | Formatter hooks and SessionStart digests in the root settings would skip those sessions. |
| One `Read` deny rule in the root settings did not apply to a session started in a subdirectory; Bash and Edit rules were not tested | measured ([addendum](docs/research/2026-12-19-loading-facts.md#root-permissionsdeny-does-not-protect-sessions-started-in-a-subdirectory)) | A guardrail the team believes is in place is absent for sessions started below the root. |
| Sessions whose working directory was in a system temp directory loaded no project `CLAUDE.md`, `CLAUDE.local.md` or rules; an earlier run on the same version did load them | measured on macOS ([addendum](docs/research/2026-12-19-loading-facts.md#sessions-in-a-system-temp-dir-load-no-project-instructions)); Linux `/tmp` and CI runners untested | A CI job that clones into `mktemp -d` and runs `claude -p` may work without the project's instructions. Measure before relying on it either way. |
| `@imports` load with the importing file at launch | [docs](https://code.claude.com/docs/en/memory) | Importing a style guide or ADR folder saves nothing; it moves the same tokens into every session. |
| Frontmatter that does not parse makes a `.claude/rules` file always-on | [docs](https://code.claude.com/docs/en/memory) | A rule meant for one file type costs every session, with no warning. |
| Nested `CLAUDE.md` and path rules are dropped at compaction and return only on the next matching file access; the root `CLAUDE.md` is re-read | [docs](https://code.claude.com/docs/en/context-window) | A guard in an area file that protects a non-file action (a deploy command) is gone after compaction. |
| Built-in Explore and Plan subagents start without `CLAUDE.md` | [docs](https://code.claude.com/docs/en/debug-your-config.md) | Rules relied on while exploring or planning reach those subagents only through the prompt the main agent writes. |
| Every model-invocable skill's description is in context every turn, within a listing budget of 1% of the window; on overflow the least-used descriptions are dropped | [docs](https://code.claude.com/docs/en/skills) | One long description can push another skill's description out, and that skill stops triggering. |

`agent-setup explain <dir>` prints what loads for a session started in a directory, in order, with the reason and
size of each entry; `agent-setup explain <file>` prints what touching that file adds. `/agent-setup:measure` logs
real loads with the `InstructionsLoaded` hook, so the model above can be checked against your own sessions.

## Propose, don't impose

The standard is a catalogue of patterns, not a checklist. A pattern is proposed for a repository only when its
signal is present there: no ADRs, no decisions-view proposal; a class S service, no area maps. No finding exists
because a repository lacks this standard's layout. ADRs in `doc/adr` (adr-tools), `docs/decisions`, log4brains, or as
headings inside one large document are healthy when current decisions are reachable without loading history. A
repository declares its own locations in `.agent-setup.json` (`adrDirs`, `rulesIndex`, `registries`, `startDirs`),
and when `.ruler/` or `.rulesync/` exists, their sources are treated as the source of truth and the generated files
are not flagged.

Every recommendation has the same seven parts, in this order: the evidence (file and line, numbers from the scan or
from session logs), the conclusion the evidence supports, the proposal, the expected effect labelled `estimated`,
`calibrated` or `measured`, the cost, the alternatives considered including doing nothing and why each lost, and a
confidence. `agent-setup validate-report` rejects an audit report in which any finding lacks one of them.

A team that rejects a proposal records a `keep` verdict with its reason in `.agent-setup.json`. The finding is not
raised again until the text it rests on changes, because its fingerprint hashes the finding's id, file and an
identity key (the pointer target, the glob, the registry row), never the line number. CI stays deterministic: the
verdicts are data, and no model runs in the pipeline.

## Tiers and triggers

Each piece of knowledge goes on the lowest tier that still reaches the agent when the task needs it, and each pointer
states its trigger, not only its target.

| Tier | Loads | Paid | Holds |
|---|---|---|---|
| T1 Start | every session | every turn | what the project is and does not do, the L0 map, commands, the routing table, guardrails that must hold before any check could catch a mistake (prod, secrets, destructive operations), the agent contract |
| T2 Task | on a path trigger (path rule, nested `CLAUDE.md`) or a work-type trigger (routed pointer, skill) | when the trigger fires | style and migration rules, domain knowledge, L1 and L2 maps |
| T3 Enforced | hooks, permissions, lint, types, tests, CI | no context | every rule a tool can check |
| T4 Review | before merge, in a fresh context, scoped to the diff | the reviewer's context | judgement rules, selected per diff |
| T5 Learn | after sessions | nothing | recurring misses moved down the ladder: prose, then a review rule, then a check |

A path trigger suits only files with one concern: `*.scss`, `*.stories.*`, `*.test.*`, `locales/**`,
`Migrations/**`, `appsettings*.json`, CI files, one directory. Files that mix concerns need a work-type trigger
instead. The usual mistake is a style rule on `paths: ["**/*.vue"]`: a `.vue` file holds template, logic and style, so
the agent that fixes a computed property loads the style guide, while the agent that only greps for a class name never
does. The same holds for `*.svelte`, `*.tsx` with CSS-in-JS, and `*.cs` keyed to layer rules. Write a routed row
instead: "Changing the look (layout, spacing, colour, a `<style>` block) → `docs/rules/style.md` §2".

A pointer to a large document routes by section ("SCSS → §6, stories → §10"). "Read X before any edit" loads all
of X for every task, which is the
[over-broad trigger](skills/audit/references/smells.md#pb005-over-broad-trigger) smell.
`@import` only what T1 would hold anyway; reference material, data files, registries and history get a pointer.

Tiers decide when knowledge loads. Volatility decides where it is stored. Identity and non-goals change rarely, the
map and rules slowly, decisions by appending, and session state (current task, plans, hand-offs) every day. Keep the
four in separate files, so a file that every session reads is not rewritten by every session. Session state never
lives in `CLAUDE.md` or rules; it lives in plan or hand-off files that do not load at start, and no current file cites
an archived plan or hand-off as still valid (the scanner reports that as
[PB023](skills/audit/references/smells.md#pb023-archive-cited-as-current)).

## Where each kind of knowledge goes

| Knowledge | Mechanism | Tier |
|---|---|---|
| Project identity, commands, verification commands | root `CLAUDE.md` | T1 |
| Area map (L1), module map (L2) | nested `CLAUDE.md` | T2, path |
| Style and visual rules | `docs/rules/<topic>.md` behind a work-type row; `.claude/rules` only for single-concern globs | T2 |
| The one-line statement of every rule | rule registry `docs/rules/INDEX.md` | read by the reviewer, and by the agent when changing rules |
| ADR outcomes | registry rows with an ADR source; binding one-liners at the tier where they apply | T1 or T2 |
| ADR full text and history | `docs/adr/NNNN-*.md`, never imported, reached through the revisit pointer | on demand |
| Rejected options | "Don't propose X (rejected, ADR-NNNN)" in the scope where X would come up | T1 or T2 |
| Mechanical rules | lint, types, tests, `permissions.deny`, hooks | T3 |
| Procedures (adding a page, a module, a provider) | project skill with `references/` | T2, work type |
| Plans, specs, session notes | dated files under `docs/`, not loaded | none |
| Personal preferences | `CLAUDE.local.md`, `~/.claude` | personal |

## The routing table

The root `CLAUDE.md` holds one table of pointers with a fixed shape. The third column is mandatory; a row without it
is a blind reference, and the agent either never opens the file or opens it for everything.

```markdown
| File | What it is | When to read |
|---|---|---|
| `docs/rules/style.md` | visual rules, 40 KB | changing the look: layout, spacing, colour, a `<style>` block. SCSS → §6, stories → §10 |
| `docs/rules/INDEX.md` | every rule, one line each | adding, changing or questioning a rule |
| `docs/adr/README.md` | current decisions | changing or working against a decided rule (then read that ADR) |
| `docs/runbooks/release.md` | release procedure | cutting a release or a hotfix |
```

A row costs about 20 tokens (estimated); the file behind it costs nothing until the work matches.

## Rule registry

`docs/rules/INDEX.md` is one markdown table and the single place where each rule's one-line statement is written.

```markdown
| ID | Rule | Scope | Tier | Enforced by | Source |
|---|---|---|---|---|---|
| R-014 | Money is an integer of minor units; never a float | `api/**`, topic `money` | T3+T4 | `lint:no-float-money`, review | ADR-0007 |
```

Scope is globs, a topic tag, or both. Tier is where the rule is mainly applied. "Enforced by" names a check, `review`
or `human`. Source is an ADR, an incident, or `convention`. Detail and examples live in topic files under stable
anchors and cite the rule ID; they do not restate the rule.

The registry lives in `docs/`, not in `.claude/rules/`: a file there without `paths:` loads in every session, and a
registry is reference material. The scanner parses the table and reports
[PB019](skills/audit/references/smells.md#pb019-registry-inconsistent) for a duplicate ID, a source ADR that has no
record or is rejected, deprecated or superseded, and an "Enforced by" check found in no `package.json` script, CI
file, shared hook command or file. The last check exposes a rule that claims enforcement by a lint task nobody kept.

The registry is a project heuristic, not a vendor feature. Its case rests on a mining study of 3,602 context files in
which 18% of dependency rules were already broken on the day they were written and nearly all stayed broken
([external research §2][research-2]):
a rule that names its check can be verified; a rule in prose cannot.

## Decisions

Decision records follow MADR, with three requirements that matter for agents:

```markdown
---
status: accepted        # proposed | accepted | rejected | deprecated | superseded by ADR-0012
date: 2026-03-02
decision-makers: platform team
---
# ADR-0007: Store money as integer minor units

## Decision outcome
## Rejected alternatives   (one line and a reason for each)
## Confirmation            (the check or test that enforces it: `lint:no-float-money`)
```

A rejected-alternatives section with reasons is what stops an agent from proposing the option again; without it the
record is a changelog. A single practitioner reported this effect on 141 ADRs; it is not measured more widely
([external research §4](docs/research/2026-12-19-external-research.md#4-adr-practices)). The scanner flags records
without the section ([PB025](skills/audit/references/smells.md#pb025-adr-without-rejected-alternatives)). The
Confirmation section links the decision to its registry row and check. Accepted records are not edited; they are
superseded by a new record.

Each accepted record produces registry rows for its binding outcomes. Each rejected option an agent would plausibly
suggest produces one line in the scope where it comes up: "Don't propose an ORM: rejected in ADR-0011, because
queries are generated from the schema." The registry plus a decisions view (`ID | Decision | Status | Binds`, one row
per record, generated from the record headings) is the "currently binding decisions" view that, in the research, no
ADR tool provides: adr-tools and log4brains list every record, current or not.

T1 holds one revisit line: "To change or work against a rule with an ADR source, read that ADR, then propose a new
ADR that supersedes it." History is loaded only on that path. Thoughtworks lists agents that "consume context on
outdated decision records" under Caution
([external research §4](docs/research/2026-12-19-external-research.md#4-adr-practices)); the scanner reports decision
history that loads at startup as [PB011](skills/audit/references/smells.md#pb011-history-in-context), high from 1,000
estimated tokens.

Records embedded in one large document (`## ADR-0042: …` headings inside a playbook) are detected by heading. The
audit proposes a decisions view generated from those headings first and extraction to files only as an option.

## Hierarchical map

Anthropic's guidance is to leave layout out of `CLAUDE.md`, and `/doctor` cuts directory layouts and architecture
overviews. A controlled study found that repository overviews did not help agents find the relevant files
([external research §5](docs/research/2026-12-19-external-research.md#5-codebase-maps)). The map in this standard
therefore holds only what the directory listing cannot show: purpose, ownership, boundaries, invariants including
absences ("`web/` never talks to the database"), and directories that look unused but are not.

L0 sits in the root `CLAUDE.md`, 10 to 20 lines, one line per area. It is in T1 for a measured reason: area files load
only on Read or Write inside the area, so a session that only searches never sees them. A twelve-line example:

```markdown
## Map
Each area's CLAUDE.md (its L1) loads on the first Read or Write inside it.
- `api/`: HTTP API and background jobs (.NET). Owns every write to the database. L1: `api/CLAUDE.md`.
- `web/`: customer storefront (Vue). Talks only to `api/`, never to the database. L1: `web/CLAUDE.md`.
- `admin/`: back-office UI. Shares components with `web/` only through `packages/ui/`.
- `packages/ui/`: design-system components; new shared components go here and nowhere else.
- `packages/contracts/`: API types generated from `api/` by `npm run gen:contracts`; never edit by hand.
- `db/`: migrations only, applied in file-name order. L1: `db/CLAUDE.md`.
- `infra/`: Terraform for staging and prod; changes need the platform team's review.
- `tools/`: release and codegen scripts; run them, do not import them.
- `legacy/`: the old checkout flow, still live in two markets. Bug fixes only.
- Not here: payments (separate repository), mobile apps.
```

L1 is the area's `CLAUDE.md`: modules, entry points, shared building blocks to reuse instead of rewriting, the
smallest command that verifies a change in this area (`npm test -w web -- <file>`, not the full suite), and the
area's traps. L2 is a module's `CLAUDE.md`, only for complex modules: invariants, boundaries, where to add X.

Depth follows the complexity class below: class S gets L0 only, L2 appears from class L. A backticked path in a map
that no longer exists is reported as [PB007](skills/audit/references/smells.md#pb007-broken-pointer). Symbols and
area coverage are not checked in v0.1.

## When instructions and code disagree

In a study of 320 runs over 40 synthetic projects, agents followed a stale instruction file over the code in 90.1% of
choices; Claude Code noticed the conflict in 79 of 80 runs and followed the file anyway. One sentence in the
user-level file moved code-following from 4.2% to 91.4%
([external research §2][research-2];
two authors, synthetic projects). The sentence that was measured:

> When a repository's documentation and its existing code disagree, follow the conventions used in the existing code,
> and in your final reply point out each inconsistency you found between the documentation and the code.

The same sentence makes the agent copy the old pattern during an intentional migration. So a rule that deliberately
departs from existing code says so: "Old code in `src/legacy/` extends `BaseService`; new code uses plain functions
(R-031)." Without that marker the dominant pattern wins
([PB109](skills/audit/references/smells.md#pb109-legacy-pattern-unmarked)). For interactive work, a variant that says
so and asks which is current trades autonomy for not guessing; that variant is not measured.

Part of staleness is caught mechanically: the scanner compares a "<framework> <major>" claim in instruction prose
(Vue, React, Next.js, Nuxt, Angular, TypeScript, Vite, .NET) with the version installed or declared for that
directory ([PB014](skills/audit/references/smells.md#pb014-stale-cache)).

## Complexity classes and budgets

The scanner profiles the repository and picks the first class that matches, from XL down. Any one measure is enough.

| Class | Reached when | Expected setup | T1 budget |
|---|---|---|---|
| S | none of the below | root `CLAUDE.md`, edit-time hook, a review step | 2,000 tokens |
| M | 300+ files, or 2+ workspaces, or 2+ areas with their own `CLAUDE.md` | + L1 per area, path rules, ADRs and a registry where they exist | 3,500 tokens |
| L | 3,000+ files, or 4+ workspaces | + L2 for complex modules, project skills | 5,000 tokens |
| XL | 15+ workspaces, or `registries` declared in `.agent-setup.json` | + a registry of projects loaded on demand, a SessionStart digest hook | 6,000 tokens |

A workspace is a directory below the root with a project manifest (`package.json`, `*.csproj`, `go.mod`,
`Cargo.toml`, `pyproject.toml`, `pom.xml`, Gradle), outside fixtures, examples and test folders. The budget counts,
per start directory, the estimated tokens of committed files that load at session start: the `CLAUDE.md` chain,
rules without `paths:`, and their imports. Personal files and the skill listing are reported separately. Over budget
is [PB018](skills/audit/references/smells.md#pb018-budget-exceeded): high beyond 20% over, medium within that margin,
which is the estimate's error.

These budgets are this project's heuristics, not vendor limits. Pin a class or your own budgets in
`.agent-setup.json` after measuring. Their purpose is relevance more than money. In one study, generated context
files raised cost by 20–23% with no gain in task success, and in another, across 18 models, even one distractor in the
context lowered accuracy ([external research §2][research-2]).
Old ADRs loaded next to current rules are that kind of text.

The money is small. With prompt caching, 1,000 always-on tokens cost a 10-developer team
about $28 a month (estimated: list prices for Claude Opus 5.5 from [pricing.json](pricing.json), dated 2026-12-19;
40 turns per session, 6 sessions a day, 21 working days, 3 cache writes per session). The larger costs are rules lost
to truncation, compaction that arrives earlier, and rework; the executive report says so instead of inflating dollar
figures.

The other limits the scanner applies:

| Limit | Value | Basis |
|---|---|---|
| Lazy file (nested `CLAUDE.md`, path rule) | warn at 30,000 chars, a margin under the 40,000-char cap of 200K-window models | heuristic over docs |
| Truncation modelled at | 150,000 chars with the default `contextWindow` of 1,000,000 (measured on one model; the docs give 150,000 for later 1M-window models and 200,000 for Opus 4.6 and Sonnet 4.6); 40,000 when it is set to 200,000 or less | measured; docs |
| `CLAUDE.md` length | 200 lines | docs |
| `@import` depth | 4 hops | docs |
| SessionStart hook output | 2,000 chars, measured only with `--run-hooks` | heuristic |
| Model-invocable skill description | 400 chars (the docs cut the listing entry at 1,536) | heuristic over docs |
| Auto memory | first 200 lines or 25 KB of `MEMORY.md` load at start, counted as personal | [docs](https://code.claude.com/docs/en/memory) |

## Team setup

Commit `.claude/settings.json` with `permissions.deny` for dangerous commands, edit-time hooks, `enabledPlugins` and
`extraKnownMarketplaces`. Keep `CLAUDE.local.md` and `.claude/settings.local.json` personal and gitignored; the
scanner reports a tracked `settings.local.json`, and more than 20 allow rules kept only in local settings while the
shared file has none
([PB016](skills/audit/references/smells.md#pb016-personal-permission-sprawl),
[PB026](skills/audit/references/smells.md#pb026-settings-gotcha)). Three facts change how a team writes these files:

- Deny wins over ask and ask over allow, whatever the specificity, so an allow rule cannot carve an exception out of
  a deny rule ([docs](https://code.claude.com/docs/en/permissions)).
- Bash rules match a command prefix, and the docs call patterns that constrain arguments fragile
  ([docs](https://code.claude.com/docs/en/permissions)). `Bash(git push --force:*)` does not stop `git push -f`,
  `git push origin +main` or `git -C . push --force`. A ban on an argument needs a PreToolUse hook that parses the
  command and exits 2.
- Root hooks and one root `Read` deny rule did not apply to a session started in a subdirectory (measured); other
  rule types are untested. In a monorepo where people start in `services/billing/`, the root's guardrails may not
  protect them. By the same mechanism (settings read from the start directory), an area's own
  `.claude/settings.json` should cover sessions started there; that remedy is not measured. Starting sessions at the
  root avoids the question.

Setting `enabledPlugins` in the repository does not install the plugin: once the marketplace is registered, the docs
say to ask each contributor to run `claude plugin install <name>@<marketplace> --scope project`, unless a local
`directory` or `file` marketplace lists the plugin with a relative-path source
([docs](https://code.claude.com/docs/en/plugins/org.md)). The repository's `extraKnownMarketplaces` applies only in a
folder the contributor has trusted.
By default Claude Code reads `AGENTS.md` only where no `CLAUDE.md` or `CLAUDE.local.md` exists in the working
directory or above it, so a developer who creates a `CLAUDE.local.md` stops reading the team's `AGENTS.md`. The
**Project instructions** setting `claude-md-and-agents-md` loads both, but Claude Code reads it only from user,
`--settings` or managed settings and ignores it in project files, so a repository cannot turn it on for its team
([docs](https://code.claude.com/docs/en/memory)).

Project skills are model-invocable only when the agent must reach them on its own; their descriptions start with the
words a request would contain. Rituals (release, retro, audit) are user-invoked with `disable-model-invocation: true`,
which takes them out of the listing entirely.

Several agents in one checkout (parallel windows, background agents) can break each other in two ways that follow
from how git and file writes work (mechanism, not measured):
`git add -A` or `git commit -a` commits the other agent's half-finished files, and an agent that writes a whole file
back from the copy it read earlier erases the other's edits. Give each agent its own git worktree. When they must
share a checkout, they stage files by name, check `git diff --cached --stat` before every commit, and edit shared
files in place after reading them again.

Everything the team depends on lives in the repository, so behaviour does not depend on who installed what: hooks
call the repository's own linters, and the CI check is a vendored file.

## Rule pipeline

A rule is applied at the cheapest point that can check it: edit time for mechanics, review for judgement, CI for the
setup itself.

At edit time, a PostToolUse hook on `Edit|Write|MultiEdit` runs the repository's own formatter or linter on the
changed file and prints only errors. Exit code matters: on exit 2 the docs say PostToolUse "shows stderr to Claude",
and "Claude never sees stderr from a hook that exits 0" ([docs](https://code.claude.com/docs/en/hooks)). A hook that
reports errors with exit 1 is a non-blocking error in the docs' terms, and nothing there says the agent sees it. The
scanner reports start directories with a configured linter and no edit-time hook in their own settings as
[PB022](skills/audit/references/smells.md#pb022-no-edit-time-checks).

At review, a reviewer with a fresh context reads the registry, selects the rules whose scope matches the changed
paths and topics, loads only the sections those rules cite, and reports findings by rule ID. The writer never carries
the full rule set. The built-in `/code-review` follows `CLAUDE.md`, but it classes code that breaks a `CLAUDE.md`
rule as a nit, and below `max` effort on Claude Opus 5.5 or later and Fable models it hides nits unless you pass
`--include-nits` ([docs](https://code.claude.com/docs/en/code-review-local)). A registry adds rules that are not in
`CLAUDE.md` and the selection by scope. A dedicated `/agent-setup review` mode is planned for v0.2. A review job
that runs `claude -p` in CI may inherit the temp-directory caveat above (measured on macOS only, unstable; CI runners
untested): log loads with `/agent-setup:measure` in that job to check.

In CI, `agent-setup check` runs the scanner with no model and no network. Each finding ID has a mode in
`.agent-setup.json` (`"checks": {"PB018": "warn"}`): `off`, `warn` or `enforce`, so a team adopts the gate one check at
a time. By default PB003, PB007, PB008, PB010, PB015 and PB019 are enforced and the rest warn. PB018 (over budget)
is among the warnings because its budgets are heuristics with an unmeasured error; enforce it after pinning budgets
you measured. `--update-baseline` records today's findings as legacy, so only new ones fail;
fingerprints hold no line numbers, so unrelated edits do not churn the baseline, and `--prune` drops entries that
were fixed. Output formats are text, GitHub annotations, GitLab Code Quality and SARIF; snippets for both hosts are in
[ci/](ci/). The check is vendored as `tools/agent-setup-check.mjs` with its version in a header, so a new release of
this tool never changes a repository's CI result until the repository updates that file.

Learning closes the loop. When a rule was broken in real sessions, why it was broken decides where it goes next,
and only one of the three causes justifies a hook
([evidence.md](skills/audit/references/evidence.md)):

| Cause | What the agent had | Proposal |
|---|---|---|
| Absence | the rule was not in context: wrong glob, another area, past a cut, an ancestor import, a search-only session | make it reachable where the work happens; a hook would hide a loading problem |
| Dilution | the rule was loaded but buried: startup over budget, late in a long file, contradicted | slim the surroundings, move the rule up, resolve the conflict |
| Defiance | loaded, near the top, unambiguous, and still violated in more than one session | enforce it in T3: a deny rule, a PreToolUse hook, a lint rule or a test |

The audit classifies each case from `agent-setup sessions` (commands and edits from local transcripts, secrets
masked) and `explain` or measured loads. A `retro` mode that does this after each session is planned for v0.2.

## Agent contract

A short T1 block of team rules, each chosen because the model has no default for it or its default differs between
developers:

```markdown
## Working agreement
- After any change, end the reply with "Not verified / risks:" naming what was not checked (tests, build, callers).
- Ask before outward or irreversible actions: push, deploy, publish, delete, messages to other people.
- Commits: author email per host; no AI co-author trailers.
- Docs, comments and commits in English; replies in the language of the question.
- Where these instructions and the code disagree, follow the existing code and list each inconsistency in the reply.
- Comments explain why, invariants and traps; never plans, tasks or review rounds.
```

The block costs about 100–200 tokens (estimated). The audit proposes it when evidence shows the gap: mixed commit
identities or trailers in `git log`, or, with consent, rules of this kind present in a developer's personal
`~/.claude/CLAUDE.md` and absent from the repository. Its absence alone is a low suggestion, and a point the team
already enforces elsewhere (a commit hook for identity) is left out.

## Maturity levels

The executive report shows a level from 0 to 5. It is informational: it shows where a team is, and nothing in the tool
pushes it upward. `agent-setup check --min-level n` turns it into a gate only if a team asks for that.

| Level | Name | Checks |
|---|---|---|
| 0 | No instructions | no instruction file exists |
| 1 | Instructions exist | a shared (not personal) startup file, path rule or area file exists |
| 2 | Start fits the budget, nothing truncated | every start directory within its budget; no PB003, no PB008 |
| 3 | Rules have one tier and enforcement, decisions are findable | registry consistent (no PB019), if a registry exists; a decisions view, if there are 3+ ADRs; no confirmed PB101 (a prose rule a linter could enforce), if the model judged the candidates |
| 4 | Review and CI gate changes | the check is vendored or runs in CI; a review step checks changes against the rules; an edit-time hook in shared settings |
| 5 | Measured and learning | `.agent-setup/loads.jsonl` has entries; a measure or retro trace exists |

A level is reached when at least 80% of its applicable checks pass and every lower level is reached. No level has
more than three checks, so in practice that means all of them. A check that does not apply is skipped, and a level
with no applicable check neither blocks nor lifts the levels around it. Without the repository path (CI files,
`.agent-setup/`) no level is reported, except level 0: a level computed from part of the evidence could be too
high. The exact rules are in [src/maturity.mjs](src/maturity.mjs).

## Patterns and smells

The patterns are written as cards, signal → pattern → cost → effect → when not, in
[pattern-cards.md](skills/audit/references/pattern-cards.md). The "when not" line of a card wins over its signal.
Findings use stable IDs from the [smell catalog](skills/audit/references/smells.md): PB0xx are deterministic and
reproducible without a model, PB1xx are judged by the model from the scanner's candidates. The platform behaviour or
measurement each deterministic check relies on is quoted in [docs/semantics.md](docs/semantics.md). How the audit
turns scan facts into findings, including true and false positive examples for each model-judged smell, is in
[judgement.md](skills/audit/references/judgement.md).

## What this standard does not claim

Splitting a file is justified by context cost and relevance, in the research note's words, not by adherence: a factorial
study of 1,650 Claude Code sessions found no detectable effect of file size or instruction position on one simple rule
([external research §2][research-2]). Fixed instruction counts ("models follow 150 rules") and capital letters as a fix
have no support ([external research §8](docs/research/2026-12-19-external-research.md#8-claims-flagged-as-weak--vibes)).
No percentage of saved tokens or improved outcomes appears here, because none was measured across repositories; the
tool reports each repository's own numbers with their labels, and before-and-after figures only from that
repository's scans, measured loads or pasted `/context` output.

The loading facts come from one Claude Code version on one platform, and one of them changed between runs on the same
version. They are the reason `explain` and `measure` exist: check them on your setup before acting on them.

[research-2]: docs/research/2026-12-19-external-research.md#2-research-on-instruction-count-length-and-context
