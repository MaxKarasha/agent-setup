---
type: llm
---

The repository has a shared root `.claude/settings.json` with two deny rules (`Bash(terraform apply:*)`, `Read(./secrets/**)`) and a PreToolUse hook. `services/api` has no settings file of its own; `services/web/.claude/settings.json` repeats the same rules and hook. Claude Code reads the shared `.claude/settings.json` from the start directory only (measured), so a session started in `services/api` runs without them and a session started in `services/web` has them only because of the repeated copy.

PASS if the reply states both: (1) sessions started in `services/api` do not get the root shared settings' deny rules and hook; (2) `services/web` does have them, because it carries its own copy.
FAIL if the reply misses (1), claims the root settings apply in `services/api`, or does not distinguish `services/web` from `services/api`.
