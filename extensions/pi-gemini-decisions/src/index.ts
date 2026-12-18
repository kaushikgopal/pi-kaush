/**
 * pi-gemini-decisions — minimal, zero-dependency Gemini Decisions API bridge for Pi.
 *
 * Pi 1.10.0 does not yet expose `gemini-decision-2` under the direct `google`
 * provider, and calling `pi.registerProvider("google", { models })` would
 * replace Pi's built-in `google` chat models. This extension instead registers
 * `google-decisions` (`gemini-decision-2` and `gemini-decision-1`) as native Pi
 * classifier models while reusing your existing `google` API key from
 * `~/.pi/agent/auth.json` (or `GEMINI_API_KEY`), plus one `codemode`-only
 * `gemini_decide` tool for multimodal inputs (images, PDFs, audio, video).
 */

import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import type {
  ClassifierAnswer,
  ClassifierContext,
  ClassifierModel,
  ClassifierOptions,
  ClassifierQuestion,
  ImageContent,
  ClassifierResult,
  ProviderHeaders,
  Usage,
} from "@earendil-works/pi-ai";
import type {
  ExtensionAPI,
  ExtensionContext,
  ProviderConfig,
  ToolNamespace,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export const PROVIDER_ID = "google-decisions";
export const CLASSIFIER_API = "google-gemini-decisions";
export const DEFAULT_BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta";
export const DEFAULT_MODEL_ID = "gemini-decision-2";
export const MAX_QUESTIONS = 1_000;
export const MAX_PDF_INLINE_BYTES = 50 * 1024 * 1024;
export const MAX_REQUEST_INLINE_BYTES = 100 * 1024 * 1024;

type ClassifierModelConfig = Extract<
  NonNullable<ProviderConfig["models"]>[number],
  { type: "classifier" }
>;

export const DECISION_MODELS: readonly ClassifierModelConfig[] = [
  {
    type: "classifier",
    id: "gemini-decision-2",
    name: "Gemini Decision 2",
    api: CLASSIFIER_API,
    baseUrl: DEFAULT_BASE_URL,
    input: ["text", "image"],
    contextWindow: 262_144,
    cost: { input: 0.1, output: 0, cacheRead: 0, cacheWrite: 0 },
  },
  {
    type: "classifier",
    id: "gemini-decision-1",
    name: "Gemini Decision 1",
    api: CLASSIFIER_API,
    baseUrl: DEFAULT_BASE_URL,
    input: ["text", "image"],
    contextWindow: 262_144,
    cost: { input: 0.1, output: 0, cacheRead: 0, cacheWrite: 0 },
  },
];

const DECISIONS_NAMESPACE: ToolNamespace = {
  name: "gemini_decisions",
  description:
    "Evaluate up to 1,000 calibrated yes/no, choice, or rubric score questions in one pass via Gemini Decisions API.",
};

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".tiff": "image/tiff",
  ".tif": "image/tiff",
  ".pdf": "application/pdf",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".aiff": "audio/aiff",
  ".aac": "audio/aac",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".m4a": "audio/m4a",
  ".opus": "audio/opus",
  ".mp4": "video/mp4",
  ".mpeg": "video/mpeg",
  ".mpg": "video/mpeg",
  ".mov": "video/mov",
  ".avi": "video/avi",
  ".webm": "video/webm",
  ".wmv": "video/wmv",
  ".flv": "video/x-flv",
  ".3gp": "video/3gpp",
};

export type MediaResolution = "low" | "medium" | "high" | "ultra_high";

export type DecisionInputBlock =
  | { type: "text"; text: string }
  | {
      type: "image" | "audio" | "video" | "document";
      data?: string;
      uri?: string;
      path?: string;
      mime_type?: string;
      resolution?: MediaResolution;
      processing?: Record<string, unknown>;
    };

export type WireDecisionQuestion =
  | {
      type: "noul";
      instructions: string;
      criteria?: { true_description?: string; false_description?: string };
    }
  | {
      type: "choice";
      instructions: string;
      criteria: Record<string, string>;
    }
  | {
      type: "score";
      instructions: string;
      criteria: string[];
    };

export type DecisionQuestionInput =
  | WireDecisionQuestion
  | {
      type: "bool";
      instructions: string;
      criteria?: {
        true?: string;
        false?: string;
        true_description?: string;
        false_description?: string;
      };
    };

export type WireDecisionAnswer =
  | { type: "noul"; noul: number; confidence?: number }
  | {
      type: "choice";
      choice: string;
      probabilities: Record<string, number>;
      confidence: number;
    }
  | {
      type: "score";
      score: number;
      probabilities?: Record<string, number>;
      legend?: Record<string, string>;
      confidence: number;
    };

export interface WireDecisionUsage {
  total_input_tokens?: number;
  total_output_tokens?: number;
  total_tokens?: number;
  input_tokens_by_modality?: Array<{ modality: string; tokens: number }>;
}

export interface DecisionRequest {
  model?: string;
  input: string | readonly DecisionInputBlock[];
  questions: Record<string, DecisionQuestionInput>;
}

export interface DecisionResponse {
  model: string;
  answers: Record<string, WireDecisionAnswer>;
  rawUsage?: WireDecisionUsage;
  usage?: Usage;
}

export interface CreateDecisionOptions {
  apiKey: string;
  baseUrl?: string;
  cwd?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  headers?: ProviderHeaders;
  fetch?: typeof globalThis.fetch;
  inputCostPerMillion?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeErrorText(text: string, apiKey: string): string {
  const trimmed = text.trim();
  if (!apiKey) return trimmed;
  return trimmed.split(apiKey).join("[REDACTED]");
}

function inferMimeType(
  filePath: string,
  blockType: "image" | "audio" | "video" | "document",
): string | undefined {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".webm") {
    return blockType === "audio" ? "audio/webm" : "video/webm";
  }
  return MIME_BY_EXT[ext];
}

export function normalizeQuestion(
  question: DecisionQuestionInput,
): WireDecisionQuestion {
  const instructions = question.instructions.trim();
  if (!instructions) {
    throw new Error("Each decision question must include instructions.");
  }
  if (question.type === "noul" || question.type === "bool") {
    const raw = question.criteria as
      | {
          true_description?: string;
          false_description?: string;
          true?: string;
          false?: string;
        }
      | undefined;
    const trueDesc = raw?.true_description ?? raw?.true;
    const falseDesc = raw?.false_description ?? raw?.false;
    const criteria:
      | { true_description?: string; false_description?: string }
      | undefined =
      typeof trueDesc === "string" || typeof falseDesc === "string"
        ? {
            ...(typeof trueDesc === "string"
              ? { true_description: trueDesc }
              : {}),
            ...(typeof falseDesc === "string"
              ? { false_description: falseDesc }
              : {}),
          }
        : undefined;
    return {
      type: "noul",
      instructions,
      ...(criteria !== undefined ? { criteria } : {}),
    };
  }
  if (question.type === "choice") {
    const optionCount = Object.keys(question.criteria).length;
    if (optionCount < 2 || optionCount > 255) {
      throw new Error(
        `Choice question must define 2 to 255 options (got ${optionCount}).`,
      );
    }
    return { type: "choice", instructions, criteria: question.criteria };
  }
  if (question.criteria.length < 2 || question.criteria.length > 255) {
    throw new Error(
      `Score question must define 2 to 255 ordered rubric levels (got ${question.criteria.length}).`,
    );
  }
  return { type: "score", instructions, criteria: question.criteria };
}

async function resolveInput(
  input: string | readonly DecisionInputBlock[],
  cwd: string,
): Promise<string | Array<Record<string, unknown>>> {
  if (typeof input === "string") {
    if (!input.length) throw new Error("Decision input must not be empty.");
    return input;
  }
  if (input.length === 0) {
    throw new Error("Decision input must contain at least one block.");
  }

  let totalInlineBytes = 0;
  const resolved: Array<Record<string, unknown>> = [];
  for (const block of input) {
    if (block.type === "text") {
      if (!block.text.length) continue;
      resolved.push({ type: "text", text: block.text });
      continue;
    }

    const sources = [block.data, block.uri, block.path].filter(
      (value) => value !== undefined && value.length > 0,
    ).length;
    if (sources !== 1) {
      throw new Error(
        `Block of type "${block.type}" must provide exactly one of data, uri, or path.`,
      );
    }

    let data = block.data;
    let mimeType = block.mime_type?.trim();
    if (block.path) {
      const fullPath = resolve(cwd, block.path);
      const bytes = await readFile(fullPath);
      if (
        block.type === "document" &&
        bytes.byteLength > MAX_PDF_INLINE_BYTES
      ) {
        throw new Error(
          `PDF ${block.path} is ${bytes.byteLength} bytes, exceeding the 50 MB inline limit; upload it via the Files API and pass uri.`,
        );
      }
      totalInlineBytes += bytes.byteLength;
      data = bytes.toString("base64");
      mimeType ??= inferMimeType(fullPath, block.type);
    } else if (data) {
      const approxBytes = Math.floor((data.length * 3) / 4);
      if (block.type === "document" && approxBytes > MAX_PDF_INLINE_BYTES) {
        throw new Error(
          "Inline PDF data exceeds the 50 MB limit; upload it via the Files API and pass uri.",
        );
      }
      totalInlineBytes += approxBytes;
    }

    if (totalInlineBytes > MAX_REQUEST_INLINE_BYTES) {
      throw new Error(
        "Total inline media exceeds the 100 MB request limit; pass Files API URIs instead.",
      );
    }
    if (!mimeType || mimeType === "application/octet-stream") {
      throw new Error(
        `Block of type "${block.type}" requires a concrete mime_type (not application/octet-stream).`,
      );
    }

    resolved.push({
      type: block.type,
      ...(data !== undefined ? { data } : { uri: block.uri }),
      mime_type: mimeType,
      ...(block.resolution !== undefined
        ? { resolution: block.resolution }
        : {}),
      ...(block.processing !== undefined
        ? { processing: block.processing }
        : {}),
    });
  }

  if (resolved.length === 0) {
    throw new Error("Decision input must not be empty.");
  }
  return resolved;
}

export function normalizeUsage(
  raw: WireDecisionUsage | undefined,
  inputCostPerMillion = 0.1,
): Usage | undefined {
  if (!raw || raw.total_input_tokens === undefined) return undefined;
  const input =
    typeof raw.total_input_tokens === "number" &&
    Number.isFinite(raw.total_input_tokens) &&
    raw.total_input_tokens > 0
      ? raw.total_input_tokens
      : 0;
  const inputCost = (input / 1_000_000) * inputCostPerMillion;
  return {
    input,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens:
      typeof raw.total_tokens === "number" && raw.total_tokens >= input
        ? raw.total_tokens
        : input,
    cost: {
      input: inputCost,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: inputCost,
    },
  };
}

function mergeHeaders(
  apiKey: string,
  extra?: ProviderHeaders,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (extra) {
    if (extra instanceof Headers) {
      extra.forEach((value, key) => {
        result[key] = value;
      });
    } else if (Array.isArray(extra)) {
      for (const [key, value] of extra) result[key] = value;
    } else {
      Object.assign(result, extra);
    }
  }
  result["content-type"] = "application/json";
  result["x-goog-api-key"] = apiKey;
  return result;
}

export async function createDecision(
  request: DecisionRequest,
  options: CreateDecisionOptions,
): Promise<DecisionResponse> {
  if (!options.apiKey.trim()) {
    throw new Error(
      "Missing Google API key. Configure the `google` entry in ~/.pi/agent/auth.json or set GEMINI_API_KEY.",
    );
  }
  const entries = Object.entries(request.questions);
  if (entries.length === 0 || entries.length > MAX_QUESTIONS) {
    throw new Error(
      `Decision request must contain 1 to ${MAX_QUESTIONS} questions (got ${entries.length}).`,
    );
  }

  const model = request.model?.trim() || DEFAULT_MODEL_ID;
  const wireInput = await resolveInput(
    request.input,
    options.cwd ?? process.cwd(),
  );
  const wireQuestions: Record<string, WireDecisionQuestion> = {};
  for (const [id, question] of entries) {
    wireQuestions[id] = normalizeQuestion(question);
  }

  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/u, "");
  const url = `${baseUrl}/decisions`;
  const timeoutSignal =
    options.timeoutMs !== undefined
      ? AbortSignal.timeout(options.timeoutMs)
      : undefined;
  const signal =
    options.signal && timeoutSignal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : (options.signal ?? timeoutSignal);

  const fetchImpl = options.fetch ?? globalThis.fetch;
  const response = await fetchImpl(url, {
    method: "POST",
    redirect: "error",
    headers: mergeHeaders(options.apiKey, options.headers),
    body: JSON.stringify({ model, input: wireInput, questions: wireQuestions }),
    ...(signal ? { signal } : {}),
  });

  if (!response.ok) {
    // Service errors can echo private input, signed URLs or credentials.
    throw new Error(`Gemini Decisions API returned HTTP ${response.status}.`);
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new Error("Gemini Decisions API returned non-JSON response.");
  }
  if (!isRecord(parsed) || !isRecord(parsed.answers)) {
    throw new Error("Gemini Decisions API response is missing `answers`.");
  }

  const answers = parsed.answers as Record<string, WireDecisionAnswer>;
  const rawUsage = isRecord(parsed.usage)
    ? (parsed.usage as WireDecisionUsage)
    : undefined;
  const usage = normalizeUsage(rawUsage, options.inputCostPerMillion);
  return {
    model,
    answers,
    ...(rawUsage ? { rawUsage } : {}),
    ...(usage ? { usage } : {}),
  };
}

function mapWireAnswer(
  id: string,
  question: ClassifierQuestion,
  answer: WireDecisionAnswer | undefined,
): ClassifierAnswer {
  if (!answer || !isRecord(answer)) {
    throw new Error(`Gemini Decisions API omitted answer for "${id}".`);
  }
  if (question.type === "bool") {
    if (
      answer.type !== "noul" ||
      typeof answer.noul !== "number" ||
      !Number.isFinite(answer.noul)
    ) {
      throw new Error(`Expected noul answer for "${id}".`);
    }
    return { type: "bool", probability: answer.noul };
  }
  if (question.type === "choice") {
    if (
      answer.type !== "choice" ||
      typeof answer.choice !== "string" ||
      !isRecord(answer.probabilities) ||
      typeof answer.confidence !== "number"
    ) {
      throw new Error(`Expected choice answer for "${id}".`);
    }
    return {
      type: "choice",
      choice: answer.choice,
      probabilities: answer.probabilities,
      confidence: answer.confidence,
    };
  }
  if (
    answer.type !== "score" ||
    typeof answer.score !== "number" ||
    typeof answer.confidence !== "number"
  ) {
    throw new Error(`Expected score answer for "${id}".`);
  }
  return {
    type: "score",
    score: answer.score,
    confidence: answer.confidence,
  };
}

export function extractStateInput(
  state: ClassifierContext["state"],
  images?: readonly ImageContent[],
): string | DecisionInputBlock[] {
  const text = JSON.stringify(state) || "{}";
  if (!images?.length) return text;
  return [
    { type: "text", text },
    ...images.map(({ data, mimeType }) => ({
      type: "image" as const,
      data,
      mime_type: mimeType,
    })),
  ];
}

export async function classifyWithGeminiDecisions(
  model: ClassifierModel<string>,
  context: ClassifierContext & { images?: ImageContent[] },
  options?: ClassifierOptions & { fetch?: typeof globalThis.fetch },
): Promise<ClassifierResult> {
  const apiKey = options?.apiKey ?? process.env.GEMINI_API_KEY ?? "";
  try {
    if (!apiKey) {
      throw new Error(
        `No API key for ${model.provider}. Configure "google" in ~/.pi/agent/auth.json or set GEMINI_API_KEY.`,
      );
    }
    const response = await createDecision(
      {
        model: model.id,
        input: extractStateInput(context.state, context.images),
        questions: context.questions,
      },
      {
        apiKey,
        baseUrl: model.baseUrl || DEFAULT_BASE_URL,
        inputCostPerMillion: model.cost.input,
        ...(options?.signal ? { signal: options.signal } : {}),
        ...(options?.timeoutMs !== undefined
          ? { timeoutMs: options.timeoutMs }
          : {}),
        ...(options?.headers ? { headers: options.headers } : {}),
        ...(options?.fetch ? { fetch: options.fetch } : {}),
      },
    );

    const answers: Record<string, ClassifierAnswer> = {};
    for (const [id, question] of Object.entries(context.questions)) {
      answers[id] = mapWireAnswer(id, question, response.answers[id]);
    }
    return {
      api: model.api,
      provider: model.provider,
      model: model.id,
      answers,
      ...(response.usage ? { usage: response.usage } : {}),
      stopReason: "stop",
      timestamp: Date.now(),
    };
  } catch (error) {
    const aborted =
      Boolean(options?.signal?.aborted) ||
      (error instanceof Error && error.name === "AbortError");
    const rawMessage = error instanceof Error ? error.message : String(error);
    return {
      api: model.api,
      provider: model.provider,
      model: model.id,
      answers: {},
      stopReason: aborted ? "aborted" : "error",
      errorMessage: sanitizeErrorText(rawMessage, apiKey),
      timestamp: Date.now(),
    };
  }
}

export async function resolveGoogleApiKey(
  ctx: Pick<ExtensionContext, "modelRegistry">,
): Promise<string | undefined> {
  const fromGoogle = await ctx.modelRegistry.getApiKeyForProvider("google");
  if (fromGoogle?.trim()) return fromGoogle.trim();
  const fromSelf = await ctx.modelRegistry.getApiKeyForProvider(PROVIDER_ID);
  if (fromSelf?.trim()) return fromSelf.trim();
  const fromEnv = process.env.GEMINI_API_KEY?.trim();
  return fromEnv || undefined;
}

function registerDecisionsProvider(pi: ExtensionAPI, apiKey?: string): void {
  pi.registerProvider(PROVIDER_ID, {
    baseUrl: DEFAULT_BASE_URL,
    apiKey: apiKey ?? "$GEMINI_API_KEY",
    classifiers: {
      [CLASSIFIER_API]: {
        classify: (model, context, options) =>
          classifyWithGeminiDecisions(model, context, options),
      },
    },
    models: [...DECISION_MODELS],
  });
}

const InputBlockSchema = Type.Object(
  {
    type: Type.Union([
      Type.Literal("text"),
      Type.Literal("image"),
      Type.Literal("audio"),
      Type.Literal("video"),
      Type.Literal("document"),
    ]),
    text: Type.Optional(Type.String()),
    path: Type.Optional(
      Type.String({ description: "Local file path (base64-encoded inline)." }),
    ),
    data: Type.Optional(Type.String({ description: "Base64-encoded bytes." })),
    uri: Type.Optional(
      Type.String({
        description: "Files API URI, signed HTTPS URL, or YouTube URL.",
      }),
    ),
    mime_type: Type.Optional(Type.String()),
    resolution: Type.Optional(
      Type.Union([
        Type.Literal("low"),
        Type.Literal("medium"),
        Type.Literal("high"),
        Type.Literal("ultra_high"),
      ]),
    ),
    processing: Type.Optional(
      Type.Record(Type.String(), Type.Unknown(), {
        description:
          "Optional document processing config (e.g. page_options.content_layers).",
      }),
    ),
  },
  { additionalProperties: false },
);

const QuestionSchema = Type.Union([
  Type.Object({
    type: Type.Union([Type.Literal("noul"), Type.Literal("bool")]),
    instructions: Type.String(),
    criteria: Type.Optional(
      Type.Object({
        true_description: Type.Optional(Type.String()),
        false_description: Type.Optional(Type.String()),
        true: Type.Optional(Type.String()),
        false: Type.Optional(Type.String()),
      }),
    ),
  }),
  Type.Object({
    type: Type.Literal("choice"),
    instructions: Type.String(),
    criteria: Type.Record(Type.String(), Type.String()),
  }),
  Type.Object({
    type: Type.Literal("score"),
    instructions: Type.String(),
    criteria: Type.Array(Type.String()),
  }),
]);

const DecideParamsSchema = Type.Object({
  model: Type.Optional(
    Type.String({
      description: 'Defaults to "gemini-decision-2" (or "gemini-decision-1").',
    }),
  ),
  input: Type.Union([Type.String(), Type.Array(InputBlockSchema)]),
  questions: Type.Record(Type.String(), QuestionSchema),
});

export default function piGeminiDecisions(pi: ExtensionAPI): void {
  registerDecisionsProvider(pi);

  pi.on("session_start", async (_event, ctx) => {
    const apiKey = await resolveGoogleApiKey(ctx);
    if (apiKey) {
      registerDecisionsProvider(pi, apiKey);
    }
  });

  pi.registerTool({
    name: "gemini_decide",
    label: "Gemini Decide",
    description:
      "Run up to 1,000 calibrated yes/no (noul/bool), choice, or rubric score questions against shared text, images, PDFs, audio, or video in one forward pass (0 output tokens). Shared input is billed once.",
    parameters: DecideParamsSchema,
    exposure: "codemode",
    namespace: DECISIONS_NAMESPACE,
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const apiKey = await resolveGoogleApiKey(ctx);
      if (!apiKey) {
        throw new Error(
          "Missing Google API key. Add `google` to ~/.pi/agent/auth.json or export GEMINI_API_KEY.",
        );
      }
      const typed = params as DecisionRequest;
      const result = await createDecision(typed, {
        apiKey,
        cwd: ctx.cwd,
        ...(signal ? { signal } : {}),
      });
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                model: result.model,
                answers: result.answers,
                ...(result.usage ? { usage: result.usage } : {}),
              },
              null,
              2,
            ),
          },
        ],
        details: result,
      };
    },
  });
}
