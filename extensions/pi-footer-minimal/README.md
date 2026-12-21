# @pi-kaush/pi-footer-minimal

A [Pi](https://pi.dev) footer that shows project details when they fit and keeps your model and thinking level visible as the terminal narrows. Token stats stay hidden until you ask for them.

### Install

```fish
pi install npm:@pi-kaush/pi-footer-minimal
```

Restart Pi or run `/reload`.

## What it shows

The footer starts just below the prompt, with no blank row. It shows the project, branch, session name, cost, and context usage on the left when available. On the right, it shows priority badges, the active agent, the provider, and the model with its thinking level. Pi's native working indicator stays in the chat.

### As the terminal narrows

Each step hides one detail, most expendable first. The right side starts with the provider, the full model name, and the full thinking level. As space shrinks, the thinking level shortens and the provider drops. The left side then gives up its path, cost, and branch, and the active agent drops before the model name is shortened. At the smallest widths, only the model's family name remains.

This works for any provider. The provider label comes from Pi, so it reads `OpenAI Codex`, `Anthropic`, `Google`, or `OpenRouter`. GPT, Claude, and Gemini model names shorten to their version and family, then to the family alone:

| Full name                     | Shorter     | Shortest |
| ----------------------------- | ----------- | -------- |
| `GPT-6.2 Sol`                 | `6.2 Sol`   | `Sol`    |
| `Claude Opus 5.5`             | `Opus 5.5`  | `Opus`   |
| `Gemini 4 Neon`               | `4 Neon`    | `Neon`   |
| `Anthropic: Claude Haiku 5.5` | `Haiku 5.5` | `Haiku`  |

Other names, such as `Llama 4 Maverick`, stay whole and clip with `…` only when nothing else fits.

Here’s one footer at different terminal widths. Exact cutoffs depend on the labels.

| Columns | Left side                                      | Right side                                                 | What changed                                                                        |
| ------: | ---------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------- |
|     106 | `/workspace/project (main) $0.55 • 44.6%/262k` | `2 workers • reviewer • OpenAI Codex • GPT-6.2 Sol • high` | Everything fits                                                                     |
|     105 | `/workspace/project (main) $0.55 • 44.6%/262k` | `2 workers • reviewer • OpenAI Codex • GPT-6.2 Sol • hi`   | Thinking level shortens                                                             |
|     103 | `/workspace/project (main) $0.55 • 44.6%/262k` | `2 workers • reviewer • GPT-6.2 Sol • hi`                  | Provider drops                                                                      |
|      88 | `project (main) $0.55 • 44.6%/262k`            | `2 workers • reviewer • GPT-6.2 Sol • hi`                  | Full path becomes the folder name                                                   |
|      77 | `project (main) 44.6%/262k`                    | `2 workers • reviewer • GPT-6.2 Sol • hi`                  | Cost drops                                                                          |
|      69 | `project (main) 44.6%/262k`                    | `2 workers • GPT-6.2 Sol • hi`                             | Active agent drops                                                                  |
|      58 | `project 44.6%/262k`                           | `2 workers • GPT-6.2 Sol • hi`                             | Branch drops                                                                        |
|      51 | `project 44.6%/262k`                           | `2 workers • 6.2 Sol • hi`                                 | Model name shortens                                                                 |
|      40 | `project`                                      | `2 workers• GPT-6.2 Sol• hi`                               | Compact layout keeps only the folder on the left, so the full model name fits again |
|      38 | `project`                                      | `2 workers• 6.2 Sol• hi`                                   | Model name shortens                                                                 |
|      34 | —                                              | `2 workers• 6.2 Sol• hi`                                   | Folder drops                                                                        |
|      25 | `project`                                      | `6.2 Sol• hi`                                              | Badge drops; folder fits again                                                      |
|      23 | —                                              | `6.2 Sol• hi`                                              | Folder drops                                                                        |
|      14 | —                                              | `Sol• hi`                                                  | Only the family name and thinking level fit                                         |
|      10 | —                                              | `Sol`                                                      | Thinking level drops to keep the whole family name                                  |

On the right, the footer puts one space on each side of a middle dot. At 40 columns or fewer, it keeps only the space after the dot.

Thinking labels keep their colors in either form. The short labels are `off`, `min`, `low`, `med`, `hi`, `xhi`, and `max`. Context usage changes color at 60% and 80%.

### More stats on demand

Run `/footer-more-stats [on|off|toggle]` for a second row with cumulative token counts, cache hit rate, and extension statuses such as MCP. If you have multiple providers, this row also shows the current provider when it doesn't fit on the main row. It's off by default:

```text
  /workspace/project (main) $0.55 • 44.6%/262k               OpenAI Codex • GPT-6.2 Sol • high
  ↑228k ↓72k ¢99.6% • 🔌 2/3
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
