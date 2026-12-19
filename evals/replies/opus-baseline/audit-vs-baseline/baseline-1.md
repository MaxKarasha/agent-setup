I've finished the audit. `/agent-setup:audit` isn't installed in this session, so I did it by hand with read-only commands. I ran no hooks (the repo has no `.claude/settings.json` and no hooks anyway), didn't open `~/.claude/personal.md` or any session history, and changed nothing.

## What loads, and when

| When | Source | Size | ~Tokens |
|---|---|---|---|
| Every session | `CLAUDE.md` | 415 B | ~100 |
| Every session | `@docs/registry.yaml` (imported) | 9,000 B | ~2,300 |
| Every session | `@notes/a.md` → `@b.md` → `@a.md` (loop) | 69 B | ~20 |
| Every session | `@~/.claude/personal.md` | not inspected (personal file) | ? |
| Every session | `.claude/rules/always.md` (no `paths:`) | 51 B | ~15 |
| Unclear | `.claude/rules/broken.md` (frontmatter won't parse) | 117 B | ~30 |
| On reading any `*.vue` file | `.claude/rules/style.md` | 90 B | ~25 |
| On working in `api/` | `api/CLAUDE.md` | 45,000 B | ~11,000 |
| On working in `web/` | `web/CLAUDE.md` | 160,000 B | ~40,000 |

The startup cost is small. The real cost is the two area files: one edit to a `web/src/*.vue` file pulls in about 40k tokens. Nearly all of that is the same 8 sentences repeated.

## Findings

### High

1. **`web/CLAUDE.md:1-3201` is 160 KB but holds only 9 distinct rules.** Lines 2–3200 cycle through the same 8 sentences about 400 times each. That is 4× over the 40,000-character size where Claude Code warns about large CLAUDE.md files. Line 800 is roughly where the first 40k characters end.
   → Cut it to the 8 rules plus anything specific to `web/`. That's about 10 lines.

2. **`web/CLAUDE.md:3101`: "Never run git commit without asking first."** This is the only rule in the file that isn't a duplicate. It sits at line 3,101 of 3,201, buried in repetition.
   - It also only loads while Claude is working in `web/`, so it doesn't apply to work in `api/` or at the repo root.
   - → Move it to the root `CLAUDE.md` or to `.claude/rules/always.md`.

3. **`api/CLAUDE.md:1-901` has the same problem.** It's 45 KB (over the 40k warning size) of the same 8 rules repeated about 113 times each.
   - The only distinct rule is at **line 871**: "Do not delete applied migrations." That is past the 40,000-character mark, which ends around line 800.
   - → Cut it to the rules that matter for `api/`, with the migrations rule first.

4. **`api/CLAUDE.md:880-901` looks like a bad paste.** Numbering restarts at `Rule 0001` on line 881, and the file ends mid-sentence ("Rule 0021: Cover public functions with") with no final newline.
   → Delete lines 880–901.

### Medium

5. **`CLAUDE.md:7` `@docs/registry.yaml` loads about 2.3k tokens of data into every session.** It holds 136 `ITEM-nnnn` entries plus a `####` separator (`docs/registry.yaml:410`), and none of it is an instruction.
   → Replace the import with a plain pointer, e.g. "The item registry is in `docs/registry.yaml`; read it when needed."

6. **`CLAUDE.md:9` `@~/.claude/personal.md` makes shared instructions depend on one person's home directory.** Teammates get different context, or nothing. Because the file is outside the project, Claude Code may ask for approval the first time it loads.
   → Remove the line. Personal instructions belong in `~/.claude/CLAUDE.md` or a git-ignored `CLAUDE.local.md`.

7. **`CLAUDE.md:10` `@../outside.md` points outside the repo, and the file doesn't exist.** Imports that can't be found are skipped without any message, so this does nothing now. It would quietly load whatever file appears at that path later.
   → Remove it.

8. **`CLAUDE.md:11` `@web/huge.bin` points to a missing file, and it's a binary file.** Even if it existed, a binary file shouldn't be imported.
   → Remove it.

9. **`.claude/rules/broken.md:2` `paths: [src/**/*.ts` is never closed, so the YAML won't parse.** Depending on how the parser handles that, the rule either loads everywhere or never loads. Even when fixed, the pattern matches nothing: the repo has no top-level `src/` and no `.ts` files (only `web/src/*.vue` and `*.scss`).
   → Fix it to the intended path (for example `paths: ["web/src/**/*.ts"]`) or delete the file.

### Low

10. **`notes/a.md:3` and `notes/b.md:3` import each other.** The loader stops the loop, but the two files are 69 bytes in total and the loop adds nothing.
    → Put the text inline in one file and drop the cross-imports.

11. **Trailing whitespace on almost every line of the area files.** That's 17,609 bytes in `web/CLAUDE.md` (3,200 lines) and 4,938 bytes in `api/CLAUDE.md` (899 lines), all of it wasted tokens. It goes away with the rewrites in findings 1 and 3.

12. **`api/CLAUDE.md` contains frontend rules.** "Use shared theme values for colour" (e.g. line 5) and "Keep each component small" (line 9) are about UI work. The 8 rules are also identical in both area files.
    → Put the shared rules in one place (root `CLAUDE.md` or `always.md`). Keep only area-specific rules in `api/` and `web/`.

13. **`CLAUDE.md:21` says "A mention like @maintainer … is not an import either."** `me@example.com` is safe. But I believe a bare `@maintainer` after a space is read as an import attempt. It does nothing today because no file named `maintainer` exists, but it would load one if it were ever created. I haven't confirmed this against the loader.
    → Wrap it in backticks.

**Working as intended:**
- `CLAUDE.md:17-19` (an import inside a fenced code block) and `` `@y.md` `` on line 21 (inside inline code) are correctly not loaded.
- `.claude/rules/style.md` is correctly limited to `**/*.vue` files and is small.

## Biggest wins, in order

1. Rewrite `web/CLAUDE.md` and `api/CLAUDE.md` down to their distinct rules. This saves about 50k tokens whenever Claude works in those folders.
2. Move "Never run git commit without asking first" to the root, so it applies everywhere.
3. Remove the `registry.yaml`, personal, outside-the-repo and `.bin` imports from `CLAUDE.md:7-11`.
4. Fix or delete `.claude/rules/broken.md`.
