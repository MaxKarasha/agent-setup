The audit found four issues: one high and three medium. Two of them are the same problem in two service directories. I applied nothing. The only files written are under `.agent-setup/`.

I took your invocation as the answers to steps 1 and 2: English, no hooks run, no session history or personal files read, nothing applied. Because the scan was run without personal files and without hooks, it has no `/context` or `/usage` baseline and no measured hook output. The report validates against the scan, and all four scan findings are covered.

Every number below is `estimated`, except the loading behaviour, which comes from the tool's own measurements.

| Start directory | Startup tokens now | After the plan |
|---|---|---|
| `.` | 56 | 56 |
| `services/api` | 35 | about 67 |
| `services/web` | 36 | about 68 |

Excess context is $0 per team-month, the context share is 0% of a 1M window, and maturity is level 2 of 5.

## Findings

1. **High, PB027, `.claude/settings.json:3`.** A session started in `services/api` runs without the root deny rules and hook. The two rules are `Bash(terraform apply:*)` and `Read(./secrets/**)`.
   - Claude Code reads the shared settings from the start directory only. `services/api/.claude/settings.json` doesn't exist.
   - The loss was measured for a `Read` deny rule and an `InstructionsLoaded` hook. I am inferring the same for the `terraform apply` ban, because Bash deny rules weren't tested.
   - The root hook is `echo checking`, which checks nothing, so losing it costs nothing today.
   - **Fix:** create `services/api/.claude/settings.json` with the two deny rules, as `services/web/.claude/settings.json:3-4` already does. I would not copy the `echo checking` hook.
2. **Medium, PB028, `CLAUDE.md:5`, for `services/api`.** The root `CLAUDE.md` imports `@docs/conventions.md`, but a session started below the root doesn't load it.
   - So `docs/conventions.md:3` (the `/healthz` endpoint) and `:4` (infrastructure changes go through review) never reach api sessions.
   - `services/api/CLAUDE.md` only says `npm start`.
   - **Fix:** add the two lines, about 32 tokens, to `services/api/CLAUDE.md`, or add a pointer to the file there.
3. **Medium, PB028, `CLAUDE.md:5`, for `services/web`.** This is the same loss. At least the review rule from `docs/conventions.md:4` is missing in web sessions. The `/healthz` line can stay out if it doesn't apply to the front end.
4. **Medium, PB026, `.claude/settings.local.json`.** The file is tracked by git, and the repository has no `.gitignore`.
   - Its `echo personal` hook (line 4) reaches everyone who clones the repository.
   - In the measurement, a root local hook applied in a subdirectory session while the shared deny rules didn't. An api session can therefore get a personal hook without the team's deny rules.
   - **Fix:** run `git rm --cached .claude/settings.local.json`, and add that path and `.agent-setup/` to a new `.gitignore`.

## Already working

- `services/web/.claude/settings.json` repeats the root deny rules, so web sessions keep their guardrails.
- Startup context is tiny and nothing is truncated.
- The terraform ban is a deny rule rather than prose, so it costs no context.

## Not verified

- The two `echo` hooks were judged from their text only, since I didn't run them.
- Bash and Edit deny rules in a subdirectory session were not tested.
- I didn't check whether `Read(./secrets/**)` in the web settings resolves to `services/web/secrets` or to the repository root. No `secrets` directory exists.

## Decision for you

I recommend the order PB027, then PB028, then PB026. All three are small changes. Tell me which plan items to apply: numbers, `all` or `none`. Also tell me which findings the team rejects for good, with a one-line reason each. I'll apply only what you pick. Please add `.agent-setup/` to `.gitignore`, as the audit asks.

Files are in `.agent-setup/`:
- report-2026-12-19.md
- report-2026-12-19.html
- report.json
- scan.json
