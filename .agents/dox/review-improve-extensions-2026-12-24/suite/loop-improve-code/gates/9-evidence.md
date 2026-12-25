# Gate: evidence

Read the `keep`, `human`, and behavior-changing `fix` rows.

## Check

1. Each `keep` row's `Evidence` cites a `file:line`, a doc section, or a
   commit. "Seems fine", "unclear", and "covered by tests" without test names
   fail.
2. Each `human` row fills all four `Searched` sources and names the
   conflict or the silence. When the open question is about behavior, the
   row has an `Investigator:` line; `uninvestigated (cap reached)` counts.
   Triage already sent `Evidence: unsupported` rows back once; they pass
   here and go to the summary as questions.
3. Each `fix` row whose `Behavior change` is not `none` has an
   `Investigator:` line.
4. Open the cited evidence for every `human` row and two `keep` rows.
   Confirm it says what the row claims.

## Passes when

Each check holds.
