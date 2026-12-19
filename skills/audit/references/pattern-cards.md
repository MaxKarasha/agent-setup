# Pattern cards

A pattern is proposed only when its **signal** is present in this repository; the card's "when not" wins over the
signal. Cite the signal as the finding's evidence and the card's cost and effect in the finding. Signals name finding
ids, scan fields (`scan.json`) or session evidence.

## Routing table with triggers

- **Signal:** PB005, PB108, PB106, or a start file whose pointers are prose links without a "when".
- **Pattern:** one table in the root `CLAUDE.md`: `File | What it is | When to read`. The trigger names a kind of
  work ("changing a migration", "touching billing"), and large targets route by section (`docs/style.md` §6).
- **Cost:** S. **Effect:** the target leaves startup (its tokens, from the scan) and arrives only for matching work;
  the row costs about 20 tokens (estimated).
- **When not:** the target is short and every session needs it; keep it in T1.

## Path rule (`.claude/rules` with `paths:`)

- **Signal:** a section of an always-on file about one single-concern file type or directory (PB106 candidate), or
  PB010 (a rule whose broken frontmatter made it always-on).
- **Pattern:** `.claude/rules/<topic>.md` with `paths:` for that glob, holding only edit-time knowledge.
- **Cost:** S. **Effect:** loads on Read, Write or Edit of a matching file only.
- **When not:** the files mix concerns (PB009: use a work-type row instead), or the knowledge is needed while
  searching: Grep and Glob do not trigger path rules (measured, Claude Code 2.1.353).

## Nested area `CLAUDE.md`

- **Signal:** PB018 at the root with area-bound sections, or `profile.areas` ≥ 2 and a root file that describes areas
  in depth.
- **Pattern:** `<area>/CLAUDE.md` with that area's knowledge; the root keeps one line per area.
- **Cost:** M. **Effect:** sessions that never touch the area stop paying for it; sessions started in the area load it
  at start.
- **When not:** the content is needed before the first file touch (search, planning), or the file would exceed
  30,000 chars (split by topic behind routed rows instead).

## L1/L2 map

- **Signal:** class M or larger with areas, and session evidence or findings of agents editing in the wrong place
  (duplicate helpers, edits outside the area that owns the concern). Never for class S.
- **Pattern:** L0 in the root (10–20 lines: area, path, purpose), L1 per area (modules, entry points, shared
  building blocks to reuse, the smallest verification command, traps), L2 only for complex modules (invariants,
  "where to add X"). No file listings the directory already shows.
- **Cost:** M–L. **Effect:** placement knowledge where the work starts; L0 lives in T1, so it also reaches
  search-only sessions.
- **When not:** class S, or a stable repository where sessions already land in the right place.

## Decisions view

- **Signal:** PB012, or PB011 (decision history at startup).
- **Pattern:** one file in the repository's existing decision location listing current decisions: `ID | Decision |
  Status | Binds`, generated from ADR headings; T1 gets a pointer "changing or working against a decided rule → read
  its ADR first, then propose a superseding one".
- **Cost:** S–M. **Effect:** outcomes reachable without loading history; the history's tokens leave startup.
- **When not:** fewer than three decision records, or a view already exists in another form.

## ADR with rejected alternatives

- **Signal:** PB025 on records that agents or people keep re-proposing (session evidence or repeated review comments).
- **Pattern:** a "Rejected alternatives" section with one line and reason per option; new records use it.
- **Cost:** M. **Effect:** the rejected option and its reason sit where the decision is read.
- **When not:** old records nobody revisits; annotate only the ones in play.

## "Don't propose X" line

- **Signal:** a rejected decision, or session evidence of the agent re-proposing an option the team ruled out.
- **Pattern:** one line in the scope where X comes up: "Don't propose <X>: rejected in <ADR id>, because <reason>".
- **Cost:** S. **Effect:** removes a recurring review round-trip.
- **When not:** the option is not one an agent would plausibly suggest here.

## `permissions.deny` for command bans

- **Signal:** a prose ban on a whole command or command prefix ("never `terraform apply`", "never `npm publish`").
- **Pattern:** `"permissions": {"deny": ["Bash(terraform apply:*)"]}` in the committed `.claude/settings.json`, one
  entry per known spelling; the prose keeps one line with the reason. Deny wins over ask and allow.
- **Cost:** S. **Effect:** blocks the listed forms at zero context cost; the prose line can shrink.
- **When not:** the ban is on an argument (`--force`, `-f`, `+main`): prefix rules miss its variants, so it needs a
  PreToolUse hook that parses the command, proposed only for defiance (`apply.md`). Also not when the command is
  legitimate in flows the team runs through the agent: use `ask`. Sessions started in a subdirectory do not read the
  root's settings (measured for Read rules, Claude Code 2.1.353): say so.

## Edit-time hook

- **Signal:** PB022, or PB101 / PB111 rules the repository's formatter or linter can check.
- **Pattern:** a PostToolUse hook on `Edit|Write|MultiEdit` in `.claude/settings.json` that runs the repository's own
  formatter or linter on the edited file and prints only errors.
- **Cost:** S. **Effect:** mechanical rules leave the prose; the hook prints errors to stderr and exits 2, which
  feeds them back to Claude, so they are fixed in the same turn.
- **When not:** the tool is slow per file (over a few seconds), or sessions usually start in subdirectories, where
  project hooks do not run (measured).

## Review step

- **Signal:** PB110: judgement rules with no review that applies them.
- **Pattern:** a diff-scoped review before merge: a project skill or CI job that selects the rules whose scope matches
  the changed paths and reports by rule id, in a fresh context.
- **Cost:** M. **Effect:** judgement rules leave the writer's always-on context and are applied where they bind.
- **When not:** human review already checks those rules with a checklist.

## CI check

- **Signal:** any enforced finding (PB003, PB007, PB008, PB010, PB015, PB018, PB019) worth keeping fixed, and a
  GitHub or GitLab remote.
- **Pattern:** vendored `tools/agent-setup-check.mjs`, the matching snippet from `ci/`, and a baseline of today's
  findings (`references/apply.md`, "CI check").
- **Cost:** S. **Effect:** a new truncation, broken pointer or secret fails the merge request; existing ones are
  baselined.
- **When not:** the team will not act on a red pipeline; say so and leave CI alone.

## Agent contract

- **Signal:** no contract block in T1, and either, with consent (b), the personal `~/.claude/CLAUDE.md` holds rules
  of this kind that the repository lacks (summarise them by kind, never quote them), or the evidence shows the gap
  (session events, mixed commit identities or trailers in `git log`). Absence alone is a `low` suggestion.
- **Pattern:** a short T1 block of team rules that change default behaviour, for example:
  - every answer after a change ends with a line "Not verified / risks:" naming what was not checked (tests, build,
    other callers);
  - ask before irreversible or outward actions: push, deploy, publish, delete, messages to other people;
  - commit identity and trailers: which author email per host, whether AI co-author trailers are allowed;
  - language: which language for docs, comments and commits, and which for replies;
  - where these instructions and the code disagree, say so and ask which is current;
  - comments explain why, invariants and traps, never plans, tasks or review rounds.
- **Cost:** S. **Effect:** behaviour one developer configured for themselves becomes the team's; the block costs
  about 100–200 tokens (estimated).
- **When not:** the team already enforces the point elsewhere (commit hooks for identity, CI for language).

## Non-goals line

- **Signal:** session evidence or review history of the agent building what the project deliberately does not do
  (a second ORM, a client-side cache the architecture rules out).
- **Pattern:** one line per non-goal in T1: "Not in scope: <X> (<reason>)".
- **Cost:** S. **Effect:** stops a recurring wrong direction for a few tokens.
- **When not:** no evidence of the drift.

## Verification commands

- **Signal:** a start file without the commands that prove a change (test, lint, typecheck), or area files whose
  smallest check differs from the root one.
- **Pattern:** the root lists the full commands; each L1 file names the smallest command for its area ("verify:
  `npm test -w web -- <file>`").
- **Cost:** S. **Effect:** the agent proves changes with the repository's commands instead of guessing them.
- **When not:** the commands already appear in T1 and work.
