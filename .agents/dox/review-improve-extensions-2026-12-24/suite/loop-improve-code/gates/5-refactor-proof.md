# Gate: refactor proof

Applies to each commit that changes source and does not start with "Fix".
Do not rely on the worker's claims.

## Check

1. Read the diff. Trace each touched branch's old and new outcome.
2. Confirm each former fallback or default stays reachable or is provably
   dead.
3. For async or event ordering, require a cited guarantee in code
   (`file:line`) or a deterministic signal. More passing runs are not proof.
4. Rerun one break command from the row's outcome. Confirm a test fails, then
   restore the file.
5. For each module, type, or interface the commit adds, compare what callers
   must know before and after.
6. Judge the result against
   `~/.agents/skills/writing-code/references/code-quality.md`.

## Passes when

Behavior is unchanged, the break fails a test, and the code reads better.
Each refactor removes a special case, an obligation callers must remember,
or an illegal state reachable today. When it adds types, layers, or net
source lines, its body names what it removed. "More explicit" alone is not
enough. Reject worse-reading code even when it lowers a metric or a line
count.
