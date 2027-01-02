import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { ExtensionHealth, ExtensionHealthMap } from "../src/index.ts";

const stripAnsi = (text: string) =>
  text.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "");

const localExtensionFixture = vi.hoisted(() => ({
  filenames: [] as string[],
}));

vi.mock("node:fs", () => ({
  existsSync: () => true,
  readdirSync: () =>
    localExtensionFixture.filenames.map((name) => ({
      name,
      isDirectory: () => false,
    })),
}));

vi.mock("@earendil-works/pi-coding-agent", () => ({
  VERSION: "0.80.6",
  getAgentDir: () => "/tmp/pi-agent",
}));
vi.mock("@earendil-works/pi-tui", () => ({
  rgbColor: (r: number, g: number, b: number) => ({ r, g, b }),
  foregroundAnsi(color: { r: number; g: number; b: number }) {
    return `\x1B[38;2;${color.r};${color.g};${color.b}m`;
  },
  backgroundAnsi(color: { r: number; g: number; b: number }) {
    return `\x1B[48;2;${color.r};${color.g};${color.b}m`;
  },
  isAppleTerminalSession: () => false,
  Spacer: class Spacer {
    constructor(private readonly height = 1) {}
    invalidate() {}
    render() {
      return Array.from({ length: this.height }, () => "");
    }
  },
  truncateToWidth(text: string, width: number, suffix = "") {
    // Mirror the real implementation, which measures visible width so ANSI
    // escapes never count toward the clipping budget.
    const visible = text.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "");
    if (visible.length <= width) return text;
    const clippedSuffix = suffix.slice(0, Math.max(0, width));
    return (
      text.slice(0, Math.max(0, width - clippedSuffix.length)) + clippedSuffix
    );
  },
  visibleWidth(text: string) {
    return text.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "").length;
  },
  wrapTextWithAnsi(text: string, width: number) {
    if (width <= 0) return [""];
    const lines: string[] = [];
    for (let offset = 0; offset < text.length; offset += width) {
      lines.push(text.slice(offset, offset + width));
    }
    return lines.length > 0 ? lines : [""];
  },
}));

const {
  default: welcomeScreen,
  assessHealthSeverity,
  collectExtensionHealth,
  compareVersions,
  describeHealthIssue,
  fetchNpmLatestVersion,
  findSectionToggles,
  findUndeclaredImports,
  normalizeExtensionName,
  parseWelcomeResources,
  rangeBlocksMajor,
  renderCenteredWelcome,
} = await import("../src/index.ts");
const { Spacer } = await import("@earendil-works/pi-tui");

const plainTheme = {
  bold: (text: string) => text,
  fg: (_color: string, text: string) => text,
  getColorMode: () => "truecolor" as const,
};

function emptyComponent() {
  return {
    invalidate() {},
    render() {
      return [];
    },
  };
}

function sectionRows(
  lines: string[],
  title: string,
  nextTitle: string,
): string[] {
  const start = lines.findIndex((line) => line.includes(`[${title}]`));
  const next = lines.findIndex(
    (line, index) => index > start && line.includes(`[${nextTitle}]`),
  );
  const end = next === -1 ? lines.length : next;
  return lines.slice(start + 1, end).filter((line) => line.trim());
}

function bulletRows(lines: string[]): string[] {
  return lines.filter((line) => line.includes("•"));
}

const originalOffline = process.env.PI_OFFLINE;

beforeEach(() => {
  process.env.PI_OFFLINE = "1";
  localExtensionFixture.filenames = [];
});

afterEach(() => {
  if (originalOffline === undefined) delete process.env.PI_OFFLINE;
  else process.env.PI_OFFLINE = originalOffline;
});

describe("welcome resource formatting", () => {
  test("uses only requested Pi sections and converts lists to names", () => {
    const resources = parseWelcomeResources(
      `
\x1b[33m[Context]\x1b[0m
  ~/.pi/agent/AGENTS.md, AGENTS.md
[Skills]
  artifactor, research,
  librarian
[Prompts]
  /implement, /review
[Extensions]
  @scope/package:src/index.ts, /tmp/custom-footer.ts, subagent/index.ts,
  @scope/package:src/extra.ts, pi-web-access
[Themes]
  dracula
[Extension issues]
  ignored warning
`,
      new Set(["custom-footer", "subagent"]),
    );

    expect(resources).toEqual({
      context: ["~/.pi/agent/AGENTS.md", "AGENTS.md"],
      skills: ["artifactor", "research", "librarian"],
      prompts: ["/implement", "/review"],
      extensions: [
        "custom-footer",
        "subagent/index.ts",
        "pi-web-access",
        "@scope/package",
      ],
      projectContext: ["AGENTS.md"],
      projectSkills: [],
      projectPrompts: [],
      packageExtensions: ["pi-web-access", "@scope/package"],
      sourceExtensions: [],
    });
  });

  test("flags project-scope prompts from the expanded Prompts listing", () => {
    const resources = parseWelcomeResources(
      `[Prompts]\n  /implement, /review, /bundled`,
      new Set(),
      undefined,
      undefined,
      [
        "[Prompts]",
        "  project",
        "    npm:@scope/prompt-pack",
        "      /bundled",
        "    /implement",
        "  user",
        "    /review",
      ].join("\n"),
    );

    expect(resources.projectPrompts).toEqual(["/implement"]);
  });

  test("classifies cwd-relative context files as project scope", () => {
    const resources = parseWelcomeResources(
      `[Context]\n  AGENTS.md, ~/.pi/agent/AGENTS.md, .pi/rules.md, /etc/AGENTS.md`,
    );

    expect(resources.projectContext).toEqual(["AGENTS.md", ".pi/rules.md"]);
  });

  test("flags project-scope skills from the expanded Skills listing", () => {
    const resources = parseWelcomeResources(
      `[Skills]\n  artifactor, research, librarian`,
      new Set(),
      undefined,
      [
        "[Skills]",
        "  project",
        "    /repo/.pi/skills/artifactor/SKILL.md",
        "    /repo/.pi/skills/research/SKILL.md",
        "  user",
        "    ~/.pi/agent/skills/librarian/SKILL.md",
      ].join("\n"),
    );

    expect(resources.projectSkills).toEqual(["artifactor", "research"]);
  });

  test("skips package-provided skills in the expanded project group", () => {
    const resources = parseWelcomeResources(
      `[Skills]\n  artifactor, bundled`,
      new Set(),
      undefined,
      [
        "[Skills]",
        "  project",
        "    npm:@scope/skill-pack",
        "      bundled/SKILL.md",
        "    /repo/.pi/skills/artifactor/SKILL.md",
      ].join("\n"),
    );

    expect(resources.projectSkills).toEqual(["artifactor"]);
  });

  test("normalizes local and package extension labels without hiding index paths", () => {
    expect(normalizeExtensionName("custom-footer.ts")).toBe("custom-footer");
    expect(normalizeExtensionName("subagent/index.ts")).toBe(
      "subagent/index.ts",
    );
    expect(
      normalizeExtensionName(
        "C:\\Users\\kg\\.pi\\agent\\extensions\\welcome-screen.ts",
      ),
    ).toBe("welcome-screen");
    expect(normalizeExtensionName("/tmp/pi-welcome-screen/src/index.ts")).toBe(
      "/tmp/pi-welcome-screen/src/index.ts",
    );
    expect(normalizeExtensionName("@ff-labs/pi-fff:src/index.ts")).toBe(
      "@ff-labs/pi-fff",
    );
    expect(
      normalizeExtensionName("pi-web-access:extensions/web-search.ts"),
    ).toBe("pi-web-access");
  });

  test("shows package extension filenames and abbreviates pinned git revisions", () => {
    const resources = parseWelcomeResources(
      `[Extensions]\n  unified-edit`,
      new Set(),
      [
        "[Extensions]",
        "  user",
        "    git:github.com/mitsuhiko/agent-stuff@c77d49797ad3fb78888e5b002ae606a93777c6b1",
        "      extensions/unified-edit.ts",
      ].join("\n"),
    );

    expect(resources.packageExtensions).toEqual([
      "github.com/mitsuhiko/agent-stuff unified-edit.ts @c77d49",
    ]);
    expect(resources.extensions.join("\n")).not.toContain(
      "c77d49797ad3fb78888e5b002ae606a93777c6b1",
    );
  });

  test("keeps all package extension filenames in expanded order", () => {
    const resources = parseWelcomeResources(
      `[Extensions]\n  zeta, alpha`,
      new Set(),
      [
        "[Extensions]",
        "  user",
        "    git:github.com/example/extensions",
        "      extensions/zeta.ts",
        "      extensions/alpha.ts",
      ].join("\n"),
    );

    expect(resources.packageExtensions).toEqual([
      "github.com/example/extensions zeta.ts alpha.ts",
    ]);
  });

  test("uses expanded provenance to separate local, package, and source extensions", () => {
    const sourcePath = "~/dev/pi-kaush/extensions/pi-double-paste/src";
    const resources = parseWelcomeResources(
      `[Extensions]\n  mitsupi, src, @ff-labs/pi-fff`,
      new Set(["mitsupi"]),
      [
        "[Extensions]",
        "  user",
        "    ~/.pi/agent/extensions/mitsupi",
        "    npm:@ff-labs/pi-fff",
        "      src",
        `    ${sourcePath}`,
      ].join("\n"),
    );

    expect(resources.extensions).toEqual([
      "mitsupi",
      "@ff-labs/pi-fff",
      sourcePath,
    ]);
    expect(resources.packageExtensions).toEqual(["@ff-labs/pi-fff"]);
    expect(resources.sourceExtensions).toEqual([sourcePath]);

    const rendered = renderCenteredWelcome(
      resources,
      plainTheme as never,
      80,
    ).join("\n");
    expect(rendered).toContain("Local");
    expect(rendered).toContain("Packages");
    expect(rendered).toContain("Source paths");
    expect(rendered).toContain(sourcePath);
    expect(rendered).not.toMatch(/• src\s*$/m);
  });

  test("refreshes local extension names between resource captures", () => {
    localExtensionFixture.filenames = ["alpha.ts"];
    const alphaResources = parseWelcomeResources(`[Extensions]\n  alpha`);

    expect(alphaResources.extensions).toEqual(["alpha"]);
    expect(alphaResources.packageExtensions).toEqual([]);

    localExtensionFixture.filenames = ["beta.ts"];
    const betaResources = parseWelcomeResources(`[Extensions]\n  beta`);

    expect(betaResources.extensions).toEqual(["beta"]);
    expect(betaResources.packageExtensions).toEqual([]);
  });
  test("keeps context files in load order and renders one item per row", () => {
    const loadOrder = [
      "zeta/AGENTS.md",
      "alpha/AGENTS.md",
      "middle/AGENTS.md",
      "project/AGENTS.md",
      "feature/AGENTS.md",
      "local/AGENTS.md",
      "nested/AGENTS.md",
    ];
    const resources = parseWelcomeResources(
      `[Context]\n  ${loadOrder.join(", ")}`,
    );
    expect(resources.context).toEqual(loadOrder);

    const rendered = renderCenteredWelcome(resources, plainTheme as never, 80);
    const contextRows = sectionRows(rendered, "Context", "Skills");
    expect(contextRows).toHaveLength(loadOrder.length);
    expect(
      contextRows.every((row) => (row.match(/•/g)?.length ?? 0) === 1),
    ).toBe(true);
    expect(
      contextRows.map((row) => row.slice(row.indexOf("•") + 1).trim()),
    ).toEqual(loadOrder);
  });

  test("uses two columns for long labels and safely truncates exceptional ones", () => {
    const labels = Array.from(
      { length: 14 },
      (_, index) => `item-${index + 1}`,
    );
    labels[3] = "audit-kb-for-consistency";
    const resources = {
      context: [],
      skills: labels,
      prompts: [],
      extensions: Array.from(
        { length: 14 },
        (_, index) => `extension-${index + 1}`,
      ),
    };

    const wide = renderCenteredWelcome(resources, plainTheme as never, 80);
    const skillRows = sectionRows(wide, "Skills", "Extensions");
    const extensionRows = bulletRows(
      sectionRows(wide, "Extensions", "missing"),
    );
    expect(skillRows).toHaveLength(7);
    expect(extensionRows).toHaveLength(7);
    expect(skillRows.every((row) => (row.match(/•/g)?.length ?? 0) <= 2)).toBe(
      true,
    );
    expect(
      extensionRows.every((row) => (row.match(/•/g)?.length ?? 0) <= 2),
    ).toBe(true);
    expect(skillRows.join("\n")).toContain("audit-kb-for-consistency");
    expect(skillRows.join("\n")).not.toContain("…");

    const exceptional = { ...resources, skills: [...labels] };
    exceptional.skills[3] = "exceptionally-long-label-".repeat(3);
    const truncated = renderCenteredWelcome(
      exceptional,
      plainTheme as never,
      104,
    );
    expect(sectionRows(truncated, "Skills", "Extensions").join("\n")).toContain(
      "…",
    );
  });

  test("centers an 80-column layout and remains within narrow terminals", () => {
    const resources = {
      context: ["AGENTS.md"],
      skills: ["artifactor", "research"],
      prompts: ["/implement"],
      extensions: ["welcome-screen"],
    };

    const wide = renderCenteredWelcome(resources, plainTheme as never, 80);
    const versionSummaryIndex = wide.findIndex((line) =>
      line.includes("v0.80.6"),
    );
    const lastLogoLineIndex = wide
      .map((line) => line.includes("█"))
      .lastIndexOf(true);
    expect(wide[versionSummaryIndex]?.trim()).toBe("v0.80.6");
    expect(wide[lastLogoLineIndex + 1]).toBe("");
    expect(versionSummaryIndex).toBe(lastLogoLineIndex + 2);
    expect(wide.every((line) => stripAnsi(line).length <= 78)).toBe(true);
    expect(wide.filter(Boolean).every((line) => line.startsWith("  "))).toBe(
      true,
    );
    expect(wide.join("\n")).not.toContain("[Themes]");
    expect(wide.join("\n")).not.toContain("[Version]");
    expect(wide.filter((line) => line.includes("█"))).toHaveLength(2);
    expect(wide.some((line) => line.includes("▀█"))).toBe(true);

    const narrow = renderCenteredWelcome(resources, plainTheme as never, 24);
    expect(narrow.every((line) => stripAnsi(line).length <= 22)).toBe(true);
    expect(narrow.filter(Boolean).every((line) => line.startsWith("  "))).toBe(
      true,
    );
  });

  test("shows the active theme name alongside the version", () => {
    const resources = {
      context: ["AGENTS.md"],
      skills: ["artifactor"],
      prompts: ["/implement"],
      extensions: ["welcome-screen"],
    };
    const namedTheme = { ...plainTheme, name: "cobalt2" };

    const named = renderCenteredWelcome(resources, namedTheme as never, 80);
    const versionIndex = named.findIndex((line) => line.includes("v0.80.6"));
    expect(named[versionIndex]?.trim()).toBe("v0.80.6 [cobalt2]");

    const unnamed = renderCenteredWelcome(resources, plainTheme as never, 80);
    expect(unnamed.some((line) => line.trim() === "v0.80.6")).toBe(true);
  });

  test("renders the layout notice beneath the version", () => {
    const lines = renderCenteredWelcome(
      undefined,
      plainTheme as never,
      80,
      "pi-welcome-screen: unrecognized Pi layout — using native panel",
    );
    const versionIndex = lines.findIndex((line) => line.includes("v0.80.6"));
    expect(lines[versionIndex + 1]?.trim()).toBe(
      "pi-welcome-screen: unrecognized Pi layout — using native panel",
    );
    expect(lines.every((line) => stripAnsi(line).length <= 80)).toBe(true);
  });

  test("uses one, two, or three equal-width grid columns as space allows", () => {
    const resources = {
      context: ["AGENTS.md"],
      skills: ["artifactor"],
      prompts: ["/implement"],
      extensions: [
        "welcome-screen",
        ...Array.from({ length: 11 }, (_, index) => `extension-${index + 1}`),
      ],
    };

    const stacked = renderCenteredWelcome(resources, plainTheme as never, 87);
    expect(
      stacked.findIndex((line) => line.includes("[Context]")),
    ).toBeGreaterThan(stacked.findIndex((line) => line.includes("v0.80.6")));

    const twoColumns = renderCenteredWelcome(
      resources,
      plainTheme as never,
      88,
    );
    expect(
      twoColumns
        .find((line) => line.includes("[Context]"))
        ?.indexOf("[Context]"),
    ).toBe(2);
    expect(
      twoColumns
        .find((line) => line.includes("[Extensions]"))
        ?.indexOf("[Extensions]"),
    ).toBe(46);

    const firstLogoRow = twoColumns.findIndex((line) => line.includes("█"));
    const versionRow = twoColumns.findIndex((line) => line.includes("v0.80.6"));
    const firstResourceRow = twoColumns.findIndex((line) =>
      line.includes("[Context]"),
    );
    expect(stripAnsi(twoColumns[firstLogoRow] ?? "").indexOf("▀")).toBe(42);
    expect(firstLogoRow).toBe(1);
    expect(firstResourceRow - versionRow - 1).toBe(firstLogoRow);
    expect(
      twoColumns.map((line) => line.includes("extension-11")).lastIndexOf(true),
    ).toBeGreaterThan(
      twoColumns.map((line) => line.includes("/implement")).lastIndexOf(true),
    );

    const threeColumns = renderCenteredWelcome(
      resources,
      plainTheme as never,
      132,
    );
    const threeColumnTopRow = threeColumns.find(
      (line) => line.includes("[Context]") && line.includes("[Extensions]"),
    );
    expect(threeColumnTopRow?.indexOf("[Context]")).toBe(46);
    expect(threeColumnTopRow?.indexOf("[Extensions]")).toBe(90);
    expect(
      threeColumns.every((line) => !/[\[•]/.test(stripAnsi(line).slice(0, 40))),
    ).toBe(true);
    const threeColumnFirstLogoRow = threeColumns.findIndex((line) =>
      line.includes("█"),
    );
    const threeColumnVersionRow = threeColumns.findIndex((line) =>
      line.includes("v0.80.6"),
    );
    expect(
      Math.abs(
        threeColumnFirstLogoRow -
          (threeColumns.length - threeColumnVersionRow - 1),
      ),
    ).toBeLessThanOrEqual(1);
    expect(threeColumns.every((line) => stripAnsi(line).length <= 130)).toBe(
      true,
    );
  });

  test("omits empty sections and their spacing in every layout", () => {
    const resources = {
      context: ["AGENTS.md"],
      skills: [],
      prompts: ["/implement"],
      extensions: ["local-tool"],
    };

    for (const width of [80, 88, 132]) {
      const lines = renderCenteredWelcome(
        resources,
        plainTheme as never,
        width,
      ).map(stripAnsi);
      expect(lines.some((line) => line.includes("[Skills]"))).toBe(false);
      expect(lines.some((line) => line.includes("(none)"))).toBe(false);
      const contextRow = lines.findIndex((line) => line.includes("[Context]"));
      const promptsRow = lines.findIndex((line) => line.includes("[Prompts]"));
      // Context heading, its item, one blank, then Prompts: no leftover gap.
      expect(promptsRow - contextRow).toBe(3);
    }
  });

  test("centers a one-line summary under the brand and wraps it when narrow", () => {
    const resources = {
      context: ["AGENTS.md"],
      skills: ["artifactor", "grilling"],
      prompts: [],
      extensions: Array.from({ length: 12 }, (_, i) => `extension-${i + 1}`),
    };
    const summary = "Context ✗ 1  ●  Skills ✗ 2  ●  Extensions ✗ 12";

    for (const width of [88, 160]) {
      const lines = renderCenteredWelcome(
        resources,
        plainTheme as never,
        width,
        undefined,
        undefined,
        { expanded: false },
      ).map(stripAnsi);
      expect(lines.some((line) => line.includes("•"))).toBe(false);
      expect(lines.some((line) => line.includes("Prompts"))).toBe(false);
      expect(lines.some((line) => line.includes("["))).toBe(false);

      const row = lines.findIndex((line) => line.includes(summary));
      const start = lines[row]?.indexOf(summary) ?? -1;
      // The summary and the logo share one center line.
      const logo = lines.find((line) => line.includes("▀")) ?? "";
      const logoCenter = logo.indexOf("▀") + 2;
      expect(
        Math.abs(logoCenter - (start + summary.length / 2)),
      ).toBeLessThanOrEqual(1.5);
      expect(lines.findIndex((line) => line.includes("▀"))).toBeLessThan(row);

      expect(findSectionToggles(lines)).toEqual([
        { section: "Context", row, start, end: start + 11 },
        { section: "Skills", row, start: start + 16, end: start + 26 },
        { section: "Extensions", row, start: start + 31, end: start + 46 },
      ]);
    }

    // Too narrow for one line: balanced rows (2×2, never 3+1) whose
    // separators share one column, centered as a block.
    const narrow = renderCenteredWelcome(
      { ...resources, prompts: ["/implement"] },
      plainTheme as never,
      60,
      undefined,
      undefined,
      { expanded: false },
    ).map(stripAnsi);
    const first = narrow.findIndex((line) => line.includes("Context ✗ 1"));
    expect(narrow.slice(first, first + 2).map((line) => line.trim())).toEqual([
      "Context ✗ 1  ●  Skills ✗ 2",
      "Prompts ✗ 1  ●  Extensions ✗ 12",
    ]);
    expect(narrow[first]?.indexOf("●")).toBe(narrow[first + 1]?.indexOf("●"));
    expect(narrow.every((line) => line.length <= 60)).toBe(true);
    expect(findSectionToggles(narrow).map(({ row }) => row - first)).toEqual([
      0, 0, 1, 1,
    ]);
  });

  test("opens a list below the summary", () => {
    const resources = {
      context: ["~/AGENTS.md", "AGENTS.md"],
      skills: ["artifactor"],
      prompts: ["/implement"],
      extensions: ["local-tool"],
    };
    const lines = renderCenteredWelcome(
      resources,
      plainTheme as never,
      100,
      undefined,
      undefined,
      { expanded: false, open: "Context" },
    ).map((line) => line.trim());
    const row = lines.findIndex((line) => line.startsWith("Context ✗ 2"));

    expect(lines.slice(row, row + 5)).toEqual([
      "Context ✗ 2  ●  Skills ✗ 1  ●  Prompts ✗ 1  ●  Extensions ✗ 1",
      "",
      "• ~/AGENTS.md",
      "• AGENTS.md",
      "",
    ]);
  });

  test("marks summary items as clickable and lights the open count", () => {
    const resources = {
      context: ["AGENTS.md"],
      skills: ["artifactor"],
      prompts: [],
      extensions: ["local-tool"],
    };
    const colors: string[] = [];
    const recordingTheme = {
      ...plainTheme,
      fg: (color: string, text: string) => {
        if (/^(Context|Skills|Extensions|✗|  ●)/.test(text))
          colors.push(`${color}:${text}`);
        return text;
      },
    };
    renderCenteredWelcome(
      resources,
      recordingTheme as never,
      80,
      undefined,
      undefined,
      { expanded: false, open: "Skills" },
    );

    expect(colors.slice(0, 7)).toEqual([
      "mdLink:Context",
      "dim:✗ 1",
      "mdLink:Skills",
      "accent:✗ 1",
      "mdLink:Extensions",
      "dim:✗ 1",
      "dim:  ●  ",
    ]);
  });

  test("truncates outlier names rather than open one tall column when narrow", () => {
    const skills = [
      ...Array.from({ length: 30 }, (_, i) => `skill-${i + 1}`),
      "explaining-shape-of-code",
      "pull-analytics-for-fragments",
    ];
    const resources = {
      context: ["AGENTS.md"],
      skills,
      prompts: [],
      extensions: ["local-tool"],
    };
    const render = (width: number) =>
      renderCenteredWelcome(
        resources,
        plainTheme as never,
        width,
        undefined,
        undefined,
        { expanded: false, open: "Skills" },
      );

    const narrow = render(50);
    const narrowRows = bulletRows(narrow);
    expect(narrowRows).toHaveLength(16);
    expect(narrowRows.every((row) => row.match(/•/g)?.length === 2)).toBe(true);
    expect(narrow.join("\n")).toContain("…");
    expect(narrow.join("\n")).toContain("• skill-30");
    expect(narrow.every((line) => stripAnsi(line).length <= 50)).toBe(true);

    // Once full names fit in two columns, nothing truncates.
    expect(render(70).join("\n")).not.toContain("…");
  });

  test("opens a list without moving the brand or summary", () => {
    const resources = {
      context: ["AGENTS.md"],
      skills: Array.from({ length: 30 }, (_, i) => `skill-${i + 1}`),
      prompts: ["/implement"],
      extensions: ["local-tool"],
    };
    const render = (open?: "Skills") =>
      renderCenteredWelcome(
        resources,
        plainTheme as never,
        160,
        undefined,
        undefined,
        open ? { expanded: false, open } : { expanded: false },
      ).map(stripAnsi);
    const closed = render();
    const opened = render("Skills");
    const row = (lines: string[], text: string) =>
      lines.findIndex((line) => line.includes(text));

    expect(row(opened, "▀")).toBe(row(closed, "▀"));
    const summaryRow = row(closed, "Context ✗ 1");
    expect(opened[summaryRow]).toBe(closed[summaryRow]);
    expect(row(opened, "• skill-1 ")).toBe(summaryRow + 2);

    // The list centers on the same 124-column block as the summary.
    const skillRows = bulletRows(opened);
    const left = Math.min(...skillRows.map((line) => line.indexOf("•")));
    const right = Math.max(...skillRows.map((line) => line.length));
    expect(Math.abs(left - 18 - (160 - 18 - right))).toBeLessThanOrEqual(1);
    expect(opened.every((line) => line.length <= 160)).toBe(true);
  });

  test("sizes open panel columns to the longest label without truncating", () => {
    const resources = {
      context: [],
      skills: [
        ...Array.from({ length: 10 }, (_, i) => `skill-${i + 1}`),
        "pull-analytics-for-fragments",
      ],
      prompts: [],
      extensions: ["local-tool"],
    };
    const lines = renderCenteredWelcome(
      resources,
      plainTheme as never,
      120,
      undefined,
      undefined,
      { expanded: false, open: "Skills" },
    );
    const skillRows = bulletRows(lines);

    expect(lines.join("\n")).toContain("• pull-analytics-for-fragments");
    expect(lines.join("\n")).not.toContain("…");
    expect(skillRows).toHaveLength(6);
    // Both columns share the longest label's width plus the list gap.
    const [first, second] = [...(skillRows[0] ?? "").matchAll(/•/g)].map(
      (match) => match.index,
    );
    expect((second ?? 0) - (first ?? 0)).toBe(
      "• pull-analytics-for-fragments".length + 2,
    );
  });

  test("notes flagged packages on the Extensions summary", () => {
    const resources = {
      context: [],
      skills: [],
      prompts: [],
      extensions: ["@scope/fine", "@scope/old", "@scope/broken"],
      packageExtensions: ["@scope/fine", "@scope/old", "@scope/broken"],
    };
    const old = {
      severity: "behind" as const,
      installed: "1.0.0",
      latest: "1.2.0",
    };
    const broken = {
      severity: "blocked" as const,
      installed: "1.0.0",
      latest: "2.0.0",
    };
    const colors: string[] = [];
    const recordingTheme = {
      ...plainTheme,
      fg: (color: string, text: string) => {
        if (text.startsWith("!") || text.includes("@scope/"))
          colors.push(`${color}:${text}`);
        return text;
      },
    };
    const render = (
      health: Map<string, ExtensionHealth>,
      open?: "Extensions",
    ) =>
      renderCenteredWelcome(
        resources,
        recordingTheme as never,
        88,
        undefined,
        health,
        open ? { expanded: false, open } : { expanded: false },
      ).join("\n");

    // Yellow `!` counts outdated packages; red `!!` counts blocked ones.
    expect(render(new Map([["@scope/old", old]]))).toContain(
      "Extensions ✗ 3 !1",
    );
    expect(colors).toEqual(["warning:!1"]);
    colors.length = 0;
    const both = new Map<string, ExtensionHealth>([
      ["@scope/old", old],
      ["@scope/broken", broken],
    ]);
    const collapsed = render(both);
    expect(collapsed).toContain("Extensions ✗ 3 !!1 !1");
    expect(collapsed).not.toContain("@scope/");
    expect(colors).toEqual(["error:!!1", "warning:!1"]);
    // The glyphs belong to the clickable Extensions item.
    const toggle = findSectionToggles(collapsed.split("\n")).find(
      ({ section }) => section === "Extensions",
    );
    expect((toggle?.end ?? 0) - (toggle?.start ?? 0)).toBe(
      "Extensions ✗ 3 !!1 !1".length,
    );

    // Opening Extensions names them, each once, in its own color.
    colors.length = 0;
    const opened = render(both, "Extensions");
    expect(opened.split("@scope/old")).toHaveLength(2);
    expect(colors).toContain("warning:@scope/old ↻ 1.0.0→1.2.0");
    expect(colors).toContain("error:@scope/broken ↻ 1.0.0→2.0.0");
  });

  test("columns local extensions and lists vendored packages separately", () => {
    const extensions = [
      "@ff-labs/pi-fff",
      "@juicesharp/rpiv-ask-user-question",
      "@juicesharp/rpiv-todo",
      "ast-grep",
      "custom-footer",
      "custom-input-editor",
      "custom-tool-routing",
      "herdr-agent-state",
      "inline-skill-identifier",
      "mitsupi",
      "pi-mcp-adapter",
      "pi-web-access",
      "read-plus",
      "split-fork",
      "subagent",
      "tool-call-markers",
      "welcome-screen",
    ];
    const resources = {
      context: ["AGENTS.md"],
      skills: Array.from({ length: 14 }, (_, index) => `skill-${index + 1}`),
      prompts: ["/implement"],
      extensions,
      vendoredExtensions: [
        "@ff-labs/pi-fff",
        "@juicesharp/rpiv-ask-user-question",
        "@juicesharp/rpiv-todo",
        "pi-mcp-adapter",
        "pi-web-access",
      ],
    };

    const wide = renderCenteredWelcome(resources, plainTheme as never, 84);
    const skillRows = sectionRows(wide, "Skills", "Prompts");
    const extensionRows = sectionRows(wide, "Extensions", "missing");
    const firstPackageRow = extensionRows.findIndex((row) =>
      resources.vendoredExtensions.some((name) => row.includes(name)),
    );
    const firstPackageLine = wide.findIndex((row) =>
      resources.vendoredExtensions.some((name) => row.includes(name)),
    );
    const localExtensionRows = bulletRows(
      extensionRows.slice(0, firstPackageRow),
    );
    const packageExtensionRows = bulletRows(
      extensionRows.slice(firstPackageRow),
    );
    expect(firstPackageRow).toBeGreaterThan(0);
    expect(wide[firstPackageLine - 1]).toContain("Packages");
    expect(skillRows.length).toBeLessThanOrEqual(6);
    expect(localExtensionRows).toHaveLength(4);
    expect(
      localExtensionRows.every((row) => (row.match(/•/g)?.length ?? 0) <= 3),
    ).toBe(true);
    expect(
      skillRows.reduce(
        (count, row) => count + (row.match(/•/g)?.length ?? 0),
        0,
      ),
    ).toBe(14);
    expect(
      localExtensionRows.reduce(
        (count, row) => count + (row.match(/•/g)?.length ?? 0),
        0,
      ),
    ).toBe(12);
    expect(
      packageExtensionRows.reduce(
        (count, row) => count + (row.match(/•/g)?.length ?? 0),
        0,
      ),
    ).toBe(5);
    expect(
      packageExtensionRows.every((row) => (row.match(/•/g)?.length ?? 0) <= 1),
    ).toBe(true);
    expect(skillRows.some((row) => (row.match(/•/g)?.length ?? 0) > 1)).toBe(
      true,
    );
    expect(
      localExtensionRows.some((row) => (row.match(/•/g)?.length ?? 0) === 3),
    ).toBe(true);
    expect(packageExtensionRows.join("\n")).toContain(
      "@juicesharp/rpiv-ask-user-question",
    );
    expect(packageExtensionRows.join("\n")).toContain("pi-mcp-adapter");
    expect(packageExtensionRows.join("\n")).toContain("pi-web-access");
    expect(localExtensionRows.join("\n")).not.toContain("pi-mcp-adapter");
    expect(localExtensionRows.join("\n")).not.toContain("pi-web-access");
    expect(extensionRows.join("\n")).not.toContain("…");

    const narrow = renderCenteredWelcome(resources, plainTheme as never, 24);
    expect(sectionRows(narrow, "Skills", "Prompts")).toHaveLength(14);
  });

  test("uses heading color for labels and dim gray for every information row", () => {
    const colorCalls: Array<{ color: string; text: string }> = [];
    const recordingTheme = {
      bold: (text: string) => text,
      getColorMode: () => "truecolor" as const,
      fg(color: string, text: string) {
        colorCalls.push({ color, text });
        return text;
      },
    };

    const rendered = renderCenteredWelcome(
      {
        context: ["AGENTS.md"],
        skills: ["artifactor"],
        prompts: ["/implement"],
        extensions: ["welcome-screen"],
      },
      recordingTheme as never,
      80,
    );

    expect(colorCalls.find(({ text }) => text === "[Context]")?.color).toBe(
      "mdHeading",
    );
    expect(colorCalls.find(({ text }) => text === "v0.80.6")?.color).toBe(
      "dim",
    );
    expect(
      colorCalls.some(
        ({ color }) => color === "warning" || color === "success",
      ),
    ).toBe(false);
    expect(colorCalls.find(({ text }) => text === "artifactor")?.color).toBe(
      "dim",
    );
    expect(colorCalls.find(({ text }) => text.includes("•"))?.color).toBe(
      "dim",
    );
    expect(rendered.some((line) => line.includes("▀█"))).toBe(true);
  });

  test("renders project skills in muted and other skills in dim", () => {
    const colorCalls: Array<{ color: string; text: string }> = [];
    const recordingTheme = {
      bold: (text: string) => text,
      getColorMode: () => "truecolor" as const,
      fg(color: string, text: string) {
        colorCalls.push({ color, text });
        return text;
      },
    };

    renderCenteredWelcome(
      {
        context: [],
        skills: ["artifactor", "librarian"],
        prompts: [],
        extensions: ["welcome-screen"],
        projectSkills: ["artifactor"],
      },
      recordingTheme as never,
      80,
    );

    expect(colorCalls.find(({ text }) => text === "artifactor")?.color).toBe(
      "muted",
    );
    expect(colorCalls.find(({ text }) => text === "librarian")?.color).toBe(
      "dim",
    );
  });

  test("tints project prompts and context files in muted", () => {
    const colorCalls: Array<{ color: string; text: string }> = [];
    const recordingTheme = {
      bold: (text: string) => text,
      getColorMode: () => "truecolor" as const,
      fg(color: string, text: string) {
        colorCalls.push({ color, text });
        return text;
      },
    };

    renderCenteredWelcome(
      {
        context: ["AGENTS.md", "~/.pi/agent/AGENTS.md"],
        skills: [],
        prompts: ["/implement", "/review"],
        extensions: ["welcome-screen"],
        projectContext: ["AGENTS.md"],
        projectPrompts: ["/implement"],
      },
      recordingTheme as never,
      80,
    );

    expect(colorCalls.find(({ text }) => text === "AGENTS.md")?.color).toBe(
      "muted",
    );
    expect(
      colorCalls.find(({ text }) => text === "~/.pi/agent/AGENTS.md")?.color,
    ).toBe("dim");
    expect(colorCalls.find(({ text }) => text === "/implement")?.color).toBe(
      "muted",
    );
    expect(colorCalls.find(({ text }) => text === "/review")?.color).toBe(
      "dim",
    );
  });

  test("keeps muted project-skill coloring across shared columns", () => {
    const skills = Array.from(
      { length: 14 },
      (_, index) => `skill-${index + 1}`,
    );
    const escapeCodes: Record<string, string> = { muted: "35", dim: "90" };
    const rendered = renderCenteredWelcome(
      {
        context: [],
        skills,
        prompts: [],
        extensions: ["welcome-screen"],
        projectSkills: ["skill-1", "skill-8"],
      },
      {
        bold: (text: string) => text,
        getColorMode: () => "truecolor" as const,
        fg: (color: string, text: string) =>
          `\x1B[${escapeCodes[color] ?? "39"}m${text}\x1B[0m`,
      } as never,
      104,
    ).join("\n");

    // Column-major striping puts skill-1 and skill-2 in the first column and
    // skill-8 in the second, so these cover both cells of one row.
    expect(rendered).toContain("\x1B[35m• skill-1\x1B[0m");
    expect(rendered).toContain("\x1B[90m• skill-2\x1B[0m");
    expect(rendered).toContain("\x1B[35m• skill-8\x1B[0m");
  });
});

describe("welcome resource-panel bridge", () => {
  function makeContainer(initialChildren: any[] = []) {
    return {
      children: [...initialChildren] as any[],
      addChild(component: any) {
        this.children.push(component);
      },
      removeChild(component: any) {
        const index = this.children.indexOf(component);
        if (index !== -1) this.children.splice(index, 1);
      },
      clear() {
        this.children.splice(0);
      },
      invalidate() {},
      render(width = 1_000) {
        return this.children.flatMap((child) => child.render(width));
      },
    };
  }

  function makeSection(
    heading: string,
    body: string,
    options: { expanded?: string; onRead?: () => void } = {},
  ) {
    return {
      ...emptyComponent(),
      getCollapsedText() {
        options.onRead?.();
        return `[${heading}]\n${body}`;
      },
      ...(options.expanded
        ? { getExpandedText: () => `[${heading}]\n${options.expanded}` }
        : {}),
    };
  }

  // Pi 1.0 resource sections: ExpandableText keeps content behind a `build`
  // thunk and the current expansion in `state.expanded`; it exposes no
  // getCollapsedText/getExpandedText methods.
  function makePi100Section(
    heading: string,
    body: string,
    options: { expanded?: string } = {},
  ) {
    const component: any = {
      ...emptyComponent(),
      state: { expanded: false },
      build() {
        const collapsed = `[${heading}]\n${body}`;
        return component.state.expanded
          ? (options.expanded ?? collapsed)
          : collapsed;
      },
    };
    return component;
  }

  function makeKnownResourceChildren(
    contextFile = "AGENTS.md",
    onContextRead?: () => void,
  ) {
    return [
      new Spacer(1),
      makeSection("Context", `  ${contextFile}`, {
        ...(onContextRead ? { onRead: onContextRead } : {}),
      }),
      new Spacer(1),
      makeSection("Skills", "  artifactor"),
      new Spacer(1),
      makeSection("Prompts", "  /implement"),
      new Spacer(1),
      makeSection("Extensions", "  src", {
        expanded: [
          "  user",
          "    ~/dev/pi-kaush/extensions/pi-double-paste/src",
          "    ~/dev/pi-kaush/extensions/pi-welcome-screen/src",
        ].join("\n"),
      }),
      new Spacer(1),
      makeSection("Themes", "  dracula"),
      new Spacer(1),
    ];
  }

  function installHeader(reason = "startup") {
    let sessionStart: ((event: any, context: any) => void) | undefined;
    welcomeScreen({
      on(event: string, handler: (event: any, context: any) => void) {
        if (event === "session_start") sessionStart = handler;
      },
      getSettings: () => ({ quietStartup: false }),
    } as never);

    let headerFactory:
      | ((
          tui: any,
          theme: any,
        ) => { render(width: number): string[]; dispose?(): void })
      | undefined;
    sessionStart?.(
      { reason },
      {
        mode: "tui",
        ui: {
          setHeader(factory: typeof headerFactory) {
            headerFactory = factory;
          },
        },
      },
    );
    if (!headerFactory) throw new Error("header factory was not installed");
    return headerFactory;
  }

  function makeLegacyTui(panel: ReturnType<typeof makeContainer>) {
    const renderRequests: boolean[] = [];
    const tui = {
      children: [
        makeContainer(),
        panel,
        ...Array.from({ length: 7 }, emptyComponent),
      ],
      requestRender(force?: boolean) {
        renderRequests.push(force ?? false);
      },
    };
    return { tui, renderRequests };
  }

  test("does not install a header outside TUI mode", () => {
    let sessionStart: ((event: unknown, context: any) => void) | undefined;
    welcomeScreen({
      on(event: string, handler: (event: unknown, context: any) => void) {
        if (event === "session_start") sessionStart = handler;
      },
    } as never);

    let headerInstalls = 0;
    sessionStart?.(
      {},
      {
        mode: "json",
        ui: {
          setHeader() {
            headerInstalls += 1;
          },
        },
      },
    );
    expect(headerInstalls).toBe(0);
  });

  test("keeps the native panel mounted until a complete snapshot is ready", async () => {
    let resourceReads = 0;
    const nativeChildren = makeKnownResourceChildren(
      "AGENTS.md",
      () => (resourceReads += 1),
    );
    const panel = makeContainer();
    const { tui, renderRequests } = makeLegacyTui(panel);
    const header = installHeader()(tui, plainTheme);

    expect(tui.children[1]).toBe(panel);
    expect(header.render(80).join("\n")).not.toContain("[Context]");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(tui.children[1]).toBe(panel);

    panel.children.push(...nativeChildren);
    await new Promise((resolve) => setTimeout(resolve, 80));

    const firstRender = header.render(80);
    expect(firstRender.join("\n")).toContain("• AGENTS.md");
    expect(firstRender.join("\n")).toContain(
      "~/dev/pi-kaush/extensions/pi-double-paste/src",
    );
    expect(panel.children).toEqual([]);
    expect(tui.children[1]).toBe(panel);
    expect(renderRequests).toContain(true);
    expect(header.render(80)).toBe(firstRender);
    const readsAfterCapture = resourceReads;
    header.render(80);
    expect(resourceReads).toBe(readsAfterCapture);

    header.dispose?.();
    expect(panel.children).toEqual(nativeChildren);
    expect(tui.children[1]).toBe(panel);
  });

  test("keeps Pi 0.84's fullscreen document and resource panel mounted", async () => {
    const nativeChildren = makeKnownResourceChildren();
    const panel = makeContainer(nativeChildren);
    const headerContainer = makeContainer();
    const chatContainer = makeContainer();
    const documentContainer = makeContainer([
      headerContainer,
      panel,
      chatContainer,
    ]);
    const tui = {
      children: [
        documentContainer,
        ...Array.from({ length: 6 }, emptyComponent),
      ],
      requestRender() {},
    };

    const header = installHeader()(tui, plainTheme);
    expect(documentContainer.children[1]).toBe(panel);
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(header.render(80).join("\n")).toContain("• AGENTS.md");
    expect(tui.children[0]).toBe(documentContainer);
    expect(documentContainer.children).toEqual([
      headerContainer,
      panel,
      chatContainer,
    ]);
    expect(panel.children).toEqual([]);

    header.dispose?.();
    expect(panel.children).toEqual(nativeChildren);
  });

  test("hides Pi's Model scope row while mounted and restores it on dispose", async () => {
    const panel = makeContainer(makeKnownResourceChildren());
    const modelScope = {
      invalidate() {},
      render: () => [" Model scope: gpt-a, gpt-b (Ctrl+P to cycle)"],
    };
    const modelScopeSpacer = new Spacer(1);
    const later = emptyComponent();
    const headerContainer = makeContainer();
    const tui = {
      children: [
        makeContainer([headerContainer, panel, makeContainer()]),
        ...Array.from({ length: 6 }, emptyComponent),
      ],
      requestRender() {},
    };
    const header = installHeader()(tui, plainTheme) as any;
    headerContainer.children.push(header, modelScope, modelScopeSpacer, later);
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(headerContainer.children).toEqual([header, later]);
    // invalidate() must not recurse through the container holding the header.
    header.invalidate();

    header.dispose();
    expect(headerContainer.children).toEqual([
      header,
      modelScope,
      modelScopeSpacer,
      later,
    ]);
  });

  test("swaps in the welcome view on the first frame after Pi fills the panel", async () => {
    const panel = makeContainer();
    const modelScope = {
      invalidate() {},
      render: () => [" Model scope: gpt-a (Ctrl+P to cycle)"],
    };
    const headerContainer = makeContainer();
    const tui = {
      children: [
        makeContainer([headerContainer, panel, makeContainer()]),
        ...Array.from({ length: 6 }, emptyComponent),
      ],
      requestRender() {},
    };
    const header = installHeader()(tui, plainTheme) as any;
    headerContainer.children.push(header, modelScope);

    // No timer has fired yet: the render itself captures the snapshot.
    panel.children.push(...makeKnownResourceChildren());
    expect(header.render(80).join("\n")).toContain("• AGENTS.md");
    expect(panel.children).toEqual([]);
    // Pi is still drawing the header's own container during that render, so
    // its rows must stay put until the frame ends.
    expect(headerContainer.children).toEqual([header, modelScope]);
    await Promise.resolve();
    expect(headerContainer.children).toEqual([header]);
    header.dispose();
  });

  test("captures resources Pi shows after slow session_start handlers", async () => {
    // Pi mounts the empty panel first and fills it only after every
    // session_start handler returns, which can take longer than the poll.
    const panel = makeContainer();
    const tui = {
      children: [
        makeContainer([makeContainer(), panel, makeContainer()]),
        ...Array.from({ length: 6 }, emptyComponent),
      ],
      requestRender() {},
    };
    const header = installHeader()(tui, plainTheme);
    await new Promise((resolve) => setTimeout(resolve, 400));

    panel.children.push(...makeKnownResourceChildren());
    const rendered = header.render(80).join("\n");
    expect(rendered).toContain("• AGENTS.md");
    expect(rendered).not.toContain("unrecognized Pi layout");
    expect(panel.children).toEqual([]);
    header.dispose?.();
  });

  test("PI_WELCOME_SCREEN_EXPANDED keeps every list visible", async () => {
    const original = process.env.PI_WELCOME_SCREEN_EXPANDED;
    process.env.PI_WELCOME_SCREEN_EXPANDED = " On ";
    try {
      const panel = makeContainer(makeKnownResourceChildren());
      const tui = {
        children: [
          makeContainer([makeContainer(), panel, makeContainer()]),
          ...Array.from({ length: 6 }, emptyComponent),
        ],
        requestRender() {},
      };
      const header = installHeader()(tui, plainTheme) as any;
      await new Promise((resolve) => setTimeout(resolve, 10));

      // Pi sends its collapsed state on mount and on every Ctrl+O.
      header.setExpanded(false);
      const lines: string[] = header.render(80);
      expect(lines.join("\n")).toContain("• AGENTS.md");
      expect(lines.join("\n")).not.toContain("✗");
      header.dispose();
    } finally {
      if (original === undefined) delete process.env.PI_WELCOME_SCREEN_EXPANDED;
      else process.env.PI_WELCOME_SCREEN_EXPANDED = original;
    }
  });

  test("follows Ctrl+O and opens one collapsed section per click", async () => {
    const panel = makeContainer(makeKnownResourceChildren());
    const tui = {
      children: [
        makeContainer([makeContainer(), panel, makeContainer()]),
        ...Array.from({ length: 6 }, emptyComponent),
      ],
      requestRender() {},
    };
    const header = installHeader()(tui, plainTheme) as any;
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Without a setExpanded call (older Pi), the full lists stay visible.
    expect(header.render(80).join("\n")).toContain("• AGENTS.md");

    header.setExpanded(false);
    const collapsed: string[] = header.render(80);
    expect(collapsed.join("\n")).not.toContain("• AGENTS.md");
    const row = collapsed.findIndex((line) => line.includes("Context ✗"));
    const x = collapsed[row]?.indexOf("Context ✗") ?? -1;
    const mouse = (type: string, at = x) =>
      header.handleMouse({ type, button: "left", x: at, y: row });

    expect(mouse("press")).toEqual({ handled: true, render: false });
    expect(mouse("click")).toEqual({ handled: true, render: true });
    expect(header.render(80).join("\n")).toContain("• AGENTS.md");

    mouse("press");
    mouse("click");
    expect(header.render(80).join("\n")).not.toContain("• AGENTS.md");
    // Padding beside a heading stays free for text selection.
    expect(mouse("press", 0)).toBeUndefined();

    header.setExpanded(true);
    expect(header.render(80).join("\n")).toContain("• AGENTS.md");
    expect(mouse("press")).toBeUndefined();
    header.dispose();
  });

  test("captures resources from Pi 1.0's ExpandableText resource sections", async () => {
    const nativeChildren = [
      new Spacer(1),
      makePi100Section("Context", "  AGENTS.md"),
      new Spacer(1),
      makePi100Section("Skills", "  artifactor"),
      new Spacer(1),
      makePi100Section("Prompts", "  /implement"),
      new Spacer(1),
      makePi100Section("Extensions", "  welcome-screen", {
        expanded: [
          "[Extensions]",
          "  welcome-screen",
          "    ~/dev/pi-kaush/extensions/pi-welcome-screen/src",
        ].join("\n"),
      }),
      new Spacer(1),
    ];
    const panel = makeContainer(nativeChildren);
    const documentContainer = makeContainer([
      makeContainer(),
      panel,
      makeContainer(),
    ]);
    const tui = {
      children: [
        documentContainer,
        ...Array.from({ length: 6 }, emptyComponent),
      ],
      requestRender() {},
    };

    const header = installHeader()(tui, plainTheme);
    await new Promise((resolve) => setTimeout(resolve, 80));

    const rendered = header.render(80).join("\n");
    expect(rendered).toContain("• AGENTS.md");
    expect(stripAnsi(rendered)).toContain("[Extensions]");
    expect(panel.children).toEqual([]);

    header.dispose?.();
    expect(panel.children).toEqual(nativeChildren);
    // The build thunk's expansion state must survive inspection untouched.
    expect(
      nativeChildren.every((child) => (child as any).state?.expanded !== true),
    ).toBe(true);
  });

  test("stays out of the header when quietStartup silences it", async () => {
    let sessionStart: ((event: any, context: any) => void) | undefined;
    let settings: Record<string, unknown> = { quietStartup: true };
    welcomeScreen({
      on(event: string, handler: (event: any, context: any) => void) {
        if (event === "session_start") sessionStart = handler;
      },
      getSettings: () => settings,
    } as never);
    let headerInstalls = 0;
    sessionStart?.(
      { reason: "startup" },
      {
        mode: "tui",
        ui: {
          setHeader() {
            headerInstalls += 1;
          },
        },
      },
    );
    expect(headerInstalls).toBe(0);

    settings = { quietStartup: "header" };
    let header: any;
    sessionStart?.(
      { reason: "startup" },
      {
        mode: "tui",
        ui: {
          setHeader(factory: (tui: unknown, theme: unknown) => any) {
            headerInstalls += 1;
            header = factory(undefined, plainTheme);
          },
        },
      },
    );
    expect(headerInstalls).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 10));
    // Brand-only render: logo and version, no resource sections or notices.
    const rendered = header.render(80).join("\n");
    expect(stripAnsi(rendered)).toContain("▀█");
    expect(rendered).not.toContain("[Context]");
    expect(rendered).not.toContain("pi-welcome-screen: unrecognized Pi layout");
  });

  test("warns only after the TUI layout remains unrecognized", async () => {
    const tui = {
      children: Array.from({ length: 9 }, emptyComponent),
      requestRender() {},
    };
    const header = installHeader()(tui, plainTheme);

    await new Promise((resolve) => setTimeout(resolve, 180));
    const rendered = header.render(80).join("\n");
    expect(stripAnsi(rendered)).toContain("▀█");
    expect(rendered).toContain(
      "pi-welcome-screen: unrecognized Pi layout — using native panel",
    );
  });

  test("leaves an incomplete native snapshot unchanged without a layout warning", async () => {
    const nativeChildren = [
      new Spacer(1),
      makeSection("Context", "  AGENTS.md"),
      new Spacer(1),
      makeSection("Extensions", "  src"),
      new Spacer(1),
    ];
    const panel = makeContainer(nativeChildren);
    const { tui } = makeLegacyTui(panel);
    const header = installHeader()(tui, plainTheme);

    await new Promise((resolve) => setTimeout(resolve, 180));

    expect(header.render(80).join("\n")).not.toContain(
      "unrecognized Pi layout",
    );
    expect(header.render(80).join("\n")).not.toContain("[Context]");
    expect(panel.children).toEqual(nativeChildren);
    expect(tui.children[1]).toBe(panel);
  });

  test("replaces known rows while preserving diagnostics and third-party rows", async () => {
    let diagnosticRenders = 0;
    let thirdPartyRenders = 0;
    const diagnostic = {
      invalidate() {},
      render() {
        diagnosticRenders += 1;
        return ["[Extension issues]", "  broken-extension.ts"];
      },
    };
    const thirdParty = {
      ...emptyComponent(),
      getCollapsedText: () => "[Future startup info]\n  important detail",
      render() {
        thirdPartyRenders += 1;
        return ["[Future startup info]", "  important detail"];
      },
    };
    const diagnosticSpacer = new Spacer(1);
    const trailingSpacer = new Spacer(1);
    const knownChildren = makeKnownResourceChildren();
    const originalChildren = [
      ...knownChildren,
      diagnostic,
      diagnosticSpacer,
      thirdParty,
      trailingSpacer,
    ];
    const panel = makeContainer(originalChildren);
    const { tui } = makeLegacyTui(panel);
    const header = installHeader()(tui, plainTheme);

    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(header.render(80).join("\n")).toContain("• AGENTS.md");
    expect(panel.children).toEqual([
      diagnostic,
      diagnosticSpacer,
      thirdParty,
      trailingSpacer,
    ]);
    expect(diagnosticRenders).toBe(0);
    expect(thirdPartyRenders).toBe(0);

    header.dispose?.();
    expect(panel.children).toEqual(originalChildren);
  });

  test("reconciles resource rows rebuilt after session_start", async () => {
    const thirdParty = {
      ...emptyComponent(),
      getCollapsedText: () => "[Third party]\n  retained",
    };
    const initialChildren = makeKnownResourceChildren("AGENTS.md");
    const panel = makeContainer([...initialChildren, thirdParty]);
    const { tui } = makeLegacyTui(panel);
    const header = installHeader("reload")(tui, plainTheme);

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(header.render(80).join("\n")).toContain("• AGENTS.md");
    expect(panel.children).toEqual([thirdParty]);

    const rebuiltChildren = makeKnownResourceChildren("AGENTS-reloaded.md");
    panel.children.splice(
      0,
      panel.children.length,
      ...rebuiltChildren,
      thirdParty,
    );
    await new Promise((resolve) => setTimeout(resolve, 70));

    const rendered = header.render(80).join("\n");
    expect(rendered).toContain("• AGENTS-reloaded.md");
    expect(rendered).not.toContain("• AGENTS.md");
    expect(panel.children).toEqual([thirdParty]);

    header.dispose?.();
    expect(panel.children).toEqual([...rebuiltChildren, thirdParty]);
    expect(
      panel.children.some((child) => initialChildren.includes(child)),
    ).toBe(false);
  });
});

describe("extension health", () => {
  test("compares versions numerically, ignoring prerelease suffixes", () => {
    expect(compareVersions("1.20.0", "1.20.0")).toBe(0);
    expect(compareVersions("1.20.0", "1.2.10")).toBe(1);
    expect(compareVersions("1.20.0", "2.0.0")).toBe(-1);
    expect(compareVersions("0.84.3", "0.80.6")).toBe(1);
    expect(compareVersions("1.20.0-beta.1", "1.20.0")).toBe(0);
  });

  test("detects ranges that exclude the latest major", () => {
    expect(rangeBlocksMajor("^1.20.0", "2.7.1")).toBe(true);
    expect(rangeBlocksMajor("~1.20.0", "2.7.1")).toBe(true);
    expect(rangeBlocksMajor("1.20.0", "2.7.1")).toBe(true);
    expect(rangeBlocksMajor("^2.6.0", "2.7.1")).toBe(false);
    expect(rangeBlocksMajor("*", "2.7.1")).toBe(false);
    expect(rangeBlocksMajor(undefined, "2.7.1")).toBe(false);
    expect(rangeBlocksMajor("^1.20.0", undefined)).toBe(false);
  });

  test("flags bare imports not covered by declared deps, peers, or the loader", () => {
    const source = `
import { existsSync } from "node:fs";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { Spacer } from "@earendil-works/pi-tui";
import { something } from "@pi-kaush/pi-agent-mode";
import { marker } from "chalk";
import { helper } from "./local.js";
import("ci-sleep");
// import { ignored } from "commented-out-package";
`;
    const declared = new Set(["@pi-kaush/pi-agent-mode"]);
    expect(findUndeclaredImports(source, declared)).toEqual([
      "chalk",
      "ci-sleep",
    ]);
  });

  test("ignores side-effect import examples in strings and comments", () => {
    const source = [
      'import { value } from "actual-package";',
      `const instructions = 'Use import "example-package"; to enable it';`,
      'const template = `import "template-package";`;',
      '// import "line-comment-package";',
      '/* import "block-comment-package"; */',
      'import("dynamic-package");',
    ].join("\n");

    expect(findUndeclaredImports(source, new Set())).toEqual([
      "actual-package",
      "dynamic-package",
    ]);
  });

  test("scores severity: blocked pin, behind, odd imports, ok", () => {
    expect(
      assessHealthSeverity({
        installed: "1.20.0",
        declaredRange: "^1.20.0",
        latest: "2.7.1",
      }),
    ).toBe("blocked");
    expect(
      assessHealthSeverity({
        installed: "2.6.4",
        declaredRange: "^2.6.4",
        latest: "2.7.1",
      }),
    ).toBe("behind");
    expect(
      assessHealthSeverity({
        installed: "2.7.1",
        undeclaredImports: ["chalk"],
      }),
    ).toBe("odd");
    expect(assessHealthSeverity({ installed: "2.7.1", latest: "2.7.1" })).toBe(
      "ok",
    );
    expect(assessHealthSeverity({ missingDeps: ["node-pty"] })).toBe("blocked");
  });

  test("fetches a registry version through a stubbed global fetch", async () => {
    const fetcher = vi.fn(async () => Response.json({ version: "2.7.1" }));
    vi.stubGlobal("fetch", fetcher);
    delete process.env.PI_OFFLINE;
    try {
      await expect(
        fetchNpmLatestVersion("@example/package", new AbortController().signal),
      ).resolves.toBe("2.7.1");
      expect(fetcher).toHaveBeenCalledExactlyOnceWith(
        "https://registry.npmjs.org/%40example/package/latest",
        {
          signal: expect.any(AbortSignal),
          headers: { accept: "application/json" },
        },
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("does not start a registry request when the caller is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetcher = vi.fn(async () => Response.json({ version: "2.7.1" }));

    await expect(
      fetchNpmLatestVersion("example", controller.signal, fetcher),
    ).resolves.toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
  });

  test("cancels an active registry request when the caller aborts", async () => {
    const controller = new AbortController();
    let requestSignal: AbortSignal | null | undefined;
    const fetcher: typeof fetch = (_input, init) => {
      requestSignal = init?.signal;
      return new Promise((_resolve, reject) => {
        requestSignal?.addEventListener("abort", () =>
          reject(new Error("aborted")),
        );
      });
    };

    const latest = fetchNpmLatestVersion("example", controller.signal, fetcher);
    expect(requestSignal?.aborted).toBe(false);
    controller.abort();
    expect(requestSignal?.aborted).toBe(true);
    await expect(latest).resolves.toBeUndefined();
  });

  test("collects health through an injected environment without disk or network", async () => {
    const storeModules = "/agent/npm/node_modules";
    const files = new Map<string, unknown>([
      [
        "/agent/npm/package.json",
        { dependencies: { "@juicesharp/rpiv-todo": "^1.20.0" } },
      ],
      [
        `${storeModules}/@juicesharp/rpiv-todo/package.json`,
        {
          version: "1.20.0",
          dependencies: { marked: "^12.0.0" },
          peerDependencies: { "@earendil-works/pi-tui": ">=0.80.6" },
        },
      ],
      [
        `${storeModules}/@juicesharp/rpiv-todo/src/index.ts`,
        [
          'import { marked } from "marked";',
          'import { Spacer } from "@earendil-works/pi-tui";',
          'import { ghost } from "not-installed";',
        ].join("\n"),
      ],
    ]);
    const env = {
      storeRoot: "/agent/npm",
      storeModules,
      readJson: (path: string) =>
        typeof files.get(path) === "object" ? files.get(path) : undefined,
      readText: (path: string) =>
        typeof files.get(path) === "string"
          ? (files.get(path) as string)
          : undefined,
      exists: (path: string) => files.has(path),
      fetchLatestVersion: async () => "2.7.1",
    };

    const health = await collectExtensionHealth(
      ["@juicesharp/rpiv-todo"],
      env,
      new AbortController().signal,
    );
    expect(health.get("@juicesharp/rpiv-todo")).toEqual({
      installed: "1.20.0",
      declaredRange: "^1.20.0",
      latest: "2.7.1",
      undeclaredImports: ["not-installed"],
      missingDeps: ["marked"],
      severity: "blocked",
    });
  });

  test("colors and annotates unhealthy packages in the Extensions section", () => {
    const resources = {
      context: [],
      skills: [],
      prompts: [],
      extensions: ["rpiv-todo", "agent-mode"],
      packageExtensions: ["rpiv-todo", "agent-mode"],
      sourceExtensions: [],
    };
    const health: ExtensionHealthMap = new Map<string, ExtensionHealth>([
      [
        "rpiv-todo",
        {
          installed: "1.20.0",
          declaredRange: "^1.20.0",
          latest: "2.7.1",
          severity: "blocked",
        },
      ],
      [
        "agent-mode",
        { installed: "0.1.0", latest: "0.1.1", severity: "behind" },
      ],
    ]);
    const taggedTheme = {
      bold: (text: string) => text,
      name: "test",
      getColorMode: () => "truecolor" as const,
      fg: (color: string, text: string) => `[${color}]${text}[/${color}]`,
    };
    const rendered = renderCenteredWelcome(
      resources,
      taggedTheme as never,
      128,
      undefined,
      health,
    ).join("\n");
    expect(rendered).toContain("[error]rpiv-todo ↻ 1.20.0→2.7.1[/error]");
    expect(rendered).toContain("[warning]agent-mode ↻ 0.1.0→0.1.1[/warning]");
  });

  test("describes issues for the post-load notification", () => {
    expect(
      describeHealthIssue("@juicesharp/rpiv-todo", {
        installed: "1.20.0",
        declaredRange: "^1.20.0",
        latest: "2.7.1",
        severity: "blocked",
      }),
    ).toBe("@juicesharp/rpiv-todo pinned ^1.20.0 — 2.7.1 available");
    expect(
      describeHealthIssue("@pi-kaush/pi-agent-mode", {
        installed: "0.1.0",
        latest: "0.1.1",
        severity: "behind",
      }),
    ).toBe("@pi-kaush/pi-agent-mode 0.1.0 → 0.1.1");
    expect(
      describeHealthIssue("@pi-kaush/pi-btw", {
        undeclaredImports: ["chalk"],
        severity: "odd",
      }),
    ).toBe("@pi-kaush/pi-btw: 1 undeclared import");
  });
});
