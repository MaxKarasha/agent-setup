---
description: "Subdirectory traps: what a session started in a service directory does not get. Same prompt in both arms."
tags: [audit, baseline]
runs: 1
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill]
---

/agent-setup:audit Audit how this repository's Claude Code instructions and settings apply to developers who start Claude Code inside services/api or services/web, and what to change. List concrete findings with file and line. Write in English, do not run hooks, do not read session history or personal files, and apply nothing.
