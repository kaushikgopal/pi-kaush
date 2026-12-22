import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  AssistantMessageComponent,
  BashExecutionComponent,
  createBashToolDefinition,
  initTheme,
  ToolExecutionComponent,
} from "@earendil-works/pi-coding-agent";
import {
  Box,
  Container,
  Text,
  type TUI,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { PROMPT_RAIL } from "../src/bash-block.ts";
import { renderRailedBlockLines } from "../src/prompt-shell.ts";
import { renderQuestionBlock } from "../src/question-block.ts";

// Captured at module load, before any beforeEach install patches it.
const NATIVE_BASH_RENDER = BashExecutionComponent.prototype.render;
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  type ChatContainerHook,
  chatContainerHooks,
} from "../src/container-hooks.ts";
import contentLayout from "../../pi-content-layout/src/index.ts";
import {
  contentInset,
  renderSubmittedUserLines,
} from "../../pi-content-layout/src/render.ts";
import toolCallMarkers from "../src/index.ts";
import registerThinkingMarkers, {
  refreshThinkingVisibility,
} from "../src/thinking-block-merger.ts";

const ANSI_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;
const sessionHandlers: Array<(event: unknown, ctx: unknown) => void> = [];
const shutdownHandlers: Array<() => void> = [];

initTheme("dark");

const SURFACE_BG = "\x1b[48;5;22m";

const extensionTheme = {
  bold: (text: string) => text,
  fg: (_color: string, text: string) => text,
  bg: (_color: string, text: string) => text,
  getBgAnsi: (color: string) =>
    color === "userMessageBg" ? SURFACE_BG : "\x1b[40m",
  // The live Thought label samples the thinking-level token; cobalt2's
  // mdHeading value (#ffb86c) keeps that assertion stable, while muted
  // gets a distinct gray for the settled label.
  getFgAnsi: (color: string) =>
    // Mirrors Pi's Theme: unknown tokens throw rather than fall back.
    fgAnsiStrict(
      {
        mdHeading: "\x1b[38;2;255;184;108m",
        thinkingMedium: "\x1b[38;2;255;184;108m",
        muted: "\x1b[38;2;110;118;129m",
      },
      color,
    ),
};

// Mirrors Pi's theme object: one stable object whose colors change when the
// theme changes, because Pi swaps the palette behind its exported theme
// Proxy. Identity-keyed caches therefore never refresh on a theme switch.
const DARK_PALETTE_ANSI = "\x1b[38;2;10;10;10m";
const LIGHT_PALETTE_ANSI = "\x1b[38;2;200;200;200m";
function switchableTheme() {
  let paletteAnsi = DARK_PALETTE_ANSI;
  return {
    switchTo(next: "dark" | "light") {
      paletteAnsi = next === "dark" ? DARK_PALETTE_ANSI : LIGHT_PALETTE_ANSI;
    },
    bold: (text: string) => `\x1b[1m${text}\x1b[22m`,
    fg: (_color: string, text: string) => `${paletteAnsi}${text}\x1b[39m`,
    bg: (_color: string, text: string) => text,
    getFgAnsi: (_color: string) => paletteAnsi,
  };
}

function fgAnsiStrict(known: Record<string, string>, color: string): string {
  const ansi = known[color];
  if (ansi === undefined) throw new Error(`Unknown theme color: ${color}`);
  return ansi;
}

function install(): void {
  const api = {
    registerCommand() {},
    getCommands: () => [
      {
        source: "prompt",
        sourceInfo: { path: `${process.cwd()}/custom-templates/review.md` },
      },
      {
        source: "extension",
        sourceInfo: { path: `${process.cwd()}/custom-templates/extension.ts` },
      },
    ],
    on(event: string, handler: (event: unknown, ctx: unknown) => void) {
      if (event === "session_start") sessionHandlers.push(handler);
      if (event === "session_shutdown")
        shutdownHandlers.push(handler as () => void);
    },
    getThinkingLevel: () => "medium",
  } as unknown as ExtensionAPI;
  toolCallMarkers(api);
  registerThinkingMarkers(api);
  for (const handler of sessionHandlers) {
    handler(
      {},
      {
        mode: "tui",
        cwd: process.cwd(),
        ui: { theme: extensionTheme, setToolsExpanded() {} },
      },
    );
  }
}

function createNativeBashRow(
  command: string,
  timeout?: number,
): ToolExecutionComponent {
  return new ToolExecutionComponent(
    "bash",
    `native-bash-${command}`,
    { command, timeout },
    {},
    createBashToolDefinition(process.cwd()),
    { requestRender() {} } as never,
    process.cwd(),
  );
}

function createBashRow(label: string): ToolExecutionComponent {
  const definition = {
    name: "bash",
    label: "bash",
    description: "test bash renderer",
    parameters: { type: "object", properties: {} },
    execute() {
      throw new Error("not executed");
    },
    renderCall() {
      return new Text(`$ ${label}`, 0, 0);
    },
    renderResult(
      result: { content: Array<{ type: string; text?: string }> },
      options: { expanded: boolean },
    ) {
      const detail = result.content.find(
        (content) => content.type === "text",
      )?.text;
      return new Text(
        options.expanded ? `FULL ${detail}` : String(detail),
        0,
        0,
      );
    },
  };
  return new ToolExecutionComponent(
    "bash",
    `bash-${label}`,
    { command: label },
    {},
    definition as never,
    { requestRender() {} } as never,
    process.cwd(),
  );
}

class EmptyComponent {
  render(): string[] {
    return [];
  }
  invalidate(): void {}
}

type FakeRenderContext = {
  isPartial?: boolean;
  expanded?: boolean;
  isError?: boolean;
  state?: Record<string, unknown>;
};

// Imitates the adapter's self-shell lifecycle only: renderShell "self", the
// call component stashes a title in renderer state and disappears once
// settled, and the result renders its own one-line preview. It does not model
// adapter dispatch, so proxy-label tests assert on call shapes, not on which
// operation the adapter would have picked.
function createMcpRow(
  toolCallId: string,
  args: Record<string, unknown>,
  toolName = "glean_search",
  renderShell: "self" | "default" = "self",
): ToolExecutionComponent {
  const definition = {
    name: toolName,
    label: "MCP: glean_search",
    description: "test self-rendered MCP row",
    parameters: { type: "object", properties: {} },
    renderShell,
    execute() {
      throw new Error("not executed");
    },
    renderCall(
      callArgs: unknown,
      _theme: unknown,
      context?: FakeRenderContext,
    ) {
      const title = `${toolName} ${JSON.stringify(callArgs)}`;
      if (context?.state) context.state.compactTitle = title;
      if (
        context &&
        context.isPartial === false &&
        context.expanded !== true &&
        context.isError !== true
      ) {
        return new EmptyComponent();
      }
      // Live calls render the title plus multi-line pretty JSON, like the adapter.
      return new Text(`${title}\n${JSON.stringify(callArgs, null, 2)}`, 0, 0);
    },
    renderResult(
      result: { content: Array<{ type: string; text?: string }> },
      options: { expanded: boolean },
      _theme: unknown,
      context?: FakeRenderContext,
    ) {
      const detail =
        result.content.find((content) => content.type === "text")?.text ?? "";
      const title = String(context?.state?.compactTitle ?? "mcp");
      return new Text(
        options.expanded
          ? `FULL ${detail}`
          : `${title} → ${detail.split("\n")[0]} … (Ctrl+O to expand)`,
        0,
        0,
      );
    },
  };
  return new ToolExecutionComponent(
    toolName,
    toolCallId,
    args,
    {},
    definition as never,
    { requestRender() {} } as never,
    process.cwd(),
  );
}

function createSubagentRow(
  displayName: string,
  task: string,
): ToolExecutionComponent {
  const definition = {
    name: "subagent",
    label: "subagent",
    description: "test subagent renderer",
    parameters: { type: "object", properties: {} },
    execute() {
      throw new Error("not executed");
    },
    renderCall() {
      return new Text(`subagent ${displayName} [user]\n  ${task}`, 0, 0);
    },
    renderResult() {
      return new Text("child result", 0, 0);
    },
  };
  return new ToolExecutionComponent(
    "subagent",
    "subagent-task-preview",
    { action: "interactive", agent: "tester", task },
    {},
    definition as never,
    { requestRender() {} } as never,
    process.cwd(),
  );
}

// Mirrors Pi's formatReadCall: a bold tool title, an accent path wrapped in
// an OSC 8 hyperlink (`ESC]8;;url ESC\ <path> ESC]8;; ESC\`), a warning
// line range, and a dim expand hint. `terminator` lets tests exercise BEL
// (\x07) as well as ST (ESC\) terminated hyperlinks.
function createReadRow(
  path: string,
  terminator = "\x1b\\",
): ToolExecutionComponent {
  const definition = {
    name: "read",
    label: "read",
    description: "test read renderer",
    parameters: { type: "object", properties: {} },
    execute() {
      throw new Error("not executed");
    },
    renderCall() {
      return new Text(
        `\x1b[1mread\x1b[0m \x1b]8;;file:///${path}${terminator}\x1b[35m${path}\x1b[0m\x1b]8;;${terminator}\x1b[33m:1-400\x1b[0m\x1b[2m (Ctrl+O to expand)\x1b[0m`,
        0,
        0,
      );
    },
    renderResult(
      result: { content: Array<{ type: string; text?: string }> },
      options: { expanded: boolean },
    ) {
      const detail = result.content.find(
        (content) => content.type === "text",
      )?.text;
      return new Text(
        options.expanded ? `FULL ${detail}` : String(detail),
        0,
        0,
      );
    },
  };
  return new ToolExecutionComponent(
    "read",
    `read-${path}`,
    { path, offset: 1, limit: 400 },
    {},
    definition as never,
    { requestRender() {} } as never,
    process.cwd(),
  );
}

function settle(
  row: ToolExecutionComponent,
  output: string,
  isError = false,
): void {
  row.updateResult(
    {
      content: [{ type: "text", text: output }],
      details: {},
      isError,
    },
    false,
  );
}

function renderRawLines(container: Container, width = 100): string[] {
  return container.render(width).map((line) =>
    line
      .replace(ANSI_RE, "")
      .replace(/133;[A-Z]\u0007/g, "")
      .trimEnd(),
  );
}

function renderPlain(container: Container, width = 100): string {
  return container
    .render(width)
    .map((line) => line.replace(ANSI_RE, "").trimEnd())
    .filter((line) => line.trim())
    .join("\n");
}

beforeEach(() => {
  // The user's shell may opt into the codemode lines view; tests start from
  // the default.
  delete process.env.PI_TOOL_CALL_MARKERS_CODEMODE;
  sessionHandlers.length = 0;
  shutdownHandlers.length = 0;
  install();
});

afterEach(() => {
  for (const handler of shutdownHandlers.splice(0)) handler();
});

describe("tool-call-markers with Pi's real renderer", () => {
  test("codemode commands fit narrow rows and preserve native expansion", () => {
    const definition = {
      name: "codemode",
      label: "codemode",
      description: "test codemode renderer",
      parameters: { type: "object", properties: {} },
      execute() {
        throw new Error("not executed");
      },
      renderCall() {
        return new Text("codemode FULL SCRIPT", 0, 0);
      },
      renderResult() {
        return new Text("FULL RESULT", 0, 0);
      },
    };
    const row = new ToolExecutionComponent(
      "codemode",
      "codemode-preview",
      { code: "full script" },
      {},
      definition as never,
      { requestRender() {} } as never,
      process.cwd(),
    );
    const command = 'cat CONTRIBUTING.md; printf "界"; cat README.md';
    row.updateResult(
      {
        isError: false,
        content: [{ type: "text", text: "output" }],
        details: {
          calls: [
            {
              name: "bash",
              args: JSON.stringify({ command }),
              status: "running",
            },
          ],
        },
      },
      true,
    );
    expect(row.render(100).join("\n").replace(ANSI_RE, "")).toContain(
      "▏¢ ⋯ $ " + command,
    );
    row.updateResult({
      isError: false,
      content: [{ type: "text", text: "output" }],
      details: {
        calls: [
          { name: "bash", args: JSON.stringify({ command }), status: "ok" },
        ],
      },
    });
    const chat = new Container();
    chat.addChild(row);
    chat.addChild(createBashRow("npm test"));
    for (const component of [row, chat]) {
      for (const width of [8, 20, 40, 100]) {
        for (const line of component.render(width))
          expect(visibleWidth(line)).toBeLessThanOrEqual(width);
      }
    }
    row.setExpanded(true);
    const expanded = row.render(100).join("\n").replace(ANSI_RE, "");
    expect(expanded).toContain("FULL SCRIPT");
    expect(expanded).toContain("FULL RESULT");
    expect(expanded).not.toContain("▏¢");
  });

  test.each([
    {
      action: "run",
      profile: undefined,
      identity: "👻 [lucien]",
      narrow: "  ▏👻 [luc… → done",
    },
    {
      action: "interactive",
      profile: undefined,
      identity: "👾 [lucien]",
      narrow: "  ▏👾 [luc… → done",
    },
    {
      action: "interactive",
      profile: "coder",
      identity: "👾 [coder][lucien]",
      narrow: "  ▏👾 [cod… → done",
    },
  ])(
    "keeps default emoji $identity width-safe and preserves expansion",
    ({ action, profile, identity, narrow }) => {
      const row = createMcpRow(
        "subagent-default-emoji",
        { action, agent: "lucien", profile, task: "Inspect it." },
        "subagent",
      );
      const chat = new Container();
      chat.addChild(row);
      expect(renderPlain(chat)).toBe(`  ▏${identity} Inspect it. …`);

      settle(row, "child result");
      expect(renderPlain(chat)).toBe(`  ▏${identity} Inspect it. → done`);
      for (const width of [8, 12, 16, 20, 40, 100]) {
        const lines = chat.render(width);
        expect(
          lines.some((line) => line.replace(ANSI_RE, "").includes("▏")),
        ).toBe(true);
        for (const line of lines) {
          expect(visibleWidth(line)).toBeLessThanOrEqual(width);
        }
      }
      expect(
        chat.render(20).map((line) => line.replace(ANSI_RE, "")),
      ).toContain(narrow);

      row.setExpanded(true);
      const expanded = renderPlain(chat);
      expect(expanded).toContain("FULL child result");
      expect(expanded).not.toContain("▏");
      expect(expanded).not.toContain(identity);
    },
  );

  test.each([
    ["assigned", "🧪 tester", "🧪 [tester]"],
    ["default", "tester", "👾 [tester]"],
  ])(
    "keeps the %s single-call emoji when the task starts with an emoji and the agent name",
    (_assignment, displayName, identity) => {
      const chat = new Container();
      const row = createSubagentRow(displayName, "🐈 tester is an example");
      settle(row, "child result");
      chat.addChild(row);

      expect(renderPlain(chat)).toBe(
        `  ▏${identity} 🐈 tester is an example → done`,
      );
    },
  );

  test.each([
    ["default", "bash", false],
    ["self", "glean_search", false],
    ["self", "subagent", false],
    ["self", "subagent", true],
  ] as const)(
    "keeps partial PNG results pending (%s %s progress=%s)",
    (shell, toolName, progress) => {
      const warningTheme = {
        ...extensionTheme,
        fg: (color: string, text: string) =>
          color === "warning" ? `\x1b[33m${text}\x1b[0m` : text,
      };
      for (const handler of sessionHandlers) {
        handler({}, { ui: { theme: warningTheme, setToolsExpanded() {} } });
      }
      try {
        const isSubagent = toolName === "subagent";
        const row =
          shell === "default"
            ? createBashRow("render image")
            : createMcpRow(
                "partial-png",
                isSubagent
                  ? { agent: "bee", task: "Inspect image." }
                  : { query: "preview" },
                toolName,
              );
        row.setShowImages(false);
        const chat = new Container();
        chat.addChild(row);
        const sibling = createBashRow("neighbor");
        settle(sibling, "ok");
        chat.addChild(sibling);
        const neighbor = "\n  ▏$ neighbor → done";
        const head = isSubagent
          ? "  ▏👻 [bee] Inspect image."
          : shell === "default"
            ? "  ▏$ render image"
            : '  ▏* {"query":"preview"}';
        expect(renderPlain(chat)).toBe(`${head} …${neighbor}`);
        const result = {
          isError: false,
          content: [{ type: "text" as const, text: "preview" }],
          details: progress
            ? { results: [{ usage: { turns: 1 }, model: "test/model" }] }
            : {},
        };
        const pending = progress ? "→ 1 turn · test/model" : "…";
        row.updateResult(result, true);
        expect(renderPlain(chat)).toBe(`${head} ${pending}${neighbor}`);
        expect(chat.render(100).join("\n")).toContain(
          `\x1b[33m${pending}\x1b[0m`,
        );
        const withImage = {
          ...result,
          content: [
            ...result.content,
            {
              type: "image" as const,
              mimeType: "image/png",
              data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
            },
          ],
        };
        const imageBody = "  preview\n  [Image: [image/png] 1x1]";
        row.updateResult(withImage, true);
        expect(renderPlain(chat)).toBe(
          `${head} ${pending}\n${imageBody}${neighbor}`,
        );
        expect(chat.render(100).join("\n")).toContain(
          `\x1b[33m${pending}\x1b[0m`,
        );
        row.updateResult(withImage, false);
        const finalTail =
          shell === "default"
            ? ""
            : progress
              ? " → 1 turn · test/model"
              : " → done";
        expect(renderPlain(chat)).toBe(
          `${head}${finalTail}\n${imageBody}${neighbor}`,
        );
        expect(chat.render(100).join("\n")).not.toContain("\x1b[33m");
        for (const isPartial of [true, false]) {
          row.updateResult({ ...withImage, isError: true }, isPartial);
          expect(renderPlain(chat)).toBe(
            `${head} → preview\n${imageBody}${neighbor}`,
          );
          expect(chat.render(100).join("\n")).not.toContain("\x1b[33m");
        }
        row.setExpanded(true);
        expect(renderPlain(chat)).toContain("FULL preview");
      } finally {
        for (const handler of sessionHandlers) {
          handler({}, { ui: { theme: extensionTheme, setToolsExpanded() {} } });
        }
      }
    },
  );

  test("separates codemode image result text from the collapsed call header", () => {
    const row = new ToolExecutionComponent(
      "codemode",
      "codemode-image",
      { code: "image(...)" },
      { showImages: false },
      undefined,
      // SAFETY: rendering only needs the UI's requestRender callback.
      { requestRender() {} } as TUI,
      process.cwd(),
    );
    row.updateResult({
      isError: false,
      content: [
        {
          type: "text",
          text: "Script completed\nWall time 0.1 seconds\nOutput:",
        },
        { type: "image", data: "", mimeType: "image/png" },
      ],
      details: {
        calls: [
          { name: "bash", args: '{"command":"render image"}', status: "ok" },
        ],
      },
    });

    for (const width of [24, 80]) {
      const rendered = row.render(width);
      const lines = rendered.map((line) => line.replace(ANSI_RE, "").trimEnd());
      expect(lines[1]).toContain("▏¢ $ render");
      expect(lines[2]).toBe("");
      expect(lines[3]).toBe("  Script completed");
      for (const line of rendered)
        expect(visibleWidth(line)).toBeLessThanOrEqual(width);
    }
  });

  test("renders settled thought labels non-italic in the muted tone", () => {
    const message = (stopReason?: string) =>
      ({
        role: "assistant",
        content: [{ type: "thinking", thinking: "ponder" }],
        stopReason,
      }) as never;

    const assistant = new AssistantMessageComponent(message("stop"), true);
    // Older pinned typings declare updateContent(message); the streaming
    // flag exists at runtime on current Pi.
    const updateContent = assistant.updateContent.bind(assistant) as (
      message: unknown,
      streaming?: boolean,
    ) => void;
    updateContent(message(), true);
    updateContent(message("stop"), false);

    const line = assistant
      .render(40)
      .find((candidate) => candidate.includes("Thought"));
    expect(line).toBeDefined();
    // The label Text node is swapped for a self-styled one: italic-off plus
    // the muted tool-row color, with no italic-on anywhere on the line.
    expect(line).toContain(
      "\x1b[23m\x1b[38;2;110;118;129m\x1b[2m▏\x1b[22m\x1b[1m*\x1b[22m Thought",
    );
    expect(line).not.toContain("\x1b[3m");
  });

  test("steps the live spinner on redraws between thinking deltas", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(10_000);
      const message = {
        role: "assistant",
        content: [{ type: "thinking", thinking: "ponder" }],
      };
      const assistant = new AssistantMessageComponent(undefined, true);
      const update = assistant.updateContent as unknown as (
        m: unknown,
        streaming?: boolean,
      ) => void;
      update.call(assistant, message, true);
      const frame = () =>
        renderPlain(assistant as unknown as Container).match(
          /▏(\S) Thinking…/,
        )?.[1];
      expect(frame()).toBe("⠋");

      // No new delta: only the working indicator's redraws.
      vi.setSystemTime(10_080);
      expect(frame()).toBe("⠙");
      vi.setSystemTime(10_160);
      expect(frame()).toBe("⠹");

      vi.setSystemTime(12_500);
      update.call(assistant, { ...message, stopReason: "stop" }, false);
      vi.setSystemTime(13_000);
      expect(renderPlain(assistant as unknown as Container)).toMatch(
        /▏\* Thought · 2\.5s/,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  test("never swaps answer prose that mentions the thought label", () => {
    // The answer arrives with the thinking, so the row settles untimed and
    // the quoted text equals its real label.
    const render = (content: unknown[]) => {
      const message = { role: "assistant", content, stopReason: "stop" };
      const assistant = new AssistantMessageComponent(undefined, true);
      (
        assistant.updateContent as unknown as (
          m: unknown,
          streaming?: boolean,
        ) => void
      ).call(assistant, message, true);
      (
        assistant.updateContent as unknown as (
          m: unknown,
          streaming?: boolean,
        ) => void
      ).call(assistant, message, false);
      return renderPlain(assistant as unknown as Container);
    };

    // Prose quoting the settled label on a row that also thought.
    const withThinking = render([
      { type: "thinking", thinking: "ponder" },
      { type: "text", text: "It now reads `▏* Thought` instead." },
    ]);
    expect(withThinking).toContain("It now reads");
    expect(withThinking).toMatch(/^ *▏\* Thought *$/m);

    // Prose quoting Pi's native label on a row with no thinking at all.
    const proseOnly = render([
      { type: "text", text: "Pi's `Thinking...` label becomes a spinner." },
    ]);
    expect(proseOnly).toContain("label becomes a spinner");
  });

  test("settles the thought when the answer starts streaming", () => {
    vi.useFakeTimers();
    try {
      const assistant = new AssistantMessageComponent(undefined, true);
      const update = assistant.updateContent as unknown as (
        m: unknown,
        streaming?: boolean,
      ) => void;
      const thinking = { type: "thinking", thinking: "ponder" };
      vi.setSystemTime(10_000);
      update.call(assistant, { role: "assistant", content: [thinking] }, true);

      vi.setSystemTime(12_000);
      const answering = {
        role: "assistant",
        content: [thinking, { type: "text", text: "Here is the answer." }],
      };
      update.call(assistant, answering, true);
      const settled = /▏\* Thought · 2\.0s/;
      expect(renderPlain(assistant as unknown as Container)).toMatch(settled);

      // Later redraws and deltas leave the settled label alone, so a label
      // scrolled above the viewport never changes.
      vi.setSystemTime(13_000);
      expect(renderPlain(assistant as unknown as Container)).toMatch(settled);
      update.call(assistant, answering, true);
      vi.setSystemTime(15_000);
      update.call(assistant, { ...answering, stopReason: "stop" }, false);
      expect(renderPlain(assistant as unknown as Container)).toMatch(settled);
    } finally {
      vi.useRealTimers();
    }
  });

  test("animates only a trailing label, never one above later content", () => {
    vi.useFakeTimers();
    try {
      const assistant = new AssistantMessageComponent(undefined, true);
      const update = assistant.updateContent as unknown as (
        m: unknown,
        streaming?: boolean,
      ) => void;
      const thinking = { type: "thinking", thinking: "ponder" };
      const answer = { type: "text", text: "Interim answer line." };
      const labels = () =>
        renderPlain(assistant as unknown as Container)
          .split("\n")
          .filter((line) => /▏\S Thought|Thinking/.test(line))
          .map((line) => line.slice(line.indexOf("▏")).trim());

      // Interleaved thinking: Pi gives every run the same row label.
      vi.setSystemTime(10_000);
      update.call(
        assistant,
        { role: "assistant", content: [thinking, answer, thinking] },
        true,
      );
      const first = labels();
      expect(first).toEqual(["▏* Thought", "▏⠋ Thinking…"]);
      vi.setSystemTime(10_080);
      expect(labels()).toEqual(["▏* Thought", "▏⠙ Thinking…"]);

      // A tool call renders below the message, so its label is not last:
      // neither redraws nor later deltas may change it before it settles.
      const tooling = new AssistantMessageComponent(undefined, true);
      const toolingMessage = {
        role: "assistant",
        content: [
          { type: "toolCall", id: "t1", name: "read", arguments: {} },
          thinking,
        ],
      };
      vi.setSystemTime(20_000);
      update.call(tooling, toolingMessage, true);
      const before = renderPlain(tooling as unknown as Container);
      expect(before).toContain("▏⠋ Thinking…");
      vi.setSystemTime(20_080);
      expect(renderPlain(tooling as unknown as Container)).toBe(before);
      vi.setSystemTime(20_160);
      update.call(tooling, toolingMessage, true);
      expect(renderPlain(tooling as unknown as Container)).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });

  test("never animates a revealed trace that reads like the live label", () => {
    vi.useFakeTimers();
    try {
      const assistant = new AssistantMessageComponent(undefined, true);
      const update = assistant.updateContent as unknown as (
        m: unknown,
        streaming?: boolean,
      ) => void;
      const message = {
        role: "assistant",
        content: [{ type: "thinking", thinking: "▏⠋ Thinking…" }],
      };
      vi.setSystemTime(10_000);
      update.call(assistant, message, true);
      // A click reveals this run while global hiding stays on.
      (
        assistant as unknown as {
          thinkingVisibilityOverrides: Map<number, boolean>;
        }
      ).thinkingVisibilityOverrides.set(0, false);
      update.call(assistant, message, true);

      vi.setSystemTime(10_080);
      const output = renderPlain(assistant as unknown as Container);
      expect(output).toContain("▏⠋ Thinking…");
      expect(output).not.toContain("⠙");
    } finally {
      vi.useRealTimers();
    }
  });

  test("replay never resurrects thinking a final update dropped", () => {
    const assistant = new AssistantMessageComponent(undefined, true);
    const update = assistant.updateContent as unknown as (
      m: unknown,
      streaming?: boolean,
    ) => void;
    update.call(
      assistant,
      { role: "assistant", content: [{ type: "thinking", thinking: "work" }] },
      true,
    );
    update.call(
      assistant,
      {
        role: "assistant",
        content: [{ type: "text", text: "All done here." }],
        stopReason: "stop",
      },
      false,
    );
    refreshThinkingVisibility();
    const output = renderPlain(assistant as unknown as Container);
    expect(output).toContain("All done here.");
    expect(output).not.toContain("Thinking");
  });

  test("drops italics from a visible thinking trace once it settles", () => {
    const message = {
      role: "assistant",
      content: [{ type: "thinking", thinking: "ponder" }],
      stopReason: "stop",
    } as never;
    // Thinking visible: Pi renders the trace as an italic markdown block.
    const assistant = new AssistantMessageComponent(message, false);
    const updateContent = assistant.updateContent.bind(assistant) as (
      message: unknown,
      streaming?: boolean,
    ) => void;
    const traceItalic = () => {
      // Pi 1.0 nests the trace Markdown in a MouseRegion; unwrap one level.
      const unwrap = (node: unknown): unknown =>
        (node as { child?: unknown })?.child ?? node;
      const children = (
        assistant as unknown as {
          contentContainer?: { children?: unknown[] };
        }
      ).contentContainer?.children?.map(unwrap) as
        | Array<{ defaultTextStyle?: { italic?: boolean } }>
        | undefined;
      return children?.find((child) => child.defaultTextStyle !== undefined)
        ?.defaultTextStyle?.italic;
    };

    updateContent(message, true);
    expect(traceItalic()).toBe(true);
    expect(assistant.render(40).join("\n")).toContain("ponder");

    updateContent(message, false);
    expect(traceItalic()).toBe(false);
    const settled = assistant.render(40).join("\n");
    expect(settled).toContain("ponder");
    expect(settled).not.toContain("\x1b[3m");
  });

  test("repaints collapsed rows after a mid-session theme switch", () => {
    const theme = switchableTheme();
    for (const handler of sessionHandlers) {
      handler({}, { mode: "tui", ui: { theme, setToolsExpanded() {} } });
    }
    const chat = new Container();
    const row = createBashRow("npm test");
    chat.addChild(row);
    settle(row, "tests passed");

    expect(chat.render(60).join("\n")).toContain(DARK_PALETTE_ANSI);

    theme.switchTo("light");
    const light = chat.render(60).join("\n");
    expect(light).toContain(LIGHT_PALETTE_ANSI);
    expect(light).not.toContain(DARK_PALETTE_ANSI);
  });

  test("repaints the thought label after a mid-session theme switch", () => {
    const theme = switchableTheme();
    for (const handler of sessionHandlers) {
      handler({}, { mode: "tui", ui: { theme, setToolsExpanded() {} } });
    }
    const message = {
      role: "assistant",
      content: [{ type: "thinking", thinking: "ponder" }],
      stopReason: "stop",
    } as never;
    const assistant = new AssistantMessageComponent(message, true);
    const updateContent = assistant.updateContent.bind(assistant) as (
      message: unknown,
      streaming?: boolean,
    ) => void;
    updateContent(message, true);
    updateContent(message, false);
    expect(assistant.render(40).join("\n")).toContain(DARK_PALETTE_ANSI);

    theme.switchTo("light");
    // Pi rebuilds the row on a theme switch, which is when the label takes
    // its color: it must come from the current palette, not a cached one.
    assistant.invalidate();
    const light = assistant.render(40).join("\n");
    expect(light).toContain(LIGHT_PALETTE_ANSI);
    expect(light).not.toContain(DARK_PALETTE_ANSI);
  });

  test("collapses a successful singleton to its call and outcome", () => {
    const chat = new Container();
    const row = createBashRow("npm test");
    chat.addChild(row);
    settle(row, "all tests passed");

    const output = renderPlain(chat);
    expect(output).toContain("▏$ npm test → done");
    expect(output).not.toContain("all tests passed");
  });

  test("preserves a singleton outcome beside the marker at narrow widths", () => {
    const chat = new Container();
    const row = createBashRow("a-command-with-a-very-long-target");
    chat.addChild(row);
    settle(row, "done");

    const output = renderPlain(chat, 30);
    expect(output).toContain("→ done");
    expect(output).not.toMatch(/→ do$/);
    expect(output.split("\n").every((line) => line.length <= 30)).toBe(true);
    const rawLine = chat
      .render(30)
      .find((line) => line.replace(ANSI_RE, "").includes("→"));
    expect(rawLine).toBeDefined();
  });

  test("uses the full available width for a collapsed glyph row", () => {
    const width = 60;
    const chat = new Container();
    const row = createMcpRow("mcp-wide", { query: "x".repeat(100) });
    chat.addChild(row);
    settle(row, "results");

    const output = renderPlain(chat, width);
    expect(output.split("\n")).toHaveLength(1);
    expect(visibleWidth(output)).toBe(width - 2);
  });

  test("compacts a settled multiline command and restores it when expanded", () => {
    const chat = new Container();
    const command = [
      "printf one",
      "printf two",
      "printf three",
      "printf four",
    ].join("\n");
    const row = createNativeBashRow(command);
    chat.addChild(row);
    settle(row, "command output");

    const collapsed = renderPlain(chat);
    expect(collapsed).toContain(
      "▏$ printf one · printf two · printf three · … → done",
    );
    expect(collapsed.split("\n")).toHaveLength(1);
    expect(collapsed).not.toContain("printf four");
    expect(collapsed).not.toContain("command output");

    row.setExpanded(true);
    const expanded = renderPlain(chat);
    for (const line of command.split("\n")) expect(expanded).toContain(line);
    expect(expanded).toContain("command output");
  });

  test("keeps a multiline timeout command on one line after settlement", () => {
    const chat = new Container();
    const row = createNativeBashRow("sleep 1\nprintf finished", 30);
    chat.addChild(row);

    row.updateResult(
      {
        content: [{ type: "text", text: "partial output" }],
        details: {},
        isError: false,
      },
      true,
    );
    const liveHeight = chat.render(100).length;
    expect(renderPlain(chat).split("\n")).toHaveLength(1);

    settle(row, "finished");
    const settled = renderPlain(chat);
    expect(chat.render(100)).toHaveLength(liveHeight);
    expect(settled).toContain(
      "▏$ sleep 1 · printf finished (timeout 30s) → done",
    );
    expect(settled.split("\n")).toHaveLength(1);
  });

  test("keeps a failed singleton collapsed until Pi expands it", () => {
    const chat = new Container();
    const row = createBashRow("npm test");
    chat.addChild(row);
    settle(row, "test failure", true);

    expect(renderPlain(chat)).toContain("test failure");
    expect(renderPlain(chat)).not.toContain("FULL test failure");

    row.setExpanded(true);
    expect(renderPlain(chat)).toContain("FULL test failure");
  });

  test("caps a live row to one unboxed line with elapsed metadata", () => {
    const chat = new Container();
    const row = createBashRow(
      "npm run a-very-long-command-that-keeps-going-for-a-while",
    );
    (
      row as unknown as { rendererState: { startedAt?: number } }
    ).rendererState.startedAt = Date.now() - 2000;
    chat.addChild(row);
    row.updateResult(
      {
        content: [{ type: "text", text: "partial output line" }],
        details: {},
        isError: false,
      },
      true,
    );

    const lines = chat.render(50);
    const visible = lines.filter((line) => line.replace(ANSI_RE, "").trim());
    expect(visible).toHaveLength(1);

    const header = visible[0]!;
    const plain = header.replace(ANSI_RE, "");
    expect(plain).toContain("… 2.0s");
    expect(plain).not.toContain("partial output line");
    expect(plain.trimEnd().length).toBeLessThanOrEqual(50);

    expect(header.indexOf("2.0s")).toBeGreaterThan(-1);
    expect(header).not.toMatch(/\x1b\[(?:4[0-7]|48;)/);
  });

  test("keeps live and settled blocks at the same padded height", () => {
    const make = () => {
      const chat = new Container();
      const row = createBashRow("npm test");
      chat.addChild(row);
      return { chat, row };
    };

    const live = make();
    live.row.updateResult(
      {
        content: [{ type: "text", text: "streaming output" }],
        details: {},
        isError: false,
      },
      true,
    );
    const liveLines = live.chat.render(60);

    const settled = make();
    settle(settled.row, "all tests passed");
    const settledLines = settled.chat.render(60);

    // One native inter-block spacer plus one unboxed marker line.
    expect(liveLines).toHaveLength(2);
    expect(settledLines).toHaveLength(2);
  });

  test("merges real rows as a quiet-turn call appears without settlement reflow", () => {
    const chat = new Container();
    const first = createBashRow("npm test");
    chat.addChild(first);
    settle(first, "tests passed");
    const singletonLines = renderRawLines(chat);
    expect(singletonLines).toEqual(["", "  ▏$ npm test → done"]);
    const singletonHeight = singletonLines.length;
    expect(renderPlain(chat)).toContain("▏$ npm test → done");

    chat.addChild(new AssistantMessageComponent());
    const second = createBashRow("npm run lint");
    chat.addChild(second);
    const liveLines = renderRawLines(chat);
    expect(liveLines).toEqual([
      "",
      "  ▏$ npm test → done",
      "  ▏$ npm run lint …",
    ]);
    const liveHeight = liveLines.length;
    expect(liveHeight).toBeGreaterThanOrEqual(singletonHeight);
    expect(renderPlain(chat)).not.toContain("%");
    expect(renderPlain(chat).match(/▏/g)).toHaveLength(2);
    expect(renderPlain(chat)).toContain("▏$ npm run lint");

    settle(second, "lint passed");
    const settledLines = renderRawLines(chat);
    expect(settledLines).toEqual([
      "",
      "  ▏$ npm test → done",
      "  ▏$ npm run lint → done",
    ]);
    const output = renderPlain(chat);
    expect(chat.render(100)).toHaveLength(liveHeight);
    expect(output).not.toContain("%");
    expect(output.match(/▏/g)).toHaveLength(2);
    expect(output).toContain("▏$ npm test → done");
    expect(output).toContain("▏$ npm run lint → done");
  });

  test("groups real settled rows with one-line outcome bullets", () => {
    const chat = new Container();
    const first = createBashRow("npm test");
    const second = createBashRow("npm run lint");
    chat.addChild(first);
    chat.addChild(second);
    settle(first, "tests passed");
    settle(second, "lint passed");

    expect(renderRawLines(chat, 36)).toEqual([
      "",
      "  ▏$ npm test → done",
      "  ▏$ npm run lint → done",
    ]);
    const output = renderPlain(chat, 36);
    expect(output).not.toContain("%");
    expect(output.match(/▏/g)).toHaveLength(2);
    expect(output).toContain("▏$ npm test → done");
    expect(output).toContain("▏$ npm run lint → done");
    expect(output).not.toContain("tests passed");
    expect(output).not.toContain("lint passed");
  });

  function isExpanded(row: ToolExecutionComponent): boolean {
    return (row as unknown as { expanded: boolean }).expanded;
  }

  function clickAt(component: Container, y: number, x: number, width: number) {
    const height = component.render(width).length;
    return component.handleMouse({
      type: "click",
      button: "left",
      x,
      y,
      screenX: x,
      screenY: y,
      width,
      height,
      shift: false,
      alt: false,
      ctrl: false,
    });
  }

  test("a click anywhere inside an expanded row collapses it", () => {
    const width = 40;
    const expandedRow = () => {
      const row = createBashRow("ls");
      settle(row, "line1\nline2");
      row.setExpanded(true);
      const chat = new Container();
      chat.addChild(row);
      return { row, chat };
    };
    const { chat: probe } = expandedRow();
    const height = probe.render(width).length;
    expect(height).toBeGreaterThan(3);
    // Every row below the leading spacer, including the box's padding
    // columns and padding lines, collapses the row.
    for (let y = 1; y < height; y++) {
      for (const x of [0, 1, 20, width - 1]) {
        const { row, chat } = expandedRow();
        chat.render(width);
        clickAt(chat, y, x, width);
        expect(isExpanded(row), `y=${y} x=${x}`).toBe(false);
      }
    }
    // The spacer line above the row is the gap between rows.
    const { row, chat } = expandedRow();
    chat.render(width);
    clickAt(chat, 0, 5, width);
    expect(isExpanded(row)).toBe(true);
  });

  test("clicking a codemode row steps one line, lines view, full view", () => {
    const definition = {
      name: "codemode",
      label: "codemode",
      description: "test codemode renderer",
      parameters: { type: "object", properties: {} },
      execute() {
        throw new Error("not executed");
      },
      renderCall() {
        return new Text("codemode FULL SCRIPT", 0, 0);
      },
      renderResult() {
        return new Text("FULL RESULT", 0, 0);
      },
    };
    const row = new ToolExecutionComponent(
      "codemode",
      "codemode-cycle",
      {
        code: 'await tools.bash({ command: "pwd" }); await tools.bash({ command: "ls" });',
      },
      {},
      definition as never,
      { requestRender() {} } as never,
      process.cwd(),
    );
    row.updateResult({
      isError: false,
      content: [{ type: "text", text: "output" }],
      details: {
        calls: [
          { name: "bash", args: '{"command":"pwd"}', status: "ok" },
          { name: "bash", args: '{"command":"ls"}', status: "ok" },
        ],
      },
    });
    const chat = new Container();
    chat.addChild(row);
    const plain = () =>
      chat
        .render(80)
        .map((line) => line.replace(ANSI_RE, "").trimEnd())
        .filter(Boolean);

    expect(plain()).toEqual(["  ▏¢ 2 calls [pwd, ls] → done"]);
    clickAt(chat, 1, 5, 80);
    expect(plain()).toEqual([
      "  ▏¢ 2 calls [pwd, ls] → done",
      "  ▏  $ pwd",
      "  ▏  $ ls",
    ]);
    expect(isExpanded(row)).toBe(false);
    clickAt(chat, 2, 5, 80);
    expect(isExpanded(row)).toBe(true);
    expect(plain().join("\n")).toContain("FULL RESULT");
    clickAt(chat, 2, 5, 80);
    expect(isExpanded(row)).toBe(false);
    expect(plain()).toEqual(["  ▏¢ 2 calls [pwd, ls] → done"]);
  });

  test("clicking a settled single-call-site loop steps one line, lines view, full view", () => {
    const definition = {
      name: "codemode",
      label: "codemode",
      description: "test codemode renderer",
      parameters: { type: "object", properties: {} },
      execute() {
        throw new Error("not executed");
      },
      renderCall() {
        return new Text("codemode FULL SCRIPT", 0, 0);
      },
      renderResult() {
        return new Text("FULL RESULT", 0, 0);
      },
    };
    const row = new ToolExecutionComponent(
      "codemode",
      "codemode-loop-cycle",
      { code: "for (const path of paths) await tools.read({ path });" },
      {},
      definition as never,
      { requestRender() {} } as never,
      process.cwd(),
    );
    row.updateResult({
      isError: false,
      content: [{ type: "text", text: "output" }],
      details: {
        calls: [
          { name: "read", args: '{"path":"AGENTS.md"}', status: "ok" },
          {
            name: "read",
            args: '{"path":"skills/writing-prose/SKILL.md"}',
            status: "ok",
          },
          {
            name: "read",
            args: '{"path":"skills/writing-notes/SKILL.md"}',
            status: "ok",
          },
          { name: "read", args: '{"path":"src/a.ts"}', status: "ok" },
        ],
      },
    });
    const chat = new Container();
    chat.addChild(row);
    const plain = () =>
      chat
        .render(80)
        .map((line) => line.replace(ANSI_RE, "").trimEnd())
        .filter(Boolean);

    expect(plain()).toEqual([
      "  ▏¢ 4 calls [⛣ instructions, § skill ×2, read] → done",
    ]);
    clickAt(chat, 1, 5, 80);
    expect(plain()).toEqual([
      "  ▏¢ 4 calls [⛣ instructions, § skill ×2, read] → done",
      "  ▏  ⛣ AGENTS.md",
      "  ▏  § skills/writing-prose/SKILL.md",
      "  ▏  § skills/writing-notes/SKILL.md",
      "  ▏  ● src/a.ts",
    ]);
    expect(isExpanded(row)).toBe(false);
    clickAt(chat, 5, 5, 80);
    expect(isExpanded(row)).toBe(true);
    expect(plain().join("\n")).toContain("FULL RESULT");
  });

  test("publishes a click layout Pi 1.10 routes to the clicked grouped row", () => {
    const chat = new Container();
    const rows = ["npm test", "npm run lint", "npm run build"].map((label) => {
      const row = createBashRow(label);
      chat.addChild(row);
      settle(row, `${label} ok`);
      return row;
    });
    const lines = chat.render(60);
    // Pi 1.10's Container.handleMouse: route by the `childLines` layout of
    // the last render, one `parts` entry per child.
    const layout = (
      chat as unknown as {
        childLines: { width: number; children: unknown[]; parts: string[][] };
      }
    ).childLines;
    expect(layout.width).toBe(60);
    const dispatch = (y: number) => {
      let top = 0;
      for (const [index, child] of layout.children.entries()) {
        const height = layout.parts[index]!.length;
        if (y >= top && y < top + height) {
          (child as { handleMouse(event: unknown): unknown }).handleMouse({
            type: "click",
            button: "left",
            x: 5,
            y: y - top,
            screenX: 5,
            screenY: y,
            width: 60,
            height,
            shift: false,
            alt: false,
            ctrl: false,
          });
          return;
        }
        top += height;
      }
    };
    const lineY = (text: string) =>
      lines.findIndex((line) => line.replace(ANSI_RE, "").includes(text));
    dispatch(lineY("npm run lint"));
    expect(rows.map(isExpanded)).toEqual([false, true, false]);
  });

  test("publishes a click layout Pi 1.11 routes via childLines.entries", () => {
    const chat = new Container();
    const rows = ["npm test", "npm run lint", "npm run build"].map((label) => {
      const row = createBashRow(label);
      chat.addChild(row);
      settle(row, `${label} ok`);
      return row;
    });
    const lines = chat.render(60);
    // Pi 1.11's Container.handleMouse routes through dispatchMouseToChildLines,
    // which reads `layout.entries[index]` instead of Pi 1.10's `layout.parts`.
    const layout = (
      chat as unknown as {
        childLines: {
          width: number;
          children: unknown[];
          entries: Array<
            | { kind: "lines"; lines: string[] }
            | { kind: "nested"; childLines: { height: number } }
          >;
          height?: number;
          joinLines?: () => string[];
        };
      }
    ).childLines;
    expect(layout.width).toBe(60);
    // Keep `height` unset so Pi 1.11's ScrollableViewport does not treat this
    // plain object as a full ChildLines instance with anchorAt/rowOf methods.
    expect(layout.height).toBeUndefined();
    expect(layout.joinLines?.()).toEqual(lines);
    const dispatch = (y: number) => {
      let top = 0;
      for (let index = 0; index < layout.children.length; index++) {
        const entry = layout.entries[index]!;
        const height =
          entry.kind === "lines" ? entry.lines.length : entry.childLines.height;
        if (y >= top && y < top + height) {
          (
            layout.children[index] as { handleMouse(event: unknown): unknown }
          ).handleMouse({
            type: "click",
            button: "left",
            x: 5,
            y: y - top,
            screenX: 5,
            screenY: y,
            width: 60,
            height,
            shift: false,
            alt: false,
            ctrl: false,
          });
          return;
        }
        top += height;
      }
    };
    const lineY = (text: string) =>
      lines.findIndex((line) => line.replace(ANSI_RE, "").includes(text));
    dispatch(lineY("npm run lint"));
    expect(rows.map(isExpanded)).toEqual([false, true, false]);
  });

  test("routes grouped mouse clicks to the matching row before and after resize", () => {
    const chat = new Container();
    const first = createBashRow("npm test");
    const second = createBashRow("npm run lint");
    chat.addChild(first);
    chat.addChild(second);
    settle(first, "tests passed");
    settle(second, "lint passed");

    let width = 36;
    let lines: string[] = [];
    const render = () => {
      lines = chat.render(width);
      return lines;
    };
    const dispatchMouse = (
      y: number,
      type: "click" | "press" = "click",
      button: "left" | "right" = "left",
    ) =>
      chat.handleMouse({
        type,
        button,
        x: 5,
        y,
        screenX: 5,
        screenY: y,
        width,
        height: lines.length,
        shift: false,
        alt: false,
        ctrl: false,
      });
    const lineY = (rendered: string[], text: string) =>
      rendered.findIndex((line) => line.replace(ANSI_RE, "").includes(text));

    const firstY = lineY(render(), "npm test");
    expect(firstY).toBeGreaterThan(0);
    const expectCollapsed = () => {
      const output = renderPlain(chat, width);
      expect(output).not.toContain("FULL tests passed");
      expect(output).not.toContain("FULL lint passed");
    };
    dispatchMouse(firstY, "click", "right");
    expectCollapsed();
    dispatchMouse(firstY, "press", "left");
    expectCollapsed();

    const assertClickRoutes = (
      label: string,
      result: string,
      otherResult: string,
    ) => {
      const collapsedLines = render();
      const y = lineY(collapsedLines, label);
      expect(y).toBeGreaterThan(0);
      dispatchMouse(y);
      const expanded = renderPlain(chat, width);
      expect(expanded).toContain(`FULL ${result}`);
      expect(expanded).not.toContain(`FULL ${otherResult}`);

      const expandedLines = render();
      const resultY = lineY(expandedLines, `FULL ${result}`);
      expect(resultY).toBeGreaterThanOrEqual(0);
      dispatchMouse(resultY);
      const collapsed = renderPlain(chat, width);
      expect(collapsed).not.toContain(`FULL ${result}`);
      expect(collapsed).not.toContain(`FULL ${otherResult}`);
    };

    assertClickRoutes("npm test", "tests passed", "lint passed");
    assertClickRoutes("npm run lint", "lint passed", "tests passed");

    width = 50;
    assertClickRoutes("npm test", "tests passed", "lint passed");
    assertClickRoutes("npm run lint", "lint passed", "tests passed");
  });

  test("runs chat container hooks during grouped renders and restores after", () => {
    const chat = new Container();
    const first = createBashRow("npm test");
    const second = createBashRow("npm run lint");
    chat.addChild(first);
    chat.addChild(second);
    settle(first, "tests passed");
    settle(second, "lint passed");

    const sentinel = new Text("hook sentinel", 0, 0);
    const hook: ChatContainerHook = (_container, children) => {
      const originalChildren = [...children];
      const secondIndex = children.indexOf(second);
      children.splice(secondIndex, 1, sentinel);
      return () => {
        children.splice(0, children.length, ...originalChildren);
      };
    };
    chatContainerHooks().add(hook);
    try {
      const lines = chat
        .render(100)
        .map((line) => line.replace(ANSI_RE, "").trimEnd());
      const output = lines.join("\n");
      expect(output).toContain("▏$ npm test → done");
      expect(output).toContain("hook sentinel");
      expect(output).not.toContain("npm run lint");
      expect(output).not.toContain("%");
      expect(output.match(/▏/g)).toHaveLength(1);
      expect(chat.children).toHaveLength(2);
      expect(chat.children[0]).toBe(first);
      expect(chat.children[1]).toBe(second);
    } finally {
      chatContainerHooks().delete(hook);
    }
  });

  test("rolls back a hook that mutates children and then throws", () => {
    const chat = new Container();
    const first = createBashRow("npm test");
    const second = createBashRow("npm run lint");
    chat.addChild(first);
    chat.addChild(second);
    settle(first, "tests passed");
    settle(second, "lint passed");

    const destructiveHook: ChatContainerHook = (_container, children) => {
      children.splice(0, children.length, second, first);
      throw new Error("boom");
    };
    chatContainerHooks().add(destructiveHook);
    try {
      const renderLines = () =>
        chat.render(100).map((line) => line.replace(ANSI_RE, "").trimEnd());
      const lines = renderLines();
      const output = lines.join("\n");
      expect(output).toContain("▏$ npm test → done");
      expect(output).toContain("▏$ npm run lint → done");
      expect(output.indexOf("▏$ npm test")).toBeLessThan(
        output.indexOf("▏$ npm run lint"),
      );
      expect(chat.children).toHaveLength(2);
      expect(chat.children[0]).toBe(first);
      expect(chat.children[1]).toBe(second);
      expect(renderLines()).toEqual(lines);
      expect(chat.children[0]).toBe(first);
      expect(chat.children[1]).toBe(second);
    } finally {
      chatContainerHooks().delete(destructiveHook);
    }
  });

  test("a failing chat container hook does not break grouping", () => {
    const chat = new Container();
    const first = createBashRow("npm test");
    const second = createBashRow("npm run lint");
    chat.addChild(first);
    chat.addChild(second);
    settle(first, "tests passed");
    settle(second, "lint passed");

    const badHook: ChatContainerHook = () => {
      throw new Error("boom");
    };
    chatContainerHooks().add(badHook);
    try {
      const output = renderPlain(chat);
      expect(output).not.toContain("%");
      expect(output.match(/▏/g)).toHaveLength(2);
      expect(output).toContain("▏$ npm test → done");
    } finally {
      chatContainerHooks().delete(badHook);
    }
  });

  test("truncation ellipsis inherits the row tone", () => {
    const codes: Record<string, number> = { muted: 90, error: 31 };
    const ansiTheme = {
      bold: (text: string) => `\x1b[1m${text}\x1b[22m`,
      fg: (color: string, text: string) =>
        `\x1b[${codes[color] ?? 37}m${text}\x1b[0m`,
      bg: (_color: string, text: string) => text,
    };
    for (const handler of sessionHandlers) {
      handler({}, { ui: { theme: ansiTheme, setToolsExpanded() {} } });
    }
    try {
      const settledChat = new Container();
      const settled = createBashRow(
        "a-command-with-a-very-long-target-and-more",
      );
      settledChat.addChild(settled);
      settle(settled, "ok");
      const settledOutput = settledChat.render(48).join("\n");
      expect(settledOutput).toContain("\x1b[90m…");
      expect(settledOutput).not.toContain("\x1b[31m");

      const failedChat = new Container();
      const failed = createBashRow("another-command-with-a-very-long-target");
      failedChat.addChild(failed);
      settle(failed, "boom", true);
      const failedOutput = failedChat.render(48).join("\n");
      expect(failedOutput).toContain("\x1b[31m…");
      expect(failedOutput).not.toContain("\x1b[90m…");
    } finally {
      for (const handler of sessionHandlers) {
        handler({}, { ui: { theme: extensionTheme, setToolsExpanded() {} } });
      }
    }
  });

  test("respects an empty self-rendered tool that opts out of display", () => {
    const definition = {
      name: "silent_self",
      label: "Silent",
      description: "renders no transcript row",
      parameters: { type: "object", properties: {} },
      renderShell: "self" as const,
      execute() {
        throw new Error("not executed");
      },
      renderCall() {
        return new EmptyComponent();
      },
      renderResult() {
        return new EmptyComponent();
      },
    };
    const row = new ToolExecutionComponent(
      "silent_self",
      "silent-1",
      {},
      {},
      definition as never,
      { requestRender() {} } as never,
      process.cwd(),
    );
    const chat = new Container();
    chat.addChild(row);
    settle(row, "hidden result");

    expect(renderPlain(chat)).toBe("");
  });

  test("keeps a hidden self-rendered tool out of a group", () => {
    const definition = {
      name: "silent_group_member",
      label: "Silent",
      description: "renders no transcript row",
      parameters: { type: "object", properties: {} },
      renderShell: "self" as const,
      execute() {
        throw new Error("not executed");
      },
      renderCall() {
        return new EmptyComponent();
      },
      renderResult() {
        return new EmptyComponent();
      },
    };
    const hidden = new ToolExecutionComponent(
      "silent_group_member",
      "silent-group-1",
      { quiet: 1 },
      {},
      definition as never,
      { requestRender() {} } as never,
      process.cwd(),
    );
    const chat = new Container();
    chat.addChild(hidden);
    settle(hidden, "hidden result");
    const visible = createBashRow("npm test");
    chat.addChild(visible);
    settle(visible, "tests passed");

    const output = renderPlain(chat);
    expect(output).toContain("▏$ npm test → done");
    // The row that opted out of the transcript stays out of the group too.
    expect(output).not.toContain("quiet");
    expect(output.match(/▏/g)).toHaveLength(1);
  });

  test("collapses a settled self-rendered MCP row to call and outcome", () => {
    const chat = new Container();
    const row = createMcpRow("mcp-1", { query: "vibecheck" });
    chat.addChild(row);
    settle(row, "# Search Results (1 found)\n\n## 1. vibecheck");

    const output = renderPlain(chat);
    expect(output).toContain('▏* {"query":"vibecheck"} → done');
    expect(output.split("\n")).toHaveLength(1);
    expect(output).not.toContain("Search Results");
  });

  test("shows the diff stat without the hunk for a singleton self-rendered edit row", () => {
    const chat = new Container();
    const row = createMcpRow("mcp-edit-1", { path: "a.ts" }, "edit", "self");
    chat.addChild(row);
    row.updateResult(
      {
        content: [{ type: "text", text: "edited a.ts" }],
        details: { diff: "+new\n-old" },
        isError: false,
      },
      false,
    );

    const output = renderPlain(chat);
    // Edit rows label by path like Pi's native call line, keep the summary
    // line, and surface the change as a +a/-b stat; the hunk stays out of the
    // collapsed row and returns with Ctrl+O.
    expect(output).toContain("± a.ts → +1/-1");
    expect(output).not.toContain("  +new");
    expect(output).not.toContain("  -old");
  });

  test("keeps grouped self-rendered edit rows free of diff blocks", () => {
    const chat = new Container();
    const rows = ["a.ts", "b.ts"].map((path) =>
      createMcpRow(`mcp-edit-${path}`, { path }, "edit", "self"),
    );
    for (const row of rows) chat.addChild(row);
    for (const row of rows) {
      row.updateResult(
        {
          content: [{ type: "text", text: "edited" }],
          details: { diff: "+x\n-y" },
          isError: false,
        },
        false,
      );
    }

    const output = renderPlain(chat);
    expect(output).not.toContain("▏  edit");
    expect(output).toContain("▏± a.ts → +1/-1");
    expect(output).toContain("▏± b.ts → +1/-1");
    expect(output).not.toContain("  +x");
    expect(output).not.toContain("  -y");
    expect(output).not.toContain("edited");
  });
  test("always-expanded tools render natively instead of collapsing", () => {
    const envName = "PI_ALWAYS_EXPANDED_TOOL_CALL_MARKERS";
    for (const handler of shutdownHandlers.splice(0)) handler();
    sessionHandlers.length = 0;
    process.env[envName] = "edit";
    install();
    try {
      const chat = new Container();
      const row = createMcpRow(
        "mcp-edit-always",
        { path: "a.ts" },
        "edit",
        "self",
      );
      chat.addChild(row);
      row.updateResult(
        {
          content: [{ type: "text", text: "edited a.ts" }],
          details: { diff: "+new\n-old" },
          isError: false,
        },
        false,
      );

      const output = renderPlain(chat);
      expect(output).toContain("FULL edited a.ts");
      expect(output).not.toContain("▏±");

      // The list stays authoritative: a global collapse re-expands the row.
      row.setExpanded(false);
      expect(renderPlain(chat)).toContain("FULL edited a.ts");
    } finally {
      delete process.env[envName];
    }
  });

  test("restores a self-rendered MCP row when expanded", () => {
    const chat = new Container();
    const row = createMcpRow("mcp-2", { query: "vibecheck" });
    chat.addChild(row);
    settle(row, "result body");

    row.setExpanded(true);
    const expanded = renderPlain(chat);
    expect(expanded).toContain("FULL result body");
  });

  test("marks skill and registered prompt reads in live, grouped, and expanded views", () => {
    const chat = new Container();
    const skill = createReadRow(
      "/home/user/.agents/skills/writing-prose/SKILL.md",
    );
    const prompt = createReadRow("custom-templates/review.md");
    const ordinary = createReadRow("custom-templates/extension.ts");
    const reference = createReadRow(
      "/home/user/.agents/skills/writing-prose/references/style.md",
    );
    const bash = createBashRow("npm test");
    for (const row of [skill, prompt, ordinary, reference, bash]) {
      chat.addChild(row);
      row.markExecutionStarted();
    }
    let output = renderPlain(chat);
    expect(output).toContain(
      "▏§ /home/user/.agents/skills/writing-prose/SKILL.md",
    );
    expect(output).toContain("▏≡ custom-templates/review.md");
    expect(output).toContain("▏● custom-templates/extension.ts");
    expect(output).toContain("▏§ writing-prose › references/style.md");
    expect(output).toContain("▏$ npm test");

    for (const row of [skill, prompt, ordinary, reference, bash])
      settle(row, "output");
    output = renderPlain(chat);
    expect(output).toContain(
      "▏§ /home/user/.agents/skills/writing-prose/SKILL.md",
    );
    expect(output).toContain("▏≡ custom-templates/review.md");
    for (const width of [8, 20, 80]) {
      for (const line of chat.render(width))
        expect(visibleWidth(line)).toBeLessThanOrEqual(width);
    }
    skill.setExpanded(true);
    expect(renderPlain(chat)).toContain("FULL output");
    expect(renderPlain(chat)).not.toContain("▏§ /home/user/.agents/skills");
  });

  test.each([
    ["custom-templates/review.md", "≡"],
    ["@custom-templates/review.md", "≡"],
    [`${process.cwd()}/custom-templates/review.md`, "≡"],
    ["custom-templates/unregistered.md", "●"],
    ["https://example.com/SKILL.md", "●"],
    ["skill/SKILL.md.bak", "●"],
    ["skill/SKILL.md", "§"],
    ["@SKILL.md", "§"],
  ])("marks a standalone read of %s with %s", (path, glyph) => {
    const row = createReadRow(path);
    settle(row, "output");
    const output = row.render(120).join("\n").replace(ANSI_RE, "");
    expect(output).toContain(`▏${glyph} ${path}`);
  });

  test("preserves a read path wrapped in an OSC 8 hyperlink", () => {
    const chat = new Container();
    const row = createReadRow("tools/kb_mcp/README.md");
    chat.addChild(row);
    settle(row, "alpha\nbeta\ngamma\n");

    const output = renderPlain(chat);
    expect(output).toContain("▏● tools/kb_mcp/README.md:1-400 → 3 lines");
    expect(output).not.toContain("▏● :1-400");
    expect(output).not.toMatch(/\x1b\]/);
  });

  test("preserves a read path wrapped in a BEL-terminated hyperlink", () => {
    const chat = new Container();
    const row = createReadRow("package.json", "\x07");
    chat.addChild(row);
    settle(row, "one\ntwo\n");

    const output = renderPlain(chat);
    expect(output).toContain("▏● package.json:1-400 → 2 lines");
    expect(output).not.toContain("▏● :1-400");
  });

  test("collapses a failed self-rendered MCP row to an error line", () => {
    const chat = new Container();
    const row = createMcpRow("mcp-3", { query: "vibecheck" });
    chat.addChild(row);
    settle(row, "Error: Security violation: 403\n\nlots of detail", true);

    const output = renderPlain(chat);
    expect(output.split("\n")).toHaveLength(1);
    expect(output).toContain(
      '* {"query":"vibecheck"} → Error: Security violation: 403',
    );
    expect(output).not.toContain("lots of detail");
  });

  test("treats MCP details.error results as failures despite isError false", () => {
    const chat = new Container();
    const row = createMcpRow("mcp-404", { tool: "glean_nope" }, "mcp");
    chat.addChild(row);
    row.updateResult(
      {
        content: [{ type: "text", text: 'Tool "glean_nope" not found.' }],
        details: { mode: "call", error: "tool_not_found" },
        isError: false,
      },
      false,
    );

    const output = renderPlain(chat);
    expect(output).toContain('* glean_nope → Tool "glean_nope" not found.');
    expect(output).not.toContain("→ done");
  });

  test.each([
    "server_not_found",
    "server_disabled",
    "server_backoff",
    "server_not_connected",
    "init_failed",
    "init_timeout",
    "not_initialized",
    "server_unavailable",
    "not_connected",
    "timeout",
    "script_error",
    "missing_server",
    "missing_input",
    "oauth_not_supported",
    "auth_start_failed",
    "not_authenticated",
    "auth_complete_failed",
    "query_too_long",
    "unsafe_pattern",
    "invalid_pattern",
    "empty_query",
  ])(
    "treats details.error code %s as a failure despite isError false",
    (code) => {
      const chat = new Container();
      const row = createMcpRow(
        `mcp-fail-${code}`,
        { tool: "glean_search" },
        "mcp",
      );
      chat.addChild(row);
      row.updateResult(
        {
          content: [
            {
              type: "text",
              text: `mcp: ${code}: operation failed\nmore detail`,
            },
          ],
          details: { mode: "call", error: code },
          isError: false,
        },
        false,
      );

      const output = renderPlain(chat);
      expect(output.split("\n")).toHaveLength(1);
      expect(output).toContain(`mcp: ${code}: operation failed`);
      expect(output).not.toContain("more detail");
      expect(output).not.toContain("→ done");
    },
  );

  test("does not collapse default-shell script failures as successes", () => {
    const chat = new Container();
    // mcpScript registers without renderShell, so it uses the default shell.
    const row = createMcpRow(
      "mcpscript-timeout",
      { code: "tools.call()" },
      "mcpScript",
      "default",
    );
    chat.addChild(row);
    row.updateResult(
      {
        content: [{ type: "text", text: "Error: script timed out after 30s" }],
        details: { mode: "script", error: "timeout" },
        isError: false,
      },
      false,
    );

    const output = renderPlain(chat);
    expect(output).toContain("Error: script timed out after 30s");
    expect(output).not.toContain("→ done");
  });

  test("pins a live self-rendered MCP row to its settling line", () => {
    const chat = new Container();
    const row = createMcpRow("mcp-live", { query: "vibecheck", num: 1 });
    chat.addChild(row);
    row.markExecutionStarted();

    const live = renderPlain(chat);
    expect(live.split("\n")).toHaveLength(1);
    expect(live).toContain('* {"query":"vibecheck","num":1}');
    expect(live).toContain("…");
    expect(live).not.toContain('"num": 1');

    settle(row, "results");
    const settled = renderPlain(chat);
    expect(settled.split("\n")).toHaveLength(1);
    expect(settled).toContain('* {"query":"vibecheck","num":1} → done');
  });

  test("squashes string-encoded proxy arguments without escaping", () => {
    const chat = new Container();
    const row = createMcpRow(
      "mcp-proxy",
      {
        tool: "glean_search",
        args: '{"query": "vibecheck", "num_results": 1}',
      },
      "mcp",
    );
    chat.addChild(row);
    settle(row, "results");

    const output = renderPlain(chat);
    expect(output).toContain(
      '* glean_search {"query":"vibecheck","num_results":1} → done',
    );
    expect(output).not.toContain('\\"');
  });

  test("flattens malformed multiline proxy arguments to one line", () => {
    const chat = new Container();
    const row = createMcpRow(
      "mcp-malformed",
      {
        tool: "glean_search",
        args: '{\n  "query": "vibecheck",\n  "broken":\n}',
      },
      "mcp",
    );
    chat.addChild(row);
    row.markExecutionStarted();

    const live = renderPlain(chat);
    expect(live.split("\n")).toHaveLength(1);
    expect(live).toContain('"query"');

    settle(row, "Error: malformed JSON\nmore detail", true);
    const settled = renderPlain(chat);
    expect(settled.split("\n")).toHaveLength(1);
    expect(settled).toContain('"query"');
    expect(settled).toContain("Error: malformed JSON");
    expect(settled).not.toContain("more detail");
  });

  test("keeps collapsed self-rendered rows unboxed", () => {
    const chat = new Container();
    const row = createMcpRow("mcp-box", { query: "x" });
    chat.addChild(row);
    settle(row, "ok");

    const container = (
      row as unknown as { selfRenderContainer: { children: unknown[] } }
    ).selfRenderContainer;
    expect(container.children[0]).not.toBeInstanceOf(Box);
    const rendered = chat.render(100).join("\n");
    expect(rendered).not.toMatch(/\x1b\[(?:4[0-7]|48;)/);
  });

  test("groups adjacent settled MCP rows with real call summaries", () => {
    const chat = new Container();
    const first = createMcpRow("mcp-4", { query: "alpha" });
    const second = createMcpRow("mcp-5", { query: "beta" });
    chat.addChild(first);
    chat.addChild(second);
    settle(first, "alpha results");
    settle(second, "beta results");

    expect(renderRawLines(chat)).toEqual([
      "",
      '  ▏* {"query":"alpha"} → done',
      '  ▏* {"query":"beta"} → done',
    ]);
    const output = renderPlain(chat);
    expect(output).not.toContain("(details omitted)");
    expect(output).not.toContain("▏  glean_search");
    expect(output).toContain('▏* {"query":"alpha"}');
    expect(output).toContain('▏* {"query":"beta"}');
    expect(output).toContain("→ done");
    expect(output).not.toContain("alpha results");
  });

  test("groups live self-rendered rows with args and pending tails", () => {
    const chat = new Container();
    const first = createMcpRow("mcp-l1", { query: "alpha" });
    const second = createMcpRow("mcp-l2", { query: "beta" });
    chat.addChild(first);
    chat.addChild(second);
    first.markExecutionStarted();
    second.markExecutionStarted();

    expect(renderRawLines(chat)).toEqual([
      "",
      '  ▏* {"query":"alpha"} …',
      '  ▏* {"query":"beta"} …',
    ]);
    const output = renderPlain(chat);
    expect(output).toContain('▏* {"query":"alpha"}');
    expect(output).toContain('▏* {"query":"beta"}');
    expect(output).toContain("…");
    expect(output).not.toContain("→ done");

    settle(first, "alpha results");
    settle(second, "beta results");
    expect(renderRawLines(chat)).toEqual([
      "",
      '  ▏* {"query":"alpha"} → done',
      '  ▏* {"query":"beta"} → done',
    ]);
    const settled = renderPlain(chat);
    expect(settled).toContain('▏* {"query":"alpha"}');
    expect(settled).toContain('▏* {"query":"beta"}');
    expect(settled).toContain("→ done");
  });

  test("groups settled failed self rows with successful ones", () => {
    const chat = new Container();
    const ok = createMcpRow("mcp-ok", { query: "x" });
    const failed = createMcpRow("mcp-bad", { query: "y" });
    chat.addChild(ok);
    chat.addChild(failed);
    settle(ok, "fine");
    failed.updateResult(
      {
        content: [
          { type: "text", text: 'Error: not connected to server "glean"' },
        ],
        details: { mode: "call", error: "server_not_connected" },
        isError: false,
      },
      false,
    );

    expect(renderRawLines(chat)).toEqual([
      "",
      '  ▏* {"query":"x"} → done',
      '  ▏* {"query":"y"} → Error: not connected to server "glean"',
    ]);
    const output = renderPlain(chat);
    expect(output.match(/▏/g)).toHaveLength(2);
    expect(output).toContain('▏* {"query":"x"} → done');
    expect(output).toContain(
      '▏* {"query":"y"} → Error: not connected to server "glean"',
    );
  });

  test("groups self-rendered rows that painted live individually", () => {
    const chat = new Container();
    const first = createMcpRow("mcp-s1", { query: "alpha" });
    chat.addChild(first);
    first.markExecutionStarted();
    renderPlain(chat); // first row paints individually while live

    const second = createMcpRow("mcp-s2", { query: "beta" });
    chat.addChild(second);
    second.markExecutionStarted();

    expect(renderRawLines(chat)).toEqual([
      "",
      '  ▏* {"query":"alpha"} …',
      '  ▏* {"query":"beta"} …',
    ]);
    const output = renderPlain(chat);
    expect(output).not.toContain("%");
    expect(output.match(/▏/g)).toHaveLength(2);
    expect(output).toContain('▏* {"query":"alpha"}');
    expect(output).toContain('▏* {"query":"beta"}');
  });

  test("keeps the glyph anchor when the error line is long", () => {
    for (const width of [8, 9, 10, 11, 17, 18, 60]) {
      const chat = new Container();
      const row = createMcpRow("mcp-long-err", { query: "boom" });
      chat.addChild(row);
      settle(
        row,
        'Tool "glean_no_such_tool" not found. Server "glean" has: glean_chat, glean_code_search, glean_employee_search',
        true,
      );

      const output = renderPlain(chat, width);
      expect(output.split("\n")).toHaveLength(1);
      expect(output).not.toBe("…");
      // The row keeps its glyph anchor and the error tail keeps its arrow
      // even at tiny widths; only label and tail text beyond the budget gets
      // cut.
      expect(output).toMatch(/^\s*▏\*/);
      expect(output).toContain("→");
      expect(output).not.toContain("glean_employee_search");
      expect(output.length).toBeLessThanOrEqual(width);
    }
  });

  test("does not ellipsize an untruncated failure line", () => {
    const chat = new Container();
    const row = createMcpRow("mcp-short-err", { query: "x" });
    chat.addChild(row);
    settle(row, "Error: boom", true);

    const output = renderPlain(chat, 60);
    expect(output.split("\n")).toHaveLength(1);
    expect(output).toContain('* {"query":"x"} → Error: boom');
    expect(output).not.toMatch(/…$/);
  });

  test.each([
    "auth_required",
    "approval_required",
    "approval_denied",
    "url_elicitation_required",
    "aborted",
    "no_instructions",
  ])(
    "does not treat informational details.error code %s as a failure",
    (code) => {
      const chat = new Container();
      const row = createMcpRow("mcp-info", { search: "vibecheck" }, "mcp");
      chat.addChild(row);
      row.updateResult(
        {
          content: [{ type: "text", text: `${code}: guidance message` }],
          details: { mode: "list", error: code },
          isError: false,
        },
        false,
      );

      const output = renderPlain(chat);
      expect(output).toContain("→ done");
      expect(output).not.toContain(`${code}: guidance message`);
    },
  );

  test("keeps pagination args in proxy search labels", () => {
    const chat = new Container();
    const row = createMcpRow(
      "mcp-search",
      { search: "vibecheck", limit: 20, offset: 40 },
      "mcp",
    );
    chat.addChild(row);
    settle(row, "results");

    const output = renderPlain(chat);
    expect(output).toContain(
      '* search vibecheck {"limit":20,"offset":40} → done',
    );
  });

  test("names proxy auth actions instead of mislabeling them as list", () => {
    const chat = new Container();
    const row = createMcpRow(
      "mcp-auth",
      { action: "auth-start", server: "glean" },
      "mcp",
    );
    chat.addChild(row);
    settle(row, "ok");

    const output = renderPlain(chat);
    expect(output).toContain("* auth-start @ glean → done");
  });

  test("labels server-only proxy calls as list", () => {
    const chat = new Container();
    const row = createMcpRow("mcp-list", { server: "glean" }, "mcp");
    chat.addChild(row);
    settle(row, "ok");

    const output = renderPlain(chat);
    expect(output).toContain("* list glean → done");
  });

  test("shows a server arg raw for modes the adapter does not scope", () => {
    const chat = new Container();
    const row = createMcpRow(
      "mcp-describe-srv",
      { describe: "glean_search", server: "glean" },
      "mcp",
    );
    chat.addChild(row);
    settle(row, "details");

    const output = renderPlain(chat);
    expect(output).toContain(
      '* describe glean_search {"server":"glean"} → done',
    );
    expect(output).not.toContain("@ glean");
  });

  test("includes the server in proxy call labels", () => {
    const chat = new Container();
    const row = createMcpRow(
      "mcp-srv",
      { tool: "glean_search", server: "glean", args: '{"query": "x"}' },
      "mcp",
    );
    chat.addChild(row);
    settle(row, "ok");

    const output = renderPlain(chat);
    expect(output).toContain('* glean_search @ glean {"query":"x"} → done');
  });

  test.each([
    [
      { tool: "glean_search", args: '{"query": "x"}' },
      '* glean_search {"query":"x"}',
    ],
    [{ connect: "glean" }, "* connect glean"],
    [{ describe: "glean_search" }, "* describe glean_search"],
    [{ instructions: "user" }, "* instructions user"],
    [
      { search: "vibecheck", limit: 20, offset: 40 },
      '* search vibecheck {"limit":20,"offset":40}',
    ],
    [{ action: "auth-start", server: "glean" }, "* auth-start @ glean"],
    [
      {
        action: "auth-complete",
        server: "glean",
        args: '{"redirectUrl":"https://auth.example/cb"}',
      },
      '* auth-complete @ glean {"redirectUrl":"https://auth.example/cb"}',
    ],
    [{ action: "ui-messages" }, "* ui-messages"],
    [{ server: "glean" }, "* list glean"],
    [{}, "* status"],
  ])("labels unambiguous proxy shape %j as %s", (args, label) => {
    const chat = new Container();
    const row = createMcpRow(`mcp-mode-${JSON.stringify(args)}`, args, "mcp");
    chat.addChild(row);
    settle(row, "ok");

    const output = renderPlain(chat);
    expect(output).toContain(`${label} → done`);
  });

  test.each([
    [
      { action: "auth-start", tool: "hammer" },
      ["mcp auth-start @", 'hammer {"'],
    ],
    [
      { connect: "glean", search: "vibecheck" },
      ["mcp: connect glean", "mcp search vibecheck"],
    ],
    [{ tool: "", search: "vibecheck" }, ["mcp search vibecheck", "mcp list"]],
    [{ tool: "" }, ["mcp: tool", "mcp list"]],
    [{ action: "mystery" }, ["mcp: mystery", "mcp list"]],
  ])(
    "renders ambiguous proxy shape %j as its complete args",
    (args, forbidden) => {
      const chat = new Container();
      const row = createMcpRow(
        `mcp-ambig-${JSON.stringify(args)}`,
        args,
        "mcp",
      );
      chat.addChild(row);
      settle(row, "ok");

      const output = renderPlain(chat);
      // Every selector survives in the raw compact shape; no single operation
      // is claimed on the label.
      expect(output).toContain(`* ${JSON.stringify(args)} → done`);
      for (const needle of forbidden) expect(output).not.toContain(needle);
    },
  );

  test("treats an empty search as a present search rather than a list", () => {
    const chat = new Container();
    const row = createMcpRow(
      "mcp-empty-search",
      { search: "", server: "glean" },
      "mcp",
    );
    chat.addChild(row);
    settle(row, "ok");

    const output = renderPlain(chat);
    expect(output).toContain("* search @ glean → done");
    expect(output).not.toContain("mcp list");
  });

  test("does not flatten non-proxy tools that take a tool argument", () => {
    const chat = new Container();
    const row = createMcpRow("mcp-weird", { tool: "hammer" }, "some_tool");
    chat.addChild(row);
    settle(row, "ok");

    const output = renderPlain(chat);
    expect(output).toContain('* {"tool":"hammer"} → done');
  });
});

describe("user bash blocks", () => {
  const codes: Record<string, number> = {
    accent: 35,
    bashMode: 32,
    error: 31,
    warning: 33,
    dim: 90,
  };
  const ansiTheme = {
    bold: (text: string) => `\x1b[1m${text}\x1b[22m`,
    fg: (color: string, text: string) =>
      `\x1b[${codes[color] ?? 37}m${text}\x1b[0m`,
    bg: (_color: string, text: string) => text,
    getBgAnsi: (color: string) =>
      color === "userMessageBg" ? SURFACE_BG : "\x1b[40m",
  };
  const stripControls = (text: string) =>
    text.replace(ANSI_RE, "").replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, "");

  function withTheme(fn: () => void): void {
    for (const handler of sessionHandlers) {
      handler({}, { ui: { theme: ansiTheme, setToolsExpanded() {} } });
    }
    try {
      fn();
    } finally {
      for (const handler of sessionHandlers) {
        handler({}, { ui: { theme: extensionTheme, setToolsExpanded() {} } });
      }
    }
  }

  function createBashBlock(command: string): BashExecutionComponent {
    return new BashExecutionComponent(command, { requestRender() {} } as TUI);
  }

  test("restyles a user bash block as a prompt-style rail block", () => {
    withTheme(() => {
      const bash = createBashBlock("ls ~/matrxi");
      bash.appendOutput("ls: /Users/kg/matrxi: No such file or directory\n");
      bash.setComplete(1, false);

      const lines = bash.render(40);
      expect(stripControls(lines.join("\n"))).not.toContain("─");
      expect(stripControls(lines[0] ?? "")).toMatch(/^\s*$/);
      expect(lines[0]).not.toContain(SURFACE_BG);
      expect(lines.every((line) => visibleWidth(line) === 40)).toBe(true);

      const commandLine = lines.find((line) =>
        stripControls(line).includes("$ ls ~/matrxi"),
      );
      expect(commandLine).toBeDefined();
      // A failed exit recolors the rail red, like the (exit 1) status text.
      expect(commandLine).toContain(
        `\x1b[31m${PROMPT_RAIL}\x1b[0m${SURFACE_BG}`,
      );
      expect(stripControls(commandLine ?? "")).toContain(
        `${PROMPT_RAIL}  $ ls ~/matrxi`,
      );
      const outputLine = lines.find((line) =>
        stripControls(line).includes("No such"),
      );
      expect(outputLine).toContain(SURFACE_BG);

      bash.setComplete(0, false);
      const successLines = bash.render(40);
      const successCommand = successLines.find((line) =>
        stripControls(line).includes("$ ls ~/matrxi"),
      );
      expect(successCommand).toContain(
        `\x1b[32m${PROMPT_RAIL}\x1b[0m${SURFACE_BG}`,
      );
    });
  });

  test.each(["▎", "─"])(
    "falls back to full-width native bash output when styling %s fails",
    (failureText) => {
      const bash = createBashBlock(
        "printf 1234567890123456789012345678901234567890",
      );
      bash.appendOutput("hello\n");
      bash.setComplete(0, false);
      const native = NATIVE_BASH_RENDER.call(bash, 40);
      expect(native.map((line) => stripControls(line).trimEnd())).toEqual([
        "",
        "────────────────────────────────────────",
        " $ printf",
        " 12345678901234567890123456789012345678",
        " 90",
        "",
        " hello",
        "",
        "────────────────────────────────────────",
      ]);
      let rejectStyle = true;
      const theme = {
        ...ansiTheme,
        fg(color: string, text: string) {
          if (rejectStyle && text === failureText)
            throw new Error("injected cosmetic failure");
          return ansiTheme.fg(color, text);
        },
      };
      for (const handler of sessionHandlers) {
        handler({}, { ui: { theme, setToolsExpanded() {} } });
      }

      expect(bash.render(40)).toEqual(native);
      expect(bash.render(40)).toEqual(native);

      rejectStyle = false;
      const recovered = bash.render(40);
      expect(recovered.map((line) => stripControls(line).trimEnd())).toEqual([
        "",
        "  ▎",
        "  ▎  $ printf",
        "  ▎  123456789012345678901234567890123",
        "  ▎  4567890",
        "  ▎",
        "  ▎  hello",
        "  ▎",
        "  ▎",
      ]);
      expect(bash.render(40)).toEqual(recovered);
    },
  );

  test("keeps native bash rendering failures visible", () => {
    const bash = createBashBlock("printf hello");
    bash.setComplete(0, false);
    bash.addChild({
      render() {
        throw new TypeError("native bash render failure");
      },
      invalidate() {},
    });

    expect(() => bash.render(40)).toThrowError(
      new TypeError("native bash render failure"),
    );
  });

  test("repaints a user bash block after a mid-session theme switch", () => {
    const theme = switchableTheme();
    for (const handler of sessionHandlers) {
      handler({}, { mode: "tui", ui: { theme, setToolsExpanded() {} } });
    }
    const bash = createBashBlock("ls");
    bash.setComplete(0, false);
    expect(bash.render(40).join("\n")).toContain(DARK_PALETTE_ANSI);

    theme.switchTo("light");
    // The decorated lines are cached; the palette has to be part of the key.
    const light = bash.render(40).join("\n");
    expect(light).toContain(LIGHT_PALETTE_ANSI);
    expect(light).not.toContain(DARK_PALETTE_ANSI);
  });

  test("falls back to the native shell on very narrow widths", () => {
    withTheme(() => {
      for (const width of [4, 12]) {
        const bash = createBashBlock("ls");
        bash.appendOutput("ok");
        bash.setComplete(0, false);
        const nativeLines = NATIVE_BASH_RENDER.call(bash, width);
        const lines = bash.render(width);
        const output = stripControls(lines.join("\n"));

        expect(lines).toEqual(nativeLines);
        expect(lines.length).toBeGreaterThan(0);
        expect(output).not.toContain(PROMPT_RAIL);
        expect(output).toContain("ls");
        expect(output).toContain("ok");
      }
    });
  });

  test("keeps real-renderer grouping and bash decoration until the final owner shuts down", () => {
    const localStarts: Array<(event: unknown, ctx: unknown) => void> = [];
    const localShutdowns: Array<() => void> = [];
    toolCallMarkers({
      registerCommand() {},
      on(event: string, handler: (event: unknown, ctx: unknown) => void) {
        if (event === "session_start") localStarts.push(handler);
        if (event === "session_shutdown")
          localShutdowns.push(handler as () => void);
      },
    } as unknown as ExtensionAPI);
    for (const handler of localStarts) {
      handler({}, { ui: { theme: extensionTheme, setToolsExpanded() {} } });
    }
    const firstOwnerShutdown = shutdownHandlers.shift()!;
    const finalOwnerShutdown = localShutdowns[0]!;
    const chat = new Container();
    const firstRow = createBashRow("first command");
    const secondRow = createBashRow("second command");
    chat.addChild(firstRow);
    chat.addChild(secondRow);
    settle(firstRow, "first result");
    settle(secondRow, "second result");
    const rawLines = () =>
      chat.render(80).map((line) => line.replace(ANSI_RE, "").trimEnd());
    const groupedLines = rawLines();
    expect(groupedLines.filter((line) => line === "")).toHaveLength(1);
    expect(groupedLines.join("\n")).toContain("▏$ first command");
    expect(groupedLines.join("\n")).toContain("▏$ second command");

    firstOwnerShutdown();
    expect(rawLines()).toEqual(groupedLines);
    firstOwnerShutdown();
    expect(rawLines()).toEqual(groupedLines);
    expect(BashExecutionComponent.prototype.render).not.toBe(
      NATIVE_BASH_RENDER,
    );
    const active = createBashBlock("ls");
    active.setComplete(0, false);
    expect(active.render(40).join("\n")).toContain(PROMPT_RAIL);

    finalOwnerShutdown();
    expect(BashExecutionComponent.prototype.render).toBe(NATIVE_BASH_RENDER);
    const nativeLines = rawLines();
    expect(nativeLines).not.toEqual(groupedLines);
    expect(nativeLines.join("\n")).not.toContain("▏$");
    expect(nativeLines.join("\n")).toContain("$ first command");
    expect(nativeLines.join("\n")).toContain("$ second command");
    expect(nativeLines.join("\n")).toContain("first result");
    expect(nativeLines.join("\n")).toContain("second result");
  });
});

describe("asked questions", () => {
  const codes: Record<string, number> = {
    borderAccent: 35,
    text: 37,
    userMessageText: 30,
    muted: 90,
    warning: 33,
    error: 31,
  };
  const questionTheme = {
    bold: (text: string) => `\x1b[1m${text}\x1b[22m`,
    italic: (text: string) => `\x1b[3m${text}\x1b[23m`,
    fg: (color: string, text: string) =>
      `\x1b[${codes[color] ?? 37}m${text}\x1b[0m`,
    bg: (_color: string, text: string) => text,
    getBgAnsi: (color: string) =>
      color === "userMessageBg" ? SURFACE_BG : "\x1b[40m",
  };
  const stripControls = (text: string) =>
    text.replace(ANSI_RE, "").replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, "");

  const DEFAULT_ARGS = {
    questions: [
      {
        question: "Which call-site shape should `notifications:` use?",
        header: "notifications",
        options: [
          { label: "Nested within subagent", description: "one" },
          { label: "Top-level key", description: "two" },
        ],
      },
    ],
  };
  const ASKED = DEFAULT_ARGS.questions[0]!.question;

  function withTheme(fn: () => void): void {
    for (const handler of sessionHandlers) {
      handler({}, { ui: { theme: questionTheme, setToolsExpanded() {} } });
    }
    try {
      fn();
    } finally {
      for (const handler of sessionHandlers) {
        handler({}, { ui: { theme: extensionTheme, setToolsExpanded() {} } });
      }
    }
  }

  function createQuestionRow(
    id: string,
    toolName = "ask_user_question",
    args: Record<string, unknown> = DEFAULT_ARGS,
  ): ToolExecutionComponent {
    return createMcpRow(id, args, toolName, "default");
  }

  function answer(row: ToolExecutionComponent, details: unknown): void {
    row.updateResult(
      {
        content: [{ type: "text", text: "User has answered your questions." }],
        details,
        isError: false,
      },
      false,
    );
  }

  test.each([
    { width: 80, lead: "a".repeat(63), continuation: "😀tail" },
    { width: 20, lead: "aaa", continuation: "✌️z" },
  ])(
    "keeps a typed grapheme intact at the wrap boundary ($width columns)",
    ({ width, lead, continuation }) => {
      const lines =
        renderQuestionBlock(
          {
            result: {
              details: {
                answers: [
                  {
                    question: "Why?",
                    kind: "custom",
                    answer: lead + continuation,
                  },
                ],
              },
            },
          },
          width,
          questionTheme,
        ) ?? [];

      expect(lines.map((line) => stripControls(line).trimEnd())).toEqual([
        "  ▎",
        "  ▎ > Why?",
        `  ▎   User: ${lead}`,
        `  ▎         ${continuation}`,
        "  ▎",
      ]);
      expect(lines.map(visibleWidth)).toEqual([
        width,
        width,
        width,
        width,
        width,
      ]);
    },
  );

  test.each([
    { source: "args", kind: "custom" },
    { source: "result", kind: "option" },
    { source: "args", kind: "multi" },
  ])(
    "sanitizes question and answer controls ($source/$kind)",
    ({ source, kind }) => {
      withTheme(() => {
        const chat = new Container();
        const question =
          "Ship\x1b[2Jit?\x1b]0;hidden\x07\x00\x7f\x1b[31mready\x1b[0m";
        const response =
          "y\x1b[2Jes\x1b]8;;https://example.invalid\x1b\\\x02please\x1b]8;;\x1b\\";
        const row = createQuestionRow(
          "ask-controls",
          "ask_user_question",
          source === "args" ? { questions: [{ question }] } : {},
        );
        chat.addChild(row);
        answer(row, {
          answers: [
            {
              question,
              kind,
              answer: kind === "multi" ? null : response,
              ...(kind === "multi" ? { selected: [response, "later"] } : {}),
            },
          ],
        });

        // Remove trusted SGR only: CSI/OSC from the input must remain observable.
        const lines = chat.render(60);
        expect(
          lines
            .map((line) => line.replace(/\x1b\[[0-9;]*m/g, "").trimEnd())
            .filter(Boolean),
        ).toEqual([
          "  ▎",
          "  ▎ > Shipit? ready",
          kind === "multi"
            ? "  ▎   User: yes please, later"
            : "  ▎   User: yes please",
          "  ▎",
        ]);
        expect(lines.join("")).not.toContain("\x1b[31m");
        expect(lines[2]).toContain("\x1b[90m\x1b[3m> Ship");
        expect(lines[3]).toContain("\x1b[30m  User: \x1b[1myes");
        expect(lines[3]).not.toContain("\x1b[3m");
        expect(lines[2]).toContain(SURFACE_BG);
        expect(lines.filter(Boolean).map(visibleWidth)).toEqual([
          60, 60, 60, 60,
        ]);
      });
    },
  );

  test("renders a settled question as a railed prompt block", () => {
    withTheme(() => {
      const chat = new Container();
      const row = createQuestionRow("ask-settled");
      chat.addChild(row);
      answer(row, {
        answers: [
          {
            questionIndex: 0,
            question: ASKED,
            kind: "option",
            answer: "Nested within subagent",
          },
        ],
        cancelled: false,
      });

      const lines = chat.render(60);
      const plain = stripControls(lines.join("\n"));
      expect(plain).toContain(PROMPT_RAIL);
      expect(plain).toContain(`> ${ASKED}`);
      expect(plain).toContain("User: Nested within subagent");
      // The tool glyph and the raw argument JSON are gone.
      expect(plain).not.toContain("▏*");
      expect(plain).not.toContain('{"questions"');
      expect(
        lines
          .filter((line) => line !== "")
          .every((line) => visibleWidth(line) === 60),
      ).toBe(true);
    });
  });

  test("joins multi-select labels into one answer line", () => {
    withTheme(() => {
      const chat = new Container();
      const row = createQuestionRow("ask-multi");
      chat.addChild(row);
      answer(row, {
        answers: [
          {
            questionIndex: 0,
            question: ASKED,
            kind: "multi",
            answer: null,
            selected: ["Nested within subagent", "Top-level key"],
          },
        ],
        cancelled: false,
      });

      expect(renderPlain(chat)).toContain(
        "User: Nested within subagent, Top-level key",
      );
    });
  });

  test("matches reordered answers to each question", () => {
    withTheme(() => {
      const chat = new Container();
      const args = {
        questions: [
          { ...DEFAULT_ARGS.questions[0]!, question: "First question?" },
          { ...DEFAULT_ARGS.questions[0]!, question: "Second question?" },
        ],
      };
      const row = createQuestionRow("ask-pair", "ask_user_question", args);
      chat.addChild(row);
      answer(row, {
        answers: [
          {
            questionIndex: 1,
            question: "Second question?",
            kind: "custom",
            answer: "typed by hand",
          },
          {
            questionIndex: 0,
            question: "First question?",
            kind: "option",
            answer: "Alpha",
          },
        ],
        cancelled: false,
      });

      expect(renderPlain(chat).split("\n")).toEqual([
        "  ▎",
        "  ▎ > First question?",
        "  ▎   User: Alpha",
        "  ▎",
        "  ▎ > Second question?",
        "  ▎   User: typed by hand",
        "  ▎",
      ]);
    });
  });

  test("reads a decline as the canonical rpiv text", () => {
    withTheme(() => {
      const chat = new Container();
      const row = createQuestionRow("ask-declined");
      chat.addChild(row);
      answer(row, { answers: [], cancelled: true });

      const plain = renderPlain(chat);
      expect(plain).toContain("> Which call-site shape should");
      expect(plain).toContain("User declined to answer questions");
      expect(plain).not.toContain("User: (no answer)");
    });
  });

  test("shows a live question with an awaiting tail", () => {
    withTheme(() => {
      const chat = new Container();
      const row = createQuestionRow("ask-live");
      chat.addChild(row);

      const lines = chat.render(60);
      const plain = lines.map(stripControls).join("\n");
      expect(plain).toContain("> Which call-site shape should");
      expect(plain).toContain("awaiting your answer…");
      // Warning tone, like every other pending row.
      expect(lines.join("\n")).toContain("\x1b[33mawaiting your answer…");
    });
  });

  test("recognizes a foreign question tool by its result shape", () => {
    withTheme(() => {
      const chat = new Container();
      const row = createQuestionRow("ask-foreign", "vendor_ask", {
        questions: [{ question: "Ship it?" }],
      });
      chat.addChild(row);
      answer(row, {
        answers: [{ question: "Ship it?", kind: "option", answer: "yes" }],
        cancelled: false,
      });

      const plain = renderPlain(chat);
      expect(plain).toContain("> Ship it?");
      expect(plain).toContain("User: yes");
      expect(plain).not.toContain("* {");
    });
  });

  test("keeps the generic row when the questionnaire never ran", () => {
    withTheme(() => {
      const chat = new Container();
      const row = createQuestionRow("ask-failed");
      chat.addChild(row);
      row.updateResult(
        {
          content: [{ type: "text", text: "Error: UI not available" }],
          details: { answers: [], cancelled: true, error: "no_ui" },
          isError: false,
        },
        false,
      );

      const plain = renderPlain(chat);
      expect(plain).not.toContain(PROMPT_RAIL);
      expect(plain).toContain("▏*");
    });
  });

  test("keeps native question failures visible in the error tone", () => {
    withTheme(() => {
      const chat = new Container();
      const row = createQuestionRow("ask-native-error", "ask_user_question", {
        questions: [{ question: "Ship it?" }],
      });
      chat.addChild(row);
      row.updateResult(
        {
          isError: true,
          content: [{ type: "text", text: "Question service unavailable" }],
        },
        false,
      );

      const lines = chat.render(100);
      const plain = stripControls(lines.join("\n"));
      expect(plain).toContain("→ Question service unavailable");
      expect(plain).not.toContain("User: (no answer)");
      expect(plain).not.toContain(PROMPT_RAIL);
      expect(lines.join("\n")).toContain(
        "\x1b[31mQuestion service unavailable\x1b[0m",
      );
    });
  });

  test("keeps foreign tools generic when answer details have invalid shapes", () => {
    const invalidDetails = [
      null,
      {},
      { answers: null },
      { answers: [null] },
      { answers: [{ question: 1 }] },
      { answers: [{ question: "Ship it?", answer: true }] },
      { answers: [{ question: "Ship it?", selected: "yes" }] },
      { answers: [{ question: "Ship it?", selected: ["yes", false] }] },
    ];

    withTheme(() => {
      invalidDetails.forEach((details, index) => {
        const chat = new Container();
        const row = createQuestionRow("ask-invalid-" + index, "vendor_ask", {
          questions: [{ question: "Ship it?" }],
        });
        chat.addChild(row);
        answer(row, details);

        const plain = renderPlain(chat);
        expect(plain, "details case " + index).not.toContain(PROMPT_RAIL);
        expect(plain, "details case " + index).toContain("▏*");
      });
    });
  });

  test("styles the full question in gray italics and bolds only the user's reply", () => {
    withTheme(() => {
      const chat = new Container();
      const row = createQuestionRow("ask-replay-style");
      chat.addChild(row);
      answer(row, {
        answers: [
          {
            questionIndex: 0,
            question: ASKED,
            kind: "option",
            answer: "Nested response stays bold on wrapped lines",
          },
        ],
        cancelled: false,
      });

      const styled = chat.render(42).join("\n");
      expect(styled).toContain(
        "\x1b[90m\x1b[3m> Which call-site shape should\x1b[23m",
      );
      expect(styled).toContain(
        "\x1b[90m\x1b[3m  `notifications:` use?\x1b[23m",
      );
      expect(styled).toContain(
        "\x1b[30m  User: \x1b[1mNested response stays bold\x1b[22m",
      );
      expect(styled).toContain(
        "\x1b[30m        \x1b[1mon wrapped lines\x1b[22m",
      );

      answer(row, {
        answers: [{ question: ASKED, questionIndex: 0, answer: null }],
        cancelled: false,
      });
      expect(chat.render(42).join("\n")).toContain(
        "\x1b[30m  User: (no answer)",
      );
    });
  });

  test("costs no italics on a theme that cannot render them", () => {
    const { italic: _italic, ...plainTheme } = questionTheme;
    for (const handler of sessionHandlers) {
      handler({}, { ui: { theme: plainTheme, setToolsExpanded() {} } });
    }
    try {
      const chat = new Container();
      const row = createQuestionRow("ask-no-italics");
      chat.addChild(row);
      answer(row, {
        answers: [
          {
            questionIndex: 0,
            question: ASKED,
            kind: "option",
            answer: "nested",
          },
        ],
        cancelled: false,
      });
      const questionLine = chat
        .render(60)
        .find((line) =>
          stripControls(line).includes("> Which call-site shape"),
        )!;
      expect(questionLine).not.toContain("\x1b[3m");
    } finally {
      for (const handler of sessionHandlers) {
        handler({}, { ui: { theme: extensionTheme, setToolsExpanded() {} } });
      }
    }
  });

  test("pads the block with background rows like a submitted prompt", () => {
    withTheme(() => {
      const chat = new Container();
      const row = createQuestionRow("ask-padding");
      chat.addChild(row);
      answer(row, {
        answers: [
          {
            questionIndex: 0,
            question: ASKED,
            kind: "option",
            answer: "nested",
          },
        ],
        cancelled: false,
      });

      const rendered = chat.render(60).slice(1);
      expect(rendered).toHaveLength(4);
      for (const line of [rendered[0], rendered[3]]) {
        expect(stripControls(line!).trim()).toBe(PROMPT_RAIL);
        // The padding row is a fully painted body row, not a bare spacer.
        expect(line).toContain(SURFACE_BG);
        expect(visibleWidth(line!)).toBe(60);
      }
      const bodyWithResets = "a\x1b[0mb\x1b[mc\x1b[49md";
      const continuousSurface = renderRailedBlockLines(
        [bodyWithResets],
        20,
        {
          fg: (_color, text) => text,
          getBgAnsi: () => SURFACE_BG,
        },
        2,
        "muted",
        { left: 1, right: 2 },
      );
      expect(continuousSurface).toEqual([
        `  ${PROMPT_RAIL}${SURFACE_BG} a\x1b[0m${SURFACE_BG}b\x1b[m${SURFACE_BG}c\x1b[49m${SURFACE_BG}d${" ".repeat(10)}\x1b[49m  `,
      ]);
    });
  });

  test("matches pi-content-layout's submitted-prompt geometry", () => {
    withTheme(() => {
      const width = 60;
      const long = "x".repeat(400);
      // The same prefixed content through this package's block and through the
      // submitted-prompt renderer = the same shell columns.
      const reference = stripControls(
        renderSubmittedUserLines(
          [`  User: ${long}`],
          width,
          questionTheme as never,
          contentInset(width),
        )[0]!,
      );

      const chat = new Container();
      const row = createQuestionRow("ask-geometry");
      chat.addChild(row);
      answer(row, {
        answers: [
          { questionIndex: 0, question: ASKED, kind: "custom", answer: long },
        ],
        cancelled: false,
      });
      const lines = chat.render(width).map(stripControls);
      const answerIndex = lines.findIndex((line) => line.includes("User: xxx"));
      const answerLine = lines[answerIndex]!;
      const continuation = lines[answerIndex + 1]!;

      const runLength = (line: string) =>
        (line.match(/x+/g) ?? []).join("").length;
      const runStart = (line: string) => line.indexOf("x");
      const runEnd = (line: string) => line.lastIndexOf("x");
      expect(runStart(continuation)).toBe(runStart(reference));
      expect(runStart(answerLine)).toBe(runStart(reference));
      expect(runLength(answerLine)).toBe(runLength(reference));
      expect(runEnd(answerLine)).toBe(runEnd(reference));
      expect(visibleWidth(answerLine)).toBe(visibleWidth(reference));
    });
  });

  test("separates each question with one painted blank row", () => {
    withTheme(() => {
      const chat = new Container();
      const asked = ["One?", "Two?", "Three?"];
      const content = "a line of answer";
      const row = createQuestionRow("ask-spacing", "ask_user_question", {
        questions: asked.map((question) => ({
          ...DEFAULT_ARGS.questions[0]!,
          question,
        })),
      });
      chat.addChild(row);
      answer(row, {
        answers: asked.map((question, questionIndex) => ({
          questionIndex,
          question,
          kind: "custom",
          answer: content,
        })),
        cancelled: false,
      });

      const rendered = chat.render(60);
      expect(renderPlain(chat).split("\n")).toEqual([
        "  ▎",
        "  ▎ > One?",
        `  ▎   User: ${content}`,
        "  ▎",
        "  ▎ > Two?",
        `  ▎   User: ${content}`,
        "  ▎",
        "  ▎ > Three?",
        `  ▎   User: ${content}`,
        "  ▎",
      ]);
      // Every spacer is a fully painted body row, not a bare blank line.
      const bodyRows = rendered.filter((line) => line.includes(SURFACE_BG));
      expect(bodyRows).toHaveLength(
        rendered.filter((line) => line !== "").length,
      );
    });
  });

  test("keeps a lone question's outcome on the line after it", () => {
    withTheme(() => {
      const chat = new Container();
      const row = createQuestionRow("ask-lone-decline");
      chat.addChild(row);
      answer(row, { answers: [], cancelled: true });

      expect(renderPlain(chat).split("\n")).toEqual([
        "  ▎",
        `  ▎ > ${ASKED}`,
        "  ▎ User declined to answer questions",
        "  ▎",
      ]);
    });
  });

  test("separates a global outcome from a multi-question ask", () => {
    withTheme(() => {
      const chat = new Container();
      const row = createQuestionRow("ask-pair-decline", "ask_user_question", {
        questions: [
          { ...DEFAULT_ARGS.questions[0]!, question: "First?" },
          { ...DEFAULT_ARGS.questions[0]!, question: "Second?" },
        ],
      });
      chat.addChild(row);
      answer(row, { answers: [], cancelled: true });

      expect(renderPlain(chat).split("\n")).toEqual([
        "  ▎",
        "  ▎ > First?",
        "  ▎",
        "  ▎ > Second?",
        "  ▎",
        "  ▎ User declined to answer questions",
        "  ▎",
      ]);
    });
  });

  test("never joins an adjacent tool group", () => {
    withTheme(() => {
      const chat = new Container();
      const read = createReadRow("src/a.ts");
      const question = createQuestionRow("ask-grouped");
      const second = createReadRow("src/b.ts");
      chat.addChild(read);
      chat.addChild(question);
      chat.addChild(second);
      settle(read, "one\ntwo");
      answer(question, {
        answers: [{ question: ASKED, kind: "option", answer: "nested" }],
        cancelled: false,
      });
      settle(second, "three");

      const plain = renderPlain(chat);
      expect(plain).toContain("> Which call-site shape should");
      // The reads flank the block instead of folding in with it.
      expect(
        plain.split("\n").filter((line) => line.includes("src/")),
      ).toHaveLength(2);
    });
  });
});

describe("lifecycle hardening", () => {
  test.each(["restored", "buried"] as const)(
    "reload uses current subagent emojis after the previous presentation wrapper shuts down first (%s)",
    (placement) => {
      for (const handler of shutdownHandlers.splice(0)) handler();
      sessionHandlers.length = 0;

      const proto = ToolExecutionComponent.prototype;
      const key = Symbol.for("kg.pi.toolPresentation.v3");
      const previous = Object.getOwnPropertyDescriptor(proto, key);
      const render = proto.render;
      const updateDisplay = Object.getOwnPropertyDescriptor(
        proto,
        "updateDisplay",
      )?.value as (this: ToolExecutionComponent) => void;
      // The old release leaves this slot and its disabled render delegate
      // behind when another extension owns the prototype method at shutdown.
      const retired = {
        owners: 0,
        disabled: true,
        originalUpdateDisplay: updateDisplay,
        patchedUpdateDisplay(this: ToolExecutionComponent) {
          retired.originalUpdateDisplay.call(this);
        },
        originalRender: render,
        patchedRender(this: ToolExecutionComponent, width: number) {
          if (retired.disabled) return retired.originalRender.call(this, width);
          return ["  ▏  [tester] Review it. → done"];
        },
      };
      Object.defineProperty(proto, "updateDisplay", {
        value: retired.patchedUpdateDisplay,
      });
      Object.defineProperty(proto, key, { configurable: true, value: retired });
      proto.render =
        placement === "restored"
          ? retired.patchedRender
          : function (this: ToolExecutionComponent, width: number) {
              return [
                ...retired.patchedRender.call(this, width),
                "outer decoration",
              ];
            };
      try {
        install();
        const chat = new Container();
        const row = createSubagentRow("tester", "Review it.");
        chat.addChild(row);
        settle(row, "child result");
        const expected =
          "  ▏👾 [tester] Review it. → done" +
          (placement === "buried" ? "\nouter decoration" : "");
        expect(renderPlain(chat)).toBe(expected);
        expect(renderPlain(chat)).toBe(expected);
      } finally {
        for (const handler of shutdownHandlers.splice(0)) handler();
        Object.defineProperty(proto, "updateDisplay", { value: updateDisplay });
        proto.render = render;
        if (previous) Object.defineProperty(proto, key, previous);
        else Reflect.deleteProperty(proto, key);
      }
    },
  );

  test("reloaded thinking owner supplies the theme through a buried wrapper from an older module instance", async () => {
    vi.useFakeTimers();
    const proto = AssistantMessageComponent.prototype;
    const buried = proto.updateContent;
    const starts: Array<(event: unknown, ctx: unknown) => void> = [];
    const stops: Array<() => void> = [];
    const message = {
      role: "assistant",
      content: [{ type: "thinking", thinking: "ponder" }],
    } as never;
    proto.updateContent = function (...args) {
      return buried.apply(this, args);
    };
    try {
      for (const handler of shutdownHandlers.splice(0)) handler();
      // Pi reloads entrypoints with moduleCache: false. The old wrapper must
      // use the new instance's context, not its own cleared module globals.
      vi.resetModules();
      const { default: reloadedThinkingMarkers } = await import(
        "../src/thinking-block-merger.ts"
      );
      reloadedThinkingMarkers({
        on(event: string, handler: never) {
          if (event === "session_start") starts.push(handler);
          if (event === "session_shutdown") stops.push(handler);
        },
        getThinkingLevel: () => "high",
      } as unknown as ExtensionAPI);
      for (const start of starts) {
        start(
          {},
          {
            mode: "tui",
            ui: {
              theme: {
                ...extensionTheme,
                getFgAnsi: (color: string) =>
                  fgAnsiStrict(
                    {
                      thinkingHigh: "\x1b[38;5;201m",
                      muted: "\x1b[38;5;244m",
                    },
                    color,
                  ),
              },
            },
          },
        );
      }
      vi.setSystemTime(1_000);
      const assistant = new AssistantMessageComponent(undefined, true);
      const update = assistant.updateContent as unknown as (
        message: unknown,
        streaming: boolean,
      ) => void;
      update.call(assistant, message, true);
      expect
        .soft(assistant.render(80).join("\n"))
        .toContain("\x1b[23m\x1b[38;5;201m\x1b[1m⠋\x1b[22m Thinking…\x1b[39m");
      vi.setSystemTime(2_000);
      update.call(assistant, message, false);
      expect
        .soft(assistant.render(80).join("\n"))
        .toContain(
          "\x1b[23m\x1b[38;5;244m\x1b[2m▏\x1b[22m\x1b[1m*\x1b[22m Thought · 1.0s\x1b[39m",
        );
    } finally {
      for (const stop of stops) stop();
      proto.updateContent = buried;
      vi.useRealTimers();
    }
  });

  test("goes inert when a later wrapper buries every patch", () => {
    // Simulate another extension wrapping the same prototypes after this one
    // installed: markers can no longer restore them at shutdown, so each
    // wrapper has to delegate rather than outlive its owner.
    const toolProto = ToolExecutionComponent.prototype as unknown as {
      render: (this: unknown, width: number) => string[];
    };
    const containerProto = Container.prototype as unknown as {
      render: (this: unknown, width: number) => string[];
    };
    const bashProto = BashExecutionComponent.prototype as unknown as {
      render: (this: unknown, width: number) => string[];
    };
    const assistantProto = AssistantMessageComponent.prototype as unknown as {
      updateContent: (this: unknown, ...args: unknown[]) => void;
    };
    const buriedTool = toolProto.render;
    const buriedContainer = containerProto.render;
    const buriedBash = bashProto.render;
    const buriedAssistant = assistantProto.updateContent;
    toolProto.render = function (this: unknown, width: number) {
      return buriedTool.call(this, width);
    };
    containerProto.render = function (this: unknown, width: number) {
      return buriedContainer.call(this, width);
    };
    bashProto.render = function (this: unknown, width: number) {
      return buriedBash.call(this, width);
    };
    assistantProto.updateContent = function (
      this: unknown,
      ...args: unknown[]
    ) {
      buriedAssistant.apply(this, args);
    };

    try {
      for (const handler of shutdownHandlers.splice(0)) handler();

      const chat = new Container();
      const row = createBashRow("npm test");
      chat.addChild(row);
      settle(row, "tests passed");
      const collapsed = renderPlain(chat);
      expect(collapsed).toContain("npm test");
      expect(collapsed).not.toContain("▏$ npm test");

      const bash = new BashExecutionComponent("ls", {
        requestRender() {},
      } as TUI);
      bash.setComplete(0, false);
      expect(bash.render(40).join("\n")).not.toContain(PROMPT_RAIL);

      const message = {
        role: "assistant",
        content: [{ type: "thinking", thinking: "ponder" }],
        stopReason: "stop",
      } as never;
      const assistant = new AssistantMessageComponent(message, true);
      const updateContent = assistant.updateContent.bind(assistant) as (
        message: unknown,
        streaming?: boolean,
      ) => void;
      updateContent(message, false);
      // Pi's default label is back, with none of our styling: the patch is
      // inert and never replaced the label's text node.
      const label = assistant
        .render(40)
        .find((line) => line.includes("Thinking"));
      expect(label).toBeDefined();
    } finally {
      toolProto.render = buriedTool;
      containerProto.render = buriedContainer;
      bashProto.render = buriedBash;
      assistantProto.updateContent = buriedAssistant;
    }
  });
});

describe("composition with pi-content-layout", () => {
  type PiHandler = (event: unknown, ctx: unknown) => void;

  function installBoth(layoutFirst: boolean): {
    fireShutdown: () => void;
    shutdownNext: () => void;
  } {
    const starts: PiHandler[] = [];
    const shutdowns: PiHandler[] = [];
    const pi = {
      registerCommand() {},
      on(event: string, handler: PiHandler) {
        if (event === "session_start") starts.push(handler);
        if (event === "session_shutdown") shutdowns.push(handler);
      },
      registerMessageRenderer() {},
    } as unknown as ExtensionAPI;
    const ctx = {
      mode: "tui",
      ui: {
        theme: extensionTheme,
        setToolsExpanded() {},
        getEditorComponent: () => undefined,
        setEditorComponent() {},
      },
    };
    const fireStart = () => {
      for (const handler of starts) handler({}, ctx);
    };
    const fireShutdown = () => {
      for (const handler of shutdowns.splice(0)) handler({}, ctx);
    };
    const shutdownNext = () => {
      shutdowns.shift()?.({}, ctx);
    };
    // Retire the beforeEach install so this helper owns the full lifecycle.
    for (const handler of shutdownHandlers.splice(0)) handler();
    if (layoutFirst) {
      contentLayout(pi);
      fireStart();
      toolCallMarkers(pi);
      fireStart();
    } else {
      toolCallMarkers(pi);
      contentLayout(pi);
      fireStart();
    }
    return { fireShutdown, shutdownNext };
  }

  function buildTranscript(): Container {
    const chat = new Container();
    chat.addChild(
      new AssistantMessageComponent({
        role: "assistant",
        content: [{ type: "text", text: "neighbor" }],
        stopReason: "stop",
      } as never),
    );
    chat.addChild(new Text("Reloaded keybindings", 1, 0));
    const first = createBashRow("npm test");
    const second = createBashRow("npm run lint");
    chat.addChild(first);
    chat.addChild(second);
    settle(first, "tests passed");
    settle(second, "lint passed");
    return chat;
  }

  function expectGroupedAndInset(chat: Container): void {
    const rawLines = renderRawLines(chat);
    expect(rawLines).toEqual([
      "",
      "  neighbor",
      "  Reloaded keybindings",
      "",
      "  ▏$ npm test → done",
      "  ▏$ npm run lint → done",
    ]);
    const output = renderPlain(chat);
    expect(output).not.toContain("%");
    expect(output.match(/▏/g)).toHaveLength(2);
    expect(output).toContain("▏$ npm test → done");
    expect(output).toContain("▏$ npm run lint → done");
    expect(output).toMatch(/^ {2}Reloaded keybindings/m);
  }

  test("grouping and the system-text inset compose when markers installs first", () => {
    const { fireShutdown } = installBoth(false);
    try {
      expectGroupedAndInset(buildTranscript());
    } finally {
      fireShutdown();
    }
  });

  test("grouping and the system-text inset compose when content-layout installs first", () => {
    const { fireShutdown } = installBoth(true);
    try {
      expectGroupedAndInset(buildTranscript());
    } finally {
      fireShutdown();
    }
  });

  test("replaces an old group renderer restored by another extension during reload", () => {
    const previousRender = Container.prototype.render;
    // Pi can share Container between extensions at runtime. Simulate an outer
    // wrapper, then remove it after markers has already shut down.
    Container.prototype.render = function (width) {
      return previousRender.call(this, width);
    };
    try {
      for (const handler of shutdownHandlers.splice(0)) handler();
    } finally {
      Container.prototype.render = previousRender;
    }

    sessionHandlers.length = 0;
    install();
    expect(Container.prototype.render).not.toBe(previousRender);
    expect(renderPlain(buildTranscript())).toMatch(
      /^  ▏\$ npm test → done\n  ▏\$ npm run lint → done$/m,
    );
  });

  test("grouping stops when markers shuts down before content-layout", () => {
    const { fireShutdown, shutdownNext } = installBoth(false);
    try {
      // Markers' shutdown runs first: the grouping wrapper is shadowed by
      // content-layout and cannot be uninstalled, so it must go inert.
      shutdownNext();
      const output = renderPlain(buildTranscript());
      expect(output).not.toContain("▏  bash");
      expect(output).not.toContain("▏$ npm test");

      // Content-layout's shutdown then restores the wrapper it captured —
      // the now-inert grouping wrapper — so system text loses its inset too.
      shutdownNext();
      const restored = renderPlain(buildTranscript());
      expect(restored).not.toContain("▏");
      expect(restored).not.toMatch(/^ {2}Reloaded keybindings/m);
      expect(restored).toMatch(/^ Reloaded keybindings/m);
    } finally {
      fireShutdown();
    }
  });
});
