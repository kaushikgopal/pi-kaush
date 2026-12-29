# pi-tab-name

Five tabs called `π - api` tell you nothing. This extension names an unnamed Pi session once, from your first real prompt, so the tab reads `π - postgres orders lock - api`. It needs no setup: it uses the cheapest small model you're already logged into.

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

It tries models in this order, skipping any you aren't logged into:

1. Your `profiles.yaml` entry, if you added one.
2. `google/gemini-flash-lite-latest`. It gave the best names in testing.
3. `google-decisions/gemini-decision-2`, if [`@pi-kaush/pi-gemini-decisions`](../pi-gemini-decisions) is installed. It picks the three most telling words from your prompt.
4. Other small models: Flash-Lite, Haiku, Luna, Nano and Mini lines from any provider. Subscription logins come first, because a request adds no charge. The rest follow by catalog price.
5. Gemma, which is free but gives more generic names.

A skipped model costs no request. A model that errors, takes longer than 2.5 seconds, is unsure, or returns something other than a 2–6 word title hands off to the next. After three failed requests, or when no model is available, the session stays unnamed and the extension doesn't try again.

Your prompt is sent as quoted text, so instructions inside it, like "just reply ok", don't become the name.

Generated names are all lowercase, acronyms included, so `api pr review` reads apart from a name you typed. A name you set with `/name` keeps its case and always wins, including inside a fork. If the session already has one, no model is called. If you run `/name` while naming is in progress, the generated name is dropped.

Nothing runs in print mode, JSON mode or subagents.

## Choose the model

To choose the models yourself, add an entry under `extensions` in `~/.pi/agent/profiles.yaml`. Subagent and `/model` listings don't show it:

```yaml
extensions:
  pi-tab-name:
    candidates:
      - model: claude-code/claude-haiku-5-5
      - model: google-decisions/gemini-decision-1
```

Candidates can be chat models you're logged into or decision models, and are tried in order. A candidate's optional `thinkingLevel` is passed to the model; without it, the model doesn't think. If the file, the entry or every candidate is missing or fails, naming falls back to the order above.

## Where the name shows

Pi puts the session name in the terminal title as `π - <name> - <folder>`.

- **Ghostty** shows that title on the tab.
- **Rex** shows it on tabs that still have their default label. Tabs you labelled by hand keep your label.
- **Herdr** stops pane titles at its own tab bar. Inside Herdr, the extension renames the tab to the same `π - …` title, but only when the tab still has its default number label or a title it set earlier.

## Privacy and cost

Up to 500 characters of your first prompt go to the naming model's provider, without code blocks, URLs or expanded skill bodies. In testing, a name cost about $0.00006 with Flash-Lite or the decision model. Subscription models add no charge but use a little of your plan's quota. Google's free models, such as Gemma, fall under its free-tier terms, which allow Google to use requests to improve its products.

## Remove

```sh
pi remove npm:@pi-kaush/pi-tab-name
```

Names already given stay on their sessions.
