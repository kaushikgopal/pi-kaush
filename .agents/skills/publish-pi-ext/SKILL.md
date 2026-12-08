---
name: publish-pi-ext
description: "Use when publishing a new version of a pi-kaush extension via GitHub Actions and refreshing the local Pi install."
disable-model-invocation: true
compatibility: "Requires npm, gh with GitHub Actions access, jq, Pi, and an npm trusted publisher."
---

Publish a new version of a pi-kaush extension.

Known publishable packages: `pi-agent-mode`, `pi-better-read-edit`, `pi-btw`, `pi-content-layout`, `pi-double-paste`, `pi-inline-identifier`, `pi-intercom-hotkey`, `pi-openai-compaction`, `pi-response-style`, `pi-simple-subagents`, `pi-tool-call-markers`, `pi-welcome-screen`.

This is only for packages that already exist on npm with a trusted OIDC publisher. For a first-time release, do a manual `npm publish` with 2FA instead.

Run the entire workflow from the pi-kaush repo at `~/dev/oss/pi-kaush`.

Paths written `ai/...` below name files in the dotfiles repo at
`~/dev/per/dotfiles`. Skip any of them that is not checked out on the machine;
create nothing.

Read the user's input as `[package name] [version]`.

1. **Determine the package name**.
   - If the user supplied a package name, use it as `PACKAGE`. Validate it against the known list and check that `extensions/$PACKAGE/package.json` exists; if not, stop and ask.
   - If the user omitted the package name, infer it from local changes:
     ```bash
     CHANGED_PACKAGES=$( { git diff --name-only; git diff --cached --name-only; git ls-files --others --exclude-standard; } | grep '^extensions/' | cut -d'/' -f2 | sort -u )
     ```
     If exactly one package name is returned, use that as `PACKAGE`. If zero or multiple packages appear, show the list of changed packages and ask which one to publish.
   - Report the chosen `PACKAGE` before proceeding.

2. **Inspect and commit local changes**. The `make publish` script requires a clean working tree.
   - Run `git status` and show the short output.
   - If there are uncommitted changes, show the diff. Commit only changes related to this release with a message like `chore: prep for @pi-kaush/$PACKAGE release`. If the diff includes unrelated files, ask whether to commit them or stash them first.
   - If the working tree is already clean, proceed.

3. **Publish the package**. If the user supplied a version, set `VERSION` to that value and run `make publish PACKAGE="$PACKAGE" VERSION="$VERSION"`. Otherwise, run `make publish PACKAGE="$PACKAGE"` to bump the patch version. This runs `npm run check`, commits the version bump, pushes to `main`, and creates a GitHub release. The release triggers the OIDC publish workflow.

4. **Wait for the npm publication**. Set `REGISTRY_PACKAGE` to
   `@pi-kaush/$PACKAGE`, then follow the publication watch and registry poll
   procedure in `./references/publication-check.md`.
   Report the published version.

5. **Refresh the local Pi install**. Run:

   ```bash
   pi update npm:@pi-kaush/$PACKAGE
   ```

   If that fails, fall back to `pi update --extension npm:@pi-kaush/$PACKAGE`.

6. **Unpin the package in Pi settings**. Check both:
   - `ai/pi/agent/settings.shared.json`
   - `~/.pi/agent/settings.json`

   For each file that contains an entry for `@pi-kaush/$PACKAGE`:
   - If the entry is a string like `npm:@pi-kaush/$PACKAGE@x.y.z`, change it to `npm:@pi-kaush/$PACKAGE`.
   - If the entry is an object with `source: "npm:@pi-kaush/$PACKAGE@x.y.z"`, remove the version suffix from the source string.
   - If the package is missing from the shared or active machine settings, add it to the appropriate owner as a plain `npm:@pi-kaush/$PACKAGE` entry.
   - Do not modify unrelated entries or machine-local extension paths unless explicitly asked.

7. **Verify**. Run `pi list` and confirm the package `@pi-kaush/$PACKAGE` is installed. Then read the installed version:
   ```bash
   jq -r '.version' ~/.pi/agent/npm/node_modules/@pi-kaush/$PACKAGE/package.json
   ```
   Confirm it equals the published `NEW_VERSION`.

Stop and ask for confirmation before any commit or push if the diff or command output looks unexpected.
