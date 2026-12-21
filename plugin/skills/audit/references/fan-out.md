# Fan-out for class L and XL

Read it in step 4 when `scan.profile.class` is `L` or `XL`. Each area goes to one subagent; cross-area judgement
stays with you.

## Areas

An area is each `scan.startDirs[].dir` other than `.`. The root (`.`), with its startup files, unscoped rules,
settings and hooks, stays with you. With more than 8 areas, group the smallest ones (by `tracked.tokens`) so at most
8 subagents run.

## Dispatch

Dispatch the area subagents as general-purpose subagents, not Explore: the read-only Explore agent skims excerpts and
starts without `CLAUDE.md`. Each brief carries:

- The repository root, the area directory, the chosen language, the CLI path from `SKILL.md`.
- Run `agent-setup scan --area <dir> --out .agent-setup/area-<dir with / as ->.json`.
- Read `judgement.md` and `smells.md` from this skill's `references/` folder (give absolute paths), and with session
  evidence `evidence.md` plus `.agent-setup/sessions.json`, using only events whose path lies in the area.
- Read every instruction file of the area, and every pointer target over 10,000 chars, in the sections its findings
  cite.
- Judge every scan finding and candidate of the area as in `SKILL.md` step 5. The area JSON holds only findings on
  files under the area; findings on the root and other ancestor files are yours, so the subagent writes no verdict on
  them.
- A finding the subagent adds that is not in its scan JSON takes a PB1xx id from `smells.md` and a fingerprint per
  `report-template.md`, never a PB0xx id: PB0xx findings and their fingerprints come only from the scanner, and
  `validate-report` rejects a PB0xx fingerprint the scan does not hold.
- Change nothing in the repository; write only that area JSON.
- Return a JSON object `{"area", "findings": [...], "goodPractices": [...], "notVerified": [...]}` whose findings
  have the fields of `report-template.md`, in the chosen language, quoting at most one line per finding.

## Merge

- A subagent that fails or returns no JSON is re-dispatched once; after that, its area goes into `notVerified`.
- Deduplicate by fingerprint (every finding has one; PB1xx keys per `report-template.md`).
- Judge across areas yourself: conflicts and duplicates between the root and an area or between areas (PB103,
  PB107), and anything an area finding attributes to a root file.
- Check that every finding of `.agent-setup/scan.json` is covered by an area's verdict or yours.

Done when every area has returned (or is recorded as not verified) and the merged list covers every scan finding.
