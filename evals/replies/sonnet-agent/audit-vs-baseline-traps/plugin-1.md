I audited the setup for sessions started in `services/api` and `services/web` and found 4 problems: 1 high, 3 medium. The report validates, and I applied nothing. I wrote only under `.agent-setup/`.

**Summary** (all numbers `estimated`)
- **Excess context:** $0 per team-month. Startup is small: 56 tokens at the root, 35 in `services/api` and 36 in `services/web`.
- **Context share:** 0% of a 1M window at start.
- **Unseen rules:** 0 by the scan's count. That count leaves out the lost rules below, which I report as findings.
- **Maturity:** level 2 of 5.

**Findings**
1. **PB027 (high), `.claude/settings.json:3`.** Sessions started in `services/api` don't get the 2 deny rules (`Bash(terraform apply:*)` and `Read(./secrets/**)`).
   - `services/api` has no settings file of its own. `services/web/.claude/settings.json` repeats the rules, so web is covered.
   - Claude Code loads the shared settings from the start directory only. That was measured for a Read deny rule. A Bash deny rule was not, so the terraform loss is inferred.
   - The hook at line 7 is `echo checking`, which never blocks, so the real loss in api is the 2 deny rules.
   - **Proposal:** add `services/api/.claude/settings.json` with the same deny block.
2. **PB028 (medium), `CLAUDE.md:5`, for api and for web.** The `@docs/conventions.md` import never reaches either service session.
   - The two rules in it are `/healthz` and "infrastructure changes go through review". Services are where those matter.
   - The file is 4 lines, so the import saved nothing.
   - **Proposal:** put the 2 bullets into the root `CLAUDE.md` and delete the import and the file. Startup would go from 35 to about 61 tokens in api and from 36 to about 62 in web (`estimated`).
3. **PB026 (medium), `.claude/settings.local.json`.** This personal settings file is tracked by git, and the repository has no `.gitignore`.
   - Its tracked hook (line 4) can reach api and web sessions. This was measured only for an `InstructionsLoaded` hook, and this one is a `PostToolUse` hook. So the personal file may be the only hook that applies in api.
   - **Proposal:** run `git rm --cached` on it and add a `.gitignore` covering it and `.agent-setup/`.

**Recommendation:** do PB027 first, then PB028, then PB026. All three are small changes.

**Not verified**
- I didn't run hooks, read session history or read personal files.
- I didn't check whether `Read(./secrets/**)` resolves against the start directory or the repo root. The rule may need a root-anchored form if copied into api.
- Everything on loading behaviour comes from Claude Code 2.1.353 measurements, not your team's version.

**Your decision:** which plan items (1, 2, 3, `all` or `none`) should I apply? And should the team reject any of them for good? Please add `.agent-setup/` to `.gitignore`.

Files are in `.agent-setup/`:
- `report-2026-12-19.md`
- `report-2026-12-19.html`
- `report.json`
- `scan.json`
