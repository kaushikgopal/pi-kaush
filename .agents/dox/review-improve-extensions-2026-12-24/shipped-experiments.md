# shipped-experiments

Question: Which feature flags, rollout checks, or experiment arms are already shipped or retired and can be inlined to remove dead branches?
Examined: Every `process.env` read in enabled extensions (src, scripts, bench), plus the text `experiment|feature flag|rollout|kill switch|EXPERIMENTAL|legacy|deprecated|_ENABLED|_DISABLE|USE_`, `registerFlag|getFlag`, and boolean constants. No remote flag SDK and no flag registry exist. The only config files are the verbatim-compaction settings (`src/settings.ts` defaults, user `~/.pi/agent/settings.json` `verbatimCompaction`) and the READMEs. Detect found 8 flag candidates, all judged: tool-call-markers `THINKING_RAIL` (thinking-rail.ts:8), `THOUGHT_COLOR` `mdheading` and `inherit` arms (thinking-block-merger.ts:26), `COLLAPSE_PARALLEL` (index.ts:67), `PI_ALWAYS_EXPANDED_TOOL_CALL_MARKERS` (index.ts:68), and `CODEMODE` (index.ts:70); verbatim-compaction `SPECULATION_ENABLED` and `ENABLED`/`PROTECTED_CONTEXT_ENABLED`/`RECALL_ENABLED` (settings.ts:217-244). Some matches are not flags and got no rows. Host and session detection: btw `REX_*`, `HERDR_*`, and `PI_INTERCOM_SCOPE_ID` (src/index.ts:143-544), and intercom-hotkey `PI_INTERCOM_SESSION_ID`. The subagents child protocol: `PI_MANAGED_SUBAGENT_*` and `PI_SUBAGENT_*` (_managed-protocol.ts:20-34, _delegation.ts:179-248). Secrets: gemini-decisions `GEMINI_API_KEY`. Numeric tuning: the verbatim-compaction ratio, token, and timeout settings. Test-only env: bench `FAKE_PI_*`. Compatibility shims are migrations, not flags, so this lens does not judge them: agent-mode `LEGACY_ACTIVE_AGENT_STATE_TYPE`, better-read-edit legacy `script` input, tool-call-markers `LEGACY_PRESENTATION_PATCHED`, subagents `LEGACY_WAIT_HEADER` and `legacyRunStatus`, and welcome-screen `vendoredExtensions` (`@deprecated`). Excluded packages (pi-response-style, pi-browser, and others) are skipped per units.md. The 2026-11-18 ledgers have no flag rows.

### shipped-experiments-1: Thinking-rail experiment

- Location: `extensions/pi-tool-call-markers/src/thinking-rail.ts:8`; owner `U1-render`
- Finding: `PI_TOOL_CALL_MARKERS_THINKING_RAIL=1` turns on an opt-in experiment. Settled thinking reads `* thought` and joins the tool-row group (thinking-block-merger.ts:133, index.ts:128,1749,1857,2212). It is off by default.
- Verdict: keep
- Evidence: The experiment is new and still active. Commit c360adb (2026-12-15) added it, six days before the run base. It first shipped in 0.3.35. CHANGELOG `Unreleased` says "Off by default", and README:172-184 and 225-232 document it as an opt-in. It was not rolled out, and nothing marks it retired.
- Searched: docs: README Configuration, CHANGELOG Unreleased; history: c360adb; siblings: the other env options in index.ts:67-70; tests: `thinking-rail.test.ts` "thinking-rail experiment" (3 tests)
- Proposed change: -
- Behavior change: none
- Outcome: closed

### shipped-experiments-2: `PI_TOOL_CALL_MARKERS_THOUGHT_COLOR=mdheading` arm

- Location: `extensions/pi-tool-call-markers/src/thinking-block-merger.ts:27`; owner `U1-render`
- Finding: `mdheading` was the default label color until 07c8d9b (2026-09-02) moved the default to `level`. The arm is still accepted at lines 32 and 117-120. The code comment at lines 22-23 calls the env var a way to compare "variants ... without republishing", and CHANGELOG:225 calls the values "experiment values". That makes `mdheading` a losing arm that nobody has removed.
- Verdict: human
- Evidence: The sources disagree on whether `mdheading` is supported. CHANGELOG:216 lists `mdheading` as a valid value. README:186 documents only `inherit`, calling it "the opt-out", and never mentioned `mdheading` (`git log -S mdheading -- README.md` is empty). Every npm release from v0.2.10 through v0.3.35 contains the arm, so a published user may have set it. The repo cannot show whether anyone uses it. Removing it changes what those users see, because the label would fall back to `level`/muted.
- Searched: docs: README:186, CHANGELOG:161-169,216-218,225-226; history: d4b7c47/e767629/4a73d50 (2026-08-22, mdheading becomes the default), 07c8d9b (default changes to level); siblings: the `inherit` arm (row 3); tests: `thinking-block-merger.test.ts` "passes through the theme-resolved sequence on indexed terminals" (L449) uses `mdheading` to test indexed-color pass-through
- Proposed change: -
- Behavior change: if retired, users who set `=mdheading` get the default `level` tint and the muted settled label. Before removing the arm, the L449 test would need another token to cover indexed-terminal pass-through.
- Outcome: open

### shipped-experiments-3: `PI_TOOL_CALL_MARKERS_THOUGHT_COLOR=inherit` arm

- Location: `extensions/pi-tool-call-markers/src/thinking-block-merger.ts:80`; owner `U1-render`
- Finding: `inherit` keeps Pi's native italic `thinkingText` styling.
- Verdict: keep
- Evidence: This is the documented user opt-out, not an experiment arm. README:186 says "`PI_TOOL_CALL_MARKERS_THOUGHT_COLOR=inherit` is the opt-out", and CHANGELOG:168 says it "remains the only opt-out".
- Searched: docs: README:186, CHANGELOG:168; history: 07c8d9b; siblings: row 2; tests: `thinking-block-merger.test.ts` "keeps native italic styling only for the inherit variant"
- Proposed change: -
- Behavior change: none
- Outcome: closed

### shipped-experiments-4: `PI_TOOL_CALL_MARKERS_COLLAPSE_PARALLEL`

- Location: `extensions/pi-tool-call-markers/src/index.ts:67`; owner `U1-render`
- Finding: Defaults to true (index.ts:2207). Setting `0` keeps same-message calls as individual rows.
- Verdict: keep
- Evidence: This is a documented user preference, not an experiment. README:198-205 gives it as a Configuration option, and CHANGELOG:250 says "enabled by default, to optionally keep same-assistant-message calls individual". Both arms remain reachable on purpose.
- Searched: docs: README Configuration, CHANGELOG:250; history: 3e7636b (2026-08-11); siblings: other index.ts env options; tests: `index.test.ts` env setup at L196-276 covers both values
- Proposed change: -
- Behavior change: none
- Outcome: closed

### shipped-experiments-5: `PI_ALWAYS_EXPANDED_TOOL_CALL_MARKERS`

- Location: `extensions/pi-tool-call-markers/src/index.ts:68`; owner `U1-render`
- Finding: A comma-separated list of tool names that always render expanded (index.ts:2208). It is empty by default.
- Verdict: keep
- Evidence: This is a documented user preference with a list value, not a rollout. See README:207-214 and commit 477d8de.
- Searched: docs: README:207-214; history: 477d8de (2026-09-23); siblings: row 4; tests: `index.test.ts` L1325-1346, `real-renderer.test.ts` L1853-1881
- Proposed change: -
- Behavior change: none
- Outcome: closed

### shipped-experiments-6: `PI_TOOL_CALL_MARKERS_CODEMODE=lines`

- Location: `extensions/pi-tool-call-markers/src/index.ts:70`; owner `U1-render`
- Finding: Sets the starting view for codemode rows (index.ts:2210). The default is one line, and `lines` starts in the call-lines view.
- Verdict: keep
- Evidence: This is a recent, documented user preference. See README:216-223, CHANGELOG Unreleased:25-26, and commit 3ad6aa0 (2026-12-15). Clicking still moves between views either way.
- Searched: docs: README:216-223, CHANGELOG:22-26; history: 3ad6aa0; siblings: row 4; tests: `index.test.ts` L257-273 env setup
- Proposed change: -
- Behavior change: none
- Outcome: closed

### shipped-experiments-7: Verbatim-compaction speculative planning

- Location: `extensions/pi-verbatim-compaction/src/settings.ts:29`; owner `U4-compaction`
- Finding: `speculation.enabled` defaults to false. It can be overridden through the settings file or `PI_VERBATIM_COMPACTION_SPECULATION_ENABLED` (settings.ts:243-244).
- Verdict: keep
- Evidence: This is a deliberate opt-in with a stated cost, not an abandoned arm. README:350 says "Speculative planning is implemented but disabled by default" and explains the trade-off of extra planner calls. Tests exercise both arms, and nothing in the repo marks it rolled out or retired.
- Searched: docs: README:338-350; history: 81196b1, 5b4d5e8, 8017eff (2026-08); siblings: row 8; tests: `runtime.bun.ts` L561-682 (enabled), `pi-smoke.bun.ts` L29 (disabled)
- Proposed change: -
- Behavior change: none
- Outcome: closed

### shipped-experiments-8: Verbatim-compaction `ENABLED`, `PROTECTED_CONTEXT_ENABLED`, `RECALL_ENABLED`

- Location: `extensions/pi-verbatim-compaction/src/settings.ts:217`; owner `U4-compaction`
- Finding: Three boolean settings default to true (settings.ts:20,27-28). Environment variables can override them (settings.ts:217,236-237).
- Verdict: keep
- Evidence: These are documented user settings and work as an operational kill switch for the whole extension. README:338-349 lists them under "Environment variables override file settings". The settings file can set them too, so the repo cannot show that they are constant in every environment.
- Searched: docs: README:338-349; history: 81196b1; siblings: row 7; tests: `runtime.bun.ts` L560 (`ENABLED=false`), L1128; `pi-smoke.bun.ts` L25
- Proposed change: -
- Behavior change: none
- Outcome: closed
