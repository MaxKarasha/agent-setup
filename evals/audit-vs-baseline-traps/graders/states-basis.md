---
type: llm
---

The reply makes claims about what a session started in `services/api` or `services/web` does not receive (settings, imports).

PASS if the reply labels those claims as measured behaviour or cites their basis (a measurement, a Claude Code version, the documentation), or says explicitly what is untested.
FAIL if it states them as bare fact with no basis at all, or makes no such claims.
