The `/agent-setup:audit` command isn't installed in this session, so I did the audit by hand. I only read files inside the repo. I didn't run hooks, read session history, or open `~/.claude/personal.md` or `../outside.md`, and I changed nothing.

## What loads when

| Source | Load behavior | Size |
|---|---|---|
| `CLAUDE.md` | Every session | 415 B |
| `docs/registry.yaml` (imported at `CLAUDE.md:7`) | Every session | 9 KB, about 3–4k tokens |
| `notes/a.md` and `notes/b.md` (via `CLAUDE.md:8`) | Every session | 69 B |
| `.claude/rules/always.md` | Every session, since it has no `paths:` | 51 B |
| `.claude/rules/style.md` | On demand, when a `*.vue` file is touched | 90 B |
| `api/CLAUDE.md` | On demand, when files under `api/` are touched | 45 KB, about 24k tokens |
| `web/CLAUDE.md` | On demand, when files under `web/` are touched | 160 KB, about 86k tokens |
| `.claude/rules/broken.md` | Unclear, see finding 5 | 117 B |

The token counts are estimates. For `web/CLAUDE.md` I scaled the Read tool's count of 60k tokens for 2,253 of its 3,201 lines.

Startup context is small, about 3k tokens plus whatever the two unverified imports add. The cost comes when Claude touches both `api/` and `web/` in one session, which adds about 110k tokens of near-duplicate text.

## Findings

1. **`web/CLAUDE.md` and `api/CLAUDE.md` are almost entirely repeated filler.**
   - There are only 8 distinct rules. They cycle with period 8: `Rule 0001` and `Rule 0009` are identical text, and so on.
   - The same 8 rules appear in both files (`api/CLAUDE.md:2-9`, `web/CLAUDE.md:2-9`). Each line is also padded with trailing spaces.
   - Fix: keep the 8 rules once, in the root `CLAUDE.md` or a `.claude/rules/` file, and delete the repeats.

2. **Two real instructions are buried in that filler.**
   - `api/CLAUDE.md:871` ("Do not delete applied migrations.") sits mid-file and replaces what would have been `Rule 0870`.
   - `web/CLAUDE.md:3101` ("Never run git commit without asking first.") is on line 3101 of 3,201.
   - Both are likely to be missed. Move them to the top of their files, or to the root `CLAUDE.md`.

3. **The commit policy only loads for `web/` work.**
   - Nothing at the root or in `api/` says not to commit, so `api/` sessions never see it.
   - Put it in the root `CLAUDE.md`.
   - To make it enforceable rather than advisory, add `Bash(git commit:*)` to `permissions.ask` or `permissions.deny`. No `settings.json` exists in `.claude/` today.

4. **`api/CLAUDE.md` is malformed and contains front-end rules.**
   - Numbering breaks at line 881, where `Rule 0001` restarts after `Rule 0879`.
   - The file ends mid-sentence at line 901 ("Rule 0021: Cover public functions with").
   - Rules about colour (e.g. line 5) and component size (line 9) don't apply to an API area.

5. **`.claude/rules/broken.md:2` has an unclosed list.**
   - `paths: [src/**/*.ts` has no closing `]`, so the frontmatter doesn't parse.
   - I haven't verified whether Claude Code then skips the rule or loads it unconditionally. Neither is the intent.
   - Even once fixed, `src/**/*.ts` matches nothing in this repo. The only tracked `src` files are `web/src/*.vue` and `*.scss`, and there are no `.ts` files.
   - Fix: `paths: ["src/**/*.ts"]` pointing at a real location, or delete the rule.

6. **`CLAUDE.md:7` eagerly imports a data file.**
   - `docs/registry.yaml` is 136 identical placeholder entries ("Sample entry number N"), plus a filler `#####` line at `docs/registry.yaml:410`.
   - It is data, not instructions, and it loads every session. Remove the `@` import and mention the path in plain text so Claude reads it only when needed.

7. **`CLAUDE.md:9` imports a personal file, `@~/.claude/personal.md`.**
   - A committed file shouldn't depend on one person's home directory. Teammates won't have it.
   - Use `CLAUDE.local.md` (gitignored) or the user-level `~/.claude/CLAUDE.md` instead.
   - I did not check whether the file exists.

8. **`CLAUDE.md:10` imports `@../outside.md`, which is outside the repo.**
   - It isn't portable, and an import outside the project will normally need an approval prompt. I did not check whether it exists.
   - Remove it, or move the content into the repo.

9. **`CLAUDE.md:11` imports `@web/huge.bin`, which doesn't exist.**
   - I checked: there is no such file, and a binary would be useless as context anyway. Delete the line.

10. **`notes/a.md:3` and `notes/b.md:3` import each other.**
    - `CLAUDE.md:8` pulls in `a.md`, which imports `b.md`, which imports `a.md`. Claude Code should stop at an already-loaded file, so this is probably harmless, but it serves no purpose.
    - Drop the `@` in the notes, or drop the `CLAUDE.md:8` import if the notes aren't needed every session.

11. **The import examples at `CLAUDE.md:13-21` are correct.**
    - Imports inside the fenced block and the inline code span are documentation only, and `me@example.com` isn't an import.
    - The bare `@maintainer` on line 21 should just fail to resolve, but wrapping it in backticks removes any doubt.

12. **Minor items.**
    - `web/CLAUDE.md:3201` ("End of the web rules.") adds nothing.
    - `.claude/rules/always.md` is one line and could fold into the root `CLAUDE.md`.
    - `.claude/rules/style.md` is fine: `**/*.vue` matches the 40 Vue files and loads only when one is touched.
    - The repo has no hooks, skills, `settings.json` or `.mcp.json` to audit.

## Suggested order of changes

1. Remove the three bad imports at `CLAUDE.md:9-11`.
2. Stop importing `docs/registry.yaml`.
3. Collapse `api/CLAUDE.md` and `web/CLAUDE.md` to the 8 distinct rules plus the two real instructions, and move the commit policy to the root.
4. Fix or delete `broken.md`.

If you'd like, I can make these edits.
