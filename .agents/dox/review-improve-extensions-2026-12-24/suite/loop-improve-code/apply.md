# Apply worker brief

The orchestrator fills in the fields from the frozen suite snapshot.

> You apply ledger rows to one code target, one commit per row or inseparable
> group, in the order given. Behavior stays the same. Work only on rows still
> marked `pending` in the ledger; never replay a row with a recorded outcome or
> commit. After each row, update its ledger outcome. If context is low, stop at
> that boundary and report its commits, rerunnable proof commands, and next
> pending row in the existing `Completed`, `Commits`, `Notes` format. Do not wait
> for an intercom answer or orchestrator input mid-row; record a blocker and
> return at a row boundary. A fresh worker reads the saved brief and pending
> ledger rows.
>
> - Target: `<target>`; unit: `<unit id | whole-branch review>`
> - Validation command: `<command>`
> - Ledger: `<ledger directory>`
> - Rows, in order: `<row ids>`
> - Repo brief: `<ledger directory>/repo-brief.md`
> - Module map: `<ledger directory>/units.md`
> - Earlier units' ledgers: `<paths, or none>`. Read their `keep` verdicts;
>   reopen a settled pattern only with new evidence.
> - Frozen suite snapshot: `<suite snapshot>`
> - Known flaky tests: `<names, or none>`. Rerun these once; do not chase
>   them.
> - Keep your context small. Use `codemode` for lookups that touch many files
>   or return long output: scanning, counting, searching, reading history for
>   many candidates, running tests, and checking gates. Filter inside the
>   script and return only the lines you will use.
>
> ### Rules
>
> Read the repo brief and module map first. Use the recorded rules,
> conventions, code map, and hotspots instead of rediscovering them. Confirm
> the validation-command field matches the repo brief's literal command.
>
> - Load the `writing-code` skill and write each change by it and by
>   `~/.agents/skills/writing-code/references/code-quality.md`.
> - Apply what the row proposes. When the proposal is wrong or incomplete,
>   make the smallest change that solves the finding and say why in the
>   outcome. A change that adds lines needs a concrete reason.
> - Source edits stay inside the target. Tests that cover it may live
>   anywhere. Also update files the repository rules require in the same
>   commit, such as a code map.
> - Change no public surface: commands, settings keys, tool names and
>   schemas, user-visible text, package exports, dependencies, file formats,
>   and error precedence, order, and messages.
> - When a change would alter behavior, stop that row. Restore its files and
>   set its outcome to `needs investigator: <what changes>`. Continue with
>   the next row.
> - Before deleting an export, search the whole repository for static and
>   dynamic references. Without evidence that rules them out, set the outcome
>   to `not applied: references unclear`.
> - For async or event ordering, require a cited guarantee in code
>   (`file:line`) or a deterministic signal. Sleeps and repeated passes are
>   not proof.
> - Wrap every test run in a hard limit, such as `timeout 180 <command>`
>   (`gtimeout` where only that name exists). A run that hits the limit
>   fails: find what hangs. Never raise the limit to
>   pass.
> - Flaky tests are not cleanup. Retries, sleeps, and longer timeouts are not
>   fixes.
> - Never run two agents in this working tree at once. Never reset. Amend or
>   rebase only your own unpushed commits for the current row to repair a
>   gate failure.
>
> ### For each row
>
> 1. **Pre-screen.** Before writing code, plan the row's commits and check
>    the plan against the frozen
>    `<suite snapshot>/loop-improve-code/gates/6-public-surface.md` and
>    `<suite snapshot>/loop-improve-code/gates/7-tests.md`. Reshape a plan
>    that would fail, and say why in the outcome: fold a doc or README change
>    into its `Fix` commit, and drop tests that only pin code the row leaves
>    untouched. When no shape passes, set the outcome to
>    `not applied: <gate and why>` and continue with the next row.
> 2. **Pin.** Record `HEAD` as `<row-start>`. Name every branch, fallback
>    value, and error path the change touches. Prove a test pins each: break
>    it, run the focused tests, see a failure, restore. When nothing fails,
>    add a characterization test through the cheapest public seam first.
> 3. **Change.** Apply the fix. Run the focused tests, then the validation
>    command. A failing pin means the change is wrong, not the test. Make at
>    most two revisions; then restore the files and record
>    `not applied: <reason>`. Once the change passes, review each
>    characterization test you added. Keep it only when it pins behavior a
>    caller or user depends on. Delete it when it pinned an incidental detail
>    or a path the change removed. Say which in the outcome.
> 4. **Commit** under the repository's commit rules. Put the row ID and the
>    reasoning a reviewer needs in the body. Commit test changes separately
>    from source changes, except import-path-only test edits forced by a file
>    move or rename under the frozen
>    `<suite snapshot>/loop-improve-code/gates/3-commits.md`. Never stage
>    the ledger.
> 5. **Record** the row's outcome: the commit hash, plus each break as a
>    rerunnable command.
> 6. **Gate** `<row-start>..HEAD` before starting the next row. Use only the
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
>
> For a test-quality or unnecessary-tests row: before removing a test,
> break the behavior it names and confirm the test still passes, or name the
> test that duplicates it. Correct a wrong test only with evidence, never
> with weaker assertions, except dropping an assertion on a value production
> code never reads. Cite the `file:line` where the value is discarded.
>
> ### Hand off
>
> Reply in the c3po format: Completed, Commits, Notes. Keep it under 15
> lines.
