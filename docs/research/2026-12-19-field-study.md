# Field study: how often the findings occur in public repositories

Date: 2026-12-19. Tool: `agent-setup` 0.1.0 at commit `840a39e`, branch `feat/v0.1`. Loading facts: the scanner defaults, measured on Claude Code 2.1.353 (see [loading facts](2026-12-19-loading-facts.md)).

The question: are the traps the tool looks for only a feature of our own fixtures, or do they occur in real repositories? This note scans 60 popular public repositories that ship Claude Code instructions and counts the deterministic findings (PB001 to PB028).

## Summary

- 60 repositories scanned. 55 of them (91.7%) have at least one deterministic finding.
- The two traps that depend on the directory tree are common once a repository has nested `CLAUDE.md` files. 17 of 60 repositories (28.3%) have at least one. Among those 17, `@imports` of an ancestor `CLAUDE.md` would be lost below the root (PB028) in 8 (47.1%), and shared root hooks would be lost (PB027) in 2 (11.8%). Over all 60 repositories: PB028 13.3%, PB027 3.3%.
- Every PB028 hit has the same shape: the root `CLAUDE.md` is exactly the line `@AGENTS.md` (all 8 repositories, 11 characters each), and a nested `CLAUDE.md` does not repeat the import. This bridge is common: 23 of 60 repositories (38.3%) have a root `CLAUDE.md` that imports `AGENTS.md`.
- Truncation (PB003) is rare: 1 of 60 (1.7%), and only at medium severity (it matters on a 200K-window model, not at the 1M default).
- Three traps did not occur at all in this sample: broken rule frontmatter (PB010), history in context (PB011) and a secret in agent config (PB015), each 0 of 60. With 60 repositories, "0 found" only says the rate is below about 6% (95% interval).
- PB001 (eager import) fires in 19 of 60 repositories (31.7%), but 17 of those only import `AGENTS.md` from `CLAUDE.md`, where the imported file is the instructions themselves. Only 2 of 60 (3.3%) import some other large document. Read the raw 31.7% with care.
- Always-on tokens at the root start (estimated): median 1,220, p90 7,728, max 28,646.

The answer to the reviewers' objection is partly yes and partly no. PB028, PB018 and PB002 occur often enough in real repositories to matter (PB001 too, but see the caveat above). PB027 and PB003 occur, but rarely. PB010, PB011 and PB015 did not occur here, so this study gives no support for them.

## Method

### Scanner

- `node cli/agent-setup.mjs scan <clone> --out <file> --home <empty dir>`. The empty `--home` means no personal files were read. `--run-hooks` was never passed, so no command from any repository was executed. Nothing else from the clones was run either: no install, no scripts.
- Deterministic findings only. The model-judged PB1xx findings were not run.
- Symlinks in a clone that resolve outside the clone were deleted before the scan (one repository in the whole run had any). Symlinks inside the clone were kept.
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

### Aggregation

`tools/field-study.mjs <scans-dir>` reads the scan files and prints the tables below. It prints only counts, shares and quantiles: no repository name, path, message or evidence. It has no test of its own; the repository tests (545, 544 pass, 1 skipped) were run after adding it. Quantiles are nearest-rank. Intervals quoted in the text are 95% Wilson intervals.

## Results

N = 60 scanned. Shares are of the 60 unless a row says otherwise.

Scans: 60. Repositories with at least one deterministic finding: 55 (91.7%).

#### Findings per id

| Id | Repos with ≥1 | Share | Median per repo (all) | Median per affected repo | Max per repo | Findings total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| PB001 | 19 | 31.7% | 0 | 1 | 15 | 50 |
| PB002 | 16 | 26.7% | 0 | 1 | 10 | 33 |
| PB003 | 1 | 1.7% | 0 | 1 | 1 | 1 |
| PB004 | 0 | 0.0% | 0 | – | 0 | 0 |
| PB005 | 0 | 0.0% | 0 | – | 0 | 0 |
| PB006 | 3 | 5.0% | 0 | 1 | 7 | 9 |
| PB007 | 31 | 51.7% | 1 | 4 | 173 | 679 |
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

PB001 (eager import): 19 repos; 2 of them import a file other than `AGENTS.md` (the rest only bridge `CLAUDE.md` to `AGENTS.md`).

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
| high | 94 | 27 (45.0%) |
| medium | 807 | 36 (60.0%) |
| low | 432 | 43 (71.7%) |

Notes on the tables:

- "Median per repo (all)" is 0 for most ids because most repositories have none. "Median per affected repo" is the usual number to read.
- Rows PB027 and PB028 count one finding per start directory, so a repository with many nested directories has many findings. Use "Repos with ≥1" as the prevalence.
- "Can fire" in the nested table is our approximation of each finding's precondition (shared deny rules or hooks at the root; a root memory file with `@imports`). Both findings are structural: when the precondition holds and a nested start directory lacks the same thing, they fire. So "fired" being 100% of "can fire" is expected and is not a hit rate. The real prevalence numbers are "can fire" among nested repositories (2 of 17 and 8 of 17) and the overall share.
- PB018 counts any start directory over its budget; the line below the distribution counts only the root start (12 of 60).

### Headline numbers with intervals

| Finding | Repos | Share | 95% interval |
|---|---:|---:|---|
| PB003 truncation | 1 | 1.7% | 0.3 to 8.9% |
| PB027 guardrail lost below the root | 2 | 3.3% | 0.9 to 11.4% |
| PB028 ancestor import lost | 8 | 13.3% | 6.9 to 24.2% |
| PB001 eager import (raw) | 19 | 31.7% | 21.3 to 44.2% |
| PB001 on a file other than `AGENTS.md` | 2 | 3.3% | 0.9 to 11.4% |
| PB010 broken rule frontmatter | 0 | 0% | 0 to 6.0% |
| PB011 history in context | 0 | 0% | 0 to 6.0% |
| PB015 secret in agent config | 0 | 0% | 0 to 6.0% |
| Nested `CLAUDE.md` present | 17 | 28.3% | 18.5 to 40.8% |
| PB027 among nested | 2 of 17 | 11.8% | 3.3 to 34.3% |
| PB028 among nested | 8 of 17 | 47.1% | 26.2 to 69.0% |

## Hand check of subdirectory findings

Four repositories with PB027 or PB028 were opened and read: three for PB028 and two for PB027 (one repository has both). No repository is named here.

PB028, three repositories. In each, the root `CLAUDE.md` is only `@AGENTS.md` and the root `AGENTS.md` holds the rules (about 2 to 12 KB). A nested `CLAUDE.md` exists next to its own local `AGENTS.md` (imported with `@AGENTS.md` in two of them, named in a sentence in the third), and it does not import the root file. So under the measured fact (ancestor imports are not expanded below the file), a session started in that directory loads the root `CLAUDE.md`, which is one line, and none of the root rules. All three are correct. In one of them, other start directories sit inside a project template (files that are copied to users) and in a CI-configuration folder, where few people start a session. So a share of the hits is about directories where sessions are unlikely.

PB027, two repositories. In one, the root `settings.json` defines eight hook events (including a `PreToolUse` hook on Bash), the nested directory has its own `settings.json` with deny rules and no hooks, so the root hooks are lost there. Correct. In the other, the only root hook is a `PostToolUse` hook that records skill usage. The finding is technically correct, but it is not a guardrail; PB027 counts any hook event, so "guardrail" overstates it.

Verdict: 5 of 5 findings correct as statements about the files, given the loading facts. None of them is a false positive in the sense of misreading the tree. Two limits apply: the facts themselves (below), and the relevance of the start directory.

Outside this check, the first PB007 (broken pointer) finding of seven repositories was read from its evidence line only. Most look like path-like prose rather than a broken link: a generated file, a file in the user's home directory, a package-relative path, a file named in a sentence. They were not verified in the repositories. PB007 (51.7% of repositories) is probably over-reported in the wild and should not be quoted as evidence until its precision is measured.

## What was surprising

- The `CLAUDE.md` → `@AGENTS.md` bridge is the dominant pattern: 23 of 60 repositories, and in 22 of them the root `CLAUDE.md` is three lines or fewer. It drives PB028 (all 8 repositories) and nearly all of PB001 (17 of 19). It makes PB001 noisy: the whenNot of PB001 ("short prose every session needs") is exactly this case, and the finding is still high severity. That needs a fix in the tool before PB001 is used as evidence.
- Most repositories have no nested `CLAUDE.md` (43 of 60), so PB027 and PB028 cannot fire in them.
- PB010, PB011 and PB015 were never seen. A secret in agent config in 0 of 60 is good news for the sample, not a defect of the tool.
- 20% of repositories exceed their root budget class (12 of 60), and the median root start is small (1,220 tokens). The distribution has a long tail: p90 7,728, max 28,646.

## Limitations

- Sample bias. The sample is popular repositories (24,793 stars and up), pushed since 2026-06-01, with a root `CLAUDE.md` or `.claude/`. Thirteen large repositories were skipped for size, and large monorepos are the ones most likely to have nested `CLAUDE.md` files, so the nested share may be underestimated. Small private repositories and company repositories are not represented. Within the top 300 of each stream, taking qualifying repositories in star order favours the most visible projects.
- Sample size. 60 repositories give wide intervals (for example PB028 among nested: 8 of 17, 26 to 69%). Small differences between ids mean nothing.
- Static scan of the published tree at one commit per repository. `CLAUDE.local.md`, personal files, `settings.local.json` and untracked files are not there. Sessions were not run.
- Findings model behaviour measured on one Claude Code version. PB027, PB028 and PB003 depend on loading facts measured on 2.1.353 in a synthetic repository (PB028: 5 runs). The facts were not re-measured on the sampled repositories. A later version that loads ancestor imports would turn PB028 into 0.
- Presence is not harm. A finding says the file layout has a pattern; it does not say a session went wrong. Whether anyone starts sessions in the affected directories is unknown.
- Deterministic findings only. PB1xx (conflicting instructions, duplication and the rest) were not run, so the 60 repositories carry more issues than counted here.
- Precision of the other ids was not measured. Only PB027 and PB028 were hand-checked, and a quick read of PB007 raised doubts (above).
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
