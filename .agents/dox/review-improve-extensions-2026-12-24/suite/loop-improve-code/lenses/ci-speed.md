---
id: ci-speed
scope: repo
bar: Priorities
---

# CI speed

Question: Does CI waste wall-clock time on redundant work, missing caches,
unnecessary serialization, or over-broad triggers?

## Why

Slow CI delays every fix, encourages batching unrelated changes, and wastes
compute. Small, verifiable changes—caching package or build stores, running
independent checks in parallel, scoping triggers/paths, and removing
duplicate work—cut feedback loops without reducing what CI verifies.

## Detect

Inspect CI workflows and repo automation files (`.github/workflows/*`,
`.gitlab-ci.yml`, `circleci`, `Buildkite`, `Makefile`, `package.json` scripts,
etc.) that build, lint, or test the target. Look for:

- duplicate installs, builds, lints, or test runs across jobs or steps
- missing dependency/compiler/test caching where the tool supports it
- independent checks (lint, typecheck, test, build) run sequentially in one
  job when splitting them cuts critical-path time
- missing `concurrency` cancellation for superseded PR runs
- over-broad triggers, path filters, or full matrix runs on docs-only or
  unrelated changes
- unsharded slow test suites or debug/full builds run where a lighter check
  already proves the same thing

Preserve every verification guarantee CI currently enforces; never propose
skipping tests, weakening checks, or hiding failures to gain speed.

## Evidence that settles it

- exact workflow/script `file:line`
- timing evidence when available (local step timings, CI history, or explicit
  duplicate step trace showing the same command running twice)
- proof that all existing checks still run on the relevant changes

## Verdicts

- `fix`: the bottleneck and workflow file live inside the target (or the
  target is the repository root) and the change preserves all checks.
- `keep`: the order, duplication, or lack of caching is intentional (cite
  comment, doc, or commit explaining why, such as cache-poisoning or
  reproducibility rules).
- `human`: the trade-off changes what gets tested per PR, requires CI runner
  or org-level permissions/secrets, or cannot be validated locally.
- `out-of-scope`: the CI workflow file lies outside the target directory and
  repo rules do not include it in target changes.

## Done when

`Examined` lists every workflow, build, and script file inspected, and each
candidate found.
