# Rules

| ID | Rule | Scope | Tier | Enforced by | Source |
|----|------|-------|------|-------------|--------|
| R-001 | Style files pass the stylesheet linter | `**/*.css` | T1 | `lint:styles` | ADR-0001 |
| R-001 | Every table has a primary key | `db/**` | T2 | review | ADR-0001 |
| R-003 | Queries live in `queries/` | `src/**` | T2 | human | ADR-0002 |
| R-004 | No query touches a table without an owner | `src/**` | T2 | `guard:missing` | ADR-0001 |
