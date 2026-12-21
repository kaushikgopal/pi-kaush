# @pi-kaush/pi-footer-minimal

A [Pi](https://pi.dev) footer that shows project details when they fit and keeps your model and thinking level visible as the terminal narrows. Token stats stay hidden until you ask for them.

### Install

```fish
pi install npm:@pi-kaush/pi-footer-minimal
```

Restart Pi or run `/reload`.

## What it shows

The footer starts just below the prompt, with no blank row. It shows the project, branch, session name, cost, and context usage on the left when available. On the right, it shows priority badges, the active agent, and the model with its thinking level. Pi's native working indicator stays in the chat.

### As the terminal narrows

Here’s the same footer at different widths, with an active `reviewer` agent and a `2 workers` priority badge. The widths are examples: longer labels can make a field disappear sooner.

| Columns | Left side                                      | Right side                            | What changed                                         |
| ------: | ---------------------------------------------- | ------------------------------------- | ---------------------------------------------------- |
|     100 | `/workspace/project (main) $0.55 • 44.6%/262k` | `2 workers • reviewer • 6.2 sol • hi` | Everything fits                                      |
|      74 | `project (main) $0.55 • 44.6%/262k`            | `2 workers • reviewer • 6.2 sol • hi` | Full path becomes the folder name                    |
|      68 | `project (main) 44.6%/262k`                    | `2 workers • reviewer • 6.2 sol • hi` | Cost drops                                           |
|      62 | `project (main) 44.6%/262k`                    | `2 workers • 6.2 sol • hi`            | Active agent drops                                   |
|      54 | `project 44.6%/262k`                           | `2 workers • 6.2 sol • hi`            | Branch drops                                         |
|      40 | `project`                                      | `2 workers• 6.2 sol• hi`              | Compact layout removes the space before each dot     |
|      34 | —                                              | `2 workers• 6.2 sol• hi`              | Folder no longer fits beside the badge               |
|      25 | `project`                                      | `6.2 sol• hi`                         | Badge no longer fits, so the folder fits again       |
|      19 | —                                              | `6.2 sol• hi`                         | Only the model and thinking level fit                |
|      14 | —                                              | `sol• hi`                             | Model version drops; nickname and thinking level fit |
|      10 | —                                              | `sol`                                 | Thinking level drops to keep the whole nickname      |

At 40 columns or fewer, the left side shows at most the folder name. Priority badges appear only when they fit beside the model and thinking level. At the smallest widths, the footer drops the thinking label rather than cutting it in half.

`GPT-6.2 Sol` becomes `6.2 sol` when it fits and `sol` when it doesn't. Claude and Gemini already drop the version for recognized nicknames: `Claude Opus 5.5` shows as `opus`, and `Gemini 4 Neon` shows as `neon`. Thinking labels keep their colors: `off`, `min`, `low`, `med`, `hi`, `xhi`, and `max`. Context usage changes color at 60% and 80%.

### More stats on demand

Run `/footer-more-stats [on|off|toggle]` for a second row with cumulative token counts, cache hit rate, the provider when more than one is available, and extension statuses such as MCP. It's off by default:

```text
  ~/dev/per/aikado (master) $0.55 • 44.6%/262k                    6.2 sol • hi
  ↑228k ↓72k ¢99.6% • (provider) • 🔌 2/3
```

Statuses with a `below-footer:` key appear on their own dim rows whether or not stats are on. Keys sort alphabetically. The footer splits values on newlines, strips terminal controls, and clips long lines to the terminal width. The extension exports the prefix as `BELOW_FOOTER_PREFIX`.

## Why

Pi's native footer already shows token stats; this footer rearranges them to prioritize cost and context at a glance, moves the token detail behind a toggle, and keeps the window clean. It uses only Pi's public extension APIs (`ctx.ui.setFooter`, `footerData`, `ctx.sessionManager`, `ctx.getContextUsage`) and reads other extensions' statuses (MCP badge, active agent) from Pi's status bus — nothing is imported from other packages.

## Local development

```fish
pi -e ./extensions/pi-footer-minimal/src/index.ts
```

## Use

- `/footer-more-stats` — show or hide the second line (`on`/`off`/`toggle`).
- The MCP badge parses whatever `pi-mcp-adapter` emits (`🔌 2`, `🔌 2/3`, …) and renders compactly.

## Compatibility

Requires Pi 0.80.6 or newer. Replaces the footer (like any `ctx.ui.setFooter` extension), so running two footer extensions at once means the last one wins. The MCP badge and active-agent marker only appear when the extensions that publish those statuses are loaded; everything degrades gracefully without them.

## Security and performance

The published package contains readable TypeScript and has:

- no runtime dependencies;
- no install scripts;
- no direct filesystem or network access, subprocesses, or model invocation; it reads `HOME` or `USERPROFILE` to shorten displayed paths, plus session, model, and status data Pi exposes;
- no telemetry.

## Development

From the repository root:

```bash
npm ci --ignore-scripts
npm run check
```

Inspect the exact publish payload:

```bash
npm pack --workspace @pi-kaush/pi-footer-minimal --dry-run
```

## License

MIT
