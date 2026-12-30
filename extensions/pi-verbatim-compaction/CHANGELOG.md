# Changelog

## Unreleased

- When `pi-neuralyzer` is on, locked or unable to confirm its state, send planner input only after Neuralyzer scrubs it, and only to the listed planner; otherwise cancel compaction with a warning. Native compaction never runs in that case, because it bypasses Neuralyzer. Requires `@pi-kaush/pi-neuralyzer` 0.2.4.
- **Breaking:** Choose the planner model from the `extensions.pi-verbatim-compaction` entry in `~/.pi/agent/profiles.yaml`. `verbatimCompaction.planner.model` and `PI_VERBATIM_COMPACTION_PLANNER_MODEL` are no longer read. Without a usable entry, the planner uses the current model.
- Share decision-based selection with `/btwc`. Limit classifier input to eligible conversation excerpts, reject uncertain deletions and index retained text for later checkpoints.
- Prefer a constrained deletion-plan tool for strict-tool-capable OpenAI Responses models, retain strict text compatibility elsewhere, and recover only complete ranges inside recognized wrappers.
- Add bounded response-shape diagnostics and parse-mode metadata without persisting planner or transcript content.
- Enforce host-side response bounds and an 80% heuristic planner-context quality gate before parsing.
- Document global dedicated-planner selection while keeping `current` as the provider-neutral default.
- Start opt-in prefix-safe preparation automatically for high-context session startup and agent-turn lifecycle points.
- Collapse exact duplicate planner ranges at their first rank instead of discarding an otherwise usable plan, while retaining the raw range-count limit and all other validation.
- Show the bounded planner failure message in an expanded (Ctrl+O) compaction card, with a short ellipsis-trimmed snippet when collapsed and terminal control characters neutralized.
- Recover constrained tool plans by discarding isolated invalid or out-of-bounds records only when the remaining valid ranges still satisfy host retention and protection checks.
- Persist bounded accepted, discarded, invalid, out-of-bounds, duplicate, and first-discarded record diagnostics without storing planner content or raw arguments.

## 0.1.0

- Add provider-neutral verbatim-line compaction with strict planner ranges and deterministic reconstruction.
- Add token-aware retention, digest-bound repeated-compaction provenance, trusted protected context, and reserved-delimiter quoting.
- Add bounded lexical recall, planner usage diagnostics, fail-open deadlines, and conservative opt-in speculative planning.
- Add privacy handling for excluded bash history and SDK persistence/resume coverage.
