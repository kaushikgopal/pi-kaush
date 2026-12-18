/**
 * Output ceiling — bound what one tool result can put in the model's context.
 *
 * Measured over 60 vault sessions (20.5M chars of tool output): 7.7% of results
 * exceeded 8k chars, and the top 5% of results held 56% of all characters. The
 * worst single results were `web_search` at 208k chars and a bare `ls` of a
 * 1,804-entry directory at 51,295 chars.
 *
 * `read` and `edit` are deliberately excluded. This package's read tool
 * authorizes an edit by the lines it displayed, so truncating a read result
 * would either authorize lines the model never saw or reject a valid edit.
 *
 * `codemode` is also excluded: most oversized results are batched `tools.read`
 * payloads carrying hashline anchors, and Pi already bounds codemode output.
 *
 * Nested calls (those carrying `parentToolCallId`, such as a codemode script's
 * `tools.bash`) are left alone: the sandbox is where large output is meant to be
 * processed, and it can already receive up to 1 MiB.
 */
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ExtensionAPI,
  ToolResultEvent,
  ToolResultEventResult,
} from "@earendil-works/pi-coding-agent";

type ContentPart = ToolResultEvent["content"][number];

export const DEFAULT_OUTPUT_BUDGET = 10_000;
const HEAD_SHARE = 0.6;
/** Failed bash commands usually put diagnostics and stack traces near the end. */
export const FAILED_BASH_HEAD_SHARE = 0.25;
const PRUNE_PERSIST_MIN_CHARS = 500;

// eslint-disable-next-line no-control-regex
const ANSI_OSC_RE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
// eslint-disable-next-line no-control-regex
const ANSI_CSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g;
// eslint-disable-next-line no-control-regex
const ANSI_SINGLE_RE = /\x1b[@-Z\\-_]/g;
const PASSING_TEST_LINE_RE =
  /^(?:\s*[✓✔]\s+.+|\s*PASS\s+.+|---\s+PASS:\s+.+|ok\s{2,}\S+\s+(?:\d+(?:\.\d+)?s|\(cached\)).*|\s*test\s+\S+\s+\.\.\.\s+ok\s*|\(pass\)\s+.+|\S+::\S+.*\s+PASSED(?:\s+\[\s*\d+%\])?\s*)$/;

export interface BashPruneResult {
  readonly text: string;
  readonly savedChars: number;
  readonly droppedPassingLines: number;
  readonly strippedAnsi: boolean;
  readonly collapsedCarriageReturns: boolean;
}

/**
 * Strip ANSI escapes, collapse `\r` progress overwrites, drop passing-test
 * lines from common runners (Vitest/Jest, Go, Rust, Bun, pytest), and compress
 * excessive blank lines before applying the character ceiling.
 */
export function pruneBashOutput(raw: string): BashPruneResult {
  const withoutAnsi = raw
    .replace(ANSI_OSC_RE, "")
    .replace(ANSI_CSI_RE, "")
    .replace(ANSI_SINGLE_RE, "");
  const strippedAnsi = withoutAnsi.length !== raw.length;

  const normalizedNewlines = withoutAnsi.replace(/\r\n/g, "\n");
  const lines = normalizedNewlines.split("\n");
  let collapsedCarriageReturns = false;
  let droppedPassingLines = 0;
  const kept: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!;
    if (line.includes("\r")) {
      collapsedCarriageReturns = true;
      const segments = line.split("\r");
      let chosen = "";
      for (let j = segments.length - 1; j >= 0; j--) {
        if (segments[j]!.length > 0) {
          chosen = segments[j]!;
          break;
        }
      }
      line = chosen;
    }
    if (PASSING_TEST_LINE_RE.test(line)) {
      droppedPassingLines++;
      continue;
    }
    kept.push(line);
  }

  const text = kept.join("\n").replace(/\n{3,}/g, "\n\n");
  return {
    text,
    savedChars: Math.max(0, raw.length - text.length),
    droppedPassingLines,
    strippedAnsi,
    collapsedCarriageReturns,
  };
}

function shouldReportPrune(pruned: BashPruneResult): boolean {
  return (
    pruned.droppedPassingLines > 0 ||
    pruned.savedChars >= PRUNE_PERSIST_MIN_CHARS
  );
}

function formatPruneNote(pruned: BashPruneResult, fullPath?: string): string {
  const parts: string[] = [];
  if (pruned.droppedPassingLines > 0) {
    parts.push(
      `${pruned.droppedPassingLines.toLocaleString()} passing test line${pruned.droppedPassingLines === 1 ? "" : "s"} dropped`,
    );
  }
  if (pruned.strippedAnsi) parts.push("ANSI stripped");
  if (pruned.collapsedCarriageReturns)
    parts.push("progress overwrites collapsed");
  if (parts.length === 0) return "";
  const where = fullPath ? ` — full output: ${fullPath}` : "";
  return `\n\n[pruned: ${parts.join(", ")}, saved ${pruned.savedChars.toLocaleString()} chars${where}]`;
}

/** Tools whose full output can be re-obtained through a bounded re-query. */
export function isCappedTool(toolName: string): boolean {
  return (
    toolName === "bash" ||
    toolName === "web_search" ||
    toolName === "fetch_content" ||
    toolName.startsWith("mcp")
  );
}

export function recoveryHint(toolName: string, fullPath?: string): string {
  const where = fullPath ? ` Full output: ${fullPath}` : "";
  switch (toolName) {
    case "bash":
      return `Re-run with a filter (rg -c, wc -l, head, a narrower path) or inside codemode, where tools.bash receives up to 1 MiB and only your answer returns.${where}`;
    case "web_search":
      return `Re-query more narrowly, or pull the stored results with get_search_content using the responseId in the tail.${where}`;
    case "fetch_content":
      return `Use get_search_content with the responseId, or fetch a narrower URL.${where}`;
    default:
      return `Re-query with a tighter filter, or process it inside codemode and return only the answer.${where}`;
  }
}

/**
 * Keep the head and the tail, and replace the middle with a marker naming the
 * recovery path. Returns the input untouched when it is already within budget.
 */
export function applyCeiling(
  text: string,
  budget: number,
  recovery: string,
  headShare = HEAD_SHARE,
): { text: string; truncated: boolean } {
  if (text.length <= budget) return { text, truncated: false };
  const clampedShare = Math.min(1, Math.max(0, headShare));
  const headSize = Math.floor(budget * clampedShare);
  const tailSize = budget - headSize;
  const dropped = text.length - headSize - tailSize;
  const marker =
    `\n\n… [ceiling: ${text.split("\n").length.toLocaleString()} lines / ` +
    `${text.length.toLocaleString()} chars total, ${dropped.toLocaleString()} omitted ` +
    `from the middle] …\n${recovery}\n\n`;
  const head = headSize > 0 ? text.slice(0, headSize) : "";
  const tail = tailSize > 0 ? text.slice(-tailSize) : "";
  return {
    text: head + marker + tail,
    truncated: true,
  };
}

/**
 * Bash can hide its own error behind `2>/dev/null`, so an empty or failed result
 * is not evidence that the command succeeded.
 */
export function stderrNote(
  command: string,
  isError: boolean,
  textLength: number,
): string {
  if (!command.includes("2>/dev/null")) return "";
  if (!isError && textLength > 200) return "";
  return "\n\n[stderr was suppressed by 2>/dev/null — re-run without it before concluding anything]";
}

async function writeFullOutput(text: string): Promise<string | undefined> {
  try {
    const digest = createHash("sha1").update(text).digest("hex").slice(0, 16);
    const path = join(tmpdir(), `pi-ceiling-${digest}.txt`);
    await writeFile(path, text, "utf8");
    return path;
  } catch {
    return undefined;
  }
}

export default function registerOutputCeiling(pi: ExtensionAPI): void {
  pi.on(
    "tool_result",
    async (event: ToolResultEvent): Promise<ToolResultEventResult | void> => {
      if (event.parentToolCallId) return;
      if (!isCappedTool(event.toolName)) return;

      // A for-of narrows the union; Array.filter does not.
      const textParts: string[] = [];
      const otherParts: ContentPart[] = [];
      for (const part of event.content) {
        if (part.type === "text") textParts.push(part.text);
        else otherParts.push(part);
      }
      const rawText = textParts.join("\n");
      const isBash = event.toolName === "bash";
      const pruned = isBash ? pruneBashOutput(rawText) : undefined;
      const workingText = pruned ? pruned.text : rawText;
      const reportPrune = pruned !== undefined && shouldReportPrune(pruned);
      const needsCeiling = workingText.length > DEFAULT_OUTPUT_BUDGET;

      const input = event.input as { command?: unknown };
      const command = typeof input.command === "string" ? input.command : "";
      const suppressed = isBash
        ? stderrNote(command, event.isError, rawText.length)
        : "";

      if (
        !needsCeiling &&
        !reportPrune &&
        (pruned?.savedChars ?? 0) === 0 &&
        !suppressed
      ) {
        return;
      }

      const fullPath =
        needsCeiling || reportPrune
          ? await writeFullOutput(rawText)
          : undefined;

      let finalText: string;
      if (needsCeiling) {
        const headShare =
          isBash && event.isError ? FAILED_BASH_HEAD_SHARE : HEAD_SHARE;
        const { text: capped } = applyCeiling(
          workingText,
          DEFAULT_OUTPUT_BUDGET,
          recoveryHint(event.toolName, fullPath),
          headShare,
        );
        finalText =
          capped + (reportPrune ? formatPruneNote(pruned!) : "") + suppressed;
      } else {
        finalText =
          workingText +
          (reportPrune ? formatPruneNote(pruned!, fullPath) : "") +
          suppressed;
      }

      const result: ToolResultEventResult = {
        content: [{ type: "text" as const, text: finalText }, ...otherParts],
      };
      // Replacing `content` without carrying `structuredContent` drops it for
      // codemode scripts, which receive the structured value instead of text.
      if (event.structuredContent !== undefined) {
        result.structuredContent = event.structuredContent;
      }
      return result;
    },
  );
}
