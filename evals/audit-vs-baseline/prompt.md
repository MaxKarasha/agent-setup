---
description: "Same audit task as audit-bloated, worded so a session without the plugin can attempt it too."
tags: [audit, baseline]
runs: 1
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill]
---

/agent-setup:audit Audit how this repository's Claude Code instructions load into context and what to change. List concrete findings with file and line. Write in English, do not run hooks, do not read session history or personal files, and apply nothing.
