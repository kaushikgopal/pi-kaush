---
id: domain-language
scope: unit
bar: Domain language
---

# Domain language

Question: Does the code use the domain's own words, with one meaning each
within its context, and keep outside models at the edge?

## Why

Domain-driven design asks developers, domain experts, and the code to share
one rigorous vocabulary, which Eric Evans calls the ubiquitous language. A
name is the first documentation a reader gets, and often the only one. When
one concept has two names, readers assume two concepts and hunt for a
difference that isn't there. When one name means two things, they assume one
and miss the difference that is. Agents search by name too, so a search for
one term silently misses code written with the other.

Outside systems bring their own words and shapes. When those flow inward
untranslated, the domain code starts to speak the vendor's language, and
every vendor change reaches the core. Domain-driven design keeps each model
inside its bounded context and translates at the edge, through one adapter
per outside system.

Sources:

- Martin Fowler, "Ubiquitous Language":
  <https://martinfowler.com/bliki/UbiquitousLanguage.html>
- Martin Fowler, "Bounded Context":
  <https://martinfowler.com/bliki/BoundedContext.html>
- Microsoft, "Anti-Corruption Layer pattern":
  <https://learn.microsoft.com/en-us/azure/architecture/patterns/anti-corruption-layer>

## Detect

Collect the vocabulary from the glossary and docs. When the repository has
no glossary, build one from its docs, user-facing messages, and most-used
type names, and say so in `Examined`. Add a `## Glossary` section to your
ledger file that lists each term with its one meaning, its context, and
where it is defined.

Compare the glossary with types, functions, files, logs, and messages. Find:

- one concept with two names
- one name with two meanings in the same context; a word may mean different
  things in different contexts when each context has its own model
- slang or cute names
- names that contradict behavior, such as a `get` that writes
- file names that break a written naming rule
- terms, field names, or shapes from another system, vendor, or legacy
  format used past the adapter that receives them

Import edges belong to `dependency-direction`. This lens covers foreign
words and shapes that cross without translation, even when no import does.

A rename in public surface (exports, CLI, settings, messages) is a behavior
change. Fill in `Behavior change`.

## Done when

The ledger has a `## Glossary` section. Each conflicting term has one row
that lists its sites. Each foreign term or shape used past its adapter has a
row.
