# Gate: scope

Run `git diff --name-only <base>..HEAD` and `git status --porcelain`.

## Passes when

- Each changed path is source inside the original target mapped in
  `units.md`, a test that covers it, or a file the repository rules require
  to change with it, such as a code map. Whole-branch gates cover all units
  worked in the run, not just the last unit.
- `git status --porcelain` is empty except the ledger.
