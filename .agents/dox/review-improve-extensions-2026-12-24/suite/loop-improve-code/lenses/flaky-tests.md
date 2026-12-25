---
id: flaky-tests
scope: unit
bar: Tests, Bug patterns
---

# Flaky tests

Question: Can any test covering the target pass or fail based on timing,
execution order, randomness, shared state, or environment instead of the
behavior under test?

## Why

A flaky test trains engineers to ignore failures and rerun CI until it goes
green, which hides real regressions. Retries, sleeps, and longer timeouts mask
the symptom and slow the suite down. Fixing the root cause—deterministic
signals, fake/injected clocks, seeded randomness, isolated state, and proper
teardown—makes the suite trustworthy and fast.

## Detect

Start with any known flaky tests recorded in `repo-brief.md` from preflight,
then scan test files covering the target for:

- fixed `sleep` / `setTimeout` / `setInterval` / `Thread.sleep` waits used
  for synchronization
- real wall-clock reads (`Date.now`, `time.Now`, `Instant::now`, time-zone or
  DST assumptions) without an injected or fake clock
- unseeded randomness (`Math.random`, `rand`) or UUID/timestamp collisions
- shared mutable module globals, singletons, databases, fixed ports, or temp
  paths not isolated per test
- missing teardown for timers, listeners, child processes, sockets, or temp
  directories
- tests that depend on execution order, map/set iteration order, or async
  completion order without an explicit deterministic signal
- calls to live external networks or services

When safe and fast, reproduce a suspect test by running it repeatedly or in
shuffled order with a hard limit (`timeout 60 ...`).

## Evidence that settles it

- exact `file:line` of the nondeterministic dependency
- reproduction command and failure/pass counts when reproduced
- what the test actually waits for or shares, and the deterministic
  replacement available in this repo (fake timers, `port: 0`, temp dir,
  explicit promise/event/channel, injected clock, seeded RNG, teardown hook)

## Verdicts

- `fix`: replace the nondeterministic dependency with a deterministic signal,
  injected clock, seed, isolated resource, or teardown hook. Never propose
  retries, sleeps, or longer timeouts as a fix.
- `keep`: the nondeterminism is explicitly seeded, mocked, or isolated by a
  helper/fixture cited at `file:line`.
- `human`: the test requires an external system or a harness change outside
  the test/target to stabilize, or reproduction is blocked by missing tools.
- `out-of-scope`: the flaky test covers only code outside the target.

## Done when

`Examined` lists the known flaky tests from preflight, every test file
scanned, and any reproduction commands run.
