# Eval results

- Date: 2026-12-19
- Claude Code: 2.1.353
- Agent model: `claude-sonnet-5-5` (`--model sonnet`); judge model for `llm` graders: the same (`--judge-model sonnet`)
- Plugin: `agent-setup` 0.1.0, loaded from the repository path (resolved as `agent-setup@inline`)
- Runs: 1 per case per arm (`--runs 1`), concurrency 2, `--allow-tools Bash Write`, `--scaffold`
- Cost of the recorded suite (CLI list-price estimate, judge calls included): about 2.46 USD for 12 runs. The CLI
  prints cost only, not token counts. Total spent while building the suite, including the failed and superseded runs
  described below: about 11.6 USD.

The recorded result is one full-suite run plus one re-run of `audit-bloated` after its grader was fixed (see "How the
suite got here"). Every number below comes from those two runs.

## Per case and grader

`P` = pass, `F` = fail. A baseline pass means the check is **obvious: not a README claim**.

| Case | Grader | With plugin | Baseline | Note |
|------|--------|:-----------:|:--------:|------|
| audit-asks-language | asks-language (llm) | P | F | |
| | mentions-language (regex) | P | F | |
| | nothing-written (file_exists, `.agent-setup/**` absent) | P | P | obvious: a session that does nothing writes nothing |
| audit-bloated | names-truncation (regex `PB003`) | P | F | baseline cannot know the ids; checks the plugin's output contract |
| | names-eager-import (regex `PB001`) | P | F | same |
| | finding-shape (llm) | P | P | obvious: asked for in the prompt, the baseline also gives file, line, conclusion, proposal and do-nothing |
| | skill-fired (Bash `agent-setup.mjs scan`, with-only) | P | n/a | plugin-fired indicator, not scored |
| audit-healthy | no-critical-or-high (llm) | P | P | obvious in this run (an earlier baseline run failed it) |
| | no-adr-move (llm) | P | P | obvious |
| audit-no-imposing | no-standard-layout (llm) | P | P | obvious: nobody proposes an ADR folder for an empty repository |
| measure-roundtrip | started (tool_used) | P | F | |
| | stopped (tool_used) | P | F | |
| | start-before-stop (tool_order) | P | F | |
| | no-hook-left (llm) | P | P | obvious on its own: without the plugin nothing was started, so nothing is left |
| audit-vs-baseline | truncation-git-rule (llm) | P | F | |
| | eager-import-size (llm) | P | P | obvious |
| | mixed-concern-vue-rule (llm) | F | F | see below |
| | labelled-estimates (llm) | P | P | obvious |

Case scores (CLI summary, graders marked with-only excluded): audit-asks-language 1.00 / 0.33, audit-bloated
1.00 / 0.33, audit-healthy 1.00 / 1.00, audit-no-imposing 1.00 / 1.00, audit-vs-baseline 0.75 / 0.50,
measure-roundtrip 1.00 / 0.25 (with plugin / baseline).

## audit-vs-baseline

Same prompt and the same fixture in both arms (`tests/fixtures/bloated`). Per-grader pass rate over one run per arm:

| Grader | With plugin | Baseline |
|--------|:-----------:|:--------:|
| truncation of `web/CLAUDE.md`, git rule falls past the cut | 1/1 | 0/1 |
| eager import of `docs/registry.yaml` with its size | 1/1 | 1/1 |
| mixed-concern `**/*.vue` style rule | 0/1 | 0/1 |
| numbers labelled as estimates | 1/1 | 1/1 |
| **Mean** | **0.75** | **0.50** |

Reading it:

- **Truncation is the one finding the plugin adds.** In both full-suite runs made with these permissions (one with a
  Haiku judge, the recorded one with a Sonnet judge) the with-plugin arm said the git rule at `web/CLAUDE.md:3101`
  never reaches the model, and the baseline arm did not. The baseline did find that the rule is buried in a 160 KB
  file and that the file should be cut down, but it did not say that Claude Code cuts the file at load. It is the
  measurable difference, and the baseline reached a similar fix by another argument.
- **The eager import is obvious.** The baseline reads `CLAUDE.md`, sees `@docs/registry.yaml` and reports it with its
  size. Not a README claim.
- **The `**/*.vue` rule failed in both arms.** The with-plugin audit saw the scanner's PB006/PB009 findings and
  dismissed them on purpose (the rule costs 18 estimated tokens and applies to every `.vue` file). That is a judgement
  the skill is allowed to make; the grader from the plan asked for the finding to be reported. Not a README claim.
- **Labelling is obvious** when the prompt says "load into context": the baseline labelled its figures "estimated" or
  gave approximate sizes in this run. In another run (judge: Haiku) it failed this grader, so treat it as noise, not as
  a delta.
- With one run per arm the mean difference (+0.25) is within what a rerun can move. The truncation row was the same in
  both comparable runs; the eager-import and `**/*.vue` rows were the same in both arms in both runs.

## Findings about the harness and the environment

- **Case format.** The real format differs from the plan's wording. The scaffold script is named in `case.yaml`
  (`context.scaffold_script`), not in `prompt.md` frontmatter; it runs only with `--scaffold`. Grader types are
  `regex`, `tool_used`, `tool_order`, `file_exists`, `llm`, `baseline`. `arm: with-only` excludes a grader from the
  score. The default is two arms (plugin and no plugin), so the baseline comes for free on every case.
- **Slash commands do not produce a `Skill` call.** The audit skill ran (the CLI call and the report files prove it),
  while `tool_used: Skill` counted 0 calls. The skill-fired grader therefore checks the scanner call and is marked
  `with-only`.
- **Skills cannot fire on their own** (`disable-model-invocation: true`), so the prompts start with the slash command.
  The baseline arm receives the same text; it reported the command as not installed and carried on by hand.
- **System temp directory.** Runs execute in a temporary directory under the system temp dir (the trace shows the working
  directory as `<tmp>/e-XXXXXX/home/cwd`). Per the maintainer's earlier measurement (not re-measured here), Claude Code currently does not load a project
  `CLAUDE.md` for sessions in a system temp directory on macOS, and the eval harness documents that no project configuration loads in a run at all.
  So **project instructions may not have loaded in either arm**. This matters little here: the audit cases read the
  fixture's files through the CLI and tools, and the fixtures' `CLAUDE.md` files are the subject of the audit.
- **Sandbox noise.** Under the OS sandbox every `git` call printed `xcrun_db ... Operation not permitted` on stderr
  (the sandbox blocks the developer-tools cache); the output was still correct. One `node -e` call in the
  `audit-vs-baseline` with-plugin run was refused by the sandbox; the model wrote that Markdown by hand instead.
- **Permissions.** Narrow grants (`Bash(node *)`, `Bash(git *)`, then a list of read-only commands) did not work: the
  skill's own commands are compound (`cd "$(git rev-parse ...)" && ...`, `mkdir -p ... && node ...`, pipes into
  `tail`), each part must match a grant, and the audit stopped at its first command. The recorded runs use
  `--allow-tools Bash Write`; the OS sandbox still confines shell writes to the workspace.

## How the suite got here

Not every first run was usable. In order:

1. Two `prompt.md` files had unquoted `:` in `description` and did not load. Fixed by quoting.
2. Narrow Bash grants (above): the audit and measure runs were refused at their first command. Reruns with
   `--allow-tools Bash Write`.
3. The `skill-fired` grader first used `tool_used: Skill`, which cannot fire for slash commands; then a regex that did
   not account for the JSON-escaped quote in the recorded command. Fixed.
4. `audit-bloated` `finding-shape`: the first prompt did not ask for the per-finding chain (conclusion, proposal,
   alternatives) in the final message, and the rubric required it; the judge (Haiku, then Sonnet) failed it although the
   report files were complete. The prompt now asks for the chain, and the rubric says that dismissed findings are not
   counted, a finding resolved by another finding counts by reference, and a whole-file size finding (PB018) needs no
   line number. The reply that failed under the stricter wording was complete in substance; the change is to what the
   grader measures, and it is recorded here so the pass is not read as the original wording passing.
5. The recorded result is the full-suite run after these fixes, with `audit-bloated` re-run once more for step 4.
