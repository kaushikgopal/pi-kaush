import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, test } from "vitest";
import {
  contentInset,
  insetLines,
  paintBackground,
  renderSubmittedUserLines,
  splitLeadingSemanticControls,
} from "../src/render.ts";

const CSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const CONTROL_RE =
  /\x1b(?:\][^\x07]*(?:\x07|\x1b\\)|_[^\x07]*(?:\x07|\x1b\\))/g;
const stripControls = (text: string) =>
  text.replace(CONTROL_RE, "").replace(CSI_RE, "");

const FG_CODES: Record<string, number> = {
  accent: 35,
  borderAccent: 35,
  bashMode: 32,
  error: 31,
  warning: 33,
  dim: 90,
  muted: 90,
};

const SURFACE_BG = "\x1b[48;5;22m";

const theme = {
  fg(color: ThemeColor, text: string) {
    return `${this.getFgAnsi(color)}${text}\x1b[39m`;
  },
  getFgAnsi(color: ThemeColor) {
    return `\x1b[${FG_CODES[color] ?? 37}m`;
  },
  getBgAnsi(color: string) {
    return color === "userMessageBg" ? SURFACE_BG : "\x1b[40m";
  },
} as Theme;

describe("content inset", () => {
  test("keeps shell controls before the visual margin", () => {
    const zone = "\x1b]133;A\x07";
    const [line] = insetLines([`${zone}hello`], 14);
    expect(line).toBeDefined();
    expect(line?.startsWith(`${zone}  hello`)).toBe(true);
    expect(visibleWidth(line ?? "")).toBe(14);
  });

  test("recognizes consecutive OSC and APC prefixes without moving SGR color", () => {
    const controls = "\x1b]133;A\x07\x1b_pi:c\x07";
    const split = splitLeadingSemanticControls(`${controls}\x1b[31mtext`);
    expect(split.controls).toBe(controls);
    expect(split.content).toBe("\x1b[31mtext");

    for (const prefix of [
      "\x1b]osc\x1b\\",
      "\x1b_apc\x1b\\",
      "\x1bPdcs\x1b\\",
      "\x1b^pm\x1b\\",
      "\x1b]osc\x07\x1b_apc\x1b\\\x1bPdcs\x1b\\\x1b^pm\x07",
    ]) {
      const input = `${prefix}\x1b[31mtext`;
      expect(splitLeadingSemanticControls(input)).toEqual({
        controls: prefix,
        content: "\x1b[31mtext",
      });
      expect(
        insetLines([input], 20)[0]?.startsWith(`${prefix}  \x1b[31mtext`),
      ).toBe(true);
    }
    expect(splitLeadingSemanticControls("\x1b]unfinished")).toEqual({
      controls: "",
      content: "\x1b]unfinished",
    });
    expect(
      splitLeadingSemanticControls("\x1b]done\x07\x1b_unfinished"),
    ).toEqual({
      controls: "\x1b]done\x07",
      content: "\x1b_unfinished",
    });
  });

  test("drops the preferred inset at tiny widths", () => {
    expect(contentInset(5)).toBe(2);
    expect(contentInset(4)).toBe(0);
    expect(stripControls(insetLines(["abcdef"], 4)[0] ?? "")).toBe("abcd");
  });
});

describe("submitted user block", () => {
  test("keeps shell markers outside the inset and replaces the native background", () => {
    const zoneStart = "\x1b]133;A\x07";
    const zoneEnd = "\x1b]133;B\x07\x1b]133;C\x07";
    const native = [
      `${zoneStart}\x1b[45m${" ".repeat(25)}\x1b[49m`,
      `\x1b[45m hello${" ".repeat(19)}\x1b[49m`,
      `${zoneEnd}\x1b[45m${" ".repeat(25)}\x1b[49m`,
    ];
    const lines = renderSubmittedUserLines(native, 30, theme);

    expect(lines.every((line) => visibleWidth(line) === 30)).toBe(true);
    expect(lines[0]?.startsWith(`${zoneStart}  `)).toBe(true);
    expect(lines[2]?.startsWith(`${zoneEnd}  `)).toBe(true);
    expect(lines.every((line) => !line.includes("\x1b[45m"))).toBe(true);
    expect(lines.every((line) => line.includes(SURFACE_BG))).toBe(true);
    expect(stripControls(lines[1] ?? "")).toContain("  ▎  hello");
    expect(lines[1]).toContain(`\x1b[35m▎\x1b[39m${SURFACE_BG}`);

    const mixed = "\x1b]133;A\x1b\\\x1b_pi:c\x07";
    const [stLine] = renderSubmittedUserLines(
      [`${mixed}\x1b[31mhello\x1b[39m`],
      30,
      theme,
    );
    expect(stLine?.startsWith(`${mixed}  \x1b[35m▎\x1b[39m`)).toBe(true);
    expect(stLine).toContain("\x1b[31mhello\x1b[39m");
  });

  test("puts a mark only on a blank top row and never over prompt text", () => {
    const mark = theme.fg("dim", "🛡\uFE0E");
    const blank = `\x1b[45m${" ".repeat(15)}\x1b[49m`;
    const [top, text] = renderSubmittedUserLines(
      [blank, `\x1b[45m hello${" ".repeat(10)}\x1b[49m`],
      20,
      theme,
      undefined,
      undefined,
      mark,
    );
    expect(stripControls(top ?? "")).toBe(`  ▎${" ".repeat(14)}🛡\uFE0E  `);
    expect(stripControls(text ?? "")).toBe("  ▎  hello          ");
    const [busy] = renderSubmittedUserLines(
      [`\x1b[45m${"a".repeat(15)}\x1b[49m`],
      20,
      theme,
      undefined,
      undefined,
      mark,
    );
    expect(stripControls(busy ?? "")).toBe(`  ▎ ${"a".repeat(12)}    `);
  });

  test("pads the submitted box one column left of the text, two columns right", () => {
    // Native line fills its width with visible text, so the geometry is
    // explicit: content stops two columns before the right edge of the box,
    // matching the two-column visual gap the quarter-block rail leaves.
    const native = [`\x1b[45m${"a".repeat(15)}\x1b[49m`];
    const [line] = renderSubmittedUserLines(native, 20, theme);
    expect(stripControls(line ?? "")).toBe(`  ▎ ${"a".repeat(12)}    `);
    expect(visibleWidth(line ?? "")).toBe(20);
    // Content stops two columns before the box edge: two background-painted
    // padding spaces sit between the text and the surface reset, followed by
    // the right margin. (truncateToWidth emits a reset at the clip point, so
    // the tail is matched loosely.)
    expect(line).toContain(`${SURFACE_BG}  \x1b[49m  `);

    const resetInput = "\x1b[31ma\x1b[0mb\x1b[mc\x1b[49md";
    const [resetLine] = renderSubmittedUserLines([resetInput], 20, theme);
    expect(resetLine).toContain(
      `\x1b[31ma\x1b[0m${SURFACE_BG}b\x1b[m${SURFACE_BG}c\x1b[49m${SURFACE_BG}d`,
    );
    expect(resetLine).toMatch(/d {10}\x1b\[49m {2}$/);
    expect(paintBackground(resetInput, 8, SURFACE_BG)).toBe(
      `${SURFACE_BG}\x1b[31ma\x1b[0m${SURFACE_BG}b\x1b[m${SURFACE_BG}c\x1b[49m${SURFACE_BG}d    \x1b[49m`,
    );
  });

  test("falls back to the legacy surface hex when the theme lacks getBgAnsi", () => {
    const themeWithoutBg = {
      ...theme,
      getBgAnsi: undefined,
    } as unknown as Theme;
    const lines = renderSubmittedUserLines([" hello"], 30, themeWithoutBg);
    expect(lines[0]).toContain("\x1b[48;2;7;19;18m");
  });
});
