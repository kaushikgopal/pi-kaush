# @pi-kaush/pi-gemini-decisions

Ask up to 1,000 yes/no, multiple-choice or scoring questions about the same input
with the [Gemini Decisions API](https://ai.google.dev/gemini-api/docs/decisions).
The extension adds two classifiers to Pi without changing your chat model:
`google-decisions/gemini-decision-2` (default) and `google-decisions/gemini-decision-1`.

## Install

Use Pi 1.0 or newer with a Google API key that can access Gemini Decisions.
Pi can reuse your existing `google` key. Otherwise, set `GEMINI_API_KEY` in the
environment where you start Pi. Never paste a key into a prompt or tool call.

```sh
pi install npm:@pi-kaush/pi-gemini-decisions
```

Restart Pi or run `/reload`. To try the source before the first npm release,
run `pi -e ./extensions/pi-gemini-decisions/src/index.ts` from the repository root.

## Try it in Codemode

With Codemode enabled, ask Pi to run this script:

```js
return await tools.gemini_decide({
  input: "I was charged twice for the same order.",
  questions: {
    billing: { type: "bool", instructions: "Is this a billing issue?" },
  },
});
```

Read `answers.billing.noul` in the returned JSON as the probability of yes,
from 0 to 1. For `choice`, supply `criteria` as a map of labels to descriptions.
For `score`, supply an array of rubric levels from lowest to highest.

For media, replace `input` with an array of blocks such as
`[{ type: "document", path: "sample.pdf" }]`. The tool also accepts `image`,
`audio`, `video` and `text` blocks. Each media block takes one local `path`,
base64 `data` or `uri`. Supply `mime_type` for data and URIs. Local paths resolve
from Pi's working directory. Inline PDFs are limited to 50 MiB per file and
inline media to 100 MiB per request.

## Privacy and cost

Each call sends the questions and input to Google, including the contents of
files named by `path`, any supplied URLs and any classifier state or images.
Only send data you have permission to share. Signed URLs can grant access to
private files. Google may charge your account for requests. Check
[Google's pricing](https://ai.google.dev/gemini-api/docs/pricing) before batching.

## Use from a Pi extension

```ts
const classifier = ctx.modelRegistry.findOfType(
  "classifier",
  "google-decisions",
  "gemini-decision-2",
);
if (classifier) {
  const result = await ctx.modelRegistry.classify(classifier, {
    state: { message: "I was charged twice for the same order." },
    questions: {
      billing: {
        type: "bool",
        instructions: "Is this a billing issue?",
        criteria: { true: "Payment or refund", false: "Anything else" },
      },
    },
  });
  if (result.stopReason === "stop" && result.answers.billing?.type === "bool") {
    console.log(result.answers.billing.probability);
  }
}
```

The native classifier returns `probability` for boolean answers. The Codemode
helper returns Google's field name, `noul`, and supports PDFs, audio and video.
