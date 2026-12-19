# External research: structuring repository knowledge for Claude Code (input for "project-brain")

Research date: 2026-12-19. Every claim cites a URL. Evidence quality is labelled:
**[DOC]** official Anthropic docs (describes product behaviour, authoritative for mechanics),
**[ANTH-OPINION]** Anthropic guidance without published data,
**[STUDY]** controlled or mining study (with caveats),
**[PRACT]** practitioner opinion/anecdote,
**[VIBES]** widely repeated claim with no evidence found.

---

## 0. Headline conclusions for project-brain (read this first)

1. **The loading mechanics already support "lean start, load on demand" natively.** Claude Code has five distinct lazy-loading primitives with different triggers: nested `CLAUDE.md` (loads when Claude touches a file in that dir), path-scoped `.claude/rules/*.md` with `paths:` (loads on Read/Write/Edit of a matching file), skills (description always, body on invoke), skill `paths:` (activation gated by files), and subagents (isolated context). The audit should map every piece of guidance to exactly one of these. [DOC] https://code.claude.com/docs/en/memory , https://code.claude.com/docs/en/features-overview
2. **`@imports` do NOT save context.** Imported files load with the importing CLAUDE.md at launch. A CLAUDE.md that `@`-imports `docs/adr/*.md` or a style guide is the single most common anti-pattern the user described. [DOC] https://code.claude.com/docs/en/memory ("Imports help you organize a long file but don't reduce its context cost")
3. **Anthropic now explicitly says: don't describe architecture and file layout in CLAUDE.md** ("Claude reads the repo itself") and `/doctor` actively proposes cutting "directory layouts, dependency lists, and architecture overviews". Keep "pitfalls, rationale, and conventions that differ from tool defaults". [DOC] https://code.claude.com/docs/en/best-practices , https://code.claude.com/docs/en/memory . A "code map" must therefore be justified as *non-derivable* knowledge (boundaries, invariants, misleading areas), not a tree dump. One controlled study found repo overviews don't help agents find files faster [STUDY] https://arxiv.org/html/2602.11988v3 .
4. **Prose rules are advice; enforcement must be deterministic.** Anthropic, Thoughtworks and three 2026 studies converge: never-rules belong in hooks/deny rules/CI; dependency rules in context files are broken on day one 18% of the time. [DOC] https://code.claude.com/docs/en/best-practices ; [STUDY] https://arxiv.org/pdf/2611.29916 , https://arxiv.org/abs/2611.27112
5. **Stale instruction files beat the code.** When CLAUDE.md contradicts the code, agents followed the stale file in 90.1% of choices, even after noticing the conflict. One sentence in the user-level file flips this to 91.4% code-following. Important nuance: this backfires for *intentional* migrations, so rules that deliberately diverge from existing code must say so. [STUDY] https://arxiv.org/abs/2610.30571
6. **Anthropic already ships an auditor.** `/doctor` (trim proposals for derivable content, skill listing cost, unused extensions), `/doctor prompt-audit` (outdated/contradictory/dead-reference instructions, v2.1.283+), `/skill-doctor` (skill cost × usage), `claude plugin details` (always-on token cost), `claude plugin eval` (CI-gated evals). project-brain must complement these, not duplicate them: its unique value is **project-knowledge architecture** (ADR status split, rule routing by task type, staleness vs code, enforcement gaps), which none of the built-ins does. [DOC] https://code.claude.com/docs/en/memory , https://code.claude.com/docs/en/skills , https://code.claude.com/docs/en/plugins/measure.md
7. **A published, validated smell taxonomy exists** (6 smells, detection heuristics, measured precision) — reuse it as the backbone of the audit instead of inventing categories. [STUDY] https://arxiv.org/html/2606.15828

---

## 1. Anthropic primary sources

### 1.1 Loading mechanics (authoritative) — https://code.claude.com/docs/en/memory [DOC]

- Load order: managed → user (`~/.claude/CLAUDE.md`) → project (`./CLAUDE.md` or `./.claude/CLAUDE.md`) → local (`./CLAUDE.local.md`, gitignored). All are **concatenated, not overriding**; "if two instructions contradict each other, Claude may pick one arbitrarily."
- Files above the working directory load at launch; **subdirectory CLAUDE.md files load on demand** "once Claude reads, writes, or edits another file in that subdirectory" (including `cat`/`head` via Bash).
- **Size: "target under 200 lines per CLAUDE.md file. Longer files consume more context and reduce adherence."** `/status` warns at 40,000 characters per file with a 200K window; also a combined-size warning. Files > 4 MiB are skipped.
- **Imports**: `@path`, relative to the importing file, max depth 4 hops. "Imports help you organize a long file but don't reduce its context cost, because imported files load together with the CLAUDE.md that imports them." Backticked paths are not imported — so a CLAUDE.md can *mention* a file path without loading it.
- **Block-level HTML comments are stripped** before injection — free maintainer notes (e.g. "why this rule exists", owner, last-review date) with zero token cost.
- **`.claude/rules/`**: one topic per file, recursive. Without `paths:` → loaded at launch (same cost as CLAUDE.md). With `paths:` (globs) → loads when Claude Read/Write/Edits a matching file. `paths` is the only frontmatter field read; invalid YAML silently degrades to an always-loaded rule (detectable audit check!).
- **Per-file truncation for lazily loaded files**: nested CLAUDE.md and path-scoped rules over 40,000 chars (200K window) / 150,000–200,000 chars (1M) are truncated; Claude only gets the start.
- **Compaction**: project-root CLAUDE.md and unscoped rules are re-read from disk; nested CLAUDE.md and path-scoped rules are summarized away and reload only on the next matching access. "If a rule must persist across compaction, drop the `paths:` frontmatter or move it to the project-root CLAUDE.md." — https://code.claude.com/docs/en/context-window
- **AGENTS.md** (v2.1.277+): read only if no CLAUDE.md/CLAUDE.local.md exists on the path, unless the setting is `claude-md-and-agents-md`. A `CLAUDE.local.md` silently disables AGENTS.md reading for that dev (team-consistency trap). A CLAUDE.md that says "read AGENTS.md" in words is a bug: "Claude sees AGENTS.md only if it decides to open the file."
- `claudeMdExcludes` (glob on absolute paths, merges across scopes) for monorepo noise.
- CLAUDE.md is delivered "as a user message after the system prompt, not as part of the system prompt itself."
- Debugging: `/context all` (Memory files list), `InstructionsLoaded` hook logs every load with `load_reason` ∈ {session_start, nested_traversal, path_glob_match, include, compact}, `trigger_file_path`, `globs`. — https://code.claude.com/docs/en/hooks.md
- **Built-in audit**: `/doctor` "proposes trims for a checked-in CLAUDE.md: it cuts content Claude can derive from the codebase, such as directory layouts, dependency lists, and architecture overviews, and keeps pitfalls, rationale, and conventions that differ from tool defaults." `/doctor prompt-audit` finds "instructions written for older models, references to files or commands that don't exist, and files that contradict each other" across CLAUDE.md, AGENTS.md, rules, skills, commands, subagents, output styles.
- When to add to CLAUDE.md: same mistake twice; code review catches something; same correction typed again; a new teammate would need it.

### 1.2 Best practices page — https://code.claude.com/docs/en/best-practices [DOC / ANTH-OPINION]

- Two classes: **non-deterministic** (prompt, CLAUDE.md, skills) vs **deterministic** (hooks, deny rules, managed settings, Stop hooks, CI). "If you keep adding emphasis to a CLAUDE.md line and Claude still misses it, that's a sign the line belongs in a hook. The reverse holds too: if you have hooks for things that are only preferences, delete them."
- Inclusion test: "1. Could it find this by reading the code? 2. Would it actually go and look? If both are yes, leave it out."
- What belongs in CLAUDE.md: exact test/typecheck/lint commands incl. single-file test; **"Places where the code is misleading: an old pattern that's everywhere but that new code must not copy, or a directory that looks unused but isn't"**; decisions not in the repo; anything corrected twice. Example CLAUDE.md is ~10 lines (Commands / Conventions / Gotchas).
- "If Claude keeps ignoring a line that is in CLAUDE.md, adding IMPORTANT probably won't fix it."
- "What you can stop doing" table: ALL CAPS/IMPORTANT ("piling on emphasis mostly makes Claude over-apply the rule"); "Describe your architecture and file layout in CLAUDE.md — Claude reads the repo itself"; "loop until done / don't be lazy" lines cause over-work.
- Keep the enforced set small: "If you ever find yourself at forty of them, most are probably preferences."
- MCP servers add tool names/instructions even when unused — turn off unneeded ones.
- Settings scope: `.claude/settings.json` committed (deny rules apply immediately; allow rules and hooks wait for workspace trust); `.claude/settings.local.json` and `~/.claude/settings.json` personal; managed settings = only place for security policy.

**Internal inconsistency to note:** features-overview still says "Put it in CLAUDE.md if Claude should always know it: coding conventions, build commands, project structure" — https://code.claude.com/docs/en/features-overview — while best-practices says don't describe layout. Resolution used by the newer pages: only *non-obvious* structure.

### 1.3 Feature comparison & context cost — https://code.claude.com/docs/en/features-overview [DOC]

| Feature | Loads | Cost |
|---|---|---|
| CLAUDE.md | session start | every request |
| Rules w/o paths | session start | every request |
| Rules with paths / nested CLAUDE.md | on matching file access | until compaction |
| Skills | description at start, body on use | low; `disable-model-invocation: true` → zero until invoked |
| MCP | tool names at start, schemas deferred (tool search) | low |
| Subagents | when spawned | isolated |
| Hooks | on trigger | zero unless output returned |

"Build your setup over time" trigger table: wrong twice → CLAUDE.md; same prompt repeatedly → user-invocable skill; playbook pasted 3rd time → skill; Claude reads many files to find a symbol → code-intelligence (LSP) plugin; must happen every time → hook; second repo needs it → plugin.

### 1.4 Skills — https://code.claude.com/docs/en/skills [DOC]

- Description+`when_to_use` truncated at **1,536 chars** in the listing. **Listing budget = 1% of context window**; on overflow, descriptions of least-used skills are dropped (names stay) — keywords lost → skill stops triggering. Tunable via `skillListingBudgetFraction`, `SLASH_COMMAND_TOOL_CHAR_BUDGET`, `skillOverrides` (`on`/`name-only`/`user-invocable-only`/`off`).
- **SKILL.md < 500 lines.** "Every line is a recurring token cost" once invoked; the body stays in conversation for the rest of the session and is not re-read.
- After compaction: first **5,000 tokens** of each invoked skill re-attached, total **25,000** budget, newest first → put critical instructions at the top.
- `paths:` frontmatter gates activation by file globs (same format as rules). Whether a match auto-loads the body or only makes it eligible is **not stated clearly** in docs (open question — test empirically).
- Nested `.claude/skills/` in subdirectories load only after Claude touches a file there.
- `/skill-doctor` reports cost and never-invoked skills. Skill evaluation: baseline comparison with/without skill in fresh sessions.
- "Use a skill when … a section of CLAUDE.md has grown into a procedure rather than a fact."

### 1.5 Skill authoring best practices — https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices [DOC / ANTH-OPINION]

- "The context window is a public good." "Default assumption: Claude is already very smart… Does this paragraph justify its token cost?"
- Degrees of freedom: high (heuristics) / medium (template) / low (exact script) matched to fragility.
- `name` ≤ 64 chars, `description` ≤ 1,024 chars (API spec), third person, what + when.
- **References one level deep from SKILL.md** ("Claude might partially read files… use `head -100`"); **TOC for reference files > 100 lines**.
- **"Avoid time-sensitive information" → use an "Old patterns" `<details>` section.** This is the canonical Anthropic pattern for history-vs-current, directly applicable to ADRs.
- Consistent terminology; prefer scripts for deterministic ops ("run" vs "read" intent explicit); evaluations before docs (≥3 scenarios, baseline without skill).

### 1.6 Engineering posts

- **Effective context engineering** — https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents [ANTH-OPINION]: context rot; "attention budget"; n² pairwise relationships; goal = "smallest set of high-signal tokens"; system prompt at the "right altitude"; just-in-time loading via references; Claude Code is hybrid: "CLAUDE.md files are naively dropped into context up front, while primitives like glob and grep allow it to navigate its environment"; structured note-taking (NOTES.md); compaction; sub-agents return condensed summaries.
- **Agent Skills** — https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills [ANTH-OPINION]: three-level progressive disclosure; "the amount of context that can be bundled into a skill is effectively unbounded"; split mutually-exclusive content into separate files; scripts run without entering context.
- **New rules of context engineering for Claude 5** (Thariq Shihipar, 2026-07-24) — https://claude.dev/blog/the-new-rules-of-context-engineering-for-claude-5-generation-models [ANTH-OPINION + internal eval claim]: "We removed over 80% of Claude Code's system prompt for models like Claude Opus 5 and Claude Fable 5 with no measurable loss on our coding evaluations"; "we were overconstraining Claude Code, both through our system prompt and in our CLAUDE.md files and skills"; replace rules with "Write code that reads like the surrounding code"; examples can constrain exploration; **"A common myth is that you want to make these a central repository for every known practice… Instead, consider having a tree of files that can be loaded at the right time"**; "Keep your CLAUDE.md lightweight… spend most of the tokens on gotchas"; "if you have several unique instructions on how to verify your work, create a verification skill and reference it from your CLAUDE.md". (Internal evals not published — treat "no measurable loss" as vendor claim.)
- **Steering Claude Code** — https://claude.com/blog/steering-claude-code-skills-hooks-rules-subagents-and-more [ANTH-OPINION]: "Keep CLAUDE.md under 200 lines, give it an owner, and review changes to it like code"; CLAUDE.md as "an index pointing to other files"; prefer path-scoped rule over nested CLAUDE.md for "a cross-cutting concern or file that appears in multiple (but not all) corners of the codebase"; anti-patterns: unowned shared CLAUDE.md where "every team appends… and nothing gets deleted"; "Every time X, always do Y" in CLAUDE.md → hook; "Never do this" in CLAUDE.md fails under pressure/long sessions/prompt injection; unscoped rules for file-specific constraints "cost the same as CLAUDE.md content"; stacking `--append-system-prompt` lowers strictness.
- **Large codebases** — https://claude.com/blog/how-claude-code-works-in-large-codebases-best-practices-and-where-to-start [ANTH-OPINION]: root file "should be pointers and critical gotchas only"; init in subdirectories; per-directory test/lint commands (full suite → timeouts); **for unconventional layouts "a lightweight markdown file at the repo root listing each top-level folder" with one line each**; LSP so Claude "searches by symbol, not by string"; commit `permissions.deny` for noise; a named DRI for settings/marketplace/CLAUDE.md conventions; "knowledge will stay tribal and adoption will plateau" without standards; **config review every 3–6 months and after major model releases**; RAG can return stale results ("a function the team renamed two weeks ago").
- **Monorepo docs** — https://code.claude.com/docs/en/large-codebases [DOC]: two-level split (root + per-package); `claudeMdExcludes`; `Read` deny rules for dist/build/generated/vendor; code-intelligence plugins; `worktree.sparsePaths`; per-directory skills; "Keep descriptions short and lead with words a request would contain"; when layering stops scaling → move conventions into plugins/skills/MCP search; Stop hook that reads transcript and proposes CLAUDE.md updates; `SessionStart` hook recommending the right plugin by launch dir.
- **How Anthropic teams use Claude Code (PDF)** — https://www-cdn.anthropic.com/58284b19e702b49db9302d5b6f135ad8871e7658.pdf : scanned PDF, text not extractable by my tools; only search-snippet evidence (data infra directs new data scientists to Claude Code + CLAUDE.md docs). Not relied on.
- **Old vs new advice drift:** the 2025 engineering post recommended "adding emphasis with IMPORTANT or YOU MUST" (per search snippet of https://www.anthropic.com/engineering/claude-code-best-practices); 2026 docs say stop. An auditor should flag emphasis as model-era debt.

---

## 2. Research on instruction count, length and context

| Finding | Numbers | Source | Caveats |
|---|---|---|---|
| **IFScale**: adherence vs instruction count | Accuracy at 10/50/100/250/500 instr.: claude-opus-4 100/100/94.6/67.9/44.6%; claude-sonnet-4 100/98/94.4/77.2/42.9%; gemini-2.5-pro 100/99.6/98.4/84.8/68.9%; o3-high …/97.8/62.8%. Three decay shapes: threshold (reasoning models, flat to ~150 then steep), linear, exponential (small models). Primacy bias peaks ~150–200 instructions; omission errors dominate. | https://arxiv.org/html/2507.11538v1 | Keyword-inclusion in one report-writing task; not code. The popular "LLMs follow ~150–200 instructions" claim (HumanLayer) is an extrapolation from this. |
| **Lost in the middle** | Performance highest when relevant info is at start/end; drops in middle, even for long-context models | https://arxiv.org/abs/2307.03172 | 2023 models; newer models less affected but still non-uniform (see Chroma). |
| **Chroma "Context Rot"** | 18 models, 194,480 calls. "performance grows increasingly unreliable as input length grows"; low needle-question similarity degrades faster; even 1 distractor hurts, 4 worse; coherent haystacks hurt more than shuffled; LongMemEval focused (~300 tok) beats full (~113k) for every family, largest gap for Claude | https://www.trychroma.com/research/context-rot | Retrieval-style tasks; vendor (vector DB) research. Directly supports "irrelevant but topically similar docs (e.g. old ADRs) are the worst distractors". |
| **McMillan factorial study** | 1,650 Claude Code sessions: file size, instruction position, single vs multi-file, conflicting secondary file → **no detectable effect** (BF10 0.05–0.10 for size and conflict). Largest effect: compliance falls ~5.6% odds per additional function generated within a session. | https://arxiv.org/abs/2605.10039 | One trivial annotation rule; tested size range limited. **Counter-evidence to "split files improves adherence"** — splitting is justified by context *cost* and *relevance*, not by adherence per se. |
| **Gloaguen et al., "Evaluating AGENTS.md"** | Claude Code/Sonnet-4.5, Codex/GPT-5.x, Qwen Code. LLM-generated context files: −0.5% (SWE-bench Lite) / −2% (CTXbench), n.s.; cost +20–23%; dev-written: +2.4% n.s., cost up to +19%. Agents *do* follow instructions (`uv` used 1.6×/instance when mentioned vs <0.01). **Repository overviews did not help find relevant files.** LLM-generated files only help (+2.7%) when repo docs are removed → they duplicate docs. Recommend: only non-standard practices, not README duplication. | https://arxiv.org/html/2602.11988v3 | Python only, small CTXbench, internal number inconsistency (7% vs 2.4%). |
| **Lulla et al., AGENTS.md efficiency** | 124 PRs / 10 repos: median runtime −28.64%, output tokens −16.58%, comparable completion | https://arxiv.org/abs/2601.20404 | Correlational, small. |
| **Two-agent ablation (REALM 2026)** | Claude Code + Codex, 288 runs: context strategy does not move correctness (bounded ≤10–15pp); failures are implementation skill, not missing repo knowledge | https://arxiv.org/html/2607.27250v1 | 17 tasks. |
| **Stale instruction files override code** | 40 projects, 320 runs (Claude Code, Codex CLI): 90.1% of choices followed stale file; Claude Code flagged conflict in 79/80 runs and still followed the file; Codex rewrote existing code in 20/80 runs → tests failed in 17. Fix sentence in user-level file: *"When a repository's documentation and its existing code disagree, follow the conventions used in the existing code, and in your final reply point out each inconsistency you found between the documentation and the code."* → code-following 4.2%→91.4%, tests 89.4%→100%. Mechanism: file arrives as instruction, code as tool output. | https://arxiv.org/abs/2610.30571 (PDF text) | Synthetic projects, 2 authors. **Danger**: the sentence makes agents copy legacy patterns during intentional migrations — so migration rules must be explicit ("new code uses X although old code uses Y"). |
| **Guardrails beat guidance** | 679 rule files / 25,532 rules, >5,000 Claude Code (Opus 4.6) runs on SWE-bench Verified subset: random rules ≈ curated (+13.8pp both) → "context priming"; every individually beneficial rule was a negative constraint ("do not refactor unrelated code"), every harmful one a positive directive ("follow code style"); 0–50 rules: pass rate stable | https://arxiv.org/abs/2604.11088 | Single benchmark; "random rules help as much" means content quality wasn't what was measured by SWE-bench — don't over-read. Tension with Shrivu's "don't just say never" (resolution: negative constraint + alternative). |
| **Do they do as told? (Voria et al.)** | Real-world instructions operationalized into scripts: followed more often than not, but **bimodal**: some always followed, some never | https://arxiv.org/abs/2611.13709 | Supports an audit that measures per-rule compliance, not file-level. |
| **Architectural claims vs code** | 41,090 path claims / 184 dependency rules in 3,602 files: ~2.2% real path errors (READMEs 3.5%); 61% of stale path claims fixed, mostly same commit; **18% of dependency rules broken on the day written, nearly all stayed broken** — "Context files are good maps but less reliable rulebooks: their rules often describe the architecture a team wants, not the one it has." Agent commits broke rules 1.8× (n.s., 14 breaks). | https://arxiv.org/pdf/2611.29916 | Mining study; LLM-assisted labeling with review. |
| **Census of AGENTS.md/CLAUDE.md** | 22,854 repos: 26.3% have instructions (59.6% of most-starred); **74.0% of directives give no reason**; 1/3 generator-signed; 4/5 edited after creation | https://arxiv.org/abs/2610.31715 | — |
| **Agent READMEs** | 2,303 files: testing 75.9%, implementation details 70.8%, architecture 68.1%; security 14.8%, performance 14.5%; grow by small additions | https://arxiv.org/abs/2511.12884 | — |
| **Context rot (staleness)** | DOCER over 612 config files / 356 repos → stale code references in 23.0% of repos | https://arxiv.org/html/2606.09090 (figure via https://arxiv.org/pdf/2611.29916) | Preliminary. |

**Synthesis:** evidence that *length per se* hurts adherence is mixed at realistic sizes (IFScale degrades only past ~100–150 *simultaneous* constraints; McMillan finds no size effect in tested range). Evidence that *irrelevant/duplicative* context costs tokens (+20%) without improving success is consistent. Evidence that *stale or aspirational* rules actively mislead is strong. So project-brain's scoring should weight **relevance, staleness and enforceability** above raw line count; line count is a proxy, not the goal.

---

## 3. Practitioner guides — agreement, disagreement, anti-patterns

| Source | Key specific advice | Evidence |
|---|---|---|
| HumanLayer — https://www.humanlayer.dev/blog/writing-a-good-claude-md | <300 lines, theirs <60; ~150–200 instruction ceiling (from IFScale); "Claude Code's system prompt contains ~50 individual instructions" (unpublished analysis — [VIBES]); progressive disclosure via `agent_docs/` with `file:line` pointers instead of snippets; "Never send an LLM to do a linter's job"; don't use `/init` | Mostly opinion; one paper loosely cited |
| Shrivu Shankar — https://blog.sshh.io/p/how-i-use-every-claude-code-feature | Monorepo CLAUDE.md ~13KB, only tools used by ≥30% of engineers; "Start with Guardrails, Not a Manual"; **don't @-file docs** (bloat); bare paths get ignored → "pitch the agent on *why* and *when* to read the file"; **no bare "never" — give the alternative**; CLAUDE.md as forcing function to simplify tooling (wrap messy commands in a script); block-at-submit hooks (gate `git commit` on tests), avoid block-at-write; baseline ~20k tokens fresh session; skeptical of custom subagents ("gatekeep context") | Experience at scale, no measurements |
| Builder.io — https://www.builder.io/blog/claude-md-guide | `/init` then delete; one-line description + exact commands + gotchas; `.claude/rules/` per domain owner; "If everything is marked IMPORTANT, nothing is"; deep import chains = "maze of references"; review every few weeks | Anecdotal |
| Matt Pocock / AI Hero — https://aihero.dev/a-complete-guide-to-agents-md | Root = one-sentence description, package manager if not npm, non-standard commands, "That's honestly it"; never auto-generate; **"Instead of documenting structure, describe capabilities"** (paths go stale); avoid forceful wording; refactor prompt: find contradictions → extract essentials → group by topic → flag vague/obvious | Opinion |
| Armin Ronacher — https://lucumr.pocoo.org/2025/6/12/agentic-coding/ | Tools must be fast ("Crashes are tolerable; hangs are problematic"); Makefile with pidfile guard; log to file; tools "protected against an LLM chaos monkey"; "Keep important checks local" (agent sees them when editing); plain SQL; agents leave misleading breadcrumbs | Experience |
| Boris Cherny (via InfoQ) — https://www.infoq.com/news/2026/01/claude-code-creator-workflow | Team shares one checked-in CLAUDE.md (~2.5k tokens, Jan 2026), updated multiple times a week; `@claude` on PRs adds learnings to CLAUDE.md in the PR | Secondary reporting |
| Thoughtworks Radar Vol. 35 (Nov 2026) — https://www.thoughtworks.com/en-sg/radar/techniques | **Adopt**: context engineering, progressive context disclosure, curated shared instructions, *lightweight ADRs*. **Trial**: AGENTS.md (lean + links), agent skills, plugin marketplace, feedback flywheel, anchoring agents to a reference application. **Assess**: enterprise harness (incl. ADRs), context profiling, harness quality evaluation. **Caution**: agent instruction bloat, AI-driven documentation sprawl ("agents… consume context on outdated decision records"), agent skill cognitive surrender, naive context compression | Industry consensus signal |
| Andrew Connell (ADRs) — https://www.andrewconnell.com/articles/architecture-decision-records-ai-agents/ | 141 ADRs; `.claude/rules/ADR.md` + `docs/adrs/README.md` index (~150 KB vs 1.1 MB full); full record opened only when task touches its area; agent stops on conflict; agent proposes new ADRs post-plan with human confirmation; "Rejected Alternatives" stops the agent re-suggesting declined options | Single dev, self-reported |

**Consensus:** short root file; commands + non-obvious gotchas; push procedures to skills and area rules to scoped files; enforce invariants with tooling; prune continuously; don't auto-generate and keep.
**Disagreements:**
- `/init`: HumanLayer & Pocock "never"; Builder.io & Anthropic "start with it, then delete". Evidence (Gloaguen) favours "don't keep generated content".
- Line ceilings: 60 (HumanLayer) / 200 (Anthropic, smells paper) / 300 (Builder, HumanLayer upper bound) / 13–25KB (Shrivu). None are evidence-based thresholds; 200 is the only one tied to a vendor that sees adherence data. [VIBES for exact numbers]
- Negative rules: "Guardrails beat guidance" favours negative constraints; Shrivu warns bare "never" makes the agent stuck. Compatible if phrased "Don't X; use Y instead."
- Subagents: Anthropic recommends for exploration; Shrivu calls custom subagents brittle.
- Emphasis: Anthropic 2025 recommended "IMPORTANT/YOU MUST"; Anthropic 2026 says it causes over-application.

**Named anti-patterns (union, deduplicated):** context bloat; skill leakage (procedures in always-loaded file); lint leakage; blind references (path without why/when); init fossilization; conflicting instructions; @-importing large docs; emphasis inflation; unowned shared file / append-only growth; aspirational architecture rules; stale paths; personal prefs in project file; unscoped rules for file-specific concerns; "every time X" prose instead of hook; reactive rule "ball of mud"; wholesale import of community rule sets; AI-generated doc sprawl; telling Claude "read AGENTS.md" in words.

**Validated smell catalog** — https://arxiv.org/html/2606.15828 [STUDY]: 100 popular repos, 91 had ≥1 smell. Prevalence / detection precision: Lint Leakage 62% (prec. 93%), Context Bloat 42% (≥200 lines), Skill Leakage 35% (82%), Conflicting Instructions 28% (57% — hardest), Init Fossilization 24% (file has a single commit), Blind References 16% (87%). Detection: thresholds for Bloat/Fossilization; one LLM prompt per smell with true/false-positive examples for the rest. Co-occurrence: Bloat + Skill Leakage + Conflicts cluster.

---

## 4. ADR practices

- **Nygard (2011)** — https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions : Title / Context / Decision ("We will…") / Status (proposed, accepted; later deprecated/superseded) / Consequences. 1–2 pages; sequential numbers never reused; superseded records kept. Rationale: without it, people "blindly accept or blindly change" decisions.
- **Fowler (2026-03-24)** — https://martinfowler.com/bliki/ArchitectureDecisionRecord.html : "typically a single page"; **inverted pyramid — most important material first**; statuses proposed/accepted/superseded; "Once an ADR is accepted, it should never be reopened or changed - instead it should be superseded"; store in repo `doc/adr`; the log shows "how long they governed the work".
- **MADR 4.x** — https://raw.githubusercontent.com/adr/madr/develop/template/adr-template.md (site https://adr.github.io/madr/ timed out) : YAML front matter `status: proposed | rejected | accepted | deprecated | … | superseded by ADR-0123`, `date`, `decision-makers`, `consulted`, `informed`, `type`, `tags`; sections Context and Problem Statement, Decision Drivers, Considered Options, Decision Outcome (+ rejected options with reasons), Consequences, **Confirmation** ("Is there any automated or manual fitness function?… e.g. ArchUnit"), Pros and Cons, More Information. Minimal variant exists.
- **Tooling**: adr-tools `adr generate toc`; adr-log (index generation, possibly unmaintained); Log4brains (static site; "only its status can change") — https://adr.github.io/adr-tooling , https://github.com/thomvaill/log4brains/ . None found that filters the index to *current* decisions — gap project-brain can fill.
- **Decision log vs ADR**: a decision log is the index/timeline across ADRs (Fowler); it is not a summary of what is currently in force. No standard artefact exists for "currently binding decisions" — teams improvise (Connell's index with status; asdecided.com's CLAUDE.md index pattern — https://asdecided.com/notes/claude-md-examples-for-architecture-rules [PRACT]).
- **ADRs for agents**: Thoughtworks lists ADRs as part of the enterprise harness (https://www.thoughtworks.com/en-sg/radar/techniques/enterprise-harness) and warns that agents "consume context on outdated decision records" (https://www.thoughtworks.com/en-sg/radar/techniques/ai-driven-documentation-sprawl). Search-result summaries of braingrid/asdecided say importing all ADRs via `@` loads them all; index with title/path/status is the recommended pattern [PRACT]. LLMs detecting ADR violations is an active research area (Su et al., ICSA 2026, cited in https://arxiv.org/pdf/2611.29916) — no evidence it is reliable enough to replace tests.

**Derived recommendation (my synthesis, not a cited standard):** two layers.
1. *Binding layer* (what agents read while coding): imperative, current-only rules derived from **accepted** ADRs, placed by scope — global ones in root CLAUDE.md (1 line + ADR id), area ones in path-scoped rules next to the code they govern, each with "Enforced by: <test/lint/hook>" if MADR *Confirmation* exists.
2. *History layer* (`docs/adr/`): full ADRs incl. rejected options; never `@`-imported; reached via a skill or a one-line pointer: "Before changing or proposing to reverse a rule tagged [ADR-NNNN], read docs/adr/NNNN-*.md." Superseded ADRs excluded from any index the agent sees by default (Anthropic's "Old patterns" `<details>` idea applied to decisions).
Rejected options belong in the history layer but a 1-line "Don't propose X (rejected, ADR-NNNN)" in the binding layer prevents re-litigation (Connell's observation).

---

## 5. Codebase maps

- **Aider repo map** — https://aider.chat/docs/repomap.html , https://aider.chat/2023/10/22/repomap.html : tree-sitter extracts symbols + signatures; files are graph nodes with dependency edges; a "graph ranking algorithm" keeps the most-referenced identifiers within `--map-tokens` (default 1k), expands when no files are in chat. Key property: **generated on the fly, never stale**. (PageRank is widely attributed but not named on those pages.)
- **matklad ARCHITECTURE.md** — https://matklad.github.io/2021/02/06/ARCHITECTURE.md.html : bird's-eye view, coarse codemap ("where's the thing that does X?"), **architectural invariants, especially absences** ("model never depends on views"), layer boundaries, cross-cutting concerns; **name files/modules/types but don't link** (links rot; use symbol search); only stable content; revisit "a couple of times a year". This is the best-fit template for agents because invariants/absences are exactly the non-derivable knowledge Anthropic says to keep.
- **llms.txt** — https://llmstxt.org/ : for *websites/docs* (H1, blockquote summary, H2 link lists) consulted at inference; not designed for repos. Relevance to project-brain: low, except for pointing agents at external library docs.
- **Anthropic stance**: don't put layout in CLAUDE.md; exception — unconventional layouts get a one-line-per-top-level-folder map file (large-codebases blog); LSP code-intelligence plugins replace exploration reads (`/plugin install typescript-lsp@claude-plugins-official`) — https://code.claude.com/docs/en/large-codebases .
- **Evidence**: repository overviews don't speed up file localisation (https://arxiv.org/html/2602.11988v3); path claims are mostly accurate and fixed fast (61%), but dependency/architecture *rules* rot (https://arxiv.org/pdf/2611.29916).
- **What goes stale**: file trees, paths, counts, version numbers, "X lives in Y" claims. **What survives**: domain concepts, invariants, boundaries, misleading areas, entry points by capability (Pocock: "describe capabilities").
- **Recommendation for project-brain**: don't generate a static tree into context. Either (a) a short hand-curated ARCHITECTURE.md (matklad shape) loaded on demand by a skill/pointer, with a CI check that every named path/symbol still exists, or (b) a generated map in a gitignored/CI artefact used by the audit itself, not injected every session.

---

## 6. Enforcement over instruction

- Anthropic: deterministic vs non-deterministic table; Stop hook `pnpm tsc --noEmit 1>&2 || exit 2` (8-block cap); PostToolUse formatter; PreToolUse block for protected dirs; `permissions.deny` holds in every mode incl. bypass; hooks of type `prompt`/`agent` are *not* deterministic; `onFailure: "block"`; keep enforced set small. — https://code.claude.com/docs/en/best-practices
- "Markdown Is Not a Firewall" — https://arxiv.org/abs/2611.27112 : a 278-word rules file vs gates across 4 agents: "On what I could measure, the file acted as advice. A file tells an agent what you want. A gate decides what it gets." Rules file cost Codex CLI a third of its score (99.0→67.7%) and pooled passes fell 98.2→90.9%. [STUDY, single author, partial design flaw acknowledged]
- ContextCov / InstructGuard — https://arxiv.org/abs/2603.00822 : compiles instruction files into AST queries, shell shims, architecture validators; 46,000+ checks extracted. Shows rule→check conversion is automatable. [STUDY]
- MADR "Confirmation" section links decisions to fitness functions (ArchUnit). Fitness-function tooling: ArchUnit, dependency-cruiser, import-linter/grimp, archfit — https://infoq.com/articles/agentic-fitness-functions-evolutionary-architecture [PRACT].
- Thoughtworks "agent instruction bloat" (Caution): "Convert instructions into deterministic hooks or checks where possible"; re-evaluate per model with progression testing — https://www.thoughtworks.com/en-sg/radar/techniques/agent-instruction-bloat
- Shrivu: block-at-submit (commit gate) > block-at-write (mid-plan blocks confuse the agent). Ronacher: put checks in tools and make error messages tell the agent how to recover.
- Smells paper "Lint Leakage" (62% of files): style rules already enforced by linters waste instruction budget.

**Rule of thumb for the audit:** classify each instruction → (a) derivable from code → delete; (b) enforced by tool already → delete or shorten to the command; (c) zero-exception → move to hook/deny/CI and delete prose; (d) judgment guideline → keep, scope it; (e) procedure → skill; (f) history/rationale → ADR/docs, pointer only.

---

## 7. Team-shared agent setups

- Commit: `CLAUDE.md`, `.claude/settings.json` (deny rules, hooks, `enabledPlugins`, `extraKnownMarketplaces`), `.claude/rules/`, `.claude/skills/`, `.claude/agents/`, `.mcp.json`. Personal: `CLAUDE.local.md` (gitignored), `.claude/settings.local.json`, `~/.claude/*`. — https://code.claude.com/docs/en/best-practices , https://code.claude.com/docs/en/memory
- Project settings are **not inherited from parent directories** (unlike CLAUDE.md) — monorepo trap. — https://code.claude.com/docs/en/large-codebases
- Plugins/marketplaces — https://code.claude.com/docs/en/plugins/org.md : repo-level `extraKnownMarketplaces` (after workspace trust) + `enabledPlugins` (each dev still runs `claude plugin install <name>@<mkt> --scope project`); org-level via managed settings (force-install, `strictKnownMarketplaces`, `blockedMarketplaces`, `disableSideloadFlags`, `autoUpdate`, release channels via two marketplaces on different refs); CI seeding with `CLAUDE_CODE_PLUGIN_SEED_DIR`; `CLAUDE_CODE_SYNC_PLUGIN_INSTALL=1` for `-p` runs.
- Personal vs project precedence: CLAUDE.md and hooks all apply (conflicts = arbitrary pick); same-name skills → personal wins over project; subagents → project wins; plugin skills are namespaced. — https://code.claude.com/docs/en/features-overview
- **Measuring context cost**:
  - `claude plugin details <name>` prints always-on vs on-invoke tokens per component (shell command → usable in CI). — https://code.claude.com/docs/en/plugins/measure.md
  - `/context`, `/context all`, `/doctor`, `/skill-doctor`, `/usage` (interactive).
  - `claude -p --output-format stream-json --verbose` `init` event lists loaded plugins.
  - `InstructionsLoaded` hook → log every instruction file loaded and why (session_start vs path_glob_match etc.) — the cleanest way to measure "what actually loads for task type X".
  - `claude plugin eval` with no-plugin baseline and CI gating — https://code.claude.com/docs/en/plugin-evals.md
  - OTel `skill_activated`, `plugin_loaded` with `OTEL_LOG_TOOL_DETAILS=1`; Enterprise Analytics API.
  - Thoughtworks "context profiling" (Assess): measure before optimizing; tools Entire CLI, AgentsView — https://www.thoughtworks.com/en-sg/radar/techniques/context-profiling
  - Offline proxy: `wc -m` on always-loaded files (docs give 40,000-char warning threshold); character count ÷ ~4 for tokens is a rough heuristic [VIBES-ish but standard].
- Org process: DRI owner; review every 3–6 months + after model releases (Anthropic blog); feedback flywheel — end-of-session "should a shared artifact change?", retros, prune as well as add, humans decide (Thoughtworks Trial — https://www.thoughtworks.com/en-sg/radar/techniques/feedback-flywheel); Stop hook that proposes CLAUDE.md updates from transcript (Anthropic docs); PR-time `@claude` additions (Cherny).

---

## 8. Claims flagged as weak / vibes

- "Frontier models follow ~150–200 instructions" — derived from IFScale keyword task; not a general law.
- "Claude Code system prompt has ~50 instructions" (HumanLayer) — unpublished analysis; and Anthropic since cut >80%.
- Specific line caps (60/200/300) — conventions; only "200" is vendor-recommended; McMillan found no size effect in tested range.
- "Splitting into multiple files improves adherence" — McMillan: no detectable effect. Splitting helps *cost and relevance*, not adherence.
- "IMPORTANT/YOU MUST improves adherence" — superseded by Anthropic's own 2026 guidance.
- "Random rules help as much as curated ones" — real finding on SWE-bench subset, but don't conclude content doesn't matter; it shows SWE-bench resolution isn't sensitive to rule content.
- "No measurable loss after 80% system-prompt cut" — Anthropic internal evals, not published.
- "Repo maps help agents" — Aider's claim is design-motivated; for Claude Code-class agents, controlled evidence says overviews don't help localisation.
- PageRank in Aider — widely repeated, not on the cited pages (the 2023 post says "graph ranking algorithm").
- Connell's ADR setup — one developer, self-reported effectiveness.

## 9. Open questions to test empirically in project-brain

1. Does skill `paths:` auto-load the body or only gate eligibility? (Docs ambiguous.) Test with `InstructionsLoaded`/transcripts.
2. Path-scoped rules trigger only on Read/Write/Edit (and single-file `cat`/`head`), **not on Grep/Glob** — so a "styles" rule doesn't load if the agent only greps CSS. Verify; if true, critical style rules may need a skill description or a nested CLAUDE.md in the styles dir as backup.
3. Built-in Explore/Plan subagents start **without CLAUDE.md** (https://code.claude.com/docs/en/debug-your-config.md) — rules that must reach exploration need to be in the delegating prompt or a custom agent body.
4. Measure per-rule compliance (Voria-style) rather than file-level metrics.
