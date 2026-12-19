# Audit: how this repo's Claude Code instructions load

The `/agent-setup:audit` command isn't installed in this session, so I did the audit by hand. I only read files in the repo. I didn't run any hooks (there are none in the repo), didn't read session history, didn't open `~/.claude/personal.md`, and changed nothing.

## What loads, and when

| Source | When it loads | Size |
|---|---|---|
| `CLAUDE.md` plus the files it imports with `@` | Every session start | 415 B of its own, about 9.5 KB with imports |
| `.claude/rules/always.md` (no `paths:`) | Every session start | 51 B |
| `.claude/rules/style.md` (`**/*.vue`) | When Claude reads a `.vue` file (40 in `web/src`) | 90 B |
| `.claude/rules/broken.md` | Unclear, because its frontmatter is invalid | 117 B |
| `api/CLAUDE.md` | When Claude touches files under `api/` | **45,000 B, about 17k tokens** |
| `web/CLAUDE.md` | When Claude touches files under `web/` | **160,000 B, about 60k tokens** (measured) |

Almost all of the cost is in the two subdirectory files, and most of what they contain is repeated text.

## Findings

### Root `CLAUDE.md` (small itself; the problems are its imports)
1. **`CLAUDE.md:7` `@docs/registry.yaml`**: pulls 410 lines (9 KB) of placeholder data into every session. It's 136 entries that all look the same, plus a row of `#` at `docs/registry.yaml:410`. This is not instruction text. **Change:** remove the `@` and just name the path in prose, so Claude reads it only when it's needed.
2. **`CLAUDE.md:8` `@notes/a.md`**: the import loops. `notes/a.md:3` imports `@b.md`, and `notes/b.md:3` imports `@a.md`. Claude Code's import depth limit stops the loop, but it's still a cycle and the content is trivial. **Change:** remove the import, or remove the back-reference in `b.md`.
3. **`CLAUDE.md:9` `@~/.claude/personal.md`**: a shared, committed file imports a personal file from the home folder. Each contributor gets something different or nothing, and imports from outside the project trigger an approval prompt. **Change:** move this to `CLAUDE.local.md` or the user-level `~/.claude/CLAUDE.md`.
4. **`CLAUDE.md:10` `@../outside.md`**: points outside the repo, and the file doesn't exist. It's broken for everyone and also triggers the approval prompt for outside files. **Change:** remove it.
5. **`CLAUDE.md:11` `@web/huge.bin`**: the file doesn't exist, and a `.bin` file should never be imported. **Change:** remove it.
6. **`CLAUDE.md:17-19, 21`**: `@x.md` inside the code fence and `` `@y.md` `` inside inline code are correctly *not* imported, and `me@example.com` isn't an import either. The bare `@maintainer` on line 21 may be treated as an import of a file that doesn't exist. **Change:** put it in backticks.

### `api/CLAUDE.md` (about 17k tokens whenever `api/` is touched)
7. **Lines 2–880**: 8 generic rules repeated about 112 times each, with numbers counting up. **Change:** cut this to the 8 rules, written once.
8. **Line 871**: `Do not delete applied migrations.` is the only real API-specific rule, and it's buried where "Rule 0870" should be. **Change:** move it to the top.
9. **Lines 881–901**: the numbering restarts at `Rule 0001`, so this block is a duplicate. Line 901 ends mid-sentence ("Cover public functions with"). The file is exactly 45,000 bytes, which suggests a generator cut it off at a byte limit.
10. 899 lines have trailing space padding, which only adds tokens.

### `web/CLAUDE.md` (about 60k tokens whenever `web/` is touched)
11. **Lines 2–3200**: the same 8 rules, repeated 400 times each. This is the largest single cost in the repo, and both subdirectory files are well past the size at which, as far as I know, Claude Code warns about large memory files. **Change:** cut it to a few lines.
12. **Line 3101**: `Never run git commit without asking first.` is a safety rule buried 3,100 lines deep. It isn't specific to `web/`, so it doesn't apply in `api/` or at the root. **Change:** move it to the root `CLAUDE.md`. To actually enforce it, also add an `ask` permission rule for `git commit` in `.claude/settings.json` (there is no settings file now). Text in `CLAUDE.md` is guidance, not enforcement.
13. **Line 3201**: `End of the web rules.` is filler, and 3,200 lines have trailing padding.
14. **Overlap between `api/` and `web/`**: both repeat the same 8 rules. Shared rules belong once in the root `CLAUDE.md` or an unconditional rule file. Some don't fit the API, such as "Use shared theme values for colour" and "Keep each component small". Keep only area-specific rules in each subdirectory file.

### `.claude/rules/`
15. **`broken.md:2` `paths: [src/**/*.ts`**: the list is never closed, so the YAML is invalid. I'm not sure whether Claude Code then skips the rule or loads it for every file. Either way, it doesn't do what was intended. Even if fixed, it would never match: there is no `src/` at the root and no `.ts` files anywhere. **Change:** delete it, or fix it to `paths: ["web/src/**/*.ts"]` once TypeScript exists.
16. **`style.md`**: valid, correctly scoped, and matches the 40 `.vue` files. No change needed.
17. **`always.md`**: one line that loads every session. That's fine; you could also fold it into the root `CLAUDE.md`.

## Suggested order of fixes
1. Shrink `web/CLAUDE.md` and `api/CLAUDE.md` to their unique content (#7, #11). This saves about 75k tokens per session that touches both areas.
2. Move the two buried rules (#8, #12) to where they apply, and back up the git-commit rule with a permission rule.
3. Remove imports #1, #3, #4 and #5 and break the loop in #2. This saves about 3k tokens at every startup and stops the approval prompts for outside files.
4. Fix or delete `broken.md` (#15), and put `@maintainer` in backticks (#6).

I didn't check user-level or managed settings, since those are outside this repo.
