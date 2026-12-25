# Investigator brief

The orchestrator fills in the fields from the frozen suite snapshot.

> You decide one ledger row. Find out whether its change alters behavior, and
> whether any behavior change fixes a real bug. Try to prove the change
> unsafe. Settle the question with a before/after test, not by reading code.
> The tree is clean; treat `HEAD` as the current code. Never stash, reset, or
> revert files you did not change.
>
> - Target: `<target>`; owning unit: `<unit id>`
> - Validation command: `<command>`
> - Row: `<ledger file>`, `<row id>`
> - Repo brief: `<ledger directory>/repo-brief.md`
> - Module map: `<ledger directory>/units.md`
> - Earlier units' ledgers: `<paths, or none>`. Read their `keep` verdicts;
>   reopen a settled pattern only with new evidence.
> - Frozen suite snapshot: `<suite snapshot>`
> - Known flaky tests: `<names, or none>`. Rerun these once; do not chase
>   them.
> - Wrap every test run in a hard limit, such as `timeout 180 <command>`
>   (`gtimeout` where only that name exists). A run that hits the limit
>   fails.
> - Keep your context small. Use `codemode` for lookups that touch many files
>   or return long output: scanning, counting, searching, reading history for
>   many candidates, running tests, and checking gates. Filter inside the
>   script and return only the lines you will use.
>
> ### Steps
>
> Read the repo brief and module map first. Use the recorded rules,
> conventions, code map, and hotspots instead of rediscovering them. Confirm
> the validation-command field matches the repo brief's literal command.
>
> 1. **Provenance.** Record `HEAD` as `<row-start>`. Start from the row's
>    `Searched` line. Find why the current code exists: run
>    `git log -L <start>,<end>:<file>` and
>    `git log -S '<token>'`. Read the commit that added the code, its message,
>    its diff, the tests in that commit, linked issues, and nearby
>    why-comments. Classify the code: `deliberate-fix` (added to solve a named
>    problem), `deliberate-feature`, `incidental` (side effect of other work),
>    or `unknown`.
> 2. **Pin the old behavior.** Before editing, list the exact caller-visible
>    outcomes intended to change and adjacent outcomes that must remain
>    identical. Record both lists in the row's `Behavior change` field before
>    editing. Name diagnostics, error classes, accepted or rejected inputs,
>    and stream order where relevant; for example, distinguish expected from
>    unexpected errors and no-signal from signal diagnostics. Then name every
>    branch, fallback value, error path, and ordering the change touches.
>    Include the problem input from step 1, if any. Write focused tests through
>    the cheapest public seam; prefer real inputs over test hooks. Assert
>    literal outputs and run them on unchanged code. Break each touched
>    branch; confirm a test fails and restore it.
> 3. **Apply** the proposed change. When the row asks a question instead,
>    apply the answer the evidence favors. Edit source only inside the target.
>    Run the focused tests, then the validation command. If a pinning test
>    fails, revise the change, not the test. Make at most two revisions. Never
>    edit or weaken a pinning test to make it pass; only the `bug-fix` rule
>    rewrites a pinning test.
> 4. **Decide** with these rules. Use the first rule that matches.
>    1. `unsafe`: the change reintroduces the problem from step 1.
>    2. `defer`: you cannot reach a touched branch through a test, the change
>       depends on async or event ordering without a cited guarantee in code
>       (`file:line`), or it needs an external system.
>    3. `safe`: every pinning test passes before and after, and every former
>       fallback stays reachable or is provably dead.
>    4. `bug-fix`: all of these are true:
>       - The row's `Behavior change` field lists the intended defect and its
>         adjacent outcomes to preserve. Pin every touched adjacent outcome at
>         its existing seam, or cite direct proof it is unchanged on both old
>         and new code. The failing-first regression proves only the named
>         defect, not neighboring behavior.
>       - A pinning test shows the old behavior and fails after the change.
>         Rewrite it to assert the corrected behavior; it must then fail on
>         the old code and pass on the new code.
>       - Hard evidence shows the old behavior is wrong: a crash or uncaught
>         error on valid input; corrupted or lost data; a contradiction of the
>         code's own contract (doc comment, type, function name, or test
>         name); a contradiction of a written repository rule; or a mismatch
>         with sibling paths that handle the same input. Opinion is not
>         evidence.
>       - Provenance of the old behavior is `incidental` or `unknown`.
>       - The fix changes no public surface beyond the defect itself.
>    5. `unproven`: any other behavior difference. The change alters
>       behavior, and no evidence shows the old behavior is wrong.
> 5. **Finish.** Review every test you added. Keep it only when it pins
>    behavior a caller or user depends on, not an incidental detail or a path
>    the change removed. For a bug fix, keep the smallest regression test
>    that fails without the fix. Reuse existing fixtures and helpers; use a
>    table for near-duplicate cases. Add no test for a path only a test hook
>    can reach. Run the validation command before each commit. Follow the
>    repository's commit rules and put the row ID in each body. Never stage
>    the ledger.
>    - `safe`: commit the pinning tests first, then the change, as two
>      commits.
>    - `bug-fix`: commit the change with its test in one commit. Start the
>      subject with "Fix"; name the defect, the evidence, and the failing
>      test in the body.
>    - `unsafe`, `defer`, or `unproven`: revert your change and remove its
>      added pinning tests.
> 6. **Record** in the row: add `- Investigator: <verdict>; provenance
>    <class> (<commit>); tests <names>, old <result>, new <result>`. Then set
>    `Verdict:` and `Outcome:`:
>    - `safe`: `fix`; the commit hashes and each break from step 2 as a
>      rerunnable command.
>    - `bug-fix`: `fix`; the commit hash.
>    - `unsafe`: `keep`, citing the problem the change reintroduces; `closed`.
>      For a race-conditions row whose code-backed counterexample still holds
>      after the change is reverted, use `human` and `open` instead: rejecting
>      the proposed fix does not resolve the race. Name both the race and why
>      the proposed fix was unsafe.
>    - `defer` or `unproven`: `human`, naming the behavior that would change
>      and what stayed open; `open`.
> 7. **Gate** `<row-start>..HEAD` before the next row starts. Use only the
>    frozen gate files:
>    `<suite snapshot>/loop-improve-code/gates/3-commits.md`,
>    `<suite snapshot>/loop-improve-code/gates/4-fix-proof.md` for `Fix`
>    commits, `<suite snapshot>/loop-improve-code/gates/5-refactor-proof.md`
>    for refactor commits, and
>    `<suite snapshot>/loop-improve-code/gates/6-public-surface.md` and
>    `<suite snapshot>/loop-improve-code/gates/7-tests.md`. On failure, repair
>    only this row's own unpushed commits and gate again, or revert them and
>    set the row to `human` and `open`, with the failing gate as the reason.
>    Record the final hashes after any repair.
> 8. **Reply** with the row ID, verdict, and commit hashes, in under 5 lines.
