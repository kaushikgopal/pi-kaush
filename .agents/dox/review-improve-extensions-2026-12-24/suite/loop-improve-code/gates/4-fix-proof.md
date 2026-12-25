# Gate: fix proof

Applies to each commit whose subject starts with "Fix".

## Check

Run this while no subagent works in the tree.

1. Read the row's pre-change `Behavior change` list. It must name the defect
   to correct and each adjacent outcome to preserve. Confirm the commit
   contains the corrected-behavior regression and checks, or cited direct
   proof, for every adjacent outcome.
2. Run `git switch --detach <fix>`. Run the regression; it must pass. Run
   every adjacent-outcome check and confirm each gives the listed result.
3. Run `git checkout <fix>^ -- <source files of the fix>`, and delete
   source files the fix added. Run the regression; it must fail for the
   reason the commit names. Run the same adjacent-outcome checks; each must
   still give the same result as on the fix.
4. Run `git checkout <fix> -- .`, then `git switch -`. Confirm `HEAD` is
   the branch tip again and `git status --porcelain` is clean except the
   ledger. Restore this state on every exit, including a failed step.
5. Read the evidence in the body and in the row's `Investigator:` line. It
   must be hard evidence under the investigator brief's `bug-fix` rule, and
   the old behavior must not be deliberate. Confirm no adjacent outcome
   changed beyond the defect listed in `Behavior change`.

## Passes when

Each step holds, and the fix adds no nested `try`/`catch`. At 30 or more
added source lines, review the size closely. Over 30 is allowed when the
body justifies it in one sentence, such as two coupled defects that fail
only together. The reviewer judges the justification.
