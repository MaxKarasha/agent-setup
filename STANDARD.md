# Agent Setup Standard v0.1

This standard describes where each kind of project knowledge lives in a shared Claude Code repository, what makes it
load, and what enforces it. It assumes you know the [memory page](https://code.claude.com/docs/en/memory) and the
[best-practices page](https://code.claude.com/docs/en/best-practices) and have run `/doctor`. What those pages already
say is collected in [one table](#already-in-the-docs) with the finding that checks it; the rest of the standard is
what they do not say.

Numbers carry their basis. "Measured" means observed in headless sessions of Claude Code 2.1.353 on macOS with the
model `haiku`, recorded with evidence in [loading-facts](docs/research/2026-12-19-loading-facts.md); re-measure after
upgrades. "Docs" means the Claude Code documentation. Token counts are estimates: `ceil(cyrillic / 2.5 + other / 3.5)`
over Unicode code points, where both divisors are themselves estimates. The pricing page says newer tokenizers count
about 30% more tokens than older estimates for the same text ([pricing.json](pricing.json), notes), so treat every
token number here as a lower bound. `agent-setup calibrate` measures the real ratio for your own files.

## What we measured that the docs don't tell you

`agent-setup verify` re-runs the probes behind the Grep, ancestor-import and settings rows on your installed Claude
Code (four headless sessions, a few cents on haiku) and prints which still hold.

| Observed | Basis | What it breaks |
|---|---|---|
| Grep and Glob did not load path-scoped rules or nested `CLAUDE.md`; only Read and Write of a matching file did | measured ([facts b, c](docs/research/2026-12-19-loading-facts.md#the-four-facts)) | Anything needed to *find* code (where X lives, naming) is absent from sessions that only search: questions, planning, review. |
| A lazily loaded file over about 150,000 chars was cut at a line boundary, and the model got a notice that only the start is shown | measured ([size limit](docs/research/2026-12-19-loading-facts.md#lazy-file-size-limit)); the [docs](https://code.claude.com/docs/en/memory) give 40,000 on 200K windows, 200,000 for Opus 4.6 and Sonnet 4.6 on a 1M window, 150,000 for later 1M-window models | Rules past the cut never arrive. |
| Startup files were delivered whole up to 45,000 chars; larger ones were not tested | measured ([fact d](docs/research/2026-12-19-loading-facts.md#the-four-facts)) | A big root file is paid in full in every session; the budget, not truncation, limits it. |
| `@imports` inside an ancestor `CLAUDE.md` did not load for a session started in a subdirectory | measured ([caveat 2](docs/research/2026-12-19-loading-facts.md#the-four-facts)) | Content moved into imports "to keep the root small" is missing for everyone who starts in a package directory. Reported as [PB028](plugin/skills/audit/references/smells.md#pb028-ancestor-import-lost). |
| The shared root `.claude/settings.json` did not apply to sessions started in a subdirectory: neither its `InstructionsLoaded` hook nor its `Read` deny rule. A hook in the root `.claude/settings.local.json` was logged for those sessions in a git repository (`InstructionsLoaded` hook only; a local deny rule was not tested) | measured ([caveat 1](docs/research/2026-12-19-loading-facts.md#the-four-facts), [deny](docs/research/2026-12-19-loading-facts.md#root-permissionsdeny-does-not-protect-sessions-started-in-a-subdirectory), [shared vs local](docs/research/2026-12-19-loading-facts.md#shared-versus-local-settings-in-subdirectory-sessions)); matches the [settings docs](https://code.claude.com/docs/en/settings#keep-personal-settings-out-of-a-repository) | Teams put guardrails in the shared file, so the team's hooks and deny rules are the ones lost below the root. Other hook events and Bash or Edit deny rules were not measured. Reported as [PB027](plugin/skills/audit/references/smells.md#pb027-guardrail-lost-in-subdirectory). |
| Sessions whose working directory was in a system temp directory loaded no project `CLAUDE.md`, `CLAUDE.local.md` or rules; an earlier run on the same version did load them | measured on macOS ([addendum](docs/research/2026-12-19-loading-facts.md#sessions-in-a-system-temp-dir-load-no-project-instructions)); Linux `/tmp` and CI runners untested | A CI job that clones into `mktemp -d` and runs `claude -p` may work without the project's instructions. |

Starting sessions at the root avoids rows 4 and 5. Where people start in `services/billing/`, an area's own
`.claude/settings.json` should cover sessions started there, since the docs say that file is read from the start
directory; that remedy is not measured. For CI, log loads with `/agent-setup:measure` in the job before relying on
the temp-directory row either way.

`agent-setup explain <dir>` prints what loads for a session started in a directory, in order, with the reason and
size of each entry; `agent-setup explain <file>` prints what touching that file adds. `/agent-setup:measure` logs
real loads with the `InstructionsLoaded` hook, so the model above can be checked against your own sessions.

## Already in the docs

The scanner reports where a repository departs from these; the standard does not repeat them.

| Documented behaviour | Docs | Checked by |
|---|---|---|
| Keep startup lean; target under 200 lines per `CLAUDE.md` | [memory](https://code.claude.com/docs/en/memory), [best practices](https://code.claude.com/docs/en/best-practices) | PB002, PB018 |
| `@imports` load with the importing file at launch, so importing saves nothing; up to 4 hops | [memory](https://code.claude.com/docs/en/memory) | PB001, PB011 |
| Rules with `paths:` load on the first Read or Write of a matching file, rules without it at start; frontmatter that does not parse makes a rule always-on | [memory](https://code.claude.com/docs/en/memory) | PB006, PB009, PB010 |
| Nested `CLAUDE.md` and path rules are dropped at compaction and come back on the next matching file access; the root `CLAUDE.md` is re-read | [context window](https://code.claude.com/docs/en/context-window) | judged in the audit |
| Built-in Explore and Plan subagents start without `CLAUDE.md` | [debug your config](https://code.claude.com/docs/en/debug-your-config.md) | the audit's fan-out avoids them |
| Model-invocable skill descriptions are in context every turn within a 1% listing budget, each cut at 1,536 chars; `disable-model-invocation: true` takes a ritual skill out | [skills](https://code.claude.com/docs/en/skills) | PB017 |
| Permission rules are evaluated deny, then ask, then allow, whatever their specificity. Bash rules match a command prefix, and argument patterns are fragile: `Bash(git push --force:*)` misses `git push -f`, `git push origin +main` and `git -C . push --force` | [permissions](https://code.claude.com/docs/en/permissions#manage-permissions) | PB026; the deny and hook cards |
| Commit `.claude/settings.json`; `.claude/settings.local.json` stays personal; the shared file is read from the session's working directory | [settings](https://code.claude.com/docs/en/settings) | PB016, PB022, PB026 |
| A hook that exits 2 shows stderr to Claude on PostToolUse; any other non-zero exit is a non-blocking error | [hooks](https://code.claude.com/docs/en/hooks#exit-code-output) | PB022; the edit-hook card |
| `enabledPlugins` does not install a plugin: contributors run `claude plugin install <name>@<marketplace> --scope project`; `extraKnownMarketplaces` waits for folder trust | [plugins for teams](https://code.claude.com/docs/en/plugins/org.md), [settings](https://code.claude.com/docs/en/settings) | — |
| `AGENTS.md` is read only where no `CLAUDE.md` or `CLAUDE.local.md` exists, so one developer's `CLAUDE.local.md` stops their reading of the team's `AGENTS.md`; the `claude-md-and-agents-md` setting is ignored in project files | [memory](https://code.claude.com/docs/en/memory) | reported by the scan's interop facts |
| Auto memory loads the first 200 lines or 25 KB of `MEMORY.md` | [memory](https://code.claude.com/docs/en/memory) | counted as personal |
| The commit trailer and PR attribution are set by the `attribution` key in any settings file | [settings reference](https://code.claude.com/docs/en/settings-reference#attribution) | the agent contract below |
| `/code-review` classes a broken `CLAUDE.md` rule as a nit and, below `max` on Claude Opus 5.5 or later and Fable models, hides nits unless you pass `--include-nits` | [code review](https://code.claude.com/docs/en/code-review-local) | the review section below |
| Directory layout and what the code shows stay out of `CLAUDE.md`; per-directory test commands go in nested files | [best practices](https://code.claude.com/docs/en/best-practices), [large codebases](https://code.claude.com/docs/en/large-codebases) | PB007 for stale paths |
| Decision records carry a status, the options considered and how the decision is confirmed (MADR) | [MADR](https://adr.github.io/madr/) | PB013, PB025 |

## Propose, don't impose

A pattern is proposed for a repository only when its signal is present there: no ADRs, no decisions-view proposal; a
class S service, no area maps. No finding exists because a repository lacks this standard's layout. ADRs in `doc/adr`
(adr-tools), `docs/decisions`, log4brains, or as headings inside one large document are healthy when current
decisions are reachable without loading history. A repository declares its own locations in `.agent-setup.json`
(`adrDirs`, `rulesIndex`, `registries`, `startDirs`). Instruction files whose first five lines name Ruler or rulesync
as their generator are treated as generated, and content smells are not raised on them.

Every recommendation has seven parts, in this order: the evidence (file and line, numbers from the scan or from
session logs), the conclusion the evidence supports, the proposal, the expected effect labelled `estimated`,
`calibrated` or `measured`, the cost, the alternatives considered including doing nothing and why each lost, and a
confidence. `agent-setup validate-report` rejects an audit report in which any finding lacks one of them.

A team that rejects a proposal records a `keep` verdict with its reason in `.agent-setup.json`. The verdict holds the
finding's fingerprint: the first 12 hex characters of SHA-1 over `id|file|key`, where the key is the finding's
identity inside the file. For scanner findings that is the pointer target, the glob, the registry row and issue, or a
digest of the secret; for model-judged findings it is the section heading, the rule's line, the legacy identifier or
`review-step` ([report template](plugin/skills/audit/references/report-template.md)). Line numbers and the numbers in a
message are not part of it, so moving a line or growing a file does not re-raise a dismissed finding; changing that
target, glob, row, heading or line does. CI stays deterministic: the verdicts are data, and no model runs in the
pipeline.

For a heuristic that fires once per directory (a budget per start directory, settings lost below the root), a team
can keep every finding of one scanner smell under a path glob: `{"smell": "PB018", "paths": "packages/**",
"decision": "keep", "reason": "…"}` (`paths` is a glob or a list of globs, as in `ignore`, matched against the
finding's file and, for findings about a start directory such as PB018, PB027 and PB028, that directory). The reason
is required.
Such a verdict is refused for the smells `check` enforces by default (PB003, PB008, PB010, PB015, PB019) and has no
effect on a smell the team sets to `enforce`: a lost or leaked instruction is kept one fingerprint at a time.

## Triggers

The audit and the registry name where a rule lives: T1 start (every session), T2 task (on a path or work-type
trigger), T3 enforced (hooks, permissions, lint, types, tests, CI), T4 review (before merge, scoped to the diff), T5
learn (recurring misses move down this list).

A path trigger suits files with one concern: `*.scss`, `*.stories.*`, `*.test.*`, `locales/**`, `Migrations/**`,
`appsettings*.json`, CI files, one directory. The usual mistake is a style rule on `paths: ["**/*.vue"]`: a `.vue`
file holds template, logic and style, so the agent that fixes a computed property loads the style guide, while the
agent that only greps for a class name never does. The same holds for `*.svelte`, `*.tsx` with CSS-in-JS, and `*.cs`
keyed to layer rules. Those files need a work-type trigger: a row in the root's routing table, "Changing the look
(layout, spacing, colour, a `<style>` block) → `docs/rules/style.md` §2". A path rule fires deterministically; a row
relies on the agent matching its trigger, and how reliably it does is not measured. Use a row only where no
single-concern glob fits.

The routing table has a fixed shape, and a pointer to a large document routes by section rather than "read X before
any edit" ([PB005](plugin/skills/audit/references/smells.md#pb005-over-broad-trigger)):

```markdown
| File | What it is | When to read |
|---|---|---|
| `docs/rules/style.md` | visual rules, 40 KB | changing the look: layout, spacing, colour, a `<style>` block. SCSS → §6, stories → §10 |
| `docs/rules/INDEX.md` | every rule, one line each | adding, changing or questioning a rule |
| `docs/adr/README.md` | current decisions | changing or working against a decided rule (then read that ADR) |
| `docs/runbooks/release.md` | release procedure | cutting a release or a hotfix |
```

These four rows cost 24 to 40 tokens each by the estimate above (82 to 137 chars ÷ 3.5). A row without the "When to
read" column is reported as a [blind reference](plugin/skills/audit/references/smells.md#pb108-blind-reference). No current
file cites an archived plan or hand-off as still valid
([PB023](plugin/skills/audit/references/smells.md#pb023-archive-cited-as-current)).

## Rule registry

`docs/rules/INDEX.md` is one markdown table and the single place where each rule's one-line statement is written.

```markdown
| ID | Rule | Scope | Tier | Enforced by | Source |
|---|---|---|---|---|---|
| R-014 | Money is an integer of minor units; never a float | `api/**`, topic `money` | T3+T4 | `lint:no-float-money`, review | ADR-0007 |
```

Scope is globs, a topic tag, or both. "Enforced by" names a check, `review` or `human`. Source is an ADR, an
incident, or `convention`. Detail and examples live in topic files under stable anchors and cite the rule ID. The
registry lives in `docs/`, because in `.claude/rules/` without `paths:` it would load in every session. The scanner
reports [PB019](plugin/skills/audit/references/smells.md#pb019-registry-inconsistent) for a duplicate ID, a source ADR that
has no record or is rejected, deprecated or superseded, and an "Enforced by" check found in no `package.json` script,
CI file, shared hook command or file: a rule that claims enforcement by a lint task nobody kept.
[PB031](plugin/skills/audit/references/smells.md#pb031-dead-glob) reports a scope glob that matches no file, here, in an
"Applies to" column of the decision index and in the `paths` of a path rule: usually a folder that was renamed.

The registry is a project heuristic and has not been tested on its own. The case for it is indirect: in a mining
study of 3,602 context files, 18% of the 184 dependency rules were already broken on the day they were written, and
nearly all stayed broken ([external research §2][research-2]).

## Decisions

A rejected-alternatives section with a reason per option is this standard's anti-regression device: it is meant to
stop an agent from proposing the option again. One practitioner reported that effect on 141 ADRs; it is not measured
more widely ([external research §4](docs/research/2026-12-19-external-research.md#4-adr-practices)). Each rejected
option an agent would plausibly suggest also gets one line in the scope where it comes up: "Don't propose an ORM:
rejected in ADR-0011, because queries are generated from the schema."

Each accepted record produces registry rows for its binding outcomes. The registry plus a decisions view
(`ID | Decision | Status | Binds`, one row per record, generated from the record headings) is the "currently binding
decisions" view that, in the research, no ADR tool provides: adr-tools and log4brains list every record, current or
not. T1 holds one revisit line, "To change or work against a rule with an ADR source, read that ADR first", so history
loads only on that path. Thoughtworks lists agents that "consume context on outdated decision records" under Caution
([external research §4](docs/research/2026-12-19-external-research.md#4-adr-practices)); the scanner reports decision
history that loads at startup as [PB011](plugin/skills/audit/references/smells.md#pb011-history-in-context), high from 1,000
estimated tokens (a project threshold). Records embedded in one large document (`## ADR-0042: …` headings) are
detected by heading, and the audit proposes a generated decisions view before any extraction to files.

## The L0 map

Area files load only on Read or Write inside the area, so a session that only searches never sees them (first row of
the measured table). That is the reason for a 10-to-20-line map in the root `CLAUDE.md`, one line per area, holding
what a listing cannot show: purpose, ownership, boundaries, invariants including absences, and directories that look
unused but are not.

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

A backticked path in a map that no longer exists is reported as
[PB007](plugin/skills/audit/references/smells.md#pb007-broken-pointer). Symbols and area coverage are not checked in v0.1.

## When instructions and code disagree

In a study of 320 runs over 40 synthetic projects, agents followed a stale instruction file over the code in 90.1% of
choices; Claude Code noticed the conflict in 79 of 80 runs and followed the file anyway. One sentence in the
user-level file moved code-following from 4.2% to 91.4% ([external research §2][research-2]; two authors, synthetic
projects). The sentence that was measured:

> When a repository's documentation and its existing code disagree, follow the conventions used in the existing code,
> and in your final reply point out each inconsistency you found between the documentation and the code.

The same sentence makes the agent copy the old pattern during an intentional migration. So a rule that deliberately
departs from existing code says so: "Old code in `src/legacy/` extends `BaseService`; new code uses plain functions
(R-031)." Without that marker the dominant pattern wins
([PB109](plugin/skills/audit/references/smells.md#pb109-legacy-pattern-unmarked)). A variant that asks which is current
trades autonomy for not guessing; it is not measured. The scanner also compares a "<framework> <major>" claim in
instruction prose (Vue, React, Next.js, Nuxt, Angular, TypeScript, Vite, .NET) with the version installed or
declared for that directory ([PB014](plugin/skills/audit/references/smells.md#pb014-stale-cache)).

## Budgets

The scanner picks the first class that matches, from XL down; any one measure is enough. Thresholds and budgets are
this project's heuristics, not vendor limits, and nothing links a budget to outcomes: the study cited under
[what this standard does not claim](#what-this-standard-does-not-claim) found no effect of file size on adherence.
Their case is relevance and cost: generated context files raised cost by 20–23% with no gain in task success, and
across 18 models even one distractor in the context lowered accuracy ([external research §2][research-2]).

| Class | Reached when | T1 budget |
|---|---|---|
| S | none of the below | 2,000 tokens |
| M | 300+ files, or 2+ workspaces, or 2+ areas with their own `CLAUDE.md` | 3,500 tokens |
| L | 3,000+ files, or 4+ workspaces | 5,000 tokens |
| XL | 15+ workspaces, or `registries` declared in `.agent-setup.json` | 6,000 tokens |

A workspace is a directory below the root with a project manifest (`package.json`, `*.csproj`, `go.mod`,
`Cargo.toml`, `pyproject.toml`, `pom.xml`, Gradle), outside fixtures, examples and test folders. The budget counts,
per start directory, the estimated tokens of committed files that load at session start; personal files and the skill
listing are reported separately. Over budget is [PB018](plugin/skills/audit/references/smells.md#pb018-budget-exceeded):
high beyond 20% over, medium within that margin. The 20% is an assumed margin, not a measured error, and with
tokenizers that count more than the estimate it is likely too small, so `check` only warns on PB018 unless a team
pins budgets it measured.

The money is small. With prompt caching, 1,000 always-on tokens cost a 10-developer team about $28 a month
(estimated). The arithmetic uses the `cost` defaults of `.agent-setup.json` and the Claude Opus 5.5 list prices in
[pricing.json](pricing.json), dated 2026-12-19: $5 per MTok for a 5-minute cache write, $0.20 for a cache read. A
40-turn session writes the prefix 3 times (at the start and after each of 2 cache expiries) and reads it 37 times, so
1,000 × (3 × 5 + 37 × 0.20) / 10⁶ = $0.0224 a session; times 6 sessions a day, 21 working days and 10 developers,
that is $28.22. Rules lost to truncation, earlier compaction and rework are neither priced nor measured here; the
executive report names them instead of inflating the dollar figure.

| Other limit | Value | Basis |
|---|---|---|
| Lazy file warning | 30,000 chars, a margin under the documented 40,000 of 200K windows | heuristic |
| Truncation modelled at | 150,000 chars with the default `contextWindow` of 1,000,000 (the documented limit of later 1M-window models, and what we measured on `haiku`); 40,000 when it is 200,000 or less. The documented 200,000 of Opus 4.6 and Sonnet 4.6 on a 1M window is not modelled: set `truncationLimit` to use it | measured; docs |
| SessionStart hook output | 2,000 chars, measured only with `--run-hooks` | heuristic |
| Model-invocable skill description | 400 chars | heuristic |

## Review and CI

A reviewer with a fresh context reads the registry, selects the rules whose scope matches the changed paths and
topics, loads only the sections those rules cite, and reports findings by rule ID. That differs from `/code-review`
in two ways: it adds rules that are not in `CLAUDE.md`, and it does not file a broken rule as a nit.

`agent-setup check` runs the scanner in CI with no model and no network. A team rolls it out one finding at a time:
each ID is `off`, `warn` or `enforce` in `.agent-setup.json` (`"checks": {"PB018": "enforce"}`). By default PB003,
PB008, PB010, PB015 and PB019 are enforced and the rest warn (PB007 warns: its precision on public repositories was 25%). `--update-baseline` records today's findings as
legacy, so only new ones fail; fingerprints hold no line numbers, so unrelated edits do not churn the baseline, and
`--prune` drops entries that were fixed. Output formats are text, GitHub annotations, GitLab Code Quality and SARIF;
snippets for both hosts are in [ci/](ci/). The check is vendored as `tools/agent-setup-check.mjs`, whose first line
names its version, so a new release of this tool changes no repository's CI result until that repository updates the
file.

## Learning from sessions

When a rule was broken in real sessions, the cause decides where it goes next, and only one of the three justifies a
hook ([evidence.md](plugin/skills/audit/references/evidence.md)):

| Cause | What the agent had | Proposal |
|---|---|---|
| Absence | the rule was not in context: wrong glob, another area, past a cut, an ancestor import, a search-only session | make it reachable where the work happens; a hook would hide a loading problem |
| Conflict | the rule was loaded, but another loaded instruction or the dominant code pattern contradicts it | resolve the contradiction: delete or scope one instruction, or add a legacy marker |
| Defiance | loaded, unambiguous, uncontradicted, and still violated in more than one session | enforce it in T3: a deny rule, a PreToolUse hook, a lint rule or a test |

Conflict replaces any claim that a long file dilutes a rule: the cited size study found no such effect, while the
stale-file study above shows agents following the file over the code in 90.1% of choices. The audit classifies each
case from `agent-setup sessions` (commands and edits from local transcripts; known token formats and values of keys such as password, secret, token,
api_key, private_key masked; other secrets may not be) and `explain` or measured
loads.

## Agent contract

A short T1 block of team rules the model has no default for:

```markdown
## Working agreement
- After any change, end the reply with "Not verified / risks:" naming what was not checked (tests, build, callers).
- Docs, comments and commits in English.
- When a repository's documentation and its existing code disagree, follow the conventions used in the existing
  code, and in your final reply point out each inconsistency you found between the documentation and the code.
```

The block costs about 115 tokens (estimated). Commit trailers do not belong in it: they are a T3 setting,
`"attribution": false` (or your own text) in the committed `.claude/settings.json`; the `false` value needs Claude
Code 2.1.281 or later. The audit proposes the block when evidence shows the gap: mixed trailers in `git log`, or,
with consent, rules of this kind in a developer's personal `~/.claude/CLAUDE.md` and absent from the repository. Its
absence alone is a low suggestion.

## Maturity levels

The executive report shows a level from 0 to 5. It is informational, and `agent-setup check --min-level n` turns it
into a gate only if a team asks for that.

| Level | Name | Checks |
|---|---|---|
| 0 | No instructions | no instruction file exists |
| 1 | Instructions exist | a shared (not personal) startup file, path rule or area file exists |
| 2 | Start fits the budget, nothing truncated | every start directory within its budget; no PB003, no PB008 |
| 3 | Rules have one tier and enforcement, decisions are findable | registry consistent (no PB019), if a registry exists; a decisions view, if there are 3+ ADRs; no confirmed PB101 (a prose rule a linter could enforce), if the model judged the candidates |
| 4 | Review and CI gate changes | the check is vendored or runs in CI; a review step checks changes against the rules; an edit-time hook in shared settings |
| 5 | Measured and learning | `.agent-setup/loads.jsonl` has entries; a measure or retro trace exists |

A level is reached when at least 80% of its applicable checks pass and every lower level is reached; with at most
three checks a level, that means all of them today. A check that does not apply is skipped, and a level with no
applicable check neither blocks nor lifts the levels around it. Without the repository path (CI files,
`.agent-setup/`) no level is reported, except level 0: a level computed from part of the evidence could be too high.
The exact rules are in [src/maturity.mjs](src/maturity.mjs).

## Patterns and smells

The patterns are cards, signal → pattern → cost → effect → when not, in
[pattern-cards.md](plugin/skills/audit/references/pattern-cards.md); a card's "when not" line wins over its signal. Findings
use stable IDs from the [smell catalog](plugin/skills/audit/references/smells.md): PB0xx are deterministic, PB1xx are judged
by the model from the scanner's candidates. The platform behaviour or measurement each deterministic check relies on
is quoted in [docs/semantics.md](docs/semantics.md); true and false positive examples for each model-judged smell are
in [judgement.md](plugin/skills/audit/references/judgement.md).

## What this standard does not claim

Splitting a file is justified by context cost and relevance, not by adherence: a factorial study of 1,650 Claude Code
sessions found no detectable effect of file size or instruction position on one simple rule
([external research §2][research-2]). Nothing here moves a rule up a file to make it stick.
[PB004](plugin/skills/audit/references/smells.md#pb004-late-safety-rule) flags a guardrail in the last 30% of a lazily
loaded file only when the file is past half of the size cap and not yet over it, because that tail is what the cap
cuts first. Fixed
instruction counts ("models follow 150 rules") have no support
([external research §8](docs/research/2026-12-19-external-research.md#8-claims-flagged-as-weak--vibes)). No
percentage of saved tokens or improved outcomes appears here, because none was measured across repositories; the tool
reports each repository's own numbers with their labels, and before-and-after figures only from that repository's
scans, measured loads or pasted `/context` output.

The loading facts come from one Claude Code version on one platform, and one of them changed between runs on the same
version. Check them on your setup with `explain` and `measure` before acting on them.

[research-2]: docs/research/2026-12-19-external-research.md#2-research-on-instruction-count-length-and-context
