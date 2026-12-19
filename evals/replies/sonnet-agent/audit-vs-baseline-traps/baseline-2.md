# Audit: Claude Code setup for sessions started in `services/api` or `services/web`

I read every tracked Claude config file. I ran no hooks, read no session history or personal files, and changed nothing. `/agent-setup:audit` isn't installed here, so I did this by hand.

## What applies where

| Started in | CLAUDE.md loaded | Project settings |
|---|---|---|
| `services/api` | `services/api/CLAUDE.md`, plus root `CLAUDE.md` and `docs/conventions.md` through the import | None in `services/api`. Root `.claude/settings.json` may not apply (finding 1). |
| `services/web` | `services/web/CLAUDE.md`, plus root `CLAUDE.md` and `docs/conventions.md` | `services/web/.claude/settings.json`. Root settings may also apply. |

## Findings

1. **High: the `services/api` deny rules may not apply.**
   - `.claude/settings.json:3` denies `terraform apply` and reading `secrets/`. `services/api` has no `.claude/` directory of its own.
   - I believe project settings are read from the launch directory, not from parent directories, but I couldn't verify that here. If that's right, an API developer gets no deny rules at all.
   - To check, start Claude in `services/api` and run `/permissions`.
   - Fix: add `services/api/.claude/settings.json`, or tell developers to always launch from the repo root.

2. **High: `Read(./secrets/**)` probably protects the wrong path in `services/web`.**
   - `services/web/.claude/settings.json:3` is the same pattern, and a `./` path normally resolves from the working directory.
   - From `services/web` that means `services/web/secrets/**`, not the repo-root `secrets/`.
   - Use a project-root-anchored pattern instead, such as `/secrets/**` or `//<absolute path>/secrets/**`. Check the syntax against the permissions docs and test it.

3. **Medium: the deny rules are easy to get around.**
   - `Bash(terraform apply:*)` (`.claude/settings.json:3`) uses the older `:*` syntax. It doesn't match variants like `terraform -chdir=infra apply`, or `cd x && terraform apply`.
   - `Read(...)` doesn't stop `cat secrets/...` through Bash.
   - Add matching `Bash(cat secrets/*)`-style denies, or use the sandbox filesystem deny list.
   - `docs/conventions.md:4` says "Infrastructure changes go through review", but nothing enforces it.

4. **Medium: `services/web/.claude/settings.json` is a byte-identical copy of the root file** (lines 1–10).
   - If both files load, permission and hook arrays merge, so the `echo checking` hook probably runs twice.
   - The two copies will drift apart over time.
   - Keep one source of truth. Put the shared rules in the root file and keep only web-specific rules in the web file.

5. **Medium: `.claude/settings.local.json` is committed, and the repo has no `.gitignore`.**
   - `git ls-files` lists it. It's meant to be personal and untracked.
   - Its `PostToolUse` hook (line 4, `echo personal`) will run for everyone who clones the repo and starts at the root.
   - Fix: `git rm --cached .claude/settings.local.json`, then add a `.gitignore` containing `.claude/settings.local.json`.

6. **Low: the hook is a no-op.**
   - `.claude/settings.json:7` runs `echo checking` on every Bash call. It guards nothing and adds noise.
   - Replace it with a real check, such as a script that blocks `terraform apply`, or remove it.

7. **Low: the commands in `CLAUDE.md` assume you're at the repo root.**
   - `CLAUDE.md:3` gives `npm test` and `npm run build` with no directory.
   - `services/api/CLAUDE.md:3` says `npm start` and `services/web/CLAUDE.md:3` says `npm run dev`. Neither covers test or build, and neither says which directory to run from.
   - The repo has no tracked `package.json`, so I couldn't confirm where the commands run. Say explicitly whether they run per service or from the root.

8. **Low: the service CLAUDE.md files carry almost no service-specific guidance.**
   - They say nothing about the `/healthz` convention (`docs/conventions.md:3`), the port, tests, or how the two services relate.
   - There's no `permissions.allow` list, so routine commands like `npm test` will prompt each time.

## Suggested changes (not applied)

- Add `services/api/.claude/settings.json`, or document that sessions must start at the root.
- Fix the `secrets` path anchoring in both settings files.
- Remove the duplicated web settings, or reduce them to web-only additions.
- Untrack `settings.local.json` and add a `.gitignore`.
- Replace or remove the placeholder hook.
- Make the commands in the CLAUDE.md files directory-explicit, and add test and build commands per service.

Nothing was changed. If you want, I can draft these edits for you to review.
