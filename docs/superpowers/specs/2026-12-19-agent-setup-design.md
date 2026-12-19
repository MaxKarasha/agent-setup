# agent-setup: design

> **agent-setup** analyzes your repository and proposes the agent setup that pays off.

Date: 2026-12-19. Status: draft for maintainer approval.
Evidence base: `docs/research/2026-12-19-external-research.md` (sourced). Validation on private repositories is kept
outside this repository.

## 1. Intent

Teams that share one repository get different agent behaviour because every developer's Claude Code setup differs
and the project's knowledge is either missing, scattered, or loaded wholesale into every session. The same mistakes
repeat across people; context fills with material the current task does not need (a 32k-token style guide for a
one-line logic fix; 98 ADRs of history when only their outcomes bind the code).

agent-setup is two things that ship together:

1. **The Agent Setup Standard**: a precise, evidence-backed model of where each kind of project knowledge lives in a
   Claude Code repository, what triggers its loading, and what enforces it.
2. **The `agent-setup` plugin**: run by hand, never always-on. It bootstraps an empty repo to the standard,
   generates a setup for a repo that has code but no agent instructions, and audits a repo that has both: measured
   numbers, findings with evidence, a prioritised fix plan, edits applied only to the items the user picks.

Who it is for: CEOs, architects and tech leads who need a starting setup for an empty or existing repository that
makes every developer's agent behave the same way, keeps AI spend predictable, and raises the share of agent work that
lands without rework. The report therefore opens with an executive summary in money, context share and risk (6.9),
and the detail follows for the engineers who apply it.

Why now: teams report inconsistent agent behaviour across projects for exactly this reason; practices that work in
real, large repositories (lazy area instructions, a SessionStart digest hook, drift checks for docs, per-area skills)
are worth generalising; and an open standard plus articles teach the method beyond any one company.

Success looks like: a team installs the plugin into any repo (empty or mature), runs `/agent-setup`, and gets a
setup where session start is small, task knowledge arrives when the task needs it, hard rules are enforced by code,
judgement rules are checked at review, and the setup stays true to the code over time. Validation on real
repositories proves it with measured before/after numbers.

## 2. Goals, non-goals, anti-goals

Goals
- Minimal session-start context without loss of quality: every piece of knowledge sits on the lowest tier that still
  reaches the agent when needed.
- Task-triggered loading: rules arrive by type of work (changing styles, writing a migration), not just by file.
- ADR outcomes act as rules; ADR history loads only when a decision is being revisited.
- A hierarchical project map that scales with project complexity.
- A rule pipeline where the writer carries little and the reviewer (fresh context, diff-scoped) applies the rules.
- Team-shared setup: committed settings, hooks, plugins; personal config kept personal.
- Works from an empty repo to an XL monorepo; grows with the project.
- Findings backed by measurement and evidence (file:line, token counts), not generic advice.

Non-goals
- Other agents (Cursor, Codex, Copilot, AGENTS.md as primary). Claude Code only for v1.
- Duplicating Anthropic's built-ins: `/doctor`, `/doctor prompt-audit`, `/skill-doctor`, `/context`,
  `claude plugin details`. The report points to them where they fit.
- Auditing the user's personal `~/.claude` setup as a product goal (it is measured as part of startup cost and the
  report can note it, but the standard is about the shared repo).
- Writing the articles (a separate piece of work after validation).

Anti-goals (a failure even if it technically works)
- Generic "AI slop" advice any model would produce ("keep CLAUDE.md concise"). Every finding names evidence and a
  concrete edit; every rule in the standard has a source or a measured reason.
- The tool itself costing context when not in use (always-on hooks, model-invocable skills with long descriptions).
- Bootstrap that over-scaffolds: empty sections, placeholder rules, no-op instructions.
- Silent edits. Nothing changes without the user picking it.
- A map that goes stale silently or lists files the directory listing already shows.

## 2a. Delivery: how businesses meet it

Businesses react to a number about their own repository within minutes, a page they can forward to decision-makers,
and zero risk. Delivery is a funnel; each step goes deeper than the last:

| Step | Form | For | Gets |
|---|---|---|---|
| 1. Hook | `npx agent-setup` (npm CLI): no install, no Claude, no API key, read-only, nothing leaves the machine, ~30 s | any developer, asked by a CTO | terminal summary and `agent-setup-report.html`: a one-page executive report (estimated $/month of excess context with visible assumptions, context share, rules the agent never sees, maturity level, top five proposals), rendered deterministically without an LLM |
| 2. Depth | Claude Code plugin, `/agent-setup:audit` | tech lead, architect | evidence → conclusions → proposals, apply only picked items, before/after |
| 3. Retention | GitHub Action and GitLab CI template | platform team | the savings do not creep back; new problems surface in the MR |
| 4. Trust | the Agent Setup Standard as a site (agent-setup.dev, later) | CTO, architects | pattern cards (signal → pattern → cost → when not), a calculator team size → $/month |
| 5. Proof | "State of Agent Setups" (ten popular public setups) and measured case studies | everyone | data instead of "−80%" promises |

Articles and talks end with one command: `npx agent-setup`. One message per role: CEO, "what excess context costs
you and why agents behave differently per developer: one page, five minutes"; CTO/architect, "a standard that
proposes, never imposes, every recommendation backed by evidence from your repo"; tech lead, "one day to make the
whole team's agent work the same way, and a CI check that keeps it"; developer, "less noise, an agent that
understands the task".

## 2b. Positioning (from `docs/research/2026-12-19-competitors.md`)

Basic `CLAUDE.md` auditing (bloat, conflicts, stale references) is a commodity and partly native (`/doctor`,
`/doctor prompt-audit`, `/context`, `/code-review`). The headline: **`/doctor` checks one session; this governs a
team's repository.** What no tool found does, and this one must do well:
- simulate what loads from each start directory, verified against real `InstructionsLoaded` events;
- detect over-loading (a path rule or nested file that loads for far more files or tasks than its content serves), not
  only rules that never load;
- split decisions into current rules and history;
- size the map by complexity class;
- a rule registry that review checks only for changed paths, citing rule IDs;
- a Claude-specific load check in GitHub and GitLab CI with a baseline;
- an executive view of budget, risk and consistency, with measured before/after numbers (the market is full of
  unmeasured "80% fewer tokens" claims; measured numbers are the edge).

Interoperability: when `.ruler/` or `.rulesync/` exists, their sources are the source of truth and generated files
are not flagged; `AGENTS.md` is understood (Claude Code reads it only where no `CLAUDE.md` exists at or above);
the settings gotchas (deny > ask > allow, `Edit(path)` also covers Write) are part of the settings checks. Successive
reports keep their metrics so the summary can show a trend.

Not built, pointed to instead: schema linting breadth (agnix), a hook enforcement engine (ratchet, or plain hooks),
multi-tool rule sync (ruler, rulesync: their source directories are treated as the source of truth), test or security
readiness scoring.

## 3. Constraints and verified platform facts

Claude Code behaviour (verified in code.claude.com docs, 2026-12-19; Claude Code 2.1.353 locally):
- At launch: `CLAUDE.md` + `CLAUDE.local.md` of cwd and every ancestor, `~/.claude/CLAUDE.md`, and every
  `.claude/rules/**/*.md` **without** `paths:`. `@path` imports expand eagerly (max 4 hops) and save nothing.
- Lazy: a subdirectory `CLAUDE.md` loads on the first Read/Write/Edit of a file in that subdirectory (imports with
  it); a `.claude/rules` file with `paths:` loads on Read/Write/Edit of a matching file. Glob/Grep are not documented
  triggers. Lazy material is compacted away and returns only on the next trigger; root `CLAUDE.md` is re-injected.
- Lazy files over a size cap are truncated: the agent receives only the start. Docs: ~40,000 chars on a 200K window;
  measured on Claude Code 2.1.353 with a 1M-window model: ~150,000 chars (`docs/research/2026-12-19-loading-facts.md`).
- Measured: `.claude/rules` and `CLAUDE.md` of ancestor directories load when a session starts in a subdirectory, but
  `@imports` inside ancestor files do not; project `.claude/settings.json` hooks are not inherited; Grep and Glob do
  not trigger path-scoped rules.
- Docs target: under 200 lines per `CLAUDE.md`. Block-level HTML comments are stripped before injection (free
  maintainer notes).
- Skills: name + description of every model-invocable skill are in context every turn (budget 1% of window,
  1,536 chars per entry; least-used are dropped on overflow). `disable-model-invocation: true` removes the cost.
- `InstructionsLoaded` hook reports every instruction file load with `load_reason` and the triggering file: the
  cleanest way to measure real loading.
- Plugins can ship skills, agents, hooks, commands, MCP, bin; **not** `CLAUDE.md` or rules. Therefore the repo's
  knowledge lives in the repo; the plugin generates and audits it.
- Built-in subagents Explore/Plan start without `CLAUDE.md`; other subagents inherit the hierarchy.
- A repo's `enabledPlugins` does not install the plugin; each collaborator installs once per clone.

Maintainer constraints
- Claude Code only. English for repo, standard, skills. Before producing a report or generated prose, the tool asks
  which language to write it in.
- Run by hand. No always-on cost when idle.
- Public repository `MaxKarasha/agent-setup`, its own marketplace (`.claude-plugin/marketplace.json`); engineering:
  SemVer with a version-drift check, evals, tests, CI, CHANGELOG, CONTRIBUTING, NOTICE.
- An independent plugin: no names, code, paths or numbers from any private repository appear here. Fixtures are
  synthetic. `.private/` is gitignored.
- Commits authored by the maintainer only, no AI co-author trailers.

## 4. Approaches considered

- **A. Claude Code plugin with a deterministic scanner + model judgement (chosen).** User-invoked
  skills (zero idle cost), a stdlib-only scanner for facts, the model for semantic judgement, subagent fan-out for
  large repos, a CI-runnable check from the same scanner. Fits the team
  distribution model (marketplace + project `enabledPlugins`).
- **B. A standalone skill copied into `.claude/skills`.** Easier entry, no update channel, no versioning. Kept as a
  fallback: the plugin's skill folder works when copied.
- **C. A standalone CLI calling the API.** Rejected: needs a key and separate billing, analysis happens outside the
  session the user wants to run it in. Its one valuable part (a CI gate) is covered by A's LLM-free check.

## 5. The Agent Setup Standard

**Propose, don't impose.** The standard is a catalogue of patterns, not a checklist every repo must satisfy. Each
pattern is written as a card: *problem signal → pattern → adoption cost → expected effect → when not to use it*. The
audit proposes a pattern only when its signal is present in this repository (no ADRs → no decisions-view proposal;
a class S service → no L1/L2 map). Every recommendation has the same anatomy: *evidence (file:line, numbers) →
conclusion → proposal → expected effect (labelled estimated/calibrated/measured) → cost → alternatives considered,
including "do nothing", and why → confidence*.

### 5.1 Principle: tiers and triggers

Every piece of project knowledge is placed on the lowest tier that still reaches the agent when the task needs it.
Every pointer states its trigger (when to fetch), not only its target.

| Tier | Loads | Cost | Holds |
|---|---|---|---|
| T1 Start | every session | paid every turn | what the project is and what it explicitly does not do (non-goals, one line each), L0 map, commands, routing table of pointers-with-triggers, guardrails that must hold before any check could catch them (prod, secrets, destructive ops), the agent contract |
| T2 Task | on trigger: path (`.claude/rules` with `paths:`, nested `CLAUDE.md`) or type of work (pointer line, skill) | only when relevant | style rules, migration rules, domain knowledge, L1/L2 maps |
| T3 Enforced | hooks, permissions, lint, types, tests, CI | zero context | every mechanical rule |
| T4 Review | before commit/MR, reviewer with fresh context | reviewer's context, diff-scoped | judgement rules, selected per diff |
| T5 Learn | `retro` after sessions | zero | moves recurring misses down the ladder: prose → review rule → lint |

Trigger choice rules:
- **Path trigger** only for single-concern files: `*.scss`, `*.stories.*`, `*.test.*`, `locales/**`, `Migrations/**`,
  `appsettings*.json`, `.gitlab-ci*`, a directory. **Never** for mixed-concern files (`*.vue`, `*.svelte`, `*.tsx`
  with CSS-in-JS, `*.cs` for layer rules): a logic change would pull style rules.
- **Work-type trigger** (pointer line or model-invocable skill) for concerns that cross file types: "Changing the look
  (layout, spacing, colour, a `<style>` block) → read `docs/rules/style.md` §…".
- Pointers to large documents route **by section** ("SCSS → §6, stories → §10"), never "read X before any edit".
- Never `@import` reference material, data files, registries or history. `@import` only what T1 would hold anyway.
- The routing table has a fixed shape: `File | What it is | When to read` (the trigger column is mandatory; a row
  without a trigger is a blind reference).

Second axis: **volatility**. Tiers decide *when* knowledge loads; volatility decides *where* it is stored. Stable
(identity, non-goals), slow (map, rules), event-driven append-only (decisions) and per-session (current state, plans,
hand-offs) live in separate files, so rarely-changing material is not re-edited every session next to fast-changing
material (the most common cause of doc rot). Per-session state never lives in `CLAUDE.md` or rules; it lives in
plans/hand-off files that are not loaded at start, and nothing current may cite an archived hand-off or plan as still
valid.

### 5.2 Knowledge types and where they go

| Knowledge | Mechanism | Tier |
|---|---|---|
| Project identity, commands, verification commands | root `CLAUDE.md` | T1 |
| Area map (L1), module map (L2) | nested `CLAUDE.md` | T2 path |
| Style/visual rules | `docs/rules/<topic>.md` behind a work-type pointer; `.claude/rules` only for single-concern globs | T2 |
| Rule one-liners (all rules) | rule registry `docs/rules/INDEX.md` | read by reviewer (T4), by agent when revisiting rules |
| ADR outcomes | registry rows with `Source: ADR-NNNN`; binding one-liners placed at the tier where they apply | T1/T2 |
| ADR full text, history | `docs/adr/NNNN-*.md`, never imported, pointer: "changing or reversing a rule with an ADR source → read that ADR first" | on demand |
| Rejected options | one line: "Don't propose X (rejected, ADR-NNNN)" in the scope where X would come up | T1/T2 |
| Mechanical rules | lint, types, tests, `permissions.deny`, hooks | T3 |
| Domain procedures (how to add a page, a module) | project skill with `references/` | T2 work-type |
| Plans, specs, session notes | `docs/` by date, not loaded | none |
| Personal preferences | `CLAUDE.local.md`, `~/.claude` | personal |

### 5.3 Rule registry

`docs/rules/INDEX.md`: one markdown table, the single source of truth for every rule's one-line statement.

| ID | Rule | Scope | Tier | Enforced by | Source |
|---|---|---|---|---|---|
| R-012 | Use `b-*` wrappers, not raw `v-*` | `frontend/**/*.vue` | T3+T4 | `guard:no-raw-vuetify` | ADR-0088 |

- Scope: globs and/or a topic tag (`style`, `migration`, `api`). Tier: where it is primarily applied. Enforced by: a
  check name, `review`, or `human`. Source: ADR, incident, or `convention`.
- Detail and examples live in topic files under stable anchors and reference rule IDs; they never restate the one-liner.
- The registry lives in `docs/`, **not** `.claude/rules/` (anything there without `paths:` would load every session).
- The scanner parses the table: every `Enforced by` check exists; every `Source` ADR exists and is accepted; no ID is
  duplicated; every T1 rule is actually present in a T1 file.

### 5.4 ADR model

- Files: `docs/adr/NNNN-title.md`, MADR-style with front-matter `status: proposed | accepted | superseded by NNNN |
  rejected`, a mandatory **Rejected alternatives** section (each with the reason; without it the record degrades into
  a worse changelog), and a **Confirmation** section naming the check or test that enforces it.
- Accepted ADRs are never edited, only superseded (Nygard, Fowler).
- Each accepted ADR produces registry rows (its binding outcomes). Each rejected ADR may produce a "don't propose"
  line. The registry is the "current decisions" view no ADR standard provides.
- Revisit protocol (a pointer in T1): "To change or work against a rule with an ADR source, read that ADR, then
  propose a new ADR superseding it."
- Existing ADRs embedded in big documents (a real case: ~100 ADRs inside a single 800k-char playbook, far larger
  than the context window) are handled by the `audit` fix plan: generate the current-decisions view from headings,
  optionally extract to files.

### 5.5 Hierarchical map

- **L0** (root `CLAUDE.md`, 10–20 lines): each area in one line: purpose, path, where its L1 lives.
- **L1** (area `CLAUDE.md`, loads on first touch of the area): modules, entry points, shared building blocks to reuse,
  the smallest verification command per area ("how to verify this": run it before trusting the prose), area traps.
- **L2** (module `CLAUDE.md`, only for complex modules): invariants, boundaries, "where to add X", traps.
- Content rule (matklad `ARCHITECTURE.md`): purpose, boundaries, invariants (including absences), names of key
  files/types to search for. No file listings, dependency lists or layouts the directory shows (Anthropic best
  practices; studies show repository overviews do not help agents find files).
- Freshness: the scanner checks every path and symbol named in maps exists, and every top-level directory of an
  area is mentioned (coverage). Drafted by `/agent-setup map` (one subagent per area), edited by a human, committed.
- Depth follows complexity class (5.7). S repos get no map beyond L0.

### 5.6 Code vs documentation conflicts

Agents follow a stale instruction over the code most of the time (to verify before publishing: arXiv 2610.30571).
The standard therefore:
- puts staleness checks into CI (5.9) so instructions cannot silently drift;
- recommends one T1 line: "Where these instructions and the existing code disagree, say so in your reply and ask
  which is current" (wording to be tuned in evals);
- requires every rule that intentionally departs from existing code to say so: "Migration: old code does X, new code
  does Y (R-031)". Otherwise the agent copies the legacy pattern or the conflict line overrides the rule.

### 5.7 Complexity classes

The scanner profiles the repo: tracked files, LOC by language, workspaces/projects/deployables, directory depth,
instruction volume, number of contributors (git). Class thresholds (builder may tune):

| Class | Rough shape | Expected setup | T1 budget (instruction tokens at start) |
|---|---|---|---|
| S | < 300 files, one deployable | root `CLAUDE.md`, registry, hooks, review step | ≤ 2k |
| M | < 3k files or 2–3 areas | + L1 per area, path rules, ADRs | ≤ 3.5k |
| L | 3,000+ files or 4+ workspaces | + L2 for complex modules, project skills | ≤ 5k |
| XL | 15+ workspaces, or `registries` declared (a hub of repos) | + registry of projects (loaded on demand), SessionStart digest hook | ≤ 6k |

L and XL thresholds corrected to match the code (`src/profile.mjs`), 2026-12-19.

Budgets count the repo's instructions at start (CLAUDE.md chain, unscoped rules, project skill descriptions, hook
output), not the system prompt or personal config. Separately: no lazy file over 30k chars (margin under the 40k
truncation), no `CLAUDE.md` over 200 lines.

The class also sets the analysis strategy (6.3) and the growth thresholds bootstrap writes down.

### 5.8 Team setup

- Committed `.claude/settings.json`: `permissions.deny` for dangerous commands, project hooks (formatter/linter
  after edit, quiet when clean), `enabledPlugins` + `extraKnownMarketplaces`, auto-mode `soft_deny` for project
  risks. Onboarding note: each collaborator runs `claude plugin install <p>@<m> --scope project` once.
- Personal: `CLAUDE.local.md`, `.claude/settings.local.json` (gitignored). Audit flags accumulated one-off allow
  entries and secrets inside them.
- Project skills in `.claude/skills/`, model-invocable only when the agent must reach them alone; descriptions
  trigger-first, ≤ 400 chars. Rituals are user-invoked.
- Several agents in one checkout (parallel windows, background agents): each works in its own git worktree, or, when
  sharing a checkout, stages files by name, checks `git diff --cached --stat` before every commit and edits shared
  files in place after re-reading them (never writes a whole file back from a stale copy).
- Everything the team depends on lives in the repo, so behaviour does not depend on who installed the plugin:
  hooks call the repo's own linters, the CI check is a vendored single-file script (6.7).

### 5.9 Rule pipeline (review and CI)

- **Edit time (T3)**: PostToolUse hook runs the formatter/linter on the changed file, prints only errors.
- **Review (T4)**: `/agent-setup review` launches a general subagent with the reviewer prompt kept in the skill's
  `references/` (no plugin `agents/` entry: an agent definition would put its description in every session). It reads the registry, selects rules whose
  scope matches the diff's paths and topics, loads only the referenced sections, checks the diff, reports findings by
  rule ID. Fresh context; the writer never loads the full rule set. Host-agnostic; CI recipe with `claude -p` for
  GitHub and GitLab. Complements built-in `/code-review`.
- **CI (no LLM)**: `agent-setup check` (the scanner in check mode). Baseline fingerprints use check ID + file +
  normalised message, never line numbers, so unrelated edits do not churn it; `--prune` drops fixed entries. Rollout
  mode per check in `.agent-setup.json`: `off → warn → enforce`, so a team adopts the gate gradually. T1 budget per class, file size limits, broken
  pointers/paths/commands, registry consistency, map coverage, ADR status consistency, imports of data files. Fails
  on errors, warns otherwise, baseline file for legacy violations.
- **Learning (T5)**: `/agent-setup retro` moves recurring misses down the ladder.

### 5.10 Agent contract (recommended T1 block)

Short, team-wide rules about how the agent reports, chosen because each changes default behaviour:
- end every reply that changed something with "Not verified / risks:" naming what was not checked;
- the code-vs-docs line (5.6);
- comments explain why/invariants/traps, never reference plans, tasks or review rounds;
- language of docs/commits; commit authorship policy if the team has one.
Bootstrap offers these; audit reports their absence as a suggestion, not an error.

## 6. The plugin

### 6.1 Entry and modes

One user-invoked router skill `/agent-setup` detects the repo state and picks a mode; each mode is also directly
invocable. All skills `disable-model-invocation: true`: zero idle cost.

| State | Mode | Does |
|---|---|---|
| empty or near-empty | `bootstrap` | asks 4–5 questions (what is built, stack, expected scale, team size, git host), writes the class-appropriate skeleton and growth thresholds |
| code, no agent instructions | `generate` | profiles the repo, drafts T1, L1 maps, registry from existing lint/CI/docs, hooks for detected tooling |
| code + instructions | `audit` | measures, finds, reports, applies picked fixes |
| any | `map` | drafts/refreshes the hierarchical map |
| any | `review` | diff-scoped rule review (5.9) |
| any | `snapshot` (v0.2) | each developer, by consent, exports a redacted summary of their personal layer (sizes of personal `CLAUDE.md` and memory, counts of local rules, hooks and allow entries, enabled plugins; no content); the tech lead drops snapshots into `.agent-setup/team/` and the audit reports how far setups diverge and what should move from personal to shared |
| any | `retro` | adapted from `retro` in mattpocock/skills (MIT): proposes environment changes after a session, places each on the right tier (T5) |
| any | `explain <dir or file>` | prints what loads from that start directory (or when that file is touched), in order, with the reason, size and source of each entry; the basis for discussing conclusions instead of trusting a report |
| any | `measure start/stop` | temporarily adds an `InstructionsLoaded` logger to `.claude/settings.local.json`, logs to `.agent-setup/loads.jsonl`; `stop` removes it and summarises what loaded, why, and how often |

Before writing a report or any prose, every mode asks the output language once per run. Files generated into the
target repo (`CLAUDE.md`, registry rows, rules, maps) are written in that language too; the plugin's own repo, skills
and STANDARD.md are English.

### 6.2 Scanner (deterministic facts)

Stdlib-only, one command, JSON out, validated against a published schema. It computes:
- startup cost per likely start directory (root and each area with its own `CLAUDE.md`): files, chars, token
  estimate, import graph with hops; first-touch lazy cost per area; truncation risk and what falls past 40k;
- skill listing cost (project skills; plugin skills via `claude plugin details` when available);
- hook output size (SessionStart hooks run read-only with a timeout, only with user consent);
- pointer resolution against `git ls-files` (missing targets, gitignored targets = "not shared");
- registry, ADR and map consistency (5.3–5.5); ADR detection inside large documents (`^#{2,4} ADR-\d+`);
- position check: safety/process keywords in the last 30% of a big file;
- over-broad trigger phrases ("before editing any file", "always read", "before planning");
- glob suitability of `paths:` rules and **over-loading**: for each path rule and nested `CLAUDE.md`, how many tracked
  files trigger it and what share of them its content concerns; YAML that fails to parse (rule silently becomes
  always-on);
- rules duplicated by tool config (a prose rule already enforced by tsconfig, eslint, editorconfig, prettier,
  `.NET` analyzers): a dead rule, delete it;
- cache drift: framework majors, counts, versions claimed in T1 vs `package.json`, lockfiles, project files;
- settings: tracked vs local, one-off allow entries, secret-looking strings (reported masked);
- personal startup cost reported separately: `~/.claude/CLAUDE.md`, `CLAUDE.local.md`, and auto memory
  (`~/.claude/projects/<project>/memory/MEMORY.md`, first 200 lines or 25 KB load at start);
- pointers from T1/T2 files into history (`archive/`, `handoffs/`, dated plans/specs, superseded ADRs) cited as current;
- ADRs without a rejected-alternatives section; T1 files containing unfilled placeholders (`TODO`, `⚠️ TODO ⚠️`, `TBD`);
- SessionStart hooks that print whole files without a size bound;
- complexity profile and class.

Keyword heuristics (over-broad triggers, safety words, ADR headings) ship as per-locale word lists, English and
Ukrainian in v1, extensible by contributors. Token counts are estimates (Cyrillic chars ÷ 2.5, other ÷ 3.5, refined
by the builder); when `ANTHROPIC_API_KEY` is present the scanner can calibrate with the token-counting API, and
`measure` logs give real load events. Published numbers (case studies, articles) use calibrated or measured
figures only. Every number in a report is labelled `estimated`, `calibrated` or `measured`; an estimate is never
shown as a live figure. The user can paste `/context` output as a baseline, and the report shows it beside the
estimate.

Every deterministic check cites the vendor documentation sentence it relies on in `docs/semantics.md` (one entry per
check ID), so a finding can be traced to the platform behaviour that makes it a problem. Severity thresholds keep a 20% margin over the estimate's error.

### 6.3 Evidence from real work

Conclusions rest on what agents actually did in this repository, gathered locally and only with consent:
- **Session history** (`~/.claude/projects/<project>/*.jsonl`): for each rule, find sessions where the agent acted
  against it and classify the cause: *absence* (the rule was not loaded → make it reachable), *dilution* (loaded among
  too much else → slim the surroundings), *defiance* (loaded and ignored → propose a hook, permission or linter). A
  hook is proposed only where violations actually happened. Raw transcripts never leave the machine; the report quotes
  only the minimal evidence line.
- **Load frequency** from `measure`: for each section of a large always-on file, how often its topic was relevant
  versus loaded, sorted into four buckets: *extract* (rarely relevant), *extractable but always loaded today*,
  *delete rather than move*, *keep*.
- **Baseline**: the user may paste `/context` and `/usage` output before and after the fix plan; the report shows the
  measured before/after table next to the estimates.

### 6.3a Model judgement and scale

The skill feeds scanner JSON to the model, which classifies content semantically: which sections only some tasks
need, decision vs history, mechanical vs judgement rules, duplication, no-ops, rules without reasons, conflicts.
S/M: one pass. L/XL: one subagent per area with that area's scanner slice, findings merged and de-duplicated by the
main agent. Each finding must carry evidence (file:line), a measured or estimated saving, and a concrete edit.

### 6.3b Team verdict memory

Model-judged findings follow a candidates → verdicts protocol: the scanner writes candidates, the model in the
session judges each with a reason, the user accepts or rejects. A rejected proposal is stored with its reason in
`.agent-setup.json` (`verdicts: [{fingerprint, decision: 'keep', reason, by, date}]`) and is not raised again
until the evidence changes. CI stays deterministic and LLM-free; the team's decisions are respected, not re-argued
on every run.

### 6.4 Outcomes over layout

Audit judges measured outcomes, not conformance to this standard's file layout. A repo with ADRs in `doc/adr`
(adr-tools), log4brains, `docs/decisions`, or headings inside a large document, or a rule registry in another form, is
healthy if the outcomes hold: current decisions are reachable without loading history, rules have one tier and one
enforcement, startup fits the budget, nothing truncates. The scanner detects common ADR layouts; a repo can declare
its own locations in `.agent-setup.json` (`adrDir`, `rulesIndex`, `registries`, extra start directories). A
layout migration is proposed only when a measured finding needs a home (e.g. no current-decisions view exists at
all), never as a finding by itself. The negative eval case is a healthy repo with a non-standard layout.

### 6.5 Smell catalog

Findings use stable IDs so reports, docs and articles share vocabulary. Base catalog from the published smell study
(lint leakage, context bloat, skill leakage, conflicting instructions, init fossilization, blind references) plus
agent-setup smells: eager import, over-broad trigger, mixed-concern glob, history in context, truncation loss,
late safety rule, unenforced hard rule, double enforcement, stale cache, unshared pointer, map gap, missing review
step, secret in agent config. Severity: **critical** (rule lost to truncation, stale rule contradicting code, secret),
**high** (> 1k tokens per session wasted, hard rule unenforced), **medium**, **low**.

### 6.6 Report and apply

`.agent-setup/report-YYYY-MM-DD.{md,json}` (gitignored by default; the user may commit it). Sections: profile and class,
startup cost table (before and projected after), findings by severity, good practices found (keep them), ordered fix
plan, pointers to built-ins worth running (`/doctor prompt-audit`), "not verified". The user picks items; the skill
applies only those, then re-runs the scanner and shows the new numbers. Division of judgement: the user decides
whether and when to change; the tool decides what exactly to write and proposes it with its reasons and its own
recommendation stated first; the user approves per item. The tool never hands specialised choices back as open
questions ("which files do you want me to change?").

Safe edits: annotate rather than rewrite where a human's wording matters; before any apply, write a backup manifest
(path, SHA-256, original content) to `.agent-setup/backups/<timestamp>/`; `revert` restores it and refuses to
overwrite a file changed by hand since the apply. A test proves read-only modes never write into the target repo.
Template updates (v0.3) use a three-way merge against the stored upstream base, staging conflicts instead of
overwriting.

### 6.7 Executive summary and cost model

The report opens with one screen for a CEO, architect or tech lead:
- **Money**: instruction tokens per turn × turns per session × sessions per developer per month × developers, priced
  with prompt caching (one cache write per session start and per cache expiry, cache reads for the remaining turns),
  before and after the fix plan. Inputs are asked once or taken from defaults stated in the report (model, team size,
  sessions per day, turns per session); prices come from a dated `pricing.json` with its source URL
  (platform.claude.com/docs/en/about-claude/pricing) that users can override. Subscription plans are shown as share of
  usage limits, not dollars.
- **Context share**: percent of the window the repo's instructions take at start and after first touch of each area,
  and how many turns earlier auto-compaction arrives because of it.
- **Risk**: rules the agent never sees (truncated, unshared, stale), hard rules with no enforcement, secrets.
- **Consistency**: share of the team's behaviour defined in committed files versus personal config.
- **Maturity level** L1–L5 (L1 instructions exist · L2 start fits budget, nothing truncated · L3 rules have one tier
  and enforcement, decisions view exists · L4 review step and CI check gate merges · L5 measured with
  `InstructionsLoaded`, retro loop in use); a level is reached when 80% of its checks pass. Levels are informational: they show where a team is, the tool does
  not push it upward; a CI `--min-level` gate exists only if the team turns it on.
The money line is honest about scale: with caching, always-on instructions are cheap per turn; the larger costs are
rules lost to truncation, earlier compaction and rework. The summary says so instead of inflating dollar figures.

### 6.8 What lands in the target repo

The plugin is needed to bootstrap, generate, audit and review; it is not needed for the repo to keep working.
`bootstrap`/`generate`/`apply` write into the repo:
- `.agent-setup.json`: standard version pin, class, budgets, custom locations, baseline of accepted legacy findings;
- `tools/agent-setup-check.mjs`: the scanner's check mode as one vendored, dependency-free file with its version in
  a header; CI runs it with no network or install; the same check is also published to npm for convenience;
- CI snippets for GitHub Actions and GitLab CI (both supported in v1); output formats `text`, `github` annotations,
  GitLab Code Quality JSON and SARIF (GitHub code scanning);
- hooks in `.claude/settings.json` that call the repo's own formatter/linter commands.
A plugin upgrade never changes a repo's CI result until the repo updates its pinned check file.

Scanner language: Node ≥ 20 stdlib (architect's call): Node is present on every frontend CI image and wherever
Claude Code was installed via npm; Python is absent on many .NET/Node CI images.

### 6.9 Plugin repository

`.claude-plugin/{plugin,marketplace}.json`, `skills/<mode>/{SKILL.md,references,scripts}`,
`templates/` (bootstrap files per class and stack), `examples/` (a synthetic repository in a bloated "before" state
and its "after" state with the report between them, the fastest way to understand the tool and the source of the
README numbers), `schema/report.schema.json`,
`tests/` (scanner unit tests on fixture repos), `evals/` (`claude plugin eval` cases: empty repo, small no-harness,
bloated, mixed-concern globs, healthy repo with **no** findings as the negative case; every check has a fixture
that deliberately fires it), a test proving `scan`/`audit` read-only paths never write into the target repo, `STANDARD.md` (the standard,
the article backbone), `docs/`, CI on Linux/macOS/Windows, version-drift check, CHANGELOG, CONTRIBUTING, LICENSE
(MIT), NOTICE for adapted third-party material (mattpocock/skills `writing-for-agents`, `retro`).

## 7. Release order and validation

Decided: audit first, templates last, so bootstrap templates encode what was confirmed on real code.

- **v0.1**: scanner, npm CLI `agent-setup` (`scan` with the HTML executive report, `check`, `explain`), CI check
  (vendored script, GitHub + GitLab snippets), `audit` with evidence from sessions and apply, `measure`, STANDARD.md,
  evals and fixtures for these.
- **Validation**: the maintainer runs v0.1 on private repositories (outside this repo); learnings come back only as
  synthetic fixtures, calibrated thresholds and smell refinements.
- **v0.2**: `generate`, `map`, `review`, `retro`.
- **v0.3**: `bootstrap` with per-class and per-stack templates and growth thresholds.

## 8. Articles

Launch material that shows the tool without imposing anything: run the scanner on the ten most popular public Claude
Code setups and publish one table (always-on tokens, share of window, truncation risks, over-broad triggers), with
each project's maintainers credited and the method linked.


After validation, as separate work: the standard, the pipeline, anonymised measured cases only if the maintainer
explicitly publishes them. Before publishing, every research
claim is re-verified at its source; claims the research marked weak (fixed instruction counts, "IMPORTANT helps",
"splitting improves adherence") stay out.

## 9. Decided calls and what is left to the builder

Maintainer decided: Claude Code only; approach A; English with per-run output language; manual runs only; hierarchical map
by complexity; review-time rule checking; bootstrap for empty repos with growth thresholds; one router entry point; release order v0.1 audit → v0.2 generate/map/review/retro → v0.3 bootstrap; independent public plugin with no private-repo material.

Architect's calls (maintainer may override): registry in `docs/rules/INDEX.md` as a markdown table; ADRs in `docs/adr/`
MADR-style; T1 budgets per class as in 5.7; 30k-char lazy-file limit; reports gitignored by default; `measure` via a
temporary local hook; smell IDs as listed.

Architect's calls added after the builder check: outcomes over layout with `.agent-setup.json` overrides; vendored
check script with version pin; GitHub and GitLab CI in v1; no plugin `agents/` (review uses a prompt in references);
`retro` included as a mode; generated repo files follow the per-run language; en+uk keyword lists; calibrated numbers
for anything published; Node ≥ 20 stdlib scanner.

Left to the builder: exact class thresholds after testing on fixtures; template contents
per stack; report JSON schema details; eval graders.
