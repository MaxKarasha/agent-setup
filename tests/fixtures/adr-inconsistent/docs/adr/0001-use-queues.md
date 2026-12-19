# ADR-0001: Use a queue for background jobs

Status: accepted

## Decision

Background jobs go through one queue.

## Rejected alternatives

- Cron scripts: no retries.
