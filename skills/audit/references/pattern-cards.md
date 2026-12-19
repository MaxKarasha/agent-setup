# Pattern cards

A pattern is proposed only when its signal is present in this repository; the card's "when not" wins over the
signal. Cite the signal as the finding's evidence and the card's cost and effect in the finding. Signals name finding
ids, scan fields (`scan.json`) or session evidence.

## Routing table with triggers

- Signal: PB005, PB108, PB106, or a start file whose pointers are prose links without a "when".
- Pattern: one table in the root `CLAUDE.md`: `File | What it is | When to read`. The trigger names a kind of
  work ("changing a migration", "touching billing"), and large targets route by section (`docs/style.md` §6).
- Cost: S. Effect: the target leaves startup (its tokens, from the scan) and arrives when the agent matches the
  trigger, which is not measured; a row of 82 to 137 chars costs 24 to 40 tokens (chars ÷ 3.5, estimated).
- When not: the target is short and every session needs it (keep it in T1), or a single-concern glob fits (use a
  path rule, which fires deterministically).

## Path rule (`.claude/rules` with `paths:`)

- Signal: a section of an always-on file about one single-concern file type or directory (PB106 candidate), or
  PB010 (a rule whose broken frontmatter made it always-on).
- Pattern: the documented path rule (`paths:` for that glob), holding only edit-time knowledge.
- Cost: S. Effect: loads on Read or Write of a matching file only.
- When not: the files mix concerns (PB009: use a work-type row instead), or the knowledge is needed while
  searching: Grep and Glob do not trigger path rules (measured, Claude Code 2.1.353).

## Nested area `CLAUDE.md`

- Signal: PB018 at the root with area-bound sections, or `profile.areas` ≥ 2 and a root file that describes areas
  in depth.
- Pattern: the documented nested `<area>/CLAUDE.md`; the root keeps one line per area in the L0 map.
- Cost: M. Effect: sessions that never touch the area stop paying for it; sessions started in the area load it
  at start.
- When not: the content is needed before the first file touch (search, planning), or the file would exceed
  30,000 chars (split by topic behind routed rows instead).

## L0 map

- Signal: areas with their own `CLAUDE.md`, and session evidence or findings of agents searching or editing in the
  wrong place (duplicate helpers, edits outside the area that owns the concern).
- Pattern: 10–20 lines in the root, one per area: purpose, ownership, boundaries, invariants including absences.
  Area files hold the rest, as the large-codebases docs describe.
- Cost: M. Effect: Grep and Glob never load area files (measured), so only T1 gives search-only sessions the map.
- When not: a stable repository where sessions already land in the right place.

## Decisions view

- Signal: PB012, or PB011 (decision history at startup).
- Pattern: one file in the repository's existing decision location listing current decisions: `ID | Decision |
  Status | Binds`, generated from ADR headings; T1 gets a pointer "changing or working against a decided rule → read
  its ADR first".
- Cost: S–M. Effect: outcomes reachable without loading history; the history's tokens leave startup.
- When not: fewer than three decision records, or a view already exists in another form.

## ADR with rejected alternatives

- Signal: PB025 on records that agents or people keep re-proposing (session evidence or repeated review comments).
- Pattern: a "Rejected alternatives" section with one line and reason per option; new records use it.
- Cost: M. Effect: meant to stop re-proposals (one practitioner's report on 141 ADRs, not measured more widely);
  the rejected option and its reason sit where the decision is read.
- When not: old records nobody revisits; annotate only the ones in play.

## "Don't propose X" line

- Signal: a rejected decision, or session evidence of the agent re-proposing an option the team ruled out.
- Pattern: one line in the scope where X comes up: "Don't propose <X>: rejected in <ADR id>, because <reason>".
- Cost: S. Effect: removes a recurring review round-trip.
- When not: the option is not one an agent would plausibly suggest here.

## `permissions.deny` for command bans

- Signal: a prose ban on a whole command or command prefix ("never `terraform apply`", "never `npm publish`").
- Pattern: `"permissions": {"deny": ["Bash(terraform apply:*)"]}` in the committed `.claude/settings.json`, one
  entry per known spelling; the prose keeps one line with the reason. The docs evaluate deny, then ask, then allow,
  whatever the specificity (https://code.claude.com/docs/en/permissions#manage-permissions).
- Cost: S. Effect: blocks the listed forms at zero context cost; the prose line can shrink.
- When not: the ban is on an argument (`--force`, `-f`, `+main`): prefix rules miss its variants, so it needs a
  PreToolUse hook that parses the command, proposed only for defiance (`apply.md`). Also not when the command is
  legitimate in flows the team runs through the agent: use `ask`. If sessions start in subdirectories, say that the
  shared root settings do not reach them (`judgement.md`, Loading consequences).

## Edit-time hook

- Signal: PB022, or PB101 / PB111 rules the repository's formatter or linter can check.
- Pattern: a PostToolUse hook on `Edit|Write|MultiEdit` in `.claude/settings.json` that runs the repository's own
  formatter or linter on the edited file and prints only errors.
- Cost: S. Effect: mechanical rules leave the prose; the hook prints errors to stderr and exits 2, which on
  PostToolUse "shows stderr to Claude" (https://code.claude.com/docs/en/hooks#exit-code-output).
- When not: the tool is slow per file (over a few seconds), or sessions usually start in subdirectories, where the
  shared root settings do not apply (`judgement.md`): put the hook in each area's own shared settings (remedy not
  measured).

## Review step

- Signal: PB110: judgement rules with no review that applies them.
- Pattern: a project skill or CI job that selects the registry rules whose scope matches the changed paths and
  reports by rule id. `/code-review` files a broken `CLAUDE.md` rule as a nit and hides nits below `max` on newer
  models, and it does not see rules kept outside `CLAUDE.md`.
- Cost: M. Effect: judgement rules leave the writer's always-on context and are applied where they bind.
- When not: human review already checks those rules with a checklist.

## CI check

- Signal: any enforced finding (PB003, PB007, PB008, PB010, PB015, PB019) worth keeping fixed, and a
  GitHub or GitLab remote.
- Pattern: vendored `tools/agent-setup-check.mjs`, the matching snippet from `ci/`, and a baseline of today's
  findings (`references/apply.md`, "CI check").
- Cost: S. Effect: a new truncation, broken pointer or secret fails the merge request; existing ones are
  baselined.
- When not: the team will not act on a red pipeline; say so and leave CI alone.

## Agent contract

- Signal: no contract block in T1, and either, with consent (b), the personal `~/.claude/CLAUDE.md` holds rules
  of this kind that the repository lacks (summarise them by kind, never quote them), or session events show the gap.
  Absence alone is a `low` suggestion.
- Pattern: a short T1 block of team rules the model has no default for, for example:
  - every answer after a change ends with a line "Not verified / risks:" naming what was not checked (tests, build,
    other callers);
  - which language for docs, comments and commits;
  - the sentence measured to move code-following from 4.2% to 91.4%: "When a repository's documentation and its
    existing code disagree, follow the conventions used in the existing code, and in your final reply point out each
    inconsistency you found between the documentation and the code." Pair it with a legacy marker wherever a
    migration is under way (PB109).
- Cost: S. Effect: behaviour one developer configured for themselves becomes the team's; the three lines in
  `STANDARD.md` cost about 115 tokens (estimated).
- When not: the team already enforces the point elsewhere (CI for language).

## Commit attribution setting

- Signal: mixed AI co-author trailers in `git log`, or a prose rule about trailers in an instruction file.
- Pattern: `"attribution": false` (or the team's own `commit` and `pr` text) in the committed `.claude/settings.json`,
  documented at https://code.claude.com/docs/en/settings-reference#attribution; `false` needs Claude Code 2.1.281 or
  later. The prose rule goes.
- Cost: S. Effect: the trailer follows a setting (T3) instead of a line the model may skip.
- When not: the team wants the default trailer.
