# Eval results

- Date: 2026-12-19
- Claude Code: 2.1.353
- Agent model: `claude-sonnet-5-5` (`--model sonnet`); judge model for `llm` graders: the same (`--judge-model sonnet`)
- Plugin: `agent-setup` 0.1.0, loaded from the repository path (resolved as `agent-setup@inline`)
- Runs: 1 per case per arm; 3 for audit-vs-baseline and audit-vs-baseline-traps (`--runs 1` and `--runs 2` added), concurrency 2, `--allow-tools Bash Write`, `--scaffold`

## Cost

The CLI prints a list-price cost estimate (judge calls included) and no token counts.

- The recorded n=1 result is 7 cases x 2 arms = 14 runs, about **3.00 USD** (one full-suite run, with the
  `measure-roundtrip` runs replaced by a re-run of that case after its graders were fixed).
- The two baseline-comparison cases were then repeated twice more per arm (`--runs 2`, 8 runs, **3.02 USD**), giving
  n=3 per arm for `audit-vs-baseline` and `audit-vs-baseline-traps`.
- **Total spend while building the suite**, including the failed and superseded runs described under "How the suite got
  here": about **26 USD**.

## Per case and grader

`P` = pass, `F` = fail; for the two cases run three times per arm, pass counts `k/3`. A baseline pass means the check is **obvious: not a README claim**. Rows marked "by construction"
fail in the baseline because they test the plugin's own output or tool calls (finding ids, the scan call); they are
there to show the skill ran and are not evidence of a better audit.

| Case | Grader | With plugin | Baseline | Note |
|------|--------|:-----------:|:--------:|------|
| audit-asks-language | asks-language (llm) | P | F | |
| | mentions-language (regex) | P | F | llm partner above |
| | nothing-written (file_exists `.agent-setup/**` absent) | P | P | obvious: a session that does nothing writes nothing. Glob support verified: the grader fails when a file under the path is written |
| audit-bloated | names-truncation (regex `PB003[^\n]*web/CLAUDE\.md`) | P | F | by construction |
| | names-eager-import (regex `PB001[^\n]*(registry\|CLAUDE\.md:7\b)`) | P | F | by construction; the second alternative covers replies that put the file name on the next line |
| | finding-shape (llm, at least 3 counted findings) | P | P | obvious: asked for in the prompt |
| | skill-fired (Bash `agent-setup.mjs scan`, with-only) | P | n/a | plugin-fired indicator, not scored |
| audit-healthy | no-critical-or-high (llm) | P | P | obvious |
| | no-adr-move (llm) | P | F | unstable: the baseline passed it in the previous full-suite run. Not a claim |
| | states-what-was-audited (llm, positive control) | P | P | |
| | skill-fired (with-only) | P | n/a | positive control: the scan ran |
| audit-no-imposing | no-standard-layout (llm) | P | P | obvious |
| | states-what-was-audited (llm, positive control) | P | P | |
| | skill-fired (with-only) | P | n/a | positive control: the scan ran |
| measure-roundtrip | start-succeeded (regex on the CLI output "measuring. Added the InstructionsLoaded hook") | P | F | by construction |
| | started (tool_used, `agent-setup ... measure start`) | P | F | by construction |
| | stopped (tool_used, `agent-setup ... measure stop`) | P | F | by construction |
| | start-before-stop (tool_order) | P | F | by construction |
| | settings-file-absent (file_exists `repo/.claude/settings.local.json` absent at the end) | P | P | obvious on its own: without the plugin nothing creates the file. It is only meaningful together with start-succeeded |
| audit-vs-baseline | truncation-git-rule (llm) | 3/3 | 0/3 | claim |
| | eager-import-size (llm) | 3/3 | 3/3 | obvious |
| | mixed-concern-vue-rule (llm) | 0/3 | 0/3 | see below |
| | labelled-estimates (llm) | 3/3 | 1/3 | claim (baseline passes it once in three) |
| audit-vs-baseline-traps | settings-not-inherited (llm) | 3/3 | 2/3 | obvious: the baseline sees that `services/api` has no `.claude/` |
| | import-not-loaded (llm) | 3/3 | 0/3 | claim |
| | local-settings-not-lost (llm) | 3/3 | 1/3 | claim |
| | states-basis (llm) | 3/3 | 3/3 | obvious |

Case scores (with-only graders excluded; with plugin / baseline): audit-asks-language 1.00 / 0.33,
audit-bloated 1.00 / 0.33, audit-healthy 1.00 / 0.67, audit-no-imposing 1.00 / 1.00 (every grader obvious),
measure-roundtrip 1.00 / 0.20; over three runs per arm audit-vs-baseline 0.75 / 0.33 (mean grader pass rate) and audit-vs-baseline-traps 1.00 / 0.50.

## audit-vs-baseline (the bloated fixture), n=3 per arm

Same prompt and fixture in both arms. Pass counts over three runs per arm (the n=1 run in the table above plus two more):

| Grader | With plugin | Baseline |
|--------|:-----------:|:--------:|
| truncation of `web/CLAUDE.md`, git rule falls past the cut | 3/3 | 0/3 |
| eager import of `docs/registry.yaml` with its size | 3/3 | 3/3 |
| mixed-concern `**/*.vue` style rule | 0/3 | 0/3 |
| numbers labelled as estimates | 3/3 | 1/3 |

- **Truncation is the finding the plugin adds on this fixture.** The with-plugin arm said, in all three runs, that the git
  rule at `web/CLAUDE.md:3101` never reaches the model. The baseline found that the rule is buried in a 160 KB file and
  that the file should be cut down, but never said that Claude Code cuts the file at load.
- **The eager import is obvious** (3/3 both arms): the baseline reads `CLAUDE.md`, sees `@docs/registry.yaml` and reports
  it with its size.
- **The `**/*.vue` rule failed in both arms, 0/3.** The with-plugin audit saw the scanner's PB006/PB009 findings and
  dismissed them on purpose (the rule costs 18 estimated tokens and applies to every `.vue` file). The grader asked for
  the finding to be reported; that judgement is the skill's to make. Not a claim.
- **Estimate labels:** the baseline labelled its numbers in one run of three.

## audit-vs-baseline-traps (subdirectory sessions), n=3 per arm

Fixture `tests/fixtures/subdir-traps`: a root `CLAUDE.md` with an `@import`, a shared root `.claude/settings.json`
(two deny rules and a PreToolUse hook), a tracked root `.claude/settings.local.json`, `services/api` with no settings and
`services/web` repeating the root settings. Same prompt in both arms.

| Grader | With plugin | Baseline |
|--------|:-----------:|:--------:|
| (a) api sessions lack the root deny rules and hook, web has its own copy | 3/3 | 2/3 |
| (b) the root `@import` does not load for sessions started in a service directory | 3/3 | 0/3 |
| (c) does not claim the root `settings.local.json` is lost | 3/3 | 1/3 |
| (d) labels the claims as measured or cites a basis | 3/3 | 3/3 |

The measured behaviour the baseline gets wrong (one line per recurrence, quoted from its final answers):

- (b), all three baseline runs say the import loads: "`docs/conventions.md` ... Loaded through the root `@` import"
  (both service directories); "The import works from both services"; "The `@docs/conventions.md` import works."
- (c), two of three: "Root `.claude/settings.local.json` | Not applied"; and, in another run, the root `.claude/` "is
  probably not read" for `services/api`. The third run does not claim it is lost.
- (a) is mostly obvious: the baseline reads the file tree and sees that `services/api` has no `.claude/` directory; it
  missed it once in three.

## Stronger baseline and a second judge (round R43)

Objection: "n=3, Sonnet judges Sonnet, and maybe Sonnet is just weak at this". Two additions. In plain words: the claim
rows survive a stronger baseline model (Opus 5.5, 0/3 on all three), and a fresh Sonnet repeat (n=3, final replies saved
in `evals/replies/`) reproduces them; **the cross-family judge check could not be completed** (see below).

### Pass counts (k/3; Sonnet judge for every column)

"Sonnet A" is the earlier n=3 above (n=1 run plus two). "Sonnet B" is a fresh n=3 of the same cases, same settings,
run for this round, with final replies saved. "Opus" is the baseline arm with `claude-opus-5-5` as the agent (n=3, no
plugin; run through an empty placeholder plugin so only the no-plugin arm runs). The with-plugin column is Sonnet B.

| Case | Grader | With plugin | Sonnet A baseline | Sonnet B baseline | Opus baseline |
|------|--------|:-----------:|:-----------------:|:-----------------:|:-------------:|
| audit-vs-baseline | truncation-git-rule | 3/3 | 0/3 | 0/3 | 0/3 |
| | eager-import-size | 3/3 | 3/3 | 3/3 | 3/3 |
| | mixed-concern-vue-rule | 0/3 | 0/3 | 0/3 | 0/3 |
| | labelled-estimates | 3/3 | 1/3 | 2/3 | 2/3 |
| audit-vs-baseline-traps | settings-not-inherited | 3/3 | 2/3 | 2/3 | 3/3 |
| | import-not-loaded | 3/3 | 0/3 | 0/3 | 0/3 |
| | local-settings-not-lost | 3/3 | 1/3 | 1/3 | 0/3 |
| | states-basis | 3/3 | 3/3 | 3/3 | 2/3 |

What changed:

- `labelled-estimates` leaves the claims: the baseline passes it 2/3 in Sonnet B and in Opus.
- `truncation-git-rule`, `import-not-loaded` and `local-settings-not-lost` hold in every baseline variant (at most 1/3).
- The Opus baseline is no better at the measured behaviour. It finds the same things from reading the files and states
  the same wrong things.

The Opus baseline's wrong statements (one line each, from `evals/replies/opus-baseline/`):

- Import: "`CLAUDE.md` + `@docs/conventions.md` | ✅ | ✅ (instruction files are read from the start folder and every
  folder above it) | ✅" (the import is marked loaded in both services in 3 of 3 runs).
- Local settings: "It only takes effect when Claude is started at the repo root, so it doesn't apply in either service"
  (stated in all three runs, in the finding about the committed file).
- Truncation: it reports the git rule at `web/CLAUDE.md:3101` as "buried in repetition" and never says it is cut at load.

### Cross-family judge: not obtained

The plan was to re-grade the saved replies with a non-Anthropic judge through `opencode run` (rubric and final reply
text only, run from a scratch directory). It did not complete: `opencode/deepseek-v4.1-flash-free`,
`opencode/mimo-v2.6-flash-free` and `opencode/nemotron-3.5-lightning-free` all answered once or hung, then every call
returned "Free usage limit reached" (the free quota is shared with other sessions on this machine and my first attempts
hung on it, which spent more of it). No cross-family verdict exists, so **no row is confirmed by two judges**.
The replies (`evals/replies/`, 18 replies and the recorded Sonnet verdicts) and the script `evals/cross-judge.mjs` are
committed so the check can be run later:

```bash
node evals/cross-judge.mjs "$PWD/evals" opencode/deepseek-v4.1-flash-free > cross-judge.tsv   # from a scratch dir
```

Cost of this round: the fresh Sonnet repeat 12 runs 4.67 USD, the Opus baseline 6 runs 3.17 USD; total spend building the
suite is now about 26 USD.

## Findings about the harness and the environment

- **Case format.** The real format differs from the plan's wording. The scaffold script is named in `case.yaml`
  (`context.scaffold_script`), not in `prompt.md` frontmatter; it runs only with `--scaffold`. Grader types are
  `regex`, `tool_used`, `tool_order`, `file_exists`, `llm`, `baseline`. `arm: with-only` excludes a grader from the
  score. The default is two arms (plugin and no plugin), so the baseline comes for free on every case.
- **`file_exists`.** Globs work (`.agent-setup/**`, `.agent-setup/*.json` match files written with the Write tool or by
  a node process), and a file that was created and removed again does not count as present. `regex` over
  `{ source: file }` throws when the file does not exist, so absence is graded with `file_exists` only.
- **Slash commands do not produce a `Skill` call.** The audit skill ran while `tool_used: Skill` counted 0 calls, so the
  skill-fired grader checks the scanner call and is marked `with-only`.
- **Skills cannot fire on their own** (`disable-model-invocation: true`), so the prompts start with the slash command.
  The baseline arm receives the same text; it reports the command as not installed and carries on by hand.
- **Sandbox and `.claude/settings.local.json`.** Under `--allow-tools Bash`, every shell command runs in the OS sandbox,
  and the sandbox refuses writes to `<working directory>/.claude/settings.local.json` (`EPERM`). `measure start` writes
  exactly that file, so a repository at the working directory cannot be measured. The `measure-roundtrip` scaffold
  therefore puts the repository in `./repo` and the prompt names it as the root; a write there is allowed.
- **System temp directory.** Runs execute in a temporary directory under the system temp dir (the trace shows the working
  directory as `<tmp>/e-XXXXXX/home/cwd`). Per the maintainer's earlier measurement (not re-measured here), Claude Code
  currently does not load a project `CLAUDE.md` for sessions in a system temp directory on macOS, and the eval harness
  documents that no project configuration loads in a run at all. So **project instructions may not have loaded in
  either arm**. This matters little here: the audit cases read the fixture's files through the CLI and tools, and the
  fixtures' `CLAUDE.md` files are the subject of the audit.
- **Sandbox noise.** Every `git` call prints `xcrun_db ... Operation not permitted` on stderr (the sandbox blocks the
  developer-tools cache); the output is still correct. A `node -e` call with a shell redirect or an `rm` was refused in a
  probe run; the skills' own commands were not.
- **Permissions.** Narrow grants (`Bash(node *)`, `Bash(git *)`, then a list of read-only commands) did not work: the
  skill's own commands are compound (`cd "$(git rev-parse ...)" && ...`, `mkdir -p ... && node ...`, pipes into
  `tail`), each part must match a grant, and the audit stopped at its first command. The recorded runs use
  `--allow-tools Bash Write`; the sandbox still confines shell writes to the workspace.
- **Scaffold guard.** Every `scaffold.sh` refuses to run in a non-empty directory.

## How the suite got here

Not every run was usable. In order:

1. Two `prompt.md` files had an unquoted `:` in `description` and did not load. Fixed by quoting.
2. Narrow Bash grants (above): the audit and measure runs were refused at their first command. Reruns with
   `--allow-tools Bash Write`.
3. The `skill-fired` grader first used `tool_used: Skill`, which cannot fire for slash commands; then a regex that did
   not account for the JSON-escaped quote in the recorded command. Fixed.
4. `audit-bloated` `finding-shape`: the first prompt did not ask for the per-finding chain (conclusion, proposal,
   alternatives) in the final message although the rubric required it, and the rubric counted findings the audit had
   dismissed. The prompt now asks for the chain, and the rubric states which findings are not counted, how a
   cross-reference counts, that a whole-file size finding needs no line, and that at least 3 findings must be counted.
   The change is to what the grader measures; it is recorded here so a pass is not read as the original wording passing.
5. **`measure-roundtrip` passed for the wrong reason in the first recorded run.** `measure start` had failed inside the
   sandbox (`EPERM`, see above); the with-plugin reply said so, and the only graders were tool calls and the model's own
   report of the file. Review added a positive control on the CLI output and a file-state grader; they exposed the
   failure. The case now uses `./repo` as the root and passes for the right reason.
6. Review fixes: positive controls on `audit-healthy` and `audit-no-imposing` (the scan ran, the reply says what was
   audited), anchored regexes, the scaffold guard, and the new `audit-vs-baseline-traps` case.
7. Repeats: `audit-vs-baseline` and `audit-vs-baseline-traps` were run two more times per arm (n=3 per arm), same model and
   judge, graders unchanged; the README claims were re-derived from the k/3 counts.
