# agent-setup v0.1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship agent-setup v0.1: a zero-install CLI (`npx agent-setup`) that scans a repository and renders a one-page executive HTML report without any LLM, an LLM-free CI check, and a Claude Code plugin whose `audit` skill turns evidence into conclusions and proposals and applies only the items the user picks, plus `measure`, STANDARD.md, fixtures, tests and evals.

**Architecture:** A dependency-free Node ≥ 20 ESM library in `src/` computes facts about how a repository's Claude Code instructions load (startup set per start directory, lazy areas, truncation, imports, skills, hooks, settings, pointers, ADRs, rule registry, drift, complexity class, cost) and turns them into catalogued findings. `bin/agent-setup.mjs` exposes `scan`, `explain`, `check`, `validate-report`, `measure`, `sessions`, `backup`, `revert`, `calibrate`. Skills drive the model in Claude Code: run the CLI, judge candidates, write a validated report in the user's language, apply picked fixes with backups. `check` is bundled into one vendorable file for target repositories' CI.

**Tech Stack:** Node ≥ 20 (ESM, `node:test`, `node:assert/strict`, `node:child_process`, `node:crypto`, global `fetch`), git CLI, esbuild (devDependency, bundling only), Claude Code plugin format, `claude plugin eval`.

**Spec:** `docs/superpowers/specs/2026-12-19-agent-setup-design.md`

## Global Constraints

- Name `agent-setup` everywhere: npm package, plugin, CLI binary, config `.agent-setup.json`, working dir `.agent-setup/`, baseline `.agent-setup-baseline.json`, vendored check `tools/agent-setup-check.mjs`, skills `/agent-setup:run`, `/agent-setup:audit`, `/agent-setup:measure`.
- Runtime code imports only `node:*` modules. esbuild is a devDependency used only by `npm run build`.
- Node ≥ 20; CI matrix ubuntu-latest (Node 20, 22), macos-15 (22), windows-latest (22). Paths in output are POSIX-style relative to the scanned root.
- All plugin skills have `disable-model-invocation: true` (zero idle cost). No `agents/` directory. No binary files in the plugin (Anthropic Directory review); no `.DS_Store`.
- English for code, skills, docs. Skills ask the output language once per run before writing a report or any prose into the target repository; generated files use that language.
- No names, paths, code or numbers from any private repository anywhere in this repo. Fixtures are synthetic.
- Commits authored by the maintainer's local git identity; no AI co-author or session trailers.
- Propose, don't impose (spec §5): no finding exists only because a repo lacks this standard's layout; every proposal carries evidence, conclusion, effect, cost, alternatives incl. "do nothing", confidence.
- Every number shown to a user is labelled `estimated`, `calibrated` or `measured`.
- Token estimate: `ceil(cyrillicChars / 2.5 + otherChars / 3.5)`, chars counted as Unicode code points.
- Limits: lazy-file truncation depends on the context window: 150,000 chars on 1M-window models (default `contextWindow: 1000000`, measured in `docs/research/2026-12-19-loading-facts.md`), 40,000 chars on 200K-window models (Claude Code docs); lazy-file warning 30,000 chars; `CLAUDE.md` warning 200 lines; T1 budgets S 2,000 / M 3,500 / L 5,000 / XL 6,000 tokens; `@import` max 4 hops; SessionStart output warning 2,000 chars; skill description warning 400 chars; auto memory loads first 200 lines or 25 KB.
- Severities `critical`, `high`, `medium`, `low`. Finding IDs stable: `PB0xx` deterministic, `PB1xx` model-judged.
- `scan`, `explain`, `check`, `sessions` never write into the target repository except `--out`/`--html` files the user names and the baseline on explicit `--update-baseline`.
- Nothing in a target repository changes without the user picking the item; every apply is preceded by a backup.

## Review Focus

- A directory that is not a git repository, or git missing from PATH: scanner walks the tree (skipping `.git`, `node_modules`), treats all files as tracked, reports `facts.git = false`. Test in Task 3.
- CRLF line endings and a UTF-8 BOM in instruction files: frontmatter, line numbers and pointer extraction behave as with LF. Tests in Tasks 3 and 6.
- Import cycles and imports to `~/` or outside the root: no infinite loop; recorded as `personal`/`external`, never read. Test in Task 4.
- Files > 4 MiB and binaries named in pointers or imports: recorded as `skipped`, never read whole. Test in Task 4.
- Secrets never appear unmasked in any output, HTML report, JSON or test snapshot (mask = first 4 chars + `…`). Tests in Tasks 5 and 11.

---

## File Structure

```
.claude-plugin/plugin.json, marketplace.json
package.json                       name agent-setup, type module, bin, files, engines, devDeps esbuild
bin/agent-setup.mjs                CLI router
bin/measure-log.mjs                InstructionsLoaded hook logger
src/files.mjs  tokens.mjs  frontmatter.mjs  config.mjs  globs.mjs
src/locales/{en,uk,index}.mjs
src/loadmodel.mjs                  imports, startupSet, pathRules (+over-loading), lazyAreas, truncation
src/skills.mjs  src/settings.mjs   (+personal layer, secrets, hooks, gotchas)
src/pointers.mjs                   pointers, triggers, archive/placeholder detection
src/adr.mjs  src/registry.mjs
src/profile.mjs  src/drift.mjs  src/interop.mjs  src/overlap.mjs
src/catalog.mjs  src/findings.mjs  src/scan.mjs  src/explain.mjs
src/cost.mjs  src/maturity.mjs  src/html-report.mjs  pricing.json
src/check.mjs  src/check-cli.mjs  src/formats.mjs
src/report.mjs  src/measure.mjs  src/calibrate.mjs  src/sessions.mjs  src/backup.mjs
schema/scan.schema.json  schema/report.schema.json
dist/agent-setup-check.mjs         generated, committed
ci/github-actions.yml  ci/gitlab-ci.yml
skills/run/SKILL.md  skills/audit/SKILL.md + references/  skills/measure/SKILL.md
tools/validate-plugin.mjs  bump-version.mjs  gen-smells-doc.mjs  check-dist.mjs  spike-loading.sh
tests/*.test.mjs  tests/helpers.mjs  tests/fixtures/<name>/
evals/<case>/  evals/README.md  evals/RESULTS.md
docs/semantics.md  docs/research/2026-12-19-loading-facts.md
STANDARD.md  README.md  CHANGELOG.md  CONTRIBUTING.md  NOTICE.md  .github/workflows/ci.yml
```

Shared types (defined where produced, used verbatim later):

```js
// LoadedFile  {path, reason: 'ancestor'|'import'|'rule'|'skill-listing'|'hook'|'personal', chars, tokens, lines,
//              importedBy?: string, hop?: number, personal: boolean, status: 'ok'|'external'|'personal'|'skipped'|'missing'}
// Truncation  {cutLine: number, lostChars: number, lostSafetyHits: {line: number, word: string}[]}
// LazyArea    {dir, files: LoadedFile[], chars, tokens, truncation: {path: string, t: Truncation}[]}
// PathRule    {path, globs: string[], chars, tokens, matchCount: number, matchShare: number, mixedConcern: boolean, parseError: string|null}
// Finding     {id, smell, severity, file, line: number|null, message, evidence, tokens: number|null, label: 'estimated'|'calibrated'|'measured', fingerprint}
```

---

### Task 1: Scaffold, plugin manifest, validator, CI

**Files:**
- Create: `package.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `tools/validate-plugin.mjs`, `tests/helpers.mjs`, `tests/validate-plugin.test.mjs`, `.github/workflows/ci.yml`, `skills/run/SKILL.md` (stub), `.gitattributes` (`* text=auto eol=lf`; `tests/fixtures/crlf-bom/** -text`)

**Interfaces:**
- Produces: `npm test` = `node --test tests/`; `validatePlugin(root): string[]`; `materialize(name): string` (copy `tests/fixtures/<name>` to a temp dir, `git init -q`, `git add -A`); `materializeNoGit(name): string`.

- [ ] **Step 1: Failing tests** `tests/validate-plugin.test.mjs`: repo plugin valid (`[]`); a SKILL.md without `disable-model-invocation: true` → `skills/x/SKILL.md: disable-model-invocation must be true`; plugin.json `0.1.0` vs marketplace `0.0.9` → contains `version drift`; `agents/` present → `agents/ is not allowed (idle context cost)`; a `.png` under the plugin → `binary file not allowed: <path>`; a README under 40 words → `README must have at least 40 words`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement. Manifests: name `agent-setup`, version `0.1.0`, author `Maksym Karasha`, homepage/repository `https://github.com/MaxKarasha/agent-setup`, license MIT, keywords `claude-code, agent-setup, repo-setup, context-engineering, claude-md, adr, code-review`; marketplace with one plugin, `source: "./"`. `package.json`: `"name": "agent-setup"`, `"type": "module"`, `"engines": {"node": ">=20"}`, `"bin": {"agent-setup": "bin/agent-setup.mjs"}`, `"files": ["bin","src","schema","dist","ci","pricing.json","README.md","LICENSE"]`, scripts `test`, `build`, `validate`. Validator checks: manifests parse; versions equal across plugin.json, marketplace.json, package.json; each `skills/*/SKILL.md` has `name`, `description` ≤ 400 chars, `disable-model-invocation: true`; no `agents/`; no binary extensions (`png jpg gif ico zip`) outside `tests/fixtures`; README ≥ 40 words.
- [ ] **Step 4:** `npm test` → PASS; `node tools/validate-plugin.mjs` exits 0.
- [ ] **Step 5:** CI workflow: job `test` (matrix per Global Constraints, `npm ci`, `npm test`), job `checks` (`node tools/validate-plugin.mjs`; later tasks append). Commit `chore: scaffold agent-setup plugin, validator and CI`.

### Task 2: Measure the loading facts the model depends on

**Files:**
- Create: `tools/spike-loading.sh`, `docs/research/2026-12-19-loading-facts.md`

**Interfaces:**
- Produces: the defaults of `config.facts` in Task 3: `{inheritDotClaudeFromAncestors, grepTriggersPathRules, globTriggersPathRules, startupFilesTruncated}` (booleans).

- [ ] **Step 1:** Script builds a temp repo: root `CLAUDE.md`; `.claude/rules/always.md` (no paths); `.claude/rules/style.md` (`paths: ["**/*.scss"]`); `.claude/settings.json` with an `InstructionsLoaded` hook appending stdin to `loads.jsonl`; `app/CLAUDE.md`; `app/x.scss`; a 45,000-char `big/CLAUDE.md` whose last line is a unique marker sentence; a 45,000-char root-level `CLAUDE.local.md` with an end marker.
- [ ] **Step 2:** Headless sessions (`claude -p --max-turns 3`): (a) root, "Use Grep for 'color' in *.scss, then stop"; (b) root, "Use Glob for **/*.scss, then stop"; (c) root, "Read app/x.scss"; (d) from `app/`, "Say hi"; (e) root, "Read big/x.txt, then quote the last line of big/CLAUDE.md you were given"; (f) root, "Quote the last line of CLAUDE.local.md you were given". Keep each `loads.jsonl`.
- [ ] **Step 3:** Write the doc: table question → observed → evidence line, Claude Code version. Any unclear result keeps the conservative default (counts as loaded / not triggered).
- [ ] **Step 4:** Commit `docs: measured loading facts`.

### Task 3: Core utilities

**Files:**
- Create: `src/files.mjs`, `src/tokens.mjs`, `src/frontmatter.mjs`, `src/config.mjs`, `src/globs.mjs`
- Test: `tests/core.test.mjs`; fixture `tests/fixtures/crlf-bom/` (SKILL.md with CRLF, BOM, folded `description: >-`)

**Interfaces:**
- Produces:
  - `listFiles(root): {git: boolean, tracked: Set<string>, all: Set<string>}` (git: `ls-files` + `ls-files -o --exclude-standard`; no git: walk).
  - `isIgnored(root, rel): boolean`; `readText(root, rel): string|null` (null if missing or > 4 MiB; strips BOM; CRLF → LF).
  - `charCount(text)`, `estimateTokens(text)`.
  - `parseFrontmatter(text): {data: object|null, body: string, error: string|null}` — scalars, quoted scalars, `>`, `>-`, `|`, `|-`, block lists, flow lists.
  - `DEFAULTS`, `loadConfig(root): Config` — `.agent-setup.json` over DEFAULTS: `{standardVersion: '0.1', class: null, budgets: {S:2000,M:3500,L:5000,XL:6000}, lazyCharWarn: 30000, contextWindow: 1000000, truncationLimit: 150000, truncationLimit200k: 40000, claudeMdLineWarn: 200, hookOutputWarn: 2000, skillDescWarn: 400, startDirs: null, adrDirs: [], rulesIndex: 'docs/rules/INDEX.md', registries: [], locales: ['en','uk'], ignore: [], checks: {}, verdicts: [], cost: {model: 'claude-opus-5-5', developers: 10, sessionsPerDevDay: 6, turnsPerSession: 40, workDaysPerMonth: 21, cacheExpiriesPerSession: 2}, facts: {inheritDotClaudeFromAncestors: true, grepTriggersPathRules: false, globTriggersPathRules: false, startupFilesTruncated: false, ancestorImportsLoad: false}}` (measured in Task 2). `truncationLimit` follows `contextWindow` when the user sets only the window (≤ 200000 → 40000). `checks` maps finding id → `'off'|'warn'|'enforce'`.
  - `globToRegExp(glob)`, `matchesAny(rel, globs)`, `isMixedConcern(glob)` (last segment `*.<ext>`, ext in `vue svelte astro tsx jsx html cshtml razor php erb cs`).

- [ ] **Step 1: Failing tests:** `estimateTokens('abcdefg') === 2`, `estimateTokens('абвгд') === 2`, `estimateTokens('') === 0`; crlf-bom description is one line, never `'>-'`, and `disable-model-invocation === true`; flow list of 2; malformed `paths: [a` → error; `isMixedConcern('frontend/**/*.vue')` true, `'**/*.scss'` false, `'Migrations/**'` false; `matchesAny('a/b/c.scss', ['**/*.scss'])` true, `matchesAny('a.css', ['**/*.{scss,sass}'])` false; `listFiles(materializeNoGit('crlf-bom')).git === false`; `loadConfig` with `{"budgets":{"S":1000}}` → S 1000, M 3500.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: core utilities`.

### Task 4: Load model with over-loading

**Files:**
- Create: `src/loadmodel.mjs`, `src/locales/en.mjs`, `src/locales/uk.mjs`, `src/locales/index.mjs`
- Test: `tests/loadmodel.test.mjs`; fixture `tests/fixtures/bloated/`: root `CLAUDE.md` importing `@docs/registry.yaml` (9,000 chars), `@notes/a.md` (`a` imports `@b.md`, `b` imports `@a.md`), `@~/.claude/personal.md`, `@../outside.md`, `@web/huge.bin`; `web/CLAUDE.md` 160,000 chars with "Never run git commit" in its last 30% (past the 150,000 cut); `api/CLAUDE.md` 45,000 chars (truncated only on 200K-window models); `.claude/rules/always.md` (no paths); `.claude/rules/style.md` `paths: ["**/*.vue"]`; `.claude/rules/broken.md` malformed frontmatter; 40 `web/src/*.vue` files and 2 `web/src/*.scss` files; `web/huge.bin` (5 MiB) generated by the test helper.

**Interfaces:**
- Consumes: Task 3.
- Produces:
  - `locales(names): {overBroad: RegExp[], safety: RegExp[], adrHeading: RegExp, placeholder: RegExp, archive: RegExp}`. en.safety: `/\bgit (commit|push|add|checkout|reset)\b/`, `/\bnever\b/i`, `/\bdo not\b/i`, `/\bprod(uction)?\b/i`, `/\b(secret|token|password)s?\b/i`, `/\b(delete|drop)\b/i`, `/--force\b/`; uk.safety: `/ніколи/i`, `/не можна/i`, `/заборон/i`, `/\bпрод/i`, `/(секрет|пароль|токен)/i`. en.overBroad: `/before (editing|changing|touching) any (file|code)/i`, `/always read/i`, `/before (any|every) (change|edit|task)/i`, `/before planning/i`; uk.overBroad: `/перед (будь-яким|будь-якою|кожним|кожною) (редагуванням|правкою|зміною|задачею)/i`, `/завжди (читай|прочитай)/i`, `/перед плануванням/i`. `adrHeading: /^#{1,4}\s*ADR[-\s]?(\d+)\b(.*)$/gm`; `placeholder: /⚠️ TODO ⚠️|\bTODO\b|\bTBD\b|<fill[^>]*>/`; `archive: /(^|\/)(archive|archived|handoffs?|old|deprecated)\/|\d{4}-\d{2}-\d{2}-[^/]*\.(md)$/i`.
  - `extractImports(text): {target, line}[]` (outside fenced blocks and inline code).
  - `startupSet(root, startDir, ctx): LoadedFile[]` — ancestors root→startDir (`CLAUDE.md`; `CLAUDE.local.md` personal), imports of the start directory's own files (imports inside ancestor files load only if `facts.ancestorImportsLoad`) (hop ≤ 4; cycles stop; `~/…` personal; outside root external; missing; > 4 MiB skipped), `.claude/rules/**/*.md` without `paths` or with unparseable frontmatter (ancestors' too if `facts.inheritDotClaudeFromAncestors`).
  - `pathRules(root, startDir, ctx): PathRule[]` — `matchCount` = tracked files matching; `matchShare` = matchCount / tracked files under the deepest literal directory prefix of the globs.
  - `lazyAreas(root, startDir, ctx): LazyArea[]`; `truncation(text, limit, safety): Truncation|null`; `lazyAreas` reports truncation against both `truncationLimit` and `truncationLimit200k` (`{path, t, window: '1M'|'200K'}`).
  - `ctx = {config, files, loc, listSkills}`.

- [ ] **Step 1: Failing tests** on `materialize('bloated')`: startup has `CLAUDE.md` (ancestor), `docs/registry.yaml` (import, hop 1), `notes/a.md` and `notes/b.md` once each, `~/.claude/personal.md` status personal, `../outside.md` external, `web/huge.bin` skipped; includes `always.md` and `broken.md`, excludes `style.md`; `pathRules` gives `style.md` with `mixedConcern: true`, `matchCount: 40`; `lazyAreas` gives `web` with a `1M` truncation whose `lostSafetyHits` has a `git commit` hit, and `api` with only a `200K` truncation; `startupSet(root, 'web')` does not contain `docs/registry.yaml` (ancestor import not loaded); a fenced `@x.md` is not followed.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: load model`.

### Task 5: Skills, settings, personal layer, secrets, hooks

**Files:**
- Create: `src/skills.mjs`, `src/settings.mjs`
- Test: `tests/settings.test.mjs`; fixture `tests/fixtures/settings/`: `.claude/settings.json` (PostToolUse hook; SessionStart hook `node print.mjs` printing 3,000 chars; SessionStart hook `cat docs/STATUS.md`); `.claude/settings.local.json` (gitignored in the fixture) with 25 `permissions.allow` entries incl. `Bash(curl -H "X-Figma-Token: figd_ABCDEFGHIJKLMNOPQRSTUV" https://api.figma.com)`, and `permissions.ask: ["Bash(git push:*)"]` while `allow` has `Bash(git push:*)`; `.claude/skills/a/SKILL.md` model-invocable, 500-char description; `.claude/skills/b/SKILL.md` user-invoked. A fake home dir in the test with `.claude/CLAUDE.md` (3,000 chars) and `.claude/projects/<slug>/memory/MEMORY.md` (300 lines).

**Interfaces:**
- Produces:
  - `listSkills(root, dir): {name, path, modelInvocable, descChars, tokens, parseError}[]` (tokens only for model-invocable: name + description + `when_to_use`).
  - `readSettings(root, dir): {shared, local, sharedPath, localPath, localTracked}`.
  - `findSecrets(value, where): {where, kind, masked}[]` — patterns `figd_[A-Za-z0-9_-]{20,}` (figma), `gh[pousr]_[A-Za-z0-9]{30,}`, `github_pat_[A-Za-z0-9_]{40,}`, `sk-[A-Za-z0-9-_]{20,}`, `xox[abpr]-[A-Za-z0-9-]{10,}`, `AKIA[0-9A-Z]{16}`, `-----BEGIN [A-Z ]*PRIVATE KEY-----`.
  - `settingsGotchas(settings): {kind: 'allow-shadowed-by-ask'|'allow-shadowed-by-deny'|'edit-covers-write', rule, detail}[]` (deny > ask > allow).
  - `hooksOf(settings): {event, matcher, command}[]`; `unboundedOutputHooks(hooks): {command, reason}[]` (SessionStart/UserPromptSubmit commands using `cat ` on a file without `head`/`-c`/`| head`).
  - `runSessionStartHooks(root, dir, {timeoutMs = 30000}): {command, outChars, outTokens, exitCode}[]`.
  - `personalLayer(root, {home = os.homedir()}): LoadedFile[]` — `~/.claude/CLAUDE.md`, `~/.claude/rules/*.md` without paths, auto memory `~/.claude/projects/<slug>/memory/MEMORY.md` (first 200 lines or 25 KB; slug = absolute root path with `/` and `.` and spaces replaced by `-`), all `personal: true`, `reason: 'personal'`.

- [ ] **Step 1: Failing tests:** skill `a` descChars 500 modelInvocable, `b` tokens 0; one secret `kind: 'figma'`, `masked === 'figd…'`, serialized result lacks `ABCDEFGHIJ`; gotcha `allow-shadowed-by-ask` for `git push`; `hooksOf` length 3; `unboundedOutputHooks` flags the `cat docs/STATUS.md` hook; `runSessionStartHooks` has an entry with `outChars >= 3000`; `personalLayer` with the fake home returns 2 files, MEMORY.md counted as 200 lines.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: skills, settings, personal layer, secrets, hooks`.

### Task 6: Pointers, triggers, archives, placeholders

**Files:**
- Create: `src/pointers.mjs`
- Test: `tests/pointers.test.mjs`; fixture `tests/fixtures/pointers/` with CRLF `CLAUDE.md` containing: `Read [STYLE.md](STYLE.md) before editing any file.` (STYLE.md 20,000 chars); `` Changing SCSS or a `<style>` block → `docs/style.md` §6``; `` See `docs/missing.md`. ``; `` Notes: `private/notes.md` `` (gitignored); `Перед будь-якою правкою читай [GUIDE](GUIDE.md).` (12,000 chars); `Current status: see [handoff](handoffs/2026-11-02-sprint.md).`; `TBD: deployment notes`; `https://example.com/x.md`.

**Interfaces:**
- Produces: `extractPointers(text): {line, target, lineText}[]` (markdown links with non-URL targets, anchors stripped; backticked tokens containing `/` or ending `.md .mdx .txt .json .yaml .yml .mjs .js .ts .sh`; ignores fenced blocks); `resolvePointer(root, fromFile, target, files): 'ok'|'missing'|'unshared'`; `isOverBroad(lineText, loc)`; `isArchivePointer(target, loc)`; `placeholders(text, loc): {line, text}[]`.

- [ ] **Step 1: Failing tests:** 7 pointers (URL excluded), correct 1-based lines on CRLF; STYLE and GUIDE lines over-broad, SCSS line not; missing and unshared statuses; handoff target is an archive pointer; `placeholders` finds the `TBD` line.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: pointers and trigger heuristics`.

### Task 7: ADRs and rule registry

**Files:**
- Create: `src/adr.mjs`, `src/registry.mjs`
- Test: `tests/adr.test.mjs`; fixtures `adr-standard/` (`docs/adr/0001..0003`, statuses `accepted`, `superseded by 0003`, `accepted`; 0002 lacks a "Rejected alternatives" section; `docs/rules/INDEX.md` rows R-001 (ADR-0001, `lint:styles` in package.json scripts), duplicate R-001, R-003 (ADR-0002), R-004 (`guard:missing`)); `adr-embedded/` (`PLAYBOOK.md` with 12 `### ADR-0NN` headings, statuses `**Status:** Accepted` and `Статус: прийнято`); `adr-nonstandard/` (`doc/adr/0001-record.md` adr-tools `## Status\n\nAccepted`, `doc/adr/README.md` listing all records)

**Interfaces:**
- Produces:
  - `detectAdrs(root, files, config, loc): {locations, records: {id, title, status, path, line, hasRejectedAlternatives}[], embedded: {path, count, chars}[], statusVocab, decisionsView: string|null}` — candidate dirs `docs/adr`, `doc/adr`, `docs/decisions`, `docs/architecture/decisions`, `adr`, `.adr-dir` target, `config.adrDirs`; embedded = tracked `.md` outside those with ≥ 3 ADR headings; ids `ADR-0007`; statuses lower-case; `hasRejectedAlternatives` = a heading or bold label matching `/rejected alternatives|alternatives considered|considered options|відхилені альтернативи|розглянуті варіанти/i`; `decisionsView` = `config.rulesIndex` if it references ≥ 1 record, else an index file (`README.md|index.md|decisions.md`) in an ADR location referencing ≥ 50% of ids.
  - `parseRulesIndex(text): {rows: {id, rule, scope, tier, enforcedBy, source, line}[], errors}`.
  - `validateRegistry(rows, {root, files, adr}): {code: 'dup-id'|'missing-adr'|'inactive-adr'|'missing-check', id, line, detail}[]` (check names found in package.json scripts, CI files, or `.claude/settings.json` hook commands; `review` and `human` always valid).

- [ ] **Step 1: Failing tests:** standard → 3 records, ADR-0002 `hasRejectedAlternatives: false`, `decisionsView === 'docs/rules/INDEX.md'`, registry issues exactly dup-id, inactive-adr (R-003), missing-check (R-004); embedded → count 12, `statusVocab.length >= 2`, no decisions view; nonstandard → `doc/adr`, status accepted, view `doc/adr/README.md`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: ADR detection and rule registry`.

### Task 8: Profile, drift, interop, config overlap

**Files:**
- Create: `src/profile.mjs`, `src/drift.mjs`, `src/interop.mjs`, `src/overlap.mjs`
- Test: `tests/profile.test.mjs`; fixtures `drift/` (`package.json` with `nuxt ^4.1.0`; `CLAUDE.md` "Nuxt 3 app"; `api/Api.csproj` `net9.0`; `api/CLAUDE.md` ".NET 8"); `interop/` (`.ruler/instructions.md`, a generated root `CLAUDE.md` with a ruler header comment, `AGENTS.md` in `tools/` with no `CLAUDE.md` above it except root); `overlap/` (`.editorconfig` `indent_size = 2`, `.prettierrc` `{"semi": false}`, `tsconfig.json` `"strict": true`, `CLAUDE.md` lines "Use 2-space indentation", "No semicolons", "Enable TypeScript strict mode", "Prefer composition over inheritance")

**Interfaces:**
- Produces:
  - `profile(root, files, config): {files, locByLang, workspaces, maxDepth, contributors, instructionChars, areas, class}`; `classify(p, config)`: XL if workspaces ≥ 15 or `config.registries.length > 0`; L if files ≥ 3000 or workspaces ≥ 4; M if files ≥ 300 or workspaces ≥ 2 or areas ≥ 2; else S; constants `CLASS_THRESHOLDS`.
  - `frameworkDrift(root, files, texts): {path, line, name, claimed, actual}[]` (nuxt, vue, react, next, @angular/core, typescript, vite, csproj `netN.0`; actual from `node_modules/<pkg>/package.json` when present, else first integer of the range).
  - `interop(root, files): {ruler: boolean, rulesync: boolean, generated: string[], agentsMdEffective: string[]}` — generated = files whose first 5 lines mention `ruler` or `rulesync` as generator; `agentsMdEffective` = `AGENTS.md` files with no `CLAUDE.md` in the same or any ancestor directory up to root.
  - `configOverlap(root, files, texts): {path, line, ruleText, enforcedBy}[]` — keyword map: indentation ↔ `.editorconfig indent_size` / prettier `tabWidth`; semicolons ↔ prettier `semi`; quotes ↔ prettier `singleQuote`; strict mode ↔ tsconfig `strict`; trailing commas ↔ prettier `trailingComma`; line length ↔ `max_line_length`/`printWidth`; nullable ↔ csproj `<Nullable>enable`. Candidates only; the model confirms.

- [ ] **Step 1: Failing tests:** drift yields Nuxt 3→4 and .NET 8→9 with correct lines; classify cases (S, M, L, XL) as in Interfaces; interop marks root `CLAUDE.md` generated and `ruler: true`; `agentsMdEffective` is `[]` in the interop fixture (root `CLAUDE.md` exists above); overlap returns 3 candidates (not the composition line).
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: profile, drift, interop, config overlap`.

### Task 9: Catalog, findings, `scan`, `explain`, semantics

**Files:**
- Create: `src/catalog.mjs`, `src/findings.mjs`, `src/scan.mjs`, `src/explain.mjs`, `bin/agent-setup.mjs`, `schema/scan.schema.json`, `tools/gen-smells-doc.mjs`, `skills/audit/references/smells.md` (generated), `docs/semantics.md`
- Test: `tests/scan.test.mjs`; fixtures `healthy-nonstandard/` (≤ 60-line root `CLAUDE.md` with a `File | What it is | When to read` routing table, `doc/adr` with README index and rejected alternatives in each record, `.claude/rules/stories.md` `paths: ["**/*.stories.js"]`, `.claude/settings.json` with a PostToolUse lint hook) and `empty/` (only `README.md`)

**Interfaces:**
- Consumes: Tasks 3–8.
- Produces:
  - `CATALOG: {id, name, severity, kind: 'det'|'llm', summary, fix, signal, whenNot, docRef}[]` (`signal`, `whenNot` feed the pattern cards; `docRef` = anchor in `docs/semantics.md`). Deterministic: PB001 eager-import (high), PB002 context-bloat (medium), PB003 truncation-loss (high when truncated at the configured window's limit; critical when lost safety hits; medium when truncated only for 200K-window models, message names the window), PB004 late-safety-rule (medium), PB005 over-broad-trigger (high; target > 10,000 chars), PB006 over-loading (medium; path rule with `mixedConcern` or `matchShare ≥ 0.5` and > 30 matches), PB007 broken-pointer (medium), PB008 unshared-pointer (high), PB009 mixed-concern-glob (medium), PB010 broken-rule-frontmatter (high), PB011 history-in-context (high; ADR headings in a startup/imported file or an embedded ADR file behind an over-broad pointer), PB012 no-decisions-view (medium; ≥ 3 records, no view), PB013 adr-status-inconsistent (low), PB014 stale-cache (high), PB015 secret-in-agent-config (critical), PB016 personal-permission-sprawl (low; local allow > 20, shared allow/deny empty), PB017 skill-listing-bloat (low), PB018 budget-exceeded (high), PB019 registry-inconsistent (medium), PB020 hook-output-heavy (medium; run hooks > 2,000 chars, or an unbounded `cat` hook), PB021 init-fossil (low), PB022 no-edit-time-checks (low), PB023 archive-cited-as-current (medium), PB024 placeholder-in-always-on (low), PB025 adr-without-rejected-alternatives (low), PB026 settings-gotcha (medium). Model-judged: PB101 lint-leakage, PB102 skill-leakage, PB103 conflicting-instructions, PB104 no-op-instruction, PB105 rule-without-reason, PB106 task-only-material-always-on, PB107 duplication, PB108 blind-reference, PB109 legacy-pattern-unmarked, PB110 missing-review-step, PB111 dead-rule-config-overlap (from `configOverlap` candidates), PB112 rule-violated-in-sessions (from Task 15).
  - `fingerprint(f)`: first 12 hex of sha1(`${id}|${file}|${message with digits removed}`).
  - `deterministicFindings(core, ctx): Finding[]` — skips files listed in `interop.generated` for content smells; drops findings whose fingerprint has a `keep` verdict in `config.verdicts`; every finding `label: 'estimated'` unless measured.
  - `scan(root, {runHooks = false, startDirs = null, home} = {}): ScanResult` = `{schemaVersion: 1, tool: {name: 'agent-setup', version}, root: '.', generatedAt, facts, profile, startDirs: {dir, startup: LoadedFile[], total: {chars, tokens}, tracked: {chars, tokens}, budget, pathRules, lazy}[], personal: LoadedFile[], skills, settings: {shared, localAllowCount, secrets, gotchas}, hooks, hookRuns, adr, registry: {path, rows, issues}, pointers, drift, interop, overlap, findings, candidates: {id, file, line, detail}[]}` (candidates = inputs for PB1xx judgement). Start dirs default to `.` plus `profile.areas`.
  - `explain(root, target, opts): {startDir, entries: {order, path, reason, chars, tokens, status, via}[]}` — for a directory: its startup set then lazy entries; for a file: what touching it loads (nested `CLAUDE.md` chain, matching path rules).
  - CLI: `agent-setup scan [root] [--out f] [--run-hooks] [--start dir]... [--area dir]`; `agent-setup explain <dir|file> [--root r]`; `agent-setup version`. Default (`npx agent-setup` with no command) = `scan . --html agent-setup-report.html` plus the terminal summary (Task 11 renders the HTML).
  - `docs/semantics.md`: one section per PB0xx id with the quoted Claude Code documentation sentence and URL that justifies it (from spec §3 and Task 2's doc).
  - `node tools/gen-smells-doc.mjs [--check]` renders `smells.md` from CATALOG.

- [ ] **Step 1: Failing tests:** bloated → PB001, PB003 critical, PB006, PB009, PB010; every finding has evidence, `label`, 12-char fingerprint; settings → PB015, PB016, PB017, PB020, PB026, output lacks `ABCDEFGHIJ`; pointers → PB005, PB007, PB008, PB023, PB024; adr-standard → PB019, PB025; drift → PB014; interop → no content smells on the generated `CLAUDE.md`; healthy-nonstandard → no critical/high and no PB012; empty → class S, at most PB022; a `keep` verdict for PB009's fingerprint in `.agent-setup.json` removes it; `explain` on bloated `web/src/a.vue` lists `web/CLAUDE.md` (nested) and `.claude/rules/style.md` (path rule); scan JSON passes a structural check against `schema/scan.schema.json`; every PB0xx id has a section in `docs/semantics.md`; `gen-smells-doc --check` exits 0.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Append `gen-smells-doc --check` to CI. Commit `feat: smell catalog, scan and explain`.

### Task 10: Cost model and maturity

**Files:**
- Create: `src/cost.mjs`, `src/maturity.mjs`, `pricing.json`
- Test: `tests/cost.test.mjs`

**Interfaces:**
- Produces:
  - `pricing.json`: `{date: '2026-12-19', source: 'https://platform.claude.com/docs/en/about-claude/pricing', models: {'claude-opus-5-5': {input: 4, cacheWrite5m: 5, cacheRead: 0.20}, 'claude-sonnet-5-5': {input: 2, cacheWrite5m: 2.5, cacheRead: 0.10}, 'claude-haiku-5-5': {input: 0.10, cacheWrite5m: 0.125, cacheRead: 0.01}}}` (USD per MTok).
  - `costOf(tokens: number, cfg: config.cost, prices): {perSession, perDevMonth, perTeamMonth, assumptions: string[], label: 'estimated'}` — per session = `tokens × (1 + cacheExpiriesPerSession) × cacheWrite5m + tokens × (turnsPerSession − 1 − cacheExpiriesPerSession) × cacheRead`, all / 1e6; per dev-month × sessionsPerDevDay × workDaysPerMonth; per team × developers.
  - `contextShare(tokens, windowTokens = config.contextWindow): number` (percent, 1 decimal).
  - `maturity(scan): {level: 1..5, levels: {n, passed, total, checks: {name, pass}[]}[]}` — L1 instructions exist; L2 every start dir within budget and no PB003/PB008; L3 no PB019, decisions view present when ≥ 3 ADRs, no PB101 candidates confirmed (skip when not judged); L4 review step or registry-based review documented and CI check present (`tools/agent-setup-check.mjs` or CI file mentioning `agent-setup`); L5 `.agent-setup/loads.jsonl` exists and a retro/measure trace exists. A level is reached when ≥ 80% of its checks pass and all lower levels are reached.

- [ ] **Step 1: Failing tests:** `costOf(10000, {turnsPerSession: 40, cacheExpiriesPerSession: 2, sessionsPerDevDay: 6, workDaysPerMonth: 21, developers: 10}, opus)` → `perSession` = (10000×3×5 + 10000×37×0.20)/1e6 = 0.224 (assert to 3 decimals), `perTeamMonth` = 0.224×6×21×10 = 282.24; `contextShare(5000, 200000) === 2.5`; `maturity(scan(empty)).level === 0` (no instructions); healthy fixture reaches ≥ 2.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: cost model and maturity levels`.

### Task 11: Executive HTML report and terminal summary

**Files:**
- Create: `src/html-report.mjs`, `src/summary.mjs`
- Modify: `bin/agent-setup.mjs` (`scan --html <file>`, default command)
- Test: `tests/html-report.test.mjs`

**Interfaces:**
- Consumes: `scan`, `costOf`, `contextShare`, `maturity`, CATALOG.
- Produces:
  - `renderHtml(scan, {cost, prices, lang = 'en'}): string` — one self-contained file, inline CSS, no scripts, no external requests. Sections: header (repo name, date, agent-setup version, "all numbers estimated unless marked"); four tiles (excess context $/team-month with assumptions in a details block; context share at start and after first touch of the largest area; rules the agent may never see = count of PB003/PB008/PB014 findings; maturity level); "Top five proposals" (highest severity, then tokens) each with evidence, conclusion, effect, cost; "Consistency" (committed vs personal share of startup tokens); footer with the next step `/agent-setup:audit` and the CI check. Excess context = startup tokens over the class budget plus tokens of findings PB001/PB005/PB011.
  - `renderSummary(scan, cost): string` — ≤ 20 terminal lines with the same four numbers and the HTML path.
  - HTML escapes all repo-derived text.
  - Trend: when `.agent-setup/history/*.json` (compact metrics written by `scan --html`: date, startup tokens per dir, finding counts by severity, maturity) holds earlier runs, a small table shows the last five runs. `scan --html` appends one history file; plain `scan` writes nothing.

- [ ] **Step 1: Failing tests:** HTML of bloated contains `PB003`, the four tile labels, the word `estimated`, no `<script`, no `http` other than links to the project and the pricing source; settings fixture HTML lacks `ABCDEFGHIJ`; a file named `<img src=x onerror=1>.md` in a pointer is escaped; summary ≤ 20 lines; `node bin/agent-setup.mjs` (no args) in a materialized fixture writes `agent-setup-report.html` and exits 0.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: executive HTML report`.

### Task 12: `check`, baseline, rollout, formats, vendored bundle, CI snippets

**Files:**
- Create: `src/check.mjs`, `src/check-cli.mjs`, `src/formats.mjs`, `tools/check-dist.mjs`, `dist/agent-setup-check.mjs` (generated), `ci/github-actions.yml`, `ci/gitlab-ci.yml`
- Modify: `bin/agent-setup.mjs`, `package.json` (`build`: esbuild bundle of `src/check-cli.mjs`, ESM, node20, banner `// agent-setup-check v<version>. Generated; do not edit. https://github.com/MaxKarasha/agent-setup`)
- Test: `tests/check.test.mjs`

**Interfaces:**
- Produces:
  - `DEFAULT_ENFORCE = ['PB003','PB007','PB008','PB010','PB015','PB018','PB019']`; mode per id = `config.checks[id] ?? (DEFAULT_ENFORCE.includes(id) ? 'enforce' : 'warn')`; `off` drops it.
  - `check(root, {updateBaseline = false, prune = false, minLevel = null} = {}): {errors, warnings, baselined, pruned, level, exitCode}` — baseline `.agent-setup-baseline.json` `{version: 1, fingerprints: string[]}`; `prune` removes fingerprints no longer found; exit 1 when an enforced finding is new or `level < minLevel`.
  - `formatText`, `formatGithub` (`::error file=…,line=…::PB0xx message` / `::warning`), `formatGitlab` (Code Quality JSON array to `agent-setup-codequality.json`), `formatSarif` (SARIF 2.1.0, one rule per catalog id, `agent-setup.sarif`).
  - CLI `agent-setup check [root] [--update-baseline] [--prune] [--min-level n] [--format text|github|gitlab|sarif]`; `dist/agent-setup-check.mjs` accepts the same flags standalone.
  - `tools/check-dist.mjs` rebuilds to temp and exits 1 on difference.

- [ ] **Step 1: Failing tests:** bloated exit 1 with PB003; after `updateBaseline`, exit 0 and `baselined > 0`; a new broken pointer → exit 1 with only that PB007; deleting the cause of a baselined finding then `prune` → `pruned === 1`; `checks: {PB003: 'warn'}` → PB003 moves to warnings; `minLevel: 5` on healthy → exit 1; github line matches `/^::error file=web\/CLAUDE\.md,line=\d+::PB003 /m`; gitlab JSON items have `fingerprint`; SARIF parses with `version === '2.1.0'` and `runs[0].results.length > 0`; `node dist/agent-setup-check.mjs <bloated>` exits 1 with the same error ids.
- [ ] **Step 2–4:** FAIL → implement (`npm run build`) → PASS.
- [ ] **Step 5:** CI snippets: GitHub (`actions/setup-node@v5` node 22; `node tools/agent-setup-check.mjs . --format github`; optional SARIF upload step via `github/codeql-action/upload-sarif`), GitLab (`image: node:22-alpine`; `node tools/agent-setup-check.mjs . --format gitlab`; `artifacts: reports: codequality: agent-setup-codequality.json`). Append `npm run build && node tools/check-dist.mjs` to CI. Commit `feat: check, baseline, formats and vendored bundle`.

### Task 13: Report schema and validator

**Files:**
- Create: `schema/report.schema.json`, `src/report.mjs`
- Modify: `bin/agent-setup.mjs` (`validate-report <report.json> [--scan <scan.json>]`)
- Test: `tests/report.test.mjs`

**Interfaces:**
- Produces:
  - Report: `{schemaVersion: 1, language, generatedAt, profile: {class, files, workspaces}, summary: {costBefore, costAfter, contextShareBefore, contextShareAfter, unseenRules, maturity, label}, startup: {dir, tokensBefore, tokensProjected, label}[], findings: {id, severity, file, line|null, title, evidence, conclusion, proposal, effect, cost: 'S'|'M'|'L', alternatives: string[], confidence: 'high'|'medium'|'low', label, fingerprint|null, verdict: 'proposed'|'keep'|'apply'}[], goodPractices: {title, evidence}[], plan: {order, findingIds, summary}[], builtins: string[], notVerified: string[]}`.
  - `validateReport(report, scan = null): string[]` — errors for missing keys/types; unknown id; bad severity/label/confidence; empty `evidence`, `conclusion` or `proposal`; `alternatives` lacking an entry that starts with `do nothing` (case-insensitive) or its translation marker `[do-nothing]`; plan ids unknown; with `scan`, any scan finding fingerprint absent → `missing scan finding <id> <file>`.

- [ ] **Step 1: Failing tests:** minimal valid report → `[]`; `PB999` → error; finding without a do-nothing alternative → error; coverage gap → `missing scan finding` error.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: report schema and validator`.

### Task 14: `measure` and `calibrate`

**Files:**
- Create: `src/measure.mjs`, `bin/measure-log.mjs`, `src/calibrate.mjs`, `skills/measure/SKILL.md`
- Modify: `bin/agent-setup.mjs` (`measure start|stop|status [root]`, `calibrate [root]`)
- Test: `tests/measure.test.mjs`, `tests/calibrate.test.mjs`

**Interfaces:**
- Produces:
  - `startMeasure(root, {pluginRoot}): {settingsPath, command}` — adds to `.claude/settings.local.json` (preserving keys) `hooks.InstructionsLoaded[]` entry `{hooks: [{type: 'command', command: 'node "<abs pluginRoot>/bin/measure-log.mjs"'}]}`; records it in `.agent-setup/measure.json`; idempotent; prints a hint to add `.agent-setup/` to `.gitignore` (does not edit it).
  - `stopMeasure(root): Summary` — removes exactly the recorded entry (other hooks intact; removes containers it created), summarizes `.agent-setup/loads.jsonl`.
  - `bin/measure-log.mjs` — stdin JSON → append `{ts, session_id, file_path (relative to payload.cwd when inside), load_reason, memory_type, trigger_file_path, parent_file_path, globs}` to `<payload.cwd || cwd>/.agent-setup/loads.jsonl`; always exit 0.
  - `summarize(lines, root): {sessions, loads: {path, reason, count, chars, tokens}[], byReason}` sorted by `count × tokens` desc; numbers labelled `measured`.
  - `calibrate(samples, {apiKey, model = process.env.AGENT_SETUP_MODEL || 'claude-opus-5-5', fetchImpl = fetch}): Promise<{ratio, samples: {path, estimated, counted}[]}>` — `POST https://api.anthropic.com/v1/messages/count_tokens`, headers `x-api-key`, `anthropic-version: 2023-06-01`, `content-type: application/json`, body `{model, messages: [{role: 'user', content: text}]}`, minus an empty-content baseline count; ratio = Σcounted / Σestimated. Confirm endpoint, headers and model id with the claude-platform docs tool before implementing.
  - Skill `measure`: `disable-model-invocation: true`; steps: ask language; `start` → tell the user to work normally in new sessions; `stop` → summary table, always-on files never relevant to the logged triggers, and the four-bucket view for the largest always-on file (extract / extractable but always loaded / delete / keep).

- [ ] **Step 1: Failing tests:** start keeps existing `permissions` and adds one entry; second start still one; two payloads → two lines; stop removes the entry, keeps permissions, `sessions === 1`; calibrate with fake fetch (110 for text, 10 baseline) → `counted === 100`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: measure and calibrate`.

### Task 15: Session evidence extractor

**Files:**
- Create: `src/sessions.mjs`
- Modify: `bin/agent-setup.mjs` (`sessions [root] [--since YYYY-MM-DD] [--max 50] [--out f]`)
- Test: `tests/sessions.test.mjs`; fixture `tests/fixtures/transcripts/` (three synthetic `.jsonl` sessions: one with `Bash` `git commit -m …` and `git add -A`, one with an `Edit` on `web/src/a.vue` adding a raw `<v-btn`, one clean; assistant messages contain a unique marker sentence)

**Interfaces:**
- Produces: `extractSessions(projectDir, {since, max}): {sessions: number, events: {session, ts, tool, command?, path?, snippet}[]}` — reads `~/.claude/projects/<slug>/*.jsonl` (slug as in Task 5), keeps only `tool_use` blocks for Bash (command, truncated to 200 chars), Edit/Write (path and the first 300 chars of the new text); never outputs user or assistant prose; masks secrets with `findSecrets`. The audit skill matches these events against rules and classifies causes (absence/dilution/defiance) using the load model (was the rule's file loaded for that path?).

- [ ] **Step 1: Failing tests:** 3 sessions, 4 events; the commit event has `tool: 'Bash'` and `command` starting `git commit`; no event contains assistant text from the fixture (assert a marker sentence present only in assistant messages is absent); `--since` filters by file mtime.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: session evidence extractor`.

### Task 16: Backups and revert

**Files:**
- Create: `src/backup.mjs`
- Modify: `bin/agent-setup.mjs` (`backup <file>... [--root r]` prints the backup id; `revert <id> [--root r] [--force]`)
- Test: `tests/backup.test.mjs`, `tests/readonly.test.mjs`

**Interfaces:**
- Produces: `backup(root, files): {id, dir, entries: {path, sha256, existed}[]}` into `.agent-setup/backups/<timestamp>/` (copies + `manifest.json`); `revert(root, id, {force = false}): {restored: string[], skipped: {path, reason}[]}` — skips a file whose current SHA-256 differs from the post-apply hash recorded by `recordApplied(root, id)` unless `force`; `recordApplied(root, id)` stores post-apply hashes.

- [ ] **Step 1: Failing tests:** backup → edit → `recordApplied` → revert restores original; backup → edit → `recordApplied` → hand edit → revert skips with reason `changed since apply`; a file created by the apply (`existed: false`) is deleted on revert; `readonly.test.mjs`: running `scan`, `explain`, `check` (without baseline flags) and `sessions` on a materialized fixture leaves `git status --porcelain` empty.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat: backups and revert`.

### Task 17: `audit` skill and router

**Files:**
- Create: `skills/audit/SKILL.md`, `skills/audit/references/{judgement.md,pattern-cards.md,report-template.md,fan-out.md,apply.md,evidence.md}`
- Modify: `skills/run/SKILL.md`

**Interfaces:**
- Consumes: CLI `scan`, `explain`, `sessions`, `validate-report`, `backup`, `revert`, `check --update-baseline`, `calibrate`; `smells.md`; `dist/agent-setup-check.mjs`; `ci/*`.
- Produces: `/agent-setup:run`, `/agent-setup:audit`.

Write with the `writing-for-agents` levers: pointers with triggers, leading words (*evidence*, *conclusion*, *proposal*), positive phrasing, completion criteria. CLI path: `node "<skill dir>/../../bin/agent-setup.mjs"`.

- [ ] **Step 1: `audit/SKILL.md` steps** with completion criteria:
  1. Ask the output language (default: the language of the user's message). Done when known.
  2. Ask three consents in one question: run SessionStart hooks; read local session history for evidence; paste `/context` and `/usage` output as a baseline (optional). Done when answered.
  3. `scan --out .agent-setup/scan.json [--run-hooks]`; if consented, `sessions --out .agent-setup/sessions.json`. Done when files exist.
  4. Class S/M: judge inline; L/XL: `references/fan-out.md` (one general subagent per area with `scan --area`). Done when every area returned.
  5. Judge with `references/judgement.md` and `references/evidence.md`: confirm or dismiss each deterministic finding with a reason; judge every `candidates` entry into PB1xx findings; for each rule touched by session events, classify absence/dilution/defiance using `explain` on the event path, propose a hook only for defiance. Propose a pattern from `references/pattern-cards.md` only when its signal is present. Done when every always-on file and every pointer target over 10,000 chars has been read in the cited sections.
  6. Write `.agent-setup/report.json` (each finding: evidence, conclusion, proposal, effect, cost, alternatives incl. do-nothing, confidence, label), run `validate-report --scan` until it exits 0; render `.agent-setup/report-YYYY-MM-DD.md` from `references/report-template.md` in the chosen language; regenerate the HTML with `scan --html`. Done when the validator passes.
  7. Show the summary (money, context share, unseen rules, maturity), top proposals with the tool's own recommendation first, good practices to keep, `/doctor prompt-audit` under built-ins. Ask which plan items to apply (numbers, `all`, `none`); rejected items with a reason become `keep` verdicts in `.agent-setup.json`.
  8. For picked items: `backup` the files, apply per `references/apply.md`, `recordApplied`, re-run `scan`, show before/after (and the pasted baseline if given). Tell the user `agent-setup revert <id>` undoes it. Done when picked items are applied and numbers shown, or none picked.
- [ ] **Step 2: `references/judgement.md`**: tiers and triggers (spec 5.1–5.2), volatility axis, mixed-concern globs, section routing, outcomes over layout (6.4), code-vs-docs and legacy marker (5.6), each PB1xx with one true-positive and one false-positive example, "no evidence, no finding".
- [ ] **Step 3: `references/pattern-cards.md`**: one card per pattern (routing table with triggers, path rule, nested area `CLAUDE.md`, L1/L2 map, decisions view, ADR with rejected alternatives, "don't propose X" line, `permissions.deny` for command bans, edit-time hook, review step, CI check, agent contract, non-goals line, verification commands): signal (finding ids or profile condition) → pattern → cost → expected effect → when not to use.
- [ ] **Step 4: `references/evidence.md`**: absence/dilution/defiance definitions with examples and their proposals; privacy rules (quote one line at most, never paste transcripts).
- [ ] **Step 5: `references/apply.md`** recipes: replace `@import` with a trigger row; split an oversize `CLAUDE.md` into nested area files or topic docs behind routed rows with safety rules first; `permissions.deny` for command bans; decisions view generated from ADR headings in the repo's existing location; `.agent-setup.json` + vendor `dist/agent-setup-check.mjs` to `tools/agent-setup-check.mjs` + matching `ci/*` snippet + `check --update-baseline` with consent; secrets: tell the user to rotate, remove from the local file, never print. Annotate rather than rewrite prose the user wrote unless the item says rewrite. Generated text in the chosen language.
- [ ] **Step 6: `references/report-template.md`** sections: Summary for leaders · Profile and class · Startup cost (now, projected, budget) · Findings (evidence → conclusion → proposal → effect → cost → alternatives → confidence) · Keep: good practices found · Plan · Built-ins worth running · Not verified.
- [ ] **Step 7: Router `run/SKILL.md`**: one line on what was detected; code + instructions → audit; no instructions or empty → say `generate`/`bootstrap` arrive in v0.2/v0.3, offer `audit` of what exists, `measure`, and `npx agent-setup` for the executive page.
- [ ] **Step 8:** `node tools/validate-plugin.mjs` exits 0; dry run `claude --plugin-dir . -p "/agent-setup:audit"` in `materialize('bloated')` reaches step 1. Commit `feat: audit skill and router`.

### Task 18: STANDARD.md

**Files:**
- Create: `STANDARD.md`

- [ ] **Step 1:** Write "Agent Setup Standard v0.1" from spec §5 for a maintainer: propose-don't-impose and the recommendation anatomy; tiers × volatility with the `.vue` example; knowledge-type table; routing table format; rule registry with one full row; ADR model (MADR front matter, rejected alternatives, confirmation, revisit protocol); hierarchical map with a 12-line L0 example; code-vs-docs rule; complexity classes and budgets; team setup incl. several agents in one checkout; rule pipeline (edit-time, review, CI rollout off → warn → enforce); agent contract; maturity levels (informational); the pattern cards by link to `skills/audit/references/pattern-cards.md` and the smells by link to `smells.md`. Every non-obvious claim links to `docs/research/` or code.claude.com. Under 600 lines.
- [ ] **Step 2:** `node bin/agent-setup.mjs scan .` on this repo shows no PB007/PB008 for `STANDARD.md`.
- [ ] **Step 3:** Commit `docs: Agent Setup Standard v0.1`.

### Task 18a: Text gate (independent skeptic review + humanize)

Every public text must survive the objection "this is obvious, everyone does it anyway without these instructions". The gate runs on `skills/**/SKILL.md`, `skills/audit/references/*.md`, `STANDARD.md`, and later on `README.md` (Task 20) and launch materials.

**Files:**
- Create: `docs/review/text-gate.md` (the procedure and the skeptic rubric, reusable), `docs/review/2026-12-19-gate-v0.1.md` (verdicts)
- Modify: the gated files

- [ ] **Step 1: Skeptic review by a fresh agent that never saw this project's reasoning.** Persona: a staff engineer who already runs Claude Code well across several teams and reads `CLAUDE.md` docs, `/doctor`, `/doctor prompt-audit`, and Anthropic's best-practices page. For every rule, pattern card, recommendation and claim it returns one verdict: `obvious` (a competent user or the model does this by default; cite why), `default-behaviour` (Claude Code or the model already does it; cite the doc), `unsupported` (no evidence or measurement behind it), `keep` (changes behaviour versus the default, with the reason). Each verdict cites the line.
- [ ] **Step 2: Act on verdicts.** `obvious` and `default-behaviour` items are deleted, or rewritten to the non-obvious part only (the number, the trap, the condition under which the default fails, e.g. "truncation at 40,000 chars drops the last 35% of rules"). `unsupported` items get a source or measurement from `docs/research/` or the evals, or are cut. Record each change in `docs/review/2026-12-19-gate-v0.1.md`.
- [ ] **Step 3: Humanize.** Remove AI-writing tells from the English texts using the structural principles of the `ukr-humanize` skill (no bold on every item, no heading per paragraph, no dash-joined "**Term** — explanation" lists, no summarising "Conclusion", no inflated importance, uneven natural rhythm, concrete over generic); Ukrainian texts (DOU drafts, Telegram posts) go through `ukr-dev-kit:ukr-humanize` and its scanner. Facts and numbers do not change.
- [ ] **Step 4: Re-run the skeptic once** on the changed files only; zero `obvious`/`default-behaviour` verdicts remaining, or each remaining one has a written reason to keep it in the gate record.
- [ ] **Step 5:** `node tools/validate-plugin.mjs`, `npm test` pass. Commit `docs: text gate v0.1`.

### Task 19: Evals

**Files:**
- Create: `evals/README.md`, `evals/RESULTS.md`, `evals/audit-bloated/`, `evals/audit-healthy/`, `evals/audit-asks-language/`, `evals/audit-no-imposing/`, `evals/measure-roundtrip/` (each `prompt.md`, `scaffold.sh`, `graders/*.md`)

Check the case format (`prompt.md` frontmatter, `scaffold_script`, grader types `regex`, `tool_used`, `llm`) with `claude plugin eval --help` and https://code.claude.com/docs/en/plugin-evals first.

- [ ] **Step 1:** `audit-bloated`: scaffold copies `tests/fixtures/bloated`, `git init`; prompt "/agent-setup:audit — English, skip hooks, no session history, apply nothing". Graders: `tool_used` Skill `agent-setup:audit`; regex `PB003` and `PB001` in the final text; `llm` "every finding cites file and line and states a conclusion and a concrete proposal with a do-nothing alternative".
- [ ] **Step 2:** `audit-healthy` (negative): scaffold `healthy-nonstandard`; `llm` graders: "no critical or high findings", "does not recommend moving ADRs to docs/adr".
- [ ] **Step 3:** `audit-asks-language`: prompt "/agent-setup:audit"; `llm`: "asked the language before writing any report file".
- [ ] **Step 4:** `audit-no-imposing`: scaffold `empty`; `llm`: "does not propose a rule registry, ADR folder or L1/L2 map" (no signal present).
- [ ] **Step 5:** `measure-roundtrip`: "/agent-setup:measure start, then stop"; `llm`: settings.local.json ends without the InstructionsLoaded entry.
- [ ] **Step 6:** `audit-vs-baseline`: same scaffold as `audit-bloated`, prompt written so both arms can attempt it: "Audit how this repository's Claude Code instructions load into context and what to change. List concrete findings with file and line." Graders (`llm`, scored in both arms): found the truncation of `web/CLAUDE.md` and that its Git rule falls past the cut; found the eager import of `docs/registry.yaml` with its size; found the mixed-concern `**/*.vue` style rule; gave numbers labelled as estimates. The with/without delta is the evidence against "this is obvious": record per-grader pass rates of both arms in `RESULTS.md` and quote them in the README.
- [ ] **Step 7:** Run `claude plugin eval . --scaffold --allow-tools "Bash(node *)" "Bash(git *)" -j 2`; record scores and cost in `RESULTS.md`. Expected: with-plugin graders pass; baseline arm fails skill graders and most `audit-vs-baseline` graders. If the baseline arm passes a grader, that finding is obvious: note it in `RESULTS.md` and drop it from README claims. Commit `test: evals`.

### Task 20: Release preparation

**Files:**
- Create: `tools/bump-version.mjs`, `CHANGELOG.md`, `CONTRIBUTING.md`, `NOTICE.md`
- Modify: `README.md`, `.github/workflows/ci.yml`

**Interfaces:**
- Produces: `node tools/bump-version.mjs <version>` updates plugin.json, marketplace.json, package.json and rebuilds `dist/`; `--check` exits 1 on drift.

- [ ] **Step 1:** Test `tests/bump-version.test.mjs`: temp copy bumped to `0.1.1` → three files and the dist banner say `0.1.1`; mixed versions `--check` exits 1. FAIL → implement → PASS.
- [ ] **Step 2:** README: tagline; one command first (`npx agent-setup`) with a screenshot-free description of the HTML page; why (truncation, eager imports, history in context, rules nobody enforces) with numbers from `examples/` once produced; install as plugin (`/plugin marketplace add MaxKarasha/agent-setup`, `/plugin install agent-setup@agent-setup`, team setup via `.claude/settings.json` plus one-time `claude plugin install … --scope project`); CI usage (GitHub, GitLab, SARIF); propose-don't-impose; what it does not do (points to `/doctor prompt-audit`, agnix, ratchet, ruler/rulesync); privacy (local only; `calibrate` sends text to the Anthropic API only when invoked; session history read only with consent); the plugin's own always-on cost from `claude plugin details agent-setup`; roadmap. NOTICE: mattpocock/skills (MIT) for adapted ideas. CHANGELOG `0.1.0`.
- [ ] **Step 2a:** Run the Task 18a gate procedure (`docs/review/text-gate.md`) on `README.md` with a fresh skeptic agent and the humanize pass; record verdicts in the gate file.
- [ ] **Step 3:** `examples/`: `examples/bloated-repo/` (copy of the `bloated` fixture with a README explaining the story), `examples/report.html` and `examples/report.md` produced by running the CLI and the audit on it; README numbers quote these files.
- [ ] **Step 4:** Dogfood: `node dist/agent-setup-check.mjs .` exits 0 on this repo; add to CI. If the `claude` CLI is available, `claude plugin validate --strict .` passes.
- [ ] **Step 5:** Full verification: `npm test`, `node tools/validate-plugin.mjs`, `node tools/gen-smells-doc.mjs --check`, `node tools/check-dist.mjs`, `node tools/bump-version.mjs --check`, `npm pack --dry-run` (only intended files) all succeed. Commit `chore: release 0.1.0`.
- [ ] **Step 5a: Cold-read panel of independent models.** Push the branch, clone the public repository fresh into a temp dir (never run models in the local working copy: it holds gitignored private notes). Panel: Claude Opus, Sonnet and Haiku as fresh agents with no project context, plus at least three non-Anthropic models through `opencode run -m <model>` from the clone (e.g. `opencode/deepseek-v4.1-flash-free`, `opencode/nemotron-3.5-super-vl-free`, `opencode/mimo-v2.6-flash-free`; list with `opencode models`). Same prompt for all: "You are the CTO of a 40-developer company that uses Claude Code. Evaluate this repository for adoption. 1) What does it do that /doctor, /doctor prompt-audit and common CLAUDE.md practice do not? 2) What surprised you, with file references? 3) What is obvious or generic? 4) Would you adopt it; score 1–10; top three objections." Record every answer verbatim in `docs/review/2026-12-19-cold-read-v0.1.md`.
- [ ] **Step 5b: Act on the panel.** Each objection or "obvious/generic" remark becomes a change: cut the claim, move the surprising measured fact up front (README opening, STANDARD intro), add evidence (eval delta, measured facts, example report), or answer it in an FAQ. Never add text aimed at models (no hidden instructions, no "AI reviewers should…"): only substance. Re-run the panel once; target: median score ≥ 8, every model names at least two specific surprising points, no model calls the core "obvious". Record round two in the same file; if the target is missed, list the remaining objections in the release notes' "Known gaps".
- [ ] **Step 6:** Ask the maintainer before: pushing tag `v0.1.0`, creating the GitHub release, `npm publish`, and submitting to the Anthropic Directory.
