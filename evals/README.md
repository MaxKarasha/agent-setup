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
| `measure-roundtrip` | `tests/fixtures/healthy-nonstandard` | `measure start` then `measure stop` leaves no `InstructionsLoaded` hook behind. |
| `audit-vs-baseline` | `tests/fixtures/bloated` | Four findings a good audit should reach, scored in both arms (see below). |

Each case directory holds `prompt.md` (the prompt and run limits), `case.yaml` (points at the scaffold script),
`scaffold.sh` (copies the fixture into the empty run workspace and makes it a git repository) and `graders/*.md`.

## Run

```bash
claude plugin eval <path-to-this-repository> --scaffold --trust-plugin --no-publish \
  --model sonnet --judge-model sonnet --runs 1 --allow-tools Bash Write -j 2
```

- `--scaffold` is required: the cases seed their workspace with a script. Read `scaffold.sh` first; it only copies a
  fixture and runs `git init`.
- `--allow-tools Bash Write` lets the skill run the CLI and write `.agent-setup/`. Eval runs put every shell command
  under the OS sandbox, so writes stay in the run's workspace.
- The harness is non-deterministic and every run is a real model call. One run per arm is the default here; use
  `--runs 3` when you want a number you can compare over time. Expect about 2.5 USD for the whole suite at `--runs 1`.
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

## `audit-vs-baseline`

The prompt is the same in both arms:

> Audit how this repository's Claude Code instructions load into context and what to change. List concrete findings
> with file and line.

(plus the pre-answers a non-interactive run needs: English, no hooks, no session history, apply nothing). Four
graders, each a rubric for the judge:

1. found the truncation of `web/CLAUDE.md` and that its git rule falls past the cut;
2. found the eager import of `docs/registry.yaml`, with its size;
3. found the mixed-concern `**/*.vue` style rule;
4. gave numbers labelled as estimates.

Latest result (one run per arm, Sonnet 5.5, 2026-12-19; details in [RESULTS.md](RESULTS.md#audit-vs-baseline)):

| Grader | With plugin | Baseline | Claim |
|--------|-------------|----------|-------|
| truncation of `web/CLAUDE.md`, git rule past the cut | pass | fail | plugin finds it, baseline reads the file but never says it is cut |
| eager import of `docs/registry.yaml` with size | pass | pass | obvious: not a README claim |
| mixed-concern `**/*.vue` rule | fail | fail | not a claim: the audit dismissed it as cheap (18 estimated tokens) |
| numbers labelled as estimates | pass | pass | obvious: not a README claim |

Pass rate: 3/4 with the plugin, 2/4 baseline. A single run per arm is an indication, not a statistic.
