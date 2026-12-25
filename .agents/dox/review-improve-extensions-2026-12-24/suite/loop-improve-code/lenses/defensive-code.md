---
id: defensive-code
scope: unit
bar: Decisions and effects
---

# Defensive code

Question: Does each guard, fallback, retry, duplicate check, and
compatibility path still earn its place?

## Why

Every guard has a cost. A reader must work out what it protects, and a test
must reach it or it rots unnoticed. Guards for cases that can no longer
happen make code look riskier than it is and bury the checks that matter.
Removing one blindly is worse, because some guards protect against data
today's callers never send, such as a record an older version saved or the
input of a resumed task. This lens keeps each guard that something still
reaches and removes the rest, so every guard left in the code marks a real
danger.

## Detect

List guards, fallbacks, defaults on parse failure, `catch` blocks,
retries, sleeps, duplicate validation, and compatibility branches. Include
checks that a caller already makes. Leave shipped experiments and feature-flag
cleanup to `shipped-experiments`.

For each one, find why it exists and every way data reaches it. Reach
includes persisted data, durable task input, caches, IPC, and older versions,
not only today's callers.

## Evidence that settles it

- the commit that added it, its message, and the tests in that commit
- every source of data that reaches it, with `file:line`
- why-comments nearby

Record the provenance class in `Evidence`: `deliberate-fix`,
`deliberate-feature`, `incidental`, or `unknown`.

## Verdicts

- `keep` with the path that reaches it. When no test pins it, add a `fix`
  row for the missing test only when a real input reaches it, such as a
  crafted file or a record an older version saved. Name that input.
- `fix` to remove it only when no source reaches it and it guards no
  security or data-loss case.
- `human` only when provenance and reach conflict.

## Done when

Each listed item has a row with its provenance class and its reach.
