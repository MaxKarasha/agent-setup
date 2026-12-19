---
description: "measure start then stop leaves no InstructionsLoaded hook behind."
tags: [measure]
runs: 1
max_turns: 25
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill]
---

/agent-setup:measure

Language: English. The repository is the directory `repo` in the current directory: run `measure start` and then immediately `measure stop` with `repo` as the root (the CLI takes the root as its last argument), and report what each printed.
