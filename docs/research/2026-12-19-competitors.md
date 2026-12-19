# Competitive analysis: Claude Code context / harness tooling (as of 2026-12-19)

Method: GitHub REST search (`gh api search/repositories`) + README reads via `gh api repos/<r>/readme` (raw READMEs saved under `/private/tmp/claude-501/s/058201573725/scratchpad/competitors/readmes/`), npm registry lookups, and official docs (code.claude.com, docs.factory.com). **Caveat:** every capability below comes from READMEs and docs. Nothing was installed or run, and README claims were not verified against the code.

---

## 0. The most important finding: native Claude Code already covers the basic audit

Claude Code now ships the following (source: https://code.claude.com/docs/en/commands and /skills):

- **`/doctor`** (bundled skill, alias `/checkup`). It checks "local CLAUDE.md files that duplicate checked-in ones, checked-in CLAUDE.md content Claude could derive from the codebase, and the always-loaded guidance that remains, which Claude offers to migrate into skills and nested CLAUDE.md files that load on demand". It also flags "unused skills, MCP servers, and plugins compared with their context cost, and slow hooks", and on paid plans the `/usage` savings recommendations from the last 7 days. It proposes fixes and applies them after you confirm.
- **`/doctor prompt-audit [path]`** (v2.1.283+) "checks your CLAUDE.md files, skills, and other configuration for outdated or conflicting instructions".
- **`/context [all]`**: a live context grid with optimisation suggestions for memory bloat and context-heavy tools.
- **`/insights`**: an HTML report on your recent sessions.
- **`/code-review`**: checks the diff against broken CLAUDE.md rules at medium effort and above, but classes such a break as a nit; on Claude Opus 5.5 or later and Fable models, every level below `max` leaves nits out unless you pass `--include-nits` (https://code.claude.com/docs/en/code-review-local).
- **`InstructionsLoaded` hook**: fires when a CLAUDE.md or `.claude/rules/*.md` file loads. The matcher takes `session_start`, `nested_traversal`, `path_glob_match`, `include` or `compact`. The hook cannot block.
- **`/init`** with `CLAUDE_CODE_NEW_INIT=1`: an interactive flow that also covers skills, hooks and personal memory.

**Implication:** our differentiation cannot be "find bloat or conflicts in CLAUDE.md" or "suggest moving content to skills". Those are native, per-session, LLM-judged and free. What native tools *don't* give:

- reproducible, deterministic, per-start-directory load simulation;
- a team-wide CI baseline;
- GitLab support;
- an architecture/ADR layer;
- a complexity-tiered code map;
- a rule registry checked at review time with traceability;
- an executive report on budget.

---

## 1. Requested tools

| # | Repo | ★ | Last push | License | Lang | Install |
|---|---|---|---|---|---|---|
| 1 | Ethan-YS/project-brain | 171 | 2026-11-14 | MIT | Shell | `/plugin marketplace add Ethan-YS/project-brain` |
| 2 | OoneBreath/project-brain | 14 | 2026-12-16 | MIT | Python | install.sh, skill |
| 3 | jcsoftdev/project-brain | 0 | 2026-12-19 | **none** | TS | `brew install jcsoftdev/tap/project-brain`, MCP |
| 4 | emreyildirim/claude-config-auditor | 5 | 2026-05-28 | MIT | Python | `pipx install git+…` |
| 5a | carlrannaberg/cclint | 22 | 2025-09-10 (stale) | none | TS | `npx @carlrannaberg/cclint` |
| 5b | felixgeelhaar/cclint | 12 | 2026-11-15 | MIT | TS | `npx @felixgeelhaar/cclint` |
| 5c | dotcommander/cclint | 18 | 2026-12-19 | MIT | Go | `go install` |
| 6a | horilla/claudectx | 3 | 2026-12-15 | MIT | TS | `npx claudectx` |
| 6b | foxj77/claudectx | 144 | 2026-12-14 | MIT | Go | profile switcher. Name clash only, not a competitor |
| 7 | jed1978/instrlint | 8 | 2026-04-10 | MIT | TS | `npx instrlint` |
| 8 | affaan-m/ECC (ex everything-claude-code) | 324,732 | 2026-12-18 | MIT | JS | plugin, `skills/context-budget/SKILL.md` |

### 1. Ethan-YS/project-brain
- **Problem:** session continuity.
- **What it does:** `brain/` folder with MAP.md, STATUS.md and HANDOFF.md, plus protocols for "resume", "hand off" and "update brain" (you approve each item).
- **Tokens:** none. **Bootstrap:** yes, it sets up the brain folder. **CI:** none.
- **Position:** complement (memory/handoff). Behind us on measurement. It owns the name "project-brain".

### 2. OoneBreath/project-brain
- **What it does:** `.project-brain/`:
  - a hand-edited `index.md` map plus a *generated deterministic* `index.compact` that the agent reads at startup;
  - `_decisions.md`, `_session.md` and `people/`;
  - `brain-leaks`, a read-only scan of other agents' memories for project facts and tokens;
  - `brain-agents`, which points other tools' global rules at the brain.
- **Strengths:** a small index plus pointer-following, which is our L0→L1 idea in a memory domain; cross-agent leak detection.
- **Weaknesses:** personal/solo, multi-project memory. No load analysis, no CI.
- **Position:** complement.

### 3. jcsoftdev/project-brain
- **What it is:** a large local MCP "context layer":
  - LanceDB+Ollama semantic search, BM25 and a tree-sitter graph (callers, blast radius);
  - `repo_map` with `--budget N`, PageRank over the call graph;
  - an OKF knowledge bundle audited against the code graph in CI;
  - append-only `manage_adr` with a `supersedes:` link;
  - a per-prompt retrieval hook, a context gate, MCP pruning, pre-edit rule and layer-boundary guards, worktrees and a TUI.
- **Strengths:** the most complete "code map plus decisions" engine; its token-budgeted repo map is the closest to our L1/L2 map.
- **Weaknesses:**
  - 0★ and no license, so legally unusable as a dependency;
  - very heavy (Ollama, daemon) and hard for teams to adopt;
  - no static load-graph or executive reporting.
- **Position:** overlaps on code map and ADR, but runtime-heavy. We stay file-based and LLM-free in CI.

### 4. claude-config-auditor
- **What it does:**
  - token counts per CLAUDE.md, agent, skill, rule and command, split into **always-loaded** (CLAUDE.md, rules, agent/skill frontmatter) and **on-demand**;
  - lints frontmatter and flags overlapping agent descriptions by word overlap;
  - recognises frameworks (BMAD, claude-flow);
  - terminal, JSON or self-contained HTML output.
- **Fix mode:**
  - "annotate, don't rewrite": `# TODO` YAML comments, or moving stale sections to an archive;
  - backups with SHA-256 manifests and `revert`, which refuses to overwrite hand-edited files;
  - an mtime test proves the audit is read-only.
- **Strengths:** honest about how to apply fixes; a **case-study table of five popular frameworks**, which is great marketing.
- **Weaknesses:** no per-directory or path-glob simulation, no CI baseline, low activity.
- **Position:** behind us. Steal the revert design and the case-study idea.

### 5. cclint (three projects)
- **carlrannaberg:** Zod-schema lint for agents, commands and settings. Stale.
- **felixgeelhaar:**
  - unresolved `@imports` and cycles (max 5 hops), stale model IDs, dangerous bash in code blocks;
  - duplicate content across parent and sibling CLAUDE.md files in monorepos;
  - vague language and emphasis markers;
  - SARIF, JSON and a GitHub Action, plus `--fix`.
- **dotcommander:** Go linter for agents, commands, skills, plugins, settings, rules and output styles, with `--baseline-create`/`--baseline`, `--staged` and `fmt`.
- **Tokens:** limited. **Bootstrap:** none.
- **Position:** schema-lint category, partly behind us. Commoditised.

### 6. horilla/claudectx
- **What it does:** "reduce tokens 80%" CLI with `analyze`, `optimize --claudemd/--ignorefile/--cache`, `drift`, `budget`, `warmup`, `teams` (per-dev spend), `compress` to MEMORY.md, and an MCP for partial reads.
- **Weaknesses:** marketing-heavy claims, 3★.
- **Strength:** the only one pitching **team-wide spend attribution**.
- **Position:** overlaps on budget messaging; weak substance.

### 7. instrlint
- **What it does:**
  - one 0–100 score;
  - tokens via cl100k (wrong tokenizer for Claude);
  - root file over 200 lines and baseline over 25% of the window;
  - **dead rules already enforced by tsconfig, eslint, prettier, editorconfig, commitlint or .csproj** (`src/detectors/config-overlap.ts`, about 20 patterns);
  - contradictions, near-duplicates, stale refs, path-scoping opportunities;
  - `--fix` (requires a clean git tree), SARIF, `init-ci --github`;
  - **host-orchestrated LLM verify**: `--emit-candidates` → the host model judges → `--apply-verdicts`, with no API key;
  - a section-split walkthrough with four buckets.
- **Position:** overlaps on smells. Ahead of us on the config-overlap "dead rule" idea and the candidates/verdicts protocol.

### 8. ECC context-budget skill
- **Current behaviour:** live questions go to native `/context` (Claude) or `/status` (Codex) **without scanning files**. A static audit runs only on explicit `--audit` and stays bounded: at most 50 entries per class, only the named root, no recursive enumeration.
- **Output:** estimates eager overhead per component class, reports body sizes separately, and **forbids** presenting estimates as provider-reported.
- **Also:** ECC has "context profiles" `lean@1` and `full@1`, with schema-versioned manifests and a metadata budget.
- **Lesson:** the biggest kit in the ecosystem retreated from estimating to deferring to the native meter. Our static estimates must be labelled as estimates and calibrated with InstructionsLoaded.
- **Position:** complement. ECC's audience size makes it a distribution channel, not a competitor.

---

## 2. Other relevant tools found

### Linters / load analysis
- **agent-sh/agnix**: 524★, Apache-2.0, Rust, active.
  - 788 rules (177 Claude Code), 14 tools;
  - LSP plus VS Code, JetBrains, Neovim and Zed extensions;
  - GitHub Action `uses: agent-sh/agnix@v0`, browser playground, `agnix explain RULE`;
  - safe and unsafe auto-fix tiers; npm, brew, pip and cargo packages.
  - The schema/spec-lint category leader. **Don't compete on rule count.**
- **itsthecsguy/ratchet**: 586★ (created 2026-11-28, fast growth), MIT, Rust.
  - Compiles CLAUDE.md, AGENTS.md and SKILL.md prose into deterministic rules enforced through PreToolUse, PostToolUse and Stop hooks (~1.8 ms).
  - Rule blocks inside markdown; levels shadow < warn < ask < enforce.
  - `lint` flags unchecked claims, stale paths and dead globs.
  - **Baseline keyed on file+code+message without a line number**, plus `--prune`; SARIF and GitHub output; `--git-hook --ci`; works across 9 harnesses.
  - The leader in deterministic enforcement.
- **Topicspot/rulereach**: 0★, Python, by far the closest to our scanner core.
  - Reports instruction files that will **never load**:
    - Claude: unresolved @import, import depth over 4 hops, unmatchable `paths` patterns, `paths` matching no file, AGENTS.md without CLAUDE.md, miscased filenames;
    - Codex: 32 KiB cap overflow;
    - Copilot: `applyTo` problems.
  - `rulereach explain <file>` lists what each tool loads for that file.
  - **Every finding cites the vendor doc**, with exact sentences in `docs/semantics.md`. Severity reflects consequence.
  - No token totals, no "start directory" view, no over-broad trigger detection.
- **piyatat/ruleradar**: 0★. A web demo of "which AGENTS.md / .mdc / CLAUDE.md files load for path X, and the token tax (chars/4)", with an A/B path delta and shareable URLs. Shows that the per-path visualisation is a known idea, done shallowly.
- **agent-clinic/claude-md-doctor**: 41★, MIT, Claude Code plugin.
  - Vitals: size against the official 200-line guidance, plus `/init` boilerplate, emphasis saturation and changelog accretion.
  - Records check: dead paths, foreign-machine paths, unresolved imports, `paths:` matching zero files.
  - Checkable numeric claims.
  - **Backtests each rule against `~/.claude/projects` transcripts:** compliance % and a healthy, ignored or inert verdict.
  - **Enforcement class per rule** (hook / linter-test / judge) and **violation cause triage** (defiance-proven / defiance / dilution / absence → block / warn / slim / re-inject).
  - Writes hook proposals but never installs them. Drafts a CLAUDE.md from transcripts ("receipts") for repos without one.
  - HTML report plus a share-safe README card; findings footnoted to docs.
  - Strongest "evidence" competitor.
- **alifurkangokce/driftlint**: 61★, MIT, TS.
  - dead-path (with "did you mean"), dead-command, **skill-budget** (skill descriptions over the ~15k-char budget become invisible), stale-knowledge (context unchanged while the code churned), foreign-context;
  - optional `--llm` narrative-claim check;
  - **CLAUDE.md↔AGENTS.md "twins"** mirror plus a `--check` CI mode;
  - Reviewed Memory: the agent proposes, a human reviews, sync writes a marked block;
  - auto-memory audit;
  - **GitLab Code Quality output** and `--update-baseline`.
- **hermes-labs-ai/lintlang**: 157★, Apache. Static lint with an `--orchestration` cross-file contradiction mode, a playground, and JSON, SARIF and **GitLab Code Quality** output with a reviewed baseline.
- **fedius01/ccinspect**: 4★.
  - 52 rules, effective merged config with origins (`blame`), a dependency graph with orphans;
  - **transcript audit** ("agents never delegated");
  - economics (cache efficiency, API-equivalent cost);
  - config history from git and transcripts; registers itself as an MCP.
- **YawLabs/ctxlint**, **giacomo/agents-lint**, **pdugan20/claudelint**, **seojoonkim/agentlinter**, **Zandereins/schliff**, **ooocooc/open-skill-sunset** (79★, "which rules still earn their context"), **xmanrey981-design/ctxvet**, **azat-io/token-limit** (64★, token budgets in CI, wrong tokenizer for Claude).
  - All are variations on stale refs, score and size.
  - **Category is saturated:** at least 20 linters were created in 2026.
- **thomaschill/unclog** (39★): global agents, skills, commands and MCP token cost plus MCP invocation counts from transcripts, with a destructive removal picker.
- **mcpware/cross-code-organizer** (398★): a dashboard. "Harness Doctor" has an **Effective Context Map**, and it labels harnesses whose precedence it hasn't verified as "inventory-only". It also has an explainable hygiene score and a context budget per item.
- **migsilva89/loadout** (109★, macOS app): inventory of skills, commands, subagents and MCP with real firing counts; "what does an assistant see if I open this folder".

### Bootstrap / harness setup
- **hoangnb24/repository-harness**: 1,292★, 454 forks, MIT.
  - Installs a compact `AGENTS.md`, a repo map (`docs/README.md`), and decision/plan/runbook templates.
  - Skills run only when explicitly invoked (`$onboard-repository`, `$encode-invariant`, `$improve-harness`).
  - **Safe updater: stores the upstream base in `.harness-core/` and does a three-way merge**, staging conflicts with `--continue` and `--abort`, plus checksum and identity verification.
  - The traction leader for "make a repo agent-ready".
- **shifulegend/claude-ready**: 182★, MIT, created 2026-11-28.
  - A single manual skill `/claude-ready`: read-only gap report, then 3–5 questions, then lean CLAUDE.md (target under 80 lines, cap 200), path-scoped rules, settings permissions and hooks.
  - Merges into existing files; defers to native `/context all` and `/doctor prompt-audit` for checking.
  - Has `evals/evals.json` and a "settings gotchas" table.
  - **The most direct competitor for "start in a repo"**, but it has no measurement, CI or architecture layer.
- **deepklarity/harness-kit**: 111★, `npx @deepklarity/harnesskit init`. The agent writes a table-of-contents CLAUDE.md, flow guides (file:line), inspect and log scripts per component, and skills such as `/hk-rca` and `/hk-pr-review`.
- **salescode-ai/agent-harness**: 2★, plugin.
  - `harness-init` sets up layers one at a time; `harness-audit` gives a level and per-layer score; `harness-upgrade` refreshes unmodified copies only; `harness-improve` works from evidence.
  - Writes AGENTS.md and INVARIANTS.md, plus a "deliberate red test" to prove the sensors work.
- **fraudeg/claude_project_base_management**: 0★.
  - `seed` for empty repos and `audit` for existing ones;
  - **asks the user to paste `/context` and `/usage` as a baseline**, and `measure` later writes a before/after table.
- **Cynrath/agent-context-kit (ACKit)**: 16★.
  - Readiness 0–100; `instructions --explain` (scope, precedence, shadowed instructions for Codex, Claude, Copilot and Gemini);
  - `scan --ci` with SARIF; token-budgeted context packs; a VS Code extension.
- **enmanuelmag/agent-harness-kit** (187★), **RealZST/HarnessKit** (523★, an extension manager app), **adobe/ai-repo-harness-guide** (14★, an Apache guide with five control layers and harness-setup/inspect skills; credible framing source), **10xChengTu/harness-engineering** (105★).

### Readiness scoring
- **Factory Agent Readiness** (proprietary):
  - 9 pillars: Style & Validation, Build System, Testing, Documentation, Dev Environment, Debugging & Observability, Security, Task Discovery, Product & Experimentation;
  - 5 levels: Functional → Documented → Standardized → Optimized → Autonomous; **pass 80% of a level to unlock the next**;
  - `/readiness-report`, `/readiness-fix` and an org dashboard.
- **kodustech/agent-readiness** (146★): an open Factory clone with 39 checks, 7 pillars and 5 levels; `--ci --min-level 3`; optional `--ai`; GitLab mentioned.
- **ambient-code/agentready** (158★): 13 categories, tier weights (55/27/14/4%), Platinum/Gold/Silver/Bronze certification, a research report citing 50+ sources, git-diffable markdown reports, "submit your score".
- **agentready-org/standard** (75★, by Vercel and ora.ai): an "AgentReady" standard for **websites** used by agents, at agentready.org. It owns the name.

### Multi-tool sync (complement, don't build)
- **intellectronica/ruler** (3,026★): `.ruler/` is the single source, distributed to more than 30 agents, with nested loading, MCP propagation and gitignore automation.
- **dyoshikawa/rulesync** (1,742★): unified `.rulesync/` generating rules, ignore, mcp, commands, subagents, skills, hooks and permissions per tool; import and convert.

---

## A. Comparison matrix

Legend: ✓ = yes, ◐ = partial or shallow, ✗ = no or not mentioned. All values come from READMEs and docs.

| Feature ↓ / Tool → | **Ours** | native /doctor+/context | claude-ready | repo-harness | agnix | ratchet | instrlint | cfg-auditor | rulereach | md-doctor | driftlint | ccinspect | ACKit | Factory/kodus/agentready | ruler/rulesync | ECC ctx-budget | jcsoft p-brain |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Load graph per start dir (CLAUDE.md, @import, rules paths, nested, skills, hooks) | ✓ | ◐ live, one session | ✗ | ✗ | ◐ | ✗ | ✗ | ◐ | ✓ per file | ◐ | ✗ | ◐ blame | ✓ explain | ✗ | ✗ | ✗ | ✗ |
| Token estimate always vs lazy | ✓ | ✓ live | ✗ | ✗ | ✗ | ◐ | ◐ cl100k | ✓ | ✗ | ◐ | ✗ | ✓ | ◐ | ✗ | ✗ | ◐ | ◐ |
| Truncation / size-cap detection | ✓ (>40k lazy) | ? | ◐ line cap | ✗ | ◐ | ✗ | ◐ 200 lines | ◐ | ◐ Codex 32KiB | ◐ | ◐ skill budget | ◐ | ✗ | ✗ | ✗ | ✗ | ✗ |
| Unreachable / dead paths globs | ✓ | ? | ✗ | ✗ | ✓ | ✓ | ✗ | ✗ | ✓ | ✓ | ◐ | ✓ | ◐ | ✗ | ✗ | ✗ | ✗ |
| Over-broad trigger (glob matches too much) | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| Stale refs / drift vs code | ◐ | ◐ | ✗ | ✗ | ◐ | ✓ | ✓ | ◐ | ◐ | ✓ | ✓ | ✓ | ◐ | ✗ | ✗ | ✗ | ✓ |
| Contradictions / duplicates | ◐ model smells | ✓ prompt-audit | ◐ | ✗ | ◐ | ◐ | ✓ | ◐ | ✗ | ◐ | ◐ | ◐ | ✓ | ✗ | ✗ | ✗ | ✗ |
| Rule already enforced by tool config | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| ADR current vs history split | ✓ | ✗ | ✗ | ◐ decisions dir | ✗ | ✗ | ✗ | ◐ archive move | ✗ | ✗ | ✗ | ✗ | ✗ | ◐ "has ADRs" | ✗ | ✗ | ◐ append-only ADR |
| Rule registry + review-time check (fresh reviewer) | ✓ | ◐ /code-review uses CLAUDE.md | ✗ | ◐ invariants | ✗ | ✗ enforce instead | ✗ | ✗ | ✗ | ◐ backtest | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ◐ pre-edit guards |
| Deterministic enforcement hooks | ✗ (later) | ✗ | ◐ starter hooks | ◐ | ✗ | ✓ | ✗ | ✗ | ✗ | ◐ proposals | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ |
| Evidence from transcripts / runtime | ✓ InstructionsLoaded | ✓ /insights /usage | ✗ | ✗ | ✗ | ◐ audit history | ✗ | ✗ | ✗ | ✓ | ◐ memory | ✓ | ✗ | ✗ | ✗ | ◐ | ◐ |
| LLM-free CI check | ✓ | ✗ | ✗ | ◐ doctor | ✓ | ✓ | ✓ | ◐ | ✓ | ✗ | ✓ | ◐ | ✓ | ✓ | ◐ | ✗ | ◐ |
| CI baseline (fail only on new) | ✓ | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | ◐ | ◐ min-level | ✗ | ✗ | ✗ |
| GitLab support | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ CodeQuality | ✗ | ✗ | ◐ kodus | ✗ | ✗ | ✗ |
| Hierarchical code map L0/L1/L2 | ✓ | ✗ | ✗ | ◐ flat map | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ◐ packs | ✗ | ✗ | ✗ | ◐ PageRank budgeted |
| Complexity class S–XL drives depth | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ◐ monorepo | ✗ | ✗ | ✗ |
| Apply only picked fixes | ✓ | ✓ confirm | ✓ questions | ✓ explicit | ◐ safe/unsafe | ✓ | ◐ | ✓ y/n/a/q | ✗ | ✓ never auto | ◐ | ◐ | ◐ | ◐ | ✗ | ✗ | ✓ setup units |
| Bootstrap empty repo | later | ◐ /init | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ from transcripts | ✗ | ✗ | ◐ init | ✗ | ✓ init | ✗ | ✗ |
| Safe template updates (3-way merge) | ✗ | ✗ | ✗ | ✓ | ✗ | ✓ update | ✗ | ✓ revert | ✗ | ✗ | ✗ | ✓ restore | ✗ | ✗ | ✗ | ✗ | ◐ |
| Readiness score / levels for execs | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ score | ✗ | ✗ | ✓ grade | ✗ | ✗ | ✓ | ✓ | ✗ | ✗ | ✗ |
| Multi-tool (AGENTS.md, Cursor, Codex) | ◐ | ✗ | ✗ | ✓ | ✓ | ✓ | ◐ | ✗ | ✓ | ◐ | ✓ | ✗ | ✓ | ✓ | ✓ | ◐ | ◐ |
| Doc citation per finding | ? | ✗ | ✗ | ✗ | ✓ explain | ✗ | ✗ | ✗ | ✓ | ✓ | ✗ | ◐ evidence | ✓ | ✓ research | ✗ | ✓ | ✗ |

---

## B. Gaps nobody fills that we fill, and where others are ahead

### Unique or near-unique to us (verify before claiming "only")
1. **Over-broad pointer and trigger detection.** A `paths:` glob or nested CLAUDE.md that loads into far more sessions or files than its content warrants. Everyone checks *matches nothing*; nobody checks *matches too much*.
2. **Per start-directory load simulation with token totals, calibrated by `InstructionsLoaded`.** None of the downloaded READMEs mention `InstructionsLoaded`. rulereach (per file, no tokens) and ACKit (`instructions --explain`) are partial. Native `/context` shows only the current session.
3. **ADR "current decisions vs history" split.** Nobody separates the always-relevant current decision set from the archive to save context. jcsoft's ADRs are append-only with a `supersedes:` link, but there's no load-cost logic.
4. **Code map tiered by complexity class (S–XL → L0/L1/L2 depth).** jcsoft has a budgeted PageRank map, but it's a runtime MCP with Ollama. repository-harness has a flat doc map. Nobody adapts map depth to project size. That addresses the user's own failure mode ("the map was too complex").
5. **Rule registry plus review-time check by a fresh-context reviewer.** claude-md-doctor backtests transcripts and ratchet enforces at tool-call time. Nobody turns the registry into a PR-review checklist with rule IDs. Caveat: native `/code-review` already checks CLAUDE.md rules. Position ours as *registry-scoped, ID-traceable, only the rules relevant to the changed paths*. That's cheaper and auditable.
6. **GitHub and GitLab in a Claude-specific load checker with a baseline.** Only driftlint and lintlang emit GitLab Code Quality, and neither does load-graph analysis.
7. **An executive layer:** budget, consistency and onboarding for a team, not one developer's session. horilla/claudectx gestures at `teams`; Factory has an org dashboard but is proprietary and not about instruction loading.

### Where competitors are clearly ahead: adopt or explicitly don't do
- **Schema/spec lint breadth** (agnix: 788 rules, LSP, playground). **Don't do it.** Recommend agnix in docs and maybe ingest its SARIF.
- **Deterministic enforcement** (ratchet). **Don't build an enforcement engine.** Classify rules as enforceable vs judgment (as ratchet and md-doctor do) and *recommend* a hook, a ratchet rule block or a linter rule.
- **Multi-tool sync** (ruler, rulesync). **Don't do it.** Detect them and treat `.ruler/` or `.rulesync/` as the source of truth so we don't flag generated files.
- **Transcript backtest of rule compliance** (claude-md-doctor). **Adopt a light version:** InstructionsLoaded logs plus optional transcript compliance, opt-in and local.
- **Safe template updates** (repository-harness three-way merge in `.harness-core/`). **Must adopt** for bootstrap and generate, or teams fork once and never upgrade.
- **Readiness levels** (Factory, kodus, agentready). **Adopt the shape, not the scope.** An "instruction-harness maturity level" with an 80% gate is executive-friendly. Don't score test coverage or security; agentready and kodus already do.
- **Dead rules already enforced by config** (instrlint). Cheap and deterministic; add it.
- **Native `/doctor` overlap.** Explicitly position as "the CI and team layer behind `/doctor`". Don't re-implement "migrate always-loaded guidance into skills" as an LLM prompt; give the deterministic numbers that justify it.

---

## C. Ideas worth stealing (with source)

1. **Baseline without line numbers.** Key entries on file + code + message so edits above a finding don't make it "new", with `baseline --prune` and a CI failure when the baseline grows. *(itsthecsguy/ratchet README "Keep it green in CI")*
2. **Rollout levels shadow → warn → ask → enforce** for any check, including our review-time rule check. *(ratchet)*
3. **Enforcement-class taxonomy per rule** (hook / linter-test / judge) and **violation-cause triage** (defiance / dilution / absence → block / warn / slim / re-inject). Put both in our rule registry schema. *(agent-clinic/claude-md-doctor `docs/TAXONOMY.md`)*
4. **Every finding cites the vendor doc sentence**, kept in one `semantics.md`, so findings stay true as Claude Code changes. *(Topicspot/rulereach `docs/semantics.md`; claude-md-doctor `docs/RESEARCH.md`)*
5. **`explain <path>`:** for a file or start directory, print the ordered load list and the reason for each entry. *(rulereach `explain`, ACKit `instructions --explain`, ruleradar A/B path delta)*
6. **Candidate/verdict protocol for model-judged smells:** the CLI writes `candidates.json`, the host model in the session judges, and the CLI applies `verdicts.json`. No API key, and CI stays deterministic. *(jed1978/instrlint `--emit-candidates` / `--apply-verdicts`)*
7. **Config-overlap dead rules** (tsconfig, eslint, prettier, editorconfig, commitlint, .csproj). *(instrlint `src/detectors/config-overlap.ts`)*
8. **Section-split walkthrough with four buckets:** extract (low load rate) / extractable but always-loaded / delete, don't move / must stay. *(instrlint)*
9. **Annotate, don't rewrite**, plus SHA-256 backup manifests, `revert` that refuses to clobber hand edits, and an automated test proving audit mode is read-only. *(emreyildirim/claude-config-auditor)*
10. **Case-study table of popular frameworks** (BMAD, SuperClaude and others) with always-loaded tokens and % of window. Ready-made launch content: run our scanner on the top 10 public Claude Code setups. *(claude-config-auditor `case-studies/`)*
11. **Three-way-merge updater** that stores the upstream base, stages conflicts, and offers `--continue` and `--abort`. *(hoangnb24/repository-harness)*
12. **Explicit-only skills:** installation activates nothing, and skills run only when invoked. That keeps the skill-listing cost low. *(repository-harness; claude-ready uses `disable-model-invocation: true`)*
13. **Paste `/context` and `/usage` as a measured baseline, then `measure` for a before/after table.** An honest ROI proof for executives. *(fraudeg/claude_project_base_management)*
14. **Never present estimates as live numbers;** route "how much context now" questions to native `/context`. *(ECC `skills/context-budget/SKILL.md`)*
15. **Label views "inventory-only" when the precedence model isn't verified.** *(mcpware/cross-code-organizer Harness Doctor)*
16. **Skill-description budget check** (about 15k chars; skills past it are invisible) and the **CLAUDE.md↔AGENTS.md twin** check. Note that Claude Code reads AGENTS.md only when no CLAUDE.md exists at or above it. *(alifurkangokce/driftlint)*
17. **GitLab Code Quality JSON plus SARIF** output formats. *(driftlint `--format gitlab`, lintlang `docs/gitlab.md`)*
18. **Maturity levels with an 80% gate** and a `--min-level` CI gate. *(Factory docs; kodustech/agent-readiness)*
19. **Behavioural evals for our own skills** (`evals/evals.json`) and a "deliberate red test" proving each sensor fires. *(shifulegend/claude-ready; salescode-ai/agent-harness; zernie/testbud "prove each guard actually blocks")*
20. **Browser playground and share-safe README badge or card** for virality. *(agnix playground; claude-md-doctor share card; agentready "submit your score")*
21. **Settings-gotchas table** (deny > ask > allow, `Edit(path)` covers Write, wrapper wildcards). Good bootstrap content. *(claude-ready README)*

---

## D. Positioning statements (executive audience)

- **Budget:** "Know what every agent session costs before it starts. We measure the tokens your instructions add to each session in each part of the repo, show which ones never load and which load everywhere, and keep the number from creeping up in CI."
- **Consistency:** "One rulebook, actually applied. Each team rule has an ID, a scope and a check. Review cites the rule, and CI catches new violations without an LLM bill."
- **Onboarding:** "A new engineer or a new agent gets the right map at the right depth. A small service gets one page; a monorepo gets a three-level map that loads on demand."
- **Trust:** "Deterministic in CI, LLM only where judgement is needed, and nothing changes unless you pick it."
- **One-liner options:**
  - "The budget and governance layer for Claude Code in a team: `/doctor` for one session, this for the whole org."
  - "Context you can audit: what loads, what it costs, which rules hold."
  - "Start any repo right, keep it lean forever."
- **Don't claim** "% savings" without measurement. The space is full of unverified "80% fewer tokens" claims (claudectx, context optimisers). Our credibility edge is measured before/after numbers, via InstructionsLoaded and a `/context` baseline.

---

## E. Name availability (npm `npm view <name>`; GitHub `search/repositories q=<name> in:name`)

| Name | npm | GitHub | Confusing neighbours | Verdict |
|---|---|---|---|---|
| agent-ready | **free** | no exact major repo (918 partial hits) | yzy593409-lgtm/agent-ready (4★) "Score and bootstrap repositories for AI coding agents" is a direct concept clash; ambient-code/agentready (158★); agentready-org/standard + agentready.org (Vercel/ora.ai) | ✗ avoid |
| agentready | **taken** (`agentready@0.4.37`, alias for a14y) | ambient-code/agentready 158★, agentready-org/standard 75★ | as above | ✗ taken |
| just-in-context | **free** | prathyu11/just-in-context (0★, empty); 2 hits total | none significant | ✓ free |
| context-tiers | **free** | AmulyaP07-15/context-tiers (0★, memory tiering lib); hut-trio/context-rotation-tiers (0★) | minor | ✓ mostly free |
| lean-context | **taken** (`lean-context@0.4.3`, "drop-in context optimizer for Claude Code, Codex, Antigravity") | asarnaout/lean-context (5★, a Claude Code plugin); awesamarth/pi-lean-context | same domain | ✗ avoid |
| repo-harness | **taken** (aimpact-inc, 437★) | hoangnb24/repository-harness 1,292★; adobe/ai-repo-harness-guide | strong | ✗ avoid |
| team-harness | **free** | writeitai/team-harness (9★, "coordination layer for CC, Codex, Gemini CLI"); team-harness org (unrelated) | moderate | ◐ usable but muddy |
| harness-kit | **free** unscoped | deepklarity/harness-kit 111★ (npm `@deepklarity/harnesskit`, a direct competitor); RealZST/HarnessKit 523★; enmanuelmag/agent-harness-kit 187★ | strong | ✗ avoid |
| context-ledger | **taken** (`context-ledger@0.4.0`, "session analytics and memory handoff for AI coding agents") | gviiisen/repo-context-ledger 95★, wiztek-llc/context-ledger | same domain | ✗ avoid |
| loadout | **taken** (`loadout@0.0.2`, unrelated) | migsilva89/loadout 109★, "See and manage what your coding assistants load" | direct concept clash | ✗ avoid |

**Usable:** `just-in-context` (best, and it matches the lazy-loading thesis), `context-tiers` (fits the L0/L1/L2 and S–XL story). Before deciding, also check the scoped npm org, the GitHub org name, the domain and the Claude plugin marketplace.
