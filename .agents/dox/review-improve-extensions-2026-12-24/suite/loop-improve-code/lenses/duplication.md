---
id: duplication
scope: unit
bar: Simple, not easy
---

# Duplication and co-change

Question: Does code that changes together live together, and does each fact
live in one place?

## Why

Two copies of a fact drift apart. Someone fixes one copy, the other keeps
the bug, and both still pass their own tests. Files that always change
together across a module boundary show the same problem at a larger scale:
one decision split across places, so every change must find all of them.
With each fact in one place, and code that changes together in one module, a
change touches one spot and cannot be half done.

## Detect

- file pairs that change together in more than half their commits across a
  module boundary, from `git log --name-only` over the last 12 months
- repeated logic or constants: `ast_grep` for repeated shapes, `grep`
  for literal values
- one feature split across folders
- globals written in one module and read in another
- parameters only one caller uses
- wrappers that pass through; apply the deletion test

For copies found in this unit, also search the other units in `units.md`.
Record all duplicate sites in the same row; keep this a unit-scope lens,
not a second whole-target review.

## Evidence that settles it

- the co-change counts
- each duplicate site
- whether the copies diverged on purpose, from history

## Done when

Each co-change pair above the threshold and each duplicate group has a row.
