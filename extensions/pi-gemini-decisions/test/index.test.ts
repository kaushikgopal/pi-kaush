import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ClassifierModel } from "@earendil-works/pi-ai";
import { describe, expect, it, vi } from "vitest";
import piGeminiDecisions, {
  CLASSIFIER_API,
  DEFAULT_BASE_URL,
  PROVIDER_ID,
  classifyWithGeminiDecisions,
  createDecision,
  normalizeQuestion,
  normalizeUsage,
} from "../src/index.ts";

const TEST_MODEL: ClassifierModel<string> = {
  type: "classifier",
  id: "gemini-decision-2",
  name: "Gemini Decision 2",
  api: CLASSIFIER_API,
  provider: PROVIDER_ID,
  baseUrl: DEFAULT_BASE_URL,
  input: ["text", "image"],
  contextWindow: 262_144,
  cost: { input: 0.1, output: 0, cacheRead: 0, cacheWrite: 0 },
};

describe("normalizeQuestion and normalizeUsage", () => {
  it("maps bool questions to wire noul with true/false descriptions", () => {
    expect(
      normalizeQuestion({
        type: "bool",
        instructions: "Is this urgent?",
        criteria: { true: "Needs action today", false: "Can wait" },
      }),
    ).toEqual({
      type: "noul",
      instructions: "Is this urgent?",
      criteria: {
        true_description: "Needs action today",
        false_description: "Can wait",
      },
    });
  });

  it("rejects empty instructions and out-of-range choice/score criteria", () => {
    expect(() =>
      normalizeQuestion({ type: "noul", instructions: "   " }),
    ).toThrow(/instructions/);
    expect(() =>
      normalizeQuestion({
        type: "choice",
        instructions: "Pick",
        criteria: { only: "one" },
      }),
    ).toThrow(/2 to 255/);
    expect(() =>
      normalizeQuestion({
        type: "score",
        instructions: "Rate",
        criteria: ["single"],
      }),
    ).toThrow(/2 to 255/);
  });

  it("computes zero output usage and input-only cost", () => {
    const usage = normalizeUsage({
      total_input_tokens: 500_000,
      total_output_tokens: 0,
      total_tokens: 500_000,
    });
    expect(usage).toEqual({
      input: 500_000,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 500_000,
      cost: {
        input: 0.05,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        total: 0.05,
      },
    });
  });
});

describe("createDecision", () => {
  it("posts to /v1beta/decisions with x-goog-api-key and reads local PDF/image blocks", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pi-gemini-decisions-"));
    const pdfPath = join(dir, "invoice.pdf");
    writeFileSync(pdfPath, Buffer.from("%PDF-1.4\n"));

    let capturedUrl = "";
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        capturedUrl = String(input);
        capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
        capturedBody = JSON.parse(String(init?.body)) as Record<
          string,
          unknown
        >;
        return new Response(
          JSON.stringify({
            answers: {
              has_po: { type: "noul", noul: 0.004, confidence: 0.996 },
            },
            usage: {
              total_input_tokens: 1_000,
              total_output_tokens: 0,
              total_tokens: 1_000,
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    ) as unknown as typeof globalThis.fetch;

    const result = await createDecision(
      {
        input: [
          { type: "text", text: "Invoice check:\n" },
          {
            type: "document",
            path: "invoice.pdf",
            resolution: "low",
            processing: { page_options: { content_layers: ["page_image"] } },
          },
        ],
        questions: {
          has_po: { type: "noul", instructions: "Does it include a PO?" },
        },
      },
      { apiKey: "secret-key-123", cwd: dir, fetch: fetchMock },
    );

    expect(capturedUrl).toBe(`${DEFAULT_BASE_URL}/decisions`);
    expect(capturedHeaders["x-goog-api-key"]).toBe("secret-key-123");
    expect(capturedBody.model).toBe("gemini-decision-2");
    expect(capturedBody.input).toEqual([
      { type: "text", text: "Invoice check:\n" },
      {
        type: "document",
        data: Buffer.from("%PDF-1.4\n").toString("base64"),
        mime_type: "application/pdf",
        resolution: "low",
        processing: { page_options: { content_layers: ["page_image"] } },
      },
    ]);
    expect(result.answers.has_po).toEqual({
      type: "noul",
      noul: 0.004,
      confidence: 0.996,
    });
    expect(result.usage?.output).toBe(0);
  });

  it("keeps request data out of HTTP errors and validates limits", async () => {
    const fetchMock: typeof fetch = async () =>
      new Response("Invalid key: secret-xyz-999; input: hello", {
        status: 403,
      });

    await expect(
      createDecision(
        {
          input: "hello",
          questions: { q: { type: "noul", instructions: "ok?" } },
        },
        { apiKey: "secret-xyz-999", fetch: fetchMock },
      ),
    ).rejects.toThrow(/^Gemini Decisions API returned HTTP 403\.$/);

    await expect(
      createDecision(
        { input: "", questions: { q: { type: "noul", instructions: "ok?" } } },
        { apiKey: "k", fetch: fetchMock },
      ),
    ).rejects.toThrow(/empty/);

    const tooMany = Object.fromEntries(
      Array.from({ length: 1_001 }, (_, i) => [
        `q${i}`,
        { type: "noul" as const, instructions: "ok?" },
      ]),
    );
    await expect(
      createDecision(
        { input: "hi", questions: tooMany },
        { apiKey: "k", fetch: fetchMock },
      ),
    ).rejects.toThrow(/1 to 1000/);

    await expect(
      createDecision(
        {
          input: [
            {
              type: "image",
              data: "AAAA",
              mime_type: "application/octet-stream",
            },
          ],
          questions: { q: { type: "noul", instructions: "ok?" } },
        },
        { apiKey: "k", fetch: fetchMock },
      ),
    ).rejects.toThrow(/mime_type/);
  });
});

describe("classifyWithGeminiDecisions", () => {
  it("sends classifier images alongside the serialized state", async () => {
    const context = {
      state: { text: "Receipt" },
      images: [{ type: "image" as const, data: "AQID", mimeType: "image/png" }],
      questions: {
        q: {
          type: "bool" as const,
          instructions: "Legible?",
          criteria: { true: "yes", false: "no" },
        },
      },
    };
    let input: unknown;
    await classifyWithGeminiDecisions(TEST_MODEL, context, {
      apiKey: "test",
      fetch: async (_, init) => {
        input = JSON.parse(String(init?.body)).input;
        return Response.json({ answers: { q: { type: "noul", noul: 1 } } });
      },
    });
    expect(input).toEqual([
      { type: "text", text: '{"text":"Receipt"}' },
      { type: "image", data: "AQID", mime_type: "image/png" },
    ]);
  });

  it("preserves full [0, 1] noul bounds and maps choice/score answers", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          answers: {
            flag: { type: "noul", noul: 0.997, confidence: 0.997 },
            route: {
              type: "choice",
              choice: "billing",
              probabilities: { billing: 0.99, other: 0.01 },
              confidence: 0.99,
            },
            sev: {
              type: "score",
              score: 1.75,
              confidence: 0.88,
            },
          },
          usage: { total_input_tokens: 200, total_output_tokens: 0 },
        }),
        { status: 200 },
      );
    }) as unknown as typeof globalThis.fetch;

    const result = await classifyWithGeminiDecisions(
      TEST_MODEL,
      {
        state: { text: "Charged twice" },
        questions: {
          flag: {
            type: "bool",
            instructions: "Billing issue?",
            criteria: { true: "yes", false: "no" },
          },
          route: {
            type: "choice",
            instructions: "Queue?",
            criteria: { billing: "Money", other: "Else" },
          },
          sev: {
            type: "score",
            instructions: "Severity?",
            criteria: ["Low", "Med", "High"],
          },
        },
      },
      { apiKey: "k", fetch: fetchMock },
    );

    expect(result.stopReason).toBe("stop");
    expect(result.answers).toEqual({
      flag: { type: "bool", probability: 0.997 },
      route: {
        type: "choice",
        choice: "billing",
        probabilities: { billing: 0.99, other: 0.01 },
        confidence: 0.99,
      },
      sev: { type: "score", score: 1.75, confidence: 0.88 },
    });
  });

  it("never rejects on abort or missing key", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchMock = vi.fn(async () => {
      throw new DOMException("Aborted", "AbortError");
    }) as unknown as typeof globalThis.fetch;

    const aborted = await classifyWithGeminiDecisions(
      TEST_MODEL,
      {
        state: { a: 1 },
        questions: {
          q: {
            type: "bool",
            instructions: "?",
            criteria: { true: "y", false: "n" },
          },
        },
      },
      { apiKey: "k", signal: controller.signal, fetch: fetchMock },
    );
    expect(aborted.stopReason).toBe("aborted");

    const prev = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const missing = await classifyWithGeminiDecisions(TEST_MODEL, {
        state: { a: 1 },
        questions: {
          q: {
            type: "bool",
            instructions: "?",
            criteria: { true: "y", false: "n" },
          },
        },
      });
      expect(missing.stopReason).toBe("error");
      expect(missing.errorMessage).toMatch(/No API key/);
    } finally {
      if (prev !== undefined) process.env.GEMINI_API_KEY = prev;
    }
  });
});

describe("piGeminiDecisions extension", () => {
  it("registers google-decisions (not google), codemode tool, and reuses google key on session_start", async () => {
    const providers: Array<{ id: string; config: Record<string, unknown> }> =
      [];
    const tools: Array<Record<string, unknown>> = [];
    const handlers = new Map<string, (...args: unknown[]) => unknown>();

    const fakePi = {
      registerProvider: vi.fn((id: string, config: Record<string, unknown>) => {
        providers.push({ id, config });
      }),
      registerTool: vi.fn((tool: Record<string, unknown>) => {
        tools.push(tool);
      }),
      on: vi.fn((event: string, handler: (...args: unknown[]) => unknown) => {
        handlers.set(event, handler);
      }),
    };

    piGeminiDecisions(fakePi as never);

    expect(providers).toHaveLength(1);
    expect(providers[0]?.id).toBe(PROVIDER_ID);
    expect(providers.some((p) => p.id === "google")).toBe(false);
    expect(tools).toHaveLength(1);
    expect(tools[0]?.name).toBe("gemini_decide");
    expect(tools[0]?.exposure).toBe("codemode");

    const sessionStart = handlers.get("session_start");
    expect(sessionStart).toBeTypeOf("function");
    await sessionStart?.(
      {},
      {
        modelRegistry: {
          getApiKeyForProvider: vi.fn(async (id: string) =>
            id === "google" ? "from-auth-json" : undefined,
          ),
        },
      },
    );

    expect(providers).toHaveLength(2);
    expect(providers[1]?.id).toBe(PROVIDER_ID);
    expect(providers[1]?.config.apiKey).toBe("from-auth-json");
  });
});
