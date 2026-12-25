# Gate: ledger

Check `units.md` and the assigned ledger files in `codemode` with `grep`,
rather than reading every row in full. The gate runner supplies
`<suite snapshot>`, the checked units, and whether this is triage, a unit
gate, or a whole-branch gate. Use only the snapshot; never list live lenses
or count shared files, saved briefs, or the snapshot as ledger files.
During triage, skip checks 4 and 5; check 6 applies only after the unit loop.

## Check

1. Each `scope: repo` lens in `<suite snapshot>/loop-improve-code/lenses/`
   has its file at `<ledger directory>/<lens id>.md`, with `Question:` and
   `Examined:` lines.
   Each checked unit has a file for every `scope: unit` lens at
   `<unit ledger directory>/<lens id>.md`, with those lines. A unit stopped
   before scouting may omit unit lens files only when its status says why.
   Use the one-unit directory rule in section 2 of
   `<suite snapshot>/loop-improve-code.md`.
2. In each scout file, the full row count (`grep -c '^### '`) plus the
   unjudged count matches the candidates `Examined` reports, or `Examined`
   names the merged ones. For a race-conditions assignment recorded as
   `detection incomplete` after both scout attempts failed, accept an unknown
   candidate count and no rows; require the failure reason in `Examined`.
   Report the coverage gap in the final summary. Count canonical repo files
   whole, not just the rows owned by the checked units.
3. Each row has the eight fields from
   `<suite snapshot>/loop-improve-code/scout.md`, and `Verdict` is one of
   `fix`, `keep`, `human`, or `out-of-scope`. Each row ID is unique across
   the run. Its `Location` names the owning unit, or `outside target`. Keep
   repo-scope rows in their canonical files, not copied into unit ledgers.
4. Outcomes: no checked row says `pending`. Each `fix` row's outcome is a
   commit on `<base>..HEAD`, `not applied: <reason>`, or `reverted: <gate>`.
   Each `human` row says `open`; each `keep` and `out-of-scope` row says
   `closed`. Check owned repo-scope rows with their unit, plus repo rows
   outside the target. Repo rows owned by units pending beyond the cap may
   remain `pending`; report them in the summary instead of treating them as
   completed work.
5. Each commit on `<base>..HEAD` names a row ID that exists.
6. After the unit loop, every unit in `units.md` is `done` or `stopped`,
   with a reason, except units `pending` beyond this invocation's cap.
   Pending units name that reason and appear in the final summary with the
   next unit to resume. A stopped unit explains every unapplied fix row.
7. For each judged `race-conditions` candidate, check its row: code evidence
   for each step of the interleaving, or the guard that makes it impossible.
   For a modeled candidate, also check its supporting artifacts: the spec,
   configuration, checker output, checker version, command, bounds,
   assumptions, and source locations for its actions. Confirm the checker
   version matches `<ledger directory>/everystate/version.md`. A passing
   model also needs the mutation and checker output showing that it fails. A
   reported race needs a code-backed counterexample. A `keep` row must explain
   why the code enforces the promise or the counterexample is invalid;
   rejecting one proposed fix does not close a confirmed race. Missing
   evidence fails the gate; an incomplete check is unjudged, not a pass.

## Passes when

Each check holds. Compare candidates and `Done when` only against the matching
lens file in the saved snapshot. A lens whose ledger lists fewer candidates
than that line requires fails, except for candidates left unjudged at the
scout's 40-candidate cap, blocked by a required tool or skill, or left
unjudged because a model check could not be completed. In those cases, the
saved lens's `Done when` applies to judged candidates; `Examined` gives the
unjudged count, locations, and reasons, and the final summary names the gap.
Do not inspect live lenses.
