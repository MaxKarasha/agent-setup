The audit found four issues. The deny rules and the shared conventions both fail to reach sessions started in a subdirectory. `agent-setup validate-report` passes, and all four scan findings are covered. Nothing was applied, no hooks were run, and no personal or session files were read (the scan used an empty home directory).

## Summary (all numbers estimated)
- **Excess context:** $0 per team-month.
- **Context share:** 0% of a 1M window at start.
- **Rules the agent may never see:** 0 by the scan's count. That count misses the rules lost to loading behaviour, which are in the findings below.
- **Maturity:** level 2 of 5.
- **Startup size:** 56 tokens at the root, 35 in `services/api`, 36 in `services/web`.

## Findings
1. **PB027, high, `.claude/settings.json:3`:** Sessions started in `services/api` run without the root deny rules `Bash(terraform apply:*)` and `Read(./secrets/**)`.
   - **Why:** Claude Code reads the shared settings from the start directory only. That was measured for a Read deny rule and a hook; the Bash deny was not tested.
   - **Why it matters:** `services/api/.claude/settings.json` doesn't exist. `services/web/.claude/settings.json:3` has a hand-made copy, so web is covered.
   - **The lost hook:** The hook that is lost (`.claude/settings.json:7`) is `echo checking`. It can't block anything, so the deny rules are the real loss.
   - **Fix:** Create the api settings file with the two deny rules and leave the echo hook out.
2. **PB026, medium, `.claude/settings.local.json`:** git tracks the personal settings file, and its line 4 runs a hook (`echo personal`) for everyone who clones.
   - **Why it matters:** The scan notes that a root local hook still applies in subdirectories. This was measured for one hook type only. So in `services/api` the personal hook probably runs while the team's deny rules don't.
   - **Fix:** Untrack the file and add a `.gitignore`.
3. **PB028, medium, `CLAUDE.md:5`, `services/api`:** `@docs/conventions.md` doesn't load for sessions started in `services/api`. Imports in an ancestor `CLAUDE.md` don't load below it (measured, 5 runs). The lost lines are `/healthz` and "infrastructure changes go through review", about 32 tokens.
4. **PB028, medium, `CLAUDE.md:5`, `services/web`:** The same two lines are missing in `services/web`.
   - **Why it matters:** Web has the terraform deny but not the reason for it.
   - **Fix for both:** Fold `docs/conventions.md` into the root `CLAUDE.md`, or copy its lines into each area file.

## Recommendation
Do PB027 first: add the deny rules to `services/api/.claude/settings.json`. Then PB028 with the root-file fold, which fixes both areas in one edit. Then PB026. Each is under an hour.

## Not verified
- The Bash deny wasn't tested in a subdirectory.
- How `./secrets/**` resolves from a subdirectory wasn't tested, and the repository has no `secrets/` directory.
- Whether an `@import` inside an area `CLAUDE.md` loads wasn't tested, so I proposed a copy.
- There is no source code or `package.json`, so the `npm` commands couldn't be checked.

## Your decisions
- `.agent-setup/` currently shows as untracked. Please add it to `.gitignore`.
- Which plan items should I apply: numbers, `all` or `none`? Also tell me which, if any, the team rejects for good, with a one-line reason each. I'll apply only after you answer.

Reports are in `.agent-setup/`: `report.json`, `report-2026-12-19.md` and `report-2026-12-19.html`.
