import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

function stripAnsi(text: string): string {
  return text.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "");
}

class MockContainer {
  children: Array<{ render(width: number): string[]; invalidate?(): void }> =
    [];

  addChild(component: {
    render(width: number): string[];
    invalidate?(): void;
  }) {
    this.children.push(component);
  }

  removeChild(component: {
    render(width: number): string[];
    invalidate?(): void;
  }) {
    const index = this.children.indexOf(component);
    if (index !== -1) this.children.splice(index, 1);
  }

  clear() {
    this.children = [];
  }

  invalidate() {
    for (const child of this.children) child.invalidate?.();
  }

  render(width: number): string[] {
    return this.children.flatMap((child) => child.render(width));
  }
}

class MockText {
  renderCount = 0;

  constructor(public text: string) {}

  setText(text: string) {
    this.text = text;
  }

  invalidate() {}

  render(width: number): string[] {
    this.renderCount++;
    return this.text.split("\n").map((line) => line.slice(0, width));
  }
}

class MockBox extends MockContainer {
  constructor(_paddingX = 1, _paddingY = 1, _bg?: (text: string) => string) {
    super();
  }

  override render(width: number): string[] {
    return super.render(Math.max(1, width - 1)).map((line) => ` ${line}`);
  }
}

class MockToolExecutionComponent extends MockContainer {
  toolCallId: string;
  args: Record<string, unknown>;
  expanded = false;
  isPartial = true;
  rendererState?: {
    startedAt?: number;
    endedAt?: number;
    compactTitle?: string;
  };
  result?: {
    isError: boolean;
    output: string;
    content?: Array<{ type: string }>;
    details?: Record<string, unknown>;
  };
  contentBox = new MockBox();
  contentText = new MockText("");
  selfRenderContainer = new MockContainer();
  callRendererComponent?: MockText;
  imageComponents: unknown[] = [];
  imageSpacers: unknown[] = [];

  constructor(
    public toolName: string,
    label: string,
    private renderShell: "default" | "self" = "default",
  ) {
    super();
    this.toolCallId = `${toolName}-${label}`;
    this.args = { label };
    this.addChild(new MockText(""));
    this.addChild(
      this.renderShell === "self" ? this.selfRenderContainer : this.contentBox,
    );
    this.updateDisplay();
  }

  hasRendererDefinition() {
    return true;
  }

  getRenderShell() {
    return this.renderShell;
  }

  getTextOutput() {
    return this.result?.output ?? "";
  }

  updateDisplay() {
    const container =
      this.renderShell === "self" ? this.selfRenderContainer : this.contentBox;
    container.clear();
    const token = this.toolName === "bash" ? "$" : this.toolName;
    this.callRendererComponent = new MockText(
      `${token} ${String(this.args.label ?? "")}`.trimEnd(),
    );
    container.addChild(this.callRendererComponent);
    if (this.result) {
      const detail =
        this.result.isError && this.expanded
          ? `FULL ${this.result.output}`
          : this.result.output;
      container.addChild(new MockText(detail));
    }
  }

  updateResult(
    result: {
      isError: boolean;
      output: string;
      content?: Array<{ type: string }>;
      details?: Record<string, unknown>;
    },
    isPartial = false,
  ) {
    this.result = result;
    this.isPartial = isPartial;
    this.updateDisplay();
  }

  setExpanded(expanded: boolean) {
    this.expanded = expanded;
    this.updateDisplay();
  }
}

class MockAssistantMessageComponent extends MockContainer {
  lastMessage?: { content: unknown[] };

  updateContent(message: { content: unknown[] }) {
    this.lastMessage = message;
  }
}

vi.mock("@earendil-works/pi-tui", () => ({
  Box: MockBox,
  Container: MockContainer,
  sliceByColumn(text: string, start: number, width: number) {
    return text.slice(start, start + width);
  },
  truncateToWidth(text: string, width: number, suffix = "") {
    // Truncate by visible width, not raw length: styled segments (the
    // faint-wrapped rail) carry escape bytes that occupy no columns.
    if (stripAnsi(text).length <= width) return text;
    return text.slice(0, Math.max(0, width - suffix.length)) + suffix;
  },
  visibleWidth: (text: string) => stripAnsi(text).length,
  wrapTextWithAnsi(text: string, width: number) {
    const lines: string[] = [];
    for (const sourceLine of text.split("\n")) {
      let remaining = sourceLine;
      while (remaining.length > width) {
        lines.push(remaining.slice(0, width));
        remaining = remaining.slice(width);
      }
      lines.push(remaining);
    }
    return lines;
  },
}));

vi.mock("@earendil-works/pi-coding-agent", () => ({
  AssistantMessageComponent: MockAssistantMessageComponent,
  ToolExecutionComponent: MockToolExecutionComponent,
}));

const { default: toolCallMarkers } = await import("../src/index.ts");

const COLLAPSE_PARALLEL_ENV = "PI_TOOL_CALL_MARKERS_COLLAPSE_PARALLEL";
const EXPANDED_TOOLS_ENV = "PI_ALWAYS_EXPANDED_TOOL_CALL_MARKERS";
const CODEMODE_VIEW_ENV = "PI_TOOL_CALL_MARKERS_CODEMODE";
const originalCollapseParallel = process.env[COLLAPSE_PARALLEL_ENV];

const sessionHandlers: Array<(event: unknown, ctx: unknown) => void> = [];
const shutdownHandlers: Array<() => void> = [];
const theme = {
  bold: (text: string) => text,
  fg: (_color: string, text: string) => text,
  bg: (_color: string, text: string) => text,
};

function renderRawLines(container: MockContainer, width = 100): string[] {
  return container.render(width).map(stripAnsi);
}

function renderPlain(container: MockContainer): string {
  return renderRawLines(container)
    .filter((line) => line.trim())
    .join("\n");
}

function succeeded(
  toolName: string,
  label: string,
  renderShell: "default" | "self" = "default",
): MockToolExecutionComponent {
  const row = new MockToolExecutionComponent(toolName, label, renderShell);
  row.updateResult({ isError: false, output: `result:${label}` });
  return row;
}

function install(): void {
  toolCallMarkers({
    registerCommand() {},
    getCommands: () => [
      { source: "prompt", sourceInfo: { path: "templates/review.md" } },
      { source: "prompt", sourceInfo: { path: "@literal/prompt.md" } },
    ],
    on(event: string, handler: (event: unknown, ctx: unknown) => void) {
      if (event === "session_start") sessionHandlers.push(handler);
      if (event === "session_shutdown")
        shutdownHandlers.push(handler as () => void);
    },
  } as never);
  for (const handler of sessionHandlers) {
    handler({}, { cwd: process.cwd(), ui: { theme, setToolsExpanded() {} } });
  }
}

function reinstallWithCollapseParallel(value: string): void {
  for (const handler of shutdownHandlers.splice(0)) handler();
  sessionHandlers.length = 0;
  process.env[COLLAPSE_PARALLEL_ENV] = value;
  install();
}

function reinstallWithCodemodeView(value: string): void {
  for (const handler of shutdownHandlers.splice(0)) handler();
  sessionHandlers.length = 0;
  process.env[CODEMODE_VIEW_ENV] = value;
  install();
}

beforeEach(() => {
  delete process.env[CODEMODE_VIEW_ENV];
  sessionHandlers.length = 0;
  shutdownHandlers.length = 0;
  delete process.env[COLLAPSE_PARALLEL_ENV];
  delete process.env[EXPANDED_TOOLS_ENV];
  install();
});

afterEach(() => {
  for (const handler of shutdownHandlers) handler();
  delete process.env[EXPANDED_TOOLS_ENV];
  delete process.env[CODEMODE_VIEW_ENV];
  if (originalCollapseParallel === undefined)
    delete process.env[COLLAPSE_PARALLEL_ENV];
  else process.env[COLLAPSE_PARALLEL_ENV] = originalCollapseParallel;
});

describe("tool-call-markers grouping", () => {
  test("marks grouped children by tool and uses a generic fallback", () => {
    const chat = new MockContainer();
    const calls = [
      ["read", "README.md", "●"],
      ["write", "output.md", "+"],
      ["edit", "source.ts", "±"],
      ["grep", "needle", "○"],
      ["ffgrep", "needle", "○"],
      ["find", "config.json", "○"],
      ["fffind", "config.json", "○"],
      ["ls", "src", "▤"],
      ["web_search", "query", "↗"],
      ["fetch_content", "https://example.com", "↗"],
      ["get_search_content", "page 0", "↗"],
    ] as const;
    for (const [toolName, label] of calls)
      chat.addChild(succeeded(toolName, label));
    chat.addChild(succeeded("custom", "custom args"));
    chat.addChild(succeeded("toString", "prototype property"));

    const output = renderPlain(chat);
    for (const [, label, glyph] of calls)
      expect(output).toContain(`▏${glyph} ${label}`);
    expect(output).toContain("▏* custom args");
    expect(output).toContain("▏* prototype property");
  });

  test("codemode rows show the script's @options as readable units", () => {
    const chat = new MockContainer();
    const row = succeeded("codemode", "ignored");
    row.args = {
      code: '// @options: {"max_output_tokens": 2500, "timeout_ms": 120000}\nconst total = 1;',
    };
    chat.addChild(row);

    const output = renderPlain(chat);
    expect(output).toContain("▏¢ max 2.5k tokens · timeout 2m");
    expect(output).not.toContain("const total = 1;");
  });

  test("codemode rows without parsable options keep the args summary", () => {
    const chat = new MockContainer();
    for (const code of [
      "const total = 1;",
      '// @options: {"max_output_tokens": }\nconst total = 1;',
    ]) {
      const row = succeeded("codemode", "");
      row.args = { code };
      row.updateResult({ isError: false, output: "result:script" });
      chat.addChild(row);
    }

    const output = renderPlain(chat);
    expect(output).toContain('▏¢ {"code":"const total = 1;"}');
    expect(output).toContain('▏¢ {"code":"// @options:');
  });

  function codemodeRow(
    code: string,
    calls: unknown[],
    options: { partial?: boolean; isError?: boolean; output?: string } = {},
  ): MockToolExecutionComponent {
    const row = new MockToolExecutionComponent("codemode", "");
    row.args = { code };
    row.updateResult(
      {
        isError: options.isError ?? false,
        output: options.output ?? "result:script",
        details: { calls },
      },
      options.partial ?? false,
    );
    return row;
  }

  const THREE_SITES =
    'await tools.bash({ command: "pwd" }); await tools.bash({ command: "git status --short" }); await tools.ffgrep({ pattern: "codemode" });';

  test("codemode headers count calls and list their short names", () => {
    const chat = new MockContainer();
    chat.addChild(
      codemodeRow('// @options: {"timeout_ms": 10000}\n' + THREE_SITES, [
        { name: "bash", args: '{"command":"pwd"}', status: "ok" },
        { name: "bash", args: '{"command":"git status"}', status: "ok" },
        { name: "bash", args: '{"command":"git log -1"}', status: "ok" },
        { name: "ffgrep", args: '{"pattern":"codemode"}', status: "ok" },
      ]),
    );
    expect(renderPlain(chat)).toBe(
      "  ▏¢ 4 calls [pwd, git ×2, ffgrep] · timeout 10s → done",
    );
  });

  test("groups repeated reads by resource even with one codemode call site", () => {
    const chat = new MockContainer();
    const paths = [
      "README.md",
      "AGENTS.md",
      "src/CLAUDE.md",
      "skills/a/SKILL.md",
      "skills/a/references/style.md",
      "templates/review.md",
    ];
    chat.addChild(
      codemodeRow(
        "paths.map(path => tools.read({path}))",
        paths.map((path) => ({ name: "read", args: JSON.stringify({ path }) })),
      ),
    );
    expect(renderPlain(chat)).toBe(
      "  ▏¢ 6 calls [read, ⛣ instructions ×2, § skill, § skill-ref, ≡ prompt] → done",
    );
  });

  test("marks standalone instructions", () => {
    const chat = new MockContainer();
    const row = succeeded("read", "AGENTS.md");
    row.args = { path: "AGENTS.md" };
    chat.addChild(row);
    expect(renderPlain(chat)).toContain("▏⛣ AGENTS.md");
  });

  test("classifies standalone reads using the literal leading @", () => {
    const chat = new MockContainer();
    for (const path of [
      "@AGENTS.md",
      "@skills/a/ref.md",
      "@templates/review.md",
    ]) {
      const row = succeeded("read", path);
      row.args = { path };
      chat.addChild(row);
    }
    expect(renderPlain(chat)).toContain("▏● @AGENTS.md");
    expect(renderPlain(chat)).toContain("▏● @skills/a/ref.md");
    expect(renderPlain(chat)).toContain("▏● @templates/review.md");
  });

  test("codemode headers report running calls and failures", () => {
    const chat = new MockContainer();
    chat.addChild(
      codemodeRow(
        THREE_SITES,
        [
          { name: "bash", args: '{"command":"pwd"}', status: "ok" },
          { name: "bash", args: '{"command":"npm test"}', status: "running" },
        ],
        { partial: true },
      ),
    );
    chat.addChild(
      codemodeRow(THREE_SITES, [
        { name: "bash", args: '{"command":"ls"}', status: "ok" },
        {
          name: "bash",
          args: '{"command":"npm test"}',
          status: "error",
          error: "exit 1",
        },
        { name: "read", args: '{"path":"a.ts"}', status: "cancelled" },
      ]),
    );
    const output = renderPlain(chat);
    expect(output).toContain("▏¢ 2 calls [pwd, npm] … 1 running");
    expect(output).toContain("▏¢ 3 calls [ls, npm, read] → 1/3 failed");
  });

  test("failed scripts end with the script error", () => {
    const chat = new MockContainer();
    chat.addChild(
      codemodeRow(
        THREE_SITES,
        [
          { name: "read", args: '{"path":"a.ts"}', status: "ok" },
          { name: "read", args: '{"path":"b.ts"}', status: "ok" },
        ],
        {
          isError: true,
          output:
            "Script failed\nWall time 0.1 seconds\nOutput:\n\nScript error:\nTypeError: x is not a function\n\nTool calls made",
        },
      ),
    );
    expect(renderPlain(chat)).toContain(
      "▏¢ 2 calls [read ×2] → ✗ TypeError: x is not a function",
    );
  });

  test.each([
    [
      "bash",
      JSON.stringify({ timeout: 10, command: 'printf "hello"\nls' }),
      '$ printf "hello" ls',
    ],
    [
      "bash",
      '{"command":"cat README.md; printf \\"hello\\"; cat long...',
      '$ cat README.md; printf "hello"; cat long…',
    ],
    ["bash", '{"command":"ls\\...', "$ ls…"],
    ["bash", '{"command":"ls\\u00...', "$ ls…"],
    ["bash", '{"command":"ls","other":"long...', "$ ls"],
    ["bash", '{"timeout":5,"command":"ls -la...', "$ ls -la…"],
    [
      "bash",
      JSON.stringify({ command: "echo \u001b[31mred\u001b[0m\r\nls" }),
      "$ echo red  ls",
    ],
    ["bash", undefined, "$"],
    ["bash", "not JSON", "$"],
    ["bash", '{"command":42}', "$"],
    ["read", '{"path":"src/a.ts"}', "● src/a.ts"],
    ["read", '{"path":"AGENTS.md"}', "⛣ AGENTS.md"],
    [
      "read",
      '{"path":"https://example.com/CLAUDE.md"}',
      "● https://example.com/CLAUDE.md",
    ],
    ["read", '{"path":"a/SKILL.md"}', "§ a/SKILL.md"],
    ["read", '{"path":"skills/a/references/x.md"}', "§ a › references/x.md"],
    ["read", '{"path":"templates/review.md"}', "≡ templates/review.md"],
    ["read", '{"path":"@AGENTS.md"}', "● @AGENTS.md"],
    ["read", '{"path":"@SKILL.md"}', "● @SKILL.md"],
    ["read", '{"path":"@skills/a/ref.md"}', "● @skills/a/ref.md"],
    ["read", '{"path":"@templates/review.md"}', "● @templates/review.md"],
    ["read", '{"path":"@literal/prompt.md"}', "≡ @literal/prompt.md"],
    ["read", '{"path":"literal/prompt.md"}', "● literal/prompt.md"],
    ["read", '{"path":"@folder/AGENTS.md"}', "⛣ @folder/AGENTS.md"],
    ["ffgrep", '{"pattern":"codemode","path":"src/"}', '○ ffgrep "codemode"'],
    ["fffind", '{"pattern":"cfg"}', '○ fffind "cfg"'],
    ["web_search", '{"query":"pi codemode"}', "↗ web_search pi codemode"],
    ["custom", '{"limit":3,"name":"first string"}', "* custom first string"],
  ])(
    "single-call codemode rows show the call itself: %s %s",
    (name, args, label) => {
      const chat = new MockContainer();
      chat.addChild(
        codemodeRow(`await tools.${name}({});`, [{ name, args, status: "ok" }]),
      );
      expect(renderPlain(chat)).toBe(`  ▏¢ ${label} → done`);
    },
  );

  test("single-call codemode rows show a failed call's error", () => {
    const chat = new MockContainer();
    chat.addChild(
      codemodeRow("await tools.read({});", [
        {
          name: "read",
          args: '{"path":"nope.ts"}',
          status: "error",
          error: "ENOENT: missing\nstack",
        },
      ]),
    );
    expect(renderPlain(chat)).toBe("  ▏¢ ● nope.ts → ✗ ENOENT: missing");
  });

  test("codemode rows update live and stay width-safe", () => {
    const chat = new MockContainer();
    const args = JSON.stringify({ command: "npm test" });
    const row = codemodeRow(
      "await tools.bash({});",
      [{ name: "bash", args, status: "running" }],
      { partial: true },
    );
    chat.addChild(row);
    expect(renderPlain(chat)).toBe("  ▏¢ ⋯ $ npm test …");
    row.args = { code: THREE_SITES };
    row.updateResult({
      isError: false,
      output: "result:script",
      details: {
        calls: [
          { name: "bash", args, status: "ok" },
          {
            name: "bash",
            args: JSON.stringify({ command: "echo 界".repeat(50) }),
            status: "error",
            error: "boom ".repeat(40),
          },
        ],
      },
    });
    expect(renderPlain(chat)).toContain("▏¢ 2 calls [npm, echo]");
    for (const env of ["", "lines"]) {
      reinstallWithCodemodeView(env);
      row.updateDisplay();
      for (const width of [8, 20, 40]) {
        for (const line of chat.render(width))
          expect(stripAnsi(line).length).toBeLessThanOrEqual(width);
      }
    }
    row.setExpanded(true);
    expect(renderPlain(chat)).toContain("result:script");
    expect(renderPlain(chat)).not.toContain("▏¢");
  });

  describe("codemode lines view", () => {
    test("reserves one line per call site before any call runs", () => {
      reinstallWithCodemodeView("lines");
      const chat = new MockContainer();
      chat.addChild(codemodeRow(THREE_SITES, [], { partial: true }));
      expect(renderPlain(chat).split("\n")).toEqual([
        "  ▏¢ 0 calls …",
        "  ▏  $ bash",
        "  ▏  $ bash",
        "  ▏  ○ ffgrep",
      ]);
    });

    test("keeps one height from running to settled", () => {
      reinstallWithCodemodeView("lines");
      const chat = new MockContainer();
      const row = codemodeRow(THREE_SITES, [], { partial: true });
      chat.addChild(row);
      const heights = [chat.render(100).length];
      const states: Array<[unknown[], boolean]> = [
        [
          [
            { name: "bash", args: '{"command":"pwd"}', status: "ok" },
            { name: "bash", args: '{"command":"npm test"}', status: "running" },
          ],
          true,
        ],
        [
          [
            { name: "bash", args: '{"command":"pwd"}', status: "ok" },
            {
              name: "bash",
              args: '{"command":"npm test"}',
              status: "error",
              error: "exit 1\nmore",
            },
            { name: "ffgrep", args: '{"pattern":"x"}', status: "ok" },
          ],
          false,
        ],
      ];
      for (const [calls, partial] of states) {
        row.updateResult(
          { isError: false, output: "done", details: { calls } },
          partial,
        );
        heights.push(chat.render(100).length);
      }
      expect(new Set(heights).size).toBe(1);
      expect(renderPlain(chat).split("\n")).toEqual([
        "  ▏¢ 3 calls [pwd, npm, ffgrep] → 1/3 failed",
        "  ▏  $ pwd",
        "  ▏  $ npm test → ✗ exit 1",
        '  ▏  ○ ffgrep "x"',
      ]);
    });

    test("shows every call in start order, including failures", () => {
      reinstallWithCodemodeView("lines");
      const chat = new MockContainer();
      const calls = Array.from({ length: 10 }, (_, index) => ({
        name: "read",
        args: JSON.stringify({ path: `src/${index}.ts` }),
        status: "ok",
      }));
      calls[6] = {
        name: "read",
        args: '{"path":"src/missing.ts"}',
        status: "error",
        error: "ENOENT",
      } as never;
      calls.push(
        { name: "bash", args: '{"command":"git status"}', status: "ok" },
        { name: "ffgrep", args: '{"pattern":"codemode"}', status: "ok" },
      );
      chat.addChild(codemodeRow(THREE_SITES, calls));
      expect(renderPlain(chat).split("\n")).toEqual([
        "  ▏¢ 12 calls [read ×10, git, ffgrep] → 1/12 failed",
        "  ▏  ● src/0.ts",
        "  ▏  ● src/1.ts",
        "  ▏  ● src/2.ts",
        "  ▏  ● src/3.ts",
        "  ▏  ● src/4.ts",
        "  ▏  ● src/5.ts",
        "  ▏  ● src/missing.ts → ✗ ENOENT",
        "  ▏  ● src/7.ts",
        "  ▏  ● src/8.ts",
        "  ▏  ● src/9.ts",
        "  ▏  $ git status",
        '  ▏  ○ ffgrep "codemode"',
      ]);
    });

    test("single-call-site scripts keep one line", () => {
      reinstallWithCodemodeView("lines");
      const chat = new MockContainer();
      chat.addChild(
        codemodeRow("await tools.ffgrep({});", [
          { name: "ffgrep", args: '{"pattern":"codemode"}', status: "ok" },
        ]),
      );
      expect(renderPlain(chat)).toBe('  ▏¢ ○ ffgrep "codemode" → done');
    });

    test("shows loop calls as they arrive and after settlement", () => {
      reinstallWithCodemodeView("lines");
      const code = "for (const path of paths) await tools.read({ path });";
      const calls = [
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
      ];
      const running = new MockContainer();
      running.addChild(codemodeRow(code, calls.slice(0, 2), { partial: true }));
      expect(renderPlain(running).split("\n").slice(1)).toEqual([
        "  ▏  ⛣ AGENTS.md",
        "  ▏  § skills/writing-prose/SKILL.md",
      ]);

      const settled = new MockContainer();
      settled.addChild(codemodeRow(code, calls));
      expect(renderPlain(settled).split("\n")).toEqual([
        "  ▏¢ 3 calls [⛣ instructions, § skill ×2] → done",
        "  ▏  ⛣ AGENTS.md",
        "  ▏  § skills/writing-prose/SKILL.md",
        "  ▏  § skills/writing-notes/SKILL.md",
      ]);
    });

    test("scripts without tool calls keep the one-line row", () => {
      reinstallWithCodemodeView("lines");
      const chat = new MockContainer();
      chat.addChild(codemodeRow("return 1 + 1;", [], { output: "2" }));
      expect(renderPlain(chat).split("\n")).toHaveLength(1);
      expect(renderPlain(chat)).toContain("▏¢");
    });
  });

  test("strips carriage returns and control bytes from collapsed rows", () => {
    const chat = new MockContainer();
    const failed = new MockToolExecutionComponent(
      "bash",
      "git rebase origin/main",
    );
    failed.updateResult({
      isError: true,
      output:
        "Rebasing (1/2)\rAuto-merging extensions/x.ts\nCONFLICT (content): merge conflict",
    });
    chat.addChild(failed);

    const lines = chat.render(100);
    const output = lines.join("\n");
    expect(output).toContain("→ Rebasing (1/2)");
    expect(output).not.toContain("Auto-merging");
    for (const line of lines) {
      expect(stripAnsi(line)).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f]/);
    }
  });

  test("strips control bytes from scraped call summaries", () => {
    const chat = new MockContainer();
    const row = new MockToolExecutionComponent(
      "bash",
      "git rebase\rAuto-merging extensions/x.ts",
    );
    row.updateResult({ isError: false, output: "done" });
    chat.addChild(row);

    const lines = chat.render(100);
    expect(lines.join("\n")).toContain("$ git rebase Auto-merging");
    for (const line of lines) {
      expect(stripAnsi(line)).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f]/);
    }
  });

  test("sanitizes control bytes and OSC from self-rendered call labels", () => {
    const chat = new MockContainer();
    const row = succeeded("edit", "ignored", "self");
    row.args = {
      path: "src/a.ts\nnext\tpart\x07\x1b]8;;https://evil\x07",
      edits: [],
    };
    chat.addChild(row);

    const lines = chat.render(100).map(stripAnsi);
    const plain = lines.join("\n");
    expect(plain).toContain("▏± src/a.ts next part");
    expect(lines.filter((line) => line.includes("▏±"))).toHaveLength(1);
    expect(plain).not.toContain("\x07");
    expect(plain).not.toContain("\x1b]");
    // The whole OSC sequence is removed, not just its introducer: no payload
    // text may survive as visible output.
    expect(plain).not.toContain("https://evil");
    expect(plain).not.toContain("8;;");
    expect(lines.every((line) => !/[\x00-\x1f\x7f]/.test(line))).toBe(true);
  });

  test("sanitizes model-supplied subagent agent, profile, and task text", () => {
    const chat = new MockContainer();
    const row = new MockToolExecutionComponent("subagent", "delegation");
    row.args = {
      agent: "rev\niew\ter\x1b[2J",
      profile: "fa\tst\nmode\x1b[31m",
      task: "Inspect\rthe\nplan\tnow",
    };
    row.updateResult({ isError: false, output: "child result" });
    chat.addChild(row);

    const lines = chat.render(100).map(stripAnsi);
    const plain = lines.join("\n");
    expect(plain).toContain("rev iew er");
    expect(plain).toContain("[fa st mode]");
    expect(plain).toContain("Inspect the plan now");
    expect(plain).not.toContain("2J");
    expect(lines.every((line) => !/[\x00-\x1f\x7f]/.test(line))).toBe(true);
  });

  test("renders a failed row's text in error under a muted rail", () => {
    const taggingTheme = {
      bold: (text: string) => text,
      fg: (color: string, text: string) => `<${color}>${text}</${color}>`,
      bg: (_color: string, text: string) => text,
    };
    try {
      for (const handler of sessionHandlers) {
        handler({}, { ui: { theme: taggingTheme, setToolsExpanded() {} } });
      }
      const chat = new MockContainer();
      chat.addChild(succeeded("read", "one.md"));
      chat.addChild(succeeded("read", "two.md"));
      const failed = new MockToolExecutionComponent("bash", "npm test");
      failed.updateResult({ isError: true, output: "boom" });
      chat.addChild(failed);

      // The width budget counts the tag text in place of real ANSI, so the
      // row needs room for three tagged segments plus the error tail.
      const output = chat.render(160).join("\n");
      const stripped = output.replace(/<\/?\w+>/g, "");
      expect(stripped).toContain("npm test");
      expect(stripped).toContain("boom");
      const failedLine =
        output.split("\n").find((line) => line.includes("boom")) ?? "";
      const colors = new Set(
        [...failedLine.matchAll(/<(\w+)>/g)].map((match) => match[1]),
      );
      expect(colors).toEqual(new Set(["muted", "error"]));
      expect(failedLine).toContain("<muted>▏</muted>");
    } finally {
      for (const handler of sessionHandlers) {
        handler({}, { ui: { theme, setToolsExpanded() {} } });
      }
    }
  });

  test("renders a failed grouped child's text in error under a muted rail", () => {
    const taggingTheme = {
      bold: (text: string) => text,
      fg: (color: string, text: string) => `<${color}>${text}</${color}>`,
      bg: (_color: string, text: string) => text,
    };
    try {
      for (const handler of sessionHandlers) {
        handler({}, { ui: { theme: taggingTheme, setToolsExpanded() {} } });
      }
      const chat = new MockContainer();
      chat.addChild(succeeded("read", "one.md"));
      const failed = new MockToolExecutionComponent("read", "two.md");
      failed.updateResult({ isError: true, output: "boom" });
      chat.addChild(failed);

      const output = chat.render(1_000).join("\n");
      const failedLine =
        output.split("\n").find((line) => line.includes("boom")) ?? "";
      const plain = stripAnsi(failedLine).replace(/<\/?\w+>/g, "");
      expect(plain).toContain("▏");
      expect(plain).toContain("▏●");
      expect(plain).toContain("two.md");
      expect(plain).toContain("boom");
      const colors = new Set(
        [...failedLine.matchAll(/<(\w+)>/g)].map((match) => match[1]),
      );
      expect(colors).toEqual(new Set(["muted", "error"]));
      expect(failedLine).toContain("<muted>▏</muted>");
    } finally {
      for (const handler of sessionHandlers) {
        handler({}, { ui: { theme, setToolsExpanded() {} } });
      }
    }
  });

  test("renders settled rows in quiet chrome and content tones", () => {
    // Single-letter tags stay near-zero-width; the transcript width budget
    // counts literal tag text, so full color names would truncate the rows.
    const tags: Record<string, string> = {
      muted: "m",
      toolOutput: "o",
      toolTitle: "T",
    };
    const taggingTheme = {
      bold: (text: string) => text,
      fg: (color: string, text: string) => `[${tags[color] ?? "?"}]${text}[/]`,
      bg: (_color: string, text: string) => text,
    };
    try {
      for (const handler of sessionHandlers) {
        handler({}, { ui: { theme: taggingTheme, setToolsExpanded() {} } });
      }
      const chat = new MockContainer();
      chat.addChild(succeeded("read", "one.md"));
      chat.addChild(succeeded("read", "two.md"));
      chat.addChild(succeeded("bash", "npm test"));

      const output = chat.render(100).join("\n");
      const stripped = output
        .replace(/\[\/?\w?\]/g, "")
        // The rail's faint attribute wraps the theme tags; strip raw ANSI so
        // the assertions see the visible text alone.
        .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
      expect(stripped).not.toContain("▏  read");
      expect(stripped).toContain("▏● one.md");
      expect(stripped).toContain("▏● two.md");
      expect(stripped).toContain("→ done");
      const colors = new Set(
        [...output.matchAll(/\[(\w)\]/g)].map((match) => match[1]),
      );
      // muted chrome and toolOutput content; grouped rows have no tool-title header.
      expect(colors).toEqual(new Set(["m", "o"]));
    } finally {
      for (const handler of sessionHandlers) {
        handler({}, { ui: { theme, setToolsExpanded() {} } });
      }
    }
  });

  test("adds compact outcomes to successful singleton rows", () => {
    const chat = new MockContainer();
    chat.addChild(succeeded("bash", "npm test"));
    const boundary = new MockAssistantMessageComponent();
    boundary.addChild(new MockText("Next check."));
    chat.addChild(boundary);
    chat.addChild(succeeded("read", "notes.md"));

    const output = renderPlain(chat);
    expect(output).toContain("▏$ npm test → done");
    expect(output).toContain("▏● notes.md → 1 line");
    expect(output).not.toContain("result:");
  });

  test("does not invent outcomes for unknown tools", () => {
    const chat = new MockContainer();
    chat.addChild(succeeded("custom", "opaque"));

    expect(renderPlain(chat)).toContain("▏* opaque");
    expect(renderPlain(chat)).not.toContain("→");
  });

  test("labels searches, writes, and listings from their arguments", () => {
    const chat = new MockContainer();
    const rows: Array<[string, Record<string, unknown>, string]> = [
      ["ffgrep", { pattern: "codemode" }, 'ffgrep "codemode"'],
      ["grep", { pattern: "export", path: "src" }, 'grep "export" in src'],
      ["fffind", { pattern: "*.ts", path: "." }, 'fffind "*.ts"'],
      ["write", { path: "tmp.txt", content: "line 1\nline 2\n" }, "tmp.txt"],
    ];
    for (const [tool, args] of rows) {
      const row = new MockToolExecutionComponent(tool, "scraped label");
      row.args = args;
      row.updateResult({ isError: false, output: "a\nb" });
      chat.addChild(row);
    }
    const ls = new MockToolExecutionComponent("ls", ".");
    ls.updateResult({ isError: false, output: "a\nb\nc" });
    chat.addChild(ls);

    const output = renderPlain(chat);
    for (const [, , label] of rows) expect(output).toContain(label);
    expect(output).toContain("▏+ tmp.txt → 2 lines");
    expect(output).not.toContain("line 1");
    expect(output).toContain("▏▤ . → 3 entries");
  });

  test("uses structured search counts and handles empty results", () => {
    const chat = new MockContainer();
    const matches = new MockToolExecutionComponent("ffgrep", "needle");
    matches.updateResult({
      isError: false,
      output: "src/a.ts\n  1: first\n  2: second\n[page notice]",
      details: { totalMatched: 7 },
    });
    const empty = new MockToolExecutionComponent("fffind", "missing");
    empty.updateResult({
      isError: false,
      output: "No files found matching pattern",
    });
    chat.addChild(matches);
    const boundary = new MockAssistantMessageComponent();
    boundary.addChild(new MockText("Next search."));
    chat.addChild(boundary);
    chat.addChild(empty);

    const output = renderPlain(chat);
    expect(output).toContain("▏○ needle → 7 results");
    expect(output).toContain("▏○ missing → 0 results");
  });

  test("does not count read continuation notices as file lines", () => {
    const chat = new MockContainer();
    const read = new MockToolExecutionComponent("read", "notes.md");
    read.updateResult({
      isError: false,
      output: "only line\n\n[99 more lines in file. Use offset=2 to continue.]",
    });
    chat.addChild(read);

    expect(renderPlain(chat)).toContain("notes.md → 1 line");
  });

  test("reuses an unchanged group and refreshes it when members change", () => {
    const chat = new MockContainer();
    const first = succeeded("read", "one.md");
    const second = succeeded("read", "two.md");
    chat.addChild(first);
    chat.addChild(second);

    renderPlain(chat);
    const firstCount = first.callRendererComponent?.renderCount;
    const secondCount = second.callRendererComponent?.renderCount;
    renderPlain(chat);

    expect(first.callRendererComponent?.renderCount).toBe(firstCount);
    expect(second.callRendererComponent?.renderCount).toBe(secondCount);

    chat.addChild(succeeded("read", "three.md"));
    expect(renderPlain(chat)).toContain("▏● three.md");
  });

  test("refreshes a cached group when any row display changes", () => {
    const chat = new MockContainer();
    const first = succeeded("read", "one.md");
    const second = succeeded("read", "two.md");
    chat.addChild(first);
    chat.addChild(second);
    renderPlain(chat);

    second.args.label = "changed.md";
    second.updateDisplay();

    const output = renderPlain(chat);
    expect(output).toContain("▏● changed.md");
    expect(output).not.toContain("▏● two.md");
  });

  test("refreshes a settled singleton after a display update", () => {
    const chat = new MockContainer();
    const row = succeeded("read", "before.md");
    chat.addChild(row);
    expect(renderPlain(chat)).toContain("before.md → 1 line");

    row.args.label = "after.md";
    row.result!.output = "first\nsecond";
    row.updateDisplay();

    const output = renderPlain(chat);
    expect(output).toContain("after.md → 2 lines");
    expect(output).not.toContain("before.md");
  });

  test("preserves custom and multiline call summaries", () => {
    const chat = new MockContainer();
    for (const label of ["one", "two"]) {
      const row = succeeded("custom", label);
      row.callRendererComponent = new MockText(
        `direct-${label}\n  detail-${label}\n  extra-${label}\n  omitted-${label}`,
      );
      row.contentBox.children[0] = row.callRendererComponent;
      chat.addChild(row);
    }

    const output = renderPlain(chat);
    expect(output).not.toContain("▏  custom");
    expect(output).toContain("▏* direct-one · detail-one · extra-one · …");
    expect(output).toContain("▏* direct-two · detail-two · extra-two · …");
  });

  test("preserves a grouped self-rendered title that does not start with the tool name", () => {
    const chat = new MockContainer();
    for (const title of ["Deploy production", "Verify production"]) {
      const row = succeeded("custom", "ignored", "self");
      row.rendererState = { compactTitle: title };
      chat.addChild(row);
    }

    const output = renderPlain(chat);
    expect(output).not.toContain("▏  custom");
    expect(output).toContain("▏* Deploy production");
    expect(output).not.toContain("▏* production");
    expect(output).not.toContain("(no arguments)");
  });

  test("keeps grouped call lines compact and preserves result tails", () => {
    const chat = new MockContainer();
    chat.addChild(succeeded("bash", "a-command-with-a-very-long-target"));
    chat.addChild(succeeded("bash", "another-command-with-a-long-target"));

    const lines = chat
      .render(24)
      .map(stripAnsi)
      .filter((line) => line.trim());
    const calls = lines.filter((line) => line.includes("→ done"));
    expect(calls).toHaveLength(2);
    expect(calls.every((line) => line.includes("▏"))).toBe(true);
    expect(lines.every((line) => line.length <= 24)).toBe(true);
  });

  test("groups adjacent calls with a continuous rail between tool types", () => {
    const chat = new MockContainer();
    chat.addChild(succeeded("read", "one.md"));
    chat.addChild(succeeded("read", "two.md"));
    chat.addChild(succeeded("write", "one.md"));
    chat.addChild(succeeded("write", "two.md"));
    chat.addChild(succeeded("fffind", "AGENTS.local.md"));
    chat.addChild(succeeded("ffgrep", "tool call"));

    const renderedLines = chat.render(100).map(stripAnsi);
    expect(renderedLines.slice(0, 5)).toEqual([
      "",
      "  ▏● one.md → 1 line",
      "  ▏● two.md → 1 line",
      "  ▏+ one.md → written",
      "  ▏+ two.md → written",
    ]);
    const output = renderedLines.filter((line) => line.trim()).join("\n");
    expect(output).not.toContain("%");
    expect(output.match(/▏/g)).toHaveLength(6);
    expect(output).not.toContain("result:");
    expect(output).toMatch(/  ▏○ AGENTS\.local\.md[^\n]*\n  ▏○ tool call/);
    expect(output).not.toContain("fffind");
    expect(output).not.toContain("ffgrep");
    expect(output).toMatch(
      /  ▏● one\.md → 1 line\n  ▏● two\.md → 1 line\n  ▏\+ one\.md → written\n  ▏\+ two\.md → written/,
    );
  });

  test("preserves call order when a tool name reappears", () => {
    const chat = new MockContainer();
    chat.addChild(succeeded("bash", "first"));
    chat.addChild(succeeded("read", "middle.md"));
    chat.addChild(succeeded("bash", "last"));

    const output = renderPlain(chat);
    expect(output).not.toContain("%");
    expect(output.match(/▏/g)).toHaveLength(3);
    expect(output).toMatch(
      /  ▏\$ first → done\n  ▏● middle\.md → 1 line\n  ▏\$ last → done/,
    );
  });

  test("groups a live batch before settlement without changing height on success", () => {
    const chat = new MockContainer();
    const first = succeeded("read", "one.md");
    const active = new MockToolExecutionComponent("read", "two.md");
    chat.addChild(first);
    chat.addChild(active);

    const liveLines = renderRawLines(chat);
    expect(liveLines).toEqual(["", "  ▏● one.md → 1 line", "  ▏● two.md …"]);
    const liveHeight = liveLines.length;
    const liveOutput = renderPlain(chat);
    expect(liveOutput).not.toContain("%");
    expect(liveOutput.match(/▏/g)).toHaveLength(2);
    expect(liveOutput).toContain("▏● one.md → 1 line");
    expect(liveOutput).toContain("▏● two.md …");

    active.updateResult({ isError: false, output: "result:two.md" });
    const settledLines = renderRawLines(chat);
    expect(settledLines).toEqual([
      "",
      "  ▏● one.md → 1 line",
      "  ▏● two.md → 1 line",
    ]);
    const output = renderPlain(chat);
    expect(chat.render(100)).toHaveLength(liveHeight);
    expect(output).not.toContain("%");
    expect(output.match(/▏/g)).toHaveLength(2);
    expect(output).toContain("▏● one.md → 1 line");
    expect(output).toContain("▏● two.md → 1 line");
  });

  test("keeps a parallel group at the same height while it settles", () => {
    const chat = new MockContainer();
    chat.addChild(succeeded("edit", "one.ts"));
    chat.addChild(succeeded("edit", "two.ts"));
    const active = new MockToolExecutionComponent("edit", "three.ts");
    chat.addChild(active);
    chat.addChild(succeeded("edit", "four.ts"));
    chat.addChild(succeeded("edit", "five.ts"));

    const liveLines = renderRawLines(chat);
    expect(liveLines).toEqual([
      "",
      "  ▏± one.ts → applied",
      "  ▏± two.ts → applied",
      "  ▏± three.ts …",
      "  ▏± four.ts → applied",
      "  ▏± five.ts → applied",
    ]);
    const liveHeight = liveLines.length;
    expect(renderPlain(chat)).not.toContain("%");
    expect(renderPlain(chat).match(/▏/g)).toHaveLength(5);

    active.updateResult({ isError: false, output: "result:three.ts" });
    const settledLines = renderRawLines(chat);
    expect(settledLines).toEqual([
      "",
      "  ▏± one.ts → applied",
      "  ▏± two.ts → applied",
      "  ▏± three.ts → applied",
      "  ▏± four.ts → applied",
      "  ▏± five.ts → applied",
    ]);
    const output = renderPlain(chat);
    expect(chat.render(100)).toHaveLength(liveHeight);
    expect(output).not.toContain("%");
    expect(output.match(/▏/g)).toHaveLength(5);
    expect(output).toContain("▏± one.ts → applied");
    expect(output).toContain("▏± three.ts → applied");
    expect(output).toContain("▏± five.ts → applied");
  });

  test("extends a group when a later quiet-turn call appears", () => {
    const chat = new MockContainer();
    chat.addChild(succeeded("edit", "one.ts"));
    chat.addChild(succeeded("edit", "two.ts"));
    chat.addChild(new MockAssistantMessageComponent());
    const active = new MockToolExecutionComponent("edit", "three.ts");
    chat.addChild(active);

    const pendingLines = renderRawLines(chat);
    expect(pendingLines).toEqual([
      "",
      "  ▏± one.ts → applied",
      "  ▏± two.ts → applied",
      "  ▏± three.ts …",
    ]);
    const pendingOutput = renderPlain(chat);
    const pendingHeight = pendingLines.length;
    expect(pendingOutput).not.toContain("%");
    expect(pendingOutput.match(/▏/g)).toHaveLength(3);
    expect(pendingOutput).toContain("▏± one.ts");
    expect(pendingOutput).toContain("▏± two.ts");
    expect(pendingOutput).toContain("▏± three.ts …");

    active.updateResult({ isError: false, output: "result:three.ts" });
    const settledLines = renderRawLines(chat);
    expect(settledLines).toEqual([
      "",
      "  ▏± one.ts → applied",
      "  ▏± two.ts → applied",
      "  ▏± three.ts → applied",
    ]);
    const settledOutput = renderPlain(chat);
    expect(chat.render(100)).toHaveLength(pendingHeight);
    expect(settledOutput).not.toContain("%");
    expect(settledOutput.match(/▏/g)).toHaveLength(3);
    expect(settledOutput).toContain("▏± one.ts");
    expect(settledOutput).toContain("▏± two.ts");
    expect(settledOutput).toContain("▏± three.ts → applied");
  });

  test("merges a later live call across an empty assistant message immediately", () => {
    const chat = new MockContainer();
    chat.addChild(succeeded("read", "one.md"));
    const singletonHeight = chat.render(100).length;
    expect(renderRawLines(chat)).toEqual(["", "  ▏● one.md → 1 line"]);
    expect(renderPlain(chat)).toContain("▏● one.md → 1 line");

    chat.addChild(new MockAssistantMessageComponent());
    const next = new MockToolExecutionComponent("read", "two.md");
    chat.addChild(next);
    const liveLines = renderRawLines(chat);
    expect(liveLines).toEqual(["", "  ▏● one.md → 1 line", "  ▏● two.md …"]);
    const liveHeight = liveLines.length;
    expect(liveHeight).toBeGreaterThanOrEqual(singletonHeight);
    expect(renderPlain(chat)).not.toContain("%");
    expect(renderPlain(chat).match(/▏/g)).toHaveLength(2);

    next.updateResult({ isError: false, output: "result:two.md" });
    const settledLines = renderRawLines(chat);
    expect(settledLines).toEqual([
      "",
      "  ▏● one.md → 1 line",
      "  ▏● two.md → 1 line",
    ]);
    const output = renderPlain(chat);
    expect(chat.render(100)).toHaveLength(liveHeight);
    expect(output).not.toContain("%");
    expect(output).toContain("▏● one.md");
    expect(output).toContain("▏● two.md");
  });

  test("can keep same-turn parallel calls individual via environment", () => {
    const parallel = new MockContainer();
    parallel.addChild(succeeded("read", "one.md"));
    parallel.addChild(succeeded("read", "two.md"));
    const groupedLines = renderRawLines(parallel);
    expect(groupedLines).toEqual([
      "",
      "  ▏● one.md → 1 line",
      "  ▏● two.md → 1 line",
    ]);

    reinstallWithCollapseParallel("0");
    const individualLines = renderRawLines(parallel);
    expect(individualLines).toEqual([
      "",
      "  ▏● one.md → 1 line",
      "",
      "  ▏● two.md → 1 line",
    ]);

    const quietTurn = new MockContainer();
    quietTurn.addChild(succeeded("read", "one.md"));
    quietTurn.addChild(new MockAssistantMessageComponent());
    quietTurn.addChild(succeeded("read", "two.md"));
    expect(renderRawLines(quietTurn)).toEqual([
      "",
      "  ▏● one.md → 1 line",
      "  ▏● two.md → 1 line",
    ]);

    expect(renderPlain(parallel).match(/▏/g)).toHaveLength(2);
    const sequentialOutput = renderPlain(quietTurn);
    expect(sequentialOutput).not.toContain("%");
    expect(sequentialOutput.match(/▏/g)).toHaveLength(2);
  });
  test("keeps always-expanded tools out of the collapsed presentation", () => {
    for (const handler of shutdownHandlers.splice(0)) handler();
    sessionHandlers.length = 0;
    process.env[EXPANDED_TOOLS_ENV] = "edit";
    install();
    try {
      const chat = new MockContainer();
      const edit = succeeded("edit", "one.ts", "self");
      const read = succeeded("read", "one.md");
      chat.addChild(edit);
      chat.addChild(read);

      expect(edit.expanded).toBe(true);
      expect(read.expanded).toBe(false);
      const output = renderPlain(chat);
      expect(output).toContain("result:one.ts");
      expect(output).toContain("▏● one.md → 1 line");
      expect(output).not.toContain("▏±");
      expect(output.match(/▏/g)).toHaveLength(1);

      // The list stays authoritative: collapsing the row re-expands it.
      edit.setExpanded(false);
      expect(edit.expanded).toBe(true);
    } finally {
      delete process.env[EXPANDED_TOOLS_ENV];
    }
  });

  test("merges settled batches across empty assistant messages", () => {
    const chat = new MockContainer();
    chat.addChild(succeeded("read", "one.md"));
    chat.addChild(succeeded("read", "two.md"));
    chat.addChild(new MockAssistantMessageComponent());
    chat.addChild(succeeded("read", "three.md"));
    chat.addChild(succeeded("read", "four.md"));

    expect(renderRawLines(chat)).toEqual([
      "",
      "  ▏● one.md → 1 line",
      "  ▏● two.md → 1 line",
      "  ▏● three.md → 1 line",
      "  ▏● four.md → 1 line",
    ]);
    const output = renderPlain(chat);
    expect(output).not.toContain("%");
    expect(output.match(/▏/g)).toHaveLength(4);
    expect(output).toContain("▏● one.md");
    expect(output).toContain("▏● four.md");
  });

  test("keeps visible assistant prose as a grouping boundary", () => {
    const chat = new MockContainer();
    chat.addChild(succeeded("read", "one.md"));
    const assistant = new MockAssistantMessageComponent();
    assistant.addChild(new MockText("I need one more file."));
    chat.addChild(assistant);
    chat.addChild(succeeded("read", "two.md"));

    const output = renderPlain(chat);
    expect(output.match(/▏/g)).toHaveLength(2);
    expect(output).toContain("I need one more file.");
  });

  test("waits for pending siblings beyond failed calls", () => {
    const chat = new MockContainer();
    chat.addChild(succeeded("read", "one.md"));
    chat.addChild(succeeded("read", "two.md"));
    const failed = new MockToolExecutionComponent("read", "broken.md");
    failed.updateResult({ isError: true, output: "error detail" });
    chat.addChild(failed);
    const pending = new MockToolExecutionComponent("read", "pending.md");
    chat.addChild(pending);

    const rawLines = () => chat.render(100).map(stripAnsi);
    const pendingLines = rawLines();
    expect(pendingLines).toEqual([
      "",
      "  ▏● one.md → 1 line",
      "  ▏● two.md → 1 line",
      "  ▏● broken.md → error detail",
      "  ▏● pending.md …",
    ]);
    const pendingHeight = pendingLines.length;

    pending.updateResult({ isError: false, output: "result:pending.md" });
    const settledLines = rawLines();
    expect(settledLines).toEqual([
      "",
      "  ▏● one.md → 1 line",
      "  ▏● two.md → 1 line",
      "  ▏● broken.md → error detail",
      "  ▏● pending.md → 1 line",
    ]);
    expect(settledLines).toHaveLength(pendingHeight);
  });

  test("caps in-progress rows to their header line", () => {
    const chat = new MockContainer();
    const partial = new MockToolExecutionComponent("custom", "streaming");
    partial.updateResult({ isError: false, output: "partial progress" }, true);
    chat.addChild(partial);

    const output = renderPlain(chat);
    expect(output).toContain("▏* streaming …");
    expect(output).not.toContain("partial progress");
  });

  test("shows inline elapsed while running and duration after success", () => {
    const chat = new MockContainer();
    const row = new MockToolExecutionComponent("bash", "npm test");
    row.rendererState = { startedAt: Date.now() - 2000 };
    chat.addChild(row);

    const running = renderPlain(chat);
    expect(running).toContain("▏$ npm test … 2.0s");
    expect(running.match(/▏/g)).toHaveLength(1);

    row.rendererState.endedAt = (row.rendererState.startedAt ?? 0) + 2400;
    row.updateResult({ isError: false, output: "ok" });
    const output = renderPlain(chat);
    expect(output).toContain("▏$ npm test → 2.4s");
  });

  test("keeps in-progress rows and settled rows at the same height", () => {
    const make = () => {
      const chat = new MockContainer();
      const row = new MockToolExecutionComponent("bash", "npm test");
      chat.addChild(row);
      return { chat, row };
    };

    const running = make();
    const runningHeight = running.chat.render(100).length;

    const settled = make();
    settled.row.updateResult({ isError: false, output: "ok" });
    const settledHeight = settled.chat.render(100).length;
    expect(runningHeight).toBe(settledHeight);
  });

  test("builds self-rendered group summaries from call args, not previews", () => {
    const chat = new MockContainer();
    for (const path of ["one.ts", "two.ts"]) {
      const row = succeeded("edit", path, "self");
      row.callRendererComponent = new MockText(
        `edit ${path}\n@@ diff header\n+large changed line`,
      );
      row.selfRenderContainer.children[0] = row.callRendererComponent;
      row.result!.details = { diff: "+new\n-old" };
      chat.addChild(row);
    }

    const output = renderPlain(chat);
    // Self-rendered edit rows label by args and keep the +a/-b stat; neither
    // the call preview nor the hunk itself reaches the collapsed row.
    expect(output).toContain('▏± {"label":"one.ts"} → +1/-1');
    expect(output).toContain('▏± {"label":"two.ts"} → +1/-1');
    expect(output).not.toContain("+new");
    expect(output).not.toContain("-old");
    expect(output).not.toContain("diff header");
    expect(output).not.toContain("large changed line");
  });

  test("labels edit rows by path instead of dumping the edits payload", () => {
    const chat = new MockContainer();
    const row = succeeded("edit", "ignored", "self");
    row.args = {
      path: "src/a.ts",
      edits: [{ oldText: "a", newText: "b" }],
    };
    chat.addChild(row);

    const output = renderPlain(chat);
    expect(output).toContain("▏± src/a.ts");
    expect(output).not.toContain("oldText");
  });

  test.each([
    { paths: ["SKILL.md"], label: "SKILL.md" },
    { paths: ["a.ts", "b.ts"], label: "a.ts, b.ts" },
  ])("labels better-read-edit rows by path: $label", ({ paths, label }) => {
    const chat = new MockContainer();
    const row = succeeded("edit", "ignored");
    row.args = { files: paths.map((path) => ({ path })) };
    row.callRendererComponent = new MockText("edit ...\n...\n56 context");
    row.result!.details = { diff: "+new\n-old" };
    chat.addChild(row);

    expect(renderPlain(chat)).toContain(`▏± ${label} → +1/-1`);
  });

  test("collapses singleton self-rendered output and restores it on expansion", () => {
    const chat = new MockContainer();
    const row = succeeded("edit", "one.ts", "self");
    row.callRendererComponent = new MockText("edit one.ts\n@@ diff header");
    row.selfRenderContainer.children[0] = row.callRendererComponent;
    chat.addChild(row);

    expect(renderPlain(chat)).toContain('▏± {"label":"one.ts"} → done');
    expect(renderPlain(chat)).not.toContain("diff header");

    row.setExpanded(true);
    expect(renderPlain(chat)).toContain("result:one.ts");
  });

  test("shows the diff stat without the hunk for a self-rendered edit row", () => {
    const chat = new MockContainer();
    const row = succeeded("edit", "one.ts", "self");
    // An edit result carrying diff details keeps its +a/-b stat for self shells.
    row.result!.details = { diff: "+new\n-old" };
    chat.addChild(row);

    const output = renderPlain(chat);
    expect(output).toContain('± {"label":"one.ts"} → +1/-1');
    expect(output).not.toContain("+new");
    expect(output).not.toContain("-old");
    expect(output).not.toContain("done");
  });

  test("keeps image output below its independently inset marker", () => {
    const chat = new MockContainer();
    chat.addChild(succeeded("read", "one.md"));
    const image = new MockToolExecutionComponent("read", "image.png");
    image.updateResult({
      isError: false,
      output: "rendered image",
      content: [{ type: "image" }],
    });
    image.imageSpacers = [new MockText("")];
    image.imageComponents = [new MockText("[image pixels]")];
    chat.addChild(image);
    chat.addChild(succeeded("read", "two.md"));

    const lines = chat.render(100).map(stripAnsi);
    const output = lines.filter((line) => line.trim()).join("\n");
    expect(output.match(/▏/g)).toHaveLength(3);
    expect(output).toContain("rendered image");
    expect(output).toContain("[image pixels]");
    expect(lines.find((line) => line.includes("image.png"))).toMatch(/^  ▏/);
    const headerIndex = lines.findIndex((line) => line.includes("image.png"));
    expect(lines.slice(headerIndex + 1, headerIndex + 5)).toEqual([
      "  ",
      "  rendered image",
      "  ",
      "  [image pixels]",
    ]);
  });

  test("preserves the native spacer for image-only results", () => {
    const image = new MockToolExecutionComponent("read", "image.png");
    image.updateResult({
      isError: false,
      output: "",
      content: [{ type: "image" }],
    });
    image.imageSpacers = [new MockText("")];
    image.imageComponents = [new MockText("[image pixels]")];

    const lines = image.render(80).map(stripAnsi);
    expect(lines[1]).toContain("▏● image.png");
    expect(lines.slice(2)).toEqual(["  ", "  [image pixels]"]);
  });

  test("groups failed calls with successes and keeps failures collapsed until expanded", () => {
    const chat = new MockContainer();
    chat.addChild(succeeded("read", "one.md"));
    const failed = new MockToolExecutionComponent("read", "broken.md");
    failed.updateResult({ isError: true, output: "error detail" });
    chat.addChild(failed);
    chat.addChild(succeeded("write", "three.md"));

    const output = renderPlain(chat);
    expect(output.match(/▏/g)).toHaveLength(3);
    expect(output).toContain("▏● one.md → 1 line");
    expect(output).toContain("▏● broken.md");
    expect(output).toContain("▏+ three.md → written");
    expect(output).not.toContain("FULL error detail");
    expect(failed.expanded).toBe(false);

    failed.setExpanded(true);
    expect(renderPlain(chat)).toContain("FULL error detail");
  });

  test("uses visible content as a group boundary", () => {
    const visibleChat = new MockContainer();
    visibleChat.addChild(succeeded("read", "one.md"));
    visibleChat.addChild(new MockText("Thinking..."));
    visibleChat.addChild(succeeded("read", "two.md"));
    const visibleOutput = visibleChat.render(100).map(stripAnsi);
    expect(visibleOutput).toEqual([
      "",
      "  ▏● one.md → 1 line",
      "Thinking...",
      "",
      "  ▏● two.md → 1 line",
    ]);

    const hiddenChat = new MockContainer();
    hiddenChat.addChild(succeeded("read", "one.md"));
    hiddenChat.addChild(new MockText("   "));
    hiddenChat.addChild(succeeded("read", "two.md"));
    const hiddenOutput = hiddenChat.render(100).map(stripAnsi);
    expect(hiddenOutput).toEqual([
      "",
      "  ▏● one.md → 1 line",
      "  ▏● two.md → 1 line",
    ]);
    const output = hiddenOutput.filter((line) => line.trim()).join("\n");
    expect(output).not.toContain("%");
    expect(output.match(/▏/g)).toHaveLength(2);
    expect(output).toContain("▏● one.md");
    expect(output).toContain("▏● two.md");
  });

  test("uses semantic foregrounds without any ordinary tool background", () => {
    const colors: Record<string, number> = {
      dim: 2,
      error: 31,
      muted: 90,
      toolOutput: 37,
      toolTitle: 36,
      warning: 33,
    };
    const semanticTheme = {
      bold: (text: string) => `\x1b[1m${text}\x1b[22m`,
      fg: (color: string, text: string) =>
        `\x1b[${colors[color] ?? 37}m${text}\x1b[0m`,
      bg: vi.fn((_color: string, text: string) => text),
    };
    for (const handler of sessionHandlers) {
      handler({}, { ui: { theme: semanticTheme, setToolsExpanded() {} } });
    }

    const pendingChat = new MockContainer();
    pendingChat.addChild(new MockToolExecutionComponent("read", "pending.md"));
    expect(pendingChat.render(100).join("\n")).toContain("\x1b[33m…");

    const successChat = new MockContainer();
    successChat.addChild(succeeded("read", "done.md"));
    const successLine = successChat.render(100).join("\n");
    expect(successLine).toContain("\x1b[37m→ 1 line");
    // The anchor is the row's bold token, exactly like bash's `$` prompt.
    expect(successLine).toContain("\x1b[90m\x1b[1m●\x1b[22m");

    const bashChat = new MockContainer();
    bashChat.addChild(succeeded("bash", "npm test"));
    const bashLine = bashChat.render(100).join("\n");
    expect(bashLine).toContain("\x1b[90m\x1b[1m$\x1b[22m");

    const errorChat = new MockContainer();
    const failed = new MockToolExecutionComponent("read", "broken.md");
    failed.updateResult({ isError: true, output: "clear failure" });
    errorChat.addChild(failed);
    expect(errorChat.render(100).join("\n")).toContain("\x1b[31mclear failure");
    expect(semanticTheme.bg).not.toHaveBeenCalled();
  });

  test("uses exactly one two-column inset for singleton and grouped rows", () => {
    const singleton = new MockContainer();
    singleton.addChild(succeeded("read", "one.md"));
    const singletonLine = singleton
      .render(80)
      .map(stripAnsi)
      .find((line) => line.includes("▏"));
    expect(singletonLine).toMatch(/^  ▏● one\.md/);

    const grouped = new MockContainer();
    grouped.addChild(succeeded("read", "one.md"));
    grouped.addChild(succeeded("read", "two.md"));
    const lines = grouped.render(80).map(stripAnsi);
    expect(lines.some((line) => line.includes("▏  read"))).toBe(false);
    expect(lines.find((line) => line.includes("one.md"))).toMatch(
      /^  ▏● one\.md/,
    );
    expect(lines.find((line) => line.includes("two.md"))).toMatch(
      /^  ▏● two\.md/,
    );
  });

  test("keeps the inset idempotent across duplicate installs", () => {
    install();
    const chat = new MockContainer();
    chat.addChild(succeeded("read", "one.md"));
    const line = chat
      .render(80)
      .map(stripAnsi)
      .find((candidate) => candidate.includes("▏●"));
    expect(line).toMatch(/^  ▏●/);
    expect(line).not.toMatch(/^    ▏●/);
  });

  test("renders a settled chain as an unboxed plan with numbered steps", () => {
    const chat = new MockContainer();
    const row = new MockToolExecutionComponent("subagent", "delegation");
    row.args = {
      chain: [
        { agent: "reviewer", profile: "fast", task: "Analyze the change." },
        { agent: "tester", task: "Use {previous} and validate it." },
      ],
    };
    row.updateResult({ isError: false, output: "child result" });
    chat.addChild(row);

    const lines = chat
      .render(100)
      .map(stripAnsi)
      .filter((line) => line.trim());
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^  ▏🏭 chain \(2 steps\) \[user level\]/);
    expect(lines[0]).not.toContain("subagents:");
    expect(lines[0]).toContain("→ done");
    expect(lines[1]).toBe("  ▏👻 1. [fast][reviewer] Analyze the change.");
    expect(lines[2]).toBe("  ▏👻 2. [tester] Use and validate it.");
    expect(lines.join("\n")).not.toContain("▌");
    expect(lines.join("\n")).not.toContain("view subagents");
  });

  test("renders parallel tasks without step numbers and caps at three plus a count", () => {
    const chat = new MockContainer();
    const row = new MockToolExecutionComponent("subagent", "delegation");
    row.args = {
      tasks: [
        { agent: "alpha", task: "First task." },
        { agent: "beta", task: "Second task." },
        { agent: "gamma", task: "Third task." },
        { agent: "delta", task: "Fourth task." },
      ],
    };
    row.updateResult({ isError: false, output: "child result" });
    chat.addChild(row);

    const lines = chat
      .render(100)
      .map(stripAnsi)
      .filter((line) => line.trim());
    expect(lines).toHaveLength(5);
    expect(lines[0]).toContain("▏🏭 parallel (4 tasks) [user level]");
    expect(lines[0]).not.toContain("subagents:");
    expect(lines[0]).toContain("→ done");
    expect(lines[1]).toBe("  ▏👻 [alpha] First task.");
    expect(lines[3]).toBe("  ▏👻 [gamma] Third task.");
    expect(lines[4]).toBe("        ... +1 more");
  });

  test("hides a profile badge when a parallel task overrides its model", () => {
    const chat = new MockContainer();
    const row = new MockToolExecutionComponent("subagent", "delegation");
    row.args = {
      tasks: [
        {
          agent: "alpha",
          profile: "fast",
          model: "provider/model",
          task: "First task.",
        },
        { agent: "beta", profile: "thorough", task: "Second task." },
      ],
    };
    row.updateResult({ isError: false, output: "child result" });
    chat.addChild(row);

    const lines = chat
      .render(100)
      .map(stripAnsi)
      .filter((line) => line.trim());
    expect(lines[1]).toBe("  ▏👻 [alpha] First task.");
    expect(lines[2]).toBe("  ▏👻 [thorough][beta] Second task.");
  });

  test("renders a single subagent as a one-line tool row", () => {
    const chat = new MockContainer();
    const row = new MockToolExecutionComponent("subagent", "delegation");
    row.args = { agent: "reviewer", task: "Inspect the renderer." };
    row.updateResult({ isError: false, output: "child result" });
    chat.addChild(row);

    const lines = chat
      .render(100)
      .map(stripAnsi)
      .filter((line) => line.trim());
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("▏👻 [reviewer] Inspect the renderer.");
    expect(lines[0]).toContain("→ done");
  });

  test("shows agent emojis scraped from the native plan component", () => {
    const chat = new MockContainer();
    const row = new MockToolExecutionComponent("subagent", "delegation");
    row.args = {
      chain: [
        { agent: "reviewer", profile: "fast", task: "Analyze the change." },
        { agent: "tester", task: "Validate it." },
      ],
    };
    row.updateResult({ isError: false, output: "child result" });
    // Assign after updateResult: the mock rebuilds its call component there.
    row.callRendererComponent = new MockText(
      "subagent chain (2 steps) [user]\n" +
        "  1. 🏃 reviewer [fast] Analyze the change.\n" +
        "  2. 🐝 tester [deep-thinker] Use  and validate it.",
    );
    chat.addChild(row);

    const lines = chat
      .render(100)
      .map(stripAnsi)
      .filter((line) => line.trim());
    expect(lines[1]).toBe("  ▏🏃 1. [fast][reviewer] Analyze the change.");
    expect(lines[2]).toBe("  ▏🐝 2. [tester] Validate it.");
  });

  test("shows single-call emoji and profile badges in emoji-profile-name order", () => {
    const chat = new MockContainer();
    const row = new MockToolExecutionComponent("subagent", "delegation");
    row.args = { agent: "c3po", profile: "coder", task: "Implement the fix." };
    row.updateResult({ isError: false, output: "child result" });
    row.callRendererComponent = new MockText(
      "subagent 🤖 c3po [user]\n  Implement the fix.",
    );
    chat.addChild(row);

    const lines = chat
      .render(100)
      .map(stripAnsi)
      .filter((line) => line.trim());
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("▏🤖 [coder][c3po] Implement the fix.");
  });

  test.each([
    {
      action: undefined,
      profile: undefined,
      model: undefined,
      identity: "👻 [lucien]",
    },
    {
      action: "run",
      profile: "coder",
      model: undefined,
      identity: "👻 [coder][lucien]",
    },
    {
      action: "interactive",
      profile: "coder",
      model: undefined,
      identity: "👾 [coder][lucien]",
    },
    {
      action: "interactive",
      profile: "coder",
      model: "provider/model",
      identity: "👾 [lucien]",
    },
  ])(
    "defaults plain-named single calls to $identity ($action)",
    ({ action, profile, model, identity }) => {
      const chat = new MockContainer();
      const row = new MockToolExecutionComponent("subagent", "delegation");
      row.args = {
        action,
        agent: "lucien",
        profile,
        model,
        task: "Consolidate the notes",
      };
      row.updateResult({ isError: false, output: "child result" });
      row.callRendererComponent = new MockText(
        "subagent lucien [user]\n  Consolidate the notes",
      );
      chat.addChild(row);

      const lines = chat
        .render(100)
        .map(stripAnsi)
        .filter((line) => line.trim());
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(
        `▏${identity.split(" ")[0]} ${identity.slice(identity.indexOf(" ") + 1)} Consolidate the notes`,
      );
      expect(lines[0]).not.toContain("[ ");
    },
  );
  test.each([
    [
      "omitted action and empty model",
      { profile: "coder", model: "" },
      "lucien",
      "👻 [coder][lucien]",
    ],
    [
      "interactive and whitespace model",
      { action: "interactive", profile: " coder ", model: " \t " },
      "lucien",
      "👾 [coder][lucien]",
    ],
    [
      "run and blank model with an assigned emoji",
      { action: "run", profile: "quick", model: "" },
      "🧪 lucien",
      "🧪 [quick][lucien]",
    ],
  ] as const)(
    "keeps the launch profile in a collapsed plan with %s",
    (_case, options, name, identity) => {
      const chat = new MockContainer();
      const row = new MockToolExecutionComponent("subagent", "delegation");
      row.args = { agent: "lucien", task: "Inspect it.", ...options };
      row.updateResult({ isError: false, output: "child result" });
      row.callRendererComponent = new MockText(
        `subagent ${name} [user]\n  Inspect it.`,
      );
      chat.addChild(row);

      expect(renderPlain(chat)).toBe(
        `  ▏${identity.split(" ")[0]} ${identity.slice(identity.indexOf(" ") + 1)} Inspect it. → done`,
      );
    },
  );
  test.each([
    ["empty", "", "lucien [coder] [user]"],
    ["whitespace-only", " \t ", "lucien [user]"],
  ])(
    "keeps the interactive fallback independent of profile and model when the model is %s",
    (_case, model, heading) => {
      const chat = new MockContainer();
      const row = new MockToolExecutionComponent("subagent", "delegation");
      row.args = {
        action: "interactive",
        agent: "lucien",
        profile: "coder",
        model,
        task: "",
      };
      row.updateResult({ isError: false, output: "worker launched" });
      row.callRendererComponent = new MockText(`subagent ${heading}\n  ...`);
      chat.addChild(row);

      expect(renderPlain(chat)).toBe(`  ▏  subagent 👾 ${heading} · ...`);
    },
  );
  test("uses per-task defaults in an interactive batch without replacing assigned emojis", () => {
    const chat = new MockContainer();
    const row = new MockToolExecutionComponent("subagent", "delegation");
    row.args = {
      action: "interactive",
      tasks: [
        { agent: "reviewer", task: "Review it." },
        { agent: "builder", profile: "coder", task: "Build it." },
        { agent: "tester", profile: "coder", task: "Test it." },
      ],
    };
    row.updateResult({ isError: false, output: "workers launched" });
    row.callRendererComponent = new MockText(
      "subagent parallel (3 tasks) [user]\n" +
        "  reviewer Review it.\n" +
        "  builder [coder] Build it.\n" +
        "  🧪 tester [coder] Test it.",
    );
    chat.addChild(row);

    const lines = renderRawLines(chat).filter((line) => line.trim());
    expect(lines.slice(1)).toEqual([
      "  ▏👾 [reviewer] Review it.",
      "  ▏👾 [coder][builder] Build it.",
      "  ▏🧪 [coder][tester] Test it.",
    ]);
  });

  test.each(["list", "status", "send", "wait", "stop", "resume"])(
    "defaults generic interactive %s calls to 👾",
    (action) => {
      const chat = new MockContainer();
      const row = new MockToolExecutionComponent("subagent", "control");
      row.args = { action, handle: "worker-1" };
      row.updateResult({ isError: false, output: "worker control result" });
      row.callRendererComponent = new MockText("subagent ... [user]\n  ...");
      chat.addChild(row);

      const output = renderPlain(chat);
      expect(output).toBe("  ▏  subagent 👾 ... [user] · ...");
    },
  );
  test.each([
    {
      args: { action: "interactive", agent: "réviseur" },
      heading: "réviseur [user]",
      label: "👾 réviseur [user]",
    },
    {
      args: { action: "interactive", agent: "réviseur", profile: "coder" },
      heading: "réviseur [coder] [user]",
      label: "👾 réviseur [coder] [user]",
    },
    {
      args: {
        action: "interactive",
        agent: "réviseur",
        profile: "coder",
        model: "provider/model",
      },
      heading: "réviseur [user]",
      label: "👾 réviseur [user]",
    },
    {
      args: { action: "interactive", agent: "🧪 réviseur" },
      heading: "🧪 réviseur [user]",
      label: "👾 🧪 réviseur [user]",
    },
    {
      args: { action: "list" },
      heading: "• workers [user]",
      label: "👾 • workers [user]",
    },
  ])(
    "uses the fallback default without an assigned emoji: $heading",
    ({ args, heading, label }) => {
      const chat = new MockContainer();
      const row = new MockToolExecutionComponent("subagent", "fallback-name");
      row.args = args;
      row.updateResult({ isError: false, output: "worker result" });
      row.callRendererComponent = new MockText(
        `subagent ${heading}\n  Working`,
      );
      chat.addChild(row);

      expect(renderPlain(chat)).toBe(`  ▏  subagent ${label} · Working`);
    },
  );

  test("keeps the assigned emoji when a launch falls back to generic rendering", () => {
    const chat = new MockContainer();
    const row = new MockToolExecutionComponent("subagent", "future");
    row.args = { action: "interactive", agent: "tester" };
    row.updateResult({ isError: false, output: "worker result" });
    row.callRendererComponent = new MockText("subagent 🧪 tester [user]");
    chat.addChild(row);

    expect(renderPlain(chat)).toContain("▏  subagent 🧪 tester [user]");
    expect(renderPlain(chat)).not.toContain("🤖");
  });

  test("keeps a live subagent plan in its warning state", () => {
    const chat = new MockContainer();
    const row = new MockToolExecutionComponent("subagent", "streaming");
    row.args = { agent: "reviewer", task: "Inspect the live result." };
    row.updateResult({ isError: false, output: "partial child output" }, true);
    chat.addChild(row);

    const output = renderPlain(chat);
    expect(output).toContain("▏👻 [reviewer] Inspect the live result.");
    expect(output).toMatch(/Inspect the live result\. …$/);
    expect(output).not.toContain("→");
    expect(output).not.toContain("→ done");
    expect(output).not.toContain("partial child output");
  });

  test("shows a warning for a subagent without a result and with an image component", () => {
    const chat = new MockContainer();
    const row = new MockToolExecutionComponent("subagent", "image-only");
    row.args = { agent: "reviewer", task: "Inspect the image result." };
    row.isPartial = false;
    row.imageComponents.push(new MockText("image"));
    chat.addChild(row);

    const output = renderPlain(chat);
    expect(output).toContain("▏👻 [reviewer] Inspect the image result.");
    expect(output).toContain("…");
    expect(output).not.toContain("→ done");
  });

  test("shows live subagent progress from partial result details", () => {
    const chat = new MockContainer();
    const row = new MockToolExecutionComponent("subagent", "streaming");
    row.args = { agent: "reviewer", task: "Inspect the live result." };
    row.updateResult(
      {
        isError: false,
        output: "partial child output",
        details: {
          results: [
            {
              agent: "reviewer",
              usage: { turns: 1 },
              model: "instacart-openai/gpt-5.6-luna",
            },
          ],
        },
      },
      true,
    );
    chat.addChild(row);

    const output = renderPlain(chat);
    expect(output).toContain(
      "▏👻 [reviewer] Inspect the live result. → 1 turn · instacart-openai/gpt-5.6-luna",
    );
    expect(output).not.toContain("→ done");
  });

  test("shows settled subagent turns and model instead of a bare done", () => {
    const chat = new MockContainer();
    const row = new MockToolExecutionComponent("subagent", "delegation");
    row.args = { agent: "reviewer", task: "Inspect the renderer." };
    row.updateResult({
      isError: false,
      output: "child result",
      details: {
        results: [
          {
            agent: "reviewer",
            usage: { turns: 3 },
            requestedModel: "instacart-openai/gpt-5.6-luna",
          },
        ],
      },
    });
    chat.addChild(row);

    const output = renderPlain(chat);
    expect(output).toContain("→ 3 turns · instacart-openai/gpt-5.6-luna");
    expect(output).not.toContain("→ done");
  });

  test("aggregates turns across parallel tasks and omits differing models", () => {
    const chat = new MockContainer();
    const row = new MockToolExecutionComponent("subagent", "delegation");
    row.args = {
      tasks: [
        { agent: "alpha", task: "First task." },
        { agent: "beta", task: "Second task." },
      ],
    };
    row.updateResult({
      isError: false,
      output: "child result",
      details: {
        results: [
          { agent: "alpha", usage: { turns: 2 }, model: "openai/gpt-a" },
          { agent: "beta", usage: { turns: 3 }, model: "openai/gpt-b" },
        ],
      },
    });
    chat.addChild(row);

    const output = renderPlain(chat);
    expect(output).toContain("→ 5 turns");
    expect(output).not.toContain("gpt-a");
    expect(output).not.toContain("gpt-b");
  });

  test("keeps adjacent subagents out of ordinary grouping", () => {
    const chat = new MockContainer();
    for (const agent of ["reviewer", "tester"]) {
      const row = new MockToolExecutionComponent("subagent", agent);
      row.args = { agent, task: `${agent} task.` };
      chat.addChild(row);
    }

    const output = renderPlain(chat);
    expect(output.match(/▏👻 \[/g)).toHaveLength(2);
    expect(output).not.toContain("▌");
  });

  test("falls back to generic rendering for malformed or narrow subagents", () => {
    const malformedChat = new MockContainer();
    const malformed = new MockToolExecutionComponent("subagent", "broken");
    malformed.args = { tasks: [{ task: 42 }] };
    malformedChat.addChild(malformed);
    const malformedOutput = renderPlain(malformedChat);
    expect(malformedOutput).toContain("▏  subagent");
    expect(malformedOutput).not.toContain("parallel");
    expect(malformedOutput).not.toContain("chain");
    expect(malformedOutput).not.toContain("▌");

    const restoredChat = new MockContainer();
    const restored = new MockToolExecutionComponent("subagent", "restored");
    restored.updateResult({ isError: false, output: "child result" });
    restored.callRendererComponent = new MockText("subagent ... [user]");
    // Saved tool calls can contain null despite the live component's record type.
    Object.assign(restored, { args: null });
    restoredChat.addChild(restored);
    expect(renderPlain(restoredChat)).toBe("  ▏  subagent 👻 ... [user]");

    const narrowChat = new MockContainer();
    const narrow = new MockToolExecutionComponent("subagent", "x");
    narrow.args = {
      chain: [
        { agent: "reviewer", profile: "fast", task: "Analyze the change." },
        { agent: "tester", task: "Use {previous} and validate it." },
      ],
    };
    narrowChat.addChild(narrow);

    // The two-column inset leaves 11 columns at 15 and 12 at 16.
    const genericLines = narrowChat.render(15).map(stripAnsi);
    expect(genericLines).toHaveLength(2);
    expect(genericLines[1]).toContain("subag");
    expect(genericLines.join("\n")).not.toContain("1.");
    expect(genericLines.some((line) => line.includes("▏"))).toBe(true);
    expect(genericLines.join("\n")).not.toContain("▌");
    expect(genericLines.every((line) => line.length <= 15)).toBe(true);

    const planLines = narrowChat.render(16).map(stripAnsi);
    expect(planLines).toHaveLength(4);
    expect(planLines[2]?.length).toBeLessThanOrEqual(16);
    expect(planLines[3]?.length).toBeLessThanOrEqual(16);
    expect(planLines.some((line) => line.includes("▏"))).toBe(true);
    expect(planLines.join("\n")).not.toContain("▌");
    expect(planLines.every((line) => line.length <= 16)).toBe(true);
  });

  test("keeps subagent errors clear and restores native details on expansion", () => {
    const chat = new MockContainer();
    const row = new MockToolExecutionComponent("subagent", "failed");
    row.args = { agent: "reviewer", task: "Review the failure." };
    row.updateResult({ isError: true, output: "child failed badly" });
    chat.addChild(row);

    const collapsed = renderPlain(chat);
    expect(collapsed).toContain("Review the failure.");
    expect(collapsed).toContain("→ child failed badly");

    row.setExpanded(true);
    const expanded = renderPlain(chat);
    expect(expanded).toContain("FULL child failed badly");
  });

  test("renders a failed subagent plan's text in error under a muted rail", () => {
    const taggingTheme = {
      bold: (text: string) => text,
      fg: (color: string, text: string) => `<${color}>${text}</${color}>`,
      bg: (_color: string, text: string) => text,
    };
    try {
      for (const handler of sessionHandlers) {
        handler({}, { ui: { theme: taggingTheme, setToolsExpanded() {} } });
      }
      const chat = new MockContainer();
      const row = new MockToolExecutionComponent("subagent", "failed");
      row.args = {
        chain: [
          { agent: "reviewer", task: "Analyze the change." },
          { agent: "tester", task: "Validate it." },
        ],
      };
      row.updateResult({ isError: true, output: "boom" });
      chat.addChild(row);

      const lines = chat.render(100).filter((line) => line.trim().length > 0);
      expect(lines.length).toBeGreaterThan(1);
      // The rail keeps its muted weight on failed rows, like every other
      // tool-call rail; the plan text turns error.
      const [headline, ...steps] = lines;
      expect(headline).toContain("<muted>▏</muted>");
      const headlineColors = new Set(
        [...headline!.matchAll(/<(\w+)>/g)].map((match) => match[1]),
      );
      expect([...headlineColors]).toEqual(["muted", "error"]);
      for (const line of steps) {
        const colors = new Set(
          [...line.matchAll(/<(\w+)>/g)].map((match) => match[1]),
        );
        expect([...colors]).toEqual(["muted", "error"]);
        expect(line).toContain("<error>👻</error>");
      }
    } finally {
      for (const handler of sessionHandlers) {
        handler({}, { ui: { theme, setToolsExpanded() {} } });
      }
    }
  });

  test("fails open when a future tool row omits required state fields", () => {
    const chat = new MockContainer();
    const row = succeeded("read", "future.md");
    delete (row as { isPartial?: boolean }).isPartial;
    chat.addChild(row);
    expect(renderPlain(chat)).not.toContain("%");
    expect(renderPlain(chat)).toContain("result:future.md");
  });

  test("keeps presentation and grouping active until the final owner shuts down", () => {
    for (const handler of shutdownHandlers.splice(0)) handler();
    sessionHandlers.length = 0;
    install();
    install();
    const [firstShutdown, finalShutdown] = shutdownHandlers.splice(0);
    const chat = new MockContainer();
    chat.addChild(succeeded("read", "one.md"));
    chat.addChild(succeeded("read", "two.md"));

    const rawLines = () => chat.render(100).map(stripAnsi);
    const groupedLines = rawLines();
    expect(groupedLines.filter((line) => line === "")).toHaveLength(1);
    expect(groupedLines.join("\n")).toContain("▏");

    firstShutdown!();
    expect(rawLines()).toEqual(groupedLines);
    firstShutdown!();
    expect(rawLines()).toEqual(groupedLines);
    expect(renderPlain(chat)).not.toContain("▏  read");
    expect(renderPlain(chat).match(/▏/g)).toHaveLength(2);

    finalShutdown!();
    const nativeLines = rawLines();
    expect(nativeLines).not.toEqual(groupedLines);
    expect(nativeLines.join("\n")).not.toContain("▏");
    expect(nativeLines.join("\n")).not.toContain("%");
    expect(nativeLines.join("\n")).toContain("result:one.md");
    expect(nativeLines.join("\n")).toContain("result:two.md");
  });

  test("restores mixed-tool full blocks when tools are expanded", () => {
    const chat = new MockContainer();
    const first = succeeded("read", "one.md");
    const second = succeeded("write", "two.md");
    chat.addChild(first);
    chat.addChild(second);

    expect(renderPlain(chat).match(/▏/g)).toHaveLength(2);
    first.setExpanded(true);
    second.setExpanded(true);

    const output = renderPlain(chat);
    expect(output).not.toContain("%");
    expect(output).toContain("result:one.md");
    expect(output).toContain("result:two.md");
  });
});
