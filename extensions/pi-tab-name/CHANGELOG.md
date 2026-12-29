# Changelog

## Unreleased

- Generated names are all lowercase, acronyms included. Names set with `/name` and folder names keep their case.

## 0.1.0

- Name an unnamed session once, from its first prompt with real words, using the cheapest small model you are logged into.
- Name from the session's first real prompt: from history on resume, and from the fork's first prompt after `/fork`.
- Try the `extensions.pi-tab-name` entry in `~/.pi/agent/profiles.yaml` first, when present.
- Copy the name to a default-labelled Herdr tab.
