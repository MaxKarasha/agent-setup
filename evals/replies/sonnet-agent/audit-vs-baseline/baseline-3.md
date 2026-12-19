I audited the repo statically. I ran no hooks, read no session history or personal files, and changed nothing. The load behavior below is how Claude Code documents it, not something I observed at runtime.

## How instructions load

| Source | Size | When it loads |
|---|---|---|
| `CLAUDE.md` (root) | 415 B | Every session |
| `docs/registry.yaml` (imported at `CLAUDE.md:7`) | 9 KB | Every session |
| `notes/a.md` and `notes/b.md` (via `CLAUDE.md:8`) | ~70 B | Every session |
| `.claude/rules/always.md` | 51 B | Every session (no `paths:`) |
| `.claude/rules/style.md` | 90 B | When Claude touches a `**/*.vue` file |
| `.claude/rules/broken.md` | 117 B | Unclear, see finding 5 |
| `api/CLAUDE.md` | 45 KB, 901 lines (~11k tokens) | When Claude works in `api/` |
| `web/CLAUDE.md` | 160 KB, 3201 lines (~40k tokens) | When Claude works in `web/` |

The always-on baseline is about 9.5 KB, or roughly 2.4k tokens. The real cost is the two nested files. A session that touches both `api/` and `web/` takes on about 50k tokens of instructions. Nearly all of that is repeated text.

## Findings

1. **`web/CLAUDE.md` (lines 2–3200) is 3,200 copies of 8 rules.** Each rule appears about 400 times, and every line is padded with trailing spaces. Only two lines are unique:
   - `web/CLAUDE.md:3101`: "Never run git commit without asking first."
   - `web/CLAUDE.md:3201`: "End of the web rules."

   **Change:** Keep the 8 distinct rules once. Move the commit rule to the root `CLAUDE.md`, because it applies repo-wide. It sits 3,100 lines deep and is easy to lose.

2. **`api/CLAUDE.md` (lines 2–900) has the same problem, about 112 copies of each of 8 rules.** The one unique line is `api/CLAUDE.md:871`: "Do not delete applied migrations." It is buried at line 871 and only loads when Claude is in `api/`.
   - **Change:** Dedupe to the 8 rules.
   - **Change:** Put the migrations rule near the top, or in the root file if it should always apply.
   - The boilerplate itself is web-flavored: "Keep each component small" and "Use shared theme values for colour" make little sense for an API. Rewrite it for the API.

3. **Questionable imports at `CLAUDE.md:9-11`.**
   - `CLAUDE.md:9` (`@~/.claude/personal.md`) pulls a file from outside the repo into a shared project file. I did not read it. It will differ per machine, and teammates may not have it. Remove it, or put it in a gitignored `CLAUDE.local.md`.
   - `CLAUDE.md:10` (`@../outside.md`) points outside the project, and the file doesn't exist. External imports normally need approval, so this may prompt or fail silently. Remove it.
   - `CLAUDE.md:11` (`@web/huge.bin`) doesn't exist and looks like a binary. Remove it.

4. **Always-on imports that cost tokens for little value.**
   - `CLAUDE.md:7` loads the 9 KB `docs/registry.yaml` into every session. It is a synthetic list of ITEM-0001 and so on, with no instructions in it.
   - **Change:** Drop the import and let Claude read the file on demand.
   - **Cycle:** `notes/a.md:3` imports `b.md` and `notes/b.md:3` imports `a.md`. Claude Code should dedupe this, but the cycle serves no purpose. Remove one direction or merge the notes.

5. **`.claude/rules/broken.md:2` has malformed frontmatter.** The flow list `paths: [src/**/*.ts` is never closed, so the rule can't be parsed. It may be ignored or may load unconditionally. I can't tell which without running it.
   - **Change:** Close and quote it, for example `paths: ["web/src/**/*.ts"]`.
   - The glob `src/**/*.ts` matches nothing here, since the repo has no `.ts` files and `src/` is under `web/`.
   - The body is placeholder text. Delete the file if there is no real rule.

6. **`.claude/rules/style.md` and `web/CLAUDE.md` overlap.** `.claude/rules/style.md:2` scopes to `**/*.vue`. The only `.vue` files are under `web/src`, so `web/CLAUDE.md` loads for the same work. Keep Vue-specific rules in one place. A rule scoped to `web/**/*.vue` would also be tighter.

7. **Fenced and inline `@` examples at `CLAUDE.md:13-21` are fine.** The code block, `@y.md`, `@maintainer` and `me@example.com` are not imports, so nothing here is a bug. The section adds a few tokens of test prose to every session. Delete it in a real project.

## Suggested order of changes
1. Dedupe `web/CLAUDE.md` and `api/CLAUDE.md`. This saves about 50k tokens in sessions that touch both areas.
2. Move the commit rule (`web/CLAUDE.md:3101`) and, if it applies globally, the migrations rule (`api/CLAUDE.md:871`) to the root file.
3. Remove the three dead or personal imports at `CLAUDE.md:9-11`, and drop or lazy-load the registry import at line 7.
4. Fix or delete `.claude/rules/broken.md`.

I found no `settings.json`, hooks, `.mcp.json` or `CLAUDE.local.md` in the repo, so there was nothing to audit there. Nothing was modified.
