import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import tabName from "../src/index.ts";

type Handler = (event: unknown, ctx: ExtensionContext) => unknown;

const PROMPT =
  "my postgres queries are hanging, there's a lock on the orders table";
const FLASH_LITE = "google/gemini-flash-lite-latest";
const HAIKU = "claude-code/claude-haiku-5-5";
const DECISION = "google-decisions/gemini-decision-2";

interface Options {
  name?: string;
  decision?: "ok" | "missing" | "error";
  /** Logged-in chat models and their reply; "error" fails the request. */
  chat?: Record<string, string>;
  mode?: string;
  herdrLabel?: string;
  /** Earlier user prompts already in the session branch. */
  history?: string[];
  cwd?: string;
  /** Neuralyzer for this session; omitted means not installed. */
  neuralyzer?: "off" | "on" | "locked" | "stale-extension";
  /** Neuralyzer's synthetic scrub; throwing or returning wrong counts fails it. */
  scrub?: (texts: string[]) => string[] | Promise<string[]>;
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
    getCommands: () =>
      options.neuralyzer ? [{ source: "extension", name: "neuralyzer" }] : [],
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
    return { provider: ref.slice(0, slash), id: ref.slice(slash + 1) };
  });
  /** Everything any model was sent, to prove only keywords leave. */
  const sent: string[] = [];
  const classify = vi.fn(async (_model: unknown, context: any) => {
    sent.push(JSON.stringify(context));
    if (decision === "error") return { stopReason: "error", answers: {} };
    const scores: Record<string, number> = {
      postgres: 0.9,
      lock: 0.95,
      orders: 0.8,
    };
    const answers: Record<string, unknown> = {};
    for (const [key, question] of Object.entries<any>(context.questions)) {
      const word = (
        /"(.+?)"/.exec(question.instructions)?.[1] ?? ""
      ).toLowerCase();
      answers[key] = { type: "bool", probability: scores[word] ?? 0.1 };
    }
    return { stopReason: "stop", answers };
  });
  const asked: string[] = [];
  const streamSimple = vi.fn(
    (model: { provider: string; id: string }, context: any) => ({
      result: async () => {
        const ref = `${model.provider}/${model.id}`;
        asked.push(ref);
        sent.push(JSON.stringify(context.messages));
        const reply = chat[ref];
        if (reply === "error") return { stopReason: "error", content: [] };
        return { stopReason: "stop", content: [{ type: "text", text: reply }] };
      },
    }),
  );
  const sessionManager = {
    getSessionId: () => "synthetic-session",
    getBranch: () =>
      (options.history ?? []).map((text) => ({
        type: "message",
        message: { role: "user", content: [{ type: "text", text }] },
      })),
  };
  const scrubbed: string[][] = [];
  if (options.neuralyzer && options.neuralyzer !== "stale-extension") {
    registerNeuralyzer(sessionManager, options.neuralyzer, async (texts) => {
      scrubbed.push(texts);
      return options.scrub
        ? options.scrub(texts)
        : texts.map((t) => t.replaceAll("ops@example.com", "[EMAIL_1]"));
    });
  }
  const ctx = {
    mode: options.mode ?? "tui",
    cwd: options.cwd ?? workFolder("api"),
    sessionManager,
    modelRegistry: {
      findOfType: (_type: string, provider: string, id: string) =>
        decision !== "missing" && `${provider}/${id}` === DECISION
          ? {
              provider,
              id,
              api: "google-gemini-decisions",
              baseUrl: "https://example.invalid",
            }
          : undefined,
      find: (provider: string, id: string) => {
        const m = models.find((m) => m.provider === provider && m.id === id);
        return (
          m && {
            ...m,
            api: "openai-completions",
            baseUrl: "https://example.invalid",
          }
        );
      },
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
  return {
    pi,
    emit,
    prompt,
    classify,
    streamSimple,
    asked,
    sent,
    scrubbed,
    exec,
  };
}

/** A real folder outside any vault, since unresolvable paths stay local. */
function workFolder(name: string) {
  const dir = join(mkdtempSync(join(tmpdir(), "work-")), name);
  mkdirSync(dir);
  return dir;
}

/**
 * Registers a synthetic pi-neuralyzer owner the way the real extension does,
 * through guardV1's shared registry, so the real guard code runs in tests.
 */
function registerNeuralyzer(
  manager: object,
  mode: "off" | "on" | "locked",
  scrub: (texts: string[]) => Promise<string[]>,
) {
  const key = Symbol.for("@pi-kaush/pi-neuralyzer/guard");
  const store = globalThis as unknown as Record<
    symbol,
    WeakMap<object, unknown>
  >;
  store[key] ??= new WeakMap();
  store[key].set(manager, {
    version: 1,
    id: "synthetic-session",
    mode,
    signal: new AbortController().signal,
    scrub,
  });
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

const optIn = (...models: string[]) =>
  useProfiles(
    `extensions:\n  pi-tab-name:\n    candidates:\n${models.map((m) => `      - model: ${m}\n`).join("")}`,
  );

beforeEach(() => useProfiles());

afterEach(() => {
  vi.unstubAllEnvs();
});

test("without opt-in the name is made locally and nothing is sent", async () => {
  const t = setup({
    decision: "ok",
    chat: { [FLASH_LITE]: "unused", [HAIKU]: "unused" },
  });
  await t.emit("session_start");
  await t.prompt();
  expect(t.streamSimple).not.toHaveBeenCalled();
  expect(t.classify).not.toHaveBeenCalled();
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres queries hanging");
});

test("an opted-in model receives the prompt as typed", async () => {
  optIn(FLASH_LITE);
  const t = setup({ chat: { [FLASH_LITE]: "Postgres Orders Lock" } });
  const typed =
    "email ops@example.com about invoice 48213, the postgres lock on orders";
  await t.emit("session_start");
  await t.prompt(`<skill name="tdd">long skill body</skill> ${typed}`);
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres orders lock");
  const sent = t.sent.join(" ");
  expect(sent).toContain(typed);
  expect(sent).not.toContain("long skill body");
});

test("without opt-in no prompt text leaves, even with identifiers", async () => {
  const t = setup({ chat: { [FLASH_LITE]: "unused" } });
  await t.emit("session_start");
  await t.prompt(
    "email ops@example.com about invoice 48213 and the postgres lock",
  );
  expect(t.sent).toEqual([]);
  expect(t.pi.setSessionName).toHaveBeenCalledWith("email invoice postgres");
});

test("naming runs in the background and never delays the agent", async () => {
  optIn(FLASH_LITE);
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

test("the first usable opted-in model is the only one asked", async () => {
  optIn("openai/not-logged-in", HAIKU, FLASH_LITE);
  const t = setup({
    chat: { [FLASH_LITE]: "unused", [HAIKU]: "Orders Table Lock" },
  });
  await t.emit("session_start");
  await t.prompt();
  expect(t.asked).toEqual([HAIKU]);
  expect(t.pi.setSessionName).toHaveBeenCalledWith("orders table lock");
});

test("a failed opted-in request falls back locally, never to another provider", async () => {
  optIn(FLASH_LITE, HAIKU);
  const t = setup({ chat: { [FLASH_LITE]: "error", [HAIKU]: "unused" } });
  await t.emit("session_start");
  await t.prompt();
  expect(t.asked).toEqual([FLASH_LITE]);
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres queries hanging");
});

test("an opted-in decision model sees the prompt and picks among its keywords", async () => {
  optIn(DECISION);
  const t = setup({ decision: "ok" });
  await t.emit("session_start");
  await t.prompt();
  expect(t.classify).toHaveBeenCalledTimes(1);
  expect(t.sent.join(" ")).toContain("there's a lock on the");
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres lock orders");
});

test("an invalid profiles.yaml means local naming", async () => {
  useProfiles("extensions: [not, a, map]\n");
  const t = setup({ chat: { [FLASH_LITE]: "unused" } });
  await t.emit("session_start");
  await t.prompt();
  expect(t.streamSimple).not.toHaveBeenCalled();
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres queries hanging");
});

test("inside an Obsidian vault nothing is sent, even when opted in", async () => {
  optIn(FLASH_LITE);
  const vault = mkdtempSync(join(tmpdir(), "vault-"));
  mkdirSync(join(vault, ".obsidian"));
  mkdirSync(join(vault, "notes"));
  const t = setup({
    cwd: join(vault, "notes"),
    chat: { [FLASH_LITE]: "unused" },
  });
  await t.emit("session_start");
  await t.prompt();
  expect(t.streamSimple).not.toHaveBeenCalled();
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres queries hanging");
});

test("a resumed unnamed session is named locally from its first prompt", async () => {
  optIn(FLASH_LITE);
  const t = setup({
    history: ["hi", "rotate the staging certificates before friday"],
    chat: { [FLASH_LITE]: "unused" },
  });
  await t.emit("session_start", { reason: "resume" });
  await t.prompt("now check the load balancer config");
  expect(t.streamSimple).not.toHaveBeenCalled();
  expect(t.pi.setSessionName).toHaveBeenCalledWith(
    "rotate staging certificates",
  );
});

test("a fork replaces its inherited name from the fork's first prompt", async () => {
  optIn(FLASH_LITE);
  const t = setup({
    name: "parent topic",
    history: ["the parent's original prompt about kafka"],
    chat: { [FLASH_LITE]: "Postgres Orders Lock" },
  });
  await t.emit("session_start", { reason: "fork" });
  await t.prompt();
  expect(t.sent.join(" ")).toContain("postgres");
  expect(t.sent.join(" ")).not.toContain("kafka");
  expect(t.pi.getSessionName()).toBe("postgres orders lock");
});

test("a /name inside a fork wins over naming", async () => {
  const t = setup({ name: "parent topic" });
  await t.emit("session_start", { reason: "fork" });
  t.pi.setSessionName("fork topic");
  await t.prompt();
  expect(t.pi.getSessionName()).toBe("fork topic");
});

test("a failed attempt is not repeated on later prompts", async () => {
  optIn(FLASH_LITE);
  const t = setup({ chat: { [FLASH_LITE]: "error" } });
  await t.emit("session_start");
  await t.prompt();
  await t.prompt("another prompt about kafka consumers");
  expect(t.asked).toEqual([FLASH_LITE]);
  expect(t.pi.setSessionName).toHaveBeenCalledTimes(1);
});

test("a manually named session is left alone", async () => {
  optIn(FLASH_LITE);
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
  optIn(FLASH_LITE);
  const t = setup({ chat: { [FLASH_LITE]: "Postgres orders lock" } });
  await t.emit("session_start");
  await t.emit("before_agent_start", { prompt: PROMPT });
  t.pi.setSessionName("my own name");
  await settle();
  expect(t.pi.setSessionName).toHaveBeenCalledTimes(1);
  expect(t.pi.getSessionName()).toBe("my own name");
});

test("short prompts wait for the first prompt with real words", async () => {
  const t = setup();
  await t.emit("session_start");
  await t.prompt("hi");
  expect(t.pi.setSessionName).not.toHaveBeenCalled();
  await t.prompt();
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres queries hanging");
});

test("headless runs never name", async () => {
  optIn(FLASH_LITE);
  const t = setup({ mode: "print", chat: { [FLASH_LITE]: "unused" } });
  await t.emit("session_start");
  await t.prompt();
  expect(t.streamSimple).not.toHaveBeenCalled();
  expect(t.pi.setSessionName).not.toHaveBeenCalled();
});

test("generated names are lowercase, acronyms included", async () => {
  optIn(FLASH_LITE);
  const t = setup({ chat: { [FLASH_LITE]: "API PR Review for iOS" } });
  await t.emit("session_start");
  await t.prompt("review the API PR for the iOS client");
  expect(t.pi.setSessionName).toHaveBeenCalledWith("api pr review for ios");
});

test("local names are lowercase too", async () => {
  const t = setup();
  await t.emit("session_start");
  await t.prompt("review the API PR for the iOS client");
  expect(t.pi.setSessionName).toHaveBeenCalledWith("api pr ios");
});

test("names typed with /name keep their case", async () => {
  const t = setup();
  await t.emit("session_start");
  t.pi.setSessionName("API Migration Q3");
  await t.prompt();
  expect(t.pi.getSessionName()).toBe("API Migration Q3");
});

test("outside Herdr no herdr command runs", async () => {
  vi.stubEnv("HERDR_ENV", "");
  const t = setup();
  await t.emit("session_start");
  await t.prompt();
  expect(t.exec).not.toHaveBeenCalled();
});

test("in Herdr a numbered tab gets Pi's title, folder case kept", async () => {
  vi.stubEnv("HERDR_ENV", "1");
  vi.stubEnv("HERDR_TAB_ID", "w1:t2");
  const t = setup({ cwd: workFolder("MyApp") });
  await t.emit("session_start");
  await t.prompt();
  expect(t.exec).toHaveBeenLastCalledWith(
    "herdr",
    ["tab", "rename", "w1:t2", "π - postgres queries hanging - MyApp"],
    { timeout: 1000 },
  );
});

test("in Herdr a hand-labelled tab is left alone", async () => {
  vi.stubEnv("HERDR_ENV", "1");
  vi.stubEnv("HERDR_TAB_ID", "w1:t2");
  const t = setup({ herdrLabel: "logs" });
  await t.emit("session_start");
  await t.prompt();
  expect(t.exec).toHaveBeenCalledTimes(1);
  expect(t.exec.mock.calls[0]?.[1]).toEqual(["tab", "get", "w1:t2"]);
});

test("a resumed session whose new prompt repeats its first one stays local", async () => {
  optIn(FLASH_LITE);
  const t = setup({ history: [PROMPT], chat: { [FLASH_LITE]: "unused" } });
  await t.emit("session_start", { reason: "resume" });
  await t.prompt(PROMPT);
  expect(t.streamSimple).not.toHaveBeenCalled();
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres queries hanging");
});

test("a symlink into an Obsidian vault stays local", async () => {
  optIn(FLASH_LITE);
  const vault = mkdtempSync(join(tmpdir(), "vault-"));
  mkdirSync(join(vault, ".obsidian"));
  mkdirSync(join(vault, "notes"));
  const link = join(mkdtempSync(join(tmpdir(), "outside-")), "notes");
  symlinkSync(join(vault, "notes"), link);
  const t = setup({ cwd: link, chat: { [FLASH_LITE]: "unused" } });
  await t.emit("session_start");
  await t.prompt();
  expect(t.streamSimple).not.toHaveBeenCalled();
});

test("an unresolvable working folder stays local", async () => {
  optIn(FLASH_LITE);
  const t = setup({
    cwd: join(tmpdir(), "does-not-exist-pi-tab-name"),
    chat: { [FLASH_LITE]: "unused" },
  });
  await t.emit("session_start");
  await t.prompt();
  expect(t.streamSimple).not.toHaveBeenCalled();
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres queries hanging");
});

test("a provider that never settles times out to the local name", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    optIn(FLASH_LITE);
    const t = setup({ chat: { [FLASH_LITE]: "unused" } });
    t.streamSimple.mockImplementation(() => ({
      result: () => new Promise(() => {}),
    }));
    await t.emit("session_start");
    await t.prompt();
    expect(t.pi.setSessionName).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_600);
    await settle();
    expect(t.pi.setSessionName).toHaveBeenCalledWith(
      "postgres queries hanging",
    );
  } finally {
    vi.useRealTimers();
  }
});

test("a fork renamed to its inherited name keeps it", async () => {
  const t = setup({ name: "parent topic" });
  await t.emit("session_start", { reason: "fork" });
  t.pi.setSessionName("parent topic");
  await t.prompt();
  expect(t.pi.setSessionName).toHaveBeenCalledTimes(1);
  expect(t.pi.getSessionName()).toBe("parent topic");
});

test("a throwing model registry falls back to the local name", async () => {
  optIn(FLASH_LITE);
  const t = setup({ chat: { [FLASH_LITE]: "unused" } });
  await t.emit("session_start");
  t.streamSimple.mockImplementation(() => {
    throw new Error("provider exploded");
  });
  await t.prompt();
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres queries hanging");
});

test("a throwing setSessionName never escapes as an unhandled rejection", async () => {
  const t = setup();
  t.pi.setSessionName.mockImplementation(() => {
    throw new Error("session closed");
  });
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  try {
    await t.emit("session_start");
    await t.prompt();
    await settle();
    expect(unhandled).not.toHaveBeenCalled();
  } finally {
    process.off("unhandledRejection", unhandled);
  }
});

// Neuralyzer guard: on or locked means scrub-or-nothing.

const IDENTIFIED =
  "email ops@example.com about the postgres lock on the orders table";

for (const mode of ["on", "locked"] as const) {
  test(`with Neuralyzer ${mode}, the listed model gets only the scrubbed prompt`, async () => {
    optIn(FLASH_LITE);
    const t = setup({
      neuralyzer: mode,
      chat: { [FLASH_LITE]: "[EMAIL_1] Postgres Lock" },
    });
    await t.emit("session_start");
    await t.prompt(IDENTIFIED);
    expect(t.scrubbed).toEqual([[IDENTIFIED]]);
    const sent = t.sent.join(" ");
    expect(sent).not.toContain("ops@example.com");
    expect(sent).toContain("[EMAIL_1] about the postgres lock");
    expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres lock");
  });
}

for (const mode of ["on", "locked"] as const) {
  test(`with Neuralyzer ${mode} and no listed model, the session stays unnamed`, async () => {
    const t = setup({ neuralyzer: mode, chat: { [FLASH_LITE]: "unused" } });
    await t.emit("session_start");
    await t.prompt(IDENTIFIED);
    expect(t.scrubbed).toEqual([]);
    expect(t.sent).toEqual([]);
    expect(t.pi.setSessionName).not.toHaveBeenCalled();
  });
}

test("with Neuralyzer on, a failed scrub leaves the session unnamed", async () => {
  optIn(FLASH_LITE);
  const t = setup({
    neuralyzer: "on",
    chat: { [FLASH_LITE]: "unused" },
    scrub: () => {
      throw new Error("service down");
    },
  });
  await t.emit("session_start");
  await t.prompt(IDENTIFIED);
  expect(t.sent).toEqual([]);
  expect(t.pi.setSessionName).not.toHaveBeenCalled();
});

test("with Neuralyzer on, a partial scrub leaves the session unnamed", async () => {
  optIn(FLASH_LITE);
  const t = setup({
    neuralyzer: "on",
    chat: { [FLASH_LITE]: "unused" },
    scrub: () => [],
  });
  await t.emit("session_start");
  await t.prompt(IDENTIFIED);
  expect(t.sent).toEqual([]);
  expect(t.pi.setSessionName).not.toHaveBeenCalled();
});

test("with Neuralyzer on, a failed remote call names from the scrubbed words", async () => {
  optIn(FLASH_LITE);
  const t = setup({
    neuralyzer: "on",
    chat: { [FLASH_LITE]: "error" },
    scrub: (texts) =>
      texts.map((x) =>
        x.replace("ops@example.com", "[EMAIL_1]").replace("postgres", "[DB_1]"),
      ),
  });
  await t.emit("session_start");
  await t.prompt(IDENTIFIED);
  expect(t.asked).toEqual([FLASH_LITE]);
  expect(t.pi.setSessionName).toHaveBeenCalledWith("email lock orders");
});

test("with Neuralyzer on, a decision model sees only the scrubbed prompt", async () => {
  optIn(DECISION);
  const t = setup({ neuralyzer: "on", decision: "ok" });
  await t.emit("session_start");
  await t.prompt(IDENTIFIED);
  expect(t.sent.join(" ")).not.toContain("ops@example.com");
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres lock orders");
});

test("an installed Neuralyzer without the guard blocks every request", async () => {
  optIn(FLASH_LITE);
  const t = setup({
    neuralyzer: "stale-extension",
    chat: { [FLASH_LITE]: "unused" },
  });
  await t.emit("session_start");
  await t.prompt(IDENTIFIED);
  expect(t.sent).toEqual([]);
  expect(t.pi.setSessionName).not.toHaveBeenCalled();
});

test("with Neuralyzer off, the listed model gets the prompt as typed", async () => {
  optIn(FLASH_LITE);
  const t = setup({
    neuralyzer: "off",
    chat: { [FLASH_LITE]: "Postgres Lock" },
  });
  await t.emit("session_start");
  await t.prompt(IDENTIFIED);
  expect(t.scrubbed).toEqual([]);
  expect(t.sent.join(" ")).toContain("ops@example.com");
});

test("with Neuralyzer on, history and the vault never leave", async () => {
  optIn(FLASH_LITE);
  const resumed = setup({
    neuralyzer: "on",
    history: [IDENTIFIED],
    chat: { [FLASH_LITE]: "unused" },
  });
  await resumed.emit("session_start", { reason: "resume" });
  await resumed.prompt("now check the replica");
  expect(resumed.sent).toEqual([]);
  expect(resumed.scrubbed).toEqual([]);
  expect(resumed.pi.setSessionName).not.toHaveBeenCalled();

  const vault = mkdtempSync(join(tmpdir(), "vault-"));
  mkdirSync(join(vault, ".obsidian"));
  const inVault = setup({
    neuralyzer: "on",
    cwd: vault,
    chat: { [FLASH_LITE]: "unused" },
  });
  await inVault.emit("session_start");
  await inVault.prompt(IDENTIFIED);
  expect(inVault.sent).toEqual([]);
  expect(inVault.pi.setSessionName).not.toHaveBeenCalled();
});

// Synthetic sensitive terms that a scrubber masks and a title must never show.
const SENSITIVE = "ask Priya Raman in Fremont about the postgres lock";
const maskPeople = (texts: string[]) =>
  texts.map((x) =>
    x
      .replace("Priya", "[PERSON_1]")
      .replace("Raman", "[PERSON_2]")
      .replace("Fremont", "[CITY_1]"),
  );
const titles = (t: ReturnType<typeof setup>) =>
  t.pi.setSessionName.mock.calls
    .map(([n]) => n)
    .join(" ")
    .toLowerCase();

test("protected titles never contain scrubbed-away terms, from any path", async () => {
  optIn(FLASH_LITE);
  const cases = [
    // The model echoes placeholders back.
    setup({
      neuralyzer: "on",
      scrub: maskPeople,
      chat: { [FLASH_LITE]: "[PERSON_1] Postgres Lock" },
    }),
    // The model fails, so the name comes from scrubbed words.
    setup({
      neuralyzer: "locked",
      scrub: maskPeople,
      chat: { [FLASH_LITE]: "error" },
    }),
    // The scrub fails.
    setup({
      neuralyzer: "on",
      scrub: () => {
        throw new Error("down");
      },
      chat: { [FLASH_LITE]: "unused" },
    }),
    // Blocked: an old extension without the guard.
    setup({ neuralyzer: "stale-extension", chat: { [FLASH_LITE]: "unused" } }),
  ];
  for (const t of cases) {
    await t.emit("session_start");
    await t.prompt(SENSITIVE);
    for (const term of ["priya", "raman", "fremont", "[person", "[city"]) {
      expect(titles(t)).not.toContain(term);
    }
    expect(t.sent.join(" ")).not.toMatch(/Priya|Raman|Fremont/);
  }
  expect(titles(cases[0]!)).toBe("postgres lock");
  expect(titles(cases[1]!)).toBe("ask postgres lock");
});

test("with Neuralyzer off the local name keeps today's behaviour", async () => {
  const t = setup({ neuralyzer: "off" });
  await t.emit("session_start");
  await t.prompt(SENSITIVE);
  expect(t.pi.setSessionName).toHaveBeenCalledWith("ask priya raman");
});

// Pi 1.12 makes before_agent_start a union; custom-message runs have no prompt.

test("a run started by an extension message never names or throws", async () => {
  const t = setup();
  await t.emit("session_start");
  await expect(
    t.emit("before_agent_start", {
      messageType: "custom",
      message: { customType: "x", content: "postgres lock on orders" },
    }),
  ).resolves.toBeUndefined();
  await settle();
  expect(t.pi.setSessionName).not.toHaveBeenCalled();
  // The attempt isn't spent: the user's first real prompt still names it.
  await t.emit("before_agent_start", { messageType: "user", prompt: PROMPT });
  await settle();
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres queries hanging");
});

test("a Pi 1.0 event without messageType still names", async () => {
  const t = setup();
  await t.emit("session_start");
  await t.prompt();
  expect(t.pi.setSessionName).toHaveBeenCalledWith("postgres queries hanging");
});
