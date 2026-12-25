---
id: shipped-experiments
scope: repo
bar: Simple, not easy, Decisions and effects
---

# Shipped experiments

Question: Which feature flags, rollout checks, or experiment arms are already
shipped or retired and can be inlined to remove dead branches?

## Why

An experiment is temporary scaffolding. Once a flag is rolled out to 100%,
retired, or hardcoded in config, leaving the branch in code forces every
reader and test to carry two realities. Inlining shipped flags deletes dead
arms, stale configs, and redundant test cases. Leaving an active rollout or
emergency kill switch intact preserves operational safety.

## Detect

1. Find where flags and experiments are declared or read: flag registries,
   manifest/config files (JSON/YAML/TOML), environment variable checks,
   SDK calls (LaunchDarkly, Statsig, PostHog, GrowthBook, Firebase Remote
   Config, etc.), and local boolean/enum rollout constants.
2. For each flag referenced inside the target, check its status in repo
   configs, default values, git history, docs, and release notes. Look for:
   - flags hardcoded `true` or `false` in all active configs/environments
   - experiments marked `shipped`, `launched`, `rolled out`, `deprecated`,
     `retired`, or `removed` in config, comments, or commit history
   - dead experiment arms whose only remaining references are the branch and
     its tests
   - old kill switches whose migration or rollout completed long ago
3. Note any dynamic remote flag whose rollout state is not stored in this
   repository; do not guess that it is shipped.

## Evidence that settles it

- every declaration, config value, and call site with `file:line`
- history (`git log -S '<flag>'`) or doc/config showing shipped/retired state
- tests that exercise each arm of the flag

## Verdicts

- `fix`: the repo proves the flag is 100% shipped, retired, or constant in
  all active environments, and it is not a documented operational kill switch.
  Propose inlining the winning branch, deleting the dead arm, removing the
  flag declaration if nothing else reads it, and updating or removing tests
  for the retired arm.
- `keep`: the flag is still actively toggled, differs across environments,
  or serves as an intentional operational kill switch. Cite where.
- `human`: rollout state lives outside the repository (remote flag service),
  or configs/history disagree on whether it is shipped.
- `out-of-scope`: the flag is only declared and used outside the target, or
  removing its declaration requires edits outside the target.

## Done when

`Examined` lists the flag sources and config files checked, and every flag
referenced in the target. Each candidate has a row with its state and
evidence.
