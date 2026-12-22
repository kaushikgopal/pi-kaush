import { expect, test, vi } from "vitest";
import { compactContext, type Classifier } from "../src/index.js";

const objective = "Why remove the cache?";
const history = ["Slow reads", "cache notes", "Duplicate", "Outdated", "Other"];
const score = (score: number, confidence: number) => ({
  type: "score",
  score,
  confidence,
});

test("continuity ranks only confident safe deletions, preserving source order for survivors", async () => {
  const classifier: Classifier = async ({ state, questions }) => {
    expect(state.request).toBe(objective);
    expect(state.lines.line_2).toBe("Duplicate");
    expect(questions.line_2?.type).toBe("score");
    return {
      stopReason: "stop",
      answers: {
        line_0: score(1, 1),
        line_1: score(3, 0.3),
        line_2: score(2.5, 0.7),
        line_3: score(2.5, 0.9),
        line_4: score(2.5, 0.9),
      },
    };
  };
  const result = await compactContext({
    strategy: "continuity",
    history,
    objective,
    classifier,
  });
  expect(result).toEqual({
    excerpts: ["Slow reads", "cache notes"],
    removalOrder: [3, 4, 2],
    source: "classifier",
  });
});

test.each([
  {},
  { line_0: score(4, 1) },
  { line_0: score(3, NaN) },
  { line_0: score(3, 1) },
])(
  "a malformed or incomplete batch never authorizes a deletion",
  async (answers) => {
    const result = await compactContext({
      strategy: "continuity",
      history,
      objective,
      classifier: async () => ({ stopReason: "stop", answers }),
    });
    expect(result).toEqual({
      excerpts: history,
      removalOrder: [],
      source: "none",
      failure: "invalid-response",
    });
  },
);

test("relevance uses probabilities and original text only, with a quoted UTF-8 byte ceiling", async () => {
  const result = await compactContext({
    strategy: "relevance",
    history: ["α", "β", "γ"],
    maxOutputBytes: 10,
    objective,
    classifier: async () => ({
      stopReason: "stop",
      answers: {
        line_0: { type: "bool", probability: 0.8 },
        line_1: { type: "bool", probability: 0.6 },
        line_2: { type: "bool", probability: 0.9 },
      },
    }),
  });
  expect(result.excerpts).toEqual(["α", "γ"]);
});

test("over-budget input is never sent and relevance falls back to local selection", async () => {
  const classifier = vi.fn();
  const result = await compactContext({
    strategy: "relevance",
    history,
    objective,
    maxRequestBytes: 20,
    classifier,
  });
  expect(classifier).not.toHaveBeenCalled();
  expect(result).toEqual({
    excerpts: ["cache notes"],
    removalOrder: [],
    source: "local",
    failure: "context-overflow",
  });
});

test("caller cancellation stops waiting even if the classifier ignores the signal", async () => {
  const controller = new AbortController();
  const pending = compactContext({
    strategy: "continuity",
    history,
    objective,
    signal: controller.signal,
    classifier: () => new Promise(() => {}),
  });
  controller.abort();
  expect(await pending).toEqual({
    excerpts: history,
    removalOrder: [],
    source: "none",
    failure: "aborted",
  });
});
