# Repo brief: pi-kaush extensions

## Rule files

- `AGENTS.md` (root): keep extensions composable and limited to public Pi APIs;
  do not replace the input editor unless that is the package's purpose; keep
  runtime dependencies at zero where practical; add regression tests for input
  handling and extension interoperability; run `npm run check` before claiming
  a change complete; do not commit, push, publish, or release unless asked
  (the user asked for local commits in this loop; never push, publish, or release).
- `~/AGENTS.md` (global): change only what the request needs; report unrelated
  defects rather than fixing them; follow the `writing-code` skill.
- No `CLAUDE.md`, `AGENTS.reviews.md`, `CONTRIBUTING.md`, ADRs, or package-level
  `AGENTS.md` exist. Conventions come from `README.md`, each package's
  `README.md`/`CHANGELOG.md`, `package.json`, and the code.

## Commit rules

- Subject: plain imperative sentence, capitalized, no type prefix, no trailing
  period (for example `Keep /btw snapshots in a custom session directory`).
  Bug fixes start with `Fix`. Release commits (`release: ...`) are made only by
  `make publish`; never create them here.
- Body names the ledger row ID. Never stage the ledger directory.
- Never bump versions, edit CHANGELOG release headings, push, or publish.

## Validation command

Literal, passes both in the orchestrator and in a bounded subagent (about 45 s):

```sh
gtimeout 900 sh -c 'npm run check'
```

`npm run check` = prettier check, `tsc --noEmit` (after building
`packages/firefox-agent-core` and `packages/decision-compaction`), `vitest run`,
then each workspace's `package:check` (verbatim-compaction runs Bun tests there).
`timeout` is not installed; use `gtimeout`.

Known flaky tests: none (the preflight run passed first time).

## Conventions

- npm workspaces: `extensions/*`, `packages/*`. Each extension is its own
  package `@pi-kaush/<name>`, independently versioned, readable TypeScript
  source shipped as-is (no build), entry `index.ts` or `src/index.ts`.
- Tests: Vitest, `extensions/<pkg>/test/*.test.ts`; root `tests/` holds
  repo-wide tests (`publish`, `context-budget`, `pi-agent-isolation`) and
  `tests/pi-agent-setup.js` (every test runs against a mock Pi agent dir and
  home). `pi-verbatim-compaction` uses Bun tests in `test/*.bun.ts`.
  Focused run: `gtimeout 180 npx vitest run extensions/<pkg>/test/<file>`.
- Each package has `scripts/check-package.mjs` run by `package:check`.
- File names: kebab-case; `pi-simple-subagents/src/_*.ts` are internal modules.
- Formatting: prettier 3.6.2 (`npm run format`).

## Target and units

See `units.md`. Target is the enabled extensions under `extensions/`; disabled
extensions and `packages/*` are out of scope.

## Complexity leads (cccc, highest cognitive, non-test)

1. 104 `extensions/pi-better-read-edit/bench/verify.mjs` `verifyRun` (L36)
2. 54 `extensions/pi-better-read-edit/src/edit/tool.ts` `buildPlan` (L390)
3. 53 `extensions/pi-better-read-edit/src/read/artifacts.ts` anonymous arrow (L491)
4. 53 `extensions/pi-verbatim-compaction/src/planner.ts` `runPlanner` (L83)
5. 52 `extensions/pi-better-read-edit/src/hashline/apply.ts` `applyHashlineOperations` (L32)

## Earlier review runs

Earlier loop reports (18 November 2026) cover `pi-tool-call-markers` and
`pi-content-layout`: `.agents/dox/report-review-improve-findings-2026-11-18.md`,
`.agents/dox/report-review-improve-commits-2026-11-18.md`,
`.agents/dox/report-review-improve-handoff-2026-11-18.md`. Treat their settled
rows as earlier verdicts; reopen only with new evidence.

## Models

The user requires Claude Code models for all subagents. Pass an explicit
`model` override (`claude-code/claude-opus-5-5` for thinker work,
`claude-code/claude-sonnet-5-5` for coder work) on any subagent you launch;
never rely on profile defaults.
