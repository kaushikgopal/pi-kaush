# pi-kaush

Small, composable extensions for the [Pi coding agent](https://pi.dev).

## Packages

| Package                                                                   | Description                                                                                              |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| [`@pi-kaush/pi-agent-mode`](./extensions/pi-agent-mode)                   | Activate a configured Pi agent as a persistent mode in the current session.                              |
| [`@pi-kaush/pi-model-profiles`](./extensions/pi-model-profiles)           | Shared machine-local model profiles (ordered model candidates with thinking levels) for Pi extensions.   |
| [`@pi-kaush/pi-better-read-edit`](./extensions/pi-better-read-edit)       | Pair tagged local reads with strict, context-efficient hashline edits.                                   |
| [`@pi-kaush/pi-double-paste`](./extensions/pi-double-paste)               | Paste the same large block twice to expand Pi's paste markers into editable text.                        |
| [`@pi-kaush/pi-reload-hotkey`](./extensions/pi-reload-hotkey)             | Reload Pi with Ctrl+Shift+R.                                                                             |
| [`@pi-kaush/pi-intercom-hotkey`](./extensions/pi-intercom-hotkey)         | Copy the current pi-intercom session ID with Ctrl+Shift+I.                                               |
| [`@pi-kaush/pi-inline-identifier`](./extensions/pi-inline-identifier)     | Highlight and route inline Pi skill, agent, and prompt-template references.                              |
| [`@pi-kaush/pi-verbatim-compaction`](./extensions/pi-verbatim-compaction) | Provider-neutral compaction that lets a model rank deletions, then preserves surviving history verbatim. |
| [`@pi-kaush/pi-btw`](./extensions/pi-btw)                                 | Ask a question in a Herdr side fork or switch to a local session fork.                                   |
| [`@pi-kaush/pi-tool-call-markers`](./extensions/pi-tool-call-markers)     | Show unboxed tool groups, subagent plans, and live/final thinking markers.                               |
| [`@pi-kaush/pi-welcome-screen`](./extensions/pi-welcome-screen)           | Show a responsive startup header with Pi's loaded resources.                                             |
| [`@pi-kaush/pi-content-layout`](./extensions/pi-content-layout)           | Inset the conversation; use a full-width dark editor and a compact submitted-prompt shell.               |
| [`@pi-kaush/pi-footer-minimal`](./extensions/pi-footer-minimal)           | Show cost/context in an inset footer.                                                                    |
| [`@pi-kaush/pi-gemini-decisions`](./extensions/pi-gemini-decisions)       | Classify text and media with Gemini Decisions.                                                           |

Packages are independently versioned. Runtime source is readable TypeScript, and packages avoid runtime dependencies where practical.

### Firefox (prepared for initial publication)

[`@pi-kaush/pi-firefox`](./extensions/pi-firefox) provides 16 native Firefox tools, durable owned sessions, bounded reads, actions, workflows, typed extraction, and safety guidance. Its [installation guide](./extensions/pi-firefox/README.md) covers Firefox, `firefox-cli`, pairing, configuration, local Pi loading, and the npm path after release.

[`@pi-kaush/firefox-agent-core`](./packages/firefox-agent-core) is the harness-neutral core with no runtime dependencies. CTC alone controls routing; replacement adoption requires human approval. Neither package is available from npm yet. Publish the core before the adapter, which requires core `^0.1.0`. After both initial releases, install the adapter with `pi install npm:@pi-kaush/pi-firefox`; Pi installs its core dependency. See [validation and limits](./.agents/dox/report-firefox-v1-acceptance.md).

### Retired packages

[`@pi-kaush/pi-browser`](./extensions/pi-browser) is retired. Use OpenCode Browse instead. This local extension was never published to npm.

[`@pi-kaush/pi-openai-text-verbosity`](./extensions/pi-openai-text-verbosity) is retired. Pi 0.84.1 and newer can set OpenAI Responses `text.verbosity` directly through model `samplingParams`.

`@pi-kaush/pi-split-session` is retired and its source is no longer in this repository. It forked a Pi conversation into a Herdr/Ghostty side pane with a handoff import; `/btw` covers the lightweight side-question case.

`@pi-kaush/pi-openai-compaction` is retired and its source is no longer in this repository. Use the provider-neutral [`@pi-kaush/pi-verbatim-compaction`](./extensions/pi-verbatim-compaction) instead.

`@pi-kaush/pi-inline-skill-identifier` and `@pi-kaush/pi-inline-agent-identifier` are deprecated and no longer shipped from this repository. Use the consolidated [`@pi-kaush/pi-inline-identifier`](./extensions/pi-inline-identifier) package instead. The deprecated packages remain on npm for existing users but receive no feature work.

## Use an extension

### Install from npm (recommended)

Install an extension globally through Pi's package manager:

```sh
pi install npm:@pi-kaush/pi-double-paste
pi install npm:@pi-kaush/pi-better-read-edit
pi install npm:@pi-kaush/pi-reload-hotkey
pi install npm:@pi-kaush/pi-intercom-hotkey
pi install npm:@pi-kaush/pi-agent-mode
pi install npm:@pi-kaush/pi-inline-identifier
pi install npm:@pi-kaush/pi-verbatim-compaction
pi install npm:@pi-kaush/pi-btw
pi install npm:@pi-kaush/pi-tool-call-markers
pi install npm:@pi-kaush/pi-welcome-screen
pi install npm:@pi-kaush/pi-content-layout
pi install npm:@pi-kaush/pi-footer-minimal
pi install npm:@pi-kaush/pi-response-style
```

Restart Pi or run `/reload`. To pin a specific release, append its version, such as `@0.1.0`.

### Run from a local clone

Clone the repository:

```sh
git clone https://github.com/kaushikgopal/pi-kaush.git
cd pi-kaush
npm ci --ignore-scripts
npm run check
```

Then launch Pi from any project and point `-e` at the extension's entry file, replacing the example path with the location of your clone:

```sh
pi -e ~/path/to/pi-kaush/extensions/pi-double-paste/src/index.ts
pi -e ~/path/to/pi-kaush/extensions/pi-reload-hotkey/src/index.ts
pi -e ~/path/to/pi-kaush/extensions/pi-agent-mode/src/index.ts
pi -e ~/path/to/pi-kaush/extensions/pi-better-read-edit/src/index.ts
pi \
  -e ~/path/to/pi-kaush/extensions/pi-inline-identifier/src/skill.ts \
  -e ~/path/to/pi-kaush/extensions/pi-inline-identifier/src/agent.ts \
  -e ~/path/to/pi-kaush/extensions/pi-inline-identifier/src/prompt.ts
pi -e ~/path/to/pi-kaush/extensions/pi-btw/src/index.ts
pi -e ~/path/to/pi-kaush/extensions/pi-verbatim-compaction/index.ts
pi -e ~/path/to/pi-kaush/extensions/pi-content-layout/src/index.ts
pi -e ~/path/to/pi-kaush/extensions/pi-footer-minimal/src/index.ts
pi \
  -e ~/path/to/pi-kaush/extensions/pi-tool-call-markers/src/index.ts \
  -e ~/path/to/pi-kaush/extensions/pi-tool-call-markers/src/thinking-block-merger.ts
pi -e ~/path/to/pi-kaush/extensions/pi-welcome-screen/src/index.ts
pi -e ~/path/to/pi-kaush/extensions/pi-gemini-decisions/src/index.ts
```

Run one command for the extension you want. This loads the live TypeScript source without installing or copying it. It also keeps your normally configured Pi extensions enabled. Use `--no-extensions` before `-e` if you want to test it in isolation.

## Publishing

Packages publish from `.github/workflows/publish.yml` with npm Trusted Publishing. GitHub Actions exchanges its OIDC identity for a short-lived npm credential, so the repository stores no npm write token.

Each npm package must trust the following publisher:

- Provider: GitHub Actions
- Organization or user: `kaushikgopal`
- Repository: `pi-kaush`
- Workflow filename: `publish.yml`
- Environment: `npm`
- Allowed action: `npm publish`

Create a GitHub release whose tag identifies the workspace and exactly matches its package version:

```text
pi-double-paste-v0.1.0
pi-better-read-edit-v0.1.0
pi-agent-mode-v0.1.0
pi-inline-identifier-v0.1.0
pi-verbatim-compaction-v0.1.0
pi-btw-v0.1.0
pi-tool-call-markers-v0.1.0
pi-welcome-screen-v0.1.2
```

The workflow only publishes tag prefixes wired into `publish.yml` (the job filter and resolver); wiring a new package means adding its prefix there first, and the release is skipped otherwise.

The workflow verifies the tag against `package.json`, runs the full repository check, and publishes only that workspace. A package's first release must be bootstrapped interactively on npm before its Trusted Publisher can be configured; subsequent releases use GitHub OIDC without local login or write-action 2FA prompts.
