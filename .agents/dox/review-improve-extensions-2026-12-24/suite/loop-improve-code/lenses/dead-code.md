---
id: dead-code
scope: repo
bar: Simple, not easy, Boundaries
---

# Dead code

Question: Does every file, export, function, type, branch, and dependency in
the target still have a live caller or runtime consumer?

## Why

Dead code is not free. It hides live behavior, slows searches and builds,
breaks trust in tests, and pulls agents into fixing or refactoring code nobody
runs. Removing proven dead code shrinks the surface callers and maintainers
must understand, while leaving uncertain dynamic entry points intact avoids
breaking hidden consumers.

## Detect

Search in `codemode` using static tools the repository already has (such as
`knip`, `ts-prune`, `vulture`, `cargo-udeps`, `deadcode`, or compiler unused
checks) and targeted `grep` / `ast_grep` searches. Find:

- unreferenced files, modules, and internal helpers
- exported functions, classes, types, or constants with no static or dynamic
  consumer
- unreachable code paths and always-true/false branches not tied to an active
  experiment (leave those to `shipped-experiments`)
- unused dependencies in manifests belonging to the target

Check beyond direct imports before calling anything dead: dynamic imports,
reflection, string-based registries, CLI/bin entries, plugin manifests, build
configs, test harnesses, package `exports`/`main`/`files`, and generated code.

## Evidence that settles it

- exact tool output or repository-wide search command and zero-hit result
- dynamic-entry check covering configs, manifests, registries, and scripts
- the commit that left the code orphaned, when history explains it

## Verdicts

- `fix`: delete the dead code only when static and dynamic searches rule out
  live consumers, and removing it does not break a documented public contract.
  If a removal touches an exported package API, mark `human` unless docs or
  history show it is internal.
- `keep`: name the live caller, public contract, manifest entry, or dynamic
  consumer that uses it.
- `human`: dynamic or external consumers cannot be ruled out (for example a
  published library export, reflection hook, or plugin API).
- `out-of-scope`: dead code or unused dependency lies outside the target.

## Done when

`Examined` lists the tools or search scopes used, the target manifests
checked, and every candidate found.
