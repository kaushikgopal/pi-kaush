import { visibleWidth, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { describe, expect, test, vi } from "vitest";
import registerFooter, { BELOW_FOOTER_PREFIX } from "../src/index.ts";

type Footer = {
  render(width: number): string[];
  dispose(): void;
  invalidate(): void;
  handleMouse(event: TuiMouseEvent): { handled?: boolean } | undefined;
};

type Handler = (event: unknown, context: Record<string, any>) => void;

const theme = {
  fg: (_color: string, text: string) => text,
  style: (text: string, options: { fg?: string; dim?: boolean }) =>
    `${options.dim ? "\x1b[2m" : ""}${options.fg === "dim" ? "\x1b[38;5;245m" : ""}${text}\x1b[22m\x1b[39m`,
};

// Pi's registry names providers for display; unknown IDs fall back to the ID.
const PROVIDER_NAMES: Record<string, string> = {
  "openai-codex": "OpenAI Codex",
  anthropic: "Anthropic",
  google: "Google",
};

type HarnessOptions = {
  entries?: any[];
  contextUsage?: { percent: number | null; contextWindow: number } | undefined;
  statuses?: Map<string, string>;
  model?: Partial<{
    id: string;
    name: string;
    provider: string;
    reasoning: boolean;
    contextWindow: number;
  }>;
  providerCount?: number;
  thinkingLevel?: string;
  cwd?: string;
  session?: string;
  branch?: string;
  footerTheme?: {
    fg(color: string, text: string): string;
    style?(text: string, options: { fg?: string; dim?: boolean }): string;
  };
};

function usageEntry(
  input: number,
  output: number,
  cacheRead = 0,
  cacheWrite = 0,
  totalCost = 0,
) {
  return {
    type: "message",
    message: {
      role: "assistant",
      usage: {
        input,
        output,
        cacheRead,
        cacheWrite,
        totalTokens: input + output + cacheRead + cacheWrite,
        cost: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          total: totalCost,
        },
      },
    },
  };
}

function createHarness(options: HarnessOptions = {}) {
  const handlers = new Map<string, Handler>();
  const commands = new Map<string, (args: string, ctx: unknown) => unknown>();
  const workingVisibility: boolean[] = [];
  const notifications: Array<{ message: string; level: string }> = [];
  const events: Array<{ name: string; data: unknown }> = [];
  const eventHandlers = new Map<string, (data: unknown) => void>();
  let footerFactory:
    | ((tui: any, theme: any, footerData: any) => Footer)
    | undefined;
  let renderRequests = 0;

  registerFooter({
    registerCommand(
      name: string,
      def: { handler: (args: string, ctx: unknown) => unknown },
    ) {
      commands.set(name, def.handler);
    },
    on(event: string, handler: Handler) {
      handlers.set(event, handler);
    },
    getThinkingLevel: () => options.thinkingLevel ?? "off",
    events: {
      on: (name: string, handler: (data: unknown) => void) => {
        eventHandlers.set(name, handler);
        return () => eventHandlers.delete(name);
      },
      emit: (name: string, data: unknown) => {
        events.push({ name, data });
        eventHandlers.get(name)?.(data);
      },
    },
  } as never);

  const context = {
    mode: "tui",
    model: {
      id: "model",
      name: "model",
      provider: "provider",
      reasoning: false,
      contextWindow: 262_000,
      ...options.model,
    },
    modelRegistry: {
      getProviderDisplayName: (provider: string) =>
        PROVIDER_NAMES[provider] ?? provider,
    },
    sessionManager: {
      getCwd: () => options.cwd ?? "/workspace/very/long/project",
      getSessionName: () => options.session ?? "session",
      getEntries: () => options.entries ?? [usageEntry(1, 1, 0, 0, 1.23)],
    },
    getContextUsage: () =>
      "contextUsage" in options
        ? options.contextUsage
        : { percent: 44.6, contextWindow: 262_000 },
    ui: {
      setFooter(factory: typeof footerFactory) {
        footerFactory = factory;
      },
      setWorkingVisible(visible: boolean) {
        workingVisibility.push(visible);
      },
      notify(message: string, level: string) {
        notifications.push({ message, level });
      },
    },
  };

  const fire = (event: string, ctx: Record<string, any> = context) =>
    handlers.get(event)?.({}, ctx);

  return {
    context,
    commands,
    fire,
    emit: (name: string, data: unknown) => eventHandlers.get(name)?.(data),
    notifications,
    events,
    workingVisibility,
    get renderRequests() {
      return renderRequests;
    },
    start(mode = "tui"): Footer {
      fire("session_start", { ...context, mode });
      if (!footerFactory) throw new Error("footer was not registered");
      return footerFactory(
        {
          requestRender() {
            renderRequests++;
          },
        },
        options.footerTheme ?? theme,
        {
          getExtensionStatuses: () => options.statuses ?? new Map(),
          getGitBranch: () => options.branch ?? "branch",
          getAvailableProviderCount: () => options.providerCount ?? 2,
          onBranchChange: () => () => {},
        },
      );
    },
  };
}

/** Full width for left + right: 2-column edge pad on both sides + 2-column gap. */
function widthFor(left: string, right: string): number {
  return 2 + visibleWidth(left) + 2 + visibleWidth(right) + 2;
}

function mainLine(footer: Footer, width: number): string {
  return footer.render(width)[0]!;
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function plain(text: string): string {
  return text.replace(/\x1b(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "");
}

test("exports the below-footer status prefix contract", () => {
  expect(BELOW_FOOTER_PREFIX).toBe("below-footer:");
});

describe("edge padding", () => {
  test("renders footer metadata without a blank separator row", () => {
    const harness = createHarness();
    const footer = harness.start();

    const lines = footer.render(80);
    expect(lines).toHaveLength(1);
    expect(visibleWidth(lines[0] ?? "")).toBe(80);
    expect(lines[0]?.startsWith("  ")).toBe(true);
  });

  test("insets both footer lines by two columns from each edge", () => {
    const harness = createHarness();
    const footer = harness.start();
    harness.commands.get("footer-more-stats")?.("on", harness.context);

    const lines = footer.render(80);
    expect(lines).toHaveLength(2);
    expect(lines[0]).not.toContain("provider");
    expect(lines[1]).toContain("(provider)");
    for (const line of lines) {
      expect(visibleWidth(line)).toBe(80);
      expect(line.startsWith("  ")).toBe(true);
      expect(line.endsWith("  ")).toBe(true);
      expect(line[2]).not.toBe(" ");
    }
  });

  test("does not repeat the provider in stats when it fits on the main row", () => {
    const harness = createHarness({ model: { provider: "openai-codex" } });
    const footer = harness.start();
    harness.commands.get("footer-more-stats")?.("on", harness.context);

    const [main, stats] = footer.render(120);
    expect(main).toContain("OpenAI Codex • model");
    expect(stats?.trim()).toBe("↑1 ↓1");
  });

  test("drops the inset and uses the full width below the threshold", () => {
    const footer = createHarness().start();
    for (const width of [4, 3]) {
      const line = mainLine(footer, width);
      expect(visibleWidth(line)).toBeLessThanOrEqual(width);
      expect(line.startsWith(" ")).toBe(false);
      expect(visibleWidth(line.trimEnd())).toBeGreaterThan(1);
    }

    const line = mainLine(footer, 1);
    expect(visibleWidth(line)).toBeLessThanOrEqual(1);
    expect(line.startsWith(" ")).toBe(false);
  });
});

describe("narrow footer degradation", () => {
  test("drops path, cost, session and branch in order", () => {
    const footer = createHarness().start();
    const right = "model";
    const rows = [
      "/workspace/very/long/project (branch) • session $1.23 • 45%/262k",
      "project (branch) • session $1.23 • 45%/262k",
      "project (branch) • session 45%/262k",
      "project (branch) 45%/262k",
      "project 45%/262k",
    ];
    for (const left of rows)
      expect(mainLine(footer, widthFor(left, right)).trim()).toBe(
        `${left}  ${right}`,
      );
  });

  test("tightens separators after cost drops and before session drops", () => {
    const footer = createHarness({
      model: { reasoning: true },
      thinkingLevel: "high",
      statuses: new Map([["priority:workers", "2 workers"]]),
    }).start();
    expect(mainLine(footer, 120)).toContain(
      "2 workers • provider • model • high",
    );
    let widest = 0;
    for (let width = 120; width > 0 && !widest; width--)
      if (plain(mainLine(footer, width)).includes("2 workers• "))
        widest = width;
    const tight = plain(mainLine(footer, widest));
    const loose = plain(mainLine(footer, widest + 1));
    expect(loose).toContain("2 workers • model • hi");
    expect(tight).toContain("2 workers• model• hi");
    expect(tight).not.toContain("$1.23");
    expect(tight).toContain("session");
  });

  test.each([
    ["GPT-6.2 Sol", "6.2 Sol", "Sol"],
    ["Claude Opus 5.5", "Opus 5.5", "Opus"],
    ["Gemini 4 Neon", "4 Neon", "Neon"],
  ])("shortens %s to %s then %s", (name, compact, nickname) => {
    const footer = createHarness({
      model: { name, reasoning: true },
      thinkingLevel: "high",
    }).start();
    expect(mainLine(footer, 120)).toContain(`${name} • high`);
    expect(mainLine(footer, widthFor("45%", `${compact}• hi`))).toContain(
      `${compact}• hi`,
    );
    expect(mainLine(footer, widthFor("45%", `${nickname}• hi`))).toContain(
      `${nickname}• hi`,
    );
    expect(mainLine(footer, widthFor("45%", nickname))).toContain(nickname);
  });

  test("drops thinking before clipping a custom model", () => {
    const footer = createHarness({
      model: { name: "Custom Reasoning Model", reasoning: true },
      thinkingLevel: "medium",
    }).start();
    expect(plain(mainLine(footer, 16)).trim()).toBe("Custom Reas…");
  });

  test("shortens an active agent to its emoji before dropping it", () => {
    const footer = createHarness({
      statuses: new Map([["active-agent", "\x1b[1m\x1b[33m🧑‍💻 coder\x1b[0m"]]),
    }).start();
    expect(plain(mainLine(footer, 120))).toContain(
      "🧑‍💻 coder • provider • model",
    );
    const rows = Array.from({ length: 120 }, (_, i) =>
      plain(mainLine(footer, 120 - i)),
    );
    expect(
      rows.some((line) => line.includes("🧑‍💻") && !line.includes("coder")),
    ).toBe(true);
    expect(rows.at(-1)).not.toContain("🧑‍💻");
    for (let width = 1; width <= 120; width++)
      expect(visibleWidth(mainLine(footer, width))).toBeLessThanOrEqual(width);
  });

  test("hides an agent without an emoji at the variant step", () => {
    const footer = createHarness({
      statuses: new Map([["active-agent", "Working…"]]),
    }).start();
    expect(mainLine(footer, 120)).toContain("Working…");
    expect(mainLine(footer, 25)).not.toContain("Working…");
    expect(mainLine(footer, 25)).toContain("model");
  });
});
describe("usage and context", () => {
  test("calculates the cache hit rate from cumulative usage", () => {
    const harness = createHarness({
      entries: [usageEntry(100, 10, 900), usageEntry(900, 20, 100, 1_000)],
    });
    const footer = harness.start();
    harness.commands.get("footer-more-stats")?.("on", harness.context);

    expect(footer.render(100)[1]).toContain("↑1.0k ↓30 ¢33.3%");
  });

  test("counts entries appended between renders and tolerates malformed usage", () => {
    const entries: any[] = [usageEntry(100, 10, 0, 0, 0.5)];
    const harness = createHarness({ entries });
    const footer = harness.start();
    harness.commands.get("footer-more-stats")?.("on", harness.context);
    expect(footer.render(100)[1]).toContain("↑100 ↓10");

    entries.push(usageEntry(900, 20, 0, 0, 1));
    entries.push({
      type: "message",
      message: { role: "assistant", usage: {} },
    });
    entries.push({ type: "compaction", usage: { input: 1_000, output: 0 } });
    expect(footer.render(100)[1]).toContain("↑2.0k ↓30");
    expect(mainLine(footer, 100)).toContain("$1.50");

    // A shorter entry list is a different history; totals start over.
    entries.splice(0, entries.length, usageEntry(5, 6));
    expect(footer.render(100)[1]).toContain("↑5 ↓6");
  });

  test.each([
    [undefined, "?/262k"],
    [{ percent: null, contextWindow: 262_000 }, "?/262k"],
  ])("renders unavailable context as unknown", (contextUsage, expected) => {
    const footer = createHarness({ contextUsage }).start();
    const line = mainLine(footer, 100);

    expect(line).toContain(expected);
    expect(line).not.toContain("0.0%/262k");
  });

  test.each([
    [59.9, "muted"],
    [60, "warning"],
    [80, "error"],
  ])("colors %s%% context as %s", (percent, expectedColor) => {
    const footer = createHarness({
      contextUsage: { percent, contextWindow: 262_000 },
      footerTheme: {
        fg: (color, text) => `[${color}]${text}[/${color}]`,
      },
    }).start();

    expect(mainLine(footer, 200)).toContain(
      `[${expectedColor}]${Math.round(percent)}%/262k[/${expectedColor}]`,
    );
  });
});

describe("below-footer status rows", () => {
  test("renders sanitized rows below the main footer when stats are hidden", () => {
    const statuses = new Map([
      [
        "below-footer:managed-subagents",
        "\x1b[31;1m🧪 表 worker\x1b[0m\r\n second\trow\u0001\x1b]0;hidden title\x07",
      ],
    ]);
    const footer = createHarness({ statuses }).start();

    const lines = footer.render(80);
    expect(lines).toHaveLength(3);
    expect(plain(lines[0] ?? "")).not.toContain("worker");
    expect(plain(lines[1] ?? "")).toContain("🧪 表 worker");
    expect(plain(lines[2] ?? "")).toContain("second row");
    expect(plain(lines[2] ?? "")).not.toContain("hidden title");
    for (const line of lines) {
      expect(line.startsWith("  ")).toBe(true);
      expect(line.endsWith("  ")).toBe(true);
      expect(visibleWidth(line)).toBe(80);
    }

    for (const width of [1, 2, 3, 4, 5, 8, 12, 40]) {
      for (const line of footer.render(width))
        expect(visibleWidth(line)).toBeLessThanOrEqual(width);
    }
  });

  test("puts contributed rows after optional stats without duplicating reserved statuses", () => {
    const statuses = new Map([
      ["below-footer:managed-subagents", "worker row"],
      ["ordinary-extension", "ordinary status"],
      ["mcp", "MCP 1/2"],
    ]);
    const harness = createHarness({ statuses });
    const footer = harness.start();
    harness.commands.get("footer-more-stats")?.("on", harness.context);

    const lines = footer.render(100);
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain("ordinary status");
    expect(lines[1]).toContain("🔌 1/2");
    expect(lines[1]).not.toContain("worker row");
    expect(plain(lines[2] ?? "")).toContain("worker row");
  });

  test.each([
    ["light", "\x1b[38;5;244m"],
    ["dark", "\x1b[38;5;250m"],
  ])("dims contributed rows in the %s theme", (_appearance, dimForeground) => {
    const footer = createHarness({
      statuses: new Map([["below-footer:workers", "\x1b[31mworker\x1b[0m"]]),
      footerTheme: {
        fg: (_color, text) => text,
        style: (text, options) =>
          `${options.dim ? "\x1b[2m" : ""}${options.fg === "dim" ? dimForeground : ""}${text}\x1b[22m\x1b[39m`,
      },
    }).start();

    const row = footer.render(80)[1] ?? "";
    expect(row).toContain("\x1b[2m");
    expect(row).toContain(dimForeground);
    expect(row).not.toContain("\x1b[31m");
    expect(plain(row)).toContain("worker");
  });

  test("removes contributed rows when their status is cleared", () => {
    const statuses = new Map([["below-footer:workers", "worker row"]]);
    const footer = createHarness({ statuses }).start();

    expect(footer.render(80)).toHaveLength(2);
    statuses.clear();
    expect(footer.render(80)).toHaveLength(1);
  });
});

describe("priority statuses", () => {
  test("uses Neuralyzer's variant while keeping its click target", () => {
    const statuses = new Map([["priority:neuralyzer", "🛡️ On · Locked"]]);
    const harness = createHarness({ statuses });
    harness.emit("status:variants", {
      key: "priority:neuralyzer",
      text: "🛡️ On · Locked",
      variants: ["🛡️🔒"],
    });
    const footer = harness.start();
    expect(plain(mainLine(footer, 80))).toContain("🛡️ On · Locked");
    const line = plain(mainLine(footer, 23));
    expect(line).toContain("🛡️🔒• model");
    const x = visibleWidth(line.slice(0, line.indexOf("🛡️")));
    expect(
      footer.handleMouse({
        type: "click",
        button: "left",
        x,
        y: 0,
        screenX: x,
        screenY: 0,
        width: 23,
        height: 1,
        shift: false,
        alt: false,
        ctrl: false,
      }),
    ).toEqual({ handled: true });
    expect(harness.events).toEqual([
      { name: "status:activate", data: { key: "priority:neuralyzer" } },
    ]);
    for (let width = 1; width <= 80; width++)
      expect(visibleWidth(mainLine(footer, width))).toBeLessThanOrEqual(width);
  });

  test("ignores stale variants and uses the latest matching event", () => {
    const statuses = new Map([["priority:test", "a long status"]]);
    const harness = createHarness({ statuses });
    const footer = harness.start();
    harness.emit("status:variants", {
      key: "priority:test",
      text: "a long status",
      variants: ["  first\n badge  ", "x"],
    });
    expect(plain(mainLine(footer, 41))).toContain("first badge");
    expect(plain(mainLine(footer, 18))).toContain("x• model");
    statuses.set("priority:test", "a different long status");
    expect(plain(mainLine(footer, 18))).not.toContain("x• model");
    harness.emit("status:variants", {
      key: "priority:test",
      text: "a different long status",
      variants: ["y"],
    });
    expect(plain(mainLine(footer, 18))).toContain("y• model");
  });

  test("ignores malformed events without replacing a valid entry", () => {
    const statuses = new Map([["priority:test", "a long status"]]);
    const harness = createHarness({ statuses });
    const footer = harness.start();
    harness.emit("status:variants", {
      key: "priority:test",
      text: "a long status",
      variants: ["x"],
    });
    for (const data of [
      null,
      [],
      {},
      { key: 1, text: "a long status", variants: ["y"] },
      { key: "priority:test", text: 1, variants: ["y"] },
      { key: "priority:test", text: "a long status", variants: "y" },
      { key: "priority:test", text: "a long status", variants: ["y", 1] },
    ])
      harness.emit("status:variants", data);
    expect(plain(mainLine(footer, 18))).toContain("x• model");
  });

  test("does not show variants for non-priority statuses on the main line", () => {
    const harness = createHarness({
      statuses: new Map([["other", "a long status"]]),
    });
    harness.emit("status:variants", {
      key: "other",
      text: "a long status",
      variants: ["unique badge"],
    });
    const footer = harness.start();
    expect(plain(mainLine(footer, 80))).not.toContain("unique badge");
    expect(plain(mainLine(footer, 80))).not.toContain("a long status");
  });

  test("promotes sorted statuses ahead of the agent, independently of stats", () => {
    const statuses = new Map([
      ["priority:z", "zulu"],
      ["active-agent", "agent"],
      ["priority:a", "\x1b[31m表 2\x1b[0m"],
      ["other", "ordinary"],
    ]);
    const harness = createHarness({ statuses });
    const footer = harness.start();
    expect(plain(mainLine(footer, 120))).toContain(
      "表 2 • zulu • agent • provider • model",
    );
    harness.commands.get("footer-more-stats")?.("on", harness.context);
    const lines = footer.render(120);
    expect(lines[1]).toContain("ordinary");
    expect(lines[1]).not.toContain("zulu");
    expect(lines[1]).not.toContain("表 2");
    statuses.clear();
    expect(plain(mainLine(footer, 120))).not.toContain("zulu");
  });

  test("keeps priority visible on narrow layouts and fits ANSI and wide text", () => {
    const footer = createHarness({
      statuses: new Map([
        ["priority:a", "\x1b[31m表 2\x1b[0m"],
        ["active-agent", "agent"],
      ]),
    }).start();
    expect(plain(mainLine(footer, 20))).toContain("表 2");
    expect(plain(mainLine(footer, 20))).not.toContain("agent");
    for (let width = 1; width <= 100; width++) {
      for (const line of footer.render(width))
        expect(visibleWidth(line)).toBeLessThanOrEqual(width);
    }
  });

  test("skips oversized statuses without hiding the model or smaller statuses", () => {
    const footer = createHarness({
      statuses: new Map([
        ["priority:a", "long".repeat(30)],
        ["priority:b", "● 2"],
      ]),
    }).start();
    expect(plain(mainLine(footer, 20))).toContain("● 2• model");
    expect(plain(mainLine(footer, 10))).toContain("model");
  });

  test.each([30, 100])(
    "activates only visible priority cells at width %d",
    (width) => {
      const statuses = new Map([
        ["priority:a", "\x1b[31m表 2\x1b[0m"],
        ["priority:b", "next"],
        ["other", "ordinary"],
      ]);
      const harness = createHarness({ statuses });
      const footer = harness.start();
      const line = plain(mainLine(footer, width));
      const nextX = visibleWidth(line.slice(0, line.indexOf("next")));
      const x = visibleWidth(line.slice(0, line.indexOf("表")));
      const click = (overrides: Partial<TuiMouseEvent> = {}) =>
        footer.handleMouse({
          type: "click",
          button: "left",
          x,
          y: 0,
          screenX: x,
          screenY: 0,
          width,
          height: 1,
          shift: false,
          alt: false,
          ctrl: false,
          ...overrides,
        });
      expect(click()).toEqual({ handled: true });
      expect(click({ x: x + 1 })).toEqual({ handled: true });
      expect(click({ x: nextX })).toEqual({ handled: true });
      expect(click({ x: nextX - 1 })).toBeUndefined();
      expect(click({ width: 80 })).toBeUndefined();
      expect(click({ y: 1 })).toBeUndefined();
      expect(click({ type: "press" })).toBeUndefined();
      expect(click({ button: "right" })).toBeUndefined();
      expect(harness.events).toEqual([
        { name: "status:activate", data: { key: "priority:a" } },
        { name: "status:activate", data: { key: "priority:a" } },
        { name: "status:activate", data: { key: "priority:b" } },
      ]);
      statuses.delete("priority:a");
      expect(click()).toBeUndefined();
      footer.invalidate();
      expect(click()).toBeUndefined();
    },
  );
});

describe("extension status and command boundaries", () => {
  test.each([
    ["MCP 2/3", "🔌 2/3"],
    ["3 servers enabled (2 connected)", "🔌 2/3"],
    ["MCP: 4/5 servers", "🔌 4/5"],
  ])("compacts MCP status %s", (status, expected) => {
    const harness = createHarness({
      statuses: new Map([["mcp", status]]),
    });
    const footer = harness.start();
    harness.commands.get("footer-more-stats")?.("on", harness.context);

    expect(footer.render(100)[1]).toContain(expected);
  });

  test.each([
    ["off", "off", "thinkingOff"],
    ["minimal", "min", "thinkingMinimal"],
    ["low", "low", "thinkingLow"],
    ["medium", "med", "thinkingMedium"],
    ["high", "hi", "thinkingHigh"],
    ["xhigh", "xhi", "thinkingXhigh"],
    ["max", "max", "thinkingMax"],
  ])("shows %s thinking as %s in its theme color", (level, label, color) => {
    const footer = createHarness({
      model: { reasoning: true },
      thinkingLevel: level,
      footerTheme: {
        fg: (key, text) => `\x1b[${key === color ? "35" : "0"}m${text}\x1b[0m`,
      },
    }).start();

    expect(mainLine(footer, 120)).toContain(`\x1b[35m${level}\x1b[0m`);
    expect(mainLine(footer, 25)).toContain(`\x1b[35m${label}\x1b[0m`);
  });

  test.each([
    ["GPT-6.2 Sol", "6.2 Sol"],
    ["gpt-6.2-sol", "6.2 sol", true],
    ["Claude Opus 4.8", "Opus 4.8"],
    ["Claude 3.7 Sonnet", "3.7 Sonnet"],
    ["claude-3-5-haiku-20241022", "3.5 haiku", true],
    ["Anthropic: Claude Haiku 5.5", "Haiku 5.5"],
    ["Claude Haiku 4.5 (latest)", "Haiku 4.5"],
    ["Default (Claude Opus 5.5)", "Opus 5.5"],
    ["Gemini 4 Neon", "4 Neon"],
    ["gemini-4-carbon", "4 carbon", true],
    ["Gemini 3.5 Flash", "3.5 Flash"],
    ["Llama 4 Maverick", "Llama 4 Maverick"],
  ])(
    "shows %s in full when it fits and as %s in limited space, without thinking",
    (name, label, useId = false) => {
      const model = useId ? { id: name, name: "" } : { name };
      const footer = createHarness({ model }).start();

      expect(
        mainLine(footer, 120).trimEnd().endsWith(`provider • ${name}`),
      ).toBe(true);
      expect(mainLine(footer, widthFor("45%", label))).toContain(label);
    },
  );

  test("warns without changing state for an invalid stats command", async () => {
    const harness = createHarness();
    const footer = harness.start();
    expect(footer.render(100)).toHaveLength(1);

    await harness.commands.get("footer-more-stats")?.(
      "sometimes",
      harness.context,
    );

    expect(harness.notifications).toEqual([
      {
        message: "Usage: /footer-more-stats [on|off|toggle]",
        level: "warning",
      },
    ]);
    expect(harness.renderRequests).toBe(0);
    expect(footer.render(100)).toHaveLength(1);
  });
});

describe("working state", () => {
  test("never touches native working visibility", () => {
    const harness = createHarness();
    const footer = harness.start();
    harness.fire("agent_start");
    harness.fire("agent_end");
    footer.dispose();
    harness.fire("session_shutdown");
    expect(harness.workingVisibility).toEqual([]);
  });

  test("does not touch native working visibility outside TUI mode", () => {
    const harness = createHarness();
    expect(() => harness.start("rpc")).toThrow("footer was not registered");
    expect(harness.workingVisibility).toEqual([]);

    harness.fire("session_shutdown");
    expect(harness.workingVisibility).toEqual([]);
  });

  test("keeps only the model on the right with no braille indicator", () => {
    const harness = createHarness();
    const footer = harness.start();

    expect(plain(mainLine(footer, 12)).trimEnd()).toMatch(/model$/);
    expect(mainLine(footer, 12)).not.toMatch(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/);
  });
});
describe("weighted ladder and render cache", () => {
  const normalize = (line: string) =>
    plain(line).trim().replace(/ {2,}/g, "  ");

  test("snapshots worst-case and minimal footer transitions", () => {
    const statuses = new Map([
      ["priority:activity", "● 3"],
      ["priority:neuralyzer", "🛡️ On · Locked"],
      ["active-agent", "🧠 stark"],
    ]);
    const harness = createHarness({
      statuses,
      cwd: "/workspace/.trees/project/feature-fix-footer-width-and-tags",
      branch: "feature/fix-footer-width-and-tags",
      session: "Fix footer density on small screens",
      entries: [usageEntry(1, 1, 0, 0, 12.34)],
      contextUsage: { percent: 64.2, contextWindow: 272_000 },
      model: {
        name: "GPT-6.1 Terra",
        provider: "openai-codex",
        reasoning: true,
      },
      thinkingLevel: "xhigh",
    });
    harness.emit("status:variants", {
      key: "priority:neuralyzer",
      text: "🛡️ On · Locked",
      variants: ["🛡️🔒"],
    });
    const worst = harness.start();
    const minimal = createHarness({
      cwd: "p",
      session: "",
      branch: "",
      entries: [],
      model: { name: "model", provider: "", reasoning: false },
    }).start();
    const changes = (footer: Footer) => {
      const rows: string[] = [];
      let previous = "";
      for (let width = 260; width >= 10; width--) {
        const line = normalize(mainLine(footer, width));
        if (line !== previous) rows.push(`${width}: ${line}`);
        previous = line;
      }
      return rows;
    };
    expect(changes(worst)).toMatchInlineSnapshot(`
      [
        "260: /workspace/.trees/project/feature-fix-footer-width-and-tags (feature/fix-footer-width-and-tags) • Fix footer density on small screens $12.34 • 64%/272k  ● 3 • 🛡️ On · Locked • 🧠 stark • OpenAI Codex • GPT-6.1 Terra • xhigh",
        "226: /workspace/.trees/project/feature-fix-footer-width-and-tags (feature/fix-footer-width-and-tags) • Fix footer density on small screens $12.34 • 64%/272k  ● 3 • 🛡️ On · Locked • 🧠 stark • OpenAI Codex • GPT-6.1 Terra • xhi",
        "224: /workspace/.trees/project/feature-fix-footer-width-and-tags (feature/fix-footer-width-and-tags) • Fix footer density on small screens $12.34 • 64%/272k  ● 3 • 🛡️ On · Locked • 🧠 stark • GPT-6.1 Terra • xhi",
        "209: feature-fix-footer-width-and-tags (feature/fix-footer-width-and-tags) • Fix footer density on small screens $12.34 • 64%/272k  ● 3 • 🛡️ On · Locked • 🧠 stark • GPT-6.1 Terra • xhi",
        "183: feature-fix-footer-width-and-tags (feature/fix-footer-width-and-tags) • Fix footer density on small screens 64%/272k  ● 3 • 🛡️ On · Locked • 🧠 stark • GPT-6.1 Terra • xhi",
        "174: feature-fix-footer-width-and-tags (feature/fix-footer-width-and-tags) • Fix footer density on small screens 64%/272k  ● 3• 🛡️ On · Locked• 🧠 stark• GPT-6.1 Terra• xhi",
        "170: feature-fix-footer-width-and-tags (feature/fix-footer-width-and-tags) 64%/272k  ● 3• 🛡️ On · Locked• 🧠 stark• GPT-6.1 Terra• xhi",
        "132: feature-fix-footer-width-and-tags 64%/272k  ● 3• 🛡️ On · Locked• 🧠 stark• GPT-6.1 Terra• xhi",
        "96: feature-fix-footer-width-and-tags 64%/272k  ● 3• 🛡️🔒• 🧠 stark• GPT-6.1 Terra• xhi",
        "86: feature-fix-footer-width-and-tags 64%/272k  ● 3• 🛡️🔒• 🧠• GPT-6.1 Terra• xhi",
        "80: feature-fix-footer-width-and-tags 64%  ● 3• 🛡️🔒• 🧠• GPT-6.1 Terra• xhi",
        "75: feature-fix-footer-width-and-tags 64%  ● 3• 🛡️🔒• 🧠• 6.1 Terra• xhi",
        "71: 64%  ● 3• 🛡️🔒• 🧠• 6.1 Terra• xhi",
        "37: 64%  🛡️🔒• 🧠• 6.1 Terra• xhi",
        "32: 64%  🛡️🔒• 6.1 Terra• xhi",
        "28: 64%  🛡️🔒• Terra• xhi",
        "24: 64%  🛡️🔒• Terra",
        "19: 64%  Terra",
        "13: Terra",
      ]
    `);
    expect(changes(minimal)).toMatchInlineSnapshot(`
      [
        "260: p 45%/262k  model",
        "20: p 45%  model",
        "15: 45%  model",
        "13: model",
      ]
    `);
  });

  test("details never reappear across combinations and widths", () => {
    const failures: string[] = [];
    for (let mask = 0; mask < 128; mask++) {
      // Session, branch and cost only drop from the left; test them together.
      const left = mask & (8 | 16 | 32);
      if (left !== 0 && left !== (8 | 16 | 32)) continue;
      const statuses = new Map<string, string>();
      if (mask & 1) statuses.set("priority:activity", "● 3");
      if (mask & 2) statuses.set("priority:neuralyzer", "🛡️ On · Locked");
      if (mask & 4) statuses.set("active-agent", "🧠 stark");
      const h = createHarness({
        statuses,
        session: mask & 8 ? "session" : "",
        branch: mask & 16 ? "branch" : "",
        entries: mask & 32 ? [usageEntry(1, 1, 0, 0, 1.23)] : [],
        model: { name: "GPT-6.1 Terra", reasoning: Boolean(mask & 64) },
        thinkingLevel: "xhigh",
      });
      h.emit("status:variants", {
        key: "priority:neuralyzer",
        text: "🛡️ On · Locked",
        variants: ["🛡️🔒"],
      });
      const footer = h.start();
      const details = [
        (s: string) =>
          s.includes("/workspace/") ? 2 : s.includes("project") ? 1 : 0,
        (s: string) => Number(s.includes("(branch)")),
        (s: string) => Number(s.includes("session")),
        (s: string) => Number(s.includes("$1.23")),
        (s: string) => Number(s.includes("● 3")),
        (s: string) =>
          s.includes("On · Locked") ? 2 : s.includes("🛡️🔒") ? 1 : 0,
        (s: string) => (s.includes("🧠 stark") ? 2 : s.includes("🧠") ? 1 : 0),
        (s: string) => (s.includes("45%/262k") ? 2 : s.includes("45%") ? 1 : 0),
        (s: string) =>
          s.includes("GPT-6.1 Terra")
            ? 3
            : s.includes("6.1 Terra")
              ? 2
              : s.includes("Terra")
                ? 1
                : 0,
        (s: string) => (s.includes("xhigh") ? 2 : s.includes("xhi") ? 1 : 0),
        (s: string) => Number(s.includes("provider")),
      ];
      let previous = details.map(() => Infinity);
      for (let width = 220; width >= 10; width--) {
        const line = plain(mainLine(footer, width));
        if (visibleWidth(line) > width)
          failures.push(`mask ${mask} width ${width} overflows`);
        const current = details.map((detail) => detail(line));
        current.forEach((value, i) => {
          if (value > previous[i]!)
            failures.push(`mask ${mask} width ${width} detail ${i} returns`);
        });
        previous = current;
      }
    }
    expect(failures).toEqual([]);
  });

  test("neuralyzer outlasts activity and context outlasts all details", () => {
    const statuses = new Map([
      ["priority:activity", "● 3"],
      ["priority:neuralyzer", "🛡️ On · Locked"],
      ["active-agent", "🧠 stark"],
    ]);
    const h = createHarness({
      statuses,
      model: { name: "GPT-6.1 Terra", reasoning: true },
      thinkingLevel: "xhigh",
    });
    h.emit("status:variants", {
      key: "priority:neuralyzer",
      text: "🛡️ On · Locked",
      variants: ["🛡️🔒"],
    });
    const footer = h.start();
    const lines = Array.from({ length: 211 }, (_, i) =>
      plain(mainLine(footer, 220 - i)),
    );
    expect(
      lines.some((line) => !line.includes("● 3") && line.includes("🛡️🔒")),
    ).toBe(true);
    expect(
      lines.some(
        (line) =>
          line.includes("45%") &&
          line.includes("Terra") &&
          !line.includes("🛡️"),
      ),
    ).toBe(true);
    for (const line of lines) {
      if (
        line.includes("● 3") ||
        line.includes("🛡️") ||
        line.includes("🧠") ||
        line.includes("xhi")
      )
        expect(line).toContain("45%");
    }
  });
  test("caches lines and spans until data, width or theme invalidation changes", () => {
    const statuses = new Map([["priority:test", "badge"]]);
    const fg = vi.fn((_color: string, text: string) => text);
    const h = createHarness({ statuses, footerTheme: { fg } });
    const footer = h.start();
    const first = footer.render(120);
    const calls = fg.mock.calls.length;
    expect(footer.render(120)).toBe(first);
    expect(fg).toHaveBeenCalledTimes(calls);
    statuses.set("priority:test", "new badge");
    expect(footer.render(120)[0]).toContain("new badge");
    expect(fg.mock.calls.length).toBeGreaterThan(calls);
    const changed = fg.mock.calls.length;
    footer.render(119);
    expect(fg.mock.calls.length).toBeGreaterThan(changed);
    const resized = fg.mock.calls.length;
    footer.invalidate();
    footer.render(119);
    expect(fg.mock.calls.length).toBeGreaterThan(resized);
  });
});
