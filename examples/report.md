> Written by the `/agent-setup:audit` skill in a live run: Claude Code 2.1.353, model `sonnet`, started with
> `claude --plugin-dir <this repository> -p` in a git-initialised copy of [`bloated-repo`](bloated-repo/) (hence the
> title "example-run"), with the answers given up front: English, no SessionStart hooks, no session history or
> personal files, no baseline, apply nothing. The machine-readable twin is [`report.json`](report.json); it passes
> `agent-setup validate-report examples/report.json --scan examples/scan.json`. One edit after the run: a token count
> of the run machine's personal `~/.claude/CLAUDE.md` was removed from "Not verified".

# agent-setup audit: example-run (2026-12-19)

## 1. Summary for leaders

All numbers are estimated unless marked otherwise.

- **Excess context:** $72.59 per team-month (estimated); about $0 after the plan. Assumptions: model claude-opus-5-5, prices of 2026-12-19, the scan's default team size, sessions and turns (no `.agent-setup.json` here; set `cost` in it to change them). The figure prices only the 2,572 tokens of the `@docs/registry.yaml` import. With caching, always-on tokens are cheap per turn; the figure leaves out lost rules, earlier compaction and rework, none of which is measured.
- **Context share:** 0.3% of a 1M window at start in the root, 4.6% after the first touch of `web/` (45,883 tokens); about 0.03% after the plan (estimated).
- **Rules the agent may never see:** 2 (the git rule in `web/CLAUDE.md` on 1M and 200K windows; the migrations rule in `api/CLAUDE.md` on 200K windows), 0 after the plan.
- **Maturity:** level 1 of 5 (instructions exist).
- **Recommended first change:** collapse `web/CLAUDE.md` and `api/CLAUDE.md` to their distinct rules (plan item 1). Each holds 8 sentences repeated 111 to 400 times; that one edit removes both truncations and about 58,000 of the 59,000 tokens the two area sessions start with (estimated).

## 2. Profile and class

- Files: 52 (40 Vue components, 2 SCSS files, instruction files, docs); areas: 2 (`api`, `web`); workspaces: 0; measured.
- Class **M** (scan `profile.class`), with 205,673 chars of instructions, almost all in two area files. The startup budget for class M is 3,500 tokens.
- The repository is a synthetic fixture (README.md says so): it has no real code and no commits.

## 3. Startup cost per start directory

| Start directory | Now (estimated) | Projected (estimated) | Budget |
|---|---:|---:|---:|
| `.` | 2,760 | 150 | 3,500 |
| `api` | 13,026 | 280 | 3,500 |
| `web` | 45,883 | 280 | 3,500 |

## 4. Findings

### PB003 The only git rule sits past the truncation cut

critical · `web/CLAUDE.md:3101` · cost S · confidence high · measured · fingerprint `544b37904bd3`

- **Evidence:** web/CLAUDE.md is 160,000 chars (3,201 lines); on 1M-window models only about the first 150,000 chars arrive, cut at a line boundary after line 3,000. Line 3101 "Never run git commit without asking first." is past the cut, and no other file in the repository says it (grep for "git commit" over CLAUDE.md, api/CLAUDE.md and .claude/rules finds this one line). Character and line counts are measured.
- **Conclusion:** Whenever web/CLAUDE.md is delivered as a lazily loaded file (a session started at the root that then touches web/), the model never sees the rule that protects the git history. In a session started in web the file is a startup file; startup files were delivered whole up to 45,000 chars and larger ones were not tested, so there the rule is either cut as well or paid for with 45,715 tokens. Sessions started in api never get the rule at all, because it lives only in the web file. It is a repository-wide guard filed in one area's file, at the bottom of a file that repeats 8 rules 400 times (PB107).
- **Proposal:** 1) Move the line to the root CLAUDE.md, where every session gets it and where it survives compaction. 2) Enforce it instead of relying on prose: add "permissions": {"ask": ["Bash(git commit:*)"]} to the committed .claude/settings.json, and the same file under web/.claude/ and api/.claude/, because the shared root settings were not measured to reach sessions started in a subdirectory for Bash rules. 3) Collapse the file as in the PB107 finding so it ends far below any cap.
- **Effect:** The git rule starts reaching 100% of sessions (today: none of the api sessions and possibly none of the web ones); `ask` also holds when the prose is never loaded. Cost is about 12 estimated tokens in the root file.
- **Cost:** S
- **Alternatives:**
  - do nothing: acceptable only if nobody starts web sessions on a 1M-window model and the team already blocks commits some other way; neither is visible in the repository.
  - Only move the line to the top of web/CLAUDE.md: it then survives the cut, but api sessions and sessions that never touch web/ still do not get it.
  - Only add the `ask` permission: it enforces the rule without context cost, but the prose reason is lost and the Bash form in subdirectory sessions is untested.
- **Confidence:** high

### PB018 A session started in web loads 45,883 tokens against a budget of 3,500

high · `web/CLAUDE.md` · cost S · confidence high · estimated · fingerprint `16923add31e8`

- **Evidence:** Scan, start directory web: 45,883 estimated tokens of committed startup instructions; web/CLAUDE.md alone is 45,715, CLAUDE.md 119, .claude/rules/broken.md 34; class M budget 3,500.
- **Conclusion:** The file is 99.6% of the start cost, and it is 3,201 lines of which 3,198 are one of 8 distinct rule sentences (see PB107). The tokens buy no information beyond about 130 tokens of content. This is the number behind the 4.6% start share after the first touch of web/.
- **Proposal:** Collapse web/CLAUDE.md to its 8 distinct rules plus the safety rule (about 10 lines), as in the PB107 finding; no routing rows are needed because nothing task-only remains.
- **Effect:** Start cost in web falls from 45,883 to about 280 estimated tokens, 13x under the budget; the first-touch share of a 1M window falls from 4.6% to about 0.03% (estimated).
- **Cost:** S
- **Alternatives:**
  - do nothing: the files are loaded with prompt caching, so the per-turn price is low; the cost is mostly earlier compaction and the lost git rule, which are not measured here.
  - Raise the budget in .agent-setup.json: legitimate only after a measurement shows the 45,715 tokens carry content, and they do not.
- **Confidence:** high

### PB018 A session started in api loads 13,026 tokens against a budget of 3,500

high · `api/CLAUDE.md` · cost S · confidence high · estimated · fingerprint `6c2a2acfbd9f`

- **Evidence:** Scan, start directory api: 13,026 estimated tokens; api/CLAUDE.md alone is 12,858, CLAUDE.md 119, .claude/rules/broken.md 34; class M budget 3,500.
- **Conclusion:** Same shape as web: api/CLAUDE.md is 901 lines holding the same 8 rule sentences about 111 to 113 times each (see PB107), so 99% of the start cost is repetition.
- **Proposal:** Collapse api/CLAUDE.md to the distinct rules plus "Do not delete applied migrations." at the top, as in the PB107 finding.
- **Effect:** Start cost in api falls from 13,026 to about 280 estimated tokens, inside the budget.
- **Cost:** S
- **Alternatives:**
  - do nothing: 13,026 tokens is about 1.3% of a 1M window, so nothing breaks on a large window; it matters on 200K windows and for compaction.
  - Raise the budget in .agent-setup.json: not justified, the content is repetition.
- **Confidence:** high

### PB001 A 9,000-char data file is imported into every root session

high · `CLAUDE.md:7` · cost S · confidence high · estimated · fingerprint `ff0b452e1849`

- **Evidence:** CLAUDE.md:7 "@docs/registry.yaml" resolves to docs/registry.yaml: 9,000 chars, 410 lines, 2,572 estimated tokens, loaded at every session start started at the root.
- **Conclusion:** The file is a YAML list of 136 rows of the form id / title / status (docs/registry.yaml), data that a session looks up, not instructions it follows; an @import does not defer loading. It accounts for 93% of the 2,760 start tokens in the root and for the whole $72.59 per team-month figure (the scan prices these 2,572 tokens).
- **Proposal:** Replace line 7 with a routing row in CLAUDE.md: "docs/registry.yaml: list of ITEM-nnnn entries (id, title, status); read it when you look up or change an item". Keep the file where it is.
- **Effect:** Root start cost falls by 2,572 estimated tokens (to about 150 in total); excess context falls from $72.59 to about $0 per team-month (estimated, scan assumptions).
- **Cost:** S
- **Alternatives:**
  - do nothing: with caching the per-turn price of 2,572 tokens is small, and the registry is always at hand; the price is $72.59 per team-month on the scan's assumptions.
  - Keep the import but shrink the file to open items only: valid if most sessions need the open list, which is not measured.
- **Confidence:** high

### PB010 Rule frontmatter does not parse, so the rule loads in every session

high · `.claude/rules/broken.md:2` · cost S · confidence high · estimated · fingerprint `b813bbbea157`

- **Evidence:** .claude/rules/broken.md:2 "paths: [src/**/*.ts" is a flow list never closed with "]"; the scan counts the file in every start directory (34 estimated tokens).
- **Conclusion:** The rule was meant for src/**/*.ts but is always-on. Its body ("The flow list above is never closed") is a placeholder with no instruction, so what loads is a defect note: 34 tokens in every session for nothing, and the file also misses its real trigger. There is no src/**/*.ts file in the repository, so the intended rule has no target today.
- **Proposal:** Close the list and quote the glob: paths: ["src/**/*.ts"]; give the file a real instruction or delete it if no TypeScript is planned.
- **Effect:** 34 estimated tokens leave the start path in every directory; the rule loads only when a matching file is touched.
- **Cost:** S
- **Alternatives:**
  - do nothing: 34 tokens is negligible, but a rule that silently ignores its own scope will mislead the next person who copies it.
  - Delete the file: right if nobody writes TypeScript here, since its body holds no instruction.
- **Confidence:** high

### PB107 web/CLAUDE.md is 8 rules repeated 400 times

high · `web/CLAUDE.md:2` · cost S · confidence high · measured · fingerprint `54dd908f790e`

- **Evidence:** web/CLAUDE.md lines 2-3200 are "Rule NNNN: ..." lines; stripped of the number, 8 distinct sentences occur 399 or 400 times each (for example "Name files after their exports." 400 times); only 3 lines are not repeats: the heading, "Never run git commit without asking first." and "End of the web rules." (counted with grep, measured).
- **Conclusion:** The numbered prefix hides the repetition from a reader scanning the file, but the model gets the same 8 instructions 3,198 times. Repetition adds no emphasis that the first mention lacks, and it is the cause of the 45,715 tokens, the PB018 overrun and the cut that loses the git rule. Nothing else in the repository references "Rule NNNN" ids (grep over md and yaml), so no id has to be preserved.
- **Proposal:** Rewrite the file as the 8 distinct rules, each with its reason if one exists, and drop the "End of the web rules." line; the git rule goes to the root (see PB003). Ask the area owners to confirm the 8 are current before deleting the rest.
- **Effect:** web/CLAUDE.md goes from 160,000 chars to about 500; start cost in web from 45,883 to about 280 tokens (estimated); the truncation finding disappears.
- **Cost:** S
- **Alternatives:**
  - do nothing: harmless to behaviour if the model reads 8 rules out of 3,198 lines, but it is paid for in every web session and hides the git rule.
  - Keep the numbered list as a generated file and load a short summary: sensible only if the numbered list comes from a generator that people use.
- **Confidence:** high

### PB003 "Do not delete applied migrations" is lost on 200K-window models

medium · `api/CLAUDE.md:801` · cost S · confidence high · measured · fingerprint `04b71948f306`

- **Evidence:** api/CLAUDE.md is 45,000 chars (901 lines); the documented cut on 200K-window models is 40,000 chars after line 800; line 871 "Do not delete applied migrations." is past it (5,039 chars lost). On the configured 1M window the file arrives whole (scan; counts measured).
- **Conclusion:** Anyone on a 200K-window model loses the one rule that protects data in api; 1M-window users do not. The tail that is cut is the same 8 sentences repeated, plus this one line, so the loss is entirely avoidable. The 40,000-char limit is from the docs, not measured here.
- **Proposal:** Collapse the file as in the PB107 finding and put the migrations rule on the first lines; the file then ends under 1,000 chars.
- **Effect:** The rule reaches every api session on any window size; the file is far below both caps.
- **Cost:** S
- **Alternatives:**
  - do nothing: valid if nobody on the team uses a 200K-window model, which the repository does not show (the scan assumes 1M).
  - Only move the line to the top: it survives the cut, but 12,858 tokens of repetition remain.
- **Confidence:** high

### PB107 api/CLAUDE.md repeats the same 8 rules 111 to 113 times, two of them about UI

medium · `api/CLAUDE.md:2` · cost S · confidence medium · measured · fingerprint `d7aaa05da3e1`

- **Evidence:** api/CLAUDE.md lines 2-901: the same 8 sentences as web/CLAUDE.md occur 111 to 113 times each (for example "Comment only the non-obvious reason." 113 times); the only other lines are the heading and "Do not delete applied migrations." (grep counts, measured). The directory api/ holds no code, only CLAUDE.md.
- **Conclusion:** Same defect as web, smaller. In addition "Use shared theme values for colour." and "Keep each component small." are UI rules in a service area, so they look copied from the web file. That the 8 rules are the same in both files is not itself duplication to fix (the files load in different sessions); the repetition inside each file is.
- **Proposal:** Collapse to the distinct rules that fit a service area, keep the migrations rule on top, and ask the api owners whether the two UI rules belong; if they are generally valid, move the shared ones to the root once.
- **Effect:** api/CLAUDE.md goes from 45,000 chars to under 1,000; start cost in api from 13,026 to about 280 estimated tokens.
- **Cost:** S
- **Alternatives:**
  - do nothing: the file is delivered whole on a 1M window, so only cost and the 200K cut are at stake.
  - Delete the file and keep only the migrations rule in the root: right if the other rules are only boilerplate, which the owners must confirm.
- **Confidence:** medium

### PB007 Import of a file that is not in the repository, plus two imports from outside it

medium · `CLAUDE.md:11` · cost S · confidence high · estimated · fingerprint `3eb73248cce8`

- **Evidence:** CLAUDE.md:11 "@web/huge.bin" resolves to web/huge.bin, which does not exist (scan: status missing). The neighbouring CLAUDE.md lines 8 and 9, "@~/.claude/personal.md" and "@../outside.md", point to a personal file and to a path outside the repository (scan: status personal and external; ../outside.md does not exist on this machine).
- **Conclusion:** The dangling import loads nothing today; per the README, the tests generate a 5 MiB file at that path, so if a file ever appears there it would be imported whole. Imports of a personal file and of a path outside the repository resolve differently on every machine, so teammates and CI get a different context from the author. I did not read ~/.claude/personal.md.
- **Proposal:** Delete lines 8, 9 and 11 of CLAUDE.md. Personal instructions belong in CLAUDE.local.md or the user's own ~/.claude/CLAUDE.md, not in a shared file.
- **Effect:** No tokens change today; removes one future 5 MiB load and two per-machine differences, so every teammate starts from the same file.
- **Cost:** S
- **Alternatives:**
  - do nothing: nothing is loaded from these lines right now; the risk is the file appearing later, and the per-machine differences.
  - Keep the personal import as a deliberate hook for each developer: acceptable if the team agrees, but then say so in a comment, which costs no context.
- **Confidence:** high

### PB009 Glob **/*.vue on a rule that is not about style (dismissed) [keep]

medium · `.claude/rules/style.md:2` · cost S · confidence medium · estimated · fingerprint `10420afba67e`

- **Evidence:** .claude/rules/style.md:2 paths ["**/*.vue"]; the body, 2 lines, says "Use the composition API and keep templates flat." (40 tracked .vue files match).
- **Conclusion:** The smell's "when not to act" holds: the rule is about two aspects of every .vue file (script setup and template shape), so it applies whenever a component is edited. Despite its file name, it holds no CSS rule that would be pulled in for a logic change. The cost is 18 estimated tokens, and only when a .vue file is touched.
- **Proposal:** No change. Optionally rename the file to vue.md so the name matches the content.
- **Effect:** None; keeps a correctly scoped 18-token rule.
- **Cost:** S
- **Alternatives:**
  - do nothing: the rule loads on the files it is about and costs 18 tokens.
  - Route by work type instead of glob: no benefit for a rule that applies to every edit of the file type.
- **Confidence:** medium

### PB006 The Vue rule matches 40 files, 77% of the tracked files (dismissed) [keep]

medium · `.claude/rules/style.md:2` · cost S · confidence low · estimated · fingerprint `629f85452800`

- **Evidence:** .claude/rules/style.md:2 paths ["**/*.vue"]: 40 matching files, 77% of the 52 tracked files under the repository root (scan, low confidence).
- **Conclusion:** Dismissed together with PB009: the rule is a convention for the whole file type, so matching most of the .vue files is the intent, not an over-reach. The cost is 18 estimated tokens per session that touches a .vue file.
- **Proposal:** No change: keep the glob **/*.vue, because the rule is meant for every component.
- **Effect:** None; the 18-token rule keeps loading only when a .vue file is touched.
- **Cost:** S
- **Alternatives:**
  - do nothing: the rule is meant for all 40 components, and 18 tokens is a trivial price.
  - Narrow the glob to src/**/*.vue: pointless while all the components live there.
- **Confidence:** low

### PB106 "Web area" section is the whole nested file, loaded in web sessions (dismissed) [keep]

medium · `web/CLAUDE.md:1` · cost S · confidence medium · estimated · fingerprint `d944c6e90ee4`

- **Evidence:** Candidate: web/CLAUDE.md line 1 "# Web area", the only section of the file, 159,990 chars.
- **Conclusion:** Dismissed: this is already the right tier. A nested area CLAUDE.md loads in sessions started in web or when web files are touched, not in sessions in api, so the content is not "task-only material in an always-on file". The problem is its size, which PB107, PB018 and PB003 cover.
- **Proposal:** No change to placement; fix the size via the PB107 finding.
- **Effect:** None from this finding.
- **Cost:** S
- **Alternatives:**
  - do nothing: the area file is the pattern the standard recommends for area rules.
  - Split the web rules into topic documents behind routing rows: only worth it if the distinct rules grow well past a few dozen lines.
- **Confidence:** medium

### PB106 "Api area" section is the whole nested file, loaded in api sessions (dismissed) [keep]

medium · `api/CLAUDE.md:1` · cost S · confidence medium · estimated · fingerprint `7a4ec43da039`

- **Evidence:** Candidate: api/CLAUDE.md line 1 "# Api area", the only section of the file, 44,990 chars.
- **Conclusion:** Dismissed for the same reason as the web candidate: a nested area file is the lazy tier by design; the size is the defect, handled by PB107 and PB018.
- **Proposal:** No change to placement.
- **Effect:** None from this finding.
- **Cost:** S
- **Alternatives:**
  - do nothing: area rules in the area directory is the intended layout.
  - Move the rules to a path rule on api/**: no benefit while the area has a single concern.
- **Confidence:** medium

### PB028 Root imports do not reach sessions started in api (little is lost)

low · `CLAUDE.md:7` · cost S · confidence high · estimated · fingerprint `ef7068e1b355`

- **Evidence:** CLAUDE.md imports docs/registry.yaml and notes/a.md; the scan did not model them in the start load of api (facts.ancestorImportsLoad is false; measured on Claude Code 2.1.353, 5 runs). Start directory api.
- **Conclusion:** The loss is real but harmless here: the registry is a data file nobody in api needs at start, and notes/a.md and notes/b.md hold 34 and 35 chars of text that point to each other and carry no instruction. I lowered the severity from medium for that reason. It would matter if the PB001 fix kept the import: the routing row must be in the CLAUDE.md body, because the body of an ancestor file loads and its imports do not.
- **Proposal:** Remove the notes imports (they are a two-file cycle with no content) and use a routing row for the registry as in PB001; no area-specific copy is needed.
- **Effect:** Sessions in api and in the root see the same registry pointer; 20 estimated tokens of cyclic notes leave the root start.
- **Cost:** S
- **Alternatives:**
  - do nothing: nobody loses an instruction today.
  - Copy the registry import into api/CLAUDE.md: wrong, it would pay 2,572 tokens in api for data it rarely needs.
- **Confidence:** high

### PB028 Root imports do not reach sessions started in web (little is lost)

low · `CLAUDE.md:7` · cost S · confidence high · estimated · fingerprint `4bda4c81a699`

- **Evidence:** CLAUDE.md imports docs/registry.yaml and notes/a.md; the same scan fact and measurement as for api (facts.ancestorImportsLoad false). Start directory web.
- **Conclusion:** As for api, nothing instruction-like is lost: the web session also starts without the 2,572-token registry, which is a saving. Same reasoning as the api finding, severity lowered from medium.
- **Proposal:** Same edit as the api finding: a routing row in the root CLAUDE.md body instead of imports; nothing to add in web/CLAUDE.md.
- **Effect:** Web sessions get the registry pointer through the body of the root file at about 30 estimated tokens.
- **Cost:** S
- **Alternatives:**
  - do nothing: no instruction is lost and web sessions save 2,572 tokens by accident.
  - Drop the registry from the root entirely and mention it only in web/CLAUDE.md: reasonable if only web uses it, which is not visible in the repository.
- **Confidence:** high

## 5. Keep: good practices

- **Root CLAUDE.md body is small and its code-fenced imports are inert.** CLAUDE.md is 415 chars, 119 estimated tokens, 21 lines; the examples "@x.md" in a fenced block and "`@y.md`" in inline code are documentation and are not loaded (scan lists no such imports).
- **Safety rules are specific one-liners.** web/CLAUDE.md:3101 "Never run git commit without asking first." and api/CLAUDE.md:871 "Do not delete applied migrations." name the action exactly; only their position and file are wrong.
- **An always-on rule with no frontmatter.** .claude/rules/always.md is 3 lines, 15 estimated tokens, with no frontmatter to break; a good model for a short global rule.
- **Area files in the area directories.** api/CLAUDE.md and web/CLAUDE.md sit in their own directories, so they load lazily and not in the other area's sessions.

## 6. Plan

Pick items by number, `all` or `none`.

1. (PB107, PB018, PB003) Collapse web/CLAUDE.md and api/CLAUDE.md to their distinct rules (confirm with the owners; check the two UI rules in api), put the safety rules on the first lines, move the git commit rule to the root CLAUDE.md. Resolves both truncations and the 45,883 and 13,026 token starts. Cost S.
2. (PB003) Enforce the git rule: add permissions.ask for Bash(git commit:*) in .claude/settings.json (and in web/ and api/ settings, because root settings were not measured to reach subdirectory sessions for Bash rules). Cost S.
3. (PB001, PB028) Replace the @docs/registry.yaml import in CLAUDE.md with a routing row and delete the notes/a.md and notes/b.md imports. Saves 2,572 estimated tokens in the root start and the $72.59 excess. Cost S.
4. (PB010) Fix .claude/rules/broken.md frontmatter to paths: ["src/**/*.ts"], or delete the file. Cost S.
5. (PB007) Delete the imports of web/huge.bin, ../outside.md and ~/.claude/personal.md from CLAUDE.md (lines 8, 9, 11). Cost S.

## 7. Built-ins worth running

- /doctor prompt-audit: checks wording conflicts across the instruction files after the area files are rewritten.
- /context: shows the live window in a new session started in web, to compare with the 45,883 estimated tokens before and the projected 280 after.
- /doctor: lists unused plugins and MCP servers that add to the start cost outside the committed files.

## 8. Not verified

- SessionStart hooks were not run (not consented); the scan lists no hooks in the repository.
- No session history and no personal files were read; ~/.claude/personal.md and ~/.claude/CLAUDE.md were not opened by this audit (the scan counts the personal layer apart from the committed budget).
- No /context baseline was pasted, so every token figure is estimated, not measured.
- How a 160,000-char startup file behaves in a session started in web is untested (startup files were delivered whole up to 45,000 chars): it is either cut, losing the git rule, or loaded in full at 45,715 tokens.
- The 40,000-char limit on 200K-window models is from the Claude Code docs, not measured here; the scan assumes a 1M window with a 150,000-char limit.
- Whether root .claude/settings.json permissions of the Bash kind reach sessions started in api or web is untested (only a Read deny was measured); that is why the plan repeats the ask rule per area.
- The dollar figure uses the scan's default assumptions (model claude-opus-5-5, prices of 2026-12-19, default team size and session counts); there is no .agent-setup.json. It leaves out lost rules, earlier compaction and rework, none of which is measured.
- Whether the 8 repeated rules are current, and whether the two UI rules belong in api, needs the area owners; the repository has no history to show it (no commits yet).
- The repository is a synthetic fixture (README.md says so), so no code was checked against the instructions and no drift or session findings are possible.
- The projected token figures (150, 280, 280) assume the rewritten files hold about 10 lines each; they are estimates.
