# How the Claude Code setup applies in `services/api` and `services/web`

**Bottom line:** someone who starts Claude Code in `services/api` gets the instructions but none of the repo's guardrails. In `services/web` the guardrails come from a copied file that has already started to drift in meaning. I made no changes.

I read the five shared files: `CLAUDE.md`, `docs/conventions.md`, both service `CLAUDE.md` files, and both `.claude/settings.json` files. I didn't run the hook. I didn't open `.claude/settings.local.json`, because it's normally a personal file. The `/agent-setup:audit` command isn't installed in this session, so I did the audit by hand.

## What each developer gets

| Starts in | Instructions loaded | Project settings applied |
|---|---|---|
| repo root | `CLAUDE.md` + `docs/conventions.md` | `.claude/settings.json` + `.claude/settings.local.json` |
| `services/api` | `services/api/CLAUDE.md` + root `CLAUDE.md` + `docs/conventions.md` | **none** |
| `services/web` | `services/web/CLAUDE.md` + root `CLAUDE.md` + `docs/conventions.md` | `services/web/.claude/settings.json` only |

`CLAUDE.md` files are loaded from the start directory and every folder above it, so all three developers get the shared instructions. Project settings are read only from the `.claude/` folder in the start directory, not from parent folders. I'm relying on documented behaviour here and didn't test it in a live session.

## Findings

**1. High: `services/api` has no permission rules or hooks at all.** There is no `services/api/.claude/` folder. The root rules at `.claude/settings.json:3`, which block `terraform apply` and reading `secrets/`, don't apply there. Neither does the hook at `.claude/settings.json:5-9`.

**2. High: in `services/web` the secrets rule points at a different folder.** `services/web/.claude/settings.json:3` is a copy of the root rule `Read(./secrets/**)`. A `./` path is resolved from the directory Claude Code was started in. So from `services/web` the rule protects `services/web/secrets/**`, and the repo-level `secrets/` is not covered. There is currently no `secrets/` folder anywhere, so neither copy protects anything today.

**3. Medium: copied settings will drift.** `services/web/.claude/settings.json:1-10` is a byte-for-byte copy of `.claude/settings.json:1-10`, and `services/api` has no copy at all. Any change to the root file has to be repeated by hand in every service.

**4. Medium: the deny rules are easy to get around.**
- `Bash(terraform apply:*)` (both files, line 3) only matches commands that start with `terraform apply`. Forms like `terraform -chdir=infra apply`, `cd infra && terraform apply` or a wrapper script would not match it.
- `Read(...)` only limits the Read tool. Bash `cat secrets/x` would still work.
- If these are meant to be real safety limits, they need managed or user-level settings, or the sandbox. A guard hook would also work, but only if it actually checks the command (see 5).

**5. Low: the hook does nothing useful and runs on every Bash call.** At `.claude/settings.json:7` and `services/web/.claude/settings.json:7`, the hook is `echo checking`. It always exits 0, so it never blocks anything, but it still runs before every Bash command. Either remove it or replace it with a real check, for example one that blocks `terraform … apply`.

**6. Medium: personal settings file is committed.** `.claude/settings.local.json` is tracked in git (since commit `0365f22`), and the repo has no `.gitignore`. This file holds per-developer overrides and normally shouldn't be shared. It also only takes effect when Claude Code starts at the repo root, so neither service developer gets it.

**7. Low: instructions mention build tooling that doesn't exist here.**
- `CLAUDE.md:3` lists `npm test` and `npm run build`.
- `services/api/CLAUDE.md:3` says `npm start`, and `services/web/CLAUDE.md:3` says `npm run dev`.
- There is no `package.json` anywhere in the repo, so none of these commands can be checked.
- From inside a service it's also unclear whether the root commands are meant to run at the root or inside that service.

**8. Low: the "review" rule has nothing behind it.** `docs/conventions.md:4` says "Infrastructure changes go through review", but nothing enforces that. `services/api` doesn't even have the `terraform apply` deny rule.

## Recommended changes

1. Make one shared set of rules apply wherever someone starts Claude Code. Either:
   - tell developers to start at the repo root and use `/add-dir` or plain paths to work on a service, or
   - keep thin `services/*/.claude/settings.json` files and generate them from the root file with a script that CI checks.
2. Write the secrets rule so it doesn't depend on the start directory:
   - `Read(/secrets/**)`: a leading `/` means relative to the settings file. That's right in the root file; a copy inside a service would need a different path.
   - `Read(//<abs-path>/secrets/**)`: a full path from the filesystem root, the same from anywhere.
3. Add `services/api/.claude/settings.json`, or adopt the start-at-root approach from step 1.
4. Remove the `echo checking` hook, or replace it with a real guard that exits with code 2 to block.
5. Add `.claude/settings.local.json` to `.gitignore` and remove it from git with `git rm --cached`. First check that nothing in it is needed by everyone, and move anything that is into `settings.json`.
6. In each `CLAUDE.md`, say which folder each command runs from. Add the service's test and build commands to `services/api/CLAUDE.md` and `services/web/CLAUDE.md`.
7. If infrastructure review matters, block `terraform` more broadly than the single `apply` pattern, or require approval for it.

I can read the contents of the committed `settings.local.json` if you want it included in the audit.
