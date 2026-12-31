import type {
  ExtensionAPI,
  KeybindingsManager,
  Theme,
  ThemeColor,
} from "@earendil-works/pi-coding-agent";
import {
  AssistantMessageComponent,
  initTheme,
  InteractiveMode,
  ToolExecutionComponent,
  UserMessageComponent,
} from "@earendil-works/pi-coding-agent";
import type { EditorComponent, EditorTheme, TUI } from "@earendil-works/pi-tui";
import {
  Container,
  Loader,
  Text,
  TruncatedText,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  chatContainerHooks,
  runChatContainerHooks,
} from "../src/container-hooks.ts";
import contentLayout from "../src/index.ts";
import { OUTER_INSET } from "../src/render.ts";

const CSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const CONTROL_RE =
  /\x1b(?:\][^\x07]*(?:\x07|\x1b\\)|_[^\x07]*(?:\x07|\x1b\\))/g;
const stripControls = (text: string) =>
  text.replace(CONTROL_RE, "").replace(CSI_RE, "");

const SURFACE_BG = "\x1b[48;5;22m";

function bgAnsiFor(color: string): string {
  if (color === "userMessageBg") return SURFACE_BG;
  return color === "userMessageBg" ? "\x1b[44m" : "\x1b[40m";
}

const FG_CODES: Record<string, number> = {
  accent: 35,
  borderAccent: 35,
  bashMode: 32,
  error: 31,
  warning: 33,
  dim: 90,
  muted: 90,
  userMessageText: 37,
  steeringMessage: 34,
};
let steeringMessageTokenAvailable = false;

const theme = {
  fg(color: ThemeColor, text: string) {
    return `${this.getFgAnsi(color)}${text}\x1b[39m`;
  },
  getFgAnsi(color: ThemeColor) {
    if (
      color === ("steeringMessage" as ThemeColor) &&
      !steeringMessageTokenAvailable
    ) {
      throw new Error(`Unknown theme color: ${color}`);
    }
    return `\x1b[${FG_CODES[color] ?? 90}m`;
  },
  bg(color: string, text: string) {
    return `${bgAnsiFor(color)}${text}\x1b[49m`;
  },
  getBgAnsi: bgAnsiFor,
} as Theme;

type EditorFactory = (
  tui: TUI,
  editorTheme: EditorTheme,
  keybindings: KeybindingsManager,
) => EditorComponent;

type Handler = (event: unknown, ctx: TestContext) => void;

type TestContext = {
  mode: "tui" | "print" | "rpc" | "json";
  ui: {
    theme: Theme;
    getEditorComponent(): EditorFactory | undefined;
    setEditorComponent(factory: EditorFactory | undefined): void;
  };
};

class TestEditor implements EditorComponent {
  borderColor = (text: string) => text;
  paddingX = 0;
  text = "";
  handled: string[] = [];
  invalidations = 0;

  render(width: number): string[] {
    const border = this.borderColor("─").repeat(width);
    const content = " ".repeat(this.paddingX) + this.text;
    const line = content + " ".repeat(Math.max(0, width - content.length));
    return [border, line, border];
  }
  invalidate(): void {
    this.invalidations++;
  }
  getText(): string {
    return this.text;
  }
  setText(text: string): void {
    this.text = text;
  }
  handleInput(data: string): void {
    this.handled.push(data);
  }
}

function createHarness(previous?: EditorFactory) {
  const handlers = new Map<string, Handler>();
  let currentFactory = previous;
  const context: TestContext = {
    mode: "tui",
    ui: {
      theme,
      getEditorComponent: () => currentFactory,
      setEditorComponent(factory) {
        currentFactory = factory;
      },
    },
  };

  contentLayout({
    on(event: string, handler: Handler) {
      handlers.set(event, handler);
    },
    registerMessageRenderer() {},
  } as unknown as ExtensionAPI);

  return {
    context,
    fire(event: string) {
      handlers.get(event)?.({}, context);
    },
    get factory() {
      return currentFactory;
    },
    set factory(factory: EditorFactory | undefined) {
      currentFactory = factory;
    },
  };
}

const activeHarnesses: ReturnType<typeof createHarness>[] = [];

beforeEach(() => {
  initTheme("dark");
});

afterEach(() => {
  for (const harness of activeHarnesses.splice(0)) {
    harness.fire("session_shutdown");
  }
});

describe("editor factory composition", () => {
  test("keeps the previous editor's native border and behavior", () => {
    const target = new TestEditor();
    const nativeRender = target.render.bind(target);
    const nativeInvalidate = target.invalidate.bind(target);
    let cached: string[] | undefined;
    target.render = (width) => (cached ??= nativeRender(width));
    target.invalidate = () => {
      cached = undefined;
      nativeInvalidate();
    };
    target.text = "hello";
    const previous: EditorFactory = () => target;
    const harness = createHarness(previous);
    activeHarnesses.push(harness);

    harness.fire("session_start");
    expect(harness.factory).not.toBe(previous);
    const editor = harness.factory?.(
      {} as TUI,
      {} as EditorTheme,
      {} as KeybindingsManager,
    );
    expect(editor).toBeDefined();

    expect(stripControls(editor?.render(30)[1] ?? "")).toMatch(/^hello/);
    editor?.handleInput("x");
    editor?.setText("changed");
    expect(stripControls(editor?.render(30)[1] ?? "")).toMatch(/^hello/);
    editor?.invalidate();
    expect(target.handled).toEqual(["x"]);
    expect(target.getText()).toBe("changed");

    const lines = editor?.render(30) ?? [];
    expect(lines).toHaveLength(3);
    expect(stripControls(lines[0] ?? "")).toBe("─".repeat(30));
    expect(stripControls(lines[1] ?? "")).toMatch(/^changed/);
    expect(stripControls(lines[2] ?? "")).toBe("─".repeat(30));
    expect(lines.every((line) => visibleWidth(line) === 30)).toBe(true);
    expect(lines.every((line) => !line.includes(SURFACE_BG))).toBe(true);
    expect(stripControls(lines.join("\n"))).not.toContain("▎");

    harness.fire("session_shutdown");
    activeHarnesses.pop();
    expect(harness.factory).toBe(previous);
  });

  test("creates Pi's CustomEditor when no previous factory exists", () => {
    const harness = createHarness();
    activeHarnesses.push(harness);
    harness.fire("session_start");

    const editor = harness.factory?.(
      { terminal: { rows: 24 }, requestRender() {} } as unknown as TUI,
      {
        borderColor: (text: string) => text,
        selectList: {},
      } as EditorTheme,
      {} as KeybindingsManager,
    );
    expect(editor).toBeDefined();
    expect("actionHandlers" in (editor ?? {})).toBe(true);
    const lines = editor?.render(30) ?? [];
    expect(lines.every((line) => visibleWidth(line) === 30)).toBe(true);
    expect(stripControls(lines[0] ?? "")).toContain("─");
    expect(stripControls(lines.at(-1) ?? "")).toContain("─");
    expect(lines.every((line) => !line.includes(SURFACE_BG))).toBe(true);
  });

  test("preserves real editor input, cursor, multiline, paste, and submission", () => {
    const harness = createHarness();
    activeHarnesses.push(harness);
    harness.fire("session_start");

    const keybindings = {
      matches(data: string, action: string) {
        return (
          (data === "\x1b[D" && action === "tui.editor.cursorLeft") ||
          (data === "\x1b[C" && action === "tui.editor.cursorRight") ||
          (data === "\r" && action === "tui.input.submit")
        );
      },
      getKeys: () => [] as string[],
    } as unknown as KeybindingsManager;
    const editor = harness.factory?.(
      { terminal: { rows: 24 }, requestRender() {} } as unknown as TUI,
      {
        borderColor: (text: string) => text,
        selectList: {},
      } as EditorTheme,
      keybindings,
    );
    expect(editor).toBeDefined();

    editor?.handleInput("hello world");
    expect(editor?.getText()).toBe("hello world");

    for (let i = 0; i < 5; i++) editor?.handleInput("\x1b[D");
    editor?.handleInput("X");
    expect(editor?.getText()).toBe("hello Xworld");

    editor?.handleInput("\n");
    expect(editor?.getText()).toBe("hello X\nworld");

    editor?.handleInput("\x1b[200~PASTED\x1b[201~");
    expect(editor?.getText()).toContain("PASTED");

    let submitted: string | undefined;
    if (editor) {
      (editor as { onSubmit?: (text: string) => void }).onSubmit = (text) => {
        submitted = text;
      };
    }
    editor?.handleInput("\r");
    // Pi's editor clears its state on submit; the handler receives the text.
    expect(submitted).toBe("hello X\nPASTEDworld");

    const lines = editor?.render(30) ?? [];
    expect(lines.every((line) => visibleWidth(line) === 30)).toBe(true);
  });

  test("observes editor prototype decorators installed after its factory", () => {
    const target = new TestEditor();
    target.text = "before";
    const harness = createHarness(() => target);
    activeHarnesses.push(harness);
    harness.fire("session_start");
    const editor = harness.factory?.(
      {} as TUI,
      {} as EditorTheme,
      {} as KeybindingsManager,
    );
    const original = TestEditor.prototype.render;
    TestEditor.prototype.render = function decoratedRender(width: number) {
      return original
        .call(this, width)
        .map((line) => line.replace("before", "after"));
    };
    try {
      expect(stripControls(editor?.render(30).join("\n") ?? "")).toContain(
        "after",
      );
    } finally {
      TestEditor.prototype.render = original;
    }
  });

  test("does not overwrite a later editor owner during shutdown", () => {
    const previous: EditorFactory = () => new TestEditor();
    const later: EditorFactory = () => new TestEditor();
    const harness = createHarness(previous);
    activeHarnesses.push(harness);

    harness.fire("session_start");
    harness.factory = later;
    harness.fire("session_shutdown");
    activeHarnesses.pop();
    expect(harness.factory).toBe(later);
  });
});

describe("native transcript adapters", () => {
  test.each([
    [9, undefined, ["         ", " ABC     ", "         "]],
    [6, 0, ["      ", "ABC   ", "      "]],
    [5, 0, ["     ", "ABC  ", "     "]],
    [4, 0, ["    ", "ABC ", "    "]],
  ] as const)(
    "keeps a submitted prompt readable when the rail cannot fit text (width %i, output padding %s)",
    (width, outputPad, expected) => {
      const user = new UserMessageComponent("ABC", undefined, outputPad);
      const native = user.render(width);
      const harness = createHarness();
      activeHarnesses.push(harness);
      harness.fire("session_start");

      const lines = user.render(width);
      expect(lines.map(stripControls)).toEqual(expected);
      expect(lines).toEqual(native);
    },
  );

  test("preserves every submitted character across native wrap boundaries", () => {
    const user = new UserMessageComponent(
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
    );
    const native = user.render(20);
    const harness = createHarness();
    activeHarnesses.push(harness);
    harness.fire("session_start");

    const lines = user.render(20);
    expect(lines.map(stripControls)).toEqual([
      "  ▎                 ",
      "  ▎  ABCDEFGHIJ     ",
      "  ▎  KLMNOPQRST     ",
      "  ▎  UVWXYZabcd     ",
      "  ▎  efghijklmn     ",
      "  ▎  opqrstuvwx     ",
      "  ▎  yz             ",
      "  ▎                 ",
    ]);
    expect(lines[0]?.startsWith("\x1b]133;A\x07  ")).toBe(true);
    expect(lines.at(-1)?.startsWith("\x1b]133;B\x07\x1b]133;C\x07  ")).toBe(
      true,
    );
    expect(user.render(20)).toEqual(lines);
    expect(user.render(20)).toBe(lines);
    const wide = user.render(40);
    expect(wide.map((line) => stripControls(line).trim())).toEqual([
      "▎",
      "▎  ABCDEFGHIJKLMNOPQRSTUVWXYZabcd",
      "▎  efghijklmnopqrstuvwxyz",
      "▎",
    ]);
    expect(user.render(40)).toBe(wide);
    expect(user.render(20)).toEqual(lines);

    const narrow = new UserMessageComponent("ABC", undefined, 0);
    expect(narrow.render(7).map(stripControls)).toEqual([
      "  ▎    ",
      "  ▎ A  ",
      "  ▎ B  ",
      "  ▎ C  ",
      "  ▎    ",
    ]);

    harness.fire("session_shutdown");
    activeHarnesses.pop();
    expect(user.render(20)).toEqual(native);
  });

  test("draws pi-neuralyzer's mark in the top-right corner of a masked prompt", () => {
    const key = Symbol.for("@pi-kaush/pi-neuralyzer/prompt-marks.v1");
    const runtime = globalThis as Record<symbol, unknown>;
    const previous = runtime[key];
    const marks = {
      version: 1,
      masked: new Map<string, string>(),
      expanded: new Set<string>(),
    } as {
      version: 1;
      masked: Map<string, string>;
      expanded: Set<string>;
      layout?: string;
    };
    runtime[key] = marks;
    try {
      let toolsExpanded = false;
      const harness = createHarness();
      (
        harness.context.ui as { getToolsExpanded?: () => boolean }
      ).getToolsExpanded = () => toolsExpanded;
      activeHarnesses.push(harness);
      harness.fire("session_start");
      expect(marks.layout).toBe("pi-content-layout");

      const user = new UserMessageComponent("Email PRIVATE");
      const plain = user.render(30);
      expect(stripControls(plain[0] ?? "")).toBe(`  ▎${" ".repeat(27)}`);

      // Neuralyzer marks the prompt after Pi already rendered it once.
      marks.masked.set("Email PRIVATE", "Email [PERSON_1]");
      const marked = user.render(30);
      expect(marked).not.toBe(plain);
      expect(stripControls(marked[0] ?? "")).toBe(
        `  ▎${" ".repeat(24)}🛡\uFE0E  `,
      );
      expect(marked.every((line) => visibleWidth(line) === 30)).toBe(true);
      // Dim glyph on the prompt surface, never the terminal background.
      expect(marked[0]).toContain(`\x1b[90m🛡\uFE0E\x1b[39m`);
      expect(marked[0]).toContain(SURFACE_BG);
      expect(marked.slice(1)).toEqual(plain.slice(1));
      expect(user.render(30)).toBe(marked);

      // A left click opens the masked text inside the shell; another closes it.
      const click = {
        type: "click",
        button: "left",
        x: 4,
        y: 1,
        width: 30,
        height: 3,
      };
      const handle = (user as unknown as { handleMouse(e: unknown): unknown })
        .handleMouse;
      expect(handle.call(user, click)).toEqual({ handled: true });
      const open = user.render(30);
      expect(open.map(stripControls)).toEqual([
        `  ▎${" ".repeat(24)}🛡\uFE0E  `,
        "  ▎  Email PRIVATE            ",
        `  ▎${" ".repeat(27)}`,
        "  ▎  ⌁ sent as Email          ",
        "  ▎            [PERSON_1]     ",
        `  ▎${" ".repeat(27)}`,
      ]);
      expect(open.every((line) => visibleWidth(line) === 30)).toBe(true);
      expect(open[3]).toContain(SURFACE_BG);
      expect(open.at(-1)?.startsWith("\x1b]133;B\x07\x1b]133;C\x07")).toBe(
        true,
      );
      expect(handle.call(user, { ...click, type: "press" })).not.toEqual({
        handled: true,
      });
      handle.call(user, click);
      expect(user.render(30)).toEqual(marked);

      // Pi's expand toggle (ctrl+o) opens every masked prompt.
      toolsExpanded = true;
      expect(user.render(30).map(stripControls)).toEqual(
        open.map(stripControls),
      );
      toolsExpanded = false;

      // Prompts Neuralyzer did not mask stay untouched.
      const other = new UserMessageComponent("Unmasked");
      expect(stripControls(other.render(30)[0] ?? "")).not.toContain("🛡");

      harness.fire("session_shutdown");
      activeHarnesses.pop();
      expect(marks.layout).toBeUndefined();
      expect(
        Object.prototype.hasOwnProperty.call(
          UserMessageComponent.prototype,
          "handleMouse",
        ),
      ).toBe(false);
    } finally {
      runtime[key] = previous;
    }
  });

  test("refreshes an existing submitted prompt after rail-only and background-only theme switches", () => {
    let borderAccent = "\x1b[38;2;255;0;0m";
    let surfaceBg = SURFACE_BG;
    const harness = createHarness();
    harness.context.ui.theme = {
      ...theme,
      getFgAnsi(color: ThemeColor) {
        return color === "borderAccent" ? borderAccent : theme.getFgAnsi(color);
      },
      getBgAnsi(color: string) {
        return color === "userMessageBg" ? surfaceBg : bgAnsiFor(color);
      },
    } as Theme;
    activeHarnesses.push(harness);
    harness.fire("session_start");

    const user = new UserMessageComponent("unchanged prompt");
    const red = user.render(30);
    expect(red[1]).toContain("\x1b[38;2;255;0;0m▎\x1b[39m");
    expect(user.render(30)).toBe(red);

    // Pi keeps the UI theme proxy while changing the colors it resolves.
    borderAccent = "\x1b[38;2;0;255;0m";
    user.invalidate();
    const green = user.render(30);
    expect(green[1]).toContain("\x1b[38;2;0;255;0m▎\x1b[39m");
    expect(green).not.toBe(red);
    expect(user.render(30)).toBe(green);

    surfaceBg = "\x1b[48;5;52m";
    const repainted = user.render(30);
    expect(repainted).not.toBe(green);
    expect(repainted[1]).toContain("\x1b[38;2;0;255;0m▎\x1b[39m\x1b[48;5;52m ");
    expect(repainted[1]).toContain("unchanged prompt");
    expect(repainted[1]).toContain("\x1b[48;5;52m  \x1b[49m  ");
    expect(repainted[1]).not.toContain("\x1b[48;5;22m");
    expect(user.render(30)).toBe(repainted);
  });

  test("insets assistant rows and gives submitted user rows a darker rail block", () => {
    const user = new UserMessageComponent("hello from user");
    const nativeUserLines = user.render(40);
    let failRailColor = false;
    const harness = createHarness(() => new TestEditor());
    harness.context.ui.theme = {
      ...theme,
      fg(color: ThemeColor, text: string) {
        if (failRailColor && color === "borderAccent") {
          throw new Error("unsupported color");
        }
        return theme.fg(color, text);
      },
    } as Theme;
    activeHarnesses.push(harness);
    harness.fire("session_start");

    const assistant = new AssistantMessageComponent({
      role: "assistant",
      content: [{ type: "text", text: "hello from assistant" }],
      stopReason: "stop",
    } as never);
    const assistantLines = assistant.render(40);
    expect(assistant.render(40)).toBe(assistantLines);
    const firstAssistantContent = assistantLines.find((line) =>
      stripControls(line).includes("hello from assistant"),
    );
    expect(firstAssistantContent).toBeDefined();
    expect(
      stripControls(firstAssistantContent ?? "").startsWith("  hello"),
    ).toBe(true);
    expect(assistantLines.every((line) => visibleWidth(line) === 40)).toBe(
      true,
    );

    const HostContainer = Object.getPrototypeOf(
      AssistantMessageComponent.prototype,
    ).constructor as typeof Container;
    const chat = new HostContainer();
    chat.addChild(assistant);
    chat.addChild(new Text(theme.fg("muted", "Reloaded keybindings"), 1, 0));
    const statusLine = chat
      .render(40)
      .find((line) => stripControls(line).includes("Reloaded keybindings"));
    expect(stripControls(statusLine ?? "")).toMatch(/^  Reloaded keybindings/);

    const userLines = user.render(40);
    expect(userLines).toHaveLength(3);
    expect(userLines.every((line) => visibleWidth(line) === 40)).toBe(true);
    expect(stripControls(userLines[1] ?? "")).toContain("  ▎  hello from user");
    expect(userLines.every((line) => line.includes(SURFACE_BG))).toBe(true);
    expect(userLines[1]).toContain(`\x1b[35m▎\x1b[39m${SURFACE_BG}`);

    failRailColor = true;
    expect(user.render(40)).toEqual(nativeUserLines);
    expect(nativeUserLines.map(stripControls).join("\n")).toContain(
      "hello from user",
    );
    expect(nativeUserLines.every((line) => visibleWidth(line) === 40)).toBe(
      true,
    );
    failRailColor = false;
    expect(user.render(40)).toEqual(userLines);

    const narrower = assistant.render(32);
    expect(narrower.every((line) => visibleWidth(line) === 32)).toBe(true);
    expect(narrower.map(stripControls).join("\n")).toContain(
      "hello from assistant",
    );
    expect(assistant.render(32)).toBe(narrower);
    assistant.updateContent(
      {
        role: "assistant",
        content: [{ type: "text", text: "world from assistant" }],
        stopReason: "stop",
      } as never,
      true,
    );
    expect(assistant.render(32).map(stripControls).join("\n")).toContain(
      "world from assistant",
    );
    assistant.updateContent(
      {
        role: "assistant",
        content: [{ type: "text", text: "stream one\n\nstream two" }],
        stopReason: "stop",
      } as never,
      true,
    );
    const updated = assistant.render(32);
    expect(
      updated.map((line) => stripControls(line).trim()).filter(Boolean),
    ).toEqual(["stream one", "stream two"]);
    expect(assistant.render(32)).toBe(updated);
  });

  test("styles queued Steering rows with the optional theme color", () => {
    const followUp = new TruncatedText(
      theme.fg("dim", "Follow-up: remains native"),
      1,
      0,
    );
    const hint = new TruncatedText(
      theme.fg("dim", "↳ Option+Up to edit all queued messages"),
      1,
      0,
    );
    const nativeFollowUp = [followUp.render(80), followUp.render(18)];
    const nativeHint = [hint.render(80), hint.render(18)];
    const harness = createHarness();
    activeHarnesses.push(harness);
    harness.fire("session_start");

    const render = (text: string) =>
      new TruncatedText(theme.fg("dim", text), 1, 0).render(80)[0] ?? "";

    try {
      const fallback = render("Steering: dim fallback");
      expect(fallback).toContain("\x1b[90mSteering: dim fallback");
      expect(fallback).not.toContain("\x1b[3m");
      expect(stripControls(fallback)).toContain("Steering: dim fallback");
      expect(render("Follow-up: remains native")).not.toContain("\x1b[3m");
      expect(render("↳ Option+Up to edit all queued messages")).not.toContain(
        "\x1b[3m",
      );

      steeringMessageTokenAvailable = true;
      const configured = render("Steering: accent color");
      expect(configured).toContain("\x1b[34mSteering: accent color");
      expect(configured).not.toContain("\x1b[90mSteering:");
      expect(configured).not.toContain("\x1b[3m");
      expect(followUp.render(80)).toEqual(nativeFollowUp[0]);
      expect(followUp.render(18)).toEqual(nativeFollowUp[1]);
      expect(hint.render(80)).toEqual(nativeHint[0]);
      expect(hint.render(18)).toEqual(nativeHint[1]);
      expect(nativeFollowUp[0]?.[0]).toContain(
        "\x1b[90mFollow-up: remains native",
      );
      expect(nativeHint[0]?.[0]).toContain(
        "\x1b[90m↳ Option+Up to edit all queued messages",
      );
      expect(visibleWidth(nativeFollowUp[1]?.[0] ?? "")).toBe(18);
      expect(visibleWidth(nativeHint[1]?.[0] ?? "")).toBe(18);

      const narrowRow = new TruncatedText(
        theme.fg("dim", "Steering: long queued text"),
        1,
        0,
      );
      const nativeText = (narrowRow as unknown as { text: string }).text;
      const narrowLine = narrowRow.render(18)[0] ?? "";
      expect(visibleWidth(narrowLine)).toBe(18);
      expect(stripControls(narrowLine)).toContain("Steering:");
      expect((narrowRow as unknown as { text: string }).text).toBe(nativeText);
    } finally {
      steeringMessageTokenAvailable = false;
    }
  });

  test("status, assistant, rail, and editor text share the outer inset column", () => {
    const target = new TestEditor();
    target.paddingX = 1; // mirrors Pi's editorPaddingX: 1 setting
    const harness = createHarness(() => target);
    activeHarnesses.push(harness);
    harness.fire("session_start");

    const width = 40;
    const columnOf = (line: string | undefined, needle: string) =>
      stripControls(line ?? "").indexOf(needle);

    const assistant = new AssistantMessageComponent({
      role: "assistant",
      content: [{ type: "text", text: "column probe" }],
      stopReason: "stop",
    } as never);
    const assistantLine = assistant
      .render(width)
      .find((line) => stripControls(line).includes("column probe"));
    expect(columnOf(assistantLine, "column probe")).toBe(OUTER_INSET);

    const HostContainer = Object.getPrototypeOf(
      AssistantMessageComponent.prototype,
    ).constructor as typeof Container;
    const chat = new HostContainer();
    chat.addChild(assistant);
    chat.addChild(new Text(theme.fg("muted", "Reloaded keybindings"), 1, 0));
    const statusLine = chat
      .render(width)
      .find((line) => stripControls(line).includes("Reloaded keybindings"));
    expect(columnOf(statusLine, "Reloaded keybindings")).toBe(OUTER_INSET);

    const user = new UserMessageComponent("submitted probe");
    const railLine = user
      .render(width)
      .find((line) => stripControls(line).includes("submitted probe"));
    expect(columnOf(railLine, "▎")).toBe(OUTER_INSET);
    expect(columnOf(railLine, "submitted probe")).toBe(OUTER_INSET + 3);

    const editor = harness.factory?.(
      {} as TUI,
      {} as EditorTheme,
      {} as KeybindingsManager,
    );
    editor?.setText("editor probe");
    const editorLine = editor
      ?.render(width)
      .find((line) => stripControls(line).includes("editor probe"));
    expect(columnOf(editorLine, "editor probe")).toBe(target.paddingX);
  });

  test("aligns status indicators with the chat content inset", () => {
    vi.useFakeTimers();
    const harness = createHarness(() => new TestEditor());
    activeHarnesses.push(harness);
    harness.fire("session_start");

    const width = 40;
    const columnOf = (line: string | undefined, needle: string) =>
      stripControls(line ?? "").indexOf(needle);

    const ui = { requestRender() {} } as unknown as TUI;

    // StatusIndicator subclasses Loader and tags the instance with a kind.
    const working = new Loader(
      ui,
      (spinner) => spinner,
      (text) => text,
      "Working...",
    );
    (working as unknown as { kind?: string }).kind = "working";
    const workingLine = working
      .render(width)
      .find((line) => stripControls(line).includes("Working..."));
    // The spinner frame (2 columns) follows the inset, like chat content.
    expect(columnOf(workingLine, "⠋")).toBe(OUTER_INSET);
    expect(columnOf(workingLine, "Working...")).toBe(OUTER_INSET + 2);
    working.stop();

    // Bare loaders (e.g. inside tool execution boxes) keep native layout.
    const bare = new Loader(
      ui,
      (spinner) => spinner,
      (text) => text,
      "Running...",
    );
    const bareLine = bare
      .render(width)
      .find((line) => stripControls(line).includes("Running..."));
    expect(columnOf(bareLine, "⠋")).toBe(1);
    bare.stop();
    vi.useRealTimers();
  });

  test("keeps native border and spacing for status inside the editor", () => {
    vi.useFakeTimers();
    const working = new Loader(
      { requestRender() {} } as unknown as TUI,
      (spinner) => spinner,
      (text) => text,
      "Working...",
    );
    (working as unknown as { kind?: string }).kind = "working";

    const target = new TestEditor() as TestEditor & {
      embedWorkingStatus: boolean;
      setWorkingStatusIndicator: (indicator: unknown) => void;
    };
    target.embedWorkingStatus = true;
    target.setWorkingStatusIndicator = () => {};
    const renderFailure = new Error("editor render failed");
    let failRender = false;
    target.render = function render(width: number): string[] {
      if (failRender) throw renderFailure;
      const renderedStatus = working.render(width + 2)[1] ?? "";
      const status = renderedStatus.startsWith(" ")
        ? renderedStatus.slice(1).trimEnd()
        : renderedStatus.trimEnd();
      const prefix = "── ";
      const top = this.borderColor(
        prefix +
          status +
          "─".repeat(Math.max(0, width - visibleWidth(prefix + status))),
      );
      const content = "editor with status".padEnd(width);
      return [top, content, this.borderColor("─".repeat(width))];
    };

    const harness = createHarness(() => target);
    activeHarnesses.push(harness);
    harness.fire("session_start");

    try {
      const editor = harness.factory?.(
        {} as TUI,
        {} as EditorTheme,
        {} as KeybindingsManager,
      );
      const statusLine = editor
        ?.render(40)
        .find((line) => stripControls(line).includes("Working..."));
      const spinnerColumn = stripControls(statusLine ?? "").indexOf("⠋");
      expect(spinnerColumn).toBe(3);
      expect(stripControls(statusLine ?? "")).toContain("─");
      expect(statusLine).not.toContain(SURFACE_BG);

      failRender = true;
      expect(() => editor?.render(40)).toThrow(renderFailure);
      const standalone = working
        .render(40)
        .find((line) => stripControls(line).includes("Working..."));
      expect(stripControls(standalone ?? "")).toMatch(/^  ⠋ Working\.\.\./);
      expect(visibleWidth(standalone ?? "")).toBe(40);
    } finally {
      working.stop();
      vi.useRealTimers();
    }
  });

  test.each([
    ["Cache miss", false, 0, 32_000, 0.16, "32k", " ($0.16)"],
    ["Cache miss after model switch", true, 0, 32_000, 0.16, "32k", " ($0.16)"],
    [
      "Cache miss after 8m idle",
      false,
      480_000,
      32_000,
      0.16,
      "32k",
      " ($0.16)",
    ],
    ["Cache miss", false, 0, 1_200_000, 0, "1.2M", ""],
  ] as const)(
    "restyles the native %s notice without changing its source",
    (label, modelChanged, idleMs, missedTokens, missedCost, tokens, cost) => {
      const HostContainer = Object.getPrototypeOf(
        AssistantMessageComponent.prototype,
      ).constructor as typeof Container;
      const chat = new HostContainer();
      chat.addChild(
        new AssistantMessageComponent({
          role: "assistant",
          content: [{ type: "text", text: "neighbor" }],
          stopReason: "stop",
        } as never),
      );
      // Exercise Pi's actual lazy ThemedText notice through its exported host.
      const native = InteractiveMode.prototype as unknown as {
        addCacheMissNotice(miss: {
          modelChanged: boolean;
          idleMs: number;
          missedTokens: number;
          missedCost: number;
        }): void;
      };
      native.addCacheMissNotice.call(
        { chatContainer: chat },
        { modelChanged, idleMs, missedTokens, missedCost },
      );
      const row = chat.children.at(-1) as Text;
      const originalRender = row.render;
      const nativeLines = row.render(100);
      row.invalidate();
      const harness = createHarness();
      activeHarnesses.push(harness);
      harness.fire("session_start");

      const expected = `! ${label}: ${tokens} tokens re-billed${cost}`;
      for (const width of [100, 24, 4, 100]) {
        const lines = chat.render(width);
        expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
        if (width === 100) {
          const line = lines.find((line) => stripControls(line).includes("!"));
          expect(stripControls(line ?? "").trimEnd()).toBe(`  ${expected}`);
          expect(line).toContain(nativeLines[0]?.match(CSI_RE)?.[0]);
        }
        expect(row.render).toBe(originalRender);
        expect(row.render(100)).toEqual(nativeLines);
      }

      initTheme("light");
      row.invalidate();
      const recoloredNative = row.render(100);
      const recolored = chat
        .render(100)
        .find((line) => stripControls(line).includes("!"));
      expect(recolored).toContain(recoloredNative[0]?.match(CSI_RE)?.[0]);
      expect(stripControls(recolored ?? "").trimEnd()).toBe(`  ${expected}`);

      harness.fire("session_shutdown");
      activeHarnesses.pop();
      expect(
        chat.render(100).some((line) => stripControls(line).includes("!")),
      ).toBe(false);
      expect(row.render(100)).toEqual(recoloredNative);
    },
  );

  test("leaves unrelated system text and cache-miss lookalikes unchanged", () => {
    const harness = createHarness();
    activeHarnesses.push(harness);
    harness.fire("session_start");
    const HostContainer = Object.getPrototypeOf(
      AssistantMessageComponent.prototype,
    ).constructor as typeof Container;
    const chat = new HostContainer();
    chat.addChild(
      new AssistantMessageComponent({
        role: "assistant",
        content: [{ type: "text", text: "neighbor" }],
        stopReason: "stop",
      } as never),
    );
    for (const text of [
      "Reloaded keybindings",
      "Cache miss: details unavailable",
      "Example: Cache miss: 32k tokens re-billed (~$0.16)",
    ]) {
      chat.addChild(new Text(theme.fg("warning", text), 1, 0));
    }
    const lines = chat.render(100).map(stripControls);
    expect(lines).toContain("  Reloaded keybindings".padEnd(100));
    expect(lines).toContain("  Cache miss: details unavailable".padEnd(100));
    expect(lines.some((line) => line.includes("!"))).toBe(false);
    expect(lines.some((line) => line.includes("(~$0.16)"))).toBe(true);
  });

  test.each([
    ["Warning: fff is disabled", "  ! fff is disabled"],
    ["Error: request failed", "  ✗ request failed"],
  ])("renders %s with a glyph on the content edge", (source, expected) => {
    const harness = createHarness();
    activeHarnesses.push(harness);
    harness.fire("session_start");
    const HostContainer = Object.getPrototypeOf(
      AssistantMessageComponent.prototype,
    ).constructor as typeof Container;
    const chat = new HostContainer();
    chat.addChild(
      new AssistantMessageComponent({
        role: "assistant",
        content: [{ type: "text", text: "neighbor" }],
        stopReason: "stop",
      } as never),
    );
    const color = source.startsWith("Error") ? "error" : "warning";
    chat.addChild(new Text(theme.fg(color, source), 1, 0));
    // Glyph and message keep the color Pi chose: red errors, bronze warnings.
    const rawLine = chat
      .render(80)
      .find((l) => stripControls(l).includes(expected.trim()));
    const code = `[${FG_CODES[color]}m`;
    expect(rawLine).toContain(`${code}${expected.trim()[0]}`);
    expect(rawLine).toContain(`${code}${expected.trim().slice(2)}`);
    const line = chat
      .render(80)
      .map(stripControls)
      .find((l) => l.includes(expected.trim()));
    expect(line?.trimEnd()).toBe(expected);
    // Repeated renders reuse Text's cached lines and must not stack glyphs.
    for (let i = 0; i < 3; i++) chat.render(80);
    const again = chat
      .render(80)
      .map(stripControls)
      .find((l) => l.includes(expected.trim()));
    expect(again?.trimEnd()).toBe(expected);
  });

  test.each(["first started", "last started", "non-TUI", "never started"])(
    "keeps system notices until the final content-layout owner shuts down (%s shuts down first)",
    (order) => {
      const first = createHarness();
      const second = createHarness();
      activeHarnesses.push(first, second);

      const HostContainer = Object.getPrototypeOf(
        AssistantMessageComponent.prototype,
      ).constructor as typeof Container;
      const chat = new HostContainer();
      chat.addChild(
        new AssistantMessageComponent({
          role: "assistant",
          content: [{ type: "text", text: "neighbor" }],
          stopReason: "stop",
        } as never),
      );
      chat.addChild(new Text(theme.fg("warning", "Warning: notice"), 1, 0));
      chat.addChild(new Text(theme.fg("error", "Error: request failed"), 1, 0));
      chat.addChild(new Text("Reloaded keybindings", 1, 0));
      const systemRows = () =>
        chat
          .render(80)
          .slice(-3)
          .map((line) => stripControls(line).trimEnd());
      const native = [
        " Warning: notice",
        " Error: request failed",
        " Reloaded keybindings",
      ];
      const decorated = [
        "  ! notice",
        "  ✗ request failed",
        "  Reloaded keybindings",
      ];

      if (order === "non-TUI") {
        const previousFactory: EditorFactory = () => new TestEditor();
        second.factory = previousFactory;
        const renderers = () => [
          AssistantMessageComponent.prototype.render,
          UserMessageComponent.prototype.render,
          HostContainer.prototype.render,
          Loader.prototype.render,
          TruncatedText.prototype.render,
        ];
        const nativeRenderers = renderers();
        const nativeHooks = [...chatContainerHooks()];
        for (const mode of ["print", "rpc", "json"] as const) {
          second.context.mode = mode;
          second.fire("session_start");
          expect(second.factory).toBe(previousFactory);
          expect(renderers()).toEqual(nativeRenderers);
          expect([...chatContainerHooks()]).toEqual(nativeHooks);
          second.fire("session_shutdown");
          expect(second.factory).toBe(previousFactory);
          expect(renderers()).toEqual(nativeRenderers);
          expect([...chatContainerHooks()]).toEqual(nativeHooks);
        }
      }
      expect(systemRows()).toEqual(native);
      first.fire("session_start");
      if (order === "first started" || order === "last started") {
        second.fire("session_start");
      }
      expect(systemRows()).toEqual(decorated);

      const leaving = order === "first started" ? first : second;
      const remaining = leaving === first ? second : first;
      leaving.fire("session_shutdown");
      expect(systemRows()).toEqual(decorated);
      remaining.fire("session_shutdown");
      expect(systemRows()).toEqual(native);
    },
  );

  test("falls back to native system text when a later non-extensible Text rejects decoration", () => {
    const harness = createHarness();
    activeHarnesses.push(harness);
    harness.fire("session_start");

    const HostContainer = Object.getPrototypeOf(
      AssistantMessageComponent.prototype,
    ).constructor as typeof Container;
    const chat = new HostContainer();
    chat.addChild(new UserMessageComponent("neighbor"));
    const warning = new Text("Warning: notice", 1, 0);
    chat.addChild(warning);
    chat.addChild(
      Object.preventExtensions(new Text("Reloaded keybindings", 1, 0)),
    );

    const plain = (line: string) => stripControls(line).trimEnd();
    expect({
      frame: chat.render(40).slice(-2).map(plain),
      standalone: warning.render(40).map(plain),
    }).toEqual({
      frame: [" Warning: notice", " Reloaded keybindings"],
      standalone: [" Warning: notice"],
    });
  });

  test("keeps system rows inset when an outer grouping wrapper composes through hooks", () => {
    const harness = createHarness(() => new TestEditor());
    activeHarnesses.push(harness);
    harness.fire("session_start");

    const HostContainer = Object.getPrototypeOf(
      AssistantMessageComponent.prototype,
    ).constructor as typeof Container;
    type Row = { children?: Array<{ render(width: number): string[] }> };
    const proto = HostContainer.prototype as unknown as Row & {
      render(width: number): string[];
    };
    const inner = proto.render;
    // Mirrors pi-tool-call-markers' grouping wrapper: it renders children
    // directly and composes with other container concerns only via hooks.
    proto.render = function renderLikeGrouping(this: Row, width: number) {
      const restore = runChatContainerHooks(this, this.children, width);
      try {
        const lines: string[] = [];
        for (const child of this.children ?? [])
          lines.push(...child.render(width));
        return lines;
      } finally {
        restore();
      }
    };
    try {
      const chat = new HostContainer();
      chat.addChild(
        new AssistantMessageComponent({
          role: "assistant",
          content: [{ type: "text", text: "grouping neighbor" }],
          stopReason: "stop",
        } as never),
      );
      chat.addChild(new Text(theme.fg("muted", "Reloaded keybindings"), 1, 0));
      chat.addChild(
        new Text(
          theme.fg("warning", "Cache miss: 32k tokens re-billed (~$0.16)"),
          1,
          0,
        ),
      );
      const missLine = chat
        .render(80)
        .find((line) => stripControls(line).includes("Cache miss"));
      expect(stripControls(missLine ?? "").trimEnd()).toBe(
        "  ! Cache miss: 32k tokens re-billed ($0.16)",
      );
      const statusLine = chat
        .render(40)
        .find((line) => stripControls(line).includes("Reloaded keybindings"));
      expect(stripControls(statusLine ?? "")).toMatch(
        /^  Reloaded keybindings/,
      );

      const originalChildren = [...chat.children];
      const peer = new Text("peer tail", 0, 0);
      const destructiveHook = (container: object, children: unknown[]) => {
        if (container !== chat) return undefined;
        children.splice(0, children.length, children[2], children[0]);
        throw new Error("hook failed after changing children");
      };
      const peerHook = (container: object, children: unknown[]) => {
        if (container !== chat) return undefined;
        children.push(peer);
        return () => {
          children.splice(children.indexOf(peer), 1);
        };
      };
      const failingRestoreHook = (container: object) => {
        if (container !== chat) return undefined;
        return () => {
          throw new Error("restore failed");
        };
      };
      const hooks = chatContainerHooks();
      hooks.add(destructiveHook);
      hooks.add(peerHook);
      hooks.add(failingRestoreHook);
      try {
        const renderRows = () =>
          chat
            .render(80)
            .map((line) => stripControls(line).trimEnd())
            .filter(
              (line) =>
                line.includes("Reloaded keybindings") ||
                line.includes("Cache miss") ||
                line.includes("peer tail"),
            );
        const expected = [
          "  Reloaded keybindings",
          "  ! Cache miss: 32k tokens re-billed ($0.16)",
          "peer tail",
        ];
        for (let i = 0; i < 2; i++) {
          expect(renderRows()).toEqual(expected);
          expect(chat.children).toHaveLength(originalChildren.length);
          originalChildren.forEach((child, index) => {
            expect(chat.children[index]).toBe(child);
          });
        }
      } finally {
        hooks.delete(destructiveHook);
        hooks.delete(peerHook);
        hooks.delete(failingRestoreHook);
      }
    } finally {
      proto.render = inner;
    }
  });

  test("restores a removed transcript row when a chat hook undo throws", () => {
    const harness = createHarness();
    activeHarnesses.push(harness);
    harness.fire("session_start");

    const HostContainer = Object.getPrototypeOf(
      AssistantMessageComponent.prototype,
    ).constructor as typeof Container;
    const chat = new HostContainer();
    const removed = new Text("original row", 0, 0);
    chat.addChild(removed);
    chat.addChild(new Text("remaining row", 0, 0));
    const children = chat.children;
    const peer = new Text("peer row", 0, 0);
    const appendPeer = (container: object, rows: unknown[]) => {
      if (container !== chat) return;
      rows.push(peer);
      return () => {
        rows.splice(rows.indexOf(peer), 1);
      };
    };
    const removeRow = (container: object, rows: unknown[]) => {
      if (container !== chat) return;
      rows.splice(rows.indexOf(removed), 1);
      return () => {
        throw new Error("chat hook undo failed");
      };
    };
    const hooks = chatContainerHooks();
    hooks.add(appendPeer);
    hooks.add(removeRow);
    const renderRows = () => chat.render(40).map((line) => line.trimEnd());
    try {
      expect(renderRows()).toEqual(["remaining row", "peer row"]);
    } finally {
      hooks.delete(removeRow);
      hooks.delete(appendPeer);
    }

    expect(chat.children).toBe(children);
    expect(renderRows()).toEqual(["original row", "remaining row"]);
  });

  test("unregisters its chat container hooks on shutdown", () => {
    const harness = createHarness(() => new TestEditor());
    activeHarnesses.push(harness);
    const hooks = chatContainerHooks();
    const peer = new Text("peer sentinel", 1, 0);
    const peerHook = (_container: object, children: unknown[]) => {
      children.push(peer);
      return () => {
        children.splice(children.indexOf(peer), 1);
      };
    };
    hooks.add(peerHook);
    const before = hooks.size;
    const HostContainer = Object.getPrototypeOf(
      AssistantMessageComponent.prototype,
    ).constructor as typeof Container;
    const nativeRender = HostContainer.prototype.render;
    const chat = new HostContainer();
    chat.addChild(
      new AssistantMessageComponent({
        role: "assistant",
        content: [{ type: "text", text: "neighbor" }],
        stopReason: "stop",
      } as never),
    );
    chat.addChild(
      new Text(theme.fg("warning", "Warning: layout notice"), 1, 0),
    );
    const render = () => {
      const restore = runChatContainerHooks(chat, chat.children, 40);
      try {
        return nativeRender
          .call(chat, 40)
          .map((line) => stripControls(line).trimEnd());
      } finally {
        restore();
      }
    };
    try {
      harness.fire("session_start");
      // System-text inset and intercom message restyle.
      expect(hooks.size).toBe(before + 2);
      expect(render()).toContain("  ! layout notice");
      expect(render()).toContain("  peer sentinel");
      harness.fire("session_shutdown");
      activeHarnesses.pop();
      expect(render()).toContain(" peer sentinel");
      expect(render()).toContain(" Warning: layout notice");
      expect(hooks.size).toBe(before);
    } finally {
      hooks.delete(peerHook);
    }
  });

  test("releases a TUI layout binding after a duplicate start", () => {
    const previous: EditorFactory = () => new TestEditor();
    const harness = createHarness(previous);
    activeHarnesses.push(harness);
    const hooks = chatContainerHooks();
    const before = [...hooks];
    const peerHook = () => undefined;
    hooks.add(peerHook);
    const baseline = [...hooks];
    try {
      harness.fire("session_start");
      const firstHooks = [...hooks];
      const firstFactory = harness.factory;
      harness.fire("session_start");
      const repeatedHooks = [...hooks];
      const repeatedFactory = harness.factory;
      harness.fire("session_shutdown");
      activeHarnesses.pop();

      expect.soft(repeatedHooks).toEqual(firstHooks);
      expect.soft(repeatedFactory).toBe(firstFactory);
      expect.soft([...hooks]).toEqual(baseline);
      expect.soft(harness.factory).toBe(previous);
    } finally {
      // A leaked hook must not affect later tests.
      for (const hook of hooks) {
        if (!before.includes(hook)) hooks.delete(hook);
      }
    }
  });

  test("leaves tool execution rows byte-identical to Pi's own rendering", () => {
    const harness = createHarness(() => new TestEditor());
    activeHarnesses.push(harness);

    // Tool rows are pi-tool-call-markers' domain; installing the surface
    // layout must not reshape, inset, or paint them in any way.
    const definition = {
      name: "bash",
      label: "bash",
      description: "boundary test row",
      parameters: { type: "object", properties: {} },
      execute() {
        throw new Error("not executed");
      },
      renderCall() {
        return new Text("$ npm test", 0, 0);
      },
      renderResult(result: {
        content: Array<{ type: string; text?: string }>;
      }) {
        const detail = result.content.find((c) => c.type === "text")?.text;
        return new Text(String(detail), 0, 0);
      },
    };
    const row = new ToolExecutionComponent(
      "bash",
      "boundary-1",
      { command: "npm test" },
      {},
      definition as never,
      { requestRender() {} } as never,
      process.cwd(),
    );
    const native = row.render(50);

    harness.fire("session_start");
    const installed = row.render(50);
    expect(installed).toEqual(native);
    expect(installed.join("\n")).not.toContain(SURFACE_BG);
  });

  test("restores native message renderers on shutdown", () => {
    const assistantRender = AssistantMessageComponent.prototype.render;
    const userRender = UserMessageComponent.prototype.render;
    const containerPrototype = Object.getPrototypeOf(
      AssistantMessageComponent.prototype,
    ) as { render: unknown };
    const containerRender = containerPrototype.render;
    const loaderRender = Loader.prototype.render;
    const steeringRender = TruncatedText.prototype.render;
    const steering = new TruncatedText(
      theme.fg("dim", "Steering: restored native color"),
      1,
      0,
    );
    const nativeSteering = steering.render(40);
    const harness = createHarness(() => new TestEditor());
    harness.context.ui.theme = {
      ...theme,
      getFgAnsi(color: ThemeColor) {
        return color === ("steeringMessage" as ThemeColor)
          ? "\x1b[34m"
          : theme.getFgAnsi(color);
      },
    } as Theme;

    harness.fire("session_start");
    expect(AssistantMessageComponent.prototype.render).not.toBe(
      assistantRender,
    );
    expect(UserMessageComponent.prototype.render).not.toBe(userRender);
    expect(containerPrototype.render).not.toBe(containerRender);
    expect(Loader.prototype.render).not.toBe(loaderRender);
    expect(TruncatedText.prototype.render).not.toBe(steeringRender);
    expect(steering.render(40)[0]).toContain(
      "\x1b[34mSteering: restored native color",
    );

    harness.fire("session_shutdown");
    expect(AssistantMessageComponent.prototype.render).toBe(assistantRender);
    expect(UserMessageComponent.prototype.render).toBe(userRender);
    expect(containerPrototype.render).toBe(containerRender);
    expect(Loader.prototype.render).toBe(loaderRender);
    expect(TruncatedText.prototype.render).toBe(steeringRender);
    expect(steering.render(40)).toEqual(nativeSteering);

    const descriptor = Object.getOwnPropertyDescriptor(
      AssistantMessageComponent.prototype,
      "render",
    );
    if (!descriptor) throw new Error("missing assistant renderer descriptor");
    const peerRender: typeof assistantRender = function (
      this: AssistantMessageComponent,
      width,
    ) {
      return assistantRender
        .call(this, width)
        .map((line) => line.replace("peer message", "PEER message"));
    };
    Object.defineProperty(AssistantMessageComponent.prototype, "render", {
      ...descriptor,
      value: peerRender,
      writable: false,
    });
    const unsupported = createHarness();
    let stopped = false;
    try {
      unsupported.fire("session_start");
      const assistant = new AssistantMessageComponent({
        role: "assistant",
        content: [{ type: "text", text: "peer message" }],
        stopReason: "stop",
      } as never);
      expect(AssistantMessageComponent.prototype.render).toBe(peerRender);
      expect(stripControls(assistant.render(40).join("\n"))).toContain(
        "PEER message",
      );
      unsupported.fire("session_shutdown");
      stopped = true;
      expect(AssistantMessageComponent.prototype.render).toBe(peerRender);
    } finally {
      try {
        if (!stopped) unsupported.fire("session_shutdown");
      } finally {
        Object.defineProperty(
          AssistantMessageComponent.prototype,
          "render",
          descriptor,
        );
      }
    }
  });
});
