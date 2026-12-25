---
id: docs-drift
scope: repo
bar: Domain language, Priorities
---

# Docs drift

Question: Do READMEs, docs, examples, and doc comments covering the target
still match what the code actually does?

## Why

Stale docs lie with authority. They waste time, send users and agents down
broken commands, and document flags, paths, or contracts that no longer exist.
Fixing proven drift keeps docs and code telling the same story without
rewriting prose that is still accurate.

## Detect

Compare docs covering the target against the current code:

- `README.md`, `docs/`, `AGENTS.md` / `CLAUDE.md`, ADR/architecture notes,
  changelog or migration examples that describe the target's current behavior
- public API doc comments, JSDoc/KDoc/docstrings, and inline examples
- CLI flags, subcommands, defaults, exit codes, env vars, config keys, and
  file paths referenced in docs

Check concrete, verifiable claims:

- paths, commands, flags, or scripts that no longer exist or were renamed
- documented defaults, return types, or error behaviors that contradict the
  implementation
- code snippets or examples whose imports, signatures, or options fail
- architecture notes describing removed modules, renamed terms, or obsolete
  flows

Ignore stylistic prose edits and personal tone preferences. Leave
repository-rule violations to `repo-rules`.

## Evidence that settles it

- exact doc `file:line` with the stale claim
- exact code `file:line` (or command output) showing current behavior
- history when unclear whether the doc is stale or the code regressed

## Verdicts

- `fix`: the doc clearly contradicts current, intentional code behavior and
  lives inside the target (or is a file repo rules require updating with the
  code). Propose the smallest factual edit that matches the code.
- `keep`: the doc matches the code or intentionally describes historical
  context (such as a dated plan, postmortem, or changelog entry).
- `human`: history or code leaves unclear whether the doc is stale or the
  code regressed, or the fix changes runtime user-visible text/help output
  (`gates/6-public-surface.md`).
- `out-of-scope`: the stale doc lies outside the target directory and repo
  rules do not require updating it.

## Done when

`Examined` lists every doc file checked and each verified drift item found.
