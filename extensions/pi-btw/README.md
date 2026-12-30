# @pi-kaush/pi-btw

Use `/btw` to fork the current conversation or `/btwc` to start fresh with relevant excerpts.

When Neuralyzer is on, locked or registered but unavailable, both commands stop before checking relevance or opening a side session. Pi cannot verify the child’s protection before sharing the conversation or replacing the parent. With Neuralyzer off or absent, the behavior below applies. If Neuralyzer turns on while a hostless side session opens, the question is withheld. Pi may already have copied the conversation into the new local session by then.

The extension opens a side session in this order: Herdr, Rex, then Pi's fork fallback. Herdr and Rex open a parallel Pi session in a right-hand pane or block. Without either host, Pi switches to the fork in the current terminal; the original remains saved and can be reopened with Pi's built-in `/resume` command.

Neither command runs a background service. Both pass the current Intercom scope to hosted sessions without requiring pi-intercom.

### Install

```fish
pi install npm:@pi-kaush/pi-btw
```

Restart Pi or run `/reload`.

## Local development

```fish
npm run build --workspace @pi-kaush/decision-compaction
pi -e ./extensions/pi-btw/src/index.ts
```

## Use

```text
/btw investigate the failing integration test
/btw --ro --model openai-codex/gpt-6-luna check why the cache missed
/btwc Why did we abandon the original cache design?
```

Optional leading flags (hosted Herdr/Rex sessions only; use `--` to end flag parsing):

- `--ro` / `--read-only`: launches Pi with `--exclude-tools edit,write,bash,subagent`.
- `--model <spec>` (or `--model=<spec>`): launches Pi with `--model <spec>`.

### Start fresh with `/btwc`

`/btwc` uses the same hosts and flags as `/btw`, but never forks or resumes the parent. It sends the new question with selected quotes as the first prompt. Without a host, it switches to a new session. Use `/resume` to return.

If `@pi-kaush/pi-gemini-decisions` is loaded, `/btwc` sends the question and up to 256 excerpts (96 KiB of quoted text) to Google for one relevance check. This may incur charges. It uses `google-decisions/gemini-decision-2`, never OpenRouter. `--model` selects the answering model only.

Pi installs `@pi-kaush/decision-compaction` automatically. For verbatim checkpoints, `/btwc` uses only indexed conversation lines. It skips older checkpoints without that index.

Candidates come from the active branch’s visible user and assistant text and existing summaries, not tool calls, tool results, images or thinking. For large histories, matching words and recency determine which lines fit. If Gemini is unavailable or takes longer than three seconds, Pi matches words locally. The child receives up to 6,000 bytes of quoted excerpts in conversation order, or just the question if nothing matches. Hosted prompts including excerpts can appear in process arguments.

### Inside Herdr

When `HERDR_ENV` is 1, the extension opens an unfocused right-hand pane and submits the question through Herdr. This path takes priority when both Herdr and Rex are available.

If the parent is already responding, `/btw` snapshots the last completed response and starts the side session immediately. It does not wait for the parent to settle.

### Inside Rex

When Herdr is not active, `/btw` uses Rex if `REX_BLOCK` is set and the `rex` command is executable. It opens a right-hand split beside the current pane without moving focus. If `REX_SESSION` is missing or blank, Rex locates the session by its block ID.

If the parent is already responding, `/btw` uses the same last-completed-response snapshot as the Herdr path.

Run `/btw` again from either host session to create another side fork. Nested or repeated side sessions are allowed.

### Without Herdr or Rex

The extension uses Pi's public fork API to clone the current active branch, switches the current process to that new session, and submits the question. The original session is saved but dormant rather than running in the background.

Use Pi's built-in `/resume` picker to switch back to the original or move among later forks. Repeated `/btw` calls create a chain of independent saved sessions.

## Constraints

- `/btw` requires a non-empty question and an interactive Pi session.
- Herdr and Rex can run while the parent is responding. The side session starts from the checkpoint before the active parent run, so it never includes a partial response or incomplete tool call.
- `/btw` requires at least one completed response. It is rejected in a brand-new session because there is no useful conversation checkpoint to fork.
- Without Herdr or Rex, the current agent must be idle and the conversation must contain an entry to fork.
- Herdr and Rex sessions share the same working directory and files. Simultaneous edits can conflict.
- Short single-line questions and the scope value may be briefly visible in local process arguments. In Rex, prompts longer than 4,096 characters or containing newlines are passed via a `0600` temp file that the child shell removes before `exec`ing Pi. Herdr passes the scope with `--env`; Rex passes it with `env`. A pool is not a security boundary.
- A Herdr pane or Rex block is retained after startup failure so its terminal can be inspected.
- Herdr receives the current trimmed scope through `herdr pane split --env`, including an empty value for the default pool. Rex receives the parent scope in the child environment or clears it when unscoped. The Rex CLI inherits Pi's process environment; a new Rex block uses the Rex server's login-shell environment. The extension explicitly sets selected Pi settings and the intercom pool, not credential variables.

## How `/btw` forks

The Herdr and Rex paths use Pi's public session APIs:

1. Record the current leaf before each parent agent run.
2. If the parent is busy, create a branched session through that pre-run leaf. Otherwise, let Pi fork the settled session.
3. Open an unfocused right-hand pane or block. Herdr receives the trimmed `PI_INTERCOM_SCOPE_ID` through `--env` at each split, including an empty value for the default pool. Rex reads the parent value at each launch and clears it when the parent is unscoped.
4. Start Pi and submit the question.

The hostless path delegates to `ExtensionCommandContext.fork` with position at, then sends the question through the fresh replacement-session context. It follows Pi's session replacement lifecycle and never reuses stale session objects.

No session JSON is copied or interpreted by the extension. Communication and handoff concerns remain outside it; `pi-intercom` can coordinate concurrently live Herdr or Rex sessions independently.

## Development

From the repository root:

```sh
npm ci --ignore-scripts
npm run check
```

Inspect the publish payload:

```sh
npm pack --workspace @pi-kaush/pi-btw --dry-run
```

## License

MIT
