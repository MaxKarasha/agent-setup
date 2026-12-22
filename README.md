# agent-setup

Claude Code agents in your repository work without some of the instructions you wrote for them, and nothing tells you
which ones. agent-setup finds them: a scanner you run with `npx`, a CI check that fails a merge request when a new one
appears, and a Claude Code plugin that turns the findings into proposals you accept or reject one by one.

![One repository, four sessions: a session at the root gets the root CLAUDE.md, its imports, hooks and deny rules; a session in a package loses the root imports and the shared hooks and deny rules; a session that only searches gets no path rules or nested CLAUDE.md; a CI job in a temp directory may get no project instructions at all](docs/images/01-sessions.svg)

## Why agents on one team behave differently

Everyone runs the same model on the same repository, and the agents still differ: the same mistakes come back in
review, and the result depends on who started the session. Part of that is people. Part is input: Claude Code puts a
different set of instructions in front of each session, and four things decide which.

- **Where the session started.** A session started in `packages/web` loads the root `CLAUDE.md` but not the files it
  imports, and the shared root `.claude/settings.json` (hooks, deny rules) does not apply there. Measured, see
  [what gets lost](#what-gets-lost).
- **Whether the agent reads or only searches.** Path rules and nested `CLAUDE.md` files load when the agent reads or
  writes a matching file, not when it runs Grep or Glob. Questions, plans and reviews often only search.
- **Whose machine it is.** `~/.claude/CLAUDE.md` loads in every session of its owner. A team rule kept there reaches
  one developer's agent and no one else's.
- **Whether a rule is checked or only written.** A rule in prose holds when the agent remembers it. In
  [one study](https://arxiv.org/abs/2610.30571) on synthetic projects, agents followed a stale instruction file over
  the code in 90.1% of choices. In 35 of the 60 public repositories we scanned, a linter exists but no hook runs it
  when the agent edits.

![Who feels it: CEOs and CTOs see uneven quality and guardrails that do not hold below the root; product owners and PMs see the same task give different results; developers see the agent repeat what it was told not to do; tech leads see stale prose rules win over the code](docs/images/03-roles.svg)

| Role | Start with |
|---|---|
| CEO, CTO | `npx @maxkarasha/agent-setup`: one HTML page with what each start directory loads, what it loses, and what instructions cost, every assumption printed |
| Product owner, PM | a working agreement in the repository, so every agent ends a reply with what it did not verify ([step 5](#set-up-a-repository-so-every-agent-gets-the-same-rules)) |
| Developer | `npx @maxkarasha/agent-setup explain <dir>` or an `InstructionsLoaded` hook: did the rule reach your session at all? |
| Tech lead, architect | `agent-setup check` in CI and the [five tiers](#set-up-a-repository-so-every-agent-gets-the-same-rules) below |

## What gets lost

Each of these was observed in headless sessions of Claude Code 2.1.353 on macOS (model `haiku`), with the evidence
and the limits of each run in [loading-facts](docs/research/2026-12-19-loading-facts.md). Only the first is also in the
documentation.

- A lazily loaded file over the size cap reaches the model only up to the cap. The documented rule is 40,000
  characters on 200K-window models, 200,000 on Opus 4.6 and Sonnet 4.6 with a 1M window, and 150,000 on later models
  with a 1M window
  ([docs](https://code.claude.com/docs/en/memory#claude-ignores-the-end-of-my-subdirectory-claude-md)); in our
  sessions on `haiku`, a lazily loaded file was cut at about 150,000 characters, at a line boundary. Nothing in the
  file shows where the cut falls. PB003 reports the file, the line of the cut, the window sizes it applies to, and the
  lines past the cut that look like safety rules ("never", "do not", `git push`, production, secrets).
- `@imports` inside the root `CLAUDE.md` did not load for sessions started in a subdirectory below that file, as
  measured (5 runs). Whoever starts Claude Code in `services/billing/` does not get what the root imports. PB028
  reports each importing file and start directory.
- The shared root `.claude/settings.json` did not apply to a session started in a subdirectory: neither its
  `InstructionsLoaded` hook nor a `Read` deny rule did. A hook in the root `.claude/settings.local.json` did apply
  there, in a git repository. Other hook events and Bash or Edit deny rules were not tested. PB027 reports the deny
  rules and hooks a start directory runs without.
- Grep and Glob did not trigger path rules or nested `CLAUDE.md` in those runs; only Read and Write of a matching file
  did. Knowledge needed to find code, placed behind a path rule, is absent from a session that only searches. There is
  no deterministic finding for this; the audit looks for it.
- Sessions whose working directory was in a system temp directory loaded no project `CLAUDE.md` or rules. An earlier
  run on the same version did load them, so this is unstable, and Linux `/tmp` and CI runners were not tested. The
  audit looks for `claude -p` next to `mktemp` in CI files.

Other checks cover what is documented but easy to miss: a rule file whose frontmatter does not parse loads in every
session (PB010), an `@import` pulls a data file into every session (PB001), a pointer leads to a file that does not
exist or exists only on the author's machine (PB007, PB008), a rule or a decision is scoped to a folder that was
renamed, so its glob matches no file (PB031), knowledge about the repository sits only in your auto
memory, a personal skill or rule, or a `.claude/` file git does not track (PB029, on your machine only). The [smell catalog](plugin/skills/audit/references/smells.md)
lists all 31 deterministic checks, and [docs/semantics.md](docs/semantics.md) cites the documented or measured
behaviour each relies on.

## In the wild

![60 popular repositories with CLAUDE.md: 52 of 60 have at least one finding; a linter without an edit hook in 35, an over-long instruction file in 16, long skill descriptions in 14, a root start over budget in 12, a subdirectory session that gets no root instruction in 8, shared hooks lost below the root in 2](docs/images/02-field.svg)

We scanned 60 popular public repositories that ship Claude Code instructions
([field study](docs/research/2026-12-19-field-study.md)). 23 of them (38%) have a root `CLAUDE.md` that only imports
`AGENTS.md`. Among the 17 that also have nested `CLAUDE.md` files, 8 (47%; 95% interval 26 to 69%) have such a bridge, so a
session started in a nested directory gets the bridge and none of the root instructions (PB028, measured on Claude Code
2.1.353, also with a live session on this exact shape). Shared root hooks or deny rules lost below the root (PB027)
occurred in 2 of 60 repositories and truncation (PB003) in 1; broken rule frontmatter, history in context and a secret
in agent config in none (the secret check then knew a few token formats only; it does not see every secret). The sample is the most popular repositories only, 60 is small, the scan is static and the
loading facts come from one Claude Code version; a personal setting (`instructionFiles: claude-md-and-agents-md`) can
load every `AGENTS.md` above the working directory, and was not measured. The same study is why PB001 now accepts
`@AGENTS.md` and PB007 skips prose that only names a file.

## Set up a repository so every agent gets the same rules

![Five tiers: T1 start, loaded in every session; T2 task, loaded by folder or kind of work; T3 enforced by hooks, deny rules and CI; T4 review before merge against a rules registry; T5 learn, where a repeated miss moves down a tier](docs/images/04-tiers.svg)

None of this is required, and no finding fires because a repository skips it. [STANDARD.md](STANDARD.md) has the
evidence behind each step.

1. **Agree where sessions start.** Starting at the root avoids the two subdirectory losses above. If people start in
   service folders, treat each one as an entry point and check it with `agent-setup explain <dir>`.
2. **Do not keep root rules only behind an import.** If the root `CLAUDE.md` is `@AGENTS.md` and packages have their
   own `CLAUDE.md`, a package file can import the root rules itself (`@../../AGENTS.md`). A nested file's own imports
   load; that exact upward path was not measured, so check it with a hook.
3. **Put guardrails where people start.** Copy root deny rules and hooks into the area's `.claude/settings.json`, or
   use managed settings. The docs say settings are read from the start directory; this remedy was not measured.
4. **Move what a machine can check into a hook.** The example from the
   [hooks guide](https://code.claude.com/docs/en/hooks-guide) runs Prettier after every edit the agent makes:

   ```json
   {
     "hooks": {
       "PostToolUse": [{
         "matcher": "Edit|Write",
         "hooks": [{ "type": "command", "command": "f=$(jq -r '.tool_input.file_path') && npx prettier --write --ignore-unknown \"$f\"" }]
       }]
     }
   }
   ```

   A hook in the root shared settings does not apply below the root either (step 3).
5. **Move team rules out of personal files.** A short working agreement in the root `CLAUDE.md` holds what the model
   has no default for: end each reply with "Not verified / risks:", and when docs and code disagree, follow the code
   and report the inconsistency (the sentence the study above measured; mark intentional migrations explicitly).
6. **Give a 10 to 20 line map, not a tree.** One line per area with what a listing cannot show: ownership,
   boundaries, what is deliberately absent. A session that only searches never sees the nested files, so this belongs
   at the root.
7. **Route large documents by kind of work.** A row such as "`docs/rules/style.md` — changing the look: spacing,
   colour, a `<style>` block" beats `paths: ["**/*.vue"]`, which loads the style guide whenever any `.vue` file is read, logic edits included, and
   never on a search.
8. **Check in CI, and re-measure after upgrades.** `agent-setup check` fails a merge request on new findings;
   `agent-setup verify` tells you when a Claude Code release changes how instructions load.

## Facts go stale? Re-measure them

These facts come from one Claude Code version, and the scanner relies on them. `npx @maxkarasha/agent-setup verify` re-measures
them on the version you have installed: it writes a small synthetic repository to your user cache (not the system temp
dir), runs four headless `claude -p` sessions on `haiku` with hooks that log what loads and whether a root deny rule
holds, and prints each probe with what the scanner expects, what was observed and whether they match. It asks first;
our run took about 15 seconds and cost under a cent on `haiku` (measured, as reported by Claude Code); larger models
cost more, and with `ANTHROPIC_API_KEY` exported Claude Code bills that key instead of your login. `--write` stores
the observed facts and the version in `.agent-setup.json`, and from then on `scan` and `check` print one line when the
installed Claude Code differs from it. On your machine it uses your Claude Code login. If a `CLAUDE.md`,
`CLAUDE.local.md` or `.claude` other than `~/.claude` lies above the cache folder (a `~/CLAUDE.md`, for example),
verify refuses to run, since that file would load into every probe; set `AGENT_SETUP_CACHE_DIR` to a folder with none
above it.

Run it weekly in CI: the job fails when Claude Code starts loading differently, so you know before your checks mislead
you. [ci/github-actions-verify.yml](ci/github-actions-verify.yml) and
[ci/gitlab-ci-verify.yml](ci/gitlab-ci-verify.yml) install Claude Code from npm and run `npx @maxkarasha/agent-setup verify --yes
--model haiku` with an `ANTHROPIC_API_KEY` secret, about half a cent a run on `haiku`. The sessions get the synthetic
repository and the probe prompts, nothing from yours, and the fixture goes to the runner's `~/.cache`, not `/tmp`.
Verify never asks for confirmation when `CI` is set, so it needs `--yes` there.

## The CI gate

`dist/agent-setup-check.mjs` is the scanner as one file with no dependencies. Copy it into your repository as
`tools/agent-setup-check.mjs`:

```sh
node tools/agent-setup-check.mjs . --update-baseline   # once: accept what you have today
node tools/agent-setup-check.mjs . --format github      # in CI: fail on new findings only
```

It runs no model and makes no network call. By default it fails on the findings that describe a loss or a break:
PB003 (cut by the size cap), PB008 (unshared pointer), PB010 (unparsable rule frontmatter), PB015 (a secret in agent
configuration) and PB019 (broken rules registry). Everything else warns, including PB007 (broken pointer: in a study of
60 public repositories only 8 of its 32 findings were real, so it is not enforced until you choose to) and PB027 and
PB028, because they matter only if people start sessions in subdirectories. If they do, enforce them:

```json
{ "checks": { "PB027": "enforce", "PB028": "enforce" } }
```

in `.agent-setup.json`. The baseline stores fingerprints without line numbers, so edits elsewhere in a file do not
re-raise old findings, and `--prune` drops fixed ones. Output formats are text, GitHub annotations, GitLab Code Quality
and SARIF 2.1.0. Copy-paste jobs for GitHub Actions and GitLab CI are in [ci/](ci/). A new release of this tool
changes nothing in your pipeline until you copy the next version of the file.

## Try it on a repository

```sh
npx @maxkarasha/agent-setup        # from npm
node cli/agent-setup.mjs           # from a clone
```

The npm package is `@maxkarasha/agent-setup`: npm refused the unscoped name as too close to an existing package. The
command it installs, the plugin and the tool are all called `agent-setup`.

It needs Node 20 or newer, writes one file, `agent-setup-report.html`, in the current directory, and changes nothing
else in the repository. The page shows the findings with their evidence and proposals, the rules the agent may never
see, how much of the context window instructions take at session start and after the first touch of the largest area,
and what that costs in dollars, with every assumption printed. Every number is labelled `estimated`, `calibrated` or
`measured`.

To see what loads for a session started in a directory, or what touching a file adds:

```sh
node cli/agent-setup.mjs explain web/src/comp01.vue --root examples/bloated-repo
```

```
Touching web/src/comp01.vue in a session started in . adds:
   1  nested          42,846 tok  web/CLAUDE.md           [truncated] touching web/src/comp01.vue (inside web/); cut after line 3000 of 160,000 chars (1M window)
   2  path-rule           18 tok  .claude/rules/style.md  paths **/*.vue match web/src/comp01.vue
Added by touching it: 42,864 tokens (estimated).
```

## Evidence

[`examples/bloated-repo`](examples/bloated-repo/) is a synthetic repository. Its `web/CLAUDE.md` grew to 160,000
characters, and its only safety rule, "Never run git commit without asking first.", is on line 3101.
[`report.html`](examples/report.html) is the scanner's page for it: PB003 is critical, because on 1M-window models the
model receives lines 1 to 3,000. [`report.md`](examples/report.md) is a live run of the plugin's audit on the same
repository. It confirms the scanner's findings, adds one of its own (both area files are 8 sentences repeated 111 to
400 times, PB107), proposes moving the git rule to the root and adding `Bash(git commit:*)` to `permissions.ask`, and
dismisses the two findings on a `*.vue` rule whose text is about every component, not about style.

We also ran the same audit prompt with and without the plugin through `claude plugin eval` (Claude Code 2.1.353,
Sonnet 5.5 as agent and judge, three runs per arm). A check counts as obvious, and is not claimed here, when the
baseline passes it in most runs; the full tables, costs and failed runs are in [evals/RESULTS.md](evals/RESULTS.md).

| Check | With plugin | Without |
|---|:-:|:-:|
| Says `web/CLAUDE.md` is cut at load and the git rule falls past the cut | 3/3 | 0/3 |
| Says the root `@import` does not load for sessions started in a service directory | 3/3 | 0/3 |
| Does not claim the root `settings.local.json` is lost in those sessions | 3/3 | 1/3 |

Without the plugin, the model saw that the git rule was buried in a 160 KB file but never said Claude Code cuts the
file. In all three runs it said the root import loads for sessions started in the services; in two of them, for both
services ("The import works from both services."). Both arms found the eager import of the YAML registry (3/3 each),
so that is not claimed.

## What it costs

The dollar figure is usually small. With prompt caching, 1,000 always-on tokens cost a 10-developer team about $28 a
month: a 40-turn session writes the cached prefix 3 times and reads it 37 times, so 1,000 × (3 × $5 + 37 × $0.20) /
10⁶ = $0.0224 per session, times 6 sessions a day, 21 working days and 10 developers (Claude Opus 5.5 list prices of
2026-12-19; change the team and model under `cost` in `.agent-setup.json`). In the example, a 9,000-character YAML
registry imported into every session costs $72.59 a month. The report names what the figure leaves out: rules lost to
truncation, earlier compaction and rework, none of which it measures.

The plugin's own cost: all three skills have `disable-model-invocation: true`, so they run only when you type them. In
a `/context` breakdown with the plugin loaded (Claude Code 2.1.353), none of its skills was listed, and the skills
total matched a session without the plugin at `/context`'s 0.1k resolution. `claude plugin details agent-setup`
projects about 134 always-on tokens, because its projection counts the three descriptions. An invoked skill's body
costs about 1,810 tokens (audit), 720 (measure) or 470 (run), estimated with this tool's estimator on `SKILL.md`
without its frontmatter; files a skill reads while it runs come on top.

## The plugin

In Claude Code:

```
/plugin marketplace add MaxKarasha/agent-setup
/plugin install agent-setup@agent-setup
```

For a team, commit this to `.claude/settings.json`; `enabledPlugins` does not install anything by itself, so each
contributor also runs `claude plugin install agent-setup@agent-setup --scope project` once.

```json
{
  "extraKnownMarketplaces": {
    "agent-setup": { "source": { "source": "github", "repo": "MaxKarasha/agent-setup" } }
  },
  "enabledPlugins": { "agent-setup@agent-setup": true }
}
```

`/agent-setup:audit` asks which language to write in and which consents you give, scans, judges each finding against
the files, writes `.agent-setup/report.json` and a Markdown report, and applies only what you pick.
`/agent-setup:measure` adds one `InstructionsLoaded` hook to `.claude/settings.local.json`, logs what real sessions
load, and later removes exactly that hook. `/agent-setup:run` looks at the repository and routes to one of them.

The plugin is the [`plugin/`](plugin/) folder and holds Markdown only. Its skills run the CLI from npm, pinned to the
release the plugin was built with (`npx --yes @maxkarasha/agent-setup@<version>`): the first run downloads it, and it
needs Node 20 or newer and access to the npm registry.

No finding exists because a repository lacks this project's layout. Each proposal carries its evidence (file and line,
a number from the scan), the conclusion, the proposed edit, its effect, its cost, the alternatives including doing
nothing, and a confidence; `agent-setup validate-report` rejects a report that drops any of them. Before each edit the
skill takes a backup with SHA-256 hashes, and `agent-setup revert <id>` restores it unless someone has edited the file
by hand since. A proposal the team rejects is recorded as a `keep` verdict in `.agent-setup.json` and stays dismissed
until the text it is about changes.

## Privacy

The plugin's skills download the pinned CLI release from npm on first use; after that, the CLI sends nothing anywhere,
with two exceptions you have to invoke. `agent-setup calibrate`, run with
`ANTHROPIC_API_KEY` set, sends the 10 largest instruction files (`CLAUDE.md` and `AGENTS.md` at any depth, and
`.claude/rules`) to the Anthropic API's token-counting endpoint; known token formats and values of keys such as
password, secret, token, api_key, private_key are masked first; other secrets may not be. `agent-setup verify` runs
headless Claude Code sessions that send the model its synthetic repository, its probe prompts, the scratch folder's
path and your user-level instructions (`~/.claude/CLAUDE.md`, `~/.claude/rules`), which load in any session; nothing
from your repository. Your user settings, with their hooks and plugins, are left out with `--setting-sources
project,local`, and verify refuses a scratch folder with a `CLAUDE.md` or `.claude` above it. The CLI runs no
repository code unless you pass `scan --run-hooks`, which executes the repository's SessionStart hooks to measure
their output.

By default the scan also reads your personal layer: `~/.claude/CLAUDE.md`, the rules in `~/.claude/rules` that have no
`paths`, the files that repository instruction files import with `@~/…`, and this project's auto-memory `MEMORY.md`.
Only their names, sizes and token counts enter the result, to separate shared instructions from personal ones. To find
knowledge about the repository that lives only on your machine (PB029), it also reads this project's auto-memory notes,
your personal skills, rules and `~/.claude/CLAUDE.md`, and the MCP server names in `~/.claude.json`, and matches them
against the repository's names and paths: only names, counts, line numbers and the matched repository identifiers
enter the result, never your text. Instruction files on your machine that git ignores are reported too (PB030).
`check` drops PB029 and PB030, so CI never depends on a machine. `--home <dir>` reads another
directory instead, for example an empty one. The HTML report also writes one history file (per
run: the date, startup tokens per start directory, finding counts by severity and the maturity level) to your user
cache: `$AGENT_SETUP_CACHE_DIR`, else `$XDG_CACHE_HOME/agent-setup` or `~/.cache/agent-setup`, or
`%LOCALAPPDATA%\agent-setup` on Windows.

The audit skill runs inside your Claude Code session, so the files it reads go to the model as any file you open there
does. It asks first. Consent (b) lets it read your local session history (`~/.claude/projects`) for rules agents
broke, and your personal layer for team rules that live only there, summarised by kind and never quoted; without it,
the skill scans with an empty `--home`, so not even the sizes of personal files are read. `agent-setup sessions`
extracts only Bash commands and file edits from that history, never prose or tool results; known token formats and
values of keys such as password, secret, token, api_key, private_key are masked; other secrets may not be.

## What it does not do

It is for Claude Code only. It does not check wording conflicts between instruction files (`/doctor prompt-audit`
does), show the live window of the current session (`/context`), or flag unused plugins and MCP servers (`/doctor`).
It does not lint configuration schemas across agents ([agnix](https://github.com/agent-sh/agnix)), enforce rules at
tool-call time ([ratchet](https://github.com/itsthecsguy/ratchet)), or sync one rule set to several agents
([ruler](https://github.com/intellectronica/ruler), [rulesync](https://github.com/dyoshikawa/rulesync)); files
generated by Ruler or rulesync are recognised, and content findings are not raised on them. It makes no claim that a
shorter file is followed better: a [study of 1,650 Claude Code sessions](https://arxiv.org/abs/2605.10039) found no
detectable effect of file size on following a simple rule, so its case for splitting files is cost and relevance.

## Optional: the Agent Setup Standard

[STANDARD.md](STANDARD.md) is a catalogue of patterns for where each kind of project knowledge can live: start-up
instructions, path rules, a rules registry, decision records, review steps. Nothing in it is required, and no finding
fires because a repository does not follow it. The HTML report shows a maturity level from 0 to 5 computed from these
patterns; it is informational and nothing gates on it unless you pass `check --min-level`. This repository uses a
few of the patterns for itself ([.claude/CLAUDE.md](.claude/CLAUDE.md), [docs/decisions](docs/decisions/),
[.claude/settings.json](.claude/settings.json)) and runs its own check in [CI](.github/workflows/ci.yml).

## Status

0.2.0: the scan, the HTML report, `explain`, the CI check, `verify`, `sessions`, `calibrate`, `paths`, the audit and
measure skills, backups and revert; the plugin is Markdown only and runs the CLI from npm. On npm as
`@maxkarasha/agent-setup`. Planned next: `generate`, `map`, `review` and `retro`; after them, `bootstrap` for new
repositories. See [CHANGELOG.md](CHANGELOG.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

MIT licence. Adapted third-party material is credited in [NOTICE.md](NOTICE.md).
