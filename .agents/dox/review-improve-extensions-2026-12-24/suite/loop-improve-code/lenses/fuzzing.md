---
id: fuzzing
scope: unit
bar: Boundaries, Bug patterns, Tests
---

# Fuzzing for crashes

Question: Do parsers, decoders, state transitions, or pure entry points crash,
hang, or violate invariants under unexpected, malformed, or extreme inputs?

## Why

Hand-written tests check the inputs an author imagined. Fuzzing and
property-based runs feed empty, truncated, oversized, malformed, non-ASCII,
boundary-numeric, and out-of-order inputs until something crashes, hangs, or
corrupts state. One minimal crashing input proves a real bug without arguing
over hypotheticals.

## Detect

1. Pick the unit's highest-risk entry points: parsers, deserializers,
   validators, formatters, CLI/request handlers, path/URL handlers, codec or
   buffer code, and pure state reducers.
2. Prefer an existing fuzzer or property-based test tool in the repository
   (`go test -fuzz`, `cargo fuzz`, `proptest`, `fast-check`, `hypothesis`,
   `jazzer`, `atheris`, etc.). When none exists, write a small ephemeral
   runner inside your artifact directory (`<scout artifact directory>`) using
   the repo's existing runtime and deterministic seeded inputs. Never edit
   source or repository test files during scouting.
3. Run each fuzz harness with a hard time limit (`timeout 60 ...` per target,
   or shorter when the unit has many entry points) and save the exact command,
   seed, corpus size or iteration count, and any minimal crashing input plus
   stack trace in your artifact directory.
4. Target crash and invariant classes: uncaught exceptions or panics, out-of-
   bounds indexing, integer overflow/NaN/Infinity, unbounded loops or
   recursion, invalid UTF-8/surrogate handling, prototype pollution or
   injection characters, and round-trip/idempotence failures.

When no runtime can execute the unit in this environment, record the blocker
and affected candidates as unjudged in `Examined`.

## Evidence that settles it

- minimal reproducing input saved in `<scout artifact directory>`
- exact rerunnable command, seed, and crash/invariant failure output
- the `file:line` where the input breaks the code
- whether realistic external input, stored data, or a public caller can reach
  that entry point

## Verdicts

- `fix`: a minimal input triggers a crash, hang, or clear invariant failure
  on a reachable entry point. Name the minimal input and artifact path in
  `Evidence`, and propose the smallest fix plus a permanent regression test.
  Set `Behavior change` to the crash/wrong behavior being fixed so it gets
  investigator/fix proof.
- `keep`: the entry point rejects the malformed input cleanly with its
  documented error type, or a caller/boundary invariant provably prevents
  the input from ever reaching it (cite `file:line`).
- `human`: the input triggers an error or odd output only on inputs whose
  validity is unspecified by contracts or docs.
- `out-of-scope`: the crashing code lives outside the target.

## Done when

`Examined` lists every targeted entry point, the command or tool used, the
iterations or time budget run, any unjudged targets with blockers, and the
crashing inputs found.
