import { describe, expect, test, vi } from "vitest";
import type { AssistantMessage } from "@earendil-works/pi-ai";

vi.mock("@earendil-works/pi-coding-agent", async () => {
  const { createPiCodingAgentMock } = await import("./pi-coding-agent.mock.ts");
  return createPiCodingAgentMock();
});

const {
  buildSubagentEnvironment,
  createDelegationTrace,
  decodeModelFallbacks,
  MODEL_FALLBACKS_ENV,
} = await import("../src/_delegation.ts");
const {
  MODEL_FALLBACK_MESSAGE_TYPE,
  registerBoundedModelFallback,
  registerModelFallback,
  shouldFallBack,
} = await import("../src/_model-fallback.ts");

function assistant(
  overrides: Partial<AssistantMessage> = {},
): AssistantMessage {
  return {
    role: "assistant",
    content: [],
    api: "test-api",
    provider: "codex",
    model: "luna",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "stop",
    timestamp: 0,
    ...overrides,
  };
}

const usageLimit = assistant({
  stopReason: "error",
  errorMessage: "Codex error: The usage limit has been reached",
});

type Handler = (event: any, ctx: any) => unknown;

/** A fake Pi that records handlers, model switches, and thinking levels. */
function fakePi(unavailable: readonly string[] = []) {
  const handlers = new Map<string, Handler[]>();
  const switched: string[] = [];
  const thinking: string[] = [];
  const pi = {
    on(event: string, handler: Handler) {
      handlers.set(event, [...(handlers.get(event) ?? []), handler]);
    },
    async setModel(model: { provider: string; id: string }) {
      const ref = `${model.provider}/${model.id}`;
      if (unavailable.includes(ref)) return false;
      switched.push(ref);
      return true;
    },
    setThinkingLevel(level: string) {
      thinking.push(level);
    },
  };
  const ctx = {
    model: { provider: "codex", id: "luna", contextWindow: 200_000 },
    modelRegistry: {
      find: (provider: string, id: string) =>
        provider === "missing" ? undefined : { provider, id },
    },
  };
  const emit = async (event: string, payload: unknown) => {
    let result: unknown;
    for (const handler of handlers.get(event) ?? [])
      result = await handler(payload, ctx);
    return result;
  };
  const settle = (outcome = "error") =>
    emit("agent_before_settle", {
      type: "agent_before_settle",
      outcome,
      entries: [],
      continue: false,
    }) as Promise<{ entries: any[]; continue: boolean } | undefined>;
  return { pi: pi as any, handlers, switched, thinking, emit, settle };
}

describe("model fallback rule", () => {
  const base = {
    outcome: "error" as const,
    lastAssistant: usageLimit,
    contextWindow: 200_000,
    parentWillRelaunch: false,
  };

  test("falls back on any model error Pi gave up on, whatever its wording", () => {
    expect(shouldFallBack(base)).toBe(true);
    expect(
      shouldFallBack({
        ...base,
        lastAssistant: assistant({
          stopReason: "error",
          errorMessage: "401 invalid api key",
        }),
      }),
    ).toBe(true);
  });

  test("never falls back on success, abort, context overflow, or a parent relaunch", () => {
    expect(shouldFallBack({ ...base, outcome: "completed" })).toBe(false);
    expect(
      shouldFallBack({
        ...base,
        outcome: "aborted",
        lastAssistant: assistant({ stopReason: "aborted" }),
      }),
    ).toBe(false);
    expect(
      shouldFallBack({
        ...base,
        lastAssistant: assistant({
          stopReason: "error",
          errorMessage: "prompt is too long: 250000 tokens > 200000 maximum",
        }),
      }),
    ).toBe(false);
    expect(shouldFallBack({ ...base, parentWillRelaunch: true })).toBe(false);
  });
});

describe("in-session model fallback", () => {
  test("switches to the next candidate and asks Pi for one more turn", async () => {
    const f = fakePi();
    registerModelFallback(f.pi, {
      fallbacks: ["glm/flash:max", "gemini/neon"],
      parentWillRelaunch: () => false,
    });
    await f.emit("message_end", { message: usageLimit });
    const result = await f.settle();

    expect(f.switched).toEqual(["glm/flash"]);
    expect(f.thinking).toEqual(["max"]);
    expect(result?.continue).toBe(true);
    expect(result?.entries).toHaveLength(1);
    expect(result?.entries[0]).toMatchObject({
      type: "custom_message",
      customType: MODEL_FALLBACK_MESSAGE_TYPE,
      display: true,
    });
    expect(result?.entries[0].content).toContain("codex/luna");
    expect(result?.entries[0].content).toContain("usage limit");
    expect(result?.entries[0].content).toContain("glm/flash:max");

    // The next failure moves on; once the list is empty the run fails normally.
    await f.emit("message_end", { message: usageLimit });
    expect((await f.settle())?.continue).toBe(true);
    expect(f.switched).toEqual(["glm/flash", "gemini/neon"]);
    await f.emit("message_end", { message: usageLimit });
    expect(await f.settle()).toBeUndefined();
  });

  test("skips candidates Pi cannot resolve or authenticate", async () => {
    const f = fakePi(["glm/flash"]);
    registerModelFallback(f.pi, {
      fallbacks: ["missing/model", "glm/flash", "gemini/neon"],
      parentWillRelaunch: () => false,
    });
    await f.emit("message_end", { message: usageLimit });
    expect((await f.settle())?.continue).toBe(true);
    expect(f.switched).toEqual(["gemini/neon"]);
  });

  test("leaves the run alone when it succeeded or the parent will relaunch", async () => {
    const f = fakePi();
    let relaunch = true;
    registerModelFallback(f.pi, {
      fallbacks: ["glm/flash"],
      parentWillRelaunch: () => relaunch,
    });
    await f.emit("message_end", { message: usageLimit });
    expect(await f.settle()).toBeUndefined();
    relaunch = false;
    await f.emit("message_end", { message: assistant() });
    expect(await f.settle("completed")).toBeUndefined();
    expect(f.switched).toEqual([]);
  });

  test("registers nothing without remaining candidates", () => {
    const f = fakePi();
    registerModelFallback(f.pi, {
      fallbacks: [],
      parentWillRelaunch: () => false,
    });
    expect(f.handlers.size).toBe(0);
  });
});

describe("bounded child fallback", () => {
  const env = { [MODEL_FALLBACKS_ENV]: JSON.stringify(["glm/flash"]) };

  test("defers to the parent's relaunch until the child shows tool activity", async () => {
    const f = fakePi();
    registerBoundedModelFallback(f.pi, env);
    await f.emit("message_end", { message: usageLimit });
    expect(await f.settle()).toBeUndefined();

    await f.emit("message_end", {
      message: assistant({
        content: [{ type: "toolCall", id: "t", name: "read", arguments: {} }],
        stopReason: "toolUse",
      }),
    });
    await f.emit("message_end", { message: usageLimit });
    expect((await f.settle())?.continue).toBe(true);
    expect(f.switched).toEqual(["glm/flash"]);
  });
});

describe("fallback list transport", () => {
  test("children receive only their own list, never a parent's", () => {
    const trace = createDelegationTrace("parent", "call", {});
    const inherited = { [MODEL_FALLBACKS_ENV]: '["parent/model"]' };
    expect(
      buildSubagentEnvironment(trace, inherited)[MODEL_FALLBACKS_ENV],
    ).toBe("");
    expect(
      decodeModelFallbacks(
        buildSubagentEnvironment(trace, inherited, ["a/b:high", "c/d"])[
          MODEL_FALLBACKS_ENV
        ],
      ),
    ).toEqual(["a/b:high", "c/d"]);
  });

  test("malformed input means no fallbacks", () => {
    expect(decodeModelFallbacks(undefined)).toEqual([]);
    expect(decodeModelFallbacks("not json")).toEqual([]);
    expect(decodeModelFallbacks('{"a":1}')).toEqual([]);
    expect(decodeModelFallbacks('["a/b", 3, " "]')).toEqual(["a/b"]);
  });
});
