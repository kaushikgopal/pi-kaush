---
id: race-conditions
scope: unit
bar: Data, Boundaries, Bug patterns
---

# Race conditions

Question: Can concurrent or reordered steps break a promise the code makes?

## Why

A race hides from ordinary tests. A test runs one ordering of its steps, and
that ordering usually works. The bad ordering shows up later, under load or
after a crash and restart, and it rarely shows up twice in a row. Code that
retries, times out, or lets two callers act on the same record has more
orderings than anyone checks by hand. In a workflow runner, a person deciding
a blocked step in chat and an automatic recovery deciding the same step can
both act; only a check that the decision still matches the step's current
attempt stops the older one from winning.

Most candidates yield to careful reading: a lock, a transaction, or a single
owner settles them. The rest are worth a model checker, which tries every
ordering within its bounds. At Amazon Web Services, TLA+ model checking found
a data-loss bug whose shortest trace took 35 steps. It had passed design
reviews, code reviews, and testing. A model is only as true as its mapping
to the code, though, so a failing test stays the proof.

Sources:

- Chris Newcombe et al., "How Amazon Web Services Uses Formal Methods":
  <https://cacm.acm.org/research/how-amazon-web-services-uses-formal-methods/>
- Leslie Lamport, "My TLA+ Home Page":
  <https://lamport.azurewebsites.net/tla/tla.html>

Settle most candidates by reading the code and naming the test that would
reproduce the interleaving. When an interleaving is too tangled for that, model
it with [everystate's formal-verification skill](https://github.com/mattzcarey/everystate/tree/main/skills/formal-verification).
Read `<ledger directory>/everystate/version.md` and use the skill and checker
from that run's install, not a global installation or a fresh `npx` download.
Do not edit source or tests to run the check.

## Detect

Find promises that depend on the order of steps that can actually overlap or
arrive out of order. Look for shared state across asynchronous operations,
read-modify-write sequences, locks, leases, retries, timeouts, queues, and
concurrent requests or processes. Group steps that affect the same promise
into one candidate. Cite their `file:line` locations, following interactions
into other units when needed. Do not count async code as a candidate without
a plausible interleaving that matters.

## Check

For each candidate, first try to settle it directly. Trace each step of the
interleaving to the code, cite evidence that each step is possible, and name
the test that would reproduce it. A candidate whose steps the code makes
impossible, for example with a lock, a transaction, or a single owner, is
settled by citing that guard.

Model a candidate only when its orderings are too many to reason about by
hand, such as several concurrent actors combined with retries, timeouts, or
crash recovery. To model it, follow the skill: derive the promise and steps
from the code, build a finite TLA+ model, and run everystate under a hard time
limit. Model reads and writes as separate actions unless the code guarantees
they are atomic. Include relevant failures and retries. Save the spec,
configuration, checker output, and any mutation under
`<scout artifact directory>`. Run the checker from that directory, with `HOME`
and `TMPDIR` set to subdirectories there, so it does not write beside source or
tests. Unset `EVERYSTATE_BINARY` for every checker and mutation command so the
launcher uses the run's installed binary. Record the checker version, command,
bounds, assumptions, and each action's source location in the ledger. Exit 0
is a model pass; exits 11, 12, and 13 report a deadlock or property violation,
not a tool failure. Treat parse errors, timeouts, and other incomplete runs as
unjudged.

Check a counterexample against the code before calling it a race: explain the
interleaving and cite evidence that each step is possible. Correct a model that
allows an impossible step. For a passing model, break a relevant guard or
ordering in the model and confirm the checker catches the mutation. A pass
covers only the model at the stated bounds; it does not prove the code is
race-free.

Use the normal ledger verdicts. A `fix` row names the broken promise, the
code-backed counterexample, and the caller-visible behavior to change. The
investigator must still prove a bug with a failing-first test; a model trace
alone is not a test of the implementation. A `keep` row cites the code's
contract and evidence that the code enforces it, and, for a modeled
candidate, the checked model and its limits. A `human` row names a behavior
question the evidence cannot settle.

If a candidate needs a model and the checker is unavailable, or the model
check cannot be completed, record that candidate as unjudged on the
`Examined:` line, with its locations and the blocker. Report the gap; never
call it a pass.

## Done when

Each judged candidate has a row with its promise and code evidence. A modeled
candidate also records its checker result, bounds, and assumptions, and a
passing model records the mutation and its failing result. The `Examined:`
line lists the number of candidates, how many were modeled, and any unjudged
candidates with their locations and reasons. When there are no candidates,
say what was searched and that none were found.
