# Apply

Read it in step 8.

## The cycle, for every item

1. List every file the item touches, new files included. For each new file, check that git will keep it:
   `scan.gitignored.dirs` lists the `.claude/rules` and `.claude/skills` folders where git ignores new files, and
   `git check-ignore -v <path>` answers for any other path. When a new file would be ignored, stop and show the user
   the line that ignores it; the item then starts with a `.gitignore` exception (`!**/.claude/rules/`), or the text
   goes to a place git keeps. A moved text that lands in an ignored file vanishes for every teammate.
2. `agent-setup backup <file>...` and note the id it prints. Items that touch the same file share one backup, and
   `revert <id>` undoes every item under that id: keep a list of the items each id covers and show it to the user.
3. Edit. Text you add goes in the chosen language.
4. `agent-setup backup --applied <id>`, so `revert` can tell this apply from a later hand edit.
5. Check the item's own effect: `agent-setup explain <dir or file>` for loading changes, `agent-setup scan` for
   findings. An item whose effect does not show is reported as such, not as done.
6. Run `git check-ignore -v` on every file the item created; report any that git ignores (PB030) as not done.

Annotate rather than rewrite prose a person wrote, unless the item says rewrite: move it verbatim, cut it
verbatim, or add a block-level HTML comment (`<!-- agent-setup: … -->`), which Claude Code strips before injection
and so costs no context. Safety and guardrail lines move first and land at the top of their new file.

## Replace an `@import` with a trigger row (PB001, PB011)

Delete the `@path` line; add a row to the routing table (create it if absent) with the file, what it is and when to
read it, routed by section for large files. Effect: the import's tokens leave every session start.

## Split an oversize `CLAUDE.md` (PB002, PB003, PB018, PB106)

1. Copy every safety line (prod, secrets, destructive commands, "never") into the start file's guardrails first; the
   scan lists the ones past a truncation cut.
2. Sort the rest: area-bound sections → `<area>/CLAUDE.md`; sections for one kind of work → a topic document
   (`docs/agent/<topic>.md` or the repository's existing docs folder) behind a routed row; stale or duplicated
   sections → cut, after showing the user the list; the rest stays.
3. Keep each new file under 30,000 chars, so it stays clear of both truncation caps.
4. `explain` the root and each affected area before and after.

## Command bans: `permissions.deny` or a PreToolUse hook

`Bash(…)` deny rules match a command prefix, so they hold only for bans on a whole command or prefix
(`terraform apply`, `npm publish`, `kubectl delete`). Add `Bash(<prefix>:*)` to `permissions.deny` in the committed
`.claude/settings.json` (create it with only that key if absent), one entry per known spelling of the prefix
(`docker compose down` and `docker-compose down`). Deny is evaluated before ask and allow, whatever the specificity
(https://code.claude.com/docs/en/permissions#manage-permissions); a rule for `Edit(path)` also covers Write. Keep one
prose line with the reason.

A ban on an argument (`git push --force`) slips past prefix rules: `git push -f`, `git push origin +main` and
`git -C . push --force` all miss `Bash(git push --force:*)`. For those, propose a PreToolUse hook on `Bash` that
reads `tool_input.command` from the JSON on stdin, parses it, and on a match prints the reason to stderr and exits 2,
which blocks the call and shows Claude the reason; it exits 0 otherwise. Such a hook is for defiance (`evidence.md`).

Describe the effect as "blocks the listed forms", never as "enforced", and tell the user that sessions started in a
subdirectory do not get the shared root `.claude/settings.json` (`judgement.md`, Loading consequences): the rule
protects them only if each area's own shared settings repeat it (that remedy is not measured).

## Decisions view (PB012)

Generate it from the ADR headings in the repository's existing location (`scan.adr.locations`, `scan.adr.records`;
embedded records from `scan.adr.embedded`): `ID | Decision | Status | Binds`, one row per record, statuses as written.
Write it next to the records (for example `<adr dir>/README.md`); move nothing. Add the T1 pointer from the
pattern card.

## Path rule fixes (PB009, PB010)

PB010: fix the YAML (`paths:` as a block list of quoted globs) and confirm with `explain` that the rule left startup.
PB009: replace the mixed-concern glob with a work-type routed row, or narrow it to a single-concern glob.

## Edit-time hook (PB022)

A `PostToolUse` entry with matcher `Edit|Write|MultiEdit` whose command reads the hook's JSON on stdin, takes
`tool_input.file_path`, and runs the repository's own formatter or linter on that file. When clean it prints nothing
and exits 0. On errors it prints only the errors to stderr and exits 2: on PostToolUse only exit 2 shows stderr to
Claude, and any other non-zero exit is a non-blocking error (https://code.claude.com/docs/en/hooks#exit-code-output).
Use the command the repository already
runs in CI or `package.json`; ask before adding a dependency such as `jq`.

## Personal-only knowledge (PB029)

Open the item on the user's machine and ask, per item, whether a teammate needs it. Before a fact from a note goes
into the repository, check it against the code: the paths, names and numbers it states. A note the finding lists as
stale names a path the repository no longer has: check it line by line, and move only what still holds. Notes of the
`security` class (incidents, credentials) move only after the user's explicit yes, and never with a secret in them. A project or reference memory
note, or a skill or rule written for this repository, usually does: move its substance into the repository (a line in
the root `CLAUDE.md` or a trigger row, a rule in `.claude/rules/`, a skill in `.claude/skills/`), then delete or trim
the personal copy so the two do not drift. Untracked `.claude/` files: commit them, or add them to `.gitignore` if they
are drafts. Local-only hooks: move the ones the team needs to the shared `.claude/settings.json`. An MCP server the
instructions name: add it to `.mcp.json` with credentials from environment variables, never in the file. Preferences
about the user, and anything holding a credential, stay personal: record `keep`. Never quote the personal text in the
report; describe it by kind.

## Ignored instruction files (PB030)

Show the user the `.gitignore` line the finding names. If the files are meant for the team, add an exception right
after that line (`!**/.claude/rules/` for a folder; git cannot re-include a file whose parent directory is excluded, so
exclude the folder's contents, `**/.claude/*`, not the folder) and `git status` to confirm they now show as new files.
If they are personal, move them to `~/.claude/` or `CLAUDE.local.md`, or record `keep`.

## CI check

Ask first: this adds files that run in the team's pipeline.
1. `.agent-setup.json`: add `"standardVersion": "0.1"` (and `class` if the user overrides the detected one),
   keeping every existing key; create the file with only those keys if absent.
2. Run `agent-setup paths` and copy the file it names as `check` to `tools/agent-setup-check.mjs`, unchanged.
3. Host from `git remote -v`: GitHub → the file named `ci.github` to `.github/workflows/agent-setup.yml`;
   GitLab → the job from the file named `ci.gitlab` appended to `.gitlab-ci.yml`. Other hosts: show both and let
   the user place one.
4. With the user's consent, `node tools/agent-setup-check.mjs . --update-baseline`: it accepts today's findings as
   legacy so only new ones fail. Name the findings it baselines.

## Secrets (PB015)

Tell the user to rotate the secret first, and never print it. Replace the value with an environment variable
reference if the config needs one. A backup taken before the edit
holds the value too: name its id so the user can delete it after rotating.

## Agent contract and attribution

The contract block goes into the root `CLAUDE.md` in the chosen language. Commit trailers go into the committed
`.claude/settings.json` as `attribution`, not into the block; if a prose rule about trailers exists, it is removed in
the same item.

## Verdicts

Written first in step 8. A rejected item becomes a `keep` verdict in `.agent-setup.json`, with the same backup
cycle:
`{"fingerprint": "<12 hex>", "decision": "keep", "reason": "<the user's reason>", "by": "<git config user.name>",
"date": "YYYY-MM-DD"}` appended to `verdicts`. Scan findings use their fingerprint. A PB1xx finding uses the
fingerprint written in the report (see `report-template.md`). The scanner then stops raising that PB0xx finding,
and step 5 skips that PB1xx finding. Both fingerprints hash the finding's text key, so when the line or heading
changes, the fingerprint changes and the finding is judged again.

When the user keeps the same scanner smell for a whole folder for one reason (PB018 or PB027 in every project under
`packages/`, because the team starts at the root), offer one glob verdict instead of one per finding:
`{"smell": "PB018", "paths": "packages/**", "decision": "keep", "reason": "<the user's reason>", "by": …, "date": …}`.
The glob matches the finding's file and, for PB018, PB027 and PB028, its start directory. It covers future
directories under the glob too; say so. The scanner refuses it for PB003, PB008, PB010, PB015 and
PB019, and ignores it for a smell the team enforces.
