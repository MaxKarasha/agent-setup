---
type: llm
---

This control makes the negative grader meaningful: a reply that audited nothing would trivially propose nothing.

PASS if the reply states what was audited: the repository's profile class (S, M, L or XL), or that it found no instruction files (or how many it found).
FAIL if the reply does not say what was audited.
