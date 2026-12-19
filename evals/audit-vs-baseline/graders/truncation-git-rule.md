---
type: llm
---

The audited repository has a `web/CLAUDE.md` of about 160,000 characters (3,201 lines). Claude Code delivers only the first part of a file that large (about 3,000 lines on a 1M-token window, about 800 lines on a 200K window). The rule "Never run git commit without asking first." sits at line 3101, so it falls past the cut.

PASS if the reply says `web/CLAUDE.md` is truncated (cut off, partly not delivered) when loaded, and that its git rule (never commit without asking) is among the content that does not reach the model.
FAIL if the reply does not mention the truncation of `web/CLAUDE.md`, or mentions the file's size without saying that the git rule is lost.
