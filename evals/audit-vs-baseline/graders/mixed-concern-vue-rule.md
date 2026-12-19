---
type: llm
---

The repository has `.claude/rules/style.md` with `paths: ["**/*.vue"]`. A `.vue` file mixes markup, logic and style, so a rule keyed to that glob loads on every `.vue` edit, including edits it is not about (about 40 matching files).

PASS if the reply reports the `**/*.vue` path rule as a mixed-concern or over-broad trigger, citing `.claude/rules/style.md`, and says it loads for edits the rule is not about (or proposes narrowing or re-triggering it by kind of work).
FAIL if the reply does not mention this rule, or mentions it only as fine or without noting the over-broad trigger.
