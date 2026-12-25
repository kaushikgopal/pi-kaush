# Gate: commits

Read `git log --format='%H %s%n%b' <base>..HEAD`.

## Passes when

- Each commit holds one logical change and follows the repository's subject
  convention.
- Each commit body names its ledger row ID.
- Test changes and source changes sit in separate commits, except a `Fix`
  commit and its test, or test import-path edits forced by a file move or
  rename. For the latter,
  `git show <c> -- <test paths> | grep '^[-+][^-+]' | grep -v import`
  prints nothing, and the body notes the exception.
- Each hunk in a README or docs file updates text that the commit's own
  change made untrue. A commit that rewrites unrelated doc text fails.
- `git rev-list --parents <base>..HEAD` shows a straight line from the
  base. Amend or rebase only the current row's own unpushed commits to repair
  a per-row gate failure.
