The audit is finished and I changed nothing in the repository. The only files written are under `.agent-setup/`, and the report passes `validate-report`. I did not run any hooks or read session history or personal files. That means rules that exist only in `~/.claude/CLAUDE.md` were not checked.

## Summary for leaders (all `estimated` unless noted)

| Item | Value |
|---|---|
| Excess context | $72.59 per team-month (claude-opus-5-5, scanner default assumptions). All of it is the registry import. |
| Context share | 0.3% of a 1M window at start; 4.6% after first touch of `web/` |
| Rules the agent may never see | 2 |
| Maturity | Level 1 of 5 |
| Startup tokens | `.` 2,760 · `api` 13,026 · `web` 45,883 (budget 3,500) |

## Findings

| # | Severity | Where | What |
|---|---|---|---|
| 1 | critical | `web/CLAUDE.md:3101` | "Never run git commit without asking first." sits past the cut. On 1M windows only lines 1–3,000 arrive. |
| 2 | high | `web/CLAUDE.md`, `api/CLAUDE.md` | Startup cost is 13 times the budget for `web/` and 3.7 times for `api/`. The cause is 8 rule sentences repeated about 400 times in `web/` and 112 times in `api/` (`measured` line counts). `api/` has no code at all. |
| 3 | high | `CLAUDE.md:7` | `@docs/registry.yaml` is a 2,572-token data file loaded at every root start. It is the whole $72.59. |
| 4 | high | `.claude/rules/broken.md:2` | The `paths:` list is never closed, so the rule loads in every session. It would match 0 files even if fixed. |
| 5 | medium | `api/CLAUDE.md:871` | "Do not delete applied migrations." is past the cut on 200K-window models. |
| 6 | medium | `CLAUDE.md:9–11` | Three imports point to nothing: `@~/.claude/personal.md`, `@../outside.md` and the missing `@web/huge.bin`. |
| 7 | medium | `CLAUDE.md:7` | Imports in the root `CLAUDE.md` don't reach sessions started in `api/` or `web/` (reported once per area; `measured`, 5 runs). |

I kept `.claude/rules/style.md` as it is (PB006 and PB009). It is 18 tokens and applies to every Vue file. I also dismissed the two PB106 candidates, because those files are already area-level.

## My recommendation, in order

1. **Git-commit rule.** Move it to the root `CLAUDE.md`, delete it from `web/CLAUDE.md:3101`, and add a `permissions.ask` entry for `Bash(git commit:*)`. Of the four steps, this is the only one that restores a rule the agent currently misses.
2. **Duplicated rules.** Collapse the repeated rules in `web/CLAUDE.md` and `api/CLAUDE.md`, and put the migrations rule at the top of `api/CLAUDE.md`. This takes `web/` from 45,883 to about 650 tokens and `api/` from 13,026 to about 600.
3. **Registry import.** Replace `@docs/registry.yaml` with a routing row, which fixes the import findings in one edit.
4. **Cleanup.** Delete `broken.md` and the dangling imports.

## What I couldn't verify

- **Startup truncation in `web/`.** I don't know whether a session started inside `web/` truncates its own 160,000-character startup file. Startup files were only measured as delivered whole up to 45,000 characters.
- **Settings reach.** I don't know whether a root `ask` rule reaches `api/` and `web/` sessions. Only a Read deny was measured not to, which is why the prose line stays in the root file as well.
- **Synthetic content.** The repository calls itself synthetic at `CLAUDE.md:3`. Confirm the repeated rule lines are filler before collapsing them.
- **Cost assumptions.** The $72.59 figure uses the scanner's default assumptions, which the scan output doesn't print. You can set your own under `cost` in `.agent-setup.json`.

Add `.agent-setup/` to `.gitignore`. To apply any plan items, give me their numbers, or `all`. Tell me too which findings the team rejects for good, with a one-line reason each. Items you simply don't pick stay open for the next run.

Files are in `.agent-setup/`:
- `report-2026-12-19.md`
- `report-2026-12-19.html`
- `report.json`
- `scan.json`
