# docs-drift

Question: Do READMEs, docs, examples, and doc comments covering the target still match what the code actually does?
Examined: Root `README.md` and `AGENTS.md` (as evidence; both outside `extensions/`); READMEs of all 15 enabled extensions (`pi-tool-call-markers`, `pi-content-layout`, `pi-footer-minimal`, `pi-inline-identifier`, `pi-simple-subagents` and its `examples/agents/{architect,reviewer}.md`, `pi-agent-mode`, `pi-welcome-screen`, `pi-btw`, `pi-verbatim-compaction`, `pi-better-read-edit` and `bench/README.md`, `pi-gemini-decisions`, `pi-working-indicator`, `pi-intercom-hotkey`, `pi-reload-hotkey`; `pi-activity` has no README), the `pi-better-read-edit/Makefile` comments, and doc comments next to the claims checked. Method: pulled concrete claims (paths, commands, flags, env vars, settings keys, defaults, limits, statuses) with grep and checked each against source, tests, and `git log -S`. Detect found 21 candidates; all 21 are judged below. Verified with no drift: verbatim-compaction settings and all 14 `PI_VERBATIM_COMPACTION_*` env vars (`src/settings.ts:180-249`, `settings.json`); btw flags, limits, and host env vars (`src/index.ts:17-19,151-156,543`; `packages/decision-compaction/src/index.ts:94,199,260`); tool-call-markers env vars and their parsing (`src/index.ts:67-70,2207-2212`, `src/thinking-rail.ts:10-14`); footer-minimal labels, thresholds, and commands (`src/index.ts:49,92-98,308-311,567-575`); inline-identifier markers (`src/prompt.ts:176,310`, `src/skill.ts:98`); reload/intercom shortcuts. Candidates not re-judged: `extensions/pi-content-layout/README.md:83-84` and `:110-116` were already raised as `pi-content-layout-domain-language-16`/`-17` in `.agents/dox/report-review-improve-findings-2026-11-18.md`, are still unapplied, and have no new evidence. Not checked in depth: the prose-level behavior claims in `pi-verbatim-compaction/README.md` (383 lines) and `pi-tool-call-markers/README.md` (294 lines) beyond their commands, env vars, and settings; the `bench/published/*/report.md` files (dated run reports, historical by design); welcome-screen's "Tested against Pi 0.80.6 through 0.84.0", which no repo command can confirm.

### docs-drift-1: Subagent README starter `bee.md`, init template, and example agents omit the required `name` and `description`

- Location: `extensions/pi-simple-subagents/README.md:22-26`, `extensions/pi-simple-subagents/examples/agents/architect.md:1-9`, `extensions/pi-simple-subagents/examples/agents/reviewer.md:1-10`, `extensions/pi-simple-subagents/src/_init.ts:9-13`; owner `U2-subagents`
- Finding: The README tells users to create `~/.pi/agent/agents/bee.md` with only `emoji` and `profile`. The `init` action writes the same frontmatter, and both example agents have the same gap. Discovery skips any file without `name` and `description` (`src/_definition.ts:78-80`). So none of these documented agents load. The examples also list `tools` as a YAML array, but discovery calls `frontmatter.tools?.split(",")` (`src/_definition.ts:82-85`), which expects a comma-separated string.
- Verdict: fix
- Evidence: A probe (`docs-drift.md-artifacts/discover-probe.ts`, with agents in `docs-drift.md-artifacts/home/.pi/agent/agents/`) ran `discoverAgents` over the README `bee.md` and both examples and got `[]`. Adding `name: bee2` and `description: x` returned `["bee2"]`. The `name`/`description` check dates from `3afec0e` (package creation), before the README example (`5ab4df4`) and the examples (`14369c4`), so the docs were wrong from the start rather than the code regressing. The sibling `pi-agent-mode/README.md:34-35` marks both fields as required.
- Searched: docs: README `## Agents` calls the frontmatter "optional" (`README.md:248`); history: `3afec0e`, `5ab4df4`, `14369c4`; siblings: pi-agent-mode requires `name`/`description`; tests: `test/subagent-init.test.ts` "init scaffold" checks only that files are written, not that the scaffold is discoverable
- Proposed change: Add `name: <file stem>` and a one-line `description:` to the README `bee.md` snippet, `AGENT_TEMPLATE` in `src/_init.ts`, and both example agents. Rewrite the examples' `tools` as `tools: read, grep, find, ls[, bash]`. At `README.md:248`, say that `name` and `description` are required. The prompt bodies stay as they are.
- Behavior change: `init` now writes a `bee.md` that loads. Users who copy the README or the examples get working agents instead of silently missing ones.
- Outcome: pending

### docs-drift-2: Subagent README says idle interactive workers keep their concurrency slots

- Location: `extensions/pi-simple-subagents/README.md:95-96`, `:185-186`, `:191-192`; owner `U2-subagents`
- Finding: The README says "idle interactive workers do not" release slots, that "an idle worker keeps a slot until it exits, is stopped, or is suspended", and that background runs fail when interactive workers hold every slot. Since `ad76605`, idle workers release their slot (`releaseIfIdle`, `src/_managed.ts`) and take it back when woken (`src/_managed.ts:878-892`). A separate live-worker cap of `2 × maxConcurrency` applies (`src/_managed.ts:1056-1060`). The tool's own guidance already says "Completed children and idle interactive workers release their concurrency slots" (`src/subagent.ts:850`).
- Verdict: fix
- Evidence: Commit `ad76605` ("perf: Phases 0-2 runtime, schema, and hardening overhaul") added `releaseIfIdle` and the "to wake idle worker" re-acquire but left the README untouched. The test `busy workers block spawn, idle workers release their slot and re-acquire on send, up to 2x live cap` (`test/subagent-managed-runtime.test.ts:1020`) pins the new behavior.
- Searched: docs: README lines above, CHANGELOG has no entry; history: `ad76605`, README text from `b07ba1e`/`d13f273`; siblings: `src/subagent.ts:850` tool description; tests: `subagent-managed-runtime.test.ts:1020`
- Proposed change: State that idle interactive workers release their slot and take it back on `send`/resume, and that at most twice `maxConcurrency` interactive workers stay live. Only busy workers block background runs. Keep the shutdown/suspend and `/reload` sentences.
- Behavior change: none
- Outcome: pending

### docs-drift-3: Subagent README lists three yield statuses; code has four

- Location: `extensions/pi-simple-subagents/README.md:111-112`; owner `U2-subagents`
- Finding: The README says the `yield` tool finishes with `completed`, `blocked`, or `failed`. The code also accepts `paused` (`src/_yield.ts:9,18-21,148`).
- Verdict: fix
- Evidence: `src/_yield.ts:9` `SubagentYieldStatus = "completed" | "paused" | "blocked" | "failed"`. `CHANGELOG.md` (Unreleased) says "Add a fourth structured yield status, paused". `examples/agents/reviewer.md:29-30` already tells agents to yield `paused`.
- Searched: docs: CHANGELOG Unreleased; history: CHANGELOG entry; siblings: `_init.ts` template mentions paused; tests: none read
- Proposed change: Change the list to (`completed`, `paused`, `blocked`, `failed`).
- Behavior change: none
- Outcome: pending

### docs-drift-4: Subagent README `limits.json` snippet omits two keys

- Location: `extensions/pi-simple-subagents/README.md:270-281`; owner `U2-subagents`
- Finding: The snippet leaves out `version` and `statusReportAfterMs`, both present in `src/limits.json`.
- Verdict: keep
- Evidence: The snippet illustrates the delegation bounds and does not claim to be the whole file. `statusReportAfterMs` is documented in `CHANGELOG.md` (Unreleased). No documented value contradicts the code.
- Searched: docs: CHANGELOG; history: none needed; siblings: `src/_limits.ts`; tests: none
- Proposed change: -
- Behavior change: none
- Outcome: closed

### docs-drift-5: Subagent README "thirty simultaneously active descendants"

- Location: `extensions/pi-simple-subagents/README.md:95`; owner `U2-subagents`
- Finding: Checked whether 30 matches the code.
- Verdict: keep
- Evidence: `src/subagent.ts:839-842` computes `maxConcurrency + maxConcurrency²` = 5 + 25 = 30 with the `limits.json` defaults.
- Searched: docs: README limits section; history: none; siblings: none; tests: none
- Proposed change: -
- Behavior change: none
- Outcome: closed

### docs-drift-6: Agent-mode README and doc comment name the project directory as `agents/`; code reads `.pi/agents/`

- Location: `extensions/pi-agent-mode/README.md:26`, `extensions/pi-agent-mode/src/agent-discovery.ts:4-5`; owner `U3-modes`
- Finding: Both say agents come from "the nearest project `agents/` directory". Discovery joins `CONFIG_DIR_NAME` (`.pi`) with `agents` (`src/agent-discovery.ts:153`), so the path is the nearest `.pi/agents/`.
- Verdict: fix
- Evidence: `src/agent-discovery.ts:153`, and Pi's `dist/config.js:492` sets `CONFIG_DIR_NAME = ".pi"`. The text and the code both arrived in `13e838a`, so the docs were never accurate. The sibling `pi-simple-subagents/README.md:256` correctly says "nearest `.pi/agents/*.md`".
- Searched: docs: README; history: `13e838a`; siblings: simple-subagents README; tests: `test/index.test.ts:18` mocks `CONFIG_DIR_NAME: ".pi"`
- Proposed change: Change both mentions to "the nearest project `.pi/agents/` directory".
- Behavior change: none
- Outcome: pending

### docs-drift-7: Agent-mode README lists only some thinking suffixes

- Location: `extensions/pi-agent-mode/README.md:38`; owner `U3-modes`
- Finding: The README says the suffix "may be :off/:low/:medium/:high/:max". The code also accepts `minimal` and `xhigh` (`src/model-spec.ts:10-25`).
- Verdict: keep
- Evidence: The comment gives examples ("may be"), and every listed value is accepted, so nothing in it is false. Filling in the list is a completeness edit, not a correction of drift.
- Searched: docs: README; history: none; siblings: footer-minimal labels the same seven levels; tests: none
- Proposed change: -
- Behavior change: none
- Outcome: closed

### docs-drift-8: Welcome-screen "Security and performance" denies the npm registry health check

- Location: `extensions/pi-welcome-screen/README.md:47-50`; owner `U3-modes`
- Finding: The README says the package has "no network … access" and "no background work after the short startup capture window", and that it reads "only the names of entries" and panel text. Since `f44e440`, the package fetches `https://registry.npmjs.org/<pkg>/latest` after load (`src/index.ts:250-254`) and reads installed package manifests and sources from the npm store (`src/index.ts:212-226`). Its own README feature bullet (`README.md:22`) describes that check.
- Verdict: fix
- Evidence: Commit `f44e440` ("check installed extensions against the npm registry", "Async, timeout-guarded health check after the welcome header renders") added README line 22 but did not update the security section.
- Searched: docs: README:22 versus :47-50; history: `f44e440`; siblings: none; tests: `test/welcome-screen.test.ts` registry cases added in `f44e440`
- Proposed change: Say that after load it makes one timeout-guarded npm registry request per installed package, reads those packages' manifests and sources, and stays unannotated offline. It still has no subprocess, clipboard, prompt, tool, model, or telemetry access.
- Behavior change: none
- Outcome: pending

### docs-drift-9: Working-indicator install command lacks the `npm:` prefix

- Location: `extensions/pi-working-indicator/README.md:18`; owner `U6-small`
- Finding: `pi install @pi-kaush/pi-working-indicator` has no `npm:` prefix. Pi's `parseSource` (`dist/core/package-manager.js:1315-1336`) treats any source without `npm:` that is not a git URL as a local path, so the command looks for a local directory and fails.
- Verdict: fix
- Evidence: `package-manager.js:1316` (`source.startsWith("npm:")`) and Pi `docs/packages.md:12` (`pi install npm:@example/pi-tools@1.0.0`). Every other README in the repo uses `npm:`. The package is wired into `publish.yml` (`3d4a78f`) and has been released (`646c45a`).
- Searched: docs: Pi packages.md; history: `bfbbe7a` (added the README); siblings: all other extension READMEs use `npm:`; tests: none
- Proposed change: `pi install npm:@pi-kaush/pi-working-indicator`.
- Behavior change: none
- Outcome: pending

### docs-drift-10: Working-indicator wave lights squares ahead of the head, not trailing it

- Location: `extensions/pi-working-indicator/README.md:5-7`, `extensions/pi-working-indicator/src/index.ts:13-14,21-24`; owner `U6-small`
- Finding: The README, the `WaveColors.head` comment ("Leading edge"), the `waveFrames` doc comment ("squares behind it stay lit"), and commit `84d9d8d` ("two muted squares trailing it … a fading tail") all describe muted squares behind a leading head. The code lights `trail = (i - offset) mod cells` values 1 and 2, which are the cells to the right of the head (`src/index.ts:33-35`). Because the head moves right (test `the head square advances one cell per frame and wraps`), the muted squares lead and the bold square trails. The README also calls the head a "center" square.
- Verdict: human
- Evidence: Frame 0 renders `H l l d d d d d` and frame 1 renders `d H l l d d d d`. History states the intended look, but the code has never matched it, including before `84d9d8d`. Making them agree means either changing the animation, which users see, or rewriting the docs to describe the bright square at the back. The sources conflict on that choice.
- Searched: docs: README, doc comments; history: `84d9d8d`, `bfbbe7a`; siblings: none; tests: `test/index.test.ts` "the head square advances one cell per frame and wraps", "each frame has one head and window-1 trailing lit squares" (counts lit cells, not their side)
- Proposed change: -
- Behavior change: depends on the choice. Fixing the code reverses which side the fade appears on for every user.
- Outcome: open

### docs-drift-11: Gemini-decisions README calls `tools.gemini_decide` although the tool is namespaced

- Location: `extensions/pi-gemini-decisions/README.md:26`; owner `U6-small`
- Finding: The tool registers with `namespace: gemini_decisions` and `exposure: "codemode"` (`src/index.ts:719-726`). Checked whether the bare call still resolves.
- Verdict: keep
- Evidence: Pi `docs/codemode.md:53` says scripts can call namespaced tools by name in any spelling. Tool name `gemini_decide`, the `noul` answer field (`src/index.ts:153`), the limits (`src/index.ts:39-41`), and the `GEMINI_API_KEY` fallback (`src/index.ts:618`) all match the README.
- Searched: docs: Pi codemode.md; history: none; siblings: none; tests: none
- Proposed change: -
- Behavior change: none
- Outcome: closed

### docs-drift-12: Intercom-hotkey README says "nothing is copied" when the ID is unavailable

- Location: `extensions/pi-intercom-hotkey/README.md:19`; owner `U6-small`
- Finding: The code also shows a warning (`src/index.ts:19-24`). Checked whether "nothing is copied" understates that.
- Verdict: keep
- Evidence: The claim is true. The code returns before `copyToClipboard`, and the README makes no claim that the shortcut stays silent.
- Searched: docs: README; history: none; siblings: reload-hotkey; tests: none
- Proposed change: -
- Behavior change: none
- Outcome: closed

### docs-drift-13: Better-read-edit README bench section lists 4 fixtures and a 4×4 default matrix

- Location: `extensions/pi-better-read-edit/README.md:185`, `:190`; owner `U5-bre-src`
- Finding: The README names four fixtures and says `make bench` is a "full default run (4 models x 4 fixtures x 2 arms)". `DEFAULT_FIXTURES` has 12 entries (`bench/config.mjs:36-49`), so the default matrix is 4 × 12 × 2 = 96 arms.
- Verdict: fix
- Evidence: Commit `16df718` (2026-09-11) added four fixtures "wired into the default suite". Later commits brought the total to 12 (`bench/fixtures/*.json`). Neither README was updated.
- Searched: docs: README, bench/README; history: `16df718`; siblings: Makefile comment; tests: `bench/tests/config.test.mjs` (not run)
- Proposed change: Say the harness runs 12 default fixtures (or name the four as examples), and change the comment to `4 models x 12 fixtures x 2 arms`.
- Behavior change: none
- Outcome: pending

### docs-drift-14: Better-read-edit `Makefile` comment repeats the 4-fixture matrix

- Location: `extensions/pi-better-read-edit/Makefile:14`; owner `U5-bre-src`
- Finding: `## Full default bench (4 models x 4 fixtures x 2 arms).` contradicts `DEFAULT_FIXTURES` (12).
- Verdict: fix
- Evidence: `bench/config.mjs:36-49` and commit `16df718`.
- Searched: docs: README; history: `16df718`; siblings: bench/README; tests: none
- Proposed change: `4 models x 12 fixtures x 2 arms`.
- Behavior change: none
- Outcome: pending

### docs-drift-15: Bench README default matrix, arm count, and fixture table are stale

- Location: `extensions/pi-better-read-edit/bench/README.md:12`, `:53`, `:68-74`; owner `U7-bre-bench`
- Finding: The bench README says "4 models × 4 fixtures × 2 arms" and "a 32-arm run", and its fixture table lists 4 fixtures. The default suite has 12 fixtures and 96 arms. The table is missing `long-doc-repeated-edits`, `semantic-locate`, `blank-heavy-repeats`, `append-eof-newline`, `ranged-read-tail`, `multi-file-rotation`, `repeated-region-edits`, and `no-trailing-newline-append`.
- Verdict: fix
- Evidence: `bench/config.mjs:29-49` (4 `DEFAULT_MODELS`, 12 `DEFAULT_FIXTURES`, `DEFAULT_TRIALS = 1`) and `16df718`. The commit message describes what each of the first four new fixtures probes.
- Searched: docs: bench/README; history: `16df718`; siblings: extension README, Makefile; tests: none run
- Proposed change: Change the counts to 12 fixtures and 96 arms. Add the eight missing fixtures to the table, using each descriptor's own description or the `16df718` commit text.
- Behavior change: none
- Outcome: pending

### docs-drift-16: Root README links a removed `pi-openai-text-verbosity` folder

- Location: `README.md:36`; owner `outside target`
- Finding: The link points at `./extensions/pi-openai-text-verbosity`, which `eac7293` deleted.
- Verdict: out-of-scope
- Evidence: `git log -- extensions/pi-openai-text-verbosity` ends at `eac7293` ("drop retired extensions"). Root `README.md` lies outside `extensions/`, and no repo rule requires updating it with extension code.
- Searched: docs: root README; history: `eac7293`; siblings: other retired rows use plain text without links; tests: none
- Proposed change: -
- Behavior change: none
- Outcome: closed

### docs-drift-17: Root README package table and install lists omit enabled extensions

- Location: `README.md:7-22`, `:50-66`, `:81-99`; owner `outside target`
- Finding: `pi-simple-subagents`, `pi-activity`, and `pi-working-indicator` are publishable (`publish.yml:13`) but appear nowhere in the root README. The install list includes the excluded `pi-response-style` while leaving out `pi-gemini-decisions`.
- Verdict: out-of-scope
- Evidence: Root README lies outside `extensions/`. A check of each `extensions/*` name against the README found these three missing.
- Searched: docs: root README; history: none; siblings: `publish.yml` prefixes; tests: none
- Proposed change: -
- Behavior change: none
- Outcome: closed

### docs-drift-18: Root README calls the content-layout editor "dark"

- Location: `README.md:20`; owner `outside target`
- Finding: This was already raised as `pi-content-layout-domain-language-14` (2026-11-18). `extensions/pi-content-layout/README.md:106` says the editor uses the native terminal background. There is no new evidence.
- Verdict: out-of-scope
- Evidence: `.agents/dox/report-review-improve-findings-2026-11-18.md:58` assigned it to repo automation. The line is outside the target.
- Searched: docs: content-layout README; history: earlier ledger; siblings: none; tests: none
- Proposed change: -
- Behavior change: none
- Outcome: closed

### docs-drift-19: `AGENTS.md` "Known publishable packages" list is incomplete

- Location: `AGENTS.md:24`; owner `outside target`
- Finding: The list leaves out `pi-simple-subagents`, `pi-activity`, `pi-gemini-decisions`, `pi-working-indicator`, `pi-reload-hotkey`, `pi-model-profiles`, and `decision-compaction`, all of which `publish.yml:13` wires in.
- Verdict: out-of-scope
- Evidence: `AGENTS.md` is a rule file at the repo root, outside the target. Rule-file accuracy belongs to `repo-rules`.
- Searched: docs: AGENTS.md; history: none; siblings: `publish.yml`; tests: `tests/publish` not read
- Proposed change: -
- Behavior change: none
- Outcome: closed

### docs-drift-20: Btw README limits and host behavior

- Location: `extensions/pi-btw/README.md:34-45`, `:49-55`, `:74`; owner `U4-compaction`
- Finding: Checked the `--ro` exclude list, `--model`, the 256-excerpt/96 KiB/6,000-byte/3-second limits, `HERDR_ENV`/`REX_BLOCK`/`REX_SESSION`, the 4,096-character temp-file threshold, and the `0600` mode.
- Verdict: keep
- Evidence: `src/index.ts:17-19,95,151-156,226,543` and `packages/decision-compaction/src/index.ts:94,199,260` match every value.
- Searched: docs: README; history: `447837f` (latest); siblings: decision-compaction; tests: none run
- Proposed change: -
- Behavior change: none
- Outcome: closed

### docs-drift-21: Verbatim-compaction configuration, env vars, and commands

- Location: `extensions/pi-verbatim-compaction/README.md:282-351`; owner `U4-compaction`
- Finding: Checked the settings JSON defaults, the 14 env var names, the commands, and the `submit_deletion_plan`/`verbatim_recall_history` tool names.
- Verdict: keep
- Evidence: `settings.json` matches the README JSON key for key. `src/settings.ts:17,180-249` reads every listed env var. `src/extension.ts:112,119` registers both commands. The tool names are at `src/planner.ts:27` and `src/recall.ts:35`. The 80% quality gate is `src/planner.ts:29`.
- Searched: docs: README; history: none needed; siblings: none; tests: none run
- Proposed change: -
- Behavior change: none
- Outcome: closed
