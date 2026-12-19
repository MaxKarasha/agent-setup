I've finished the audit. I read the 6 instruction and shared-settings files and listed the files in the repo. I did not run the hook, open session history, or read `.claude/settings.local.json`, which is a personal settings file. Nothing was changed.

## What loads in each directory

| | Started in `services/api` | Started in `services/web` |
|---|---|---|
| Root `CLAUDE.md` and imported `docs/conventions.md` | ✅ loaded (Claude Code searches parent folders for `CLAUDE.md`) | ✅ loaded |
| Service `CLAUDE.md` | ✅ `services/api/CLAUDE.md` | ✅ `services/web/CLAUDE.md` |
| Root `.claude/settings.json` (deny rules and hook) | ❌ not applied | ❌ not applied |
| Service `.claude/settings.json` | none exists | ✅ `services/web/.claude/settings.json` |

`CLAUDE.md` files are found by searching upward from where Claude starts. Shared settings in `.claude/settings.json` are not: they're read only from the start directory. As far as I know this is how Claude Code works, but I didn't test it here. You can check by running `/memory`, `/permissions` and `/hooks` from each service directory.

## Findings

**1. `services/api` has no safety rules at all (high).** There is no `services/api/.claude/`. A developer who starts there doesn't get the `terraform apply` or `secrets` deny rules from `.claude/settings.json:3`. That's the only thing in the repo that enforces `docs/conventions.md:4` ("Infrastructure changes go through review").

**2. `services/web` uses a full copy of the root settings (medium).** `services/web/.claude/settings.json:1-10` matches `.claude/settings.json:1-10` line for line. That's the only reason web gets the protections, and the two files will drift apart as soon as someone edits only one.

**3. The secrets rule doesn't cover the root `secrets/` folder from a service (high).** In `Read(./secrets/**)` (`.claude/settings.json:3` and `services/web/.claude/settings.json:3`), a path starting with `./` is relative to the directory Claude started in. From `services/web` it protects `services/web/secrets/`, not the repo's `secrets/`, which can still be read as `../../secrets/...`. Also, a `Read(...)` deny only blocks the Read tool. Shell commands like `cat` aren't covered unless you also block them through the sandbox's filesystem settings.

**4. The terraform rule is easy to get around (medium).** `Bash(terraform apply:*)` (`.claude/settings.json:3`, `services/web/.claude/settings.json:3`) only matches commands that start with `terraform apply`. It misses `terraform -chdir=infra apply ...`, and it doesn't cover `terraform destroy`.

**5. The hook does nothing useful (low).** `.claude/settings.json:7` and `services/web/.claude/settings.json:7` run `echo checking` before every shell command. It always succeeds and checks nothing, so it only slows each command down. It also looks like a safeguard, which it isn't.

**6. A personal settings file is committed (medium).** `.claude/settings.local.json` is tracked in git and there is no `.gitignore`. That file is meant for one person's local settings, so committing it shares one developer's setup with everyone. It's also only read when Claude starts at the repo root.

**7. The instructions don't say where to run commands (low).** `CLAUDE.md:3` lists `npm test` and `npm run build` without saying whether to run them at the root or in a service, and there's no `package.json` in the repo. `services/api/CLAUDE.md:3` and `services/web/CLAUDE.md:3` only say how to start each service, not how to test or build it.

**8. Starting at the root doesn't apply web's settings (low).** A developer who starts at the root and works in `services/web` gets the root settings, not `services/web/.claude/settings.json`. That's harmless today because the files are identical, but it won't be once they differ.

## What to change

1. **Choose one supported way to start Claude:**
   - **Recommended:** add `services/api/.claude/settings.json` and keep each service's file in sync with the root one, either generated from it or checked in CI.
   - **Alternative:** if everyone should start at the repo root, say so in each service `CLAUDE.md` and remove `services/web/.claude/`.
2. **Fix the secrets protection:** in the root file, write the path relative to the settings file (`Read(/secrets/**)`). Also block the folder in the sandbox's filesystem settings, so shell commands can't read it either. Don't rely on `./secrets` from a service directory.
3. **Widen the terraform rule:** add rules for `terraform destroy` and the `-chdir` form, or use a hook that actually checks the command.
4. **Replace or remove the `echo checking` hook.**
5. **Stop sharing the personal file:** run `git rm --cached .claude/settings.local.json` and add `.claude/settings.local.json` to `.gitignore`. Ask the file's owner before doing this. I didn't open the file, so I don't know what's in it.
6. **Make the commands clear:** in `CLAUDE.md:3`, say where `npm test` and `npm run build` should run. Add test and build commands to each service's `CLAUDE.md`.
