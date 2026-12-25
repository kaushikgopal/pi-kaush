# dead-code

Question: Does every file, export, function, type, branch, and dependency in the target still have a live caller or runtime consumer?
Examined: No `knip`/`ts-prune` in the repo; used (a) `npx tsc --noEmit --noUnusedLocals --noUnusedParameters` on root `tsconfig.json` and on `extensions/pi-verbatim-compaction/tsconfig.json` (excluded from root), filtered to target: 7 + 1 hits; (b) `dead-code.md-artifacts/unused-exports.mjs`: every `export` in target non-test `.ts/.mjs/.js`, word-boundary search across `extensions/`, `packages/`, `tests/`, `scripts/` (output `unused-exports.txt`, 270 exports with no source consumer outside the defining file); (c) `dead-code.md-artifacts/unused-files-deps.mjs`: files no other file names (only vitest/bun test entry files hit; vitest.config.ts default globs and `bun test ./test/*.bun.ts` load them, so no dead source files) and manifest deps with no import in their package (1 hit); (d) grep for `if (true|false)`/`while (false)` in target: 0 hits. Dynamic-entry check: each package's `exports`, `pi.extensions`, `files`, `scripts`, `vitest.config.ts`, `bunfig.toml`, and `Symbol.for` keys. Candidates found: 286; judged 16 rows covering 75 candidates. Unjudged: 205 internal exports that are used inside their own file but exported with no outside consumer (only the `export` keyword is unneeded; the code is live), listed in `dead-code.md-artifacts/unjudged-internal-exports.txt` (U5 64, U2 112, U4 18, U1 11), left unjudged under the 40-candidate cap as lowest risk.

### dead-code-1: `fixturePaths` has no caller

- Location: `extensions/pi-better-read-edit/bench/fixtures.mjs:163`; owner `U7-bre-bench`
- Finding: exported helper with zero references anywhere in the repo, including bench tests and the CLI.
- Verdict: fix
- Evidence: `unused-exports.txt` row `inFile=1 testUsers=0`; `grep -rn '\bfixturePaths\b' extensions tests packages` returns only the definition. Package `exports` is `./src/index.ts`, so `bench/*.mjs` is not importable by package name.
- Searched: docs: bench/README.md silent; history: added in afcb9d4 (add reproducible A/B benchmarks), never called; siblings: `filterFixtureNames` below it is used; tests: none
- Proposed change: delete the function; nothing else changes.
- Behavior change: none
- Outcome: pending

### dead-code-2: `modelSlug` has no caller

- Location: `extensions/pi-better-read-edit/bench/util.mjs:55`; owner `U7-bre-bench`
- Finding: exported helper with zero references.
- Verdict: fix
- Evidence: `unused-exports.txt` `inFile=1 testUsers=0`; repo grep returns only the definition.
- Searched: docs: none; history: added in afcb9d4, never called; siblings: `runIdNow` (used) builds run dir names instead; tests: none
- Proposed change: delete the function.
- Behavior change: none
- Outcome: pending

### dead-code-3: `pidAlive` lives in shipped bench code but only a test uses it

- Location: `extensions/pi-better-read-edit/bench/util.mjs:148`; owner `U7-bre-bench`
- Finding: exported from `bench/util.mjs` (shipped via `files: bench/*.mjs`), but its only consumer is `bench/tests/runner.test.mjs:24,131,134`.
- Verdict: fix
- Evidence: `git log -S pidAlive` shows only afcb9d4, so no bench source ever called it; `bench/tests` is not in `files`.
- Searched: docs: none; history: afcb9d4; siblings: none; tests: `bench/tests/runner.test.mjs`
- Proposed change: move `pidAlive` into `bench/tests/runner.test.mjs` and drop it from `util.mjs`; test behavior stays the same.
- Behavior change: none (the packed tarball loses an unused helper)
- Outcome: pending

### dead-code-4: `recoverNonOverlappingEdit` was orphaned when tool.ts moved to `translateOperations`

- Location: `extensions/pi-better-read-edit/src/hashline/recovery.ts:163`; owner `U5-bre-src`
- Finding: no production caller. Its tests pin a translate-then-apply composition (`return undefined` on a newline override) that the edit tool no longer runs. `src/edit/tool.ts` now throws `staleError` and falls back to text splices.
- Verdict: fix
- Evidence: commit c89a2cd (add exact-text splice fallback) removed `import { recoverNonOverlappingEdit }` and its call from `src/edit/tool.ts` and replaced them with `translateOperations`. The only remaining users are `test/recovery-safety.test.ts:4,15` and `test/hashline-core.test.ts:16,103,113,127`. `recovery.ts` is not in package `exports`.
- Searched: docs: README "No fuzzy modes" describes stale recovery through unique neighbor context (still true of `translateOperations`); history: c89a2cd; siblings: `translateOperations`, `matchUniqueLines` (live); tests: recovery-safety.test.ts (13 tests), hashline-core.test.ts recovery cases
- Proposed change: delete `recoverNonOverlappingEdit`. Point the two tests' helpers at `translateOperations` and assert that an unresolvable operation comes back `undefined`, plus `applyHashlineOperations` where they check output text. The same fail-closed cases stay covered.
- Behavior change: none
- Outcome: pending

### dead-code-5: `formatManagedReport` is a test-only pass-through

- Location: `extensions/pi-simple-subagents/src/_managed-notifications.ts:291`; owner `U2-subagents`
- Finding: a one-line wrapper that returns `composeManagedReport(...).content`. Production calls `composeManagedReport` directly at `:422`. The wrapper's only consumer is `test/subagent-managed-notifications.test.ts:9,914`. This breaks the Boundaries rule against pass-through wrappers.
- Verdict: fix
- Evidence: `git show aa19cd5` removed the last production call (`content: formatManagedReport(batch, workers)`) and switched to `composeManagedReport`; repo grep shows no other users.
- Searched: docs: none; history: b07ba1e added, aa19cd5 orphaned; siblings: `composeManagedReport` (live); tests: subagent-managed-notifications.test.ts 50 KiB budget test
- Proposed change: delete the wrapper and export `composeManagedReport` (internal `_` module). The test then asserts on `.content`. The pure-function test keeps the same assertions.
- Behavior change: none
- Outcome: pending

### dead-code-6: `managedRuntimeHostKind` and the `HOST_KIND` getter have only a test consumer

- Location: `extensions/pi-simple-subagents/src/_managed.ts:1886`, `:616`, `:643`; owner `U2-subagents`
- Finding: a `Symbol.for`-keyed getter plus an accessor that only `test/subagent-managed-runtime.test.ts:13,1928-1937` reads.
- Verdict: keep
- Evidence: the test "a reload detects the default host again without launching a pane" (`subagent-managed-runtime.test.ts:1907`) needs host selection to be observable across `vi.resetModules()` module revisions without spawning a herdr pane. The `Symbol.for` key exists for that cross-revision read, as the doc comment at `:1885` says. No cheaper public seam shows which host was chosen. The `Symbol.for` string has no other reader in the repo.
- Searched: docs: none; history: aa19cd5 added accessor and test together; siblings: none; tests: subagent-managed-runtime.test.ts reload test
- Proposed change: -
- Behavior change: none
- Outcome: closed

### dead-code-7: unused import `formatSize`

- Location: `extensions/pi-better-read-edit/src/read/tool.ts:5`; owner `U5-bre-src`
- Finding: imported from `@earendil-works/pi-coding-agent`, never read (TS6133).
- Verdict: fix
- Evidence: `tsc --noUnusedLocals` TS6133; `grep formatSize src/read/tool.ts` shows only the import; `git log -S formatSize` shows d0bc10c last changed its use.
- Searched: docs: none; history: d0bc10c; siblings: none; tests: none
- Proposed change: drop the import specifier.
- Behavior change: none
- Outcome: pending

### dead-code-8: unused type import `ReadResult`

- Location: `extensions/pi-better-read-edit/src/read/tool.ts:19`; owner `U5-bre-src`
- Finding: `type ReadResult` imported from `./artifacts.ts`, never used (TS6133).
- Verdict: fix
- Evidence: TS6133; only the import line matches; `git log -S ReadResult -- src/read/tool.ts` latest 38cdf34 (declare outputSchema).
- Searched: docs: none; history: 38cdf34; siblings: none; tests: none
- Proposed change: drop the import specifier.
- Behavior change: none
- Outcome: pending

### dead-code-9: dead `hasUI` local in agent-mode test harness

- Location: `extensions/pi-agent-mode/test/index.test.ts:137`; owner `U3-modes`
- Finding: `let hasUI = false` is never read. The harness uses `ctx.hasUI` at `:154` and `:265` instead.
- Verdict: fix
- Evidence: TS6133; grep shows only the declaration; present since extraction commit 13e838a.
- Searched: docs: none; history: 13e838a; siblings: `ctx.hasUI`; tests: index.test.ts
- Proposed change: delete the local.
- Behavior change: none
- Outcome: pending

### dead-code-10: unused `args` parameter in btw `exec` mock

- Location: `extensions/pi-btw/test/compact.test.ts:42`; owner `U4-compaction`
- Finding: the parameter is not read inside the mock body (TS6133).
- Verdict: keep
- Evidence: the parameter list types `vi.fn`'s call tuple. `compact.test.ts:244` and `:265` read `h.exec.mock.calls[...][1]`, which needs the second parameter declared.
- Searched: docs: none; history: none needed; siblings: `_bin` uses underscore for the same purpose; tests: compact.test.ts
- Proposed change: -
- Behavior change: none
- Outcome: closed

### dead-code-11: unused `writeFileSync` import

- Location: `extensions/pi-simple-subagents/test/subagent-init.test.ts:7`; owner `U2-subagents`
- Finding: imported from `node:fs` and never used (TS6133).
- Verdict: fix
- Evidence: TS6133.
- Searched: docs: none; history: not needed; siblings: none; tests: subagent-init.test.ts
- Proposed change: drop the specifier.
- Behavior change: none
- Outcome: pending

### dead-code-12: unused `firstRuntime` local

- Location: `extensions/pi-simple-subagents/test/subagent-managed-tool.test.ts:635`; owner `U2-subagents`
- Finding: assigned and never read. Its neighbor `firstGate` is read at `:684` and `:765`.
- Verdict: fix
- Evidence: TS6133; grep shows one occurrence.
- Searched: docs: none; history: not needed; siblings: `firstGate`; tests: subagent-managed-tool.test.ts
- Proposed change: delete the line.
- Behavior change: none
- Outcome: pending

### dead-code-13: unused `visibleWidth` import

- Location: `extensions/pi-simple-subagents/test/subagent-managed-ui.test.ts:7`; owner `U2-subagents`
- Finding: imported from `@earendil-works/pi-tui`, never used (TS6133).
- Verdict: fix
- Evidence: TS6133.
- Searched: docs: none; history: not needed; siblings: none; tests: subagent-managed-ui.test.ts
- Proposed change: delete the import line.
- Behavior change: none
- Outcome: pending

### dead-code-14: unused `PlannerFailure` import

- Location: `extensions/pi-verbatim-compaction/test/runtime.bun.ts:20`; owner `U4-compaction`
- Finding: imported, never used (TS6133 under the package's own tsconfig).
- Verdict: fix
- Evidence: `tsc -p extensions/pi-verbatim-compaction/tsconfig.json --noUnusedLocals` TS6133; grep shows only the import.
- Searched: docs: none; history: not needed; siblings: none; tests: runtime.bun.ts
- Proposed change: drop the specifier.
- Behavior change: none
- Outcome: pending

### dead-code-15: `typescript` devDependency in pi-verbatim-compaction

- Location: `extensions/pi-verbatim-compaction/package.json:73`; owner `U4-compaction`
- Finding: no source imports it.
- Verdict: keep
- Evidence: the `typecheck` script (`tsc --noEmit`, `package.json:84`) runs inside `package:check` (`:86`), which `npm run check` runs. The root `tsconfig.json` excludes this package, so this is its only typecheck.
- Searched: docs: none; history: not needed; siblings: other packages rely on the root tsc; tests: package:check
- Proposed change: -
- Behavior change: none
- Outcome: closed

### dead-code-16: public entry exports with no in-repo consumer

- Location: 45 exports in `extensions/*/src/index.ts` (agent-mode, footer-minimal, gemini-decisions, welcome-screen, working-indicator) and 14 in `extensions/pi-inline-identifier/src/{agent,skill,prompt}.ts`; owners `U3-modes`, `U1-render`, `U6-small`; full list in `dead-code.md-artifacts/unused-exports.txt`
- Finding: exported names that no other repo source imports.
- Verdict: keep
- Evidence: these files are the published package entry (`"exports": "./src/index.ts"` in each `package.json`). `pi-inline-identifier/package.json:8-12` publishes `./skill`, `./agent`, and `./prompt` subpaths. External consumers of published npm exports cannot be ruled out, and the lens sends published-API removals to `human`. None are dead inside their files (all `inFile>=2`), so no removal is proposed.
- Searched: docs: package READMEs; history: not needed; siblings: n/a; tests: many are pinned by the packages' own tests (`testUsers=1` rows)
- Proposed change: -
- Behavior change: none
- Outcome: closed
