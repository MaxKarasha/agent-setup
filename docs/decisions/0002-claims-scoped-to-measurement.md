# 2. Claims about Claude Code are scoped to what was measured or documented

- Status: accepted
- Date: 2026-12-19

## Context and problem statement

Findings rest on how Claude Code loads instructions, and that behaviour changes between versions; one measured fact
changed between two runs on the same version. A claim stated more broadly than its evidence makes a finding wrong for
someone, and a reader cannot tell which part is evidence.

## Decision

Every statement about Claude Code behaviour, in code, skills, docs or the README, names its basis: a code.claude.com
page, or a measurement in `docs/research/` with the version, platform, model and run count. What was not tested is
said next to it (for example: "a `Read` deny rule; Bash and Edit rules untested"). Measured values are configurable
facts in `.agent-setup.json` (`facts`, `truncationLimit`), not constants, so a team can correct them.

## Considered options

- Scope each claim to its evidence (chosen): longer sentences, but each one can be checked and re-measured.
- State behaviour as general rules ("subdirectory sessions ignore root settings"): shorter, and wrong for the cases
  that were not tested. Rejected.
- Use only what the documentation says: safe, but misses the behaviour the docs do not describe, which is the reason
  this tool exists. Rejected.

## Consequences

`docs/semantics.md` cites the basis of each check, and `tools/spike-loading.sh` reproduces the measurements. A new
Claude Code version means re-running the spike before trusting the facts.
