# ADR-0002: Retry failed jobs

## Decision

A failed job is retried three times with backoff.

## Rejected alternatives

- No retries: transient errors would lose work.
