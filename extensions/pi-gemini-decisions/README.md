# pi-gemini-decisions

Minimal, zero-dependency Gemini Decisions API bridge for Pi.

Registers `google-decisions/gemini-decision-2` and
`google-decisions/gemini-decision-1` as native Pi `classifier` models (without
replacing Pi's built-in `google` chat models) while reusing your existing
`google` API key from `~/.pi/agent/auth.json` (or `GEMINI_API_KEY`). Also
exposes one `codemode`-only helper tool (`gemini_decide`) for multimodal triage
over text, images, PDFs (including `resolution` and `processing.page_options`),
audio, and video — keeping direct prompt schema overhead at zero.

## Usage

### Native Pi classifier (`ctx.modelRegistry.classify`)

```ts
const classifier = ctx.modelRegistry.findOfType(
  "classifier",
  "google-decisions",
  "gemini-decision-2",
);
if (classifier) {
  const result = await ctx.modelRegistry.classify(classifier, {
    state: { message: "Charged twice for order #42" },
    questions: {
      is_billing: {
        type: "bool",
        instructions: "Is this a billing issue?",
        criteria: { true: "Payment or refund", false: "Anything else" },
      },
    },
  });
}
```

Note: Pi's public `bool` maps to wire-level `noul`. Gemini Decision 2 returns
probabilities across the full `[0, 1]` range (do not clamp to `[0.01, 0.99]`).

### Codemode tool (`gemini_decide`)

Inside Codemode, pass `input` (a string or array of `text`, `image`, `document`,
`audio`, or `video` blocks using `path`, `data`, or `uri`) and up to 1,000
questions against the shared input (billed once, 0 output tokens).

### Auth

Reuses the `google` entry in `~/.pi/agent/auth.json` automatically on
`session_start`, falling back to `GEMINI_API_KEY`.
