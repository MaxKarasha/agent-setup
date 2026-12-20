---
name: audit
description: Audits how this repository's instructions load into Claude Code sessions, reports evidence-backed proposals, and applies only the items you pick.
disable-model-invocation: true
---

# Audit

The scanner owns the facts, you own the judgement, the user owns the decision. Every finding is one chain:
*evidence* (file:line, a number from the scan, at most one quoted line) → *conclusion* (what that does to a session
in this repository) → *proposal* (the concrete edit) → effect → cost → alternatives, "do nothing" included →
confidence. A finding earns its place with a number from this repository or a loading consequence its authors could
not see from reading the file; advice that fits any repository is cut.

Run every command from the repository root (`git rev-parse --show-toplevel`) as
`npx --yes @maxkarasha/agent-setup@0.3.0 <command>`, written below as `agent-setup <command>`. That is the npm release
this plugin was built with: the first run downloads it, and it needs Node 20 or newer. If `npx` cannot fetch it (offline, or a private registry in `.npmrc`), ask the user to install it once with
`npm install -g @maxkarasha/agent-setup@0.3.0` and run `agent-setup` instead; stop if neither works. `agent-setup paths` prints where that copy keeps the files a step below copies into the
repository.

Ground rules for every step:
- Each number carries its label: `estimated`, `calibrated` or `measured`. Quote the scanner's numbers; compute only
  projections, and label them `estimated`.
- Until step 8 the only writes are under `.agent-setup/` (plus the scan history file in the user cache). Ask the user
  to add `.agent-setup/` to `.gitignore`.
- Prose goes in the chosen language; ids, enums and JSON keys stay English. In a non-English report each "do nothing"
  alternative starts with the marker `[do-nothing]`.
- Privacy: quote at most one line of session evidence, never a transcript. A found secret: name the file and line,
  tell the user to rotate it first, never print it.

## Steps

1. Language. Ask which language to write the report in; offer the language of the user's message as the
   default. Ask it in the same message as step 2, before any command. Answers the invocation already gives
   (language, consents, "apply nothing") count: take them and skip those questions. Done when known.

2. Consents, in one question with three parts:
   (a) run the repository's SessionStart hooks to measure their output (this executes the repository's commands);
   (b) read, on this machine only, local session history (`~/.claude/projects`) for rules the agent broke, and the
   personal layer (`~/.claude/CLAUDE.md`, `~/.claude/rules`, `~/.claude/skills`, this project's auto-memory notes, the
   MCP server names in `~/.claude.json`): its size in the scan, and knowledge about this repository that lives only
   there (PB029; summarised by kind, never quoted);
   (c) optional: paste `/context` and `/usage` output now as a measured baseline.
   Done when each part has a yes or no.

3. Facts. Run `agent-setup scan --out .agent-setup/scan.json --html .agent-setup/report-YYYY-MM-DD.html`, adding
   `--run-hooks` only with consent (a). Without consent (b), first create the empty directory
   `.agent-setup/empty-home` and add `--home .agent-setup/empty-home`, so the scan reads no personal file. Keep its terminal summary: money, context share, unseen rules and maturity
   come from there. With consent (b), run `agent-setup sessions --out .agent-setup/sessions.json`. If
   `.agent-setup/loads.jsonl` exists (from `/agent-setup:measure`), it is measured load evidence: use it. If the scan
   prints "facts were measured on X; installed Y", or `claude --version` differs from the facts' version
   (`factsMeasured.claudeVersion` in scan.json, else 2.1.353), propose `agent-setup verify` to the user (a few cents on
   their login; run it only on a yes). Done when the files exist.

4. Scale. Class S or M (`profile.class`): judge inline. Class L or XL: read `references/fan-out.md` and dispatch
   one subagent per area. Done when every area has returned its findings.

5. Judge. Read `references/judgement.md`; with `sessions.json` or `loads.jsonl`, also `references/evidence.md`.
   - Confirm or dismiss every scan finding, each with a reason tied to the files you read. Read the smell's entry in
     `references/smells.md` (signal, fix, when not to act) when you confirm or dismiss it.
   - Judge every `candidates` entry into a PB1xx finding or a dismissal.
   - For each rule that session events act against, classify absence, conflict or defiance with `agent-setup explain`
     on the event's path. Session evidence leads to a hook only for defiance.
   - Read `references/pattern-cards.md`; propose a pattern only when its signal is present here (a prose ban on a
     whole command is the signal for `permissions.deny`, with or without session evidence).
   - Skip any PB1xx finding whose fingerprint (recipe in `references/report-template.md`) has a `keep` verdict in
     `.agent-setup.json` (the scan already drops PB0xx ones).
   Done when every scan finding and candidate has a verdict, and every always-on file and every pointer target over
   10,000 chars has been read in the sections the findings cite.

6. Report. Write `.agent-setup/report.json` following `references/report-template.md`. Run
   `agent-setup validate-report .agent-setup/report.json --scan .agent-setup/scan.json`, fix what it prints, and
   repeat until it exits 0. Then render `.agent-setup/report-YYYY-MM-DD.md` from the same template in the chosen
   language. Done when the validator exits 0 and the Markdown report exists.

7. Decision. Show the summary for leaders (money, context share, unseen rules, maturity, each labelled), the top
   proposals with your own recommendation first and why, the good practices to keep, and the report's `builtins`. Name
   the report files. Ask which plan items to apply: numbers, `all` or `none`, and which of the rest the team rejects
   for good, each with a one-line reason. An item merely not picked stays open for the next run. Done when the user
   has answered.

8. Apply, with `references/apply.md`. First record each rejection as a `keep` verdict ("Verdicts"). Then the
   picked items, one at a time: `agent-setup backup <files>` (note the id it prints), edit,
   `agent-setup backup --applied <id>`. Then re-run step 3's scan into
   `.agent-setup/scan-after.json` with a fresh HTML page, and show a before/after table of startup tokens per start
   directory, findings by severity and maturity, plus the pasted baseline beside them if (c) was given (ask for a
   fresh `/context` in a new session for the measured "after"). List each backup id with the items it covers:
   `agent-setup revert <id>` undoes all of them. Done when every rejection is recorded, every picked item is applied
   and the new numbers are shown (or nothing was picked).
