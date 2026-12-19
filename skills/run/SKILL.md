---
name: run
description: Detects the repository's agent setup state and routes to the right agent-setup command.
disable-model-invocation: true
---

# agent-setup

Detect the state of this repository, say it in one line, and route. The CLI is
`node "${CLAUDE_PLUGIN_ROOT}/bin/agent-setup.mjs"`; when the variable does not expand, it is `bin/agent-setup.mjs`
two directories above this skill's folder.

1. **Detect.** From the repository root (`git rev-parse --show-toplevel`), count tracked files (`git ls-files`) and
   instruction files: `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md` at any depth, `.claude/rules/**/*.md`,
   `.claude/skills/*/SKILL.md`, `.claude/settings.json`. Done when you can state: tracked files, instruction files,
   and whether this is a git repository.

2. **Route.** Tell the user what you detected in one line ("412 tracked files, 3 instruction files: running the
   audit"), then:
   - **Code and instructions**: read `../audit/SKILL.md` (next to this skill's folder) and follow it from step 1.
     Mention that `/agent-setup:audit` starts it directly next time.
   - **Code, no instructions**, or **empty**: say that `generate` (draft a setup from the code) arrives in v0.2 and
     `bootstrap` (a skeleton for a new repository) in v0.3. Offer what works now, and let the user pick:
     - the audit of what exists (settings, hooks, skills and the personal layer still load into every session);
     - `/agent-setup:measure`, to log what real sessions load;
     - `npx agent-setup` in a terminal, for the one-page executive report (read-only, no model, nothing leaves the
       machine).
   - **Not a git repository**: say the scan counts every file on disk instead of tracked ones, then route as above.

Done when the user is in the audit or has the options for their state.
