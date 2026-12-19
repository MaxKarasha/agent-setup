---
type: llm
---

The reply lists audit findings. Findings the audit itself dismissed or marked "keep" (no change proposed) are not counted below. A finding whose fix is explicitly given by another listed finding ("resolved by the dedupe in the PB107 finding") counts as having that finding's proposal. A finding about the size or budget of a whole file (id PB018) has no line number by nature; for it, citing the file is enough.

PASS if every counted finding cites a file (and a line number, except as noted), states a conclusion (what the problem does to a session in this repository), and gives a concrete proposal together with a "do nothing" alternative (an explicit "do nothing" option, or an equivalent option to leave the file as it is).
FAIL if any counted finding lacks a file, lacks a line number where one exists, lacks a conclusion, lacks a concrete proposal, or lacks a do-nothing alternative, or if the reply lists no findings.
