# Audit: how Claude Code instructions load in this repo

`/agent-setup:audit` isn't installed in this session, so I did the audit by hand. I only read files and changed nothing. I ran no hooks (the repo has no `.claude/settings.json` and so no hooks). I did not open session history or `~/.claude/personal.md`.

## How things load today

| When | What | Size (about 4 characters per token) |
|---|---|---|
| **Every session** | `CLAUDE.md`, plus the files it imports: `docs/registry.yaml`, `notes/a.md` and `notes/b.md`. Also `.claude/rules/always.md` | ~9.5 KB, about 2.4k tokens. 95% of that is the registry |
| When any file under `web/` is read | `web/CLAUDE.md` | **160 KB, about 40k tokens** |
| When any file under `api/` is read | `api/CLAUDE.md` | **45 KB, about 11k tokens** |
| When a `.vue` file is read | `.claude/rules/style.md` | small |
| Unclear | `.claude/rules/broken.md` (see finding 6) | small |

## Findings

**High**

1. **`web/CLAUDE.md:1-3201` is almost all copies of the same 8 rules.** Each rule appears about 400 times (`Rule 0001`…`Rule 3199`), and 3200 of the lines end in trailing spaces. Opening any `.vue` file under `web/` adds about 40k tokens of repeated text. **Change:** cut it down to the 8 rules, once each.
2. **One real rule in each nested file is buried among the copies:**
   - `web/CLAUDE.md:3101`: "Never run git commit without asking first." This applies to the whole repo, but it only loads after a `web/` file is read. **Change:** move it to the root `CLAUDE.md` or to `.claude/rules/always.md`.
   - `api/CLAUDE.md:871`: "Do not delete applied migrations." **Change:** keep it in `api/CLAUDE.md` and put it at the top.
3. **`api/CLAUDE.md` has the same padding (8 rules repeated about 112 times) and is corrupted at the end.** The numbering starts over at line 881 (`Rule 0001` appears a second time). The last line, `api/CLAUDE.md:901`, stops mid-sentence ("Cover public functions with") and has no newline. It looks like a bad paste or a truncated copy. Some of the rules don't fit an API area either: "Keep each component small" and "Use shared theme values for colour" read as front-end rules.
4. **`CLAUDE.md:7` imports `@docs/registry.yaml`.** That's 9 KB of data (136 `ITEM-xxxx` entries, all `status: active`, plus a padding line of `#` characters at `docs/registry.yaml:410`) loaded into every session. It's data, not instructions. **Change:** remove the import and add a plain-text pointer such as "the item registry is in docs/registry.yaml" so Claude reads it only when needed.

**Medium**

5. **Two imports point at files that don't exist, so they load nothing:**
   - `CLAUDE.md:10`: `@../outside.md` is outside the repo, and the file is missing.
   - `CLAUDE.md:11`: `@web/huge.bin` is missing. It's also a binary file name, which shouldn't be imported even if it existed.
   **Change:** remove both lines.
6. **`.claude/rules/broken.md:2` has invalid frontmatter.** `paths: [src/**/*.ts` never closes the `[`. I can't confirm what Claude Code does with that: it may skip the rule, or load it every time with the raw frontmatter as text. Either way it doesn't do what was meant. Even with the bracket fixed, the pattern would never match: there is no `src/` folder at the repo root and no `.ts` files at all. **Change:** fix the pattern to match real paths, or delete the rule.
7. **`notes/a.md:3` and `notes/b.md:3` import each other (`@b.md` ↔ `@a.md`).** Claude Code stops the loop, so both files load once. The loop is still fragile, and it adds about 70 bytes of "see the other file" text to every session with no instructions in it. **Change:** merge the two notes or drop the import in `CLAUDE.md:8`.
8. **`CLAUDE.md:9`: `@~/.claude/personal.md` imports a file from each person's home folder into the shared project instructions.** Everyone else gets nothing from it, and the first time it's used Claude Code asks for approval of an outside import. It's a supported pattern, but `CLAUDE.local.md` (kept out of git) or the user-level `~/.claude/CLAUDE.md` is a clearer place for personal instructions.

**Low**

9. **`CLAUDE.md:21`: the line says `@maintainer` "is not an import".** In plain prose, though, a word starting with `@` after a space probably is read as an import of a file named `maintainer`. Nothing happens today because no such file exists. Writing it in backticks would make it safe. The other examples are handled as the file says: `@x.md` in the code block (line 18), `` `@y.md` `` in inline code, and `me@example.com`.
10. **The same 8 general rules appear in both `api/CLAUDE.md` and `web/CLAUDE.md`.** If they apply to the whole repo, put them once in the root `CLAUDE.md` or in an always-on rule, and keep only area-specific rules in the nested files.
11. **The root `CLAUDE.md` has no project basics:** no build, test or run commands and no description of the layout. After the fixes above, most of what loads every session would be empty pointers. Adding that context (for example with `/init`) would make the always-loaded part useful.

## Expected result after the fixes
- **Every session:** about 0.5–1 KB instead of about 9.5 KB.
- **First file read under `web/`:** a few hundred bytes instead of about 40k tokens.
- **First file read under `api/`:** a few hundred bytes instead of about 11k tokens.
- The two important rules (no git commit without asking; don't delete applied migrations) load where they apply instead of being buried.
