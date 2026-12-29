import { afterEach, describe, expect, test } from "bun:test";
import { unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyCompaction } from "../src/ranges.ts";
import type { ClassifierApi, ClassifierModel } from "@earendil-works/pi-ai";
import {
  buildCandidateSpans,
  runDecisionPlanner,
} from "../src/decision-planner.ts";
import { runPlanner } from "../src/planner.ts";
import { buildTranscript } from "../src/transcript.ts";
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
      decisionRole: "user" as const,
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

test("only visible, unprotected conversation text reaches the decision model", async () => {
  const transcript = buildTranscript(
    {
      previousSummary: "old raw transcript",
      messagesToSummarize: [
        {
          role: "user",
          content: "keep cache\n<keepContext>private</keepContext>",
          timestamp: 1,
        },
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "private reasoning" },
            {
              type: "toolCall",
              arguments: { value: "private arguments" },
              id: "id",
              name: "read",
            },
            { type: "text", text: "use LRU" },
          ],
          timestamp: 2,
        } as never,
        {
          role: "toolResult",
          toolName: "read",
          toolCallId: "id",
          content: [{ type: "text", text: "private output" }],
          timestamp: 3,
          isError: false,
        },
      ],
      turnPrefixMessages: [],
    },
    { protectedContext: true },
  );
  let request: unknown;
  const result = await runDecisionPlanner(
    CLASSIFIER,
    { transcript, objective: "cache", targetRetainedTokens: 10 },
    SETTINGS,
    {
      modelRegistry: {
        classify: async (_model: unknown, context: unknown) => {
          request = context;
          return {
            stopReason: "stop",
            answers: {
              line_0: { type: "score", score: 0, confidence: 1 },
              line_1: { type: "score", score: 3, confidence: 1 },
            },
          };
        },
      } as never,
    },
    new AbortController().signal,
  );
  expect(request).toMatchObject({
    state: {
      request: "cache",
      lines: { line_0: "user: keep cache", line_1: "assistant: use LRU" },
    },
  });
  expect(JSON.stringify(request)).not.toMatch(/private|old raw transcript/);
  expect(
    result.ranges.map((range) => transcript.lines[range.start - 1]?.text),
  ).toEqual(["use LRU"]);
  const first = applyCompaction(transcript, result.ranges);
  const next = buildTranscript(
    {
      previousSummary: first.text,
      messagesToSummarize: [],
      turnPrefixMessages: [],
    },
    { previousSummaryProvenance: first.provenance },
  );
  expect(
    buildCandidateSpans(next).map((span) => next.lines[span.start - 1]?.text),
  ).toEqual(["keep cache"]);
});

describe("runPlanner classifier dispatch", () => {
  afterEach(() => {
    try {
      unlinkSync(join(process.env.PI_CODING_AGENT_DIR!, "profiles.yaml"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  });
  test("dispatches automatically to runDecisionPlanner when a classifier model matches", async () => {
    const profilePath = join(process.env.PI_CODING_AGENT_DIR!, "profiles.yaml");
    writeFileSync(
      profilePath,
      `extensions:
  pi-verbatim-compaction:
    candidates:
      - model: google-decisions/gemini-decision-2
`,
    );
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
              line_0: { type: "score", score: 2.8, confidence: 0.95 },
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
