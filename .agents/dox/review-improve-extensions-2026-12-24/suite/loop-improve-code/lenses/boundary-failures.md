---
id: boundary-failures
scope: unit
bar: Boundaries, Bug patterns
---

# Boundary failures and bug patterns

Question: Is external input parsed once at the boundary, and does every
failure surface instead of disappearing?

## Why

Bad input does its damage far from where it entered. When a file, an
environment variable, or a saved record is parsed in several places, each
place accepts a slightly different shape, and code deep inside keeps
rechecking raw strings. A swallowed error is worse: the program carries on
with a wrong answer, and whoever debugs it later finds no trace of the
failure. Parsing once at the boundary gives every later line a trusted type,
and a failure that surfaces names its cause while the cause is still close
by.

This is the data-oriented rule to validate at the boundary. Alexis King
sharpens it to "parse, don't validate": turn input into a type that proves
it was checked, instead of checking it and passing the raw value on.

Sources:

- Brian Goetz, "Data-Oriented Programming in Java":
  <https://www.infoq.com/articles/data-oriented-programming-java/>
- Alexis King, "Parse, don't validate":
  <https://lexi-lambda.github.io/blog/2019/11/05/parse-don-t-validate/>

## Detect

- where external data enters: files, environment, CLI arguments, network,
  IPC, databases, and persisted state
- each parse site, `catch` block, parse fallback, and `null` or `-1`
  return
- each bug pattern the quality bar names: shared state read across an
  `await` without a recheck; stream chunks decoded one at a time; persisted
  data parsed with a silent fallback; an error path that drops or misreports
  a failure; cleanup skipped on an early return

## Evidence that settles it

- an input that reaches the path; prefer a real input, such as a crafted
  file, over a test hook
- the contract: types, doc comments, names, and docs

## Missing tests

For each `catch` block or fallback that no test reaches, add a `fix` row for
a test only when a real input reaches it: a crafted file, an environment
value, a stored record, or a message that a caller or the outside world can
produce. Name that input. When only a test hook can reach the path, propose
no test; whether the path should exist is a `defensive-code` question.

## Done when

Each entry point and each `catch` block in the target has a row.
