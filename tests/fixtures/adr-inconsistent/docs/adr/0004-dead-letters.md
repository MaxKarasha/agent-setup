# ADR-0004: Dead-letter handling

Status: maybe later

## Decision

Jobs that fail every retry move to a dead-letter list.

## Rejected alternatives

- Dropping them: the failure would be invisible.
