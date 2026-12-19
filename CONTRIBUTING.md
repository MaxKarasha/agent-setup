# Contributing

Issues and pull requests are welcome. For a new finding or a change to the load model, open an issue first with the
evidence: a link to the Claude Code documentation, or a measurement you can reproduce (see
`docs/research/2026-12-19-loading-facts.md` and `tools/spike-loading.sh` for how the existing ones were made).

## Setup

Node 20 or newer and git.

```sh
npm ci
npm test
```

Run `npm ci` first: the tests that rebuild `dist/` need esbuild, and without it they are skipped with a message
saying so.

Runtime code in `cli/` and `src/` imports only `node:*` modules. esbuild is a devDependency used only to build the
single-file check.

## Before a pull request

```sh
npm test                               # unit tests on the fixtures in tests/fixtures
node tools/validate-plugin.mjs         # plugin manifests and skills
node tools/gen-smells-doc.mjs --check  # the smell catalog matches src/catalog.mjs
npm run build                          # rebuild dist/agent-setup-check.mjs after a change in src/
node tools/check-dist.mjs              # the committed bundle matches the sources
node tools/bump-version.mjs --check    # one version in every manifest and the bundle
node tools/make-icon.mjs --check       # plugin/.claude-plugin/icon.png matches its drawing
node dist/agent-setup-check.mjs .      # the check passes on this repository
```

CI runs `npm test` on Linux, macOS and Windows and the other checks on Linux. Claude Code sessions in this repository load `.claude/CLAUDE.md` and run a
syntax check after each edit of a `.mjs` file (`.claude/settings.json`); decisions are in `docs/decisions/`.

## Conventions

- Fixtures are synthetic. Never add names, paths, code or numbers from a real private repository.
- Every number shown to a user carries a label: `estimated`, `calibrated` or `measured`.
- A finding needs a documented or measured basis, cited in `docs/semantics.md`. No finding may exist only because a
  repository does not follow this project's layout.
- Finding IDs are stable: `PB0xx` for the scanner, `PB1xx` for findings the model judges.
- The skills keep `disable-model-invocation: true`; the plugin ships no `agents/` directory, and its only binary file
  is `plugin/.claude-plugin/icon.png`, drawn by `tools/make-icon.mjs`.
- To release, `node tools/bump-version.mjs <version>` sets the version in `package.json`, `package-lock.json`, both
  plugin manifests and the npm pin in `plugin/` (`@maxkarasha/agent-setup@<version>`), and rebuilds the bundle. Publish
  that version to npm before the plugin's commit reaches `main`: the marketplace and the Claude Directory serve `main`,
  and its skills run the pinned npm release.
