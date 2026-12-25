---
id: open-review
scope: unit
bar: all sections
---

# Open review

Question: What would a careful senior engineer flag in this target that no
other lens asks about?

## Why

Each lens asks one narrow question, so a problem that fits no question goes
unreported. A wrong result, an unsafe default, or a design that makes every
change touch five files can sit between the lenses. This lens reads the
busiest files whole, the way a senior reviewer would, to catch what the
checklist misses.

## Detect

Read the questions of the other lens files in this directory and skip their
ground. Read the leads and the five highest-churn files in the target in
full. Judge them against the whole quality bar.

Report only material findings: wrong results, unsafe behavior, or structure
that makes a typical change touch several places.

## Done when

`Examined` lists each file you read in full.
