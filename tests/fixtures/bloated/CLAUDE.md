# Bloated sample

Synthetic project used to test how instructions load into context.

## Pointers

@docs/registry.yaml
@notes/a.md
@~/.claude/personal.md
@../outside.md
@web/huge.bin

## Examples that must not load

Imports inside a fenced block are only documentation:

```md
@x.md
```

Imports inside inline code too: `@y.md`. A mention like @maintainer or an address like me@example.com is not an import either.
