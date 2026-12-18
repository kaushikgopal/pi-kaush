# @pi-kaush/pi-browser

Deprecated. Use OpenCode Browse instead. This local extension was never published to npm.

The legacy driver attaches to a running Helium or Chrome browser over CDP
and exposes its tools through Pi’s Codemode.

## Status

A persistent daemon starts lazily and keeps one CDP connection, so owned tabs
and browser state survive across Pi sessions. The extension supports navigation
and owned-tab lifecycle, accessibility snapshots with actionable refs, click,
fill, key, scroll, upload, and wait interactions, plus evaluation, screenshots,
network capture, console capture, and reviewed script execution. Profile pinning
is available through `/browser-profile`; inspect connection and pin state with
`/browser-status`.

## Safety

- Only tabs created by pi-browser can be switched or closed.
- Re-run `browser_snapshot` after navigation or tab switching because actionable
  refs may be stale.
- `browser_run_script` executes full trusted code with live Puppeteer and CDP
  access. It is not a sandbox.

## Prerequisite

Enable remote debugging in the running browser once:
`helium://inspect/#remote-debugging` (or `chrome://inspect` for Chrome/Brave/Edge)
→ tick the checkbox → Allow. Tools connect lazily on first use.

## Capture export (ApiTap)

`pi-browser capture-export` turns the captured network traffic of a tab into
ApiTap skill files signed with the machine's own key, plus encrypted auth in
`$APITAP_DIR` (default `~/.apitap`):

```
pi-browser capture-export [--session <name>] [--domain <d[,d...]>]
                         [--since-seq <n>] [--min-status <n>] [--json]
```

- `--session` exports from a named session tab; omitted uses the current tab.
- `--domain` restricts to exact domains and `*.example.com` style patterns.
- `--since-seq` / `--min-status` filter by capture sequence / response status.
- `--json` prints the bare summary JSON instead of the `{ok,value}` envelope.

The output is aggregate metadata only (domain, skill path, endpoint ids,
capture counts, auth-stored flags, errors) — never headers, cookies, tokens,
post bodies, or response bodies. Raw traffic stays daemon-side.
