---
id: unnecessary-tests
scope: unit
bar: Tests, Simple, not easy
---

# Unnecessary tests

Question: Does each test guard a real behavior risk that no other test
already guards?

## Why

A test is code. Someone reads it, keeps it passing, and waits for it on every
run. It repays that cost only when it catches a regression a user would see.
Tests written by reflex never do: a test for trivial glue, a second test of
covered behavior, a check that a mock was called, a test for a requirement
nobody has. Agents add them freely, because an extra test looks thorough. A
suite of fewer, sharper tests runs faster, and every failure in it is worth
reading.

Kent Beck asks that a test change its result when behavior changes, and keep
it when only structure changes. Google's testing guidance reaches the same
place: test through public APIs, and check state, not interactions. Coverage
finds untested code; it does not measure whether a test is worth having.

Sources:

- Kent Beck, "Test Desiderata": <https://testdesiderata.com/>
- Software Engineering at Google, "Unit Testing":
  <https://abseil.io/resources/swe-book/html/ch12.html>
- Martin Fowler, "Test Coverage":
  <https://martinfowler.com/bliki/TestCoverage.html>

## Detect

Find tests that:

- repeat another test's behavior through the same seam, with only cosmetic
  changes to the input
- cover trivial glue, constants, re-exports, generated code, configuration
  values, or prose
- restate what the type checker or a schema already proves
- check implementation instead of behavior: private functions, call counts,
  mock interactions, or internal ordering no caller can see
- guard a requirement the code doesn't have: input no caller or stored data
  can produce, an option nobody sets, or a feature that doesn't exist yet
- pinned behavior for a past refactor and now repeat what behavior tests
  cover
- snapshot large output that changes with every edit and that nobody reviews

When the behavior deserves a test but this test can't catch its break, leave
it to `test-quality`, which strengthens tests worth keeping.

## Evidence that settles it

- the commit that added the test; a test added with a bug fix pins that bug
- the other test that covers the same behavior, by name
- the break this test fails to catch; write it as a command in
  `Proposed change` for the apply step to run, and never edit files yourself
- whether any caller, stored record, or public contract can produce the
  test's input

## Deciding

- `fix`: remove or merge the test. Name the test that still covers its
  behavior, or the break it fails to catch.
- `keep`: the test pins a past bug, a rejected transition, a boundary input
  that real data reaches, or a public contract. Say which.

## Done when

Each test file that covers the target is listed in `Examined`. Each test to
remove or merge has a row that names its replacement or the break it misses.
