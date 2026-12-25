# dependency-direction

Question: Do module dependencies point toward code that changes less, and do callers rely on contracts rather than implementation details?

Examined: 236 tracked `.ts/.mjs/.js` files in the enabled extensions (exclusions per `units.md`), scanned with `dependency-direction.md-artifacts/graph.mjs` (static/re-export/`require`/literal dynamic imports): 574 relative edges, all resolved except a test fixture string (`pi-welcome-screen/test/welcome-screen.test.ts:1247`). The docs set no folder layering (`AGENTS.md:3-6` sets only "public Pi APIs" and interop tests), so I inferred layering from the majority edge direction: entry (`index.ts`) → tools/runtime → pure core (`hashline/*`, `_managed-policy`, `_parse`, `ranges`). No package imports another in source; the only cross-package edges are tests. Detect found 14 candidates: 3 file cycles (rows 1-3), 1 pure-to-adapter edge (4), 2 SDK/sibling edges in core code (5-6), 4 contract-leak candidates across package or Pi boundaries (7-10), and 4 cross-boundary contracts that hold (11-14). Pi prototype-patch sites in U1 (`pi-content-layout/src/index.ts:195-695`, `pi-tool-call-markers/src/index.ts:2063-2426`, `bash-block.ts:108,190`, `thinking-block-merger.ts:562-735`) were judged as one group in row 9. That row carries forward the open 18 November rows `dependency-direction-16`…`-20`; I found no new evidence.

### dependency-direction-1: Type cycle between hashline contract and parser

- Location: `extensions/pi-better-read-edit/src/hashline/contract.ts:2`, `parser.ts:1`; owner `U5-bre-src`
- Finding: `parser.ts` imports values from `contract.ts`. `contract.ts` imports the `HashlineOperation` type back from `parser.ts`, but only for `mapSeenRangesThroughEdit` (`contract.ts:115`). The base contract module therefore depends on the parser above it, and the two cannot be read on their own.
- Verdict: fix
- Evidence: the only consumer of `HashlineOperation` in `contract.ts` is `mapSeenRangesThroughEdit` (`contract.ts:117`). Its only source caller is `edit/tool.ts:34,666`. `apply.ts:1-2` already imports both `contract.ts` and the `parser.ts` type and owns applying operations.
- Searched: docs: none on hashline layering; history: `0eb8c16` (2026-09-10, "inherit seen-range authorization through successful edits") added the back-import; siblings: `apply.ts` and `recovery.ts` import the type from `parser.ts` with no back-edge; tests: `seen-range-inheritance.test.ts` "mapSeenRangesThroughEdit" describe
- Proposed change: Move `mapSeenRangesThroughEdit` and its doc comment from `contract.ts` to `hashline/apply.ts`, then update the imports in `edit/tool.ts` and `test/seen-range-inheritance.test.ts`. The function body and signature stay the same.
- Behavior change: none
- Outcome: pending

### dependency-direction-2: Type cycle between managed runtime and notifications

- Location: `extensions/pi-simple-subagents/src/_managed.ts:102`, `_managed-notifications.ts:7-12`; owner `U2-subagents`
- Finding: Notifications imports the runtime's view types and `ManagedRuntime` from `_managed.ts`. `_managed.ts` imports `ManagedReportRef` back from `_managed-notifications.ts`, because the runtime interface returns it from `takeStatusReports()` (`_managed.ts:216,629,810`). The runtime's own contract therefore lives in the module that consumes it.
- Verdict: fix
- Evidence: `ManagedRuntime.takeStatusReports(): ManagedReportRef[]` (`_managed.ts:216`), and the runtime builds the refs (`_managed.ts:810`). Notifications only reads them (`_managed-notifications.ts:62-88,404,440`). Both imports are type-only, so the move changes no runtime names.
- Searched: docs: none; history: `7b0df92` (2026-10-12, "Add a non-killing status report…") added the back-import; siblings: `_managed-format.ts:1` takes view types from `_managed.ts` with no back-edge; tests: `subagent-managed-notifications.test.ts` (imports `ManagedReportRef`)
- Proposed change: Move `interface ManagedReportRef` into `_managed.ts`, next to the view types. Import it from there in `_managed-notifications.ts` and the notifications test. Field names and persisted `details` shapes stay the same.
- Behavior change: none
- Outcome: pending

### dependency-direction-3: Runtime cycle between planner and decision planner

- Location: `extensions/pi-verbatim-compaction/src/planner.ts:12,63`, `decision-planner.ts:8`; owner `U4-compaction`
- Finding: `planner.ts` calls `runDecisionPlanner` (`planner.ts:102`). `decision-planner.ts` imports the `PlannerFailure` class back from `planner.ts` (`decision-planner.ts:90,129,133,154`). This is a value cycle: the classifier strategy loads the LLM planner just to get the error type.
- Verdict: fix
- Evidence: `PlannerFailure` is shared by `compactor.ts:9`, `extension.ts:21`, `speculation.ts:14`, `decision-planner.ts:8` and `test/runtime.bun.ts`. Its diagnostics type already lives in `types.ts`, which `planner.ts:21` imports, as does the related `PlannerFailureCategory` (`types.ts:41`).
- Searched: docs: none; history: `870b412` (2026-12-17, "add pi-gemini-decisions … classifier compaction") added both edges; siblings: `ranges.ts` takes failure types from `types.ts`; tests: `runtime.bun.ts` "planner integration"
- Proposed change: Move `class PlannerFailure` to `types.ts` (or a small `planner-failure.ts`). Update the imports in `planner.ts`, `decision-planner.ts`, `compactor.ts`, `extension.ts`, `speculation.ts` and `test/runtime.bun.ts`. The class name, `this.name`, and reason union stay the same.
- Behavior change: none
- Outcome: pending

### dependency-direction-4: Pure lifecycle policy imports its types through the filesystem store

- Location: `extensions/pi-simple-subagents/src/_managed-policy.ts:6-11`; owner `U2-subagents`
- Finding: The module header says "nothing here touches files" (`_managed-policy.ts:1-5`). Yet it imports `ChildStatus`, `ManagedAttempt`, `ManagedConfig` and `ManagedPlacement` from `_managed-store.ts`, the `node:fs` adapter (`_managed-store.ts:19-21`). The store only re-exports them from `_managed-protocol.ts` (`_managed-store.ts:41-59`). Pure policy therefore points at an adapter instead of the protocol module that owns the types.
- Verdict: fix
- Evidence: the re-export comment says it exists "so existing importers of the store keep working unchanged" (`_managed-store.ts:41`). It is a compatibility shim, not the owner. `_managed-protocol.ts` imports only `_parse.ts` and `_usage.ts`.
- Searched: docs: the module header only; history: `aa19cd5` (2026-10-09, "Restructure subagents around parsed commands and pure policy") added it; earlier run: 18 November `dependency-direction-21/-22` ("policy imports through filesystem or store adapters") stayed unapplied proposals, not rejections; siblings: `_managed-host.ts`, `_managed.ts` and tests also use the shim, but they are adapters or runtime, so the policy edge is the only domain-to-adapter edge; tests: `subagent-managed-policy.test.ts`
- Proposed change: Point `_managed-policy.ts` (and `test/subagent-managed-policy.test.ts`) at `./_managed-protocol.ts`. Keep the store re-export for its other importers.
- Behavior change: none
- Outcome: pending

### dependency-direction-5: Hashline registry imports the Pi `SessionEntry` type

- Location: `extensions/pi-better-read-edit/src/hashline/registry.ts:1,29-75`; owner `U5-bre-src`
- Finding: The hashline core folder imports an SDK type.
- Verdict: keep
- Evidence: `HashlineRegistry.fromBranch` is the single translation point from Pi session history into `HashlineRecord`s (`registry.ts:60-75`). It narrows `entry.message` from `unknown` itself (`registry.ts:31-46`), so it acts as the anti-corruption layer. The import is type-only, and the other `hashline/*` modules (`apply`, `contract`, `parser`, `recovery`, `render`, `snapshot-store`) import no SDK.
- Searched: docs: none; history: `3530509` (initial hashline tools); siblings: other hashline modules are SDK-free; tests: hashline registry coverage in `hashline-core.test.ts`
- Proposed change: -
- Behavior change: none
- Outcome: closed

### dependency-direction-6: Edit tool imports path resolution from the read artifacts module

- Location: `extensions/pi-better-read-edit/src/edit/tool.ts:50-51`; owner `U5-bre-src`
- Finding: `edit` depends on `read/artifacts.ts` (948 lines, archive and SQLite handling) for `resolveLocalPath`, and on `read/bounded.ts`.
- Verdict: keep
- Evidence: the edge runs one way (`read/*` never imports `edit/*`). The target changes rarely: `artifacts.ts` has 2 commits. The caller uses one documented function contract (`artifacts.ts:63-69`), pinned by `read-artifacts.test.ts:298-299`, and the shared resolution keeps read and edit agreeing on paths.
- Searched: docs: none; history: `3530509` added the edge; siblings: `read/tool.ts:16`, `read/local-text.ts:18` use the same resolver; tests: `read-artifacts.test.ts` resolveLocalPath cases
- Proposed change: -
- Behavior change: none
- Outcome: closed

### dependency-direction-7: `/btwc` decodes verbatim-compaction's private checkpoint layout

- Location: `extensions/pi-btw/src/compact.ts:6-26`; owner `U4-compaction`
- Finding: `pi-btw` hard-codes `pi-verbatim-compaction`'s persisted `details` format: strategy `"verbatim-lines-v1"`, a sha256 `summaryDigest`, 1-based `decisionSummaryLines`, and the `"[verbatim:"` marker. The writer is `pi-verbatim-compaction/src/compactor.ts:177` (type `types.ts:155`). The reader in `compactor.ts:228` also validates line bounds (`isLineNumberArray`), which btw does not. If verbatim-compaction changed its strategy id, digest or line indexing, `/btwc` would have to change too, and it would silently drop or expose lines in the meantime.
- Verdict: out-of-scope
- Evidence: neither package imports the other. The only module both depend on is `@pi-kaush/decision-compaction` (`btw/src/compact.ts:3`, `verbatim-compaction/src/decision-planner.ts:1`, from commit `f9db014` "Share decision-based context selection between /btwc and verbatim compaction"). Giving the reader one owner means exporting it from `packages/decision-compaction`, which `units.md` excludes. `btw/README.md:43` documents the dependency on "indexed conversation lines".
- Searched: docs: `pi-btw/README.md:43`; history: `f9db014`; siblings: `verbatim-compaction/src/compactor.ts:220-231`; tests: `pi-btw/test/compact.test.ts` "reads only indexed conversation text from a verified verbatim checkpoint"
- Proposed change: -
- Behavior change: none
- Outcome: closed

### dependency-direction-8: Intercom restyle reads private `CustomMessageComponent` fields

- Location: `extensions/pi-content-layout/src/intercom-message.ts:286,366`; owner `U1-render`
- Finding: The restyle reads `child._expanded` and `child.message`, both declared `private` in Pi's `CustomMessageComponent` (`node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/components/custom-message.d.ts:9,14`). The public surface offers `setExpanded()` but no getter.
- Verdict: human
- Evidence: the sources conflict. `AGENTS.md:3` says to stay "limited to public Pi APIs". The feature (commit `78c0b10`, "restyle intercom messages in any package order") needs the expanded state of a message that another package renders, and Pi exposes no read path for it. Choosing between dropping order-independence or the expand state, and keeping the private read, changes what users see.
- Searched: docs: `AGENTS.md:3`, `pi-content-layout/README.md` (no mention of private fields); history: `78c0b10`; siblings: `pi-tool-call-markers/README.md:253-259` documents its guarded private adapters; tests: none found pinning `_expanded`
- Proposed change: -
- Behavior change: none
- Outcome: open

### dependency-direction-9: Render packages patch Pi component prototypes

- Location: `extensions/pi-content-layout/src/index.ts:195-217,587-695`, `extensions/pi-tool-call-markers/src/index.ts:2063-2426`, `bash-block.ts:108,190`, `thinking-block-merger.ts:562-735`; owner `U1-render`
- Finding: Both packages depend on the private render and field shapes of `Container`, `ToolExecutionComponent`, `AssistantMessageComponent`, `UserMessageComponent`, `Loader`, `TruncatedText` and `BashExecutionComponent`.
- Verdict: human
- Evidence: the conflict is the same as the 18 November rows `dependency-direction-16`…`-20`, which remain open (`report-review-improve-findings-2026-11-18.md:29`). `AGENTS.md:3` asks for public APIs. `pi-tool-call-markers/README.md:253` says "Pi has no public hook for native tool rows…" and describes guarded, restorable adapters. No new evidence since then.
- Searched: docs: `AGENTS.md:3`, `pi-tool-call-markers/README.md:253-259`; history: earlier run rows; siblings: `container-hooks.ts` in both packages coordinates the shared patch; tests: `pi-tool-call-markers/test/real-renderer.test.ts`, `pi-content-layout/test/interoperability.test.ts`
- Proposed change: -
- Behavior change: none
- Outcome: open

### dependency-direction-10: Inline identifier wraps the editor prototype

- Location: `extensions/pi-inline-identifier/src/core.ts:139-210`; owner `U1-render`
- Finding: The package wraps `Editor.prototype.render`, `setAutocompleteTriggerCharacters` and `CustomEditor.prototype`, which are Pi internals.
- Verdict: keep
- Evidence: `pi-inline-identifier/README.md:72` names the dependency, says why ("Pi … exposes no public inline-slash trigger API"), and states the failure mode ("may require an update; input routing remains independent"). It does not replace the editor, which satisfies `AGENTS.md:4`.
- Searched: docs: README:3,32,72; history: not needed, since the doc settles it; siblings: the content-layout custom editor factory interop named in the README; tests: `pi-content-layout/test/interoperability.test.ts` imports `inline-identifier/src/core.ts`
- Proposed change: -
- Behavior change: none
- Outcome: closed

### dependency-direction-11: Cross-package event-bus contracts

- Location: `extensions/pi-simple-subagents/src/_bounded-runner.ts:574-576`, `extensions/pi-footer-minimal/src/index.ts:622`, `extensions/pi-activity/src/index.ts:43-52`, `extensions/pi-activity/src/tasks.ts:43-58`; owners `U2-subagents`, `U1-render`, `U6-small`
- Finding: Subagents and the footer talk to activity through the `activity:update` and `status:activate` events.
- Verdict: keep
- Evidence: the Pi event bus is the existing port. Neither producer imports the consumer, and the consumer validates the `unknown` payload at the boundary (`tasks.ts:43-58`, `index.ts:44-51`). Payloads carry only `{ id, label | done }` and `{ key }`, with no internal layout. Commits: `2fde027`, `5aa3176`, `7b71625` (2026-12-19).
- Searched: docs: none (pi-activity has no README, so the contract is undocumented; that is a doc gap, not an edge problem); history: listed commits; siblings: `inline-identifier/src/core.ts:427-434` uses the same bus pattern; tests: pi-activity tests
- Proposed change: -
- Behavior change: none
- Outcome: closed

### dependency-direction-12: Test-only cross-package imports

- Location: `extensions/pi-content-layout/test/interoperability.test.ts:21-27`, `extensions/pi-tool-call-markers/test/real-renderer.test.ts:27-28`; owner `U1-render`
- Finding: Tests import sibling packages' `src` modules.
- Verdict: keep
- Evidence: `AGENTS.md:6`: "Add regression tests for … extension interoperability". No source file crosses packages.
- Searched: docs: `AGENTS.md:6`, `units.md` Method; history: not needed; siblings: `pi-welcome-screen/test` imports `@pi-kaush/pi-agent-mode`; tests: the files named
- Proposed change: -
- Behavior change: none
- Outcome: closed

### dependency-direction-13: btw feature-detects `buildSessionProjection`

- Location: `extensions/pi-btw/src/compact.ts:1,29,65`; owner `U4-compaction`
- Finding: btw uses a namespace import to probe for an SDK export.
- Verdict: keep
- Evidence: `buildSessionProjection` is a public export (`node_modules/@earendil-works/pi-coding-agent/dist/index.d.ts:21`). The probe falls back to the unmodified prompt (`compact.ts:65`).
- Searched: docs: SDK index; history: `f9db014`; siblings: none; tests: `pi-btw/test/compact.test.ts`
- Proposed change: -
- Behavior change: none
- Outcome: closed

### dependency-direction-14: Imports of external workspace packages

- Location: `extensions/pi-simple-subagents/src/_profiles.ts:6-11`, `_profile-attempts.ts:6-9`, `subagent.ts:34-39`, `_bounded-runner.ts:18`, `_managed-tool.ts:9`, `extensions/pi-agent-mode/src/index.ts:19`; owners `U2-subagents`, `U3-modes`
- Finding: These modules import `@pi-kaush/pi-model-profiles` and `@pi-kaush/decision-compaction`, which are outside the target.
- Verdict: keep
- Evidence: every import uses the package root (the scan found no subpath or `dist/` imports). They import exported functions and types only, so callers use the published contract. `_profiles.ts` serves as the local adapter for profile loading.
- Searched: docs: `units.md` external imports; history: not needed; siblings: none; tests: subagent profile tests
- Proposed change: -
- Behavior change: none
- Outcome: closed
