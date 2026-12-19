# 1. Store payments in SQLite

Date: 2026-01-10

## Status

Accepted

## Context

One process writes, a few read. The data set stays under a gigabyte.

## Decision

Store payments in a single SQLite file.

## Rejected alternatives

- A hosted database: one more service to run for a small data set.
