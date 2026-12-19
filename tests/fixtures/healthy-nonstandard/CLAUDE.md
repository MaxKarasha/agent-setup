# Ledger service

Small HTTP service that records internal payments. It does not store card data and does not send email.

## Commands

- `npm test` runs the unit tests.
- `npm run lint` checks style. An edit hook runs it after every change.

## Guardrails

- Never run a database migration against production from a laptop: the release pipeline runs them.
- Keep secrets in the environment, never in the repository.

## Where to look

| File | What it is | When to read |
|------|------------|--------------|
| [doc/adr/README.md](doc/adr/README.md) | Decisions in force, one line each | Before changing storage, the API shape or the release flow |
| [docs/api.md](docs/api.md) | Endpoint reference | When adding or changing an endpoint |
| [docs/stories.md](docs/stories.md) | Storybook conventions | When writing a `*.stories.js` file |

## Layout

- `src/` holds the service; `src/components/` the admin UI.
- `doc/adr/` holds the decision records (adr-tools layout).
