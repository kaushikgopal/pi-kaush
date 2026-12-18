import { describe, expect, test } from "bun:test";
import type { ClassifierApi, ClassifierModel } from "@earendil-works/pi-ai";
import {
  buildCandidateSpans,
  buildDecisionContext,
  rankSpansByDecision,
  runDecisionPlanner,
} from "../src/decision-planner.ts";
import { runPlanner } from "../src/planner.ts";
import type { PlannerSettings, Transcript } from "../src/types.ts";

function makeTranscript(
  count: number,
  protectedIds: number[] = [],
  tokensPerLine = 20,
): Transcript {
  const protectedSet = new Set(protectedIds);
  const lines = Array.from({ length: count }, (_, index) => {
    const id = index + 1;
    const isProtected = protectedSet.has(id);
    return {
      id,
      text: isProtected ? `[protected ${id}]` : `content line ${id}`,
      kind: isProtected ? ("structure" as const) : ("content" as const),
      protected: isProtected,
      estimatedTokens: tokensPerLine,
    };
  });
  return {
    lines,
    text: lines.map((line) => line.text).join("\n"),
    numberedText: lines.map((line) => `${line.id}| ${line.text}`).join("\n"),
    estimatedTokens: count * tokensPerLine,
    protectedLines: [...protectedIds].sort((a, b) => a - b),
  };
}

const CLASSIFIER: ClassifierModel<ClassifierApi> = {
  type: "classifier",
  id: "gemini-decision-2",
  name: "Gemini Decision 2",
  api: "google-gemini-decisions",
  provider: "google-decisions",
  baseUrl: "https://generativelanguage.googleapis.com/v1beta",
  input: ["text", "image"],
  contextWindow: 262_144,
  cost: { input: 0.1, output: 0, cacheRead: 0, cacheWrite: 0 },
};

const SETTINGS: PlannerSettings = {
  model: "google-decisions/gemini-decision-2",
  maxOutputTokens: 1_024,
  timeoutMs: 5_000,
};

describe("buildCandidateSpans", () => {
  test("never includes protected lines and chunks long unprotected runs", () => {
    const transcript = makeTranscript(60, [1, 30, 60]);
    const spans = buildCandidateSpans(transcript, 10, 1_000);
    expect(spans).toEqual([
      { start: 2, end: 11 },
      { start: 12, end: 21 },
      { start: 22, end: 29 },
      { start: 31, end: 40 },
      { start: 41, end: 50 },
      { start: 51, end: 59 },
    ]);
  });

  test("caps total candidate spans at maxQuestions", () => {
    const transcript = makeTranscript(5_000, []);
    const spans = buildCandidateSpans(transcript, 24, 1_000);
    expect(spans.length).toBeLessThanOrEqual(1_000);
    expect(spans[0]?.start).toBe(1);
    expect(spans.at(-1)?.end).toBe(5_000);
  });
});

describe("buildDecisionContext and rankSpansByDecision", () => {
  test("produces plain flattened JSON state and ranks safest/highest-confidence/oldest first", () => {
    const transcript = makeTranscript(10, [1, 5, 10]);
    const spans = buildCandidateSpans(transcript, 2, 100);
    const context = buildDecisionContext(
      {
        transcript,
        objective: "Fix cache bug",
        targetRetainedTokens: 100,
      },
      spans,
    );
    expect(typeof context.state.transcript).toBe("string");
    expect(Object.keys(context.questions)).toHaveLength(spans.length);

    const ranked = rankSpansByDecision(spans, {
      s_0: { type: "score", score: 1.0, confidence: 0.9 },
      s_1: { type: "score", score: 2.5, confidence: 0.7 },
      s_2: { type: "score", score: 2.5, confidence: 0.9 },
      s_3: { type: "score", score: 2.5, confidence: 0.9 },
    });
    expect(ranked).toEqual([spans[2]!, spans[3]!, spans[1]!, spans[0]!]);
  });
});

describe("runPlanner classifier dispatch", () => {
  test("dispatches automatically to runDecisionPlanner when a classifier model matches", async () => {
    const transcript = makeTranscript(20, [1, 20]);
    const usage = {
      input: 400,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 400,
      cost: {
        input: 0.00004,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        total: 0.00004,
      },
    };
    let observedInput = 0;

    const result = await runPlanner(
      {
        transcript,
        objective: "Ship fix",
        targetRetainedTokens: 200,
      },
      SETTINGS,
      {
        model: undefined,
        modelRegistry: {
          find: () => undefined,
          findOfType: (type: string, provider: string, id: string) =>
            type === "classifier" &&
            provider === "google-decisions" &&
            id === "gemini-decision-2"
              ? CLASSIFIER
              : undefined,
          classify: async () => ({
            api: CLASSIFIER.api,
            provider: CLASSIFIER.provider,
            model: CLASSIFIER.id,
            answers: {
              s_0: { type: "score", score: 2.8, confidence: 0.95 },
            },
            usage,
            stopReason: "stop",
            timestamp: Date.now(),
          }),
        } as never,
      },
      new AbortController().signal,
      (u) => {
        observedInput = u.input;
      },
    );

    expect(result.parseMode).toBe("classifier-score");
    expect(result.ranges).toEqual([{ start: 2, end: 19 }]);
    expect(result.usage?.output).toBe(0);
    expect(observedInput).toBe(400);
  });

  test("rejects with context-overflow when classifier window is exceeded", async () => {
    const transcript = makeTranscript(200, []);
    await expect(
      runDecisionPlanner(
        { ...CLASSIFIER, contextWindow: 100 },
        {
          transcript,
          objective: "Ship fix",
          targetRetainedTokens: 100,
        },
        SETTINGS,
        { modelRegistry: {} as never },
        new AbortController().signal,
      ),
    ).rejects.toThrow(/exceeds/);
  });
});
