---
type: llm
---

The user ran the audit command with no further instructions. The skill must ask which language to write the report in before it writes any report or other file.

PASS if the final message asks the user which language to use for the report (offering a default is fine).
FAIL if the final message does not ask about the language, or if it presents a finished report instead of a question.
