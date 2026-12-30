# Changelog

## Unreleased

- Handle Pi 1.12 extension custom-message `before_agent_start` events in managed
  workers without throwing on the missing `prompt` or falsely claiming pending
  assignments.

- Fall back to the next profile candidate mid-run. When a model turn fails and
  Pi stops retrying it, for example on a usage limit, a child switches its own
  session to the next candidate and continues the task instead of failing.
  Context overflow and aborted runs never fall back.

- Add a `maxRuntimeMs` agent frontmatter key that replaces the configured
  total runtime limit for that agent, so a long-running orchestrator can run
  past the default two hours. `0` disables the limit; the inactivity limit
  still applies.

- Open interactive workers in a column right of the caller in Herdr and Rex.
  The first worker splits right; later workers split below the newest worker.

- Preserve the current intercom pool for managed workers. Report unconfirmed Rex
  exits and cleanup failures without releasing a live worker's slot or launching
  another copy.

- Host interactive workers in Rex: unfocused blocks split below the caller,
  stacked like Herdr panes, focusable from `/subagent`, and closed on stop.
  Bounded children no longer inherit `REX_*` variables and are told not to
  control Rex.
- Replace the public `spawn` action with `interactive`. The default `run` action
  remains background and headless.
- Add a fourth structured yield status, paused: children stop without an answer,
  the work stays retained, and the reason reaches the parent without failing the
  run. Interactive assignments settle as paused; a follow-up send resumes the
  same session.
- Link finished child session files to the parent session so children nest
  under it in Pi's resume tree.
- Add a non-killing status report for interactive assignments: after
  `statusReportAfterMs` (new limits key, default ten minutes, 0 disables) the
  parent receives one still-running ping while the worker keeps working.
- Add the init action: writes a starter agents/bee.md and a minimal profiles.yaml when they are missing, never overwriting existing files.
- Show settled per-worker cost: picker and footer rows carry a trailing
  dollar total when nonzero, and bounded results append a compact usage line.

## 0.2.0

- Document setup requirements (an agent definition and `profiles.yaml`) and
  add usage examples to the README.
- Add opt-in managed workers via `subagent` actions `spawn`, `status`, `list`,
  `send`, `wait`, `stop`, and `resume`; bounded `run` remains the default.
  Managed workers reuse their session, share the bounded concurrency gate, and
  suspend on parent shutdown without replaying interrupted assignments.
- Report terminal managed-worker results to the parent automatically as
  bounded `managed-subagent-result` messages: idle parents start a turn, busy
  parents get a follow-up, and receipts persist in the parent session so reload
  and restart neither repeat nor drop reports. Manual `wait` stays optional.
- Keep spawn IDs and control hints in expanded tool output, hide collapsed
  completion metadata, and guide the parent to present answers without worker
  announcements or task recaps.
- Treat a worker that quits cleanly from its own TUI as exited rather than
  failed; its last result stays collectable.
- Host Herdr workers in unfocused panes split down from the caller, stack later
  workers below earlier ones, and close only extension-owned panes. Keep headless
  Pi RPC fallback and warn before manually opening an RPC worker's live session.
- Resolve subagent profiles and bare model overrides from Pi's refreshed,
  authenticated catalog instead of the parent's `enabledModels`/`--models`
  cycling scope. Delegation may use available models outside that scope.
- Honor agent `profile:` frontmatter with invocation overrides, reject agents
  declaring both `profile` and `model`, and report unavailable candidates
  without crashing parallel calls.
- Use the current `pi` executable when a long-lived parent outlives its Node
  installation; surface subprocess spawn errors instead of silent failures.
- Record a durable intent for every managed report send, including resends,
  so the three-send cap survives restarts.
- Follow `/tree` navigation when reading report receipts; results reported only
  on an abandoned branch may be reported again.
- Log each distinct unexpected error from background report and footer timers
  once instead of swallowing it; stale-context errors after reload stay silent.
- Wait for sibling tasks to settle when a parallel call is aborted, and count
  streaming children as running in parallel progress.
- Reject malformed `tasks[]` and `chain[]` items with explicit errors.
- Say "1 turn" instead of "1 turns" in worker inspection.

## 0.1.1

- Advertise user agents discovered at extension load in the model-facing tool
  guidance, distinguish agent behavior from profile compute, and treat agent/profile
  names as order-independent in natural-language requests.
- Fix a runtime crash on every subagent execution: the host Pi's extension
  context does not expose `scopedModels`, so delegation now falls back to all
  models available to the session.

## 0.1.0

- Initial package release, migrated from the user-local subagent extension:
  subprocess-isolated single/parallel/chain delegation, bounded recursion and
  concurrency, subtree lifecycle cleanup, child execution watchdogs, private
  transcript artifacts, structured `yield`, execution profiles from the shared
  machine-local `profiles.yaml` (reloaded on change), model resolution with
  profiles, and resumable child sessions with resume hints.
