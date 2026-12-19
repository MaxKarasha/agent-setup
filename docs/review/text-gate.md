# Text gate

Every public text of agent-setup has to survive one objection from a reader who already runs Claude Code well: "this
is obvious, everyone does it anyway". The gate applies to `STANDARD.md`, `plugin/skills/**/SKILL.md`,
`plugin/skills/audit/references/*.md`, `README.md` and launch materials, and runs before each release that changes them.
Each run leaves a record in `docs/review/<date>-gate-<version>.md`.

## Procedure

1. Build the reviewers' folder. Copy the gated texts together with everything they cite: `docs/research/`,
   `docs/semantics.md`, `src/`, `cli/`, `ci/`, `dist/`, `schema/`, `pricing.json`. In round 1 of v0.1 the folder
   held only the texts and the research notes, and 10 of the 42 `unsupported` verdicts turned out to mean "the file
   is not in this folder" rather than "there is no evidence".
2. Run the rubric below with at least three reviewers that never saw this project's reasoning, at least two of them
   from model families other than Claude. One reviewer may take the whole set; the others can split it by file.
   Reviewers do not edit files.
3. Act on every verdict that is not `keep`:
   - `obvious` and `default-behaviour`: delete the item, or cut it down to the part a competent user would not know
     (the number, the trap, the condition under which the default fails).
   - `unsupported`: find the source in `docs/research/`, the evals or the code and cite it, label the number as a
     heuristic, or cut the claim. A verdict that only says the file was missing from the folder is checked against
     the repository and kept when the repository backs the claim.
   - A verdict may be overruled with a written reason, for example when another reviewer kept the item and named
     what is non-obvious, or when the item is a skill's required frontmatter or the minimal step scaffolding the
     model needs to run the skill.
   - `smells.md` is generated: change the wording in `src/catalog.mjs` and run `node tools/gen-smells-doc.mjs`.
     Removing a catalog entry removes a finding ID, which is a behaviour change and outside this gate.
4. Humanize the English texts by structure, not by swapping words: no bold on every item, no heading per paragraph,
   no "**Term** — explanation" lists, no summarising conclusion, no inflated importance, uneven sentence rhythm,
   concrete over generic. Facts and numbers do not change in this step. Ukrainian texts go through the
   `ukr-dev-kit:ukr-humanize` skill and its scanner.
5. Run fresh reviewers once more on the changed files only. The gate passes when no `obvious` or
   `default-behaviour` verdict remains, or each remaining one has a written reason in the record.
6. Run `node tools/validate-plugin.mjs` and `npm test`.

The record lists the models used, the count of each verdict per model, every change with its file and line and the
verdict it answers, and every item kept despite a non-`keep` verdict, with the reason.

## Rubric

Give this to each reviewer as written.

> You are a staff engineer who already runs Claude Code well across several teams. You know the official Claude Code
> docs (CLAUDE.md and memory, rules, skills, hooks, settings, permissions, plugins), `/doctor`,
> `/doctor prompt-audit`, `/code-review`, and Anthropic's prompt-engineering best practices. You are paid to find
> text that wastes a reader's time.
>
> The texts under review (in this folder): STANDARD.md, plugin/skills/*/SKILL.md, plugin/skills/audit/references/*.md
> (smells.md is generated from code: judge it, but mark its items `generated`). Background sources the texts cite:
> docs/research/*.md, docs/semantics.md, and the code they describe.
>
> For every rule, recommendation, pattern card, claim and instruction in the reviewed texts, give one verdict:
> - `obvious`: a competent Claude Code user, or the model on its own, already does this. Say why.
> - `default-behaviour`: Claude Code or the model already does it without being told. Name the doc or behaviour.
> - `unsupported`: a factual claim with no measurement, source or code behind it in this folder.
> - `keep`: it changes behaviour versus the default, or gives a number, trap or condition a competent user would not
>   know. Say what is non-obvious in one line.
>
> Output a Markdown table with columns: file:line | quoted fragment (≤12 words) | verdict | reason. Cover every
> section; group consecutive lines that share a verdict. After the table, list the 5 items that most risk the
> reaction "this is obvious, everyone does it anyway", and the 5 that would most surprise you. Be blunt. Do not edit
> any file.
