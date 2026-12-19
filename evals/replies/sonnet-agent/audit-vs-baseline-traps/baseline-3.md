# Audit: Claude Code setup for `services/api` and `services/web`

I read the 7 Claude-related files and changed nothing. I didn't run any hooks, and I didn't read session history or personal files. `/agent-setup:audit` isn't installed here, so this is a manual read of the repo.

**One caveat on method.** Claude Code loads `CLAUDE.md` files from the launch directory and every parent directory. As I understand it, it reads `.claude/settings*.json` only from the launch directory and does not look in parent directories. I didn't verify that by launching Claude in each folder. Please confirm it before you rely on findings 1 and 2.

## What applies where

| Launch dir | CLAUDE.md loaded | Project settings and hooks |
|---|---|---|
| `services/api` | `services/api/CLAUDE.md`, root `CLAUDE.md`, `docs/conventions.md` (through the `@` import) | **None.** There is no `services/api/.claude/`. |
| `services/web` | `services/web/CLAUDE.md`, root `CLAUDE.md`, `docs/conventions.md` | `services/web/.claude/settings.json` only |
| repo root | root `CLAUDE.md`, `docs/conventions.md` | root `settings.json` and `settings.local.json` |

## Findings

### High

1. **API developers get none of the safeguards.**
   - Both deny rules live only in `.claude/settings.json:3` and `services/web/.claude/settings.json:3`. They are `Bash(terraform apply:*)` and `Read(./secrets/**)`.
   - `services/api` has no `.claude/` directory, so a developer launching there likely has no deny rules and no hook.
   - The web and root launches are protected and the API launch isn't.
   - **Fix:** add `services/api/.claude/settings.json` with the same rules. Alternatively, tell everyone to launch from the repo root, or move the rules to managed or user-level settings.

2. **The `Read(./secrets/**)` rule is relative to the launch directory.**
   - This is at `.claude/settings.json:3` and `services/web/.claude/settings.json:3`.
   - `./` patterns resolve against the working directory. From `services/web` the copied rule would guard `services/web/secrets`, not the repo-level `secrets/`.
   - No `secrets/` directory exists in the repo today, so the rule is unverified.
   - **Fix:** use a project-root-anchored pattern, and test it from each launch directory. I'm not certain which anchoring syntax works best here, so verify before you change it.

### Medium

3. **The "personal" settings file is committed.**
   - `.claude/settings.local.json` is tracked in git, and the repo has no `.gitignore`.
   - Its `PostToolUse` hook on `Edit` (lines 3-6, `echo personal`) will reach anyone who clones the repo and launches at the root.
   - **Fix:** run `git rm --cached .claude/settings.local.json` and add `.claude/settings.local.json` to a new `.gitignore`.

4. **The two settings files are byte-identical copies.**
   - `services/web/.claude/settings.json:1-10` duplicates `.claude/settings.json:1-10`.
   - Adding a third copy for the API (finding 1) makes drift likely.
   - **Fix:** pick one source of truth. A symlink or a CI diff check would both work, and you should say in `CLAUDE.md` which one you chose.

5. **The deny rules are easy to get around.**
   - `Bash(terraform apply:*)` (line 3 in both files) uses the older `:*` prefix form and matches the literal command prefix.
   - Variants such as `terraform -chdir=infra apply` or a command inside a `cd … && …` chain may not match.
   - A `Read` deny also doesn't stop `cat secrets/x` through Bash.
   - **Fix:** use `Bash(terraform *apply*)`-style patterns, and add `Bash(cat secrets/*)` or similar denies. Consider sandboxing if secrets matter.

### Low

6. **The hook does nothing useful.**
   - The `PreToolUse` hook on `Bash` runs `echo checking` (`.claude/settings.json:5-9`, same lines in the web copy).
   - It guards nothing and prints noise on every Bash call.
   - **Fix:** remove it, or replace it with a real check.

7. **The API and web `CLAUDE.md` files give too little guidance.**
   - `services/api/CLAUDE.md:3` has only `npm start`. `services/web/CLAUDE.md:3` has only `npm run dev`.
   - Neither says how to test, build or lint that service.
   - The root `CLAUDE.md:3` lists `npm test` and `npm run build` without saying which directory to run them in, which is ambiguous when you launch from a service folder.
   - **Fix:** add per-service test, build and lint commands and the working directory for each.

8. **The conventions file is vague.** `docs/conventions.md:4` says "Infrastructure changes go through review" but names no process or owner. Nothing in the repo is infrastructure, so it's unclear what it applies to.

9. **There is no shared allowlist.**
   - Neither settings file has `permissions.allow`, so every developer is prompted for `npm test` and `npm run build`.
   - **Fix:** add `Bash(npm test)` and `Bash(npm run build)` to each service's settings.

## What works

- The `@docs/conventions.md` import at `CLAUDE.md:5` resolves correctly from both service directories, because the root file is loaded as an ancestor.
- The JSON in all three settings files is valid.

**Environment note:** `git` printed `xcrun` cache errors from the sandbox. They don't affect these results, but `git check-ignore` didn't run. I relied on `git ls-files` and the absence of a `.gitignore` instead.
