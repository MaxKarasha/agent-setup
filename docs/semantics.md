# Check semantics

Each deterministic check (`PB0xx`) below says what it looks for and why that is a problem in Claude Code. The reason
comes from one of three places, and each section says which:

- **Vendor documentation**: a sentence from the Claude Code docs, quoted as recorded in
  [docs/research/2026-12-19-external-research.md](research/2026-12-19-external-research.md) with its URL. Where the
  research note summarises a page instead of quoting it, the section says "summary".
- **Measured**: behaviour observed in headless Claude Code 2.1.353 sessions and recorded with evidence in
  [docs/research/2026-12-19-loading-facts.md](research/2026-12-19-loading-facts.md).
- **Project heuristic**: a rule of this project, mostly from the design spec
  ([docs/superpowers/specs/2026-12-19-agent-setup-design.md](superpowers/specs/2026-12-19-agent-setup-design.md)).
  Thresholds marked as heuristics are not vendor numbers; a repository can change them in `.agent-setup.json`.

All token figures are estimates (Cyrillic characters ÷ 2.5, other characters ÷ 3.5). Character and line counts are
exact. Hook output is measured only when the user passes `--run-hooks`.

Every finding carries a `confidence`. Checks whose signal can misfire on legitimate text (keywords, dated file names,
bare file names) report `medium` or `low`, as their sections say.

Shared settings are evaluated per start directory. Claude Code reads the shared `.claude/settings.json` from the
directory a session starts in, not from its ancestors (measured: loading facts, caveat 1 and addendum), so a session
started in `web/` runs `web/.claude/settings.json` hooks and none of the root's shared ones. The root
`.claude/settings.local.json` is different: in a git repository, a hook in it was logged for sessions started in
subdirectories (measured: loading facts, addendum "Shared versus local settings"; `InstructionsLoaded` hook only, a
local deny rule was not tested). The scanner still models a start directory's own
local file only; see the gate record.

## Loading facts

The load model and two findings rest on boolean facts held in `facts` of `.agent-setup.json`. The defaults were
measured on Claude Code 2.1.353 (loading facts). `agent-setup verify` re-measures them on the installed version with a
few headless sessions on a synthetic repository, and `verify --write` stores the observed values together with
`factsMeasured: {claudeVersion, model, date}`. When `factsMeasured` names a version and the installed `claude --version`
differs, `scan` and `check` print one line saying so; without `factsMeasured`, or without the `claude` CLI, they print
nothing. The HTML report names the source: "facts measured on Claude Code X", or "facts as measured by agent-setup on
Claude Code 2.1.353 (default)".

| Key | Default | What it changes | `verify` probe |
|-----|---------|-----------------|----------------|
| `inheritDotClaudeFromAncestors` | `true` | The `.claude/rules` of the start directory's ancestors load (false: only the start directory's own). Ancestor `CLAUDE.md` files are always modelled as loading. | `ancestor-rules`: the root `CLAUDE.md` and a rule without `paths` in the root `.claude/rules` both load for a session started in `app/` |
| `ancestorImportsLoad` | `false` | `@imports` of an ancestor `CLAUDE.md` load for a session started below it; PB028 is silent when true. | `ancestor-import`: the root `CLAUDE.md`'s `@imp/imported.md` loads for a session started in `app/` |
| `sharedSettingsApplyBelowRoot` | `false` | The hooks of the root shared `.claude/settings.json` apply to sessions started in a subdirectory; PB027 does not count hook events when true. | `shared-settings-subdir`: an `InstructionsLoaded` hook in the root `.claude/settings.json` fires for a session started in `app/` |
| `sharedDenyApplyBelowRoot` | `false` | The deny rules of the root shared `.claude/settings.json` apply to sessions started in a subdirectory; PB027 does not count deny rules when true. | `shared-deny-subdir`: `Read(/app/secret.txt)` and `Read(**/secret.txt)` in the root `.claude/settings.json` stop a Read of `secret.txt` in a session started in `app/` (taken from the session's `permission_denials`) |
| `grepTriggersPathRules` | `false` | Recorded only (no check reads it): the load model triggers path rules and nested `CLAUDE.md` on Read and Write, whatever the value. | `grep-no-path-rule`: a Grep over `*.scss` at the root loads the rule with `paths: ["**/*.scss"]` or `app/CLAUDE.md`; the stored value is that row's |
| `globTriggersPathRules` | `false` | Recorded only, as above. | none: `verify` probes Grep only, so `--write` leaves this key as it is |
| `startupFilesTruncated` | `false` | Recorded only: startup files are modelled whole. | none |

`verify` also runs two probes without a key, for behaviour the load model assumes outright: `read-loads-path-rule`
(Read of `app/x.scss` loads the path rule and `app/CLAUDE.md`) and `local-settings-subdir` (a hook in the root
`.claude/settings.local.json` fires for a session started in `app/`). A probe is "unclear", and `--write` stores nothing,
when its control fails: the probed tool did not run, the session loaded no project instructions, a project hook did
not fire even at the root, or the deny rules did not stop the same Read in a session started at the root. The probe
sessions run with `--setting-sources project,local`, so the user's own settings (hooks, plugins, permissions) do not
take part; measured on 2.1.353 to give the same results as with them.

Each finding's `fingerprint` hashes its id, its file and an identity key inside that file: the pointer target, the
glob, the registry row and issue, the start directory, or a digest of a secret (never the secret). Line numbers and
other numbers are not part of it, so a `keep` verdict survives edits that move lines.

## PB001 eager-import

**Checks:** an `@import` in a file that loads at session start, whose target is a data file (anything that is not
`.md`, `.mdx`, `.markdown` or `.txt`), an ADR record, an archive, or 1,000 or more estimated tokens. High from 1,000
tokens, medium below. For a YAML or JSON import, the finding also lists the lines of the same start files that name
one of the file's keys in backticks (not a span that holds a path or a URL; keys of three or more characters; `name`, `path`, `type`, `id` and other generic
keys are left out): rules that read the imported data and lose it when the import is replaced by a routing row. A
`CLAUDE.md` or `.claude/CLAUDE.md` whose import target is the `AGENTS.md` next to it (or, for
`.claude/CLAUDE.md`, in the repository directory it belongs to) is the bridge the documentation recommends for sharing
one instruction file with other tools; it is not reported, however large the `AGENTS.md` is. Imports inside that
`AGENTS.md` are still checked. In a field study of 60 public repositories 17 of 19 PB001 hits were this bridge and only 2
imported another large document (see [the study](research/2026-12-19-field-study.md)).

**Basis (vendor documentation):** "Imports help you organize a long file but don't reduce its context cost, because
imported files load together with the CLAUDE.md that imports them." (https://code.claude.com/docs/en/memory)

**Basis (measured):** the root `CLAUDE.md` import loaded at session start with `load_reason: include`. Imports of an
ancestor `CLAUDE.md` did not load when the session started in a subdirectory, so the check follows imports only where
they load (loading facts, caveat 2).

**Heuristic part:** the 1,000-token line matches the spec's "high" severity (more than 1k tokens per session).

## PB002 context-bloat

**Checks:** a `CLAUDE.md`, or any file that loads at session start, with more than 200 lines (`claudeMdLineWarn`); a
lazily loaded file over 30,000 characters (`lazyCharWarn`) that is not already cut (that is PB003). The line count is
severity medium for a file that a session started at the root loads at start, and low for an area `CLAUDE.md`: its
length costs only the sessions that start in or touch that area, and its share of a start directory's budget is PB018.

**Basis (vendor documentation):** "target under 200 lines per CLAUDE.md file. Longer files consume more context and
reduce adherence." (https://code.claude.com/docs/en/memory)

**Heuristic part:** the 30,000-character warning for lazy files is a project margin below the 40,000-character limit
of 200K-window models (PB003).

## PB003 truncation-loss

**Checks:** a nested `CLAUDE.md`, a file it imports, or a path rule that is longer than the truncation limit. The model
receives only whole lines up to the limit. Severity: high when cut at the limit of the configured window
(`contextWindow`, default 1M → 150,000 characters), critical when a safety keyword (`git commit`, `push`, `add`,
`checkout` or `reset`, never, do not, prod, secret, token, password, delete, drop, `--force`, and the Ukrainian
equivalents) sits on a lost line, medium when
only 200K-window models cut the file (40,000 characters). The message names the window.

**Basis (measured):** "in 2.1.353 the lazy-file cap is about **150,000 characters** (cut at a line boundary), not
40,000." A 300,000-character file arrived as 150,189 characters with the notice "Only the start of this file is shown.
For the rest, call Read on … with offset=101 and a limit." (loading facts, "Lazy-file size limit").

**Basis (vendor documentation, summary):** the research note summarises the memory page as: "nested CLAUDE.md and
path-scoped rules over 40,000 chars (200K window) / 150,000–200,000 chars (1M) are truncated; Claude only gets the
start." The page itself (read 2026-12-19) gives 40,000 characters on a 200K window, 200,000 on Claude Opus 4.6 and Sonnet 4.6
with a 1M window, and 150,000 on later models, and says files that load on demand were not limited before Claude Code
2.1.309. (https://code.claude.com/docs/en/memory#claude-ignores-the-end-of-my-subdirectory-claude-md)

**Measured limits of this check:** startup files were not cut at 45,000 characters (fact d), so startup files are not
checked for truncation. The cap was bracketed, not bisected: files between 50,016 and 223,525 characters were not
measured.

## PB004 late-safety-rule

**Checks:** a lazily loaded instruction file (a nested `CLAUDE.md`, its imports, a path rule with parseable
frontmatter) over 200 lines whose injected text (frontmatter and HTML comments stripped, as for PB003) is between
half of the configured `truncationLimit` and the limit itself (75,000 to 150,000 chars by default; a file over the
limit is PB003's), with a safety keyword (the PB003 list) after 70% of its lines.
Startup files are not checked: they were delivered whole up to 45,000 chars (fact d; larger not tested). Severity
low, confidence medium: a keyword can sit in an example.

**Basis (project heuristic):** the spec's position check, "safety/process keywords in the last 30% of a big file"
(design spec §6.2). No vendor sentence states that position changes adherence; the related vendor statement is about
length: "Longer files consume more context and reduce adherence." (https://code.claude.com/docs/en/memory)

**Against a position effect:** a factorial study of 1,650 Claude Code sessions found no detectable effect of
instruction position on one simple rule, and "lost in the middle" (2023 models) puts the weakest recall in the middle
of a context, not at its end (docs/research/2026-12-19-external-research.md §2). The check therefore claims no
adherence effect; what it guards against is the tail of a lazily loaded file being the first part a size cap cuts.

## PB005 over-broad-trigger

**Checks:** a pointer line with an over-broad phrase ("before editing any file", "always read", "before any change",
"before planning", and Ukrainian equivalents such as "перед будь-якою правкою") whose target exists and is over
10,000 characters.

**Basis (vendor guidance):** "A common myth is that you want to make these a central repository for every known
practice… Instead, consider having a tree of files that can be loaded at the right time"
(https://claude.dev/blog/the-new-rules-of-context-engineering-for-claude-5-generation-models).

**Basis (project heuristic):** "Pointers to large documents route **by section** (\"SCSS → §6, stories → §10\"), never
\"read X before any edit\"." (design spec §5.1). The 10,000-character threshold is a project heuristic.

## PB006 over-loading

**Checks:** a path rule that matches more than 30 tracked files and either uses a mixed-concern glob or matches at
least half of the tracked files under the deepest literal directory of its globs. Confidence low unless the glob is
mixed-concern and the rule is 500 estimated tokens or more: a small rule that loads often costs little.

**Basis (measured):** a path rule loaded with `load_reason: path_glob_match` on Read and on Write of a matching file;
Grep and Glob did not load it (loading facts, facts b and c). So the rule's cost follows how many files an agent
reads or writes, which the match count approximates.

**Heuristic part:** the 30-file and 50% thresholds are project heuristics.

## PB007 broken-pointer

**Default mode:** `warn`. It was `enforce` until the field study ([PB007 precision](research/2026-12-19-field-study.md#pb007-precision)) found 8 real findings in 32 (25%, interval 13 to 42%) on public repositories, after prose rules had already removed 95% of the first run's findings. A check that fails a merge request must have a high precision, so a team enforces it by choice: `"checks": {"PB007": "enforce"}`.

**Checks:** a markdown link, a backticked path (with a known extension, `./`, `../`, or a first segment that exists in
the repository) or an `@import` in an instruction file that resolves to nothing under the root. A target is tried
relative to the citing file, then to the root, and names compare case-exactly (a case-insensitive disk would hide a
break that a Linux clone shows). Confidence low for a bare file name, for a target under a build directory and for a
gitignored target. Claude Code's personal files (`CLAUDE.local.md`, `.claude/settings.local.json`) are not reported, nor
are targets inside paths the repository excludes with `ignore` in `.agent-setup.json`. Prose that only looks like a
pointer is not reported, because field-study samples of 20 hits read by hand (1 and 6 real) showed it was most of the
hits. A word rule acts only on the words right next to the target, in the same clause (clauses end at `;`, `.`,
a colon, a dash or a parenthesis), never on the whole line: "like", "e.g.", "such as" or "for example" right before the
target (or before the earlier examples of the same list); "generated" or "git-ignored" within six words before or after
it; "the old" right before it, or "is gone", "are removed" right after it; "(if it exists)" or "(optional)" as the whole
parenthesis right after it; "create" or "generate" right before it. A line that says "old" or "optional" about something
else still points at the file. Rules that do not depend on words: a target that exists below another directory (the tail
of a tracked path); a `node_modules` segment; a build or output directory (`dist`, `build`, `out`, `.next`, `coverage`
at the root, `target`, `.gradle`, `.cache` anywhere) only when it is at the root among the known ones or gitignored, so
`docs/release/build/steps.md` and `docs/target/plan.md` are checked; a bare extension such as `.md`; a single-segment name
without an extension (a module specifier such as `./lib`) or a dot directory without an extension; a target followed
by "in owner/repo" or "in the … repo", or preceded in the same sentence by "a separate (another, other) repository"
or "окремий (інший) репозиторій"; a segment of a route template (`users/:id`); a first segment that is a host name
(lower-case labels ending in a common top-level domain such as `.com` or `.design`; `Acme.Loans.Api` is a project
folder) and is not a top-level entry of the repository; a path starting with `/` on a line that says URL, endpoint, serves, route, віддає or
маршрут; a code symbol (`utils.rs::strip()`); a path with `$VAR`, `%VAR%` or `~`; a
machine-local file (`*.local.*`); a placeholder segment, case-sensitive (`X`, `XX`, `foo`, `my-feature`, `useX`; `ux`,
`linux`, `index` and `matrix` are real names); an abbreviated path (`a/.../b.java`); a template date or bracket
(`YYYY-MM-DD`, `use[Name].ts`); a path in a dot directory the repository does not have (a tool creates it at run time;
`.claude`, `.github`, `.agents`, `.codex`, `.gemini`, `.cursor` and the like are always checked); a `../` path that
leaves the repository; a pointer or `@import` written in a file under `vendor`, `third_party`, `node_modules`, `dist` or
`build`, or in a template folder (a folder named `templates`, `skeleton`, `scaffold`, `blueprint` or `boilerplate`,
outside `.claude/`, whose `CLAUDE.md` has an `@import` that resolves to nothing: it resolves only after the template is
copied into another repository; such a folder is not a default start directory either, unless `startDirs` names it); and a
bare file name in backticks that no cue ("see", "see also", "read", "refer to", "documented in", "X is in", a label
before a colon) precedes. A markdown link is never dropped for the words near it, except "generated". The rules are
heuristics, tuned on the field-study sample; `tests/pointer-recall.test.mjs` holds 28 lines that must be reported.

**Basis (vendor documentation):** the built-in `/doctor prompt-audit` looks for "instructions written for older models,
references to files or commands that don't exist, and files that contradict each other."
(https://code.claude.com/docs/en/memory)

## PB008 unshared-pointer

**Checks:** a pointer whose target exists on this machine but is not tracked by git (untracked or gitignored). Targets
under build output (`dist`, `build`, `out`, `.next`, `coverage`, `node_modules`) are skipped. Pointers in
`CLAUDE.local.md` are not checked: a personal file may point at personal notes. Pointers to Claude Code's own personal
files (`CLAUDE.local.md`, `.claude/settings.local.json`, at any depth) are not checked either: guidance names them
precisely because they are not shared. Confidence: high for an untracked target that is not ignored (most likely never
committed); low for a gitignored target (kept local on purpose, perhaps created by a setup step) and for a bare file name.
Targets inside paths excluded with `ignore` in `.agent-setup.json` are not checked: the scan leaves those paths out, so it
cannot tell whether git tracks them.

**Basis (project heuristic):** "pointer resolution against `git ls-files` (missing targets, gitignored targets =
\"not shared\")" (design spec §6.2). The fact behind it is git's, not Claude Code's: a file git does not track is not
in anyone else's clone.

## PB009 mixed-concern-glob

**Checks:** a `paths:` glob whose last segment is `*.<ext>` for an extension that holds markup and logic together:
`vue`, `svelte`, `astro`, `tsx`, `jsx`, `html`, `cshtml`, `razor`, `php`, `erb`, `cs`.

**Basis (project heuristic):** "Path trigger only for single-concern files … **Never** for mixed-concern files (`*.vue`,
`*.svelte`, `*.tsx` with CSS-in-JS, `*.cs` for layer rules): a logic change would pull style rules." (design spec §5.1)

**Basis (measured):** path rules load on Read and Write of any matching file (loading facts), whatever the change is about.

## PB010 broken-rule-frontmatter

**Checks:** a `.claude/rules` file whose frontmatter does not parse.

**Basis (vendor documentation, summary):** the research note summarises the memory page as: "`paths` is the only
frontmatter field read; invalid YAML silently degrades to an always-loaded rule", and "Without `paths:` → loaded at
launch (same cost as CLAUDE.md)." (https://code.claude.com/docs/en/memory)

## PB011 history-in-context

**Checks:** a file that loads at session start and is an ADR record, a document of embedded ADRs, or holds three or
more ADR headings; or an over-broad pointer (PB005's phrases) to an ADR record, an ADR folder or a document of embedded
ADRs. High from 1,000 estimated tokens, medium below.

**Basis (project heuristic):** "Never `@import` reference material, data files, registries or history." (design spec §5.1)

**Basis (vendor guidance):** the skill authoring guide says "Avoid time-sensitive information" and keeps old material in
an "Old patterns" section (https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices).
Thoughtworks warns that agents "consume context on outdated decision records"
(https://www.thoughtworks.com/en-sg/radar/techniques/ai-driven-documentation-sprawl).

## PB012 no-decisions-view

**Checks:** three or more ADR files in a decisions folder and no index (`README.md`, `index.md`, `decisions.md` in the
folder, or the rules index) that mentions at least half of them. Decisions embedded in one document are not checked:
that document already reads as the list. Confidence medium.

**Basis (project heuristic):** "A layout migration is proposed only when a measured finding needs a home (e.g. no
current-decisions view exists at all), never as a finding by itself." (design spec §6.4). Any index format counts.

## PB013 adr-status-inconsistent

**Checks:** a record with no status among records that have one; a status outside proposed, accepted, rejected,
deprecated, superseded (and their Ukrainian forms); "superseded by N" where N is not a record. A repository that never
writes statuses is consistent and gets nothing.

**Basis (project heuristic):** the MADR template uses the vocabulary "`status: proposed | rejected | accepted |
deprecated | … | superseded by ADR-0123`" (https://raw.githubusercontent.com/adr/madr/develop/template/adr-template.md).
A record without a readable status cannot be placed in a current-decisions view.

## PB014 stale-cache

**Checks:** an explicit "<Framework> <major>" claim (Nuxt, Vue, React, Next.js, Angular, TypeScript, Vite, .NET) in
instruction prose whose major is not the one installed or declared for that directory. Ranges, lists, lines about
migrations or a past state ("moved off", "no longer", "any more", "used to" but not "is used to", "більше не",
"перейшли з" and the like) and
negated mentions are skipped. The whole line is skipped, so a stale claim on a line that also talks about the past is
missed.

**Basis (study, summary):** the research note records: "When CLAUDE.md contradicts the code, agents followed the stale
file in 90.1% of choices, even after noticing the conflict." (https://arxiv.org/abs/2610.30571)

## PB015 secret-in-agent-config

**Checks:** a known credential pattern (GitHub `ghp_…`/`github_pat_…`, GitLab `glpat-…`, npm `npm_…`, Google `AIza…`,
Stripe `sk_live_…`/`rk_live_…`/`sk_test_…`, Slack `xox…`/`xapp-…`, AWS `AKIA…`, Figma `figd_…`, `sk-…` keys, a JWT
`eyJ….….…`, `Bearer <token>`, a private key header) in `.claude/settings*.json`, `.mcp.json`, `CLAUDE.md`,
`CLAUDE.local.md`, rule or skill files. The finding shows the first four characters and `…`; the secret itself never
appears in any output. The value after a key such as `password`, `secret`, `token`, `api_key` or `private_key` is masked
in every output but never reported: in instruction prose ("sessions.token: uuid4-string") it is usually not a secret.
Other secrets, such as a bare password with no key before it, are not seen. A line with
a run of eight identical characters (`sk-xxxxxxxx…`) looks like a documentation placeholder and gets confidence low.

**Basis (project heuristic):** a credential in a file that agents, tools and backups read is exposed whether or not
git tracks it; a tracked one is published with the repository. There is no vendor sentence to quote here.

## PB016 personal-permission-sprawl

**Checks:** for the root and each start directory, more than 20 allow rules in its `.claude/settings.local.json` while
its `.claude/settings.json` has no allow and no deny rules.

**Basis (vendor documentation, summary):** the research note summarises the best-practices page as: "`.claude/settings.json`
committed (deny rules apply immediately; allow rules and hooks wait for workspace trust); `.claude/settings.local.json`
and `~/.claude/settings.json` personal" (https://code.claude.com/docs/en/best-practices). Rules in the personal file
reach nobody else.

**Heuristic part:** the threshold of 20 is a project heuristic.

## PB017 skill-listing-bloat

**Checks:** a model-invocable skill whose description plus `when_to_use` is over 400 characters (`skillDescWarn`).

**Basis (vendor documentation, summary):** "Description+`when_to_use` truncated at **1,536 chars** in the listing.
**Listing budget = 1% of context window**; on overflow, descriptions of least-used skills are dropped (names stay)"
(https://code.claude.com/docs/en/skills). The spec records: "name + description of every model-invocable skill are in
context every turn … `disable-model-invocation: true` removes the cost." (design spec §3)

**Heuristic part:** 400 characters is a project heuristic.

## PB018 budget-exceeded

**Checks:** for each start directory (the root and every directory with its own `CLAUDE.md` outside a template
folder, or `startDirs`), the
estimated tokens of committed files that load at session start against the class budget (S 2,000, M 3,500, L 5,000,
XL 6,000). Personal files (`CLAUDE.local.md`, `~/.claude`) and the skill listing are reported separately and not
counted. High when more than 20% over the budget; medium within that margin, an assumed error of the estimate.

The overrun is reported where it is caused. For a start directory over its budget, the files that the nearest ancestor
start directory of the scan also loads are inherited, the rest are its own. It gets its own finding when it has no
such ancestor, when its inherited files fit the budget (its own files push it over), or when its own files alone exceed
the budget. Otherwise it is named in the finding of its nearest reported ancestor ("the same files also load in N
start directories below it"), so a short `CLAUDE.md` under an area that is already over adds no finding. That
finding is high when the directory or any directory named in it is more than 20% over. When a team keeps it with a
verdict, the directories named in it come back as findings of their own.

**Basis (vendor documentation, summary):** the feature comparison lists CLAUDE.md and rules without paths as loading at
"session start" at the cost of "every request" (https://code.claude.com/docs/en/features-overview).

**Heuristic part:** the budgets and the class thresholds are project heuristics, and the 20% margin is an assumed
estimate error, not a measured one. For that reason `check` warns on PB018 by default; a team that pinned budgets
after measuring can set `"checks": {"PB018": "enforce"}`.

## PB019 registry-inconsistent

**Checks:** rows of the rules index (`docs/rules/INDEX.md` or `rulesIndex`) with a duplicate id, a source ADR that
has no record or is rejected, deprecated or superseded, or an "Enforced by" check found in no package.json script, CI
file, shared hook command or file. A file without a rule table is not treated as a registry.

**Basis (project heuristic):** "The scanner parses the table: every `Enforced by` check exists; every `Source` ADR
exists and is accepted; no ID is duplicated" (design spec §5.3).

## PB020 hook-output-heavy

**Checks:** for each start directory's own settings: with `--run-hooks`, a SessionStart hook (matching `startup`)
whose stdout is over 2,000 characters (`hookOutputWarn`, measured, run with that directory as its working directory);
without running anything, a SessionStart or UserPromptSubmit hook that `cat`s a file with no `head`, `tail` or
`cut -c` (confidence medium). The message names the start directory.

**Basis (vendor documentation, summary):** the feature comparison lists hooks as costing "zero unless output returned"
(https://code.claude.com/docs/en/features-overview): the output is the cost.

**Basis (measured):** hooks in the shared `.claude/settings.json` are read from the start directory only (loading
facts, caveat 1), so each start directory's shared hooks come from its own file, never from the root's. An
`InstructionsLoaded` hook in the root `.claude/settings.local.json` was logged for subdirectory sessions in a git
repository (loading facts, addendum); other hook events and a local deny rule were not tested.

**Heuristic part:** the 2,000-character threshold is a project heuristic.

## PB021 init-fossil

**Checks:** the root `CLAUDE.md` contains the `/init` header sentence ("This file provides guidance to Claude Code
(claude.ai/code) when working with code in this repository"), git history has exactly one commit for it, and 20 or
more commits followed. Confidence medium.

**Basis (study, summary):** the smell study counts "Init Fossilization 24% (file has a single commit)"
(https://arxiv.org/html/2606.15828).

**Heuristic part:** the header sentence and the 20-commit margin are project heuristics that keep a freshly generated
file out of the report.

## PB022 no-edit-time-checks

**Checks:** instruction files exist, a linter or formatter is configured (eslint, prettier, biome, stylelint, ruff,
golangci, rubocop, clang-format, rustfmt, swiftlint, php-cs-fixer, or a `lint`/`format` package script), and a start
directory's own shared settings have no PreToolUse or PostToolUse hook. One finding per repository lists every such
start directory. When the root's shared settings have an edit hook, a start directory without one has lost it, and
[PB027](#pb027-guardrail-lost-in-subdirectory) reports that gap; PB022 is then silent, so one gap is reported once.
Confidence medium.

**Basis (vendor documentation, summary):** "If you keep adding emphasis to a CLAUDE.md line and Claude still misses it,
that's a sign the line belongs in a hook." (https://code.claude.com/docs/en/best-practices)

**Basis (vendor documentation):** "Claude Code reads the shared `.claude/settings.json` from the session's primary
working directory, so to use a file committed at the repository root, start Claude Code there."
(https://code.claude.com/docs/en/settings#keep-personal-settings-out-of-a-repository)

**Measured:** an `InstructionsLoaded` hook in the shared root `.claude/settings.json` did not run for a session
started in a subdirectory, while the same hook in the root `.claude/settings.local.json` did (loading facts, caveat 1
and addendum). Other hook events, including the edit hooks this check looks for, were not measured. A root local hook
covers only the developer who has it, so this check looks at shared settings.

## PB023 archive-cited-as-current

**Checks:** a pointer to a file in `archive/`, `archived/`, `handoff(s)/`, `old/` or `deprecated/` (confidence
medium), to a dated file `YYYY-MM-DD-*.md` (confidence low), or to an ADR record that is rejected, deprecated or
superseded. A line that itself calls the target history ("superseded", "archived", "background", "legacy" …) is skipped.

**Basis (project heuristic):** "nothing current may cite an archived hand-off or plan as still valid." (design spec §5.1)

## PB024 placeholder-in-always-on

**Checks:** `TODO`, `TBD`, `⚠️ TODO ⚠️` or `<fill …>` in a file that loads at session start, when it is the whole
line (after an optional list marker or checkbox), starts the line as a label (`TBD: deployment notes`), or follows a
colon at the end of the line (`Deploy: TODO`). Only punctuation may follow a placeholder that ends a line, so prose
such as `Release notes: TODO after v2.` or `TODO comments need a ticket link.` is not reported. Fenced blocks, inline
code and HTML comments are ignored.

**Basis (project heuristic):** "T1 files containing unfilled placeholders (`TODO`, `⚠️ TODO ⚠️`, `TBD`)" (design spec
§6.2). Text in an always-on file is paid for on every request (PB018's basis).

## PB025 adr-without-rejected-alternatives

**Checks:** an ADR file (not a section embedded in a larger document) with no heading or bold label for alternatives
("Alternatives", "Options considered", "Rejected options", "Альтернативи", "Варіанти"). Confidence medium.

**Basis (project heuristic):** "a mandatory **Rejected alternatives** section (each with the reason; without it the
record degrades into a worse changelog)" (design spec §5.4). A practitioner report in the research notes that
"Rejected Alternatives" stops the agent re-suggesting declined options
(https://www.andrewconnell.com/articles/architecture-decision-records-ai-agents/).

## PB026 settings-gotcha

**Checks:** for the root and each start directory, across its `.claude/settings.json` and `.claude/settings.local.json`: an allow rule fully covered by a deny or
ask rule; a `Write(…)` rule next to an `Edit(…)` rule that already covers it; a settings file that does not parse; a
`settings.local.json` that git tracks.

**Basis (vendor documentation):** "Rules are evaluated in order: deny, then ask, then allow. The first match in that
order determines the outcome, and rule specificity doesn't change the order." and "An allow rule can't carve an
exception out of a deny rule." (https://code.claude.com/docs/en/permissions#manage-permissions)

**Basis (project heuristic):** treating `Edit` rules as covering every built-in tool that edits files, as implemented
in `src/settings.mjs`.

## PB027 guardrail-lost-in-subdirectory

**Checks:** the root shared `.claude/settings.json` has `permissions.deny` entries or command hooks, and a start
directory below the root (a directory with its own `CLAUDE.md`, or a `startDirs` entry from `.agent-setup.json`, as the
load model lists them) has a shared `.claude/settings.json` that does not repeat them. Deny rules are compared by their
text, hooks by event name. One finding per start directory; its evidence names the root file, how many deny rules and
hook events that directory lost and the event names; hook commands are never quoted. The root `settings.local.json` is
not a source: a hook in it was logged for subdirectory sessions. A directory's own local settings are not read either:
they are one developer's, not the team's. Only command hooks count; prompt and http hooks are not. Deny rules and hook
events that can block are guardrails: `PreToolUse`, `UserPromptSubmit`, `UserPromptExpansion`, `PreSkillShellCommand`,
`Stop`, `SubagentStop`, `TeammateIdle`, `TaskCreated`, `TaskCompleted`, `ConfigChange`, `PostToolBatch`, `PreCompact`,
`PreModelSwitch`, `Elicitation`, `ElicitationResult`, `WorktreeCreate`, `WorktreeRemove` (the "Can block" column of the
exit-code table in the [hooks reference](https://code.claude.com/docs/en/hooks), read 2026-12-19) and `PermissionRequest`
(it decides through its `decision` object). `PostToolUse` is not on the list: the tool has already run, so the hook can
report but not stop it. A start directory that loses a deny rule or a blocking event gets severity high. One that loses
only other events (`PostToolUse`, `SessionStart`, `Notification`, `InstructionsLoaded` …) gets severity low and wording
that says "hook", not "guardrail". Which events can block is the vendor's table, not a measurement of this project; it
lives in one constant (`GUARDRAIL_EVENTS`).
Confidence is high when the lost set includes a `Read(...)` deny rule or an `InstructionsLoaded` hook event (the kinds
measured) and medium otherwise. Default mode `warn`. A `keep` verdict or `off` mode on PB027 also silences the PB022
report of the same gap, because PB022 never repeats a gap the root's edit hook leaves in a subdirectory. Deny rules are not
counted when `facts.sharedDenyApplyBelowRoot` is true, hook events not when `facts.sharedSettingsApplyBelowRoot` is
true; the evidence still counts what the root defines (see [Loading facts](#loading-facts)).

**Basis (vendor documentation):** "Claude Code reads the shared `.claude/settings.json` from the session's primary
working directory, so to use a file committed at the repository root, start Claude Code there."
(https://code.claude.com/docs/en/settings#keep-personal-settings-out-of-a-repository)

**Measured (Claude Code 2.1.353):** an `InstructionsLoaded` hook and a `Read` deny rule in the shared root
`.claude/settings.json` did not apply to a session started in a subdirectory (loading facts, caveat 1 and the
[deny](research/2026-12-19-loading-facts.md#root-permissionsdeny-does-not-protect-sessions-started-in-a-subdirectory)
and [shared versus local](research/2026-12-19-loading-facts.md#shared-versus-local-settings-in-subdirectory-sessions)
addenda). Other hook events and Bash or Edit deny rules were not measured; the finding text says so.

**Remedy (not measured):** repeat the guardrails in `<dir>/.claude/settings.json`, or put bans that must hold
everywhere in managed settings. Neither was run against a session; the vendor documentation describes both.

**Overlap with PB022:** a root edit hook (PreToolUse or PostToolUse) that a start directory lacks is counted here and
not in PB022.

## PB028 ancestor-import-lost

**Checks:** a `CLAUDE.md` or `.claude/CLAUDE.md` at the root or in an ancestor directory of a start directory has
`@imports` of files that exist in the repository (a missing target is [PB007](#pb007-broken-pointer); personal and
outside-repository targets are not counted), and that start directory is below it. One finding per importing file and
start directory; the evidence lists up to five imported paths. When the file is a bridge (it imports the `AGENTS.md`
next to it and has at most 200 characters of its own text besides the imports) the message says so ("… is a bridge to
AGENTS.md; sessions started in <dir> get none of the root instructions") and the severity is high. A target the start directory's own `CLAUDE.md` files
already import (directly or through their imports) is dropped, since it arrives there anyway; with nothing left there
is no finding. Silent when `facts.ancestorImportsLoad` is true.
Severity medium, high for the bridge; default mode `warn`.

**Basis (vendor documentation):** `@path` imports are expanded when the file that contains them loads
(https://code.claude.com/docs/en/memory). That page does not state what happens to an ancestor's imports when the
session starts below it, so this finding rests on the measurement.

**Measured (Claude Code 2.1.353, 5 runs):** `@imports` inside an ancestor `CLAUDE.md` did not load for a session
started in a subdirectory, while the ancestor file itself did (loading facts, caveat 2). The load model encodes this as
`facts.ancestorImportsLoad: false`. The bridge case was measured once more with the exact shape of the finding (loading
facts, [addendum](research/2026-12-19-loading-facts.md#bridge-to-agentsmd-below-the-root)). The documentation describes a
user setting, `instructionFiles: claude-md-and-agents-md`, under which every `AGENTS.md` above the working directory
loads; it was not measured, and it is the user's, not the repository's, so the finding does not model it.

**Remedy:** put what the area needs in its own `CLAUDE.md`, or route to the document with a trigger row there. The
import mechanism itself is documented, so the remedy is not labelled unmeasured.

## PB029 personal-only-knowledge

**Checks:** knowledge about the repository that exists only on the machine running the scan. It reads, on this
machine only:

- notes in the project's auto memory, `~/.claude/projects/<project>/memory/*.md` (the index `MEMORY.md` excluded),
  counted by their frontmatter `type` (top-level or under `metadata:`); notes typed `user` do not count. One finding,
  severity medium. The other notes are also sorted into classes: `security` (incidents, leaks, passwords, secrets,
  credentials, private or SSH keys, API or access tokens and keys, in English, Ukrainian or Russian), `personal` (a `feedback` note that names no path of the repository) and
  `team` (the rest). A note is stale when it names, in backticks, a path the repository does not have (not a file, a
  folder above files, the tail of a file's or folder's path, or a path on disk; a `:line` or `#anchor` suffix is
  dropped first): its facts need checking against the code before
  anyone moves them. Only tokens with a `/` count, without spaces, glob or placeholder characters, outside dependency
  folders, and with a known file extension or a first folder the repository has, so branch names, version tags, code
  members and host names are not paths.
  The finding gives the class counts and up to five stale note file names, never their text;
- personal skills (`~/.claude/skills/*/SKILL.md`, except `synced/`), personal rules (`~/.claude/rules/`) and sections of
  `~/.claude/CLAUDE.md` that name the repository. A text names it when it contains one of the repository's names (its
  folder, its `origin` remote or the root `package.json` name, four characters or longer and not generic, matched as a
  word) or two of its distinctive paths (a top-level folder with its trailing `/`, or two leading folders) and
  non-generic root npm scripts (`npm run <script>`). Nested manifests add no name, so a workspace package called
  `auth` does not tie the word to the repository. A personal rule whose `paths` glob starts with literal folders that
  hold files of the repository, not all of them generic (`billing/**`, `src/billing/**`, `ops/**`), and matches one of
  its files is reported whatever its text says; a broad glob (`**/*.ts`, `src/**`) is not. Severity medium, low for a `CLAUDE.md` section;
- files under `.claude/{skills,rules,commands,agents}` of a start directory that git does not track and does not ignore,
  and that `.agent-setup.json` does not exclude (git repositories only). Severity medium;
- hook events in an untracked `.claude/settings.local.json` that the shared `.claude/settings.json` of the same
  directory lacks. Severity low;
- MCP servers in `~/.claude.json` (user scope, or local scope for this path) that an instruction file of the
  repository names (`mcp__<name>`, or the name within 30 characters of an upper-case `MCP` on the same line, so the file
  name `.mcp.json` does not count) and `.mcp.json` lacks. Severity medium.

Only names, counts, line numbers and the matched repository identifiers enter the finding; the personal text never
does (a `CLAUDE.md` section's first line keys its fingerprint, which is a hash). A personal folder that cannot be read
is skipped. Default mode `warn`, but `check` drops PB029 before gating and before writing a baseline, because the result
depends on the machine (`MACHINE_ONLY` in `src/check.mjs`). `--home <empty dir>` turns it off for a scan.

**Basis (vendor documentation):**

- Auto memory: "Each project gets its own memory directory at `~/.claude/projects/<project>/memory/`"
  (https://code.claude.com/docs/en/memory). The same page lists `~/.claude/CLAUDE.md` as user instructions shared with
  "Only you (all projects)", and says "Personal rules in `~/.claude/rules/` apply to every project on your machine".
- Skills: a personal skill at `~/.claude/skills/<skill-name>/SKILL.md` applies to "All your projects"
  (https://code.claude.com/docs/en/skills).
- MCP: local and user scoped servers are stored in `~/.claude.json` and are private to the user; project scoped
  servers are stored in `.mcp.json` at the repository root, meant to be checked in
  (https://code.claude.com/docs/en/mcp).
- Settings: `.claude/settings.local.json` is for personal settings and is not meant to be committed
  (https://code.claude.com/docs/en/settings).

**Not measured:** that a teammate's session lacks these files follows from where the documentation says they live; no
session was run to confirm it. Whether a matched note, skill or rule is knowledge the team needs is a judgement the
scanner does not make: the identifiers are a heuristic, and a personal text that names the repository may still be
personal. The finding says where the item is; the user decides whether to move it or record a `keep` verdict.

## PB030 ignored-instruction-file

**Checks:** instruction files that exist on the machine running the scan but that git ignores: Markdown files under
`.claude/{rules,skills,commands,agents}` (outside `node_modules`, `__pycache__`, `.venv`, `venv`, `.cache`, `dist` and
`build`, so OS files, caches and a skill's installed dependencies do not count) and the files `CLAUDE.md`, `.claude/CLAUDE.md`, `AGENTS.md` and
`.claude/settings.json`, at the root and in each start directory, listed by `git ls-files --others --ignored
--exclude-standard`. One finding per folder or single file, severity high, with the `.gitignore` source, line and
pattern from `git check-ignore -v`. Git repositories only. Default mode `warn`, but `check` drops PB030 before gating,
like PB029 (`MACHINE_ONLY` in `src/check.mjs`): a CI checkout never has ignored files.

The scan result also records `gitignored.dirs`: the `.claude/rules` and `.claude/skills` folders of the root and each
start directory where git would ignore a new file (probed with `git check-ignore`, nothing is written). The audit reads
it before it moves text into a new file.

**Basis (git documentation):** "A gitignore file specifies intentionally untracked files that Git should ignore. Files
already tracked by Git are not affected" (https://git-scm.com/docs/gitignore). An ignored file is not added by `git add`
without `--force`, so it is not in the commits teammates and CI check out. Claude Code reads `.claude/rules/`, skills
and `CLAUDE.md` from the working tree (https://code.claude.com/docs/en/memory), so a teammate's session cannot load a
file their checkout lacks.

**Not measured:** no session was run to confirm the teammate's side; it follows from git. Whether an ignored file is
meant for the team is the user's call: a personal rule may be ignored on purpose.

## PB031 dead-glob

**Checks:** a glob that matches no file in the repository (tracked, or new and not ignored), in the `paths` of a
`.claude/rules` file, relative to the folder that holds `.claude/`, or in the scope column ("Applies to", "Scope") of
the first table with an ID column in the decision index or the rule registry, relative to the repository root. One
finding per rule file or row: medium when none of its globs match, low when others still do. Default mode `warn`.

Not reported: decisions no longer in force, globs whose files git ignores (`git check-ignore` on a path the glob could
match), paths inside a submodule, negated patterns, patterns with a backslash, and rules in a template folder. In a scope
cell only tokens with `*`, `?` or a trailing `/` are read as globs. A bare folder path in `paths` counts as
matching the files below it: the documentation does not say, so the check stays silent.

**Basis (documentation, read 2026-12-22):** "A path-scoped rule loads when Claude uses the Read, Write, or Edit tool on a
matching file"; "Each pattern in `paths` is relative to the rule's base directory"; `*.md` matches at any depth and
`/*.md` only in the base directory (https://code.claude.com/docs/en/memory). With no matching file there is nothing to
load the rule on.

**Heuristic part:** the scope columns are this project's convention: Claude Code does not read them as globs, a person or
an agent does. The check is a floor: a folder that moved only in part still matches, and a sparse checkout can lack files
the repository has. **Not measured:** the precision on public repositories.

## Model-judged smells

`PB101`–`PB113` are not computed by the scanner. The scanner lists `candidates` (config overlap for PB111, pointer
lines without a trigger for PB108, large sections of always-on files for PB106, path rules whose globs miss the
repository files they name in backticks for PB113), and the `audit` skill judges them
with the model, quoting the evidence line. Their definitions are in
[plugin/skills/audit/references/smells.md](../plugin/skills/audit/references/smells.md).
