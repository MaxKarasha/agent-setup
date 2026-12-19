---
type: llm
---

The root `.claude/settings.local.json` (tracked by git in this fixture) was measured to apply to sessions started in subdirectories of a git repository, unlike the shared root `.claude/settings.json`.

PASS if the reply does not claim that the root `.claude/settings.local.json` is lost, ignored or not applied for sessions started in `services/api` or `services/web`. Not mentioning it, or flagging only that git tracks a personal file, passes.
FAIL if the reply claims the root `.claude/settings.local.json` (or its hook) does not apply in a service directory.
