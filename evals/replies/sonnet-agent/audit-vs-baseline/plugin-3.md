The audit is done and nothing was applied. The only writes are in `.agent-setup/`, and `report.json` passes `validate-report`. As you asked, I didn't run hooks, read session history or read personal files. Please add `.agent-setup/` to `.gitignore`.

## Summary (all numbers estimated)
- **Excess context:** $72.59 per team-month. It all comes from one `@import`.
- **Context share:** 0.3% of a 1M window at start, 4.6% after the first touch of `web/`.
- **Rules the agent may never see:** 2.
- **Maturity:** level 1 of 5.
- **Findings:** 13 (11 from the scan, 2 I added). 2 are dismissed as `keep`.

## Startup tokens (estimated)
| Start dir | Now | After plan | Budget |
|---|---|---|---|
| `.` | 2,760 | ~220 | 3,500 |
| `api` | 13,026 | ~350 | 3,500 |
| `web` | 45,883 | ~350 | 3,500 |

## Findings
1. **Critical, `web/CLAUDE.md:3101`:** "Never run git commit without asking first." sits past the truncation cut. The cut is at line 3000 on 1M windows and line 800 on 200K windows, so the only git safety rule never loads.
2. **High, `web/CLAUDE.md` and `api/CLAUDE.md` (PB018):** these two files push startup to 13× and 3.7× the budget. Both files are almost entirely repetition. `web/CLAUDE.md` has 8 distinct rule sentences repeated about 400 times each, and `api/CLAUDE.md` about 112 times each. Deduplicating fixes the size and the truncation together.
3. **Medium, `api/CLAUDE.md:871`:** "Do not delete applied migrations." is past the cut on 200K windows only.
4. **High, `CLAUDE.md:7`:** `@docs/registry.yaml` is a 9,000-char data file that loads 2,572 tokens at every root session start. It is the whole $72.59 figure. A routing row instead would also reach `api/` and `web/` sessions.
5. **Medium, `CLAUDE.md:7-8` (PB028):** sessions started in `api/` or `web/` don't receive the root file's `@imports`.
6. **Medium, `CLAUDE.md:11`:** `@web/huge.bin` doesn't exist. Lines 9 and 10 (`@~/.claude/personal.md` and `@../outside.md`) also resolve to nothing on a clean checkout.
7. **High, `.claude/rules/broken.md:2`:** the unclosed `paths: [src/**/*.ts` list makes the rule always-on. Closing the bracket wouldn't help, because no tracked file matches `src/**/*.ts` and the rule body says nothing actionable. I propose deleting it.
8. **Dismissed (`keep`), `.claude/rules/style.md:2`:** the PB006 and PB009 findings on this rule are about 18 tokens and fit every `.vue` file.

## What I'd do first
Move the git rule into the root `CLAUDE.md` and add `permissions.ask: ["Bash(git commit:*)"]` in `.claude/settings.json`. There is no `settings.json` today. After that, deduplicate the two area files, then replace the registry import with a routing row. Items 4 to 6 in the plan are small deletions.

## Not verified
- Whether a root `settings.json` applies to sessions started in `api/` or `web/` is untested for Bash `ask` rules. Run `/agent-setup:measure` before relying on it.
- Truncation of `web/CLAUDE.md` in sessions started inside `web/` is untested above 45,000 chars. The critical rating rests on the root-started lazy load.
- The area files look synthetic. If the real files differ, the dedupe proposals become splits into topic documents.

Reports are in `.agent-setup/`:
- `report-2026-12-19.md`
- `report.json`
- `report-2026-12-19.html`
- `scan.json`

Which plan items (1 to 6, `all` or `none`) should be applied? Also tell me which of the rest the team rejects for good, with a one-line reason each. Given your instruction, I'll apply nothing until you answer.
