# Gate: tests

Read each added, removed, or changed test in the range.

## Passes when

- Each added test names the caller-visible regression and real input that
  reaches it, and guards behavior changed or fixed by a commit in the range.
  Tests that only pin untouched code fail.
- Each removed test names the test that still covers its behavior, or the
  break it failed to catch.
- Each corrected test has evidence that it was wrong, and its new assertions
  are no weaker. An assertion may be dropped when production code never
  reads the value it checks; cite the `file:line` where it is discarded.
