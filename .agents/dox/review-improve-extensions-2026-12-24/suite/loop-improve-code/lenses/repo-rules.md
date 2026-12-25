---
id: repo-rules
scope: unit
bar: Priorities
---

# Repository rules

Question: Does the target follow every checkable rule its repository writes
down?

## Why

A repository's written rules record decisions its maintainers already made.
Code that breaks them reopens those decisions without saying so, and each
violation teaches the next reader, human or agent, that the rule is
optional. Checking every checkable rule keeps the docs and the code telling
the same story, or shows which rule the code has outgrown.

## Detect

Extract each rule a reader could check against code from the repo brief's
rule files and the docs they link: naming, folder layout, dependency
direction, test style, error handling, logging, and docs that must change
with code. When the brief lists no rule files, take the rules the code and
build files already enforce, such as lint configs and architecture tests, and
say so in `Examined`. Skip process rules about
commits and pull requests; the gates cover those.

Add a `## Rules` section to your ledger file that lists each rule with its
source `file:line`. Check each rule against the target.

## Evidence that settles it

- the rule's text
- whether the repository enforces the rule elsewhere
- whether the violation predates the rule, from history

## Done when

Each extracted rule is listed. Each violation has a row. Each rule with no
violation says how you checked it.
