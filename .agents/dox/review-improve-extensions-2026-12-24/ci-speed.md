# ci-speed

Question: Does CI waste wall-clock time on redundant work, missing caches, unnecessary serialization, or over-broad triggers?
Examined: `.github/workflows/ci.yml`, `.github/workflows/publish.yml`, `Makefile`, root `package.json` scripts, `vitest.config.*`, `tsconfig.json`, every workspace `package.json` `package:check`/`typecheck`/`build` script, `extensions/pi-verbatim-compaction/tsconfig.json`, `extensions/pi-firefox/scripts/check-install.mjs`; history via `git log` on ci.yml, publish.yml, package.json and `-S` for `build:libs`, `concurrency`, and the publish build step. Local step timings at base (macOS, warm): format:check 2.7 s, build:libs 1.2 s, tsc 3.3 s, vitest 23.0 s, package:check (all workspaces, serial) 10.0 s; inside that, verbatim-compaction typecheck 1.9 s + bun test 0.2 s, pi-firefox check-install 1.3 s, a typical workspace about 0.35 s via npm (0.22 s raw node). Detect found 7 candidates; all judged. npm caching is already on (`setup-node` `cache: npm`, ci.yml:22, publish.yml:21).

### ci-speed-1: No concurrency cancellation for superseded PR runs

- Location: `.github/workflows/ci.yml:3`; owner `outside target` (repo root CI; covers every target unit)
- Finding: CI runs on every `pull_request` push with no `concurrency` block, so a new push to a PR leaves older runs of both matrix legs running to completion. That burns runner time and delays the newer run's queue slot. Lens rule: missing `concurrency` cancellation.
- Verdict: fix
- Evidence: `.github/workflows/ci.yml:1-26` has no `concurrency` key; `git log -S concurrency -- .github` returns nothing, so it was never added and later removed.
- Searched: docs: AGENTS.md and README say nothing about CI concurrency; history: c1561c5 added ci.yml, df70266 and 2c69b77 changed only the matrix and bun; siblings: publish.yml runs once per release and does not need it; tests: none (workflow config)
- Proposed change: add a top-level `concurrency: { group: ${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}, cancel-in-progress: ${{ github.event_name == 'pull_request' }} }`. Pushes to `main` are never cancelled, and the latest PR commit still runs the full matrix and `npm run check`.
- Behavior change: superseded runs on the same PR are cancelled and show as "cancelled"; main runs stay as they are.
- Outcome: pending

### ci-speed-2: `build:libs` runs twice inside `npm run check`

- Location: `package.json:14`; owner `outside target` (root scripts; validation command for every unit)
- Finding: `check` runs `typecheck` (`build:libs && tsc`) and then `test` (`build:libs && vitest`), so both library packages are compiled twice per run, in CI and locally. Lens rule: duplicate build.
- Verdict: fix
- Evidence: `package.json:14,17-19`; build:libs took 1.2 s locally per run. f9db014 added `@pi-kaush/decision-compaction` to `build:libs` and kept it in both scripts so each one also works alone.
- Searched: docs: repo brief "Validation command" describes check as format, tsc after building the libs, vitest, package:check; history: f9db014; siblings: publish.yml:27 also builds (ci-speed-3); tests: `tests/publish.test.*` (not affected by script order)
- Proposed change: change `check` to `npm run format:check && npm run build:libs && tsc --noEmit && vitest run && npm run package:check --workspaces --if-present`. Keep `test` and `typecheck` as they are so they still build the libs when run alone. Every check still runs, in the same order.
- Behavior change: none (about 1 s faster per check)
- Outcome: pending

### ci-speed-3: publish.yml builds decision-compaction before `npm run check`, which builds it again

- Location: `.github/workflows/publish.yml:27`; owner `outside target`
- Finding: the step `npm run build --workspace @pi-kaush/decision-compaction` is followed by `npm run check`, which runs `build:libs` (with that workspace in it) twice more. Lens rule: duplicate build.
- Verdict: fix
- Evidence: `publish.yml:27-28`, `package.json:17-19`. f9db014 added both the publish step and the `build:libs` entry in the same commit, so check already covers the build.
- Searched: docs: AGENTS.md Publishing says the workflow verifies and publishes and gives no reason for a separate build; history: f9db014; siblings: ci.yml has no separate build step and passes; tests: none
- Proposed change: delete `publish.yml:27`. `npm run check` still builds both libs before typecheck and tests, and the steps after it still see the built output.
- Behavior change: none (about 1 s faster per release)
- Outcome: pending

### ci-speed-4: Format, typecheck, tests and package checks run serially in one job

- Location: `.github/workflows/ci.yml:26`, `package.json:14`; owner `outside target`
- Finding: one `npm run check` step runs all checks back to back. Splitting them into parallel jobs is the lens's serialization pattern.
- Verdict: keep
- Evidence: local timings show vitest takes 23 s of about 40 s total. Splitting would cut at most about 17 s off the critical path. But each new job repeats checkout, setup-node, setup-bun and `npm ci`, which on hosted runners usually costs about as much as that gain. It would also break `npm run check` as the single command that AGENTS.md ("Run `npm run check`") and `make check` rely on.
- Searched: docs: AGENTS.md requires `npm run check`; history: c1561c5 created the single-step job; siblings: publish.yml uses the same single check; tests: none
- Proposed change: -
- Behavior change: none
- Outcome: closed

### ci-speed-5: Node matrix repeats node-independent checks

- Location: `.github/workflows/ci.yml:13-15`; owner `outside target`
- Finding: both Node 22 and Node 24 run `format:check` and the package checks, which do not depend on the Node version.
- Verdict: keep
- Evidence: the matrix is deliberate (`ci.yml:15` comment: pi 1.0 requires node >=22.19; df70266 dropped 20). The node-independent part (format 2.7 s, plus a share of package:check) is small, and moving it out needs a separate job with its own install, which costs more than it saves (see ci-speed-4).
- Searched: docs: ci.yml:15 comment; history: df70266; siblings: none; tests: none
- Proposed change: -
- Behavior change: none
- Outcome: closed

### ci-speed-6: No path filters for docs-only changes

- Location: `.github/workflows/ci.yml:3-6`; owner `outside target`
- Finding: CI runs the full matrix on every PR and main push, including Markdown-only changes.
- Verdict: keep
- Evidence: `format:check` is `prettier --check .` (`package.json:16`), which checks Markdown too, and each workspace's `scripts/check-package.mjs` runs on package files that include READMEs. A docs-only filter would drop checks that docs changes need. The lens forbids weakening checks.
- Searched: docs: AGENTS.md "Run `npm run check`"; history: none; siblings: none; tests: none
- Proposed change: -
- Behavior change: none
- Outcome: closed

### ci-speed-7: `package:check --workspaces` runs about 20 workspaces one after another

- Location: `package.json:14`; owner `outside target` (each script lives in its unit; for example verbatim-compaction's `package.json:86` is in U4-compaction)
- Finding: npm runs workspace scripts one at a time. That takes 10 s locally, about 7 s of which is npm startup overhead (0.35 s per workspace through npm against 0.22 s raw node). Running them in parallel would save about 6 s.
- Verdict: human
- Evidence: npm has no parallel workspace runner. Running them in parallel would need a new root runner script (this repo keeps runtime dependencies at zero and has no such tool) and would interleave failure output. Docs say nothing about this. The choice changes what developers see when a check fails, for a gain of about 6 s. Verbatim-compaction's own `npm run typecheck` (`extensions/pi-verbatim-compaction/package.json:84,86`) is not a duplicate: root `tsconfig.json` excludes `extensions/pi-verbatim-compaction/**` and that package uses Bun types.
- Searched: docs: none; history: 81196b1 added the verbatim package:check chain; siblings: pi-firefox's `check-install.mjs` (1.3 s; excluded unit); tests: none
- Proposed change: -
- Behavior change: would interleave package-check output if parallelized
- Outcome: open
