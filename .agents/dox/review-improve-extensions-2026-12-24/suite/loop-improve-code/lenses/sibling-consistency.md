---
id: sibling-consistency
scope: unit
bar: Simple, not easy
---

# Sibling consistency

Question: Do sibling paths that handle the same input or concern behave the
same way?

## Why

When one loader sorts its input and its twin does not, or one error path
cleans up and its twin returns early, the difference is usually an accident
nobody chose. Users meet it as behavior that depends on which path they
happened to take: errors listed in a different order on another machine, or
a file left open only when something fails. Comparing siblings finds these
accidents, because the majority shows what the code meant to do.

## Detect

Find groups of code that do one job:

- parsers or loaders for similar inputs, and their nested and root passes
- handlers for one event family
- create, update, and delete for one entity
- the success and error paths of one operation

Within each group, compare ordering and sorting, validation, error messages
and categories, defaults, cleanup, logging, and empty or missing input.

## Evidence that settles it

- the behavior most siblings share
- a comment, commit, or test that explains the odd one out

A difference with no stated reason counts as hard evidence under the
investigator rules. Fill in `Behavior change` when users see the difference.

## Done when

Each group is named in `Examined`. Each difference has a row.
