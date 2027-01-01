# Changelog

## 0.1.13

- Use extension-provided `status:variants` to shorten priority badges instead of guessing Neuralyzer labels.
- Drop main-line details by weight without bringing them back on narrower terminals; round context usage to a whole percent.
- Cache rendered lines and click spans until footer data, width, or theme invalidation changes.

## 0.1.4

- Export the `below-footer:` status prefix as `BELOW_FOOTER_PREFIX`, count session usage incrementally instead of rescanning every entry per render, and treat malformed usage fields as zero instead of failing the render.
- Render `below-footer:` status rows after the main footer and optional stats, with terminal control stripping, width clipping, and ultra-dim styling.

## 0.1.3

- Remove the blank separator row between the active prompt and footer metadata.
- Drop footer-owned working state: no spinner cell, no interval, and Pi's native working row stays visible in the chat output (reverts the footer working-indicator design).
- Prepend one blank separator row above the footer metadata, restoring visual separation from the active prompt surface (supersedes the zero-separator prototype).
- Inset both footer metadata lines two columns from the terminal edges (was one).
- Move the working state into the footer: hide Pi's native working row via `ctx.ui.setWorkingVisible(false)` and animate only Pi's native braille indicator (`⠋`, `⠙`, `⠹`, …) immediately left of the right-aligned model.
- Remove the gateway provider from line 1 and show it only on the optional `/footer-more-stats` line.
- Run a single 80 ms spinner interval only while the agent is active; clear it on `agent_end`, `agent_settled`, footer disposal, and `session_shutdown`, and restore native working visibility on shutdown.
- Make the active spinner the highest-priority footer cell so provider, path, cost, and optional agent status degrade before it.
- Initial package extraction from the private footer extension in the aikado config.

## 0.1.0

- Add minimal footer: cost + context on line 1, model/agent/thinking right-aligned.
- Add `/footer-more-stats` toggle for a second line with token stats, cache-hit %, and a compact 🔌 MCP badge.
- Degrade gracefully on narrow terminals: drop provider prefix, then flatten cwd to basename.
- Read MCP and active-agent statuses from Pi's public status bus; render anything else generically.
