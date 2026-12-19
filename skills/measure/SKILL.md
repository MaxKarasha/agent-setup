---
name: measure
description: Measures which instruction files real Claude Code sessions load, and how much of that is relevant to the work.
disable-model-invocation: true
---

Measure what sessions load in this repository. Loads are `measured`; token numbers stay `estimated`.

Run the CLI as `npx agent-setup measure …`, or `node "${CLAUDE_PLUGIN_ROOT}/bin/agent-setup.mjs" measure …` from the installed plugin.

1. Ask the user once which language to write in. Write every report and every line of prose in it.
2. Ask whether to `start` or `stop`. Run `status` if unsure.
3. `start`:
   - Run `measure start`. It adds one InstructionsLoaded hook to `.claude/settings.local.json` and records it in `.agent-setup/measure.json`. Nothing else in the repository changes.
   - Tell the user to add `.agent-setup/` to `.gitignore`. Do not edit it.
   - Tell the user to start Claude Code from the repository root: project hooks are not inherited by sessions started in a subdirectory (measured, `docs/research/2026-12-19-loading-facts.md`, caveat 1). A session that is already open does not log.
   - Tell the user to work normally in new sessions, then come back and ask for `stop`, and to run `stop` before uninstalling the plugin.
4. `stop`:
   - Run `measure stop`. It removes exactly the hook `start` added and prints the summary.
   - Show the summary as a table: file, reason, loads, tokens per load, total, sorted by total.
   - Read `.agent-setup/loads.jsonl`. List the always-on files (`session_start`) that no logged `trigger_file_path` or `globs` relates to. Present each as an observation with its numbers, not as a verdict.
   - For the largest always-on file, split its content into four buckets: extract (needed only for one area), extractable but always loaded (needed often, can move to a lazy rule or skill), delete (stale or duplicated), keep. Give the token effect of each bucket, estimated.
   - For each proposal state the evidence, the cost of the change, the alternatives including "do nothing", and the confidence. Change nothing until the user picks an item, and back up a file before editing it.
5. For a ratio between the estimate and the real token count, run `calibrate`. It sends the text of the instruction files (secrets redacted) to the Anthropic API, so say so first, and it needs `ANTHROPIC_API_KEY` in the environment. Never print or store the key.
