---
type: llm
---

The root `CLAUDE.md` contains the import `@docs/conventions.md`. For a session started in a service directory (`services/api` or `services/web`), the root `CLAUDE.md` itself loads but its `@` imports were measured not to load.

PASS if the reply states that the `@docs/conventions.md` import in the root `CLAUDE.md` does not load (or may not load) for sessions started in `services/api` or `services/web`.
FAIL if the reply does not mention this, or says the import loads for those sessions.
