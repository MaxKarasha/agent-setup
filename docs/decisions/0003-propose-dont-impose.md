# 3. Propose, don't impose: heuristic findings warn by default

- Status: accepted
- Date: 2026-12-19

## Context and problem statement

Some findings are facts about loading (a file past the size cap, an import that does not exist); others rest on this
project's heuristics, such as the per-class token budgets of PB018. A CI gate that fails builds on a heuristic pushes
teams toward this project's layout instead of toward fewer problems.

## Decision

`check` enforces by default only findings that describe a loss or a break: PB003, PB008, PB010, PB015 and
PB019. (PB007 was on this list until the field study measured its precision at 28%; it warns.) Everything else, PB018 (start directory over its budget) included, is a warning until a team sets it to
`enforce` in `.agent-setup.json`. No finding exists only because a repository lacks this standard's layout, and every
audit proposal lists "do nothing" with its reason.

## Considered options

- Enforce facts, warn on heuristics (chosen): CI stays quiet unless something is lost or broken.
- Enforce every finding: one strict gate, but the budgets are not linked to outcomes, so builds would fail on a guess.
  Rejected.
- Report only, never fail: no false failures, but nothing stops a new truncation or a broken pointer from merging.
  Rejected.

## Consequences

Teams that measured their own budgets can pin them and enforce PB018. The baseline lets a team adopt the check without
fixing old findings first.
