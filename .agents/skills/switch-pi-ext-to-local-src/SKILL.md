---
name: switch-pi-ext-to-local-src
description: "Use when pointing Pi at local pi-kaush extension source directories for live development instead of published npm packages."
disable-model-invocation: true
compatibility: "Requires a local pi-kaush checkout, npm, and Pi."
---

Point Pi at any package in the local pi-kaush repo so edits are picked up on
reload.

Run from the pi-kaush repo at `~/dev/oss/pi-kaush`; paths written
`extensions/...` are relative to its root. Paths written `ai/...` name files
in the dotfiles repo at `~/dev/per/dotfiles`.

1. **Determine the extension directories and package names**.
   - Any provided arguments name direct child directories under `extensions/`. Split on spaces or commas, accept only names matching `[A-Za-z0-9][A-Za-z0-9._-]*`, reject `.`/`..`, and require each `extensions/<name>/package.json` to exist.
   - Parse each `package.json` and require its `name` field to be a string. Set `PACKAGE` to the directory name and `PACKAGE_NAME` to the package name from the manifest.
   - Do not use a hardcoded package allowlist. The repo directory and its manifest are the source of truth, so new custom extensions work without prompt edits.
   - With no arguments, infer the package from conversation context or recent changes:
     ```bash
     CHANGED=$( { git diff --name-only; git diff --cached --name-only; git ls-files --others --exclude-standard; } | grep '^extensions/' | cut -d'/' -f2 | sort -u )
     ```
     If exactly one package is returned, verify its manifest as above. If none or multiple packages are returned, ask which packages to switch (context may disambiguate, e.g. "those two" during a testing session).
   - Report every `PACKAGE` and `PACKAGE_NAME` pair before proceeding.

2. **Ensure dependencies are present**. From the repo root, run `npm install` if `node_modules` is missing or stale. This makes sure the packages' peer dependencies are resolvable.

3. **Default: edit `~/.pi/agent/settings.json` directly**. While iterating on extensions, no dotfiles sync runs, so the dotfiles flow is skipped entirely and never prompts. For each package:
   - Remove `npm:$PACKAGE_NAME` from `packages` and add the local package directory in its former position, or append it if no npm entry exists.
   - Remove matching entries from the `extensions` array if they point at that checkout — entries are written relative to the settings file (e.g. `../../dev/oss/pi-kaush/extensions/$PACKAGE`), so match the path's tail rather than an absolute prefix. This avoids double-loading the package.
   - The local package directory is `extensions/$PACKAGE` in the pi-kaush repo (`~/dev/oss/pi-kaush/extensions/$PACKAGE` as an absolute path).
   - Preserve unrelated package entries and settings.

4. **Opt-in only: persist through a dotfiles sync**. Do this solely when the user explicitly asks for the switch to survive a sync (e.g. "persist", "sync mode"). Then also update the dotfiles:
   - In `ai/pi/agent/settings.local.json`, remove `npm:$PACKAGE_NAME` from `packages` and add the local package directory. This keeps the source through config reconciliation, which prunes undeclared local packages.
   - Check `ai/pi/agent/settings.shared.json` for `npm:$PACKAGE_NAME`. If it exists, explain that shared settings may restore the npm source and ask whether to remove it; on approval remove it, otherwise leave shared unchanged.
   - Apply the same `extensions`-array cleanup there as in step 3.

5. **Tell the user to reload Pi**. The local package will be loaded on the next Pi start or session reload.

6. **Verify**. After Pi reloads, run `pi list` and confirm each `$PACKAGE_NAME` is loaded from `~/dev/oss/pi-kaush/extensions/$PACKAGE`.

When you are done iterating, use `/publish-pi-ext $PACKAGE` to commit the changes, bump the version, publish to npm, and switch the settings back to the npm package.
