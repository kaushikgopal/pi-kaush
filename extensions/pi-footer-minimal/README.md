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

The footer drops the least important detail first, one step at a time, until the line fits. Narrowing never brings a detail back. The model and context percentage stay longest.

Details drop in this order:

1. Thinking level shortens: `high` → `hi`
2. Provider
3. Full path shortens to the folder
4. Cost
5. Dots tighten: `•` → `• `
6. Session name
7. Branch
8. Badges and the agent shorten to icons: `🛡️ On` → `🛡️✓`, `🧠 reviewer` → `🧠`
9. Context window: `45%/262k` → `45%`
10. Model shortens: `GPT-6.2 Sol` → `6.2 Sol`
11. Folder
12. Other badges
13. Agent icon
14. Model shortens to its family: `Sol`
15. Thinking level
16. Neuralyzer
17. Context percentage

Here’s one footer at different widths. Exact cutoffs depend on the labels.

| Columns | Left side                                    | Right side                                                      | What changed         |
| ------: | -------------------------------------------- | --------------------------------------------------------------- | -------------------- |
|     140 | `/workspace/project (main) $0.55 • 45%/262k` | `🛡️ On • ● 2 • 🧠 reviewer • OpenAI Codex • GPT-6.2 Sol • high` | Everything fits      |
|     108 | `/workspace/project (main) $0.55 • 45%/262k` | `🛡️ On • ● 2 • 🧠 reviewer • OpenAI Codex • GPT-6.2 Sol • hi`   | Thinking shortens    |
|     106 | `/workspace/project (main) $0.55 • 45%/262k` | `🛡️ On • ● 2 • 🧠 reviewer • GPT-6.2 Sol • hi`                  | Provider drops       |
|      91 | `project (main) $0.55 • 45%/262k`            | `🛡️ On • ● 2 • 🧠 reviewer • GPT-6.2 Sol • hi`                  | Path shortens        |
|      80 | `project (main) 45%/262k`                    | `🛡️ On • ● 2 • 🧠 reviewer • GPT-6.2 Sol • hi`                  | Cost drops           |
|      72 | `project (main) 45%/262k`                    | `🛡️ On• ● 2• 🧠 reviewer• GPT-6.2 Sol• hi`                      | Dots tighten         |
|      68 | `project 45%/262k`                           | `🛡️ On• ● 2• 🧠 reviewer• GPT-6.2 Sol• hi`                      | Branch drops         |
|      59 | `project 45%/262k`                           | `🛡️✓• ● 2• 🧠• GPT-6.2 Sol• hi`                                 | Badges become icons  |
|      50 | `project 45%`                                | `🛡️✓• ● 2• 🧠• GPT-6.2 Sol• hi`                                 | Context window drops |
|      45 | `project 45%`                                | `🛡️✓• ● 2• 🧠• 6.2 Sol• hi`                                     | Model shortens       |
|      41 | `45%`                                        | `🛡️✓• ● 2• 🧠• 6.2 Sol• hi`                                     | Folder drops         |
|      33 | `45%`                                        | `🛡️✓• 🧠• 6.2 Sol• hi`                                          | Other badge drops    |
|      28 | `45%`                                        | `🛡️✓• 6.2 Sol• hi`                                              | Agent drops          |
|      24 | `45%`                                        | `🛡️✓• Sol• hi`                                                  | Model shows family   |
|      20 | `45%`                                        | `🛡️✓• Sol`                                                      | Thinking drops       |
|      16 | `45%`                                        | `Sol`                                                           | Neuralyzer drops     |
|      11 | —                                            | `Sol`                                                           | Context drops        |

The provider label comes from Pi, such as `OpenAI Codex`, `Anthropic`, or `Google`. GPT, Claude, and Gemini names shorten to their version and family, then to the family alone:

| Full name                     | Shorter     | Shortest |
| ----------------------------- | ----------- | -------- |
| `GPT-6.2 Sol`                 | `6.2 Sol`   | `Sol`    |
| `Claude Opus 5.5`             | `Opus 5.5`  | `Opus`   |
| `Gemini 4 Neon`               | `4 Neon`    | `Neon`   |
| `Anthropic: Claude Haiku 5.5` | `Haiku 5.5` | `Haiku`  |

Other names, such as `Llama 4 Maverick`, stay whole and clip with `…` only when nothing else fits.

To retune the order, change the weights in the `DROP` table at the top of `src/index.ts`. Lower weights drop first.

A priority badge can offer shorter forms by emitting `status:variants` with `{ key, text, variants }`. `text` must match the badge's current status exactly, and `variants` run from widest to narrowest. The footer ignores variants for outdated text.

Thinking labels keep their colors in either form. The short labels are `off`, `min`, `low`, `med`, `hi`, `xhi`, and `max`. Context usage rounds to a whole percentage but changes color at the original 60% and 80% thresholds.

### More stats on demand

Run `/footer-more-stats [on|off|toggle]` for a second row with cumulative token counts, cache hit rate, and extension statuses such as MCP. If you have multiple providers, this row also shows the current provider when it doesn't fit on the main row. It's off by default:

```text
  /workspace/project (main) $0.55 • 45%/262k                 OpenAI Codex • GPT-6.2 Sol • high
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
