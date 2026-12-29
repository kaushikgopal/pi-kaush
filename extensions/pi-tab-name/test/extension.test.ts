import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import tabName from "../src/index.ts";

type Handler = (event: unknown, ctx: ExtensionContext) => unknown;

const PROMPT =
  "my postgres queries are hanging, there's a lock on the orders table";
const FLASH_LITE = "google/gemini-flash-lite-latest";
const HAIKU = "anthropic/claude-haiku-5-5";
const GEMMA = "google/gemma-4-31b-it";

const PRICES: Record<string, { input: number; output: number }> = {
  [FLASH_LITE]: { input: 0.3, output: 2.5 },
  [HAIKU]: { input: 0.1, output: 0.5 },
  [GEMMA]: { input: 0, output: 0 },
};

interface Options {
  name?: string;
  decision?: "ok" | "unsure" | "missing" | "error";
  /** Logged-in chat models and their reply; "error" fails the request. */
  chat?: Record<string, string>;
  mode?: string;
  herdrLabel?: string;
  /** Earlier user prompts already in the session branch. */
  history?: string[];
  cwd?: string;
}

function setup(options: Options = {}) {
  let name = options.name;
  const handlers = new Map<string, Handler>();
  const exec = vi.fn(async (_cmd: string, args: string[]) =>
    args[1] === "get"
      ? {
          code: 0,
          stdout: JSON.stringify({
            result: { tab: { label: options.herdrLabel ?? "2", number: 2 } },
          }),
          stderr: "",
          killed: false,
        }
      : { code: 0, stdout: "", stderr: "", killed: false },
  );
  const pi = {
    on: (event: string, handler: Handler) => handlers.set(event, handler),
    getSessionName: () => name,
    setSessionName: vi.fn((next: string) => {
      name = next;
      void emit("session_info_changed", { name: next });
    }),
    exec,
  };

  const decision = options.decision ?? "missing";
  const chat = options.chat ?? {};
  const models = Object.keys(chat).map((ref) => {
    const slash = ref.indexOf("/");
    return {
      provider: ref.slice(0, slash),
      id: ref.slice(slash + 1),
      input: ["text"],
      cost: PRICES[ref] ?? { input: 1, output: 1 },
    };
  });
  const classify = vi.fn(async (_model: unknown, context: any) => {
    if (decision === "error") return { stopReason: "error", answers: {} };
    const scores: Record<string, number> = {
      postgres: 0.9,
      lock: 0.95,
      orders: 0.8,
      hanging: 0.6,
    };
    const answers: Record<string, unknown> = {};
    for (const [key, question] of Object.entries<any>(context.questions)) {
      const word = (
        /"(.+?)"/.exec(question.instructions)?.[1] ?? ""
      ).toLowerCase();
      const p = decision === "unsure" ? 0.1 : (scores[word] ?? 0.1);
      answers[key] = { type: "bool", probability: p };
    }
    return { stopReason: "stop", answers };
  });
  const asked: string[] = [];
  const streamSimple = vi.fn(
    (model: { provider: string; id: string }, _context: unknown) => ({
      result: async () => {
        const ref = `${model.provider}/${model.id}`;
        asked.push(ref);
        const reply = chat[ref];
        if (reply === "error") return { stopReason: "error", content: [] };
        return { stopReason: "stop", content: [{ type: "text", text: reply }] };
      },
    }),
  );
  const ctx = {
    mode: options.mode ?? "tui",
    cwd: options.cwd ?? "/work/api",
    sessionManager: {
      getBranch: () =>
        (options.history ?? []).map((text) => ({
          type: "message",
          message: { role: "user", content: [{ type: "text", text }] },
        })),
    },
    modelRegistry: {
      getAvailable: () => models,
      isUsingOAuth: () => false,
      findOfType: (_type: string, provider: string) =>
        decision === "missing" || provider !== "google-decisions"
          ? undefined
          : { id: "d" },
      find: (provider: string, id: string) =>
        models.find((m) => m.provider === provider && m.id === id),
      hasConfiguredAuth: () => true,
      classify,
      streamSimple,
    },
  };

  // SAFETY: the extension uses only these ExtensionAPI and context members.
  tabName(pi as unknown as ExtensionAPI);

  async function emit(event: string, payload: unknown = {}) {
    return handlers.get(event)?.(payload, ctx as unknown as ExtensionContext);
  }
  async function prompt(text = PROMPT) {
    await emit("before_agent_start", { prompt: text });
    await settle();
  }
  return { pi, emit, prompt, classify, streamSimple, asked, exec };
}

async function settle() {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
}

/** Points Pi's agent dir at a temp dir holding this profiles.yaml, if any. */
function useProfiles(yaml?: string) {
  const dir = mkdtempSync(join(tmpdir(), "pi-tab-name-"));
  if (yaml !== undefined) writeFileSync(join(dir, "profiles.yaml"), yaml);
  vi.stubEnv("PI_CODING_AGENT_DIR", dir);
}

beforeEach(() => useProfiles());

afterEach(() => {
  vi.unstubAllEnvs();
});

test("Flash-Lite names the session first", async () => {
  const t = setup({
    decision: "ok",
    chat: { [FLASH_LITE]: "Postgres orders lock", [HAIKU]: "unused" },
  });
  await t.emit("session_start");
  await t.prompt();
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres orders lock");
  expect(t.asked).toEqual([FLASH_LITE]);
  expect(t.classify).not.toHaveBeenCalled();
});

test("naming runs in the background and never delays the agent", async () => {
  const t = setup({ chat: { [FLASH_LITE]: "Postgres orders lock" } });
  let release: (() => void) | undefined;
  const gate = new Promise<void>((r) => (release = r));
  const original = t.streamSimple.getMockImplementation()!;
  t.streamSimple.mockImplementationOnce((model, context) => ({
    result: async () => {
      await gate;
      return original(model, context).result();
    },
  }));
  await t.emit("session_start");
  await expect(
    t.emit("before_agent_start", { prompt: PROMPT }),
  ).resolves.toBeUndefined();
  await settle();
  expect(t.pi.setSessionName).not.toHaveBeenCalled();
  release!();
  await settle();
  expect(t.pi.setSessionName).toHaveBeenCalledTimes(1);
});

test("a failed Flash-Lite falls back to the decision model", async () => {
  const t = setup({ decision: "ok", chat: { [FLASH_LITE]: "error" } });
  await t.emit("session_start");
  await t.prompt();
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres lock orders");
});

test("without Google, the cheapest small model you're logged into is used", async () => {
  const t = setup({ chat: { [HAIKU]: "Postgres Lock Debugging" } });
  await t.emit("session_start");
  await t.prompt();
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres lock debugging");
});

test("an unsure decision model hands off to the next model", async () => {
  const t = setup({
    decision: "unsure",
    chat: { [FLASH_LITE]: "error", [HAIKU]: "Orders table lock" },
  });
  await t.emit("session_start");
  await t.prompt();
  expect(t.pi.setSessionName).toHaveBeenCalledWith("orders table lock");
});

test("naming gives up after three failed requests", async () => {
  const t = setup({
    decision: "error",
    chat: { [FLASH_LITE]: "error", [HAIKU]: "error", [GEMMA]: "never asked" },
  });
  await t.emit("session_start");
  await t.prompt();
  expect(t.asked).toEqual([FLASH_LITE, HAIKU]);
  expect(t.classify).toHaveBeenCalledTimes(1);
  expect(t.pi.setSessionName).not.toHaveBeenCalled();
});

test("the profiles.yaml entry goes first", async () => {
  useProfiles(
    `extensions:\n  pi-tab-name:\n    candidates:\n      - model: ${HAIKU}\n`,
  );
  const t = setup({
    chat: { [FLASH_LITE]: "unused", [HAIKU]: "Haiku title here" },
  });
  await t.emit("session_start");
  await t.prompt();
  expect(t.asked).toEqual([HAIKU]);
  expect(t.pi.setSessionName).toHaveBeenCalledWith("haiku title here");
});

test("an unusable profiles.yaml entry is skipped without a request", async () => {
  useProfiles(
    "extensions:\n  pi-tab-name:\n    candidates:\n      - model: openai/not-logged-in\n",
  );
  const t = setup({ chat: { [FLASH_LITE]: "Postgres orders lock" } });
  await t.emit("session_start");
  await t.prompt();
  expect(t.asked).toEqual([FLASH_LITE]);
});

test("an invalid profiles.yaml falls back to the built-in order", async () => {
  useProfiles("extensions: [not, a, map]\n");
  const t = setup({ chat: { [FLASH_LITE]: "Postgres orders lock" } });
  await t.emit("session_start");
  await t.prompt();
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres orders lock");
});

test("a resumed unnamed session is named from its first prompt", async () => {
  const t = setup({
    history: ["hi", "rotate the staging TLS certificates before Friday"],
    chat: { [FLASH_LITE]: "Staging TLS Rotation" },
  });
  const user = vi.fn();
  t.streamSimple.mockImplementation((model, context: any) => {
    user(context.messages[0].content[0].text);
    return {
      result: async () => ({
        stopReason: "stop",
        content: [{ type: "text", text: "Staging TLS Rotation" }],
      }),
    };
  });
  await t.emit("session_start", { reason: "resume" });
  await t.prompt("now check the Q4 estimated payment");
  expect(user.mock.calls[0]?.[0]).toContain(
    "rotate the staging TLS certificates",
  );
  expect(t.pi.setSessionName).toHaveBeenCalledWith("staging tls rotation");
});

test("a fork replaces its inherited name from the fork's first prompt", async () => {
  const t = setup({
    name: "parent topic",
    history: ["the parent's original prompt about kafka"],
    chat: { [FLASH_LITE]: "Postgres orders lock" },
  });
  const user = vi.fn();
  const original = t.streamSimple.getMockImplementation()!;
  t.streamSimple.mockImplementation((model, context: any) => {
    user(context.messages[0].content[0].text);
    return original(model, context);
  });
  await t.emit("session_start", { reason: "fork" });
  await t.prompt();
  expect(user.mock.calls[0]?.[0]).toContain("postgres queries");
  expect(t.pi.getSessionName()).toBe("postgres orders lock");
});

test("a /name inside a fork wins over naming", async () => {
  const t = setup({
    name: "parent topic",
    chat: { [FLASH_LITE]: "unused" },
  });
  await t.emit("session_start", { reason: "fork" });
  t.pi.setSessionName("fork topic");
  await t.prompt();
  expect(t.streamSimple).not.toHaveBeenCalled();
  expect(t.pi.getSessionName()).toBe("fork topic");
});

test("with no usable model nothing happens and nothing retries", async () => {
  const t = setup();
  await t.emit("session_start");
  await t.prompt();
  await t.prompt("another prompt about kafka consumers");
  expect(t.streamSimple).not.toHaveBeenCalled();
  expect(t.classify).not.toHaveBeenCalled();
  expect(t.pi.setSessionName).not.toHaveBeenCalled();
});

test("a failed attempt is not repeated on later prompts", async () => {
  const t = setup({ chat: { [FLASH_LITE]: "error" } });
  await t.emit("session_start");
  await t.prompt();
  await t.prompt("another prompt about kafka consumers");
  expect(t.asked).toEqual([FLASH_LITE]);
});

test("a manually named session never calls a model", async () => {
  const t = setup({
    name: "Release Checklist",
    chat: { [FLASH_LITE]: "unused" },
  });
  await t.emit("session_start");
  await t.prompt();
  expect(t.streamSimple).not.toHaveBeenCalled();
  expect(t.pi.setSessionName).not.toHaveBeenCalled();
});

test("a /name during an attempt wins over the generated name", async () => {
  const t = setup({ chat: { [FLASH_LITE]: "Postgres orders lock" } });
  await t.emit("session_start");
  await t.emit("before_agent_start", { prompt: PROMPT });
  t.pi.setSessionName("my own name");
  await settle();
  expect(t.pi.setSessionName).toHaveBeenCalledTimes(1);
  expect(t.pi.getSessionName()).toBe("my own name");
});

test("short prompts wait for the first prompt with real words", async () => {
  const t = setup({ chat: { [FLASH_LITE]: "Postgres orders lock" } });
  await t.emit("session_start");
  await t.prompt("hi");
  expect(t.streamSimple).not.toHaveBeenCalled();
  await t.prompt();
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres orders lock");
});

test("headless runs never spend a request", async () => {
  const t = setup({ mode: "print", chat: { [FLASH_LITE]: "unused" } });
  await t.emit("session_start");
  await t.prompt();
  expect(t.streamSimple).not.toHaveBeenCalled();
});

test("outside Herdr no herdr command runs", async () => {
  vi.stubEnv("HERDR_ENV", "");
  const t = setup({ chat: { [FLASH_LITE]: "Postgres orders lock" } });
  await t.emit("session_start");
  await t.prompt();
  expect(t.exec).not.toHaveBeenCalled();
});

test("in Herdr a numbered tab gets Pi's title", async () => {
  vi.stubEnv("HERDR_ENV", "1");
  vi.stubEnv("HERDR_TAB_ID", "w1:t2");
  const t = setup({ chat: { [FLASH_LITE]: "Postgres orders lock" } });
  await t.emit("session_start");
  await t.prompt();
  expect(t.exec).toHaveBeenLastCalledWith(
    "herdr",
    ["tab", "rename", "w1:t2", "π - postgres orders lock - api"],
    { timeout: 1000 },
  );
});

test("in Herdr a hand-labelled tab is left alone", async () => {
  vi.stubEnv("HERDR_ENV", "1");
  vi.stubEnv("HERDR_TAB_ID", "w1:t2");
  const t = setup({
    herdrLabel: "logs",
    chat: { [FLASH_LITE]: "Postgres orders lock" },
  });
  await t.emit("session_start");
  await t.prompt();
  expect(t.exec).toHaveBeenCalledTimes(1);
  expect(t.exec.mock.calls[0]?.[1]).toEqual(["tab", "get", "w1:t2"]);
});

test("generated names are lowercase, acronyms included", async () => {
  const t = setup({ chat: { [FLASH_LITE]: "API PR Review for iOS" } });
  await t.emit("session_start");
  await t.prompt("review the API PR for the iOS client");
  expect(t.pi.setSessionName).toHaveBeenCalledWith("api pr review for ios");
});

test("decision-model names are lowercase too", async () => {
  const t = setup({ decision: "ok", chat: { [FLASH_LITE]: "error" } });
  await t.emit("session_start");
  await t.prompt(
    "my Postgres queries are hanging, there's a lock on the Orders table",
  );
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres lock orders");
});

test("names typed with /name keep their case", async () => {
  const t = setup({ chat: { [FLASH_LITE]: "unused" } });
  await t.emit("session_start");
  t.pi.setSessionName("API Migration Q3");
  await t.prompt();
  expect(t.streamSimple).not.toHaveBeenCalled();
  expect(t.pi.getSessionName()).toBe("API Migration Q3");
});

test("in Herdr the folder name keeps its case", async () => {
  vi.stubEnv("HERDR_ENV", "1");
  vi.stubEnv("HERDR_TAB_ID", "w1:t2");
  const t = setup({
    cwd: "/work/MyApp",
    chat: { [FLASH_LITE]: "Postgres Orders Lock" },
  });
  await t.emit("session_start");
  await t.prompt();
  expect(t.exec).toHaveBeenLastCalledWith(
    "herdr",
    ["tab", "rename", "w1:t2", "π - postgres orders lock - MyApp"],
    { timeout: 1000 },
  );
});
