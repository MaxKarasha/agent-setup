# Field study: how often the findings occur in public repositories

Date: 2026-12-19. Tool: `agent-setup` 0.1.0, branch `feat/v0.1`. Loading facts: the scanner defaults, measured on Claude Code 2.1.353 (see [loading facts](2026-12-19-loading-facts.md)).

The question: are the traps the tool looks for only a feature of our own fixtures, or do they occur in real repositories? This note scans 60 popular public repositories that ship Claude Code instructions and counts the deterministic findings (PB001 to PB028).

The study ran twice on the same 60 repositories. The first run (scanner at commit `840a39e`) showed that three findings were noisy or too blunt, and the scanner was changed. A review then found that the PB007 rules suppressed too much, and a third scan with the recall fix (scanner at commit `418a9d9`) is the one the tables below report. Section [Before and after](#before-and-after-the-scanner-changes) gives both.

## Summary

- 60 repositories scanned. 52 of them (86.7%) have at least one deterministic finding with the final scanner (55 with the first one).
- The `CLAUDE.md` → `@AGENTS.md` bridge is common: 23 of 60 repositories (38.3%, 95% interval 27 to 51%) have a root `CLAUDE.md` that imports `AGENTS.md`, and in 22 of them that file is three lines or fewer.
- The directory-tree trap follows from it. 17 of 60 repositories (28.3%) have a nested `CLAUDE.md`. In 8 of those 17 (47.1%, interval 26 to 69%) the root `CLAUDE.md` is exactly `@AGENTS.md`, so a session started in a nested directory loads the bridge and none of the root instructions (PB028, now high severity for this case). Over all 60 repositories: 13.3%. The behaviour was measured on Claude Code 2.1.353 in 5 runs and once more with exactly this shape ([addendum](2026-12-19-loading-facts.md#bridge-to-agentsmd-below-the-root)).
- Shared root settings lost below the root (PB027): 2 of 60 (3.3%). In one of them the lost hooks can block (a guardrail); in the other the only lost hook records skill usage, and the finding is now low severity and says "hook", not "guardrail".
- Truncation (PB003) is rare: 1 of 60 (1.7%), and only at medium severity (it matters on a 200K-window model, not at the 1M default).
- Three traps did not occur at all: broken rule frontmatter (PB010), history in context (PB011) and a secret in agent config (PB015), each 0 of 60. With 60 repositories, "0 found" says only that the rate is below about 6% (95% interval).
- Two findings were mostly noise on the first run, and were fixed. PB001 (eager import) fired in 19 repositories (31.7%), but 17 of them only bridged to `AGENTS.md`, which the documentation recommends; it is now 3 repositories, 2 of which import another large document. PB007 (broken pointer) fired in 31 repositories (51.7%) with 679 findings; reading 20 of them gave 1 real one (5%). The final scanner reports 32 findings in 9 repositories, 8 of them real by hand check (25%). A first round of prose rules went too far (25 findings, 7 real, but a reviewer's 18 hand-written broken pointers were reported 1 of 18); the final rules act only on words next to the target, report all 18, and report 28 of 28 constructed broken pointers. PB007 is no longer enforced by default.
- Always-on tokens at the root start (estimated): median 1,220, p90 7,728, max 28,646.

The answer to the reviewers' objection is partly yes and partly no. The loading traps PB028, PB018 and PB002 occur often enough in real repositories to matter, and PB028 in particular follows a documented, popular pattern. PB027 and PB003 occur, but rarely. PB010, PB011 and PB015 did not occur here, so this study gives no support for them.

## Method

### Scanner

- `node cli/agent-setup.mjs scan <clone> --out <file> --home <empty dir>`. The empty `--home` means no personal files were read. `--run-hooks` was never passed, so no command from any repository was executed. Nothing else from the clones was run either: no install, no scripts.
- Deterministic findings only. The model-judged PB1xx findings were not run.
- Symlinks in a clone that resolve outside the clone were deleted before the scan (one repository had any). Symlinks inside the clone were kept.
- The scanner reads the published tree at the default branch head. Each clone was deleted after its scan. The per-repository JSON files stayed in a scratch folder and are not published.

### Sampling

1. Candidate pool, from the GitHub search API (authenticated `gh api`), seven streams, each sorted by stars, 3 pages of 100 (the top 300 of each stream):

   ```
   gh api -X GET search/repositories -f q="stars:>2000 pushed:>2026-06-01 archived:false fork:false" \
     -f sort=stars -f order=desc -f per_page=100 -f page=<1..3>
   ```

   The same query with an added ` language:TypeScript`, `language:Python`, `language:Go`, `language:Rust`, `language:Java` and `language:JavaScript`. The streams overlap; the union has 1,884 distinct repositories (no archived repositories, no forks, 5,876 to 569,995 stars).
2. Qualification: the repository has a root `CLAUDE.md` or a root `.claude/` directory at the head of the default branch. This was checked with the GraphQL API in batches of 40 (`object(expression: "HEAD:CLAUDE.md")` and `object(expression: "HEAD:.claude")`), not with one `contents` call per path. The test is the same; it only needs fewer requests. Result: 556 of 1,884 (29.5%) qualify. 419 (22.2%) have a root `CLAUDE.md`; 137 have only `.claude/`.
3. Order: a queue of qualifying repositories, round-robin over the streams in the order any, TypeScript, Python, Go, Rust, Java, JavaScript. At rank 1 the best qualifying repository of each stream is taken, then rank 2, and so on, skipping repositories already queued.
4. Processing in queue order, four at a time: skip when GitHub reports more than 1 GB of disk usage; otherwise `git clone --depth 1 --filter=blob:limit=5m --no-tags`, scan, delete. The sample is the first 60 repositories that scanned, in queue order. Three more finished while the last ones ran; they were dropped.
5. Skips: 13 repositories over 1 GB (1.1 to 23 GB reported), all before the 60th scan. No clone failed and no scan failed.

Sample by primary language as GitHub reports it: Go 11, Rust 11, Python 10, Java 10, JavaScript 9, TypeScript 8, Dart 1. Stars: 24,793 to 340,974, median 93,009. The list is in Appendix A, without results.

### Second run

The same 60 repositories were cloned again the same day, later the same day, and each clone was scanned twice, by the scanner of the first run (commit `840a39e`) and by a scanner after the first round of changes (commit `1bba7c4`). A third pass a few hours later cloned the repositories again and scanned them with the final scanner (commit `418a9d9`), after the review of PB007 recall; its tables are the ones reported. The final scanner changes only PB007 relative to `1bba7c4` (25 findings became 32); every other id has the same counts. Both scans of a clone in the second run see the same tree; the third pass saw trees a few hours newer, and no id other than PB007 changed. The scan with the first scanner reproduced the first run's counts for PB001, PB002, PB003, PB006, PB007, PB017, PB018, PB022, PB027 and PB028, the nested share and the token distribution (the repositories did not change in a way that mattered). The tables in this note are the final scanner's.

### Aggregation

`tools/field-study.mjs <scans-dir>` reads the scan files and prints the tables below. It prints only counts, shares and quantiles: no repository name, path, message or evidence. It has no test of its own; the repository tests (559 pass, 1 skipped) were run after the last change to the scanner. Quantiles are nearest-rank. Intervals quoted in the text are 95% Wilson intervals.

## Before and after the scanner changes

Same 60 repositories, same clones. "Before" is the scanner of the first run, "after" the final one.

| Finding | Before | After | What changed |
|---|---|---|---|
| PB001 eager import | 19 repos, 50 findings | 3 repos, 9 findings | `@AGENTS.md` imported by the `CLAUDE.md` next to it is the bridge the documentation recommends, not an eager import. 17 of the 19 were only that. The 2 repositories that import another large document (README, design, contributing and testing guides, 3,400 to 10,300 tokens each) are still reported. |
| PB007 broken pointer | 31 repos, 679 findings | 9 repos, 32 findings | Prose that only names a file is no longer a pointer (see [PB007 precision](#pb007-precision)). |
| PB027 | 2 repos, both high | 1 high, 1 low | Deny rules and hooks that can block (`PreToolUse`, `UserPromptSubmit`, `Stop` …, by the hooks reference) are guardrails. A repository that loses only a `PostToolUse` tracker gets a low finding about hooks. |
| PB028 | 8 repos, medium | 8 repos, 8 of them high | A `CLAUDE.md` that is only a bridge to `AGENTS.md` gets its own message and high severity: below it none of the root instructions arrive. |
| Any finding | 55 repos | 52 repos | |
| PB002, PB003, PB006, PB017, PB018, PB022 and the rest | unchanged | unchanged | |

The first scanner's numbers for the other ids were identical in the first run and in the second scan, so the table above is not an effect of repository drift.

## Results

N = 60 scanned, final scanner. Shares are of the 60 unless a row says otherwise.

Scans: 60. Repositories with at least one deterministic finding: 52 (86.7%).

#### Findings per id

| Id | Repos with ≥1 | Share | Median per repo (all) | Median per affected repo | Max per repo | Findings total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| PB001 | 3 | 5.0% | 0 | 1 | 7 | 9 |
| PB002 | 16 | 26.7% | 0 | 1 | 10 | 33 |
| PB003 | 1 | 1.7% | 0 | 1 | 1 | 1 |
| PB004 | 0 | 0.0% | 0 | – | 0 | 0 |
| PB005 | 0 | 0.0% | 0 | – | 0 | 0 |
| PB006 | 3 | 5.0% | 0 | 1 | 7 | 9 |
| PB007 | 9 | 15.0% | 0 | 2 | 12 | 32 |
| PB008 | 0 | 0.0% | 0 | – | 0 | 0 |
| PB009 | 0 | 0.0% | 0 | – | 0 | 0 |
| PB010 | 0 | 0.0% | 0 | – | 0 | 0 |
| PB011 | 0 | 0.0% | 0 | – | 0 | 0 |
| PB012 | 2 | 3.3% | 0 | 1 | 1 | 2 |
| PB013 | 1 | 1.7% | 0 | 136 | 136 | 136 |
| PB014 | 0 | 0.0% | 0 | – | 0 | 0 |
| PB015 | 0 | 0.0% | 0 | – | 0 | 0 |
| PB016 | 0 | 0.0% | 0 | – | 0 | 0 |
| PB017 | 14 | 23.3% | 0 | 1 | 7 | 33 |
| PB018 | 17 | 28.3% | 0 | 1 | 8 | 32 |
| PB019 | 0 | 0.0% | 0 | – | 0 | 0 |
| PB020 | 0 | 0.0% | 0 | – | 0 | 0 |
| PB021 | 0 | 0.0% | 0 | – | 0 | 0 |
| PB022 | 35 | 58.3% | 1 | 1 | 1 | 35 |
| PB023 | 1 | 1.7% | 0 | 6 | 6 | 6 |
| PB024 | 0 | 0.0% | 0 | – | 0 | 0 |
| PB025 | 2 | 3.3% | 0 | 114 | 225 | 228 |
| PB026 | 2 | 3.3% | 0 | 1 | 1 | 2 |
| PB027 | 2 | 3.3% | 0 | 9.5 | 14 | 19 |
| PB028 | 8 | 13.3% | 0 | 8.5 | 20 | 68 |

#### Start directories

| Measure | Value |
| --- | ---: |
| Start directories per repo, median / p90 / max | 1 / 6 / 15 |
| Repos with a nested start directory (own `CLAUDE.md` below the root) | 17 (28.3%) |
| Nested start directories per such repo, median | 3 |

#### Always-on tokens at the root start (estimated)

| Population | Median | p90 | Max |
| --- | ---: | ---: | ---: |
| All repos | 1220 | 7728 | 28646 |
| Repos with a root `CLAUDE.md` | 2041 | 8553 |  |

Repos over their budget class at the root (PB018): 12 (20.0%).

#### Complexity class

| Class | Repos |
| --- | ---: |
| L | 21 (35.0%) |
| M | 7 (11.7%) |
| S | 4 (6.7%) |
| XL | 28 (46.7%) |

#### Subdirectory findings among repos with nested `CLAUDE.md`

| Measure | Repos |
| --- | ---: |
| Repos with a nested start directory | 17 |
| … of which the root has shared deny rules or hooks (PB027 can fire) | 2 |
| … of which PB027 fired | 2 of 2 (100.0%) |
| … of which a root memory file has `@imports` (PB028 can fire) | 8 |
| … of which PB028 fired | 8 of 8 (100.0%) |
| PB027 or PB028 among all nested repos | 9 of 17 (52.9%) |
| PB028 repos whose every lost import is `AGENTS.md` | 8 of 8 |
| Both PB027 and PB028 | 1 |
| PB027 / PB028 in repos without a nested start directory (should be 0) | 0 / 0 |

PB001 (eager import): 3 repos; 2 of them import a file other than `AGENTS.md` (the rest only bridge `CLAUDE.md` to `AGENTS.md`).

#### Subtypes (repos with at least one)

| Subtype | Repos |
| --- | ---: |
| PB028 where the importing file is a bridge to `AGENTS.md` (high) | 8 (13.3%) |
| PB027 that loses a deny rule or a blocking hook (high) | 1 (1.7%) |
| PB027 that loses only other hooks (low) | 1 (1.7%) |
| PB007 with high confidence | 7 (11.7%) |
| PB007 with medium confidence | 0 (0.0%) |
| PB007 with low confidence | 4 (6.7%) |
| PB003 at medium severity (200K window only) | 1 (1.7%) |
| PB003 at high or critical severity | 0 (0.0%) |

#### What the sample ships

| Measure | Repos |
| --- | ---: |
| Root `CLAUDE.md` | 49 (81.7%) |
| Root `CLAUDE.md` with `@imports` | 23 (38.3%) |
| Root `CLAUDE.md` importing `AGENTS.md` | 23 (38.3%) |
| Shared `.claude/settings.json` | 8 (13.3%) |
| SessionStart or other hook entries | 5 (8.3%) |
| Skills | 27 (45.0%) |
| Path rules (`.claude/rules` with `paths`) | 3 (5.0%) |

#### Findings by severity

| Severity | Findings | Repos with ≥1 |
| --- | ---: | ---: |
| high | 107 | 19 (31.7%) |
| medium | 92 | 25 (41.7%) |
| low | 446 | 44 (73.3%) |

Notes on the tables:

- "Median per repo (all)" is 0 for most ids because most repositories have none. "Median per affected repo" is the usual number to read.
- Rows PB027 and PB028 count one finding per start directory, so a repository with many nested directories has many findings. Use "Repos with ≥1" as the prevalence.
- "Can fire" in the nested table is our approximation of each finding's precondition (shared deny rules or hooks at the root, including trackers; a root memory file with `@imports`). Both findings are structural: when the precondition holds and a nested start directory lacks the same thing, they fire. So "fired" being 100% of "can fire" is expected and is not a hit rate. The real prevalence numbers are "can fire" among nested repositories (2 of 17 and 8 of 17) and the overall share.
- PB018 counts any start directory over its budget; the line below the distribution counts only the root start (12 of 60).

### Headline numbers with intervals

| Finding | Repos | Share | 95% interval |
|---|---:|---:|---|
| Root `CLAUDE.md` imports `AGENTS.md` | 23 | 38.3% | 27.1 to 51.0% |
| Nested `CLAUDE.md` present | 17 | 28.3% | 18.5 to 40.8% |
| PB028 ancestor import lost (all bridges to `AGENTS.md`, high) | 8 | 13.3% | 6.9 to 24.2% |
| PB028 among nested | 8 of 17 | 47.1% | 26.2 to 69.0% |
| PB027 shared root settings lost below the root | 2 | 3.3% | 0.9 to 11.4% |
| PB027 that loses a deny rule or a blocking hook | 1 | 1.7% | 0.3 to 8.9% |
| PB003 truncation (medium only) | 1 | 1.7% | 0.3 to 8.9% |
| PB001 eager import, final | 3 | 5.0% | 1.7 to 13.7% |
| PB001 on a file other than `AGENTS.md` | 2 | 3.3% | 0.9 to 11.4% |
| PB007 broken pointer, final (8 of 32 findings real, in 6 repositories) | 9 | 15.0% | 8.1 to 26.1% |
| PB010 broken rule frontmatter | 0 | 0% | 0 to 6.0% |
| PB011 history in context | 0 | 0% | 0 to 6.0% |
| PB015 secret in agent config | 0 | 0% | 0 to 6.0% |

## PB007 precision

PB007 was on the default CI gate (`DEFAULT_ENFORCE`) when the study began, so a false positive failed a merge request. The first run reported 679 findings in 31 repositories, and a first read of the evidence lines suggested most were prose. To measure it, samples of 20 findings were classified by reading the instruction file and the repository's file list (no checkout needed: `git ls-tree` on a tree-only clone). "Real" means a pointer to a file or directory that the repository does not have and that the line presents as part of it.

| Sample | Drawn from | Real |
|---|---|---:|
| 1 | the first scanner's 679 findings, one per repository for 20 of the 31 repositories, random order | 1 of 20 (5%) |
| 2 | the 75 findings left after the first round of changes, at most 2 per repository, random order | 6 of 20 (30%) |
| 3 | the 58 findings left after the second round, not in sample 2, at most 2 per repository, random order | 4 of 20 (20%) |
| Intermediate census | all 25 findings after the third round (prose rules acting on the whole line) | 7 of 25 (28%) |
| Final census | all 32 findings of the final scanner (a census, not a sample) | 8 of 32 (25%; 13 to 42%) |

The rules were built from samples 1 to 3, so the censuses are not independent tests of them; they only say what remains. Sample 1 is the unbiased "before" number. Of the real findings in the three samples, 5 (3 of sample 3's 4, and 1 each in samples 1 and 2) are in one vendored third-party instruction file that cites its own repository; they are real but of little value, and the scanner skips the instruction files of dependencies on purpose. The other 6 real findings of samples 1 to 3 are still reported by the final scanner, and so are all 7 real findings of the intermediate census plus one more (a missing `skill/scripts/bin/` that the intermediate scanner hid). Eight findings are new in the final scanner compared with the intermediate one; 1 is real and 7 are not (three point into another, private repository, one is a served URL, two name a gitignored local file and one a file copied from a template).

### Recall: what the prose rules hid

The intermediate scanner (25 findings, 28%) was reviewed by writing broken pointers by hand. Of 18 lines that each point at a file that does not exist, it reported 1. The cause was that a word rule such as "old", "optional", "generated" or "like" acted on the whole line instead of on the words next to the target, plus three smaller faults: placeholder segments matched case-insensitively (`ux`, `linux`, `index`), any `build` or `target` segment counted as output, and no cue for "see also", "X is in" or a label before a colon. The final scanner:

- lets a word rule act only on the words right next to the target in the same clause (clauses end at `;`, `.`, a colon, a dash or a parenthesis), and never on a markdown link, except "generated";
- matches placeholders case-sensitively (`useX`, `XX`, `foo`; not `ux`);
- skips a build or output directory only when it is a known one at the root or is gitignored (so `docs/release/build/steps.md` and `docs/target/plan.md` are checked);
- checks `.agents`, `.codex`, `.gemini`, `.cursor` and `.github` like `.claude`;
- accepts "see also", "X is in" and a label with a colon as cues.

Recall on the constructed set (`tests/pointer-recall.test.mjs`): 18 of 18 reviewer lines reported, and 10 of 10 near-misses of the study's false-positive patterns (a marker that is not next to the target, "create" in another clause, `foo-guide`, `useful`, a parenthesis that says more than "if it exists", `docs/dist/…` not ignored, three repository dot directories). The 10 were written after the fix, from the study's patterns, so they are not independent of it: 28 of 28 shows that the suppressions have counter-examples, not what share of real broken pointers a repository would show. Recall on real repositories was not measured: nobody listed the true broken pointers of the 60 repositories, so there is no denominator.

The price of recall is precision: the final scanner reports 32 findings, 8 real. The 24 others are mainly prose about files of another repository or about files a user creates (one repository lists 8 personalization files), runtime paths, and a few statements that a file is "(local, gitignored)" or comes from a template. PB007 warns by default for this reason.

False-positive patterns in sample 1 (19 of 20 not real), and the change that answers each:

| Pattern | In sample 1 | Change |
|---|---:|---|
| The path exists below another directory (`src/client.ts` for `packages/cli/src/client.ts`, a bare `SUMMARY.md`, `claude.yml`) | 10 | A target that is the tail of a tracked path is not broken. |
| A file or format named in a sentence, not to be read (`tokenizer.json`, `caveman.yaml`) | 2 | A bare file name in backticks is a pointer only after a cue ("see", "see also", "read", "refer to", "X is in", a label with a colon). A markdown link always is one. |
| Example names after "for example" (English, Spanish, German, Ukrainian) | 1 | Not a pointer when the marker is right before the target or its list. |
| Dependency path (`node_modules/…`) | 1 | A `node_modules` segment is skipped. |
| Module specifier (`./lib`) | 1 | A single-segment name without an extension is not a path. |
| A bare extension (`.md`) | 1 | Not a file. |
| A folder users create (`.rtk/filters/`) | 1 | A dot directory without an extension is not a path. |
| A file of another repository (`standards/x.md in org/repo`) | 1 | "in owner/repo" and "in the … repo" right after the target. |
| A generated directory mentioned as generated | 1 | "generated" within six words before or after the target. |

Further patterns found in samples 2 and 3 and handled: code symbols (`file.rs::fn()`), paths with `$VAR` or `~`, machine-local files (`*.local.*`), placeholder names (`useX`, `YYYY-MM-DD`, `use[Name].ts`, `a/.../b.java`), gitignored output directories such as `target`, "create X", "(if it exists)", "the old X", `../` paths that leave the repository, directories that a tool creates at run time in the user's project, and instruction files under `vendor/`.

## Which checks fail the build by default

A check that fails a merge request must be right nearly every time, so the default list follows measured precision (ruling of 2026-12-19: about 80% or better to be enforced by default).

- PB007 (broken pointer): 8 of 32 real (25%, 95% interval 13 to 42%), after rules that had already removed 95% of the first run's findings; recall on a constructed set is 28 of 28 (not independent, see above). It left the default list and now warns. A team that wants it as a gate sets `"checks": {"PB007": "enforce"}`.
- PB008 (unshared pointer): 0 findings in all 60 repositories, in all three scans. This is not evidence of precision. A fresh shallow clone has no untracked and no gitignored files, so a static scan of a published tree cannot produce PB008; its precision cannot be measured with this method. It stays on the default list: it fires only for a pointer to a file that exists locally and is untracked (or ignored), and it cannot fire in a clean CI checkout unless an earlier step creates the file. Its precision is untested and should be measured on working copies, not on clones.
- PB003, PB010, PB015 and PB019 were not measured here either (PB003: 1 finding in 60, PB010, PB015: none, PB019: none). They stay: each is decided by a parse, a size or a pattern, not by a reading of prose.

Default enforce list after the change: PB003, PB008, PB010, PB015, PB019.

## Hand check of subdirectory findings

Four repositories with PB027 or PB028 were opened and read in the first run: three for PB028 and two for PB027 (one repository has both). No repository is named here.

PB028, three repositories. In each, the root `CLAUDE.md` is only `@AGENTS.md` and the root `AGENTS.md` holds the rules (about 2 to 12 KB). A nested `CLAUDE.md` exists next to its own local `AGENTS.md` (imported with `@AGENTS.md` in two of them, named in a sentence in the third), and it does not import the root file. So under the measured fact (ancestor imports are not expanded below the file), a session started in that directory loads the root `CLAUDE.md`, which is one line, and none of the root rules. All three are correct. In one of them, other start directories sit inside a project template (files that are copied to users) and in a CI-configuration folder, where few people start a session. So a share of the hits is about directories where sessions are unlikely.

PB027, two repositories. In one, the root `settings.json` defines eight hook events (including a `PreToolUse` hook on Bash), the nested directory has its own `settings.json` with deny rules and no hooks, so the root hooks are lost there. Correct. In the other, the only root hook is a `PostToolUse` hook that records skill usage. The first scanner called it a lost guardrail; it was technically correct but overstated, and the final scanner reports it as a low finding about hooks.

Verdict: 5 of 5 findings correct as statements about the files, given the loading facts. The bridge case was then confirmed with a live session on Claude Code 2.1.353 (`haiku`, an `InstructionsLoaded` hook): in a session started below a root `CLAUDE.md` that holds only `@AGENTS.md`, the bridge loaded, `AGENTS.md` did not, and the model could not name a codename kept in `AGENTS.md`; from the root it could ([addendum](2026-12-19-loading-facts.md#bridge-to-agentsmd-below-the-root)).

## What was surprising

- The `CLAUDE.md` → `@AGENTS.md` bridge is the dominant pattern: 23 of 60 repositories. It drives PB028 (all 8 repositories) and drove 17 of the 19 first-run PB001 hits. The documentation recommends the bridge, so PB001 was wrong to flag it, and PB028 is right that it does not survive a start below the root.
- The documentation (read 2026-12-19) also says that by default `AGENTS.md` is read natively only when no `CLAUDE.md` exists in the working directory or above, and describes a personal setting, `instructionFiles: claude-md-and-agents-md`, that loads every `AGENTS.md` above the working directory. A developer with that setting does not lose the root instructions. It was not measured here and a repository cannot set it, so PB028 does not model it.
- Most repositories have no nested `CLAUDE.md` (43 of 60), so PB027 and PB028 cannot fire in them.
- PB010, PB011 and PB015 were never seen. A secret in agent config in 0 of 60 is good news for the sample, not a defect of the tool; it covers only what the check recognised at the time (a few known token formats), not every secret.
- The first PB007 numbers (51.7% of repositories) would have been quoted as evidence if they had not been read. 95% of the first sample was prose.
- 20% of repositories exceed their root budget class (12 of 60), and the median root start is small (1,220 tokens). The distribution has a long tail: p90 7,728, max 28,646.

## Limitations

- Sample bias. The sample is popular repositories (24,793 stars and up), pushed since 2026-06-01, with a root `CLAUDE.md` or `.claude/`. Thirteen large repositories were skipped for size, and large monorepos are the ones most likely to have nested `CLAUDE.md` files, so the nested share may be underestimated. Small private repositories and company repositories are not represented. Within the top 300 of each stream, taking qualifying repositories in star order favours the most visible projects.
- Sample size. 60 repositories give wide intervals (for example PB028 among nested: 8 of 17, 26 to 69%). Small differences between ids mean nothing.
- Static scan of the published tree at one commit per repository. `CLAUDE.local.md`, personal files, `settings.local.json` and untracked files are not there. Sessions were not run (apart from the one synthetic bridge test).
- Findings model behaviour measured on one Claude Code version. PB027, PB028 and PB003 depend on loading facts measured on 2.1.353 in synthetic repositories (PB028: 5 runs, plus the bridge run). The facts were not re-measured on the sampled repositories. A later version that loads ancestor imports would turn PB028 into 0.
- Presence is not harm. A finding says the file layout has a pattern; it does not say a session went wrong. Whether anyone starts sessions in the affected directories is unknown.
- Deterministic findings only. PB1xx (conflicting instructions, duplication and the rest) were not run, so the 60 repositories carry more issues than counted here.
- Precision was measured for PB007 (above) and hand-checked for PB027 and PB028 (5 findings). The other ids were not checked, and PB001's remaining hits were not read.
- The PB007 rules were tuned on the same 60 repositories they are measured on. Recall was measured only on a constructed set (28 lines, 18 of them written by a reviewer), not on real repositories.
- The scanner changed between the two runs. The "before" numbers are the first scanner's and are kept for the record; the tables report the final scanner.
- Estimated tokens. The numbers use the tool's estimate, not the API count.

## Reproducing

1. Build the candidate pool with the query above.
2. Check the root with the GraphQL batches and queue the repositories in the order described.
3. For each repository in the queue: clone as above into a scratch folder, remove symlinks that leave the clone, run the `scan` command with an empty `--home`, delete the clone.
4. `node tools/field-study.mjs <folder with the scan JSON files>`.

GitHub search results change daily; a re-run will give another sample.

## Appendix A: scanned repositories (sample, no results)

- aaif-goose/goose
- addyosmani/agent-skills
- affaan-m/ECC
- alibaba/nacos
- anthropics/claude-code
- apache/skywalking
- browser-use/browser-use
- career-ops-hq/career-ops
- clash-verge-rev/clash-verge-rev
- conductor-oss/conductor
- coreyhaines31/marketingskills
- dataease/dataease
- debpalash/VoiceStudio
- deepseek-ai/deepseek-harness
- denoland/deno
- doocs/leetcode
- excalidraw/excalidraw
- fatedier/frp
- firecrawl/firecrawl
- flutter/flutter
- garrytan/gstack
- halo-dev/halo
- home-assistant/core
- huggingface/transformers
- jesseduffield/lazygit
- JuliusBrussee/caveman
- kestra-io/kestra
- keycloak/keycloak
- langgenius/dify
- leonardomso/33-js-concepts
- louislam/uptime-kuma
- moby/moby
- mui/material-ui
- multica-ai/multica
- n8n-io/n8n
- netdata/netdata
- netty/netty
- nextlevelbuilder/ui-ux-pro-max-skill
- ollama/ollama
- opendataloader-project/opendataloader-pdf
- OpenMontageInc/OpenMontage
- paperclipai/paperclip
- pbakaus/impeccable
- prometheus/prometheus
- rclone/rclone
- router-for-me/CLIProxyAPI
- rtk-ai/rtk
- ruvnet/RuView
- shadcn-ui/ui
- Significant-Gravitas/AutoGPT
- storytold/photocraft
- traefik/traefik
- tw93/Pake
- ultraworkers/claw-code
- usebruno/bruno
- vercel-labs/agent-browser
- vinta/awesome-python
- vllm-project/vllm
- warpdotdev/warp
- webpack/webpack
