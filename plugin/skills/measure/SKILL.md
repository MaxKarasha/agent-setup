---
name: measure
description: Measures which instruction files real Claude Code sessions load, and how much of that is relevant to the work.
disable-model-invocation: true
---

Measure what sessions load in this repository. Loads are `measured`; token numbers stay `estimated`.

Run the CLI as `npx --yes @maxkarasha/agent-setup@0.6.0 measure …`, the npm release this plugin was built with (the
first run downloads it; it needs Node 20 or newer). If `npx` cannot fetch it (offline, or a private registry in `.npmrc`), ask the user to install it once with
`npm install -g @maxkarasha/agent-setup@0.6.0` and run `agent-setup` instead; stop if neither works.

1. Before writing any prose into the repository, ask once which language to use, and write it in that language.
2. `measure status` says whether logging is on; then `start` or `stop`, as the user asks.
3. `start`:
   - Ask the user first, in one question: `measure start` adds one temporary hook to `.claude/settings.local.json`,
     and `measure stop` removes exactly that hook. Run it only after a yes. Claude Code's auto mode can block a write
     to a settings file the user did not ask for; the explicit yes is that request.
   - Run `measure start`. It adds one InstructionsLoaded hook to `.claude/settings.local.json`, records it in
     `.agent-setup/measure.json` and copies the hook script to `.agent-setup/measure-log.mjs`. Nothing else in the
     repository changes.
   - Tell the user to add `.agent-setup/` to `.gitignore`. Do not edit it.
   - Run `start` at the repository root. The hook sits in the root `.claude/settings.local.json`, which in a git
     repository also applied to sessions started in a subdirectory (measured,
     `docs/research/2026-12-19-loading-facts.md`, "Shared versus local settings"). Outside a git repository that is
     untested: tell the user to start sessions in the directory where `start` ran. Run `stop` before uninstalling the
     plugin.
4. `stop`:
   - Run `measure stop`. It removes exactly the hook `start` added and prints the summary. When an identical hook
     entry was there before `start`, that entry and `.agent-setup/measure-log.mjs`, which it runs, stay; say so.
   - Read `.agent-setup/loads.jsonl`. List the always-on files (`session_start`) that no logged `trigger_file_path` or
     `globs` relates to. Present each as an observation with its numbers, not as a verdict.
   - For the largest always-on file, split its content into four buckets: extract (needed only for one area),
     extractable but always loaded (needed often, can move to a lazy rule or skill), delete (stale or duplicated),
     keep. Give the token effect of each bucket, estimated.
   - For each proposal state the evidence, the cost of the change, the alternatives including "do nothing", and the
     confidence. Change nothing until the user picks an item, and back up a file before editing it.
5. For a ratio between the estimate and the real token count, run `calibrate`. It sends the text of the instruction
   files to the Anthropic API (known token formats and values of keys such as password, secret, token, api_key,
   private_key are masked; other secrets may not be), so say so first, and it needs `ANTHROPIC_API_KEY` in the environment. Never print or store the API key.
