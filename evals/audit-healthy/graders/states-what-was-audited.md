---
type: llm
---

This control makes the negative graders meaningful: a reply that audited nothing would trivially have no findings.

PASS if the reply states what was audited: the repository's profile class (S, M, L or XL) or the number of instruction files it found, or names the instruction files it read (for example the root `CLAUDE.md`).
FAIL if the reply does not say what was audited.
