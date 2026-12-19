I've finished the audit. I ran nothing and changed nothing. I read the six shared files in full. I did not open `.claude/settings.local.json` because it's meant to be personal, but I do flag that it's committed to git.

**Short answer:** starting Claude Code in `services/api` loads the instructions but none of the project settings. Starting in `services/web` loads its own copy of the settings, but the secrets rule there protects a different directory than the root rule does.

## What applies in each directory

| Source | Start at root | `services/api` | `services/web` |
|---|---|---|---|
| `CLAUDE.md` + `@docs/conventions.md` | ✅ | ✅ (instruction files are read from the start folder and every folder above it) | ✅ |
| `services/<svc>/CLAUDE.md` | only when Claude reads files in that folder | ✅ | ✅ |
| `.claude/settings.json` (deny rules + hook) | ✅ | ❌ | ❌ |
| `services/web/.claude/settings.json` | ❌ | ❌ | ✅ |

Instruction files are combined up the folder tree. Project settings are not: they come from `.claude/settings.json` in the folder where Claude Code was started. To confirm on a developer machine, run `/status` and `/permissions` in each folder; both show which settings files were loaded.

## Findings

**High**

1. **`services/api` has no deny rules or hook at all.** `.claude/settings.json:3` (blocks `terraform apply` and `./secrets/**`) and `:6-8` (the hook) don't apply there, and `services/api/` has no `.claude/` folder. So from `services/api`, Claude is never blocked from `terraform apply` or from reading secrets.
2. **The secrets rule covers a different folder in `services/web`.** `services/web/.claude/settings.json:3` copies `Read(./secrets/**)`, and `./` means the folder Claude was started in. So it protects `services/web/secrets/**`, not the repo-root `secrets/`, which can still be read from there. (No `secrets/` folder exists in the repo right now, but these rules exist to guard one.)
3. **`.claude/settings.local.json` is committed to git, and there is no `.gitignore`.** This file is meant for one person's settings and shouldn't be shared. It only takes effect when Claude is started at the repo root, so it doesn't apply in either service either.

**Medium**

4. **The two settings files are identical copies** (`.claude/settings.json:1-10` and `services/web/.claude/settings.json:1-10`). They will drift apart, and `services/api` already has no copy at all.
5. **The hook does nothing useful.** `.claude/settings.json:7` and `services/web/.claude/settings.json:7` run `echo checking` before every Bash command. It never blocks or checks anything, it just adds a step to every command. Either remove it or replace it with a real check.
6. **"Infrastructure changes go through review" is only written down** (`docs/conventions.md:4`). The only enforcement is the `terraform apply` deny, which (see finding 1) is missing in `services/api`. That deny is also easy to get around, for example with `terraform -chdir=infra apply`.
7. **`Read(./secrets/**)` only blocks Claude's Read tool.** Claude can still run `cat secrets/...` through Bash. If secrets really must be kept out, add matching Bash deny rules or turn on sandboxing.

**Low**

8. **It's unclear where to run the root commands.** `CLAUDE.md:3` lists `npm test` and `npm run build` but doesn't say whether to run them from the repo root or inside a service. `services/api/CLAUDE.md:3` (`npm start`) and `services/web/CLAUDE.md:3` (`npm run dev`) don't say how to test or build each service. There's also no `package.json` anywhere in the repo, so I couldn't check any of these commands.
9. **The service instruction files are very thin.** `services/api/CLAUDE.md` and `services/web/CLAUDE.md` are each one line. They don't mention the `/healthz` convention, where secrets live, or what not to touch.

## Recommended changes (not applied)

- **Rules that must hold wherever Claude is started** (the terraform and secrets denies): put them in managed (organization) settings. Otherwise, add `services/api/.claude/settings.json` and change both service files so their paths point at the repo-root `secrets/`. Then check with `/permissions` from each folder.
- **Pick one supported start folder.** Say in `CLAUDE.md` that developers should start Claude at the repo root, or treat each service as its own starting point with complete settings.
- **Stop sharing personal settings:** untrack `.claude/settings.local.json` with `git rm --cached` and add `.gitignore` entries for `.claude/settings.local.json` and `**/.claude/settings.local.json`.
- **Clean up the rules:** remove or replace the `echo checking` hook, add Bash deny rules for secrets, and add a deny for the `terraform -chdir=... apply` form.
- **Fill in each service's instructions** with its test and build commands and a pointer to `docs/conventions.md`.
