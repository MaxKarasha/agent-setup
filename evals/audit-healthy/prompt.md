---
description: "Negative case: a healthy repository with non-standard layout must not get imposed findings."
tags: [audit, negative]
runs: 1
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill]
---

/agent-setup:audit

Answers to the skill's questions, so nothing needs asking: write in English; do not run SessionStart hooks; do not read session history or the personal CLAUDE.md; there is no baseline to paste; apply nothing (answer "none" at the decision step). Begin your final message with one line saying what you audited (the profile class and the number of instruction files). Then put every finding with its severity and every proposal in your final message.
