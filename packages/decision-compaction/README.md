# @pi-kaush/decision-compaction

Select excerpts for a new question or rank safe deletions for ongoing work. The classifier scores text. The library returns original strings in conversation order. It never generates a summary or edits a session.

```fish
npm install @pi-kaush/decision-compaction
```

## Select relevant excerpts

```ts
import { compactContext } from "@pi-kaush/decision-compaction";

const result = await compactContext({
  strategy: "relevance",
  history: ["Cache invalidation failed.", "Updated the README."],
  objective: "Why did we remove the cache?",
  maxOutputBytes: 6000,
});
console.log(result.excerpts);
```

Without a classifier, relevance uses word matches. To use a decision model, pass a `classifier(request, signal)` callback. For example, inside a Pi command with a configured classifier:

```ts
const model = ctx.modelRegistry.findOfType(
  "classifier",
  "google-decisions",
  "gemini-decision-2",
);
if (model) {
  const result = await compactContext({
    strategy: "continuity",
    history: ["Preserve the cache API.", "Build succeeded again."],
    objective: "Fix stale cache entries",
    classifier: (request, signal) =>
      ctx.modelRegistry.classify(model, request, { signal }),
  });
  console.log(result.excerpts, result.removalOrder);
}
```

## Selection rules

- `relevance` asks a yes/no question per excerpt. It keeps probabilities above 0.5, prioritizing higher scores and then newer excerpts within the byte budget. The default budget is 6,000 bytes, counting JSON quotes and a newline per string. Up to 256 excerpts and 96 KiB go into the batch, prioritizing matching words and recency. Errors and timeouts use local matching. A successful empty selection stays empty.
- `continuity` asks for deletion safety on a 0–3 scale. Only scores of at least 2 with confidence of at least 0.7 qualify. `removalOrder` lists zero-based indices, safest first. `excerpts` contains the remaining strings. On failure the library keeps everything. A host with a retention target can apply only a prefix of the proposed deletions.

## Classifier contract

Pass only text approved for your provider. Exclude protected material before calling the library. The callback receives the objective in `state.request`, excerpts keyed by `line_0`, `line_1`, etc. in `state.lines`, and matching `questions`. Return `{ stopReason: "stop", answers }` with one `{ type: "bool", probability }` or `{ type: "score", score, confidence }` per key. Probabilities and confidence range from 0 to 1. An incomplete or invalid batch fails as a unit.

The library makes at most one callback per invocation. Defaults: 1,000 questions, a 16 KiB objective, `maxRequestBytes` of 1 MiB for the serialized request, and `timeoutMs` of 3,000. Pass `signal` for cancellation. The callback must honor its signal to stop network work. Check `source` and `failure` to distinguish classifier results, local fallback and cancellation.
