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
`node "${CLAUDE_PLUGIN_ROOT}/bin/agent-setup.mjs" <command>`, written below as `agent-setup <command>`. When the
variable does not expand, the CLI is `bin/agent-setup.mjs` two directories above this skill's folder. Smell ids,
signals and "when not to act" live in `references/smells.md`.

Ground rules for every step:
- Each number carries its label: `estimated`, `calibrated` or `measured`. Quote the scanner's numbers; compute only
  projections, and label them `estimated`.
- Until step 8 the only writes are under `.agent-setup/`. Ask the user to add `.agent-setup/` to `.gitignore`.
- Prose goes in the chosen language; ids, enums and JSON keys stay English. In a non-English report each "do nothing"
  alternative starts with the marker `[do-nothing]`.
- Privacy: quote at most one line of session evidence, never a transcript. For a credential, name the file and line,
  tell the user to rotate it, and keep its value out of every output.

## Steps

1. **Language.** Ask which language to write the report in; offer the language of the user's message as the
   default. Ask it in the same message as step 2, before any command. Answers the invocation already gives
   (language, consents, "apply nothing") count: take them and skip those questions. Done when known.

2. **Consents**, in one question with three parts:
   (a) run the repository's SessionStart hooks to measure their output (this executes the repository's commands);
   (b) read local session history (`~/.claude/projects`, this machine only) for evidence of rules the agent broke;
   (c) optional: paste `/context` and `/usage` output now as a measured baseline.
   Done when each part has a yes or no.

3. **Facts.** Run `agent-setup scan --out .agent-setup/scan.json --html .agent-setup/report-YYYY-MM-DD.html`, adding
   `--run-hooks` only with consent (a). Keep its terminal summary: money, context share, unseen rules and maturity
   come from there. With consent (b), run `agent-setup sessions --out .agent-setup/sessions.json`. If
   `.agent-setup/loads.jsonl` exists (from `/agent-setup:measure`), it is measured load evidence: use it. Done when
   the files exist.

4. **Scale.** Class S or M (`profile.class`): judge inline. Class L or XL: read `references/fan-out.md` and dispatch
   one subagent per area. Done when every area has returned its findings.

5. **Judge.** Read `references/judgement.md`; with `sessions.json` or `loads.jsonl`, also `references/evidence.md`.
   - Confirm or dismiss every scan finding, each with a reason tied to the files you read.
   - Judge every `candidates` entry into a PB1xx finding or a dismissal.
   - For each rule that session events act against, classify absence, dilution or defiance with `agent-setup explain`
     on the event's path. A hook or permission is proposed for defiance only.
   - Read `references/pattern-cards.md`; propose a pattern only when its signal is present here.
   - Skip anything whose fingerprint has a `keep` verdict in `.agent-setup.json`, unless its evidence changed.
   Done when every scan finding and candidate has a verdict, and every always-on file and every pointer target over
   10,000 chars has been read in the sections the findings cite.

6. **Report.** Write `.agent-setup/report.json` following `references/report-template.md`. Run
   `agent-setup validate-report .agent-setup/report.json --scan .agent-setup/scan.json`, fix what it prints, and
   repeat until it exits 0. Then render `.agent-setup/report-YYYY-MM-DD.md` from the same template in the chosen
   language. Done when the validator exits 0 and the Markdown report exists.

7. **Decision.** Show the summary for leaders (money, context share, unseen rules, maturity, each labelled), the top
   proposals with your own recommendation first and why, the good practices to keep, and the built-ins worth running
   (`/doctor prompt-audit` for wording conflicts, `/context` for a live view). Name the report files. Ask which plan
   items to apply: numbers, `all` or `none`, and which of the rest the team rejects for good. A rejection with its
   one-line reason becomes a `keep` verdict (`references/apply.md`, "Verdicts"); an item merely not picked stays
   open for the next run. Done when the user has answered.

8. **Apply.** Only the picked items, one at a time, with `references/apply.md`: `agent-setup backup <files>` (note
   the id it prints), edit, `agent-setup backup --applied <id>`. Then re-run step 3's scan into
   `.agent-setup/scan-after.json` with a fresh HTML page, and show a before/after table of startup tokens per start
   directory, findings by severity and maturity, plus the pasted baseline beside them if (c) was given (ask for a
   fresh `/context` in a new session for the measured "after"). Tell the user `agent-setup revert <id>` undoes an
   item. Done when every picked item is applied and the new numbers are shown, or nothing was picked.
