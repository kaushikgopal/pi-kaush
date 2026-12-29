# pi-tab-name

Five tabs called `π - api` tell you nothing. This extension names an unnamed Pi session once, from your first real prompt, so the tab reads `π - postgres queries hanging - api`. By default it makes the name on your machine and sends nothing anywhere.

## Install

```sh
pi install npm:@pi-kaush/pi-tab-name
```

Restart Pi or run `/reload`. To load the local source instead:

```sh
pi install ~/dev/oss/pi-kaush/extensions/pi-tab-name
```

## How it names a session

Naming runs in the background after your first prompt with at least two real words, so `hi` or `go on` doesn't use up the attempt. The agent never waits for it.

The name comes from the session's first real prompt. When you resume or reload an unnamed session, that prompt comes from its history. A `/fork` starts with its parent's name; naming replaces it from the first prompt you send in the fork.

First, the prompt is scrubbed on your machine. Skill text, code, links, emails, @handles and file paths are cut; then anything containing a digit, filler words and tokens over 24 characters are dropped. At most eight keywords remain. The name is the first three keywords that aren't generic request verbs like `fix` or `review`.

Generated names are all lowercase, acronyms included, so `api pr review` reads apart from a name you typed. A name you set with `/name` keeps its case and always wins, including inside a fork. If you run `/name` while naming is in progress, the generated name is dropped.

Nothing runs in print mode, JSON mode or subagents.

## Remote naming (opt-in)

A model writes more fluent names than keyword picking. To use one, list it under `extensions` in `~/.pi/agent/profiles.yaml`. Subagent and `/model` listings don't show this entry:

```yaml
extensions:
  pi-tab-name:
    candidates:
      - model: google/gemini-flash-lite-latest
      - model: claude-code/claude-haiku-5-5
```

> [!CAUTION]
> Listing a model sends it your prompt as you typed it, up to 500 characters. Only Pi's expanded skill text is removed. Emails, numbers, links, paths and code all go, unscrubbed. Without an entry, the name is made from scrubbed keywords on your machine, and nothing is sent.
>
> I made it this way because my entry points at [Neuralyzer](https://github.com/k4ush/neuralyzer), a privacy project of mine that scrubs requests with a local model before they reach a provider. With that in front, I have no concerns sending the whole prompt for tab naming. Point the entry only at a model you'd trust with the prompt itself.

Only the first candidate that is a logged-in chat model or a decision model is used, and it gets one request. If the request fails or takes longer than 2.5 seconds, the local name is used; no other provider is tried. A candidate's optional `thinkingLevel` is passed to the model; without it, the model doesn't think.

Some prompts are always named locally, even with remote naming on:

- prompts read back from history when you resume or reload a session
- sessions inside an Obsidian vault, meaning any folder under a directory that holds `.obsidian`

## Where the name shows

Pi puts the session name in the terminal title as `π - <name> - <folder>`.

- **Ghostty** shows that title on the tab.
- **Rex** shows it on tabs that still have their default label. Tabs you labelled by hand keep your label.
- **Herdr** stops pane titles at its own tab bar. Inside Herdr, the extension renames the tab to the same `π - …` title, but only when the tab still has its default number label or a title it set earlier.

## Privacy

- **Without an entry:** nothing is sent anywhere. The local scrubbing removes things with a recognizable shape: numbers, emails, links, paths, code and keys. It can't recognize ordinary words that are sensitive by meaning, such as people's names, places or medical terms, so those can end up in the name.
- **With an entry:** the prompt as typed, up to 500 characters, goes to that one model's provider, under that provider's terms.
- **The name itself:** whether made locally or remotely, it is stored with the session and shown in `/resume`, the terminal title and, in Herdr, the tab label. Anyone who can see your screen or window list sees the topic.

## Remove

```sh
pi remove npm:@pi-kaush/pi-tab-name
```

Names already given stay on their sessions.
