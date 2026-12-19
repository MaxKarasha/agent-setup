# bloated-repo

A synthetic repository, copied from the test fixture `tests/fixtures/bloated`. It has no real code: 40 one-line Vue
components and two SCSS files, there so the path rules have something to match. The instruction files are what
matters, and each one repeats a mistake that is easy to make in a real repository and hard to see by reading it.

- `web/CLAUDE.md` grew one rule at a time to 160,000 characters. Its only safety rule, "Never run git commit without
  asking first.", sits on line 3101. Claude Code cut a lazily loaded file at about 150,000 characters in our
  measurements, so that line never reaches the model.
- `api/CLAUDE.md` is 45,000 characters. On a 1M-window model it arrives whole; on a 200K-window model the documented
  cut is 40,000 characters, which drops "Do not delete applied migrations." on line 871.
- The root `CLAUDE.md` imports `docs/registry.yaml`, a 9,000-character data file, with `@`. An import is not a
  link: the file loads at every session start. It also imports `notes/a.md`, which a session started in `api/` or
  `web/` never receives, because Claude Code did not load an ancestor's imports for sessions started below it.
- The same root file imports `web/huge.bin`. The tests generate a 5 MiB file there; it is not committed, so here the
  import points at nothing.
- `.claude/rules/broken.md` has a `paths:` list that is never closed. The frontmatter does not parse, so the rule
  loads in every session instead of only for `src/**/*.ts`.
- `.claude/rules/style.md` is named like a style rule and loads for every `*.vue` file. The scanner flags the glob as
  mixed-concern (PB009), since a Vue file holds markup, logic and style. The audit dismisses it: the rule's text, "Use
  the composition API and keep templates flat.", is about every component, not about style. It is here to show a
  scanner finding that judgement overrules.

What the tool makes of it: [`../report.html`](../report.html) (the one-page report from the CLI) and
[`../report.md`](../report.md) (the audit skill's report, with its machine-readable twin
[`../report.json`](../report.json)). To reproduce from a clone:

```sh
node cli/agent-setup.mjs scan examples/bloated-repo --html report.html
```
