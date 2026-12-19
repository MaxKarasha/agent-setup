# agent-setup plugin for Claude Code

Claude Code puts a different set of instructions in front of each session: a session started in a package folder
does not get the root `CLAUDE.md` imports or the shared root `.claude/settings.json` hooks and deny rules, and a
session that only searches gets no path rules or nested `CLAUDE.md` files (measured on Claude Code 2.1.353, macOS).
This plugin audits how your repository's instructions load and proposes evidence-backed changes you accept or reject
one by one.

## Install

In Claude Code 2.1.275 or later:

```
/plugin install agent-setup --marketplace MaxKarasha/agent-setup
```

In older versions: `/plugin marketplace add MaxKarasha/agent-setup`, then `/plugin install agent-setup@agent-setup`.

## Skills

All three run only when you type them (`disable-model-invocation: true`), so they add nothing to a session until then.

- `/agent-setup:run` looks at the repository and routes to the right skill.
- `/agent-setup:audit` asks which language to write in and which consents you give, scans the repository, judges each
  finding against the files, writes `.agent-setup/report.json` and a Markdown report, and applies only what you pick,
  with a backup first.
- `/agent-setup:measure` adds one `InstructionsLoaded` hook to `.claude/settings.local.json`, logs what real sessions
  load, and later removes exactly that hook.

## What it runs

The plugin itself is Markdown only. The skills run the agent-setup CLI from npm, pinned to the release this plugin
was built with (`npx --yes @maxkarasha/agent-setup@0.2.0`). The first run downloads it; it needs Node 20 or newer.
The CLI reads the repository and sends nothing anywhere, except two commands you invoke yourself: `calibrate` sends
instruction files to the Anthropic token-counting endpoint with your key, and `verify` runs headless Claude Code
sessions on a synthetic repository.

Source, measurements and the full privacy notes: https://github.com/MaxKarasha/agent-setup
