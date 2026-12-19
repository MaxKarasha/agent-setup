# ADR-0003: Use a typed query builder

**Status:** accepted

## Context

Hand-written SQL strings drifted from the schema.

## Decision

Build queries with a typed query builder. This replaces ADR-0002.

## Alternatives considered

- Back to an ORM: rejected, see ADR-0002.
