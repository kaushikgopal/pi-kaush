# Units: review-improve extensions

- Repository root: `/Users/kg/dev/oss/pi-kaush`
- Normalized target: `extensions` (enabled extensions only; see exclusions)
- Branch: `main`
- Run base: `b76af7f49c0dd76d3972ea3551895bebef298b15`
- Checkpoint HEAD: `b76af7f49c0dd76d3972ea3551895bebef298b15`
- Phase: `repo scouts: 6/6 done; U1-render scouting not started (batch aborted by user reset; relaunch all 14 unit lenses)`
- Unit cap: `all`

## Exclusions

The user limited the target to extensions enabled in `~/.pi/agent/settings.json`
`packages`. These folders are excluded and any finding in them is
`out-of-scope`:

- `extensions/pi-browser`, `extensions/pi-double-paste`, `extensions/pi-firefox`,
  `extensions/pi-model-profiles`, `extensions/pi-response-style` (not enabled)
- `packages/*` (`decision-compaction`, `firefox-agent-core`): outside `extensions`

Source lines count tracked `.ts`, `.mjs`, `.js` files, excluding `test/` folders
and `*.test.*` files.

## Method

Build boundaries (npm workspaces `extensions/*`) yield one package per
extension. No target package imports another in source; the only cross-package
edges inside the target are tests (`pi-content-layout/test/interoperability.test.ts`
imports footer-minimal, inline-identifier, tool-call-markers;
`pi-tool-call-markers/test/real-renderer.test.ts` imports content-layout;
`pi-welcome-screen/test` imports agent-mode). Small packages were merged along
these test edges or shared dependencies.

Size exceptions:

- `U2-subagents` (13,828 lines) exceeds 8,000; `src/` is flat with no subfolder boundary.
- `U6-small` (1,473 lines) is under 2,000; its five packages import no target
  package and no target package imports them, so they are grouped together.
- `U4-compaction` merges `pi-btw` and `pi-verbatim-compaction`, which share the
  `@pi-kaush/decision-compaction` dependency rather than importing each other.
- `pi-better-read-edit` (9,067 lines) is split at its folders: `src` + `scripts`, and `bench`.

External imports (outside target): agent-mode and simple-subagents import
`@pi-kaush/pi-model-profiles`; btw and verbatim-compaction import
`@pi-kaush/decision-compaction`.

No import cycles between units. Order: by commits in the last 12 months, highest first.

## Units

| id | paths | source lines | commits (12 mo) | imports | status |
| --- | --- | --- | --- | --- | --- |
| U1-render | `extensions/pi-tool-call-markers`, `extensions/pi-content-layout`, `extensions/pi-footer-minimal`, `extensions/pi-inline-identifier` | 7,787 | 335 | none | pending: scouts not started |
| U2-subagents | `extensions/pi-simple-subagents` | 13,828 | 57 | none | pending: not started |
| U3-modes | `extensions/pi-agent-mode`, `extensions/pi-welcome-screen` | 2,670 | 50 | none | pending: not started |
| U4-compaction | `extensions/pi-btw`, `extensions/pi-verbatim-compaction` | 5,426 | 44 | none | pending: not started |
| U5-bre-src | `extensions/pi-better-read-edit` excluding `extensions/pi-better-read-edit/bench` | 5,339 | 24 | none | pending: not started |
| U6-small | `extensions/pi-gemini-decisions`, `extensions/pi-activity`, `extensions/pi-working-indicator`, `extensions/pi-intercom-hotkey`, `extensions/pi-reload-hotkey` | 1,473 | 19 | none | pending: not started |
| U7-bre-bench | `extensions/pi-better-read-edit/bench` | 4,068 | 9 | none | pending: not started |

## Unit bases

- U1-render: `b76af7f49c0dd76d3972ea3551895bebef298b15`

## Progress log

- 2026-12-24: repo lenses done (bundle-size, ci-speed, dead-code, dependency-direction, docs-drift, shipped-experiments). U1 scout batch aborted before any ledger was written. `everystate/install`, `cache`, `home`, `tmp` are not committed; reinstall per suite step 8 on resume.
