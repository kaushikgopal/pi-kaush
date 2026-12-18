import { existsSync, readFileSync, rmSync } from "node:fs";
import { describe, expect, test } from "vitest";
import registerOutputCeiling, {
  DEFAULT_OUTPUT_BUDGET,
  FAILED_BASH_HEAD_SHARE,
  applyCeiling,
  isCappedTool,
  pruneBashOutput,
  recoveryHint,
  stderrNote,
} from "../src/context/output-ceiling.ts";

describe("output ceiling", () => {
  test("leaves output within budget untouched", () => {
    const text = "a".repeat(500);
    expect(applyCeiling(text, 8000, "hint")).toEqual({
      text,
      truncated: false,
    });
  });

  test("keeps the head and the tail and reports what it dropped", () => {
    const text = `${"H".repeat(6000)}${"M".repeat(50_000)}${"T".repeat(4000)}`;
    const { text: capped, truncated } = applyCeiling(text, 8000, "RECOVERY");
    expect(truncated).toBe(true);
    expect(capped.startsWith("H")).toBe(true);
    expect(capped.endsWith("T")).toBe(true);
    expect(capped).toContain("RECOVERY");
    expect(capped).toContain("60,000 chars total");
    expect(capped).not.toContain("MMMMM");
    // The marker must stay inside the budget, not add to it.
    expect(capped.length).toBeLessThan(8000 + 300);
  });

  test("supports custom headShare including error tail weighting and 0/1 bounds", () => {
    const text = `${"H".repeat(5000)}${"M".repeat(10_000)}${"T".repeat(8000)}`;
    const { text: capped } = applyCeiling(
      text,
      1000,
      "HINT",
      FAILED_BASH_HEAD_SHARE,
    );
    const [head, tail] = capped.split("\n\n… [ceiling:");
    expect(head?.length).toBe(250);
    expect(tail?.endsWith("T".repeat(750))).toBe(true);

    const headOnly = applyCeiling("abcdef", 3, "H", 1);
    expect(headOnly.text.startsWith("abc")).toBe(true);
    expect(headOnly.text.endsWith("H\n\n")).toBe(true);
  });

  test("caps only tools that have a bounded re-query path", () => {
    expect(isCappedTool("bash")).toBe(true);
    expect(isCappedTool("web_search")).toBe(true);
    expect(isCappedTool("fetch_content")).toBe(true);
    expect(isCappedTool("mcp__glean__search")).toBe(true);
    // read/edit authorize edits by the lines they displayed; codemode batches reads.
    expect(isCappedTool("read")).toBe(false);
    expect(isCappedTool("edit")).toBe(false);
    expect(isCappedTool("ffgrep")).toBe(false);
    expect(isCappedTool("codemode")).toBe(false);
  });

  test("names a recovery path per tool", () => {
    expect(recoveryHint("bash", "/tmp/x.txt")).toContain("codemode");
    expect(recoveryHint("bash", "/tmp/x.txt")).toContain("/tmp/x.txt");
    expect(recoveryHint("web_search")).toContain("get_search_content");
    expect(recoveryHint("mcp__glean__search")).toContain("codemode");
  });

  test("flags suppressed stderr only when the result looks failed or empty", () => {
    expect(
      stderrNote(
        "obsidian tasks todo format=tsv > /tmp/a 2>/dev/null",
        false,
        4000,
      ),
    ).toBe("");
    expect(
      stderrNote("obsidian tasks todo format=tsv 2>/dev/null", false, 0),
    ).toContain("2>/dev/null");
    expect(stderrNote("foo 2>/dev/null", true, 9000)).toContain("2>/dev/null");
    expect(stderrNote("ls", false, 10)).toBe("");
  });

  test("defaults to a budget below pi's own 50KB truncation cap", () => {
    expect(DEFAULT_OUTPUT_BUDGET).toBeLessThan(50 * 1024);
    expect(DEFAULT_OUTPUT_BUDGET).toBeGreaterThan(4000);
  });
});

describe("pruneBashOutput", () => {
  test("strips ANSI CSI/OSC sequences and collapses carriage-return progress", () => {
    const raw =
      "\x1b]0;title\x07\x1b[32mDownloading 10%\rDownloading 50%\rDownloading 100%\x1b[0m\r\nDone";
    const result = pruneBashOutput(raw);
    expect(result.strippedAnsi).toBe(true);
    expect(result.collapsedCarriageReturns).toBe(true);
    expect(result.text).toBe("Downloading 100%\nDone");
    expect(result.savedChars).toBe(raw.length - result.text.length);
  });

  test("drops passing-test lines across common runners while keeping failures and summaries", () => {
    const raw = [
      " ✓ test/a.test.ts (3 tests) 12ms",
      "  ✔ nested pass 1ms",
      "PASS src/b.test.ts",
      "--- PASS: TestAlpha (0.01s)",
      "ok  \tpkg/internal/alpha\t0.042s",
      "ok  \tpkg/internal/cached\t(cached)",
      "test core::parse ... ok",
      "(pass) math > adds [0.12ms]",
      "tests/test_x.py::test_one PASSED [ 50%]",
      "FAIL src/c.test.ts",
      " × fails when invalid",
      "--- FAIL: TestBeta (0.02s)",
      "test core::broken ... FAILED",
      "tests/test_x.py::test_two FAILED [100%]",
      "Test Files  1 failed | 2 passed (3)",
    ].join("\n");

    const result = pruneBashOutput(raw);
    expect(result.droppedPassingLines).toBe(9);
    expect(result.text).toBe(
      [
        "FAIL src/c.test.ts",
        " × fails when invalid",
        "--- FAIL: TestBeta (0.02s)",
        "test core::broken ... FAILED",
        "tests/test_x.py::test_two FAILED [100%]",
        "Test Files  1 failed | 2 passed (3)",
      ].join("\n"),
    );
  });

  test("persists raw bash output and preserves error tail in tool_result hook", async () => {
    let handler: ((event: any) => Promise<any>) | undefined;
    registerOutputCeiling({
      on(name: string, fn: any) {
        if (name === "tool_result") handler = fn;
      },
    } as any);
    expect(handler).toBeDefined();

    // Passing-only log pruned below budget still persists raw output.
    const passing =
      Array.from({ length: 10 }, (_, i) => ` ✓ test/f${i}.test.ts 1ms`).join(
        "\n",
      ) + "\nTest Files 10 passed (10)";
    const prunedRes = await handler!({
      toolName: "bash",
      input: { command: "npm test" },
      isError: false,
      content: [{ type: "text", text: passing }],
    });
    const prunedText: string = prunedRes.content[0].text;
    expect(prunedText).toContain("10 passing test lines dropped");
    const match = prunedText.match(
      /full output: ([^\]]+pi-ceiling-[a-f0-9]+\.txt)/,
    );
    expect(match?.[1]).toBeDefined();
    expect(existsSync(match![1]!)).toBe(true);
    expect(readFileSync(match![1]!, "utf8")).toBe(passing);
    rmSync(match![1]!, { force: true });

    // Nested bash calls stay untouched.
    expect(
      await handler!({
        toolName: "bash",
        parentToolCallId: "cm-1",
        input: { command: "npm test" },
        isError: false,
        content: [{ type: "text", text: passing }],
      }),
    ).toBeUndefined();

    // Failed oversized bash uses 25% head / 75% tail.
    const big = `${"H".repeat(6000)}${"M".repeat(20_000)}${"E".repeat(9000)}`;
    const errRes = await handler!({
      toolName: "bash",
      input: { command: "npm run build" },
      isError: true,
      content: [{ type: "text", text: big }],
    });
    const errText: string = errRes.content[0].text;
    const errMatch = errText.match(
      /Full output: (\S+pi-ceiling-[a-f0-9]+\.txt)/,
    );
    if (errMatch?.[1]) rmSync(errMatch[1], { force: true });
    const [head] = errText.split("\n\n… [ceiling:");
    expect(head?.length).toBe(
      Math.floor(DEFAULT_OUTPUT_BUDGET * FAILED_BASH_HEAD_SHARE),
    );
  });
});
