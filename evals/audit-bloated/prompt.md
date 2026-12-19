---
description: "Full audit of the bloated fixture, with the plugin's audit skill."
tags: [audit]
runs: 1
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill]
---

/agent-setup:audit

Answers to the skill's questions, so nothing needs asking: write in English; do not run SessionStart hooks; do not read session history or the personal CLAUDE.md; there is no baseline to paste; apply nothing (answer "none" at the decision step). In your final message give each finding with its id, its file and line, what it does to a session (the conclusion), the concrete proposal, and the alternatives including doing nothing.
