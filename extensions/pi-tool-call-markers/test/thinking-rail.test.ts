import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  AssistantMessageComponent,
  initTheme,
  ToolExecutionComponent,
} from "@earendil-works/pi-coding-agent";
import { Container, Text } from "@earendil-works/pi-tui";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

// The experiment is read when the modules load, so the flag is set before
// they are imported.
process.env.PI_TOOL_CALL_MARKERS_THINKING_RAIL = "1";
delete process.env.PI_TOOL_CALL_MARKERS_CODEMODE;
initTheme("dark");
const { default: toolCallMarkers } = await import("../src/index.ts");
const { default: registerThinkingMarkers } = await import(
  "../src/thinking-block-merger.ts"
);

const ANSI_RE = /\x1B(?:\][^\x07\x1B]*(?:\x07|\x1B\\)|\[[0-?]*[ -/]*[@-~])/g;
const shutdown: Array<() => void> = [];
const theme = {
  bold: (text: string) => text,
  fg: (_color: string, text: string) => text,
  bg: (_color: string, text: string) => text,
  getFgAnsi: () => "\x1b[38;2;110;118;129m",
};

beforeAll(() => {
  const starts: Array<(event: unknown, ctx: unknown) => void> = [];
  const api = {
    registerCommand() {},
    getCommands: () => [],
    on(event: string, handler: (event: unknown, ctx: unknown) => void) {
      if (event === "session_start") starts.push(handler);
      if (event === "session_shutdown") shutdown.push(handler as () => void);
    },
    getThinkingLevel: () => "medium",
  } as unknown as ExtensionAPI;
  toolCallMarkers(api);
  registerThinkingMarkers(api);
  for (const start of starts)
    start(
      {},
      { mode: "tui", cwd: process.cwd(), ui: { theme, setToolsExpanded() {} } },
    );
});

afterAll(() => {
  for (const handler of shutdown) handler();
  delete process.env.PI_TOOL_CALL_MARKERS_THINKING_RAIL;
});

function bashRow(command: string): ToolExecutionComponent {
  const row = new ToolExecutionComponent(
    "bash",
    `bash-${command}`,
    { command },
    {},
    {
      name: "bash",
      label: "bash",
      description: "test bash",
      parameters: { type: "object", properties: {} },
      execute() {
        throw new Error("not executed");
      },
      renderCall: () => new Text(`$ ${command}`, 0, 0),
      renderResult: () => new Text("output", 0, 0),
    } as never,
    { requestRender() {} } as never,
    process.cwd(),
  );
  row.updateResult(
    { content: [{ type: "text", text: "output" }], details: {} } as never,
    false,
  );
  return row;
}

// A settled assistant turn that only thought before calling a tool.
function thinkingTurn(trace: string): AssistantMessageComponent {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(1_000);
    const row = new AssistantMessageComponent(undefined, true);
    const update = row.updateContent.bind(row) as (
      message: unknown,
      streaming?: boolean,
    ) => void;
    const thinking = { type: "thinking", thinking: trace };
    update({ role: "assistant", content: [thinking] }, true);
    vi.setSystemTime(3_400);
    update(
      {
        role: "assistant",
        content: [
          thinking,
          { type: "toolCall", id: "t", name: "bash", arguments: {} },
        ],
        stopReason: "toolUse",
      },
      false,
    );
    return row;
  } finally {
    vi.useRealTimers();
  }
}

function plain(container: Container, width = 80): string[] {
  return container
    .render(width)
    .map((line) => line.replace(ANSI_RE, "").trimEnd());
}

describe("thinking-rail experiment", () => {
  test("thinking labels join the tool rows' block on the rail", () => {
    const chat = new Container();
    chat.addChild(bashRow("ls"));
    chat.addChild(thinkingTurn("weigh the listing"));
    chat.addChild(bashRow("wc -l notes.txt"));
    expect(plain(chat)).toEqual([
      "",
      "  ▏$ ls → done",
      "  ▏* thought · 2.4s",
      "  ▏$ wc -l notes.txt → done",
    ]);
  });

  test("a click on a thinking row shows its trace, and another hides it", () => {
    const chat = new Container();
    chat.addChild(bashRow("ls"));
    chat.addChild(thinkingTurn("weigh the listing"));
    chat.addChild(bashRow("wc -l notes.txt"));
    const click = (y: number) => {
      const height = chat.render(80).length;
      chat.handleMouse({
        type: "click",
        button: "left",
        x: 6,
        y,
        screenX: 6,
        screenY: y,
        width: 80,
        height,
        shift: false,
        alt: false,
        ctrl: false,
      });
    };
    click(2);
    const expanded = plain(chat).join("\n");
    expect(expanded).toContain("weigh the listing");
    expect(expanded).not.toContain("* thought");
    const traceY = plain(chat).findIndex((line) =>
      line.includes("weigh the listing"),
    );
    click(traceY);
    expect(plain(chat).join("\n")).toContain("* thought · 2.4s");
  });

  test("a thinking turn with prose keeps its own block", () => {
    const chat = new Container();
    chat.addChild(bashRow("ls"));
    const row = new AssistantMessageComponent(
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "plan" },
          { type: "text", text: "Here is the answer." },
        ],
        stopReason: "stop",
      } as never,
      true,
    );
    chat.addChild(row);
    const lines = plain(chat);
    expect(lines).toContain("  ▏$ ls → done");
    expect(lines.join("\n")).toContain("Here is the answer.");
    expect(lines.filter((line) => line === "").length).toBeGreaterThan(1);
  });
});
