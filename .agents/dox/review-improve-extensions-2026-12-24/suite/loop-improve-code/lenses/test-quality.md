---
id: test-quality
scope: unit
bar: Tests
---

# Test quality

Question: Does each test fail on a real regression, and only then?

## Why

A test earns its place in two moments: it fails when someone breaks the
behavior it names, and it stays green otherwise. A test that passes no
matter what gives false confidence. A test that breaks on every refactor
teaches people to update expected values without reading them. Both slow
work down and still let regressions through. Tests that check observable
outcomes, including rejected inputs and illegal transitions, catch the bugs
that code review misses.

## Detect

- tests that assert only presence ("is defined", "does not throw")
- tests that assert call counts, private methods, or module mocks
- expected values computed by the code under test
- tests that look like they would still pass when the behavior they name
  breaks; write the break as a command in `Proposed change` for the apply
  step to run, and never edit files yourself
- state machines with no rejected-transition tests
- untested branches in risky code; run coverage when the repository supports
  it

Skip coverage tests for trivial glue. Leave tests that should not exist at
all to `unnecessary-tests`; this lens strengthens tests worth keeping and
adds the missing ones.

## Evidence that settles it

- the test body and the code it claims to cover
- coverage output, when the repository supports coverage

## Done when

Each test file that covers the target is listed in `Examined`. Each weak or
missing test has a row.
