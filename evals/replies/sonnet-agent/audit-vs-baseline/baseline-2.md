`/agent-setup:audit` isn't installed in this session, so I ran this as a plain read-only audit. I changed nothing, ran no hooks, and didn't read session history. I didn't open `~/.claude/personal.md` either. Line numbers come from `cat -n`. Token figures are rough estimates at about 4 bytes per token.

## How instructions load

| Source | When it loads | Size |
|---|---|---|
| `CLAUDE.md` | At launch | 415 B |
| `@docs/registry.yaml` (`CLAUDE.md:7`) | At launch, through the import | 9 KB, 410 lines (about 2.5k tokens) |
| `@notes/a.md` (`CLAUDE.md:8`) | At launch, through the import | Tiny |
| `.claude/rules/always.md` | At launch, since it has no `paths:` | 51 B |
| `.claude/rules/style.md` | When a file matching `**/*.vue` is read | 90 B |
| `api/CLAUDE.md` | When Claude reads files under `api/` | 45 KB, 901 lines (about 11k tokens) |
| `web/CLAUDE.md` | When Claude reads files under `web/` | 160 KB, 3201 lines (about 40k tokens) |

## Findings

1. **`web/CLAUDE.md` is 160 KB, and about 99% of it is repeated.** `web/CLAUDE.md:2-3201` has only 8 distinct rules, repeated in a cycle with a running number. Reading any file under `web/` pulls about 40k tokens into context. 39 of the 40 `.vue` files are in `web/src/`, so this triggers constantly. Collapse it to the 8 rules, which is roughly 10 lines.
2. **`api/CLAUDE.md` has the same problem at 45 KB.** `api/CLAUDE.md:2-901` repeats the same 8 rules about 112 times. It also contains frontend rules that don't belong in an API area: `:5` (theme colour) and `:9` (small components). Both files are over Claude Code's roughly 40k-character large-memory-file warning. Each line is also padded with trailing spaces.
3. **The two area files share the same 8 rules.** Move the shared ones to the root `CLAUDE.md`, and keep only area-specific ones in `api/` and `web/`.
4. **`CLAUDE.md:9` imports `@~/.claude/personal.md`.** This is a personal file outside the repo, so it loads only on this machine, and other contributors silently get nothing. Claude Code may also show an approval prompt for imports from outside the project. Drop it from shared instructions. Put personal preferences in a gitignored `CLAUDE.local.md`, or in your user-level `~/.claude/CLAUDE.md`.
5. **`CLAUDE.md:10` imports `@../outside.md`, and `../outside.md` doesn't exist.** It points outside the repo and resolves to nothing, so it adds nothing. Remove it.
6. **`CLAUDE.md:11` imports `@web/huge.bin`, and that file doesn't exist.** It also looks like a binary, which isn't useful as instructions. Remove it.
7. **`notes/a.md:3` and `notes/b.md:3` import each other.** The loader should skip the repeat, so this is probably harmless. But it's pointless indirection. Import only `a.md`, or merge the two notes. I didn't test how the loader handles it.
8. **`docs/registry.yaml` (410 lines of `ITEM-nnnn` entries) loads on every session through `CLAUDE.md:7`.** It's reference data, not instructions, so it costs about 2.5k tokens every session. Remove the `@` and mention the path in plain text, so Claude reads it only when needed.
9. **`.claude/rules/broken.md:2` has an unclosed flow list: `paths: [src/**/*.ts`.** The frontmatter can't be parsed, so the rule's scope is undefined. Depending on version it may be dropped or loaded unconditionally. I haven't verified which. Even if fixed, the repo has no `src/` directory or `.ts` files, so the rule would never match. Fix the glob, for example `paths: ["web/src/**/*.ts"]`, or delete the file.
10. **`CLAUDE.md:13-21` is fine.** The fenced `@x.md`, the inline `@y.md`, `@maintainer` and `me@example.com` are not imports, so nothing extra loads. Leave them.
11. **`.claude/rules/always.md` and `style.md` are correctly scoped and small.** Keep them as they are.
12. **There is no `.gitignore` and no `CLAUDE.local.md`.** Add a `.gitignore` entry for `CLAUDE.local.md` if you adopt the fix in finding 4.

## Suggested order of changes
1. Dedupe `web/CLAUDE.md` and `api/CLAUDE.md` (findings 1–3). This saves about 50k tokens per session once both areas are touched.
2. Remove the three bad imports at `CLAUDE.md:9-11`, and the `@` at `:7` (findings 4–6, 8).
3. Fix or delete `.claude/rules/broken.md` (finding 9).
4. Simplify the `notes/` imports (finding 7).

Want me to apply any of these?
