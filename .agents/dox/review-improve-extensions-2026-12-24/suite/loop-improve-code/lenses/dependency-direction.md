---
id: dependency-direction
scope: repo
bar: Boundaries
---

# Dependency direction

Question: Do module dependencies point toward code that changes less, and do
callers rely on contracts rather than implementation details?

## Why

When dependencies point one way, a change ripples only upward and never
loops back into the module that made it, and a reader can understand a
module by reading only what it imports. A cycle removes both: two modules
that import each other can only be read, tested, and changed together. A
domain module that imports a framework or SDK ties the product's rules to a
vendor's API, so upgrading the vendor means editing business logic. Pointing
dependencies toward code that changes less keeps each change small and
local.

This lens draws on two principles. The dependency inversion principle
keeps high-level policy free of low-level details. Domain-driven
design adds the anti-corruption layer: one adapter that translates an
outside system's model, so the domain never imports it.

Sources:

- Wikipedia, "Dependency inversion principle":
  <https://en.wikipedia.org/wiki/Dependency_inversion_principle>
- Microsoft, "Anti-Corruption Layer pattern":
  <https://learn.microsoft.com/en-us/azure/architecture/patterns/anti-corruption-layer>

## Detect

Read `units.md` and the repo brief's documented layering. Use the module map
to check edges between units and folders across the whole target, including
member edges inside collapsed cycle groups. Compute the detailed import
graph in `codemode` with the repository's tooling or a short script. Count
static imports, re-exports, `require`, and dynamic imports with literal paths.
When rule files or architecture docs set layering between folders or
packages, check edges at that level: any file in A importing any file in B
counts as an edge from A to B. Cite the rule's `file:line`. List:

- every cycle
- every edge that contradicts a layering rule in the repository docs
- every edge from domain code to a framework, adapter, or SDK
- every edge from a lower layer to a higher one

When the docs state no layering, infer it from the majority edge direction and
say so in `Examined`.

On the edges between units or folders, check call sites even when the
import direction is right. Look for callers that repeat an internal call
order, pass settings they should not have to choose, or depend on internal
data layout. Name a concrete implementation change that would force those
callers to change even though what they need from the module stays the same.

## Evidence that settles it

- the written rule, quoted with `file:line`
- an existing port, parameter, or registry that already accepts the
  dependency
- the commit that added the import, from `git log -S`
- whether moving code changes a persisted or registered name
- the caller and implementation sites that show what leaks across the
  boundary, and whether the caller actually needs that detail

## Fix shapes

Pass the dependency in where the system is composed. Move the shared type to
the lower module. Let the owning module hide details its callers don't need.
Never add a wrapper that only forwards.

## Done when

Each cycle, reverse edge, and candidate for a leaked implementation detail
has a row.
