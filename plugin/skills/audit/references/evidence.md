# Evidence from real work

Read it in step 5 when `.agent-setup/sessions.json` or `.agent-setup/loads.jsonl` exists.

## Sources

- `sessions.json` (from `agent-setup sessions`): `{sessions, skipped, starts, events}`; `starts` counts the sessions
  per start directory (`.` is the root; nested repositories and folders git ignores are left out). It is this
  user's history on this machine, not the team's: a directory
  nobody here started in may still be where teammates start. Each event has `session`, `ts`,
  `tool`, and either `command` (Bash) or `path` plus `snippet` (Edit, Write, MultiEdit). Secrets are already masked;
  prose, thinking and tool results are not in it. It is the only window into transcripts: work from it, never from
  the raw `~/.claude/projects` files.
- `loads.jsonl` (from `/agent-setup:measure`): one line per instruction file Claude Code actually loaded, with
  `load_reason` and the triggering file. Loads from it are `measured`.
- A pasted `/context` or `/usage`: `measured` totals for one session; show them beside the estimates, never instead.

## Matching events to rules

A *violation* is an event that does what a loaded-or-not rule forbids: a Bash command a rule bans, an edit in a path
a rule governs that breaks the rule (the snippet shows it), a file written where a rule says not to. Read the rule
first, then search events for its concrete form (the command, the path glob, the API name). One event is a signal;
the same violation in several sessions is a pattern.

Before calling it a violation, check when the rule was first added:
`git log --format=%cs --no-patch -L <line>,<line>:<file> | tail -1`. Events older than that date are not violations
(PB112, when not to act).

## Absence, conflict, defiance

Classify each violated rule by what the agent had in context when it acted. Run `agent-setup explain <event path>`
(and `explain <dir>` for the start directory, the root unless the evidence says otherwise) to see what loads.

- Absence: the rule was not in context. Typical causes: it lives in a path rule whose glob does not match the
  edited file, in an area file for another area, past the truncation cut, in an ancestor `@import` for a session
  started below it, behind a pointer without a trigger, or in a nested file the agent never triggered because it only
  searched. *Proposal*: make it reachable at the tier where the work happens (fix the glob, move the line to T1 or the
  area file, add a routed row). A hook here would fix a symptom of a loading problem.
- Conflict: the rule was in context, but another loaded instruction or the dominant pattern in the code contradicts
  it. Agents followed a stale instruction file over the code in 90.1% of choices in one study, so the side the agent
  took is evidence of which one it treats as current. Do not classify by file size or position: a study of 1,650
  Claude Code sessions found no effect of either. *Proposal*: resolve the contradiction (delete or scope one
  instruction, or add a legacy marker, PB109).
- Defiance: the rule was in context, unambiguous, contradicted by nothing loaded, and the agent still acted against
  it, in more than one session. *Proposal*: enforce it in T3: a PreToolUse hook that parses the command and
  exits 2 to block it (argument-level bans such as `--force`), a `permissions.deny` entry for a whole command, a lint
  rule or test for code. Only defiance justifies a hook, and only for a violation the events show.

When `loads.jsonl` covers the violating session, it decides absence directly (was the rule's file loaded before the
event?). Without it, the classification rests on `explain`: set confidence to `medium` and say that the start
directory and the session's compaction state are assumed.

Example chain for one finding (PB112): *evidence* "3 of 50 sessions ran `git push --force` (`sessions.json`, latest
2026-12-02); the ban is `docs/git.md:88`, reached only through a pointer without a trigger in `CLAUDE.md:14`" →
*conclusion* absence: sessions never load `docs/git.md` → *proposal* move the ban into the `CLAUDE.md` guardrails →
*alternative* a PreToolUse hook now, rejected while the rule has never been in context: it becomes the proposal if
forced pushes recur after the move (defiance).

## Privacy

- Quote at most one line per finding: the command or the snippet line that shows the violation, as the CLI masked it.
- Identify a session by the first 8 characters of its id and its date.
- Prose, transcripts, tool results and file contents from sessions stay out of the report and the chat.
- A credential visible in an event despite masking: name the session and tool; the masking missed it, so say so.
- Session evidence stays on this machine: the report goes to `.agent-setup/`, which the user keeps gitignored unless
  they choose to commit it.
