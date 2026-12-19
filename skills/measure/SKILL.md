---
name: measure
description: Measures which instruction files real Claude Code sessions load, and how much of that is relevant to the work.
disable-model-invocation: true
---

Measure what sessions load in this repository. Loads are `measured`; token numbers stay `estimated`.

Run the CLI as `npx agent-setup measure …`, or `node "${CLAUDE_PLUGIN_ROOT}/bin/agent-setup.mjs" measure …` from the
installed plugin.

1. Before writing any prose into the repository, ask once which language to use, and write it in that language.
2. `measure status` says whether logging is on; then `start` or `stop`, as the user asks.
3. `start`:
   - Run `measure start`. It adds one InstructionsLoaded hook to `.claude/settings.local.json`, records it in
     `.agent-setup/measure.json` and copies the hook script to `.agent-setup/measure-log.mjs`. Nothing else in the
     repository changes.
   - Tell the user to add `.agent-setup/` to `.gitignore`. Do not edit it.
   - The hook sits in `.claude/settings.local.json`, which the settings docs say Claude Code reads from the
     repository root in a git repository, even for sessions started in a subdirectory, and reloads when it changes
     (https://code.claude.com/docs/en/settings). Neither is measured here; a root hook in the shared
     `.claude/settings.json` did not run for a subdirectory session (`docs/research/2026-12-19-loading-facts.md`,
     caveat 1). Outside a git repository, tell the user to start sessions in the directory where `start` ran. Run
     `stop` before uninstalling the plugin.
4. `stop`:
   - Run `measure stop`. It removes exactly the hook `start` added and prints the summary.
   - Read `.agent-setup/loads.jsonl`. List the always-on files (`session_start`) that no logged `trigger_file_path` or
     `globs` relates to. Present each as an observation with its numbers, not as a verdict.
   - For the largest always-on file, split its content into four buckets: extract (needed only for one area),
     extractable but always loaded (needed often, can move to a lazy rule or skill), delete (stale or duplicated),
     keep. Give the token effect of each bucket, estimated.
   - For each proposal state the evidence, the cost of the change, the alternatives including "do nothing", and the
     confidence. Change nothing until the user picks an item, and back up a file before editing it.
5. For a ratio between the estimate and the real token count, run `calibrate`. It sends the text of the instruction
   files (secrets redacted) to the Anthropic API, so say so first, and it needs `ANTHROPIC_API_KEY` in the
   environment.
