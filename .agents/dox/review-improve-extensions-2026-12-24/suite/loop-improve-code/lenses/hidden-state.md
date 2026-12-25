---
id: hidden-state
scope: unit
bar: Data
---

# Hidden state

Question, in the author's words: "Find all of the implicit state machines in
my app (there are probably a ton). Make the best decision that will elevate
all three: the user experience (UX), developer experience (DX), and agent
experience (AX) always, without breaking anything. Also, make state machines
explicit."

"My app" means the target. You only read: your decision becomes each row's
verdict and proposed change, and the apply step makes the machine explicit.

## Why

A state machine is the rule "in this state, when this event happens, move to
that state." Every app is full of them. When the rule lives in one place,
such as a switch, a reducer, a transition table, or a library like XState,
anyone can list every state and transition. When it is spread across flags,
null checks, and call order, nobody can. Agents can't either, and they write
the same ad hoc logic because they learned it from human code.

An implicit machine allows states nobody meant to allow. Tests pass and
reviewers, human or agent, approve, because each piece looks right on its
own. The bug lives in a combination nobody wrote down. Apple's 2019 FaceTime
bug, which let a caller hear someone before they answered, was this kind of
bug. An explicit machine turns "what can happen?" into a list that a
reader, a test, and the type checker can each check.

The lens applies a core rule of data-oriented programming, which Yaron
Minsky put as "make illegal states unrepresentable": give each state its own
variant, holding only the fields valid in it, so a combination nobody meant
cannot be built at all.

Sources:

- David Khourshid, on implicit state machines:
  <https://x.com/DavidKPiano/status/2119788094434038264>
- Yaron Minsky, "Effective ML Revisited":
  <https://blog.janestreet.com/effective-ml-revisited/>
- Brian Goetz, "Data-Oriented Programming in Java":
  <https://www.infoq.com/articles/data-oriented-programming-java/>

## Detect

- booleans that combine into modes
- optional fields that must be set together, or whose absence means a state
- `status`, `phase`, `mode`, or `kind` values compared in many
  places
- locals that switch mode inside a loop
- call order callers must know, such as init before use
- retries and timers that move between modes
- persisted records with a state field

For each machine, write its states, events, allowed transitions, rejected
transitions, and invariants, each with `file:line`.

## Deciding

Weigh what users see (UX), what a reader must hold in their head (DX), and
what an agent can check from types and tests (AX).

- `fix`: propose closed variants that hold only the fields valid in each
  state, and transitions that accept only their valid source state. Say how
  persisted and public shapes stay compatible.
- `keep`: the machine is already explicit, or hiding it is required, such
  as records written by older versions that must still load. Cite it.

## Done when

Each machine has its states and transitions written out. Each spot where
state hides has a row. Each `fix` row names the illegal state or transition
its change makes impossible and what it removes: a special case, an
obligation callers must remember, or an illegal state reachable today. When
the refactor adds types, layers, or net source lines, its commit body names
what it removed. "More explicit" alone is not enough.
