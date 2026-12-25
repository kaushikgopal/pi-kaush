---
id: data-modeling
scope: unit
bar: Data
---

# Data modeling

Question: Does each type say exactly what its data is, and nothing more?

## Why

Data-oriented programming holds that a program built around precise data
needs less code to defend itself. When an identifier is a plain string,
every function that receives one must decide whether it is valid, and some
forget. When a value can change in place, every reader must ask who else
holds it. A type that models one thing, the whole thing, and nothing else
lets the compiler reject the mistakes those checks were catching, and the
checks disappear from every caller.

Sources:

- Brian Goetz, "Data-Oriented Programming in Java":
  <https://www.infoq.com/articles/data-oriented-programming-java/>
- Martin Fowler, "Value Object":
  <https://martinfowler.com/bliki/ValueObject.html>

## Detect

Leave lifecycles and modes to `hidden-state`, and parsing outside input to
`boundary-failures`. Find:

- plain strings, numbers, or maps that stand for domain values, such as
  identifiers, money, durations, paths, and non-empty lists
- the same check repeated wherever such a value arrives
- identifiers of different things that share one type, so one can be passed
  where the other belongs
- values changed in place after creation, and mutable state with more than
  one owner
- data types that carry behavior beyond values derived from their own
  fields, such as I/O or a clock read
- types that model two things at once, or carry fields only one caller reads

## Evidence that settles it

- every site that creates, checks, or converts the value, with `file:line`
- whether the value is persisted or public, and its saved shape
- the repository's idiom for a constrained type, such as a branded type,
  newtype, value class, or record with a validating constructor

## Deciding

- `fix`: propose the narrowest type that holds only valid values, built in
  one place, and list the checks it removes. Keep persisted and public
  shapes; convert at the boundary, not on disk.
- `keep`: the plain type is the domain, such as free-form text, or a
  boundary the code doesn't own requires it. Cite it.

## Done when

Each domain value carried as a plain type, each in-place change, and each
mixed type has a row. Each `fix` row lists the checks its type makes
unnecessary.
