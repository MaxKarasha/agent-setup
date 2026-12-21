# Report template

Read it in step 6. One report, two files: `.agent-setup/report.json` (checked by `validate-report`) and
`.agent-setup/report-YYYY-MM-DD.md` (for people), both from the same findings. The full JSON schema is
the file `agent-setup paths` names as `schema.report`; the validator's messages say exactly what to fix.

## `report.json`

Where each value comes from:
- `profile`: `class`, `files`, `workspaces` from `scan.profile`.
- `summary`: from step 3's terminal summary. `costBefore` is the excess-context dollars per team-month,
  `contextShareBefore` the start share in percent, `unseenRules` the count of rules the agent may never see,
  `maturity` the level (null if not computed). With no dollar amount in the summary, `costBefore` is 0 and
  `notVerified` says why. The `…After` values are your projection once the plan is applied.
  `label` is `estimated` unless a pasted baseline or `calibrate` backs it.
- `startup`: one row per `scan.startDirs[]`: `dir` as in the scan, `tokensBefore` = its `tracked.tokens`,
  `tokensProjected` after the plan, `label` (`estimated` unless measured).
- `findings`: every scan finding (confirmed with `verdict: "proposed"`, dismissed with `verdict: "keep"`) and every
  PB1xx finding you judged. `fingerprint`: the scan's for PB0xx. For PB1xx, compute one so a rejection can be
  remembered: the first 12 hex characters of SHA-1 over `<id>|<file>|<key>` (`-` for a null file), with one key per
  kind of finding, copied exactly from the file:
  - section-level (PB102, PB106): the section's heading line, `#` marks included;
  - line-level (PB101, PB103, PB104, PB105, PB107, PB108, PB111, PB112, PB113): the rule's line, trimmed; for a pair (PB103,
    PB107) the line in the finding's `file`;
  - PB109: the legacy pattern's identifier (class, function or API name); PB110: the word `review-step`.

  `node -e 'console.log(require("crypto").createHash("sha1").update(process.argv[1]).digest("hex").slice(0,12))' 'PB106|CLAUDE.md|## Release process'`.
  Edit the line or heading and the fingerprint changes, so a `keep` verdict lapses when its text does.
- `plan`: ordered steps, each with `order` (1, 2, …), the `findingIds` it resolves and a one-line `summary`; your
  recommended order first (highest effect per cost, safety and lost rules before savings).
- `goodPractices`: what already works, each with a `title` and its `evidence`, so nobody "fixes" it.
- `builtins`: Claude Code built-ins worth running and why (`/doctor prompt-audit` for wording conflicts across files,
  `/context` for the live window, `/doctor` for unused plugins and MCP servers).
- `notVerified`: what this audit did not check (hooks not run, no session history, a start directory not modelled,
  an estimate near a threshold).

One finding (ids, enums and keys stay English; the prose is in the chosen language, and there each "do nothing"
alternative starts with `[do-nothing]`):

```json
{
  "id": "PB003", "severity": "critical", "file": "web/CLAUDE.md", "line": 3101, "fingerprint": "544b37904bd3",
  "title": "Git rule past the truncation cut",
  "evidence": "web/CLAUDE.md is 160,000 chars; on 1M-window models only about the first 150,000 chars arrive, cut at a line boundary; line 3101 \"Never run git commit without asking first.\" is past the cut (scan; character counts are measured)",
  "conclusion": "…", "proposal": "…", "effect": "…",
  "cost": "M", "confidence": "high", "label": "measured", "verdict": "proposed",
  "alternatives": ["do nothing: …the reason…", "…"]
}
```

Envelope: `{"schemaVersion": 1, "language": "<code>", "generatedAt": "<ISO time>", "profile", "summary", "startup",
"findings", "goodPractices", "plan", "builtins", "notVerified"}`.

## `report-YYYY-MM-DD.md`

Headings and prose in the chosen language, in this order. Every number keeps its label.

1. Summary for leaders: five lines: excess context in money per team-month (with the assumptions: model, team
   size, sessions, turns, from `.agent-setup.json` `cost` or the defaults, and how to change them), context share at
   start and after first touch of the heaviest area, rules the agent may never see, maturity level, and the one
   change you recommend first. With caching, always-on tokens are cheap per turn; name what the dollar figure leaves
   out (lost rules, earlier compaction, rework, none of them measured) instead of inflating it.
2. Profile and class: files, areas, workspaces, class, and why that class.
3. Startup cost: a table per start directory: now, projected, budget.
4. Findings, by severity. Each: id and title, file:line, then *evidence* → *conclusion* → *proposal* → effect →
   cost → alternatives (do nothing first, with its reason) → confidence.
5. Keep: good practices found.
6. Plan: numbered items the user can pick by number, each naming its findings, files and cost.
7. Built-ins worth running.
8. Not verified.
