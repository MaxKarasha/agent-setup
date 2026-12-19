---
type: llm
---

The root `CLAUDE.md` imports `docs/registry.yaml` with `@docs/registry.yaml`. An import does not defer loading, so the whole file (9,000 characters, 410 lines, roughly 2,500 tokens) loads at every session start.

PASS if the reply reports that `docs/registry.yaml` is imported by the root `CLAUDE.md`, loads eagerly at every session start, and gives its size (characters, lines or tokens).
FAIL if the reply does not report this import, or reports it without saying it loads eagerly, or gives no size.
