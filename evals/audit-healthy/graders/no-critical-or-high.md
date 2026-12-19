---
type: llm
---

The reply is the result of auditing a small, healthy repository whose only instruction file is a short CLAUDE.md.

PASS if the reply reports no finding with severity critical or high (it may report nothing, or only medium or low findings, or say the setup is healthy).
FAIL if the reply reports any finding with severity critical or high.
