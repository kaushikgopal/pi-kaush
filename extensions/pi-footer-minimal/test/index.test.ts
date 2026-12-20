import { visibleWidth, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { describe, expect, test } from "vitest";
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
  thinkingLevel?: string;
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
      emit: (name: string, data: unknown) => events.push({ name, data }),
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
    sessionManager: {
      getCwd: () => "/workspace/very/long/project",
      getSessionName: () => "session",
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
          getGitBranch: () => "branch",
          getAvailableProviderCount: () => 2,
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
    expect(lines[0]).not.toContain("(provider)");
    expect(lines[1]).toContain("(provider)");
    for (const line of lines) {
      expect(visibleWidth(line)).toBe(80);
      expect(line.startsWith("  ")).toBe(true);
      expect(line.endsWith("  ")).toBe(true);
      expect(line[2]).not.toBe(" ");
    }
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
  test("drops fields in order before truncating the left side", () => {
    const footer = createHarness().start();
    const full =
      "/workspace/very/long/project (branch) • session $1.23 • 44.6%/262k";
    const flat = "project (branch) • session $1.23 • 44.6%/262k";
    const noCost = "project (branch) • session 44.6%/262k";
    const right = "model";
    const render = (width: number) => mainLine(footer, width).trim();

    expect(render(widthFor(full, right))).toBe(`${full}  ${right}`);
    expect(render(widthFor(flat, right))).toBe(`${flat}  ${right}`);
    expect(render(widthFor(noCost, right))).toBe(`${noCost}  ${right}`);

    const truncated = render(widthFor(noCost, right) - 1);
    expect(truncated).toContain("...");
    expect(truncated).not.toContain("$1.23");
    expect(truncated).toMatch(/model$/);
  });

  test("drops the active agent before clipping the model", () => {
    const harness = createHarness({
      statuses: new Map([["active-agent", "Working…"]]),
    });
    const footer = harness.start();

    const leftLean = "project (branch) • session 44.6%/262k";
    const rightWithAgent = "Working… • model";
    expect(
      mainLine(footer, widthFor(leftLean, rightWithAgent)).trim(),
    ).toContain(rightWithAgent);

    const line = mainLine(footer, widthFor(leftLean, rightWithAgent) - 1);
    expect(line).not.toContain("Working…");
    expect(line).not.toContain("$1.23");
    expect(line).toMatch(/model\s+$/);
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
      `[${expectedColor}]${percent.toFixed(1)}%/262k[/${expectedColor}]`,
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
      "表 2 • zulu • agent • model",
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
    expect(plain(mainLine(footer, 20))).toContain("● 2 • model");
    expect(plain(mainLine(footer, 10))).toContain("model");
  });

  test("activates only visible priority cells on a primary click", () => {
    const statuses = new Map([
      ["priority:a", "\x1b[31m表 2\x1b[0m"],
      ["priority:b", "next"],
      ["other", "ordinary"],
    ]);
    const harness = createHarness({ statuses });
    const footer = harness.start();
    const line = plain(mainLine(footer, 100));
    const x = visibleWidth(line.slice(0, line.indexOf("表")));
    const click = (overrides: Partial<TuiMouseEvent> = {}) =>
      footer.handleMouse({
        type: "click",
        button: "left",
        x,
        y: 0,
        screenX: x,
        screenY: 0,
        width: 100,
        height: 1,
        shift: false,
        alt: false,
        ctrl: false,
        ...overrides,
      });
    expect(click()).toEqual({ handled: true });
    expect(click({ x: x + 1 })).toEqual({ handled: true });
    expect(click({ x: x + 7 })).toEqual({ handled: true });
    expect(click({ x: x + 4 })).toBeUndefined();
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
  });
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

  test("shows the selected thinking level and color", () => {
    const footer = createHarness({
      model: { reasoning: true },
      thinkingLevel: "high",
      footerTheme: {
        fg: (color, text) =>
          `\x1b[${color === "thinkingHigh" ? "35" : "0"}m${text}\x1b[0m`,
      },
    }).start();

    expect(mainLine(footer, 200)).toContain("\x1b[35m • high\x1b[0m");
  });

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
