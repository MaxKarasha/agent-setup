# ADR-0001: Use PostgreSQL for storage

Status: accepted

## Context

The service needs transactions and relational queries.

## Decision

Store all domain data in PostgreSQL.

## Rejected alternatives

- A document database: no cross-collection transactions.
- Flat files: no concurrent writers.
