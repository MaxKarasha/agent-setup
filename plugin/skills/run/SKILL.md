---
name: run
description: Detects the repository's agent setup state and routes to the right agent-setup command.
disable-model-invocation: true
---

# agent-setup

Detect the state of this repository, say it in one line, and route. The CLI is
`npx --yes @maxkarasha/agent-setup@0.3.0`, the npm release this plugin was built with: the first run downloads it,
and it needs Node 20 or newer. If `npx` cannot fetch it (offline, or a private registry in `.npmrc`), ask the user to install it once with
`npm install -g @maxkarasha/agent-setup@0.3.0` and run `agent-setup` instead; stop if neither works.

1. Detect. From the repository root (`git rev-parse --show-toplevel`), count tracked files (`git ls-files`) and
   instruction files: `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md` at any depth, `.claude/rules/**/*.md`,
   `.claude/skills/*/SKILL.md`, `.claude/settings.json`. Done when you can state: tracked files, instruction files,
   and whether this is a git repository.

2. Route.
   - Code and instructions: read `../audit/SKILL.md` (next to this skill's folder) and follow it from step 1; the
     paths in it (`references/…`) are relative to the audit skill's folder.
   - Code, no instructions, or empty: say that `generate` (draft a setup from the code) and then
     `bootstrap` (a skeleton for a new repository) are planned (the README's status section), and offer what works now:
     - the audit of what exists (settings, hooks, skills and the personal layer still load into every session);
     - `/agent-setup:measure`, to log what real sessions load;
     - `npx @maxkarasha/agent-setup` in a terminal, for the one-page executive report: no model, nothing leaves the machine; it
       writes one HTML file in the current directory and a history file in the user cache, and changes nothing else.
   - Not a git repository: say the scan counts every file on disk instead of tracked ones, then route as above.

Done when the user is in the audit or has the options for their state.
