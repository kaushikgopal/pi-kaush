import type {
  ExtensionAPI,
  ExtensionContext,
  ReadonlyFooterDataProvider,
  SessionEntry,
  Theme,
  ThemeColor,
} from "@earendil-works/pi-coding-agent";
import {
  truncateToWidth,
  visibleWidth,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import { isAbsolute, relative, resolve, sep } from "node:path";

const stripAnsi = (text: string) =>
  text
    .replace(/\x1B\][^\x07]*(?:\x07|\x1B\\)|\x9D[^\x07]*(?:\x07|\x9C)/g, "")
    .replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "")
    .replace(/\x9B[0-?]*[ -/]*[@-~]/g, "");
const sanitize = (text: string) =>
  text
    .replace(/[\r\n\t]/g, " ")
    .replace(/ +/g, " ")
    .trim();

function formatTokens(count: number): string {
  if (count < 1000) return count.toString();
  if (count < 10000) return `${(count / 1000).toFixed(1)}k`;
  if (count < 1000000) return `${Math.round(count / 1000)}k`;
  if (count < 10000000) return `${(count / 1000000).toFixed(1)}M`;
  return `${Math.round(count / 1000000)}M`;
}

function formatCwdForFooter(cwd: string, home: string | undefined): string {
  if (!home) return cwd;
  const rel = relative(resolve(home), resolve(cwd));
  const insideHome =
    rel === "" ||
    (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
  if (!insideHome) return cwd;
  return rel === "" ? "~" : `~${sep}${rel}`;
}

// Shared outer inset with the conversation surface; below this width the
// decoration drops entirely before content is clipped.
const EDGE_PAD = 2;
// On phone-sized terminals, the folder name is the only left-side detail.
const COMPACT_WIDTH = 40;

function padFooterLine(line: string, width: number): string {
  if (width <= EDGE_PAD * 2) return truncateToWidth(line, width, "");
  const contentWidth = width - EDGE_PAD * 2;
  const clipped = truncateToWidth(line, contentWidth, "");
  const margin = " ".repeat(EDGE_PAD);
  const fill = " ".repeat(Math.max(0, contentWidth - visibleWidth(clipped)));
  return `${margin}${clipped}${fill}${margin}`;
}

/**
 * Extension statuses whose key starts with this prefix render as their own
 * dim rows below the footer, one per line of the status text, sorted by key.
 */
export const BELOW_FOOTER_PREFIX = "below-footer:";
/** Shown before the model on the main line; dropped first when space is tight. */
const ACTIVE_AGENT_STATUS = "active-agent";
const PRIORITY_STATUS_PREFIX = "priority:";

function belowFooterStatusRows(
  statuses: ReadonlyMap<string, string>,
): string[] {
  return Array.from(statuses.entries())
    .filter(([key]) => key.startsWith(BELOW_FOOTER_PREFIX))
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([, value]) => stripAnsi(value).split("\n"))
    .map((line) =>
      line
        .replace(/\r/g, " ")
        .replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
        .replace(/ +/g, " ")
        .trim(),
    )
    .filter(Boolean);
}

type ThinkingLevel = ReturnType<ExtensionAPI["getThinkingLevel"]>;

const THINKING_DISPLAY: Record<
  ThinkingLevel,
  { label: string; color: ThemeColor }
> = {
  off: { label: "off", color: "thinkingOff" },
  minimal: { label: "min", color: "thinkingMinimal" },
  low: { label: "low", color: "thinkingLow" },
  medium: { label: "med", color: "thinkingMedium" },
  high: { label: "hi", color: "thinkingHigh" },
  xhigh: { label: "xhi", color: "thinkingXhigh" },
  max: { label: "max", color: "thinkingMax" },
};

interface ModelLabel {
  readonly text: string;
  readonly nickname?: string;
}

function formatModelLabel(label: string): ModelLabel {
  const gpt = /^gpt[- ]+(\d+(?:\.\d+)*)(?:[- ]+(.+))?$/i.exec(label);
  if (gpt?.[1]) {
    const nickname = gpt[2]?.toLowerCase();
    return nickname
      ? { text: `${gpt[1]} ${nickname}`, nickname }
      : { text: gpt[1] };
  }

  const claude = /^claude[- ]+(?:[\d.-]+[- ]+)?(opus|sonnet|haiku)\b/i.exec(
    label,
  );
  const gemini = /^gemini[- ]+(?:[\d.-]+[- ]+)?(neon|carbon)\b/i.exec(label);
  const nickname = (claude?.[1] ?? gemini?.[1])?.toLowerCase();
  return nickname ? { text: nickname, nickname } : { text: label };
}

interface UsageTotals {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly cost: number;
}

const NO_USAGE: UsageTotals = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  cost: 0,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const count = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

/** Usage recorded on a session entry; malformed fields count as zero. */
function parseUsage(value: unknown): UsageTotals | undefined {
  if (!isRecord(value)) return undefined;
  return {
    input: count(value.input),
    output: count(value.output),
    cacheRead: count(value.cacheRead),
    cacheWrite: count(value.cacheWrite),
    cost: count(isRecord(value.cost) ? value.cost.total : undefined),
  };
}

/** The same entries native Pi counts toward cumulative session usage. */
function entryUsage(entry: SessionEntry): UsageTotals | undefined {
  if (entry.type === "message") {
    const { message } = entry;
    return message.role === "assistant" || message.role === "toolResult"
      ? parseUsage(message.usage)
      : undefined;
  }
  if (entry.type === "compaction" || entry.type === "branch_summary")
    return parseUsage(entry.usage);
  return undefined;
}

function addUsage(a: UsageTotals, b: UsageTotals): UsageTotals {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    cost: a.cost + b.cost,
  };
}

/**
 * Session entries are append-only, so totals only need the entries added
 * since the last render; a shorter list means a different session.
 */
function createUsageCounter(): (
  entries: readonly SessionEntry[],
) => UsageTotals {
  let counted = 0;
  let totals = NO_USAGE;
  return (entries) => {
    if (entries.length < counted) {
      counted = 0;
      totals = NO_USAGE;
    }
    for (const entry of entries.slice(counted)) {
      const usage = entryUsage(entry);
      if (usage) totals = addUsage(totals, usage);
    }
    counted = entries.length;
    return totals;
  };
}

type StatsVisibility = "shown" | "hidden";

/** Everything one footer render shows, read from Pi before layout. */
interface FooterModel {
  /** Working directory with the home directory shortened to `~`. */
  readonly cwd: string;
  readonly gitBranch: string | undefined;
  readonly sessionName: string | undefined;
  readonly usage: UsageTotals;
  readonly context: {
    /** Undefined when Pi cannot estimate it yet. */
    readonly percent: number | undefined;
    readonly window: number;
  };
  readonly modelLabel: ModelLabel;
  /** Present only for reasoning models. */
  readonly thinkingLevel: ThinkingLevel | undefined;
  /** Present only when more than one provider is available. */
  readonly provider: string | undefined;
  readonly activeAgent: string | undefined;
  readonly priorityStatuses: readonly (readonly [key: string, text: string])[];
  /** Remaining statuses for the stats line, sorted by key. */
  readonly statuses: readonly (readonly [key: string, text: string])[];
  readonly belowFooterRows: readonly string[];
  readonly stats: StatsVisibility;
}

interface FooterEnv {
  readonly home: string | undefined;
  readonly thinkingLevel: () => ThinkingLevel;
  readonly stats: StatsVisibility;
  readonly usage: (entries: readonly SessionEntry[]) => UsageTotals;
}

function collectFooterData(
  ctx: ExtensionContext,
  footerData: ReadonlyFooterDataProvider,
  env: FooterEnv,
): FooterModel {
  const statuses = footerData.getExtensionStatuses();
  const contextUsage = ctx.getContextUsage();
  const model = ctx.model;
  return {
    cwd: formatCwdForFooter(ctx.sessionManager.getCwd(), env.home),
    gitBranch: footerData.getGitBranch() || undefined,
    sessionName: ctx.sessionManager.getSessionName() || undefined,
    usage: env.usage(ctx.sessionManager.getEntries()),
    context: {
      percent: contextUsage?.percent ?? undefined,
      window: contextUsage?.contextWindow ?? model?.contextWindow ?? 0,
    },
    modelLabel: formatModelLabel(model?.name || model?.id || "no-model"),
    thinkingLevel: model?.reasoning ? env.thinkingLevel() : undefined,
    provider:
      model && footerData.getAvailableProviderCount() > 1
        ? model.provider
        : undefined,
    activeAgent: statuses.get(ACTIVE_AGENT_STATUS) || undefined,
    priorityStatuses: Array.from(statuses.entries())
      .filter(([key]) => key.startsWith(PRIORITY_STATUS_PREFIX))
      .sort(([a], [b]) => a.localeCompare(b)),
    statuses: Array.from(statuses.entries())
      .filter(
        ([key]) =>
          key !== ACTIVE_AGENT_STATUS &&
          !key.startsWith(BELOW_FOOTER_PREFIX) &&
          !key.startsWith(PRIORITY_STATUS_PREFIX),
      )
      .sort(([a], [b]) => a.localeCompare(b)),
    belowFooterRows: belowFooterStatusRows(statuses),
    stats: env.stats,
  };
}

function formatCost(cost: number): string {
  return `$${cost < 0.01 ? cost.toFixed(3) : cost.toFixed(2)}`;
}

/** Thresholds match statusline.sh: <60 gray, 60-79 orange, >=80 red. */
function contextColor(percent: number): ThemeColor {
  if (percent >= 80) return "error";
  if (percent >= 60) return "warning";
  return "muted";
}

function formatStatus(key: string, text: string, theme: Theme): string {
  if (key !== "mcp") return sanitize(text);
  const plain = stripAnsi(sanitize(text));
  // Adapter formats: "MCP 2/3" (compact), "3 servers enabled (2 connected)" (full), "MCP: 2/3 servers" (legacy)
  const slash = plain.match(/MCP:?\s+(\d+)\s*\/\s*(\d+)/i);
  if (slash) return theme.fg("accent", `🔌 ${slash[1]}/${slash[2]}`);
  const connected = plain.match(
    /(\d+)\s+servers?\s+(?:enabled\b[^(]*)?\((\d+)\s+connected\)/i,
  );
  if (connected)
    return theme.fg("accent", `🔌 ${connected[2]}/${connected[1]}`);
  const servers = plain.match(/(\d+)/);
  return theme.fg(
    "accent",
    servers ? `🔌 ${servers[1]}` : plain.replace(/^MCP:?\s*/i, ""),
  );
}

function layoutMainLine(
  model: FooterModel,
  contentWidth: number,
  compact: boolean,
  theme: Theme,
): {
  line: string;
  spans: Array<{ key: string; text: string; start: number; end: number }>;
} {
  const { percent, window } = model.context;
  const percentLabel =
    percent !== undefined
      ? `${percent.toFixed(1)}%/${formatTokens(window)}`
      : `?/${formatTokens(window)}`;
  const contextColored = theme.fg(contextColor(percent ?? 0), percentLabel);

  // Left: cwd (branch) • session — then cost • context
  const cwd = model.cwd;
  const slash = cwd.lastIndexOf(sep);
  const lastName = slash >= 0 ? cwd.slice(slash + 1) : cwd;
  const cwdSection =
    slash > 0
      ? `${theme.fg("dim", cwd.slice(0, slash + 1))}${theme.fg("muted", lastName)}`
      : theme.fg("muted", cwd);
  const folder = theme.fg("muted", lastName);
  const branch = model.gitBranch
    ? theme.fg("dim", ` (${model.gitBranch})`)
    : "";
  const session = model.sessionName
    ? theme.fg("dim", ` • ${model.sessionName}`)
    : "";
  const cost = model.usage.cost;
  const costPart =
    cost > 0 ? ` ${theme.fg("dim", `${formatCost(cost)} •`)}` : "";
  const contextPart = ` ${contextColored}`;
  const leftFull = cwdSection + branch + session + costPart + contextPart;
  const leftFlat = folder + branch + session + costPart + contextPart;
  const leftFlatNoCost = folder + branch + session + contextPart;
  const leftNoBranch = folder + session + contextPart;

  const separator = compact ? "• " : " • ";
  const separatorWidth = visibleWidth(separator);
  const dimSeparator = theme.fg("dim", separator);
  // Right: [active agent •] model • thinking
  const { text, nickname } = model.modelLabel;
  const thinking =
    model.thinkingLevel === undefined
      ? undefined
      : THINKING_DISPLAY[model.thinkingLevel];
  const thinkingSuffix = thinking
    ? theme.fg(thinking.color, `${separator}${thinking.label}`)
    : "";
  const widthWithThinking = contentWidth - visibleWidth(thinkingSuffix);
  // Keep the whole nickname before spending space on thinking or the version.
  const suffix =
    widthWithThinking > 1 &&
    (!nickname || visibleWidth(nickname) <= widthWithThinking)
      ? thinkingSuffix
      : "";
  const modelWidth = suffix ? widthWithThinking : contentWidth;
  const label =
    nickname && visibleWidth(text) > widthWithThinking ? nickname : text;
  const rightCore =
    truncateToWidth(theme.fg("muted", label), modelWidth, suffix ? "…" : "") +
    suffix;
  const agentPrefix =
    !compact && model.activeAgent ? `${model.activeAgent}${dimSeparator}` : "";
  const priority = [];
  let priorityPrefix = "";
  let remaining = contentWidth - visibleWidth(rightCore);
  for (const [key, text] of model.priorityStatuses) {
    const label = sanitize(text);
    const width = visibleWidth(label);
    const cellWidth = width + separatorWidth;
    if (!width || cellWidth > remaining) continue;
    priority.push({ key, text, width, cellWidth });
    priorityPrefix += label + dimSeparator;
    remaining -= cellWidth;
  }
  const rightLean = `${priorityPrefix}${agentPrefix}${rightCore}`;

  const fits = (l: string, r: string) =>
    visibleWidth(l) + (l ? 2 : 0) + visibleWidth(r) <= contentWidth;
  let usedLeft = leftFull;
  let usedRight = rightLean;
  if (compact) {
    usedLeft = fits(folder, usedRight) ? folder : "";
  } else {
    if (!fits(usedLeft, usedRight)) usedLeft = leftFlat;
    if (!fits(usedLeft, usedRight)) usedLeft = leftFlatNoCost;
    if (!fits(usedLeft, usedRight)) usedRight = priorityPrefix + rightCore;
    if (!fits(usedLeft, usedRight)) usedLeft = leftNoBranch;
  }

  let position = contentWidth - visibleWidth(usedRight);
  const left = fits(usedLeft, usedRight)
    ? usedLeft
    : truncateToWidth(
        usedLeft,
        Math.max(0, position - 2),
        theme.fg("dim", "..."),
      );
  const padding = " ".repeat(position - visibleWidth(left));
  const line = left + theme.fg("dim", padding) + usedRight;
  const spans = priority.map(({ key, text, width, cellWidth }) => {
    const start = position;
    position += cellWidth;
    return { key, text, start, end: start + width };
  });
  return { line, spans };
}

/** Optional stats line: token stats • provider • other statuses. */
function layoutStatsLine(model: FooterModel, theme: Theme): string {
  const { input, output, cacheRead, cacheWrite } = model.usage;
  const tokenBits: string[] = [];
  if (input) tokenBits.push(`↑${formatTokens(input)}`);
  if (output) tokenBits.push(`↓${formatTokens(output)}`);
  if (cacheRead > 0) {
    const promptTokens = input + cacheRead + cacheWrite;
    if (promptTokens > 0)
      tokenBits.push(`¢${((cacheRead / promptTokens) * 100).toFixed(1)}%`);
  }
  const statusBits = model.statuses
    .map(([key, text]) => formatStatus(key, text, theme))
    .filter((bit) => visibleWidth(bit) > 0);
  const bits: string[] = [];
  if (tokenBits.length > 0) bits.push(theme.fg("dim", tokenBits.join(" ")));
  if (model.provider !== undefined)
    bits.push(theme.fg("dim", `(${model.provider})`));
  if (statusBits.length > 0) bits.push(statusBits.join(" "));
  return bits.join(theme.fg("dim", " • "));
}

function layoutFooter(
  model: FooterModel,
  width: number,
  theme: Theme,
): {
  lines: string[];
  spans: Array<{ key: string; text: string; start: number; end: number }>;
} {
  // Below the inset threshold the decoration drops entirely, so the content
  // budget is the full width, matching padFooterLine.
  const contentWidth = width > EDGE_PAD * 2 ? width - EDGE_PAD * 2 : width;
  const main = layoutMainLine(
    model,
    contentWidth,
    width <= COMPACT_WIDTH,
    theme,
  );
  const inset = width > EDGE_PAD * 2 ? EDGE_PAD : 0;
  const spans = main.spans.map((span) => ({
    ...span,
    start: span.start + inset,
    end: span.end + inset,
  }));
  const lines = [padFooterLine(main.line, width)];
  if (model.stats === "shown") {
    const statsLine = layoutStatsLine(model, theme);
    if (statsLine)
      lines.push(
        padFooterLine(
          truncateToWidth(statsLine, contentWidth, theme.fg("dim", "...")),
          width,
        ),
      );
  }
  for (const row of model.belowFooterRows) {
    const clipped = truncateToWidth(row, contentWidth, "…");
    lines.push(
      padFooterLine(theme.style(clipped, { fg: "dim", dim: true }), width),
    );
  }
  return { lines, spans };
}

export default function (pi: ExtensionAPI) {
  let stats: StatsVisibility = "hidden";
  let requestFooterRender: (() => void) | undefined;

  pi.on("session_shutdown", () => {
    requestFooterRender = undefined;
  });

  pi.registerCommand("footer-more-stats", {
    description: "Toggle second footer line with token stats",
    handler: async (args, ctx) => {
      const mode = args.trim().toLowerCase();
      if (mode === "" || mode === "toggle") {
        stats = stats === "shown" ? "hidden" : "shown";
      } else if (mode === "on") {
        stats = "shown";
      } else if (mode === "off") {
        stats = "hidden";
      } else {
        ctx.ui.notify("Usage: /footer-more-stats [on|off|toggle]", "warning");
        return;
      }
      requestFooterRender?.();
      ctx.ui.notify(`Footer stats ${stats}`, "info");
    },
  });

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;

    ctx.ui.setFooter((tui, theme, footerData) => {
      const rerender = () => tui.requestRender();
      requestFooterRender = rerender;
      const unsubBranch = footerData.onBranchChange(rerender);
      const usage = createUsageCounter();
      let spans: ReturnType<typeof layoutFooter>["spans"] = [];
      let renderedWidth: number | undefined;

      return {
        dispose() {
          spans = [];
          unsubBranch();
          if (requestFooterRender === rerender) requestFooterRender = undefined;
        },
        invalidate() {
          spans = [];
        },
        handleMouse(event: TuiMouseEvent) {
          if (
            event.type !== "click" ||
            event.button !== "left" ||
            event.y !== 0 ||
            event.width !== renderedWidth
          )
            return;
          const span = spans.find(
            ({ start, end }) => event.x >= start && event.x < end,
          );
          if (
            !span ||
            footerData.getExtensionStatuses().get(span.key) !== span.text
          )
            return;
          pi.events.emit("status:activate", { key: span.key });
          return { handled: true };
        },
        render(width: number): string[] {
          const model = collectFooterData(ctx, footerData, {
            home: process.env.HOME || process.env.USERPROFILE,
            thinkingLevel: () => pi.getThinkingLevel(),
            stats,
            usage,
          });
          const layout = layoutFooter(model, width, theme);
          spans = layout.spans;
          renderedWidth = width;
          return layout.lines;
        },
      };
    });
  });
}
