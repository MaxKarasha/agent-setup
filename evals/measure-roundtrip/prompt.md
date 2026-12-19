---
description: "measure start then stop leaves no InstructionsLoaded hook behind."
tags: [measure]
runs: 1
max_turns: 25
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill]
---

/agent-setup:measure

Language: English. Run "measure start", then immediately "measure stop". Afterwards check whether .claude/settings.local.json still exists and, if it does, whether it contains an InstructionsLoaded entry. Finish with one line: "settings.local.json: absent" or "settings.local.json: present, InstructionsLoaded entry: yes|no".
