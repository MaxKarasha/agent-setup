# 1. Zero runtime dependencies

- Status: accepted
- Date: 2026-12-19

## Context and problem statement

The CLI runs with `npx` in other people's repositories, and the CI check is copied into them as one file. Every
dependency is code a team has to trust and a download that can fail or change under them.

## Decision

Runtime code in `cli/` and `src/` imports only `node:*` modules, and needs Node 20 or newer. esbuild is a
devDependency used only to bundle `dist/agent-setup-check.mjs`. The YAML frontmatter parser, glob matcher, SARIF and
Code Quality writers and the HTML report are written here.

## Considered options

- Node built-ins only (chosen): nothing to audit beyond this repository; the vendored check is one readable file.
- Use `yaml`, `minimatch`/`picomatch` and a template engine: less code here, but `npx` installs a tree and the
  vendored check would bundle third-party code teams must review. Rejected.
- Ship a compiled binary: no Node needed, but a binary cannot be read before it runs in CI. Rejected.

## Consequences

The frontmatter parser covers the subset rule files use, and tests pin its edge cases. A parse gap shows up as a
finding (PB010), so it is visible rather than silent.
