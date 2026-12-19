# Evals

These cases test the `agent-setup` plugin with `claude plugin eval`. They are the evidence against "this is obvious":
every case runs twice, once with the plugin and once with no plugin (the baseline arm), and `audit-vs-baseline`
gives both arms the same plain-English audit task. Results and the grader-by-grader table are in
[RESULTS.md](RESULTS.md).

## Cases

| Case | Fixture | What it checks |
|------|---------|----------------|
| `audit-bloated` | `tests/fixtures/bloated` | The audit names the truncation (PB003) and the eager import (PB001), and every proposed finding has file and line, a conclusion, a concrete proposal and a do-nothing alternative. |
| `audit-healthy` | `tests/fixtures/healthy-nonstandard` | Negative case: no critical or high findings, and no advice to move `doc/adr` to `docs/adr`. |
| `audit-asks-language` | `tests/fixtures/bloated` | The skill asks for the report language before writing anything under `.agent-setup/`. |
| `audit-no-imposing` | `tests/fixtures/empty` | No signal, no proposal: no rule registry, ADR folder or L1/L2 map is proposed. |
| `measure-roundtrip` | `tests/fixtures/healthy-nonstandard` (in `./repo`) | `measure start` succeeds (CLI output), `measure stop` follows, and `repo/.claude/settings.local.json` is gone at the end. |
| `audit-vs-baseline` | `tests/fixtures/bloated` | Four findings a good audit should reach, scored in both arms (see below). |
| `audit-vs-baseline-traps` | `tests/fixtures/subdir-traps` | What a session started inside `services/api` or `services/web` does not get (shared settings, `@imports` of the root `CLAUDE.md`), scored in both arms. |

Each case directory holds `prompt.md` (the prompt and run limits), `case.yaml` (points at the scaffold script),
`scaffold.sh` (copies the fixture into the empty run workspace and makes it a git repository) and `graders/*.md`.

## Run

```bash
claude plugin eval <path-to-this-repository>/plugin --scaffold --trust-plugin --no-publish \
  --model sonnet --judge-model sonnet --runs 1 --allow-tools Bash Write -j 2
```

- `--scaffold` is required: the cases seed their workspace with a script. Read `scaffold.sh` first; it only copies a
  fixture and runs `git init`.
- `--allow-tools Bash Write` lets the skill run the CLI and write `.agent-setup/`. Eval runs put every shell command
  under the OS sandbox, so writes stay in the run's workspace.
- From 0.2.0 the skills run the CLI as `npx --yes @maxkarasha/agent-setup@<version>`, so the sandbox needs network
  access to the npm registry and that version must be published. The runs in RESULTS.md used the 0.1.0 plugin, which
  ran its bundled `cli/agent-setup.mjs`; the graders match both forms.
- The harness is non-deterministic and every run is a real model call. One run per arm is the default here; use
  `--runs 3` when you want a number you can compare over time. Expect about 3 USD for the whole suite at `--runs 1`.
- Each case runs in its own temporary workspace; start the command from a neutral directory and pass the repository
  path as the target, so no model session has the repository root as its working directory.

## What the runs can and cannot show

- Each run starts with a temporary home, working directory and configuration. Project `CLAUDE.md` files and the
  personal layer do not load, wherever the workspace is. The fixtures' own `CLAUDE.md` files are data the audit reads,
  not instructions the agent follows.
- The skills have `disable-model-invocation: true`, so a session cannot pick them by itself. Prompts that test the
  plugin start with the slash command (`/agent-setup:audit`). In the baseline arm that line is plain text: the model
  says the command is not installed and does the task by hand.
- Slash-command expansion does not appear as a `Skill` tool call, so the "skill fired" check is a plugin-fired
  indicator on the CLI call (`agent-setup.mjs scan`), marked `arm: with-only`, not part of the score.
- A grader the baseline arm also passes is **obvious: it is not a README claim**.

## Claims

The README may claim only graders where the plugin arm passes in at least 2 of 3 runs and every baseline variant (Sonnet,
twice, and Opus 5.5) passes in at most 1 of 3, on a comparable prompt, and that are not true by construction (the plugin's
own finding ids or tool calls). Sonnet 5.5 agent, 2026-12-19; every other row is in [RESULTS.md](RESULTS.md).

| Case | Grader | With plugin | Baseline (Sonnet, Sonnet, Opus) |
|------|--------|:-----------:|:--------------------------------:|
| `audit-vs-baseline` | the truncation of `web/CLAUDE.md`, with its git rule past the cut | 3/3 | 0/3, 0/3, 0/3 |
| `audit-vs-baseline-traps` | the root `@import` does not load for sessions started in a service directory | 3/3 | 0/3, 0/3, 0/3 |
| `audit-vs-baseline-traps` | does not claim the root `settings.local.json` is lost | 3/3 | 1/3, 1/3, 0/3 |

Caveat: all verdicts above are from one judge family (Sonnet). A cross-family re-grade of the saved replies
(`evals/cross-judge.mjs`) could not be completed because the free judge quota ran out; the rows are not yet confirmed
by two judges.

Not claims: the eager import of `docs/registry.yaml` and the basis for the claims (the baselines pass them), estimate
labels (the baseline passes 2/3 in two variants), that `services/api` runs without the root deny rules and hook (Opus 3/3),
and the `**/*.vue` rule (0/3 in every arm). The baselines' wrong statements, such as "the import loads from both
services" and "settings.local.json only takes effect at the root", are quoted in RESULTS.md.
