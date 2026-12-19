# Audit: Claude Code setup for sessions started in `services/api` or `services/web`

I changed nothing, ran no hooks, and read no session history or personal files. I only read the 7 tracked config and doc files. The `/agent-setup:audit` command isn't installed here, so I did this by hand.

## What applies where

| Source | Started in `services/api` | Started in `services/web` |
|---|---|---|
| `CLAUDE.md` (root) and `@docs/conventions.md` | Yes (parent `CLAUDE.md` files are loaded, and the import resolves relative to the root file) | Yes |
| `services/api/CLAUDE.md` | Yes | No |
| `services/web/CLAUDE.md` | No | Yes |
| `.claude/settings.json` (root) | **Probably not** (see caveat) | **Probably not** |
| `services/web/.claude/settings.json` | No | Yes |
| `.claude/settings.local.json` | **Probably not** | **Probably not** |

Caveat: I believe `CLAUDE.md` files load by walking up the directory tree, but `.claude/settings*.json` is read only from the directory where Claude starts. That comes from my understanding of Claude Code, not from anything I ran here. Please confirm it by starting a session in each directory and checking `/permissions` and `/hooks`.

## Findings

1. **`services/api` probably gets no deny rules or hooks.**
   - There is no `services/api/.claude/` directory.
   - If settings don't walk up, `.claude/settings.json:3-4` (`terraform apply` and `secrets/**` denies) does not protect api developers.
   - Only the two `CLAUDE.md` files reach them, and those are advisory.

2. **`services/web/.claude/settings.json:1-10` is a byte-for-byte copy of the root `.claude/settings.json:1-10`.**
   - Web developers do get the denies, but the duplicate will drift when either copy is edited.
   - If a session does load both files, the `PreToolUse` hook is registered twice, because hook arrays merge.

3. **`Read(./secrets/**)` (`.claude/settings.json:3`, `services/web/.claude/settings.json:3`) changes meaning with the directory.**
   - A `./` path in a permission rule is relative to the working directory.
   - From `services/web` it points at `services/web/secrets/**`, not a repo-root `secrets/`.
   - No `secrets/` directory is tracked, so I can't tell which location is intended.
   - `Read` denies also don't stop `Bash` commands like `cat secrets/x`.

4. **The `PreToolUse` hook is a placeholder.**
   - It is `echo checking` on every `Bash` call (`.claude/settings.json:5-9`, `services/web/.claude/settings.json:5-9`).
   - It enforces nothing and adds noise. It looks like a template, not a real guard.

5. **`.claude/settings.local.json` is committed to git.**
   - It is a personal-override file, but `git ls-files` lists it, and there is no `.gitignore` in the tracked files.
   - Its `PostToolUse` hook (`:2-6`, `echo personal`) will run for anyone who clones and starts at the repo root.
   - It does nothing for api or web sessions.

6. **The command docs don't match where developers start.**
   - Root `CLAUDE.md:3` says `npm test` and `npm run build` with no directory.
   - `services/api/CLAUDE.md:3` and `services/web/CLAUDE.md:3` only give the run command.
   - No `package.json` is tracked, so I can't confirm any of these commands work from a service directory.
   - The service files have no test, build, lint or `/healthz` guidance, even though `docs/conventions.md:3` sets the `/healthz` convention.

7. **`docs/conventions.md:4` ("Infrastructure changes go through review") is not actionable.**
   - It doesn't say what counts as infrastructure or who reviews it.
   - The only matching technical guard is the `terraform apply` deny, and no Terraform files are tracked.
   - The deny also matches only that exact prefix, so a form like `terraform -chdir=x apply` may not match it. Please verify.

## Recommended changes (none applied)

- **Settings coverage:**
  - Add a `.claude/settings.json` to `services/api` so it has the same guardrails as web.
  - Or, preferably, decide that the repo root is the supported launch directory and say so in `CLAUDE.md`.
  - Don't keep two hand-copied settings files.
- **Secrets rule:**
  - Replace `./secrets/**` with a rule that means the same thing from every directory, after you confirm where secrets live.
  - Cover the `Bash` path too, for example with a sandbox or a `Bash(cat secrets/*)` deny.
- **Hook:** Remove `echo checking`, or replace it with a real check such as blocking `terraform apply`.
- **Local settings:** Run `git rm --cached .claude/settings.local.json` and add `.claude/settings.local.json` to `.gitignore`. Move any shared hook into `settings.json`.
- **Per-service `CLAUDE.md` files:** Add the exact test, build, lint and health-check commands for each service, with the directory to run them from. Fix or qualify the root `CLAUDE.md:3` commands.
- **Conventions:** Make `docs/conventions.md:4` concrete, with the paths it covers and the review process.
