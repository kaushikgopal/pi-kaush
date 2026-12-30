import { compactContext } from "@pi-kaush/decision-compaction";
import type {
  ClassifierApi,
  ClassifierModel,
  Usage,
} from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { PlannerFailure } from "./planner.ts";
import { splitRangesAroundProtected } from "./ranges.ts";
import type {
  InclusiveRange,
  PlannerInput,
  PlannerResult,
  PlannerSettings,
  Transcript,
} from "./types.ts";

const MAX_DECISION_QUESTIONS = 1_000;
const DEFAULT_MAX_SPAN_LINES = 24;

export function buildCandidateSpans(
  transcript: Transcript,
  maxSpanLines = DEFAULT_MAX_SPAN_LINES,
  maxQuestions = MAX_DECISION_QUESTIONS,
): InclusiveRange[] {
  const lineCount = transcript.lines.length;
  if (lineCount === 0 || maxQuestions < 1) return [];

  const protectedSet = new Set<number>(transcript.protectedLines);
  for (let i = 0; i < lineCount; i += 1) {
    if (!transcript.lines[i]?.decisionRole || transcript.lines[i]?.protected)
      protectedSet.add(i + 1);
  }

  const raw = splitRangesAroundProtected(
    [{ start: 1, end: lineCount }],
    [...protectedSet],
    lineCount,
  );
  if (raw.length === 0) return [];

  if (raw.length > maxQuestions) {
    const scored = raw.map((span) => {
      let tokens = 0;
      for (let line = span.start; line <= span.end; line += 1) {
        tokens += transcript.lines[line - 1]?.estimatedTokens ?? 0;
      }
      return { span, tokens };
    });
    scored.sort((a, b) => b.tokens - a.tokens || a.span.start - b.span.start);
    return scored
      .slice(0, maxQuestions)
      .map((entry) => entry.span)
      .sort((a, b) => a.start - b.start);
  }

  const countChunks = (chunkSize: number): number =>
    raw.reduce(
      (sum, span) => sum + Math.ceil((span.end - span.start + 1) / chunkSize),
      0,
    );

  let chunkSize = Math.max(1, maxSpanLines);
  while (countChunks(chunkSize) > maxQuestions) {
    chunkSize = Math.ceil(chunkSize * 1.5);
  }

  const spans: InclusiveRange[] = [];
  for (const span of raw) {
    for (let cursor = span.start; cursor <= span.end; cursor += chunkSize) {
      spans.push({
        start: cursor,
        end: Math.min(span.end, cursor + chunkSize - 1),
      });
    }
  }
  return spans;
}

export async function runDecisionPlanner(
  classifier: ClassifierModel<ClassifierApi>,
  input: PlannerInput,
  settings: PlannerSettings,
  ctx: Pick<ExtensionContext, "modelRegistry">,
  signal: AbortSignal,
  onResponse?: (usage: Usage) => void,
  protectedRun = false,
): Promise<PlannerResult> {
  const spans = buildCandidateSpans(input.transcript);
  if (spans.length === 0) {
    throw new PlannerFailure(
      "empty-plan",
      "No unprotected transcript spans available to score.",
    );
  }

  const startedAt = performance.now();
  let usage: Usage | undefined;
  const selection = await compactContext({
    strategy: "continuity",
    objective: [
      input.objective.slice(0, 6000),
      input.customInstructions?.slice(0, 2000),
    ]
      .filter(Boolean)
      .join("\n"),
    history: spans.map(({ start, end }) => {
      const lines = input.transcript.lines.slice(start - 1, end);
      return `${lines[0]?.decisionRole}: ${lines.map((line) => line.text).join("\n")}`;
    }),
    signal,
    timeoutMs: settings.timeoutMs,
    maxRequestBytes: Math.max(
      0,
      Math.floor(classifier.contextWindow * 0.8 - 128) * 4,
    ),
    classifier: async (context, requestSignal) => {
      const response = await ctx.modelRegistry.classify(classifier, context, {
        signal: requestSignal,
        ...(protectedRun ? { maxRetries: 0 } : {}),
        timeoutMs: settings.timeoutMs,
      });
      if (
        protectedRun &&
        (Object.keys(response.answers).length !== spans.length ||
          Object.keys(context.questions).some(
            (key) => !Object.hasOwn(response.answers, key),
          ))
      ) {
        throw new Error("Invalid decision answer IDs");
      }
      usage = response.usage;
      return response;
    },
  });
  if (usage) onResponse?.(usage);
  if (selection.failure) {
    const reason = selection.failure;
    if (reason === "context-overflow")
      throw new PlannerFailure(
        reason,
        "Decision request exceeds the classifier input budget.",
      );
    throw new PlannerFailure(
      reason === "invalid-response"
        ? "malformed-output"
        : reason === "unavailable"
          ? "no-model"
          : reason,
      `Decision planner failed: ${reason}.`,
    );
  }
  const ranges = selection.removalOrder.map((i) => spans[i]!);
  const diagnostics = {
    stopReason: "stop",
    outputCharacters: 0,
    outputLines: 0,
    rangeLikeLines: spans.length,
    ignoredNonblankLines: 0,
    parseMode: "classifier-score" as const,
    acceptedRangeRecords: ranges.length,
    discardedRangeRecords: spans.length - ranges.length,
  };
  if (ranges.length === 0) {
    throw new PlannerFailure(
      "empty-plan",
      "Decision classifier returned no usable span scores.",
      { ...diagnostics, failureCategory: "no-range-records" },
    );
  }

  return {
    ranges,
    proposedCount: ranges.length,
    ...(usage ? { usage } : {}),
    latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
    provider: classifier.provider,
    model: classifier.id,
    parseMode: "classifier-score",
    responseDiagnostics: diagnostics,
  };
}
