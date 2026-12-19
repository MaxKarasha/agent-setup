The audit is finished and I applied nothing. The only files I wrote are under `.agent-setup/`, so please add that folder to `.gitignore`. The report validates against the scan (15 findings, all 11 scan findings covered).

## Summary (all numbers estimated)
- **Excess context:** $72.59 per team-month. All of it comes from the registry import at `CLAUDE.md:7`. The figure leaves out lost rules, compaction and rework, which I did not measure.
- **Context share:** 0.3% of a 1M window at start, 4.6% after first touching `web/`.
- **Rules the agent may never see:** 2.
- **Maturity:** level 1 of 5.

| Start directory | Tokens now | Projected | Budget |
|---|---|---|---|
| `.` | 2,760 | about 194 | 3,500 |
| `api` | 13,026 | about 304 | 3,500 |
| `web` | 45,883 | about 304 | 3,500 |

## Findings, with my recommended order
1. **Two safety rules can be cut off (PB003).** `web/CLAUDE.md:3101` ("Never run git commit without asking first.") is past the truncation cut on both 1M and 200K windows. `api/CLAUDE.md:871` ("Do not delete applied migrations.") is past the cut on 200K windows. I propose moving each to line 2 and adding a `permissions.ask` entry for `Bash(git commit:*)`. Cost S.
2. **The two area files are filler (PB107, PB018).** After stripping the `Rule NNNN:` numbers, `web/CLAUDE.md` has only 11 distinct lines in 3,201, and `api/CLAUDE.md` has 11 in 901. Collapsing them removes about 42,700 and 12,700 tokens from the area starts. Please confirm nothing cites the rule numbers before I do this. Cost M.
3. **Registry import (PB001, PB028).** `@docs/registry.yaml` costs 2,572 tokens at every root start, and sessions started in `api/` or `web/` never receive it. Replace it with a routing row. Cost S.
4. **`.claude/rules/broken.md:2` (PB010).** The unclosed `paths` list makes it load in every session. Even once fixed, it would match nothing, because the repo has no `.ts` files. I propose deleting it. Cost S.
5. **Imports that resolve to nothing (PB007).** `CLAUDE.md:11` points at a file that doesn't exist. Lines 9 and 10 point outside the repository, so teammates and CI get nothing from them. I did not read those two files. Cost S.
6. **Dismissed:** the two `style.md` findings (PB006, PB009), because the rule applies to every `.vue` file and costs 18 tokens. I also dismissed both PB106 candidates, because the area files are already scoped by directory.

## Not verified
- Whether `web/CLAUDE.md` is truncated when a session starts inside `web/`. Startup files were only measured whole up to 45,000 chars.
- Whether a root `.claude/settings.json` ask rule reaches sessions started in `web/` or `api/`.
- All token figures are estimates. A `/context` run in a fresh session per directory would replace them with measured numbers.

Reports: `.agent-setup/report-2026-12-19.md` (readable), `.agent-setup/report-2026-12-19.html`, `.agent-setup/report.json` and `.agent-setup/scan.json`.

Your invocation said to apply nothing, so I'm stopping here. If you want any plan items applied, give me their numbers or `all`. If the team wants to reject any finding for good, say which and give a one-line reason, and I'll record it as a `keep` verdict. Any item you don't pick stays open for the next run.
