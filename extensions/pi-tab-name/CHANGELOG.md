# Changelog

## Unreleased

- Ignore runs started by extension messages, which have no prompt under Pi 1.12, instead of throwing; only a prompt the user sent can name the session.
- When `pi-neuralyzer` is on or locked for the session, send only through its guard: the prompt is scrubbed first, goes only to the explicitly listed model, and the session stays unnamed if scrubbing fails. Names come only from scrubbed text; otherwise the session stays unnamed. Placeholders are removed from names. Requires `@pi-kaush/pi-neuralyzer` 0.2.4.
- **Breaking:** Name sessions on the machine by default; nothing is sent anywhere. Remote naming is opt-in: only the first usable model listed under `extensions.pi-tab-name` in `~/.pi/agent/profiles.yaml` is asked, once, and it receives the prompt as typed, up to 500 characters. The built-in model order and fallback across providers are gone.
- Scrub prompts before picking keywords: cut inline code, links of any scheme, emails, @handles and paths; drop anything containing a digit and tokens over 24 characters.
- Name from history, and inside Obsidian vaults, locally only.
- Generated names are all lowercase, acronyms included. Names set with `/name` and folder names keep their case.

## 0.1.0

- Name an unnamed session once, from its first prompt with real words, using the cheapest small model you are logged into.
- Name from the session's first real prompt: from history on resume, and from the fork's first prompt after `/fork`.
- Try the `extensions.pi-tab-name` entry in `~/.pi/agent/profiles.yaml` first, when present.
- Copy the name to a default-labelled Herdr tab.
