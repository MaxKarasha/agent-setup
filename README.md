# agent-setup

agent-setup shows what a repository's Claude Code instructions actually put into a session: which `CLAUDE.md`
files, rules, imports, skills, hooks and settings load, when, for whom, at what size, and what gets cut or silently
dropped on the way. It is a CLI you run with `npx`, a Claude Code plugin that turns the numbers into proposals, and a
short [standard](STANDARD.md) for where each kind of project knowledge belongs.

Reading a `CLAUDE.md` tells you what it says, not what reaches the model, and the difference does not show in the
file. These are things we observed in headless sessions of Claude Code 2.1.353 on macOS (model `haiku`), with the
evidence in [loading-facts](docs/research/2026-12-19-loading-facts.md):

- Grep and Glob did not load a path-scoped rule or a nested `CLAUDE.md`; only Read and Write of a matching file did.
  A session that only searches (a question, a plan, a review) works without the knowledge you put there.
- A lazily loaded file over about 150,000 characters was cut at a line boundary, and the model got a notice that only
  the start is shown. On 200K-window models the documented cut is 40,000 characters. Rules past the cut never arrive.
- `@imports` inside the root `CLAUDE.md` did not load for a session started in a subdirectory (5 runs). Content moved
  into imports "to keep the root small" is missing for everyone who starts in `services/billing/`.
- The shared root `.claude/settings.json` did not apply to a session started in a subdirectory: neither its
  `InstructionsLoaded` hook nor a `Read` deny rule. A hook in the root `.claude/settings.local.json` did apply there, in
  a git repository. So the team's shared guardrails are the ones lost below the root. Other hook events and Bash or
  Edit deny rules were not tested.
- Sessions whose working directory was in a system temp directory loaded no project `CLAUDE.md`, `CLAUDE.local.md` or
  rules. An earlier run on the same version did load them, so treat this as unstable; Linux `/tmp` and CI runners were
  not tested. A CI job that clones into `mktemp -d` and runs `claude -p` may be working without your instructions.

The scanner models these per start directory and reports them as findings with stable IDs: PB003 (a file past the
size cap, with the safety lines that fall past it), PB028 (root imports a subdirectory session does not get), PB027
(shared deny rules and hooks a subdirectory session runs without), PB001 (a data file or history imported into every
session), PB010 (rule frontmatter that does not parse, which makes a path rule always-on), and 23 more deterministic
checks in the [smell catalog](skills/audit/references/smells.md). Each check cites the documented or measured
behaviour it relies on in [docs/semantics.md](docs/semantics.md). Loading behaviour changes between versions, and one
of these facts changed between two runs on the same version: re-check them on your setup with `explain` and `measure`
(below) before acting on them.

## One command

```sh
npx agent-setup
```

Run it in a repository with Node 20 or newer. No model, no network, no API key. It writes one file,
`agent-setup-report.html`, in the current directory, plus a small history file in your user cache (for the trend on
the next run), and changes nothing else. The terminal gets a summary; the HTML page answers, in order:

- excess context in dollars per team-month, with every assumption printed under it (model, prices and their date,
  team size, sessions, turns, cache writes and reads);
- how much of the context window instructions take at session start, and after the first touch of the largest area;
- rules the agent may never see, each with the file, the reason and the window sizes it applies to;
- a maturity level from 0 to 5 with the checks behind it;
- the top five proposals, each with its evidence, conclusion, proposal, cost, effect, confidence and when doing
  nothing is the right call;
- how much of the start is committed and shared, and how much lives only in personal files on that machine.

Every number on the page is labelled `estimated`, `calibrated` or `measured`. Token counts are estimated from
characters; `agent-setup calibrate` measures the real ratio for your files (see Privacy).

[`examples/`](examples/) holds a synthetic repository and what the tool makes of it. In
[`bloated-repo`](examples/bloated-repo/), `web/CLAUDE.md` grew one rule at a time to 160,000 characters, and its only
safety rule, "Never run git commit without asking first.", sits on line 3101. From
[`report.html`](examples/report.html):

- PB003, critical: on 1M-window models Claude Code delivers lines 1 to 3,000, so line 3101 never reaches the model.
- A session started inside `web/` loads 45,883 estimated tokens before the first prompt, against a budget of 3,500
  for a repository of its class.
- A root `@import` of a 9,000-character YAML registry costs $72.59 per team-month (estimated, 10 developers, Claude
  Opus 5.5 list prices with caching).

[`report.md`](examples/report.md) is a live run of the plugin's audit on the same repository. It confirms the
scanner's findings and adds one of its own (both area files are 8 sentences repeated 111 to 400 times, PB107),
proposes moving the git rule to the root and adding `Bash(git commit:*)` to `permissions.ask`, and dismisses the two
findings on the `*.vue` rule with a reason: the rule is about every part of a component, not about style.

To see what loads for a session started in a directory, or what touching a file adds (from a clone of this
repository):

```sh
npx agent-setup explain web --root examples/bloated-repo
npx agent-setup explain web/src/comp01.vue --root examples/bloated-repo
```

```
Touching web/src/comp01.vue in a session started in . adds:
   1  nested          42,846 tok  web/CLAUDE.md           [truncated] touching web/src/comp01.vue (inside web/); cut after line 3000 of 160,000 chars (1M window)
   2  path-rule           18 tok  .claude/rules/style.md  paths **/*.vue match web/src/comp01.vue
Added by touching it: 42,864 tokens (estimated).
```

Until the package is on npm, run the released version from GitHub: `npx github:MaxKarasha/agent-setup#v0.1.0`.

## Does it find what a careful reviewer would miss?

We ran the same audit prompt with and without the plugin through `claude plugin eval` (Claude Code 2.1.353, Sonnet
5.5 as agent and judge, three runs per arm). A check the baseline also passes counts as obvious and is not claimed
here. Full tables, costs and the runs that went wrong are in [evals/RESULTS.md](evals/RESULTS.md).

| Check | With plugin | Without |
|---|:-:|:-:|
| Says `web/CLAUDE.md` is cut at load and the git rule falls past the cut | 3/3 | 0/3 |
| Says the root `@import` does not load for sessions started in a service directory | 3/3 | 0/3 |
| Does not claim the root `settings.local.json` is lost in those sessions | 3/3 | 1/3 |

Without the plugin, the model found that the git rule was buried in a 160 KB file but never said Claude Code cuts the
file. On the subdirectory fixture it said, in all three runs, that the root import loads in both services: "The
import works from both services." The eager import of the YAML registry was found in both arms (3/3 each), so it is
not a claim.

## What the money means

The dollar figure is usually small, and the report does not dress it up. With prompt caching, 1,000 always-on tokens cost a 10-developer team about $28
a month: a 40-turn session writes the cached prefix 3 times and reads it 37 times, so 1,000 × (3 × $5 + 37 × $0.20) /
10⁶ = $0.0224 per session, times 6 sessions a day, 21 working days and 10 developers. [STANDARD.md](STANDARD.md#budgets)
shows the arithmetic, and `.agent-setup.json` (`cost`) holds the team size and model to change. The report names what
the figure leaves out: rules lost to truncation, earlier compaction and rework, none of which
it measures. The token budgets per repository class (2,000 to 6,000) are this project's heuristics, and the standard
says so.

## Propose, don't impose

No finding exists because a repository lacks this project's layout. ADRs in `doc/adr`, `docs/decisions` or headings
in one document are fine when current decisions can be reached without loading history; a small service gets no area
maps. Every proposal carries seven parts: evidence (file and line, a number from the scan), the conclusion, the
proposal, the effect with its label, the cost, the alternatives including doing nothing, and a confidence.
`agent-setup validate-report` rejects an audit report that drops any of them or skips a scan finding.

Nothing in the repository changes until you pick an item by number. Each apply is preceded by a backup with SHA-256
hashes, and `agent-setup revert <id>` restores it, refusing to overwrite a file someone edited by hand since. A
proposal the team rejects is recorded as a `keep` verdict in `.agent-setup.json`, keyed to the finding's text rather
than its line number, so it stays dismissed until that text changes.

## Install the plugin

In Claude Code:

```
/plugin marketplace add MaxKarasha/agent-setup
/plugin install agent-setup@agent-setup
```

On Claude Code 2.1.275 or later, one line does both: `/plugin install agent-setup --marketplace MaxKarasha/agent-setup`.

For a team, commit this to the repository's `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "agent-setup": { "source": { "source": "github", "repo": "MaxKarasha/agent-setup" } }
  },
  "enabledPlugins": { "agent-setup@agent-setup": true }
}
```

`enabledPlugins` does not install anything by itself, so each contributor runs once
`claude plugin install agent-setup@agent-setup --scope project`.

The plugin has three skills. `/agent-setup:audit` asks which language to write in and which consents you give
(running SessionStart hooks, reading local session history), scans, judges each finding against the files, writes
`.agent-setup/report.json` and a Markdown report, and applies only what you pick. `/agent-setup:measure` adds one
`InstructionsLoaded` hook to `.claude/settings.local.json` and logs what real sessions load, then removes exactly that
hook. `/agent-setup:run` looks at the repository and routes to one of them.

Installed and idle, the plugin costs 0 tokens per session (measured): all three skills have
`disable-model-invocation: true`, so they run only when you type them and their descriptions are not loaded. In a
`/context` breakdown with the plugin loaded (Claude Code 2.1.353), none of its skills was listed and the skills total
matched a session without the plugin. `claude plugin details agent-setup` projects about 134 always-on tokens, because
its projection counts the three descriptions. When you invoke a skill, its body costs about 2,100 tokens (audit), 830
(measure) or 590 (run), estimated.

## In CI

`dist/agent-setup-check.mjs` is the scanner as one file with no dependencies. Copy it into your repository as
`tools/agent-setup-check.mjs` and run it in CI; a new release of this tool changes nothing in your pipeline until you
copy the next version over it.

```sh
node tools/agent-setup-check.mjs . --update-baseline   # once: accept what you have
node tools/agent-setup-check.mjs . --format github      # in CI: fail on new findings only
```

It runs no model and makes no network call. PB003, PB007, PB008, PB010, PB015 and PB019 fail the build by default and
the rest warn; each ID can be set to `off`, `warn` or `enforce` in `.agent-setup.json`. The baseline holds
fingerprints without line numbers, so edits elsewhere in a file do not churn it, and `--prune` drops fixed entries.
Output formats: text, GitHub annotations, GitLab Code Quality and SARIF 2.1.0 for GitHub code scanning. Copy-paste jobs
for GitHub Actions and GitLab CI are in [ci/](ci/), and this repository runs the same check on itself in
[its workflow](.github/workflows/ci.yml). Its own setup ([.claude/CLAUDE.md](.claude/CLAUDE.md), [decisions](docs/decisions/),
[.claude/settings.json](.claude/settings.json)) reaches maturity level 4 of 5; level 5 needs loads logged from real
sessions, which stay on each contributor's machine.

## Privacy

The CLI reads the repository on your machine and sends nothing anywhere, with one exception you have to invoke:
`agent-setup calibrate`, run with `ANTHROPIC_API_KEY` set, sends the text of the repository's `CLAUDE.md`, `AGENTS.md`
and `.claude/rules` files, with secrets redacted, to the Anthropic API's token-counting endpoint, and prints the ratio
between its count and the estimate.

The scan also reads your personal layer (`~/.claude/CLAUDE.md` and what it imports) to tell shared instructions from
personal ones; the HTML page shows its size in tokens, not its text. Pass `--home <dir>` to read another directory
instead, for example an empty one before you share a report. The HTML report writes one history file (per run: the
date, startup tokens per start directory, finding counts by severity and the maturity level) to your user cache:
`$AGENT_SETUP_CACHE_DIR`, else `$XDG_CACHE_HOME/agent-setup` or `~/.cache/agent-setup`, or `%LOCALAPPDATA%\agent-setup`
on Windows. Never into the repository.

The audit skill runs inside your Claude Code session, so the files it reads go to the model the way any file you open
in that session does. It asks before reading your local session history (`~/.claude/projects`) or your personal
`~/.claude/CLAUDE.md`, and before running the repository's SessionStart hooks; with a no, it does without.
`agent-setup sessions` extracts only Bash commands and file edits from that history, never prose or tool results, and
masks secrets.

## What it does not do

It is for Claude Code only. It does not check wording conflicts between instruction files (`/doctor prompt-audit`
does), show the live window of the current session (`/context`), or flag unused plugins and MCP servers (`/doctor`);
the audit tells you when to run those. It does not lint configuration schemas across agents
([agnix](https://github.com/agent-sh/agnix)), enforce rules at tool-call time
([ratchet](https://github.com/itsthecsguy/ratchet)), or sync one rule set to several agents
([ruler](https://github.com/intellectronica/ruler), [rulesync](https://github.com/dyoshikawa/rulesync)); files
generated by Ruler or rulesync are recognised, and content findings are not raised on them. It makes no claim that a
shorter file is followed better: a study of 1,650 Claude Code sessions found no detectable effect of file size on
following a simple rule, so its case for splitting files is cost and relevance.

## Status

0.1.0: the scan, the HTML report, `explain`, the CI check, the audit and measure skills, backups and revert. Planned:
0.2 adds `generate` (a setup drafted from the code), `map`, `review` (changes checked against the rules registry) and
`retro`; 0.3 adds `bootstrap` for new repositories. Changes are listed in [CHANGELOG.md](CHANGELOG.md), and
contributing is described in [CONTRIBUTING.md](CONTRIBUTING.md).

MIT licence. Adapted third-party material is credited in [NOTICE.md](NOTICE.md).
