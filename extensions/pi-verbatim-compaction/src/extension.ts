import type { Usage } from "@earendil-works/pi-ai";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { loadExtensionModels } from "@pi-kaush/pi-model-profiles";
import type {
  ExtensionAPI,
  ExtensionContext,
  SessionBeforeCompactEvent,
} from "@earendil-works/pi-coding-agent";
import {
  appendCompactionLog,
  failedLogData,
  nativeLogData,
  registerCompactionChatLog,
  verbatimFailedLogData,
  verbatimLogData,
} from "./chat-log.ts";
import {
  findCurrentObjective,
  prepareCompaction,
  runForegroundCompaction,
  type SessionBeforeCompactResult,
} from "./compactor.ts";
import { PlannerFailure, resolvePlannerModel } from "./planner.ts";
import {
  captureGuard,
  permitsNative,
  CompactionBlocked,
  type Guard,
} from "./privacy.ts";
import { registerRecallTool } from "./recall.ts";
import { loadExtensionSettings } from "./settings.ts";
import { SpeculationController } from "./speculation.ts";
import {
  STRATEGY,
  type ExtensionSettings,
  type RuntimeState,
  type VerbatimCompactionDetails,
} from "./types.ts";

export default function verbatimCompaction(pi: ExtensionAPI): void {
  let loaded = loadExtensionSettings();
  let settings = loaded.settings;
  const state: RuntimeState = {
    counters: {
      compactions: 0,
      fallbacks: 0,
      plannerResponses: 0,
      plannerInputTokens: 0,
      plannerOutputTokens: 0,
      plannerCostUsd: 0,
      speculationGenerated: 0,
      speculationHits: 0,
      speculationStale: 0,
      speculationErrors: 0,
    },
    currentObjective: "Continue the current coding task.",
  };
  const observePlannerResponse = (usage: Usage) =>
    recordPlannerUsage(state, usage);
  const speculation = new SpeculationController(state, observePlannerResponse);

  let warned = false;
  function consider(ctx: ExtensionContext) {
    const guard = captureGuard(pi, ctx);
    if (!permitsNative(guard)) {
      speculation.invalidate(false);
      if (!warned && (ctx.getContextUsage()?.percent ?? 0) >= 70) {
        warned = true;
        warn(
          ctx,
          "Context is at least 70% full. Neuralyzer needs a configured planner and a successful scrub to compact. If blocked, start a new session.",
        );
      }
      return;
    }
    if (settings.enabled)
      speculation.consider(ctx, settings, (signal) =>
        captureGuard(pi, ctx, signal),
      );
  }

  registerRecallTool(pi, () => settings);
  registerCompactionChatLog(pi);

  pi.on("session_start", (_event, ctx) => {
    speculation.invalidate(false);
    warned = false;
    loaded = loadExtensionSettings();
    settings = loaded.settings;
    restoreState(ctx, state);
    state.currentObjective = findCurrentObjective(
      ctx.sessionManager.getBranch(),
    );
    consider(ctx);
    for (const warning of loaded.warnings) {
      if (ctx.hasUI) ctx.ui.notify(warning, "warning");
    }
  });

  pi.on("before_agent_start", (event, ctx) => {
    speculation.invalidate();
    const prompt = (event as { prompt?: unknown }).prompt;
    if (typeof prompt === "string") {
      state.currentObjective = truncateObjective(prompt.trim());
    }
    consider(ctx);
  });

  pi.on("turn_end", (_event, ctx) => {
    speculation.invalidate(settings.enabled);
    consider(ctx);
  });

  pi.on("session_before_compact", async (event, ctx) => {
    // Pi treats a thrown hook or an undefined result as permission to summarize.
    try {
      const guard = captureGuard(pi, ctx, event.signal);
      if (!permitsNative(guard)) speculation.invalidate(false);
      if (guard.mode !== "blocked" && settings.enabled) {
        const result = await handleCompaction(
          pi,
          event,
          ctx,
          settings,
          state,
          speculation,
          guard,
        );
        if (result && guard.isCurrent()) return result;
      }
      if (permitsNative(guard)) return;
    } catch {
      // Even setup, logging and UI failures must not unlock Pi's native fallback.
    }
    if (!event.signal.aborted)
      warn(
        ctx,
        "Compaction cancelled. Check Neuralyzer and the configured verbatim planner, or start a new session.",
      );
    return { cancel: true };
  });

  pi.on("session_before_tree", (event, ctx) => {
    if (
      !event.preparation.userWantsSummary ||
      !event.preparation.entriesToSummarize.length
    )
      return;
    if (permitsNative(captureGuard(pi, ctx, event.signal))) return;
    warn(
      ctx,
      "Neuralyzer cannot protect Pi’s branch summary. Navigate again without summarizing.",
    );
    return { cancel: true };
  });

  pi.on("session_compact", (event) => {
    warned = false;
    const details = event.compactionEntry.details;
    if (isVerbatimDetails(details)) {
      state.lastCompaction = details;
      state.counters.compactions += 1;
      appendCompactionLog(pi, verbatimLogData(details));
    } else {
      appendCompactionLog(pi, nativeLogData(event));
    }
    speculation.invalidate(false);
  });

  pi.on("session_compact_failed", (event) => {
    appendCompactionLog(pi, failedLogData(event));
  });

  pi.on("session_tree", () => speculation.invalidate());
  pi.on("model_select", () => speculation.invalidate());
  pi.on("thinking_level_select", () => speculation.invalidate());
  pi.on("session_shutdown", () => speculation.invalidate(false));

  pi.registerCommand("verbatim-context", {
    description: "Show verbatim compaction status and last-run metrics",
    handler: async (_args, ctx) => {
      const models = loadExtensionModels(
        getAgentDir(),
        "pi-verbatim-compaction",
      );
      let planner = "unavailable";
      try {
        const selected = resolvePlannerModel(ctx);
        planner = `${selected.model.provider}/${selected.model.id}`;
      } catch {
        // No current model is available.
      }
      ctx.ui.notify(
        formatStatus(settings, state, planner, models.error),
        "info",
      );
    },
  });

  pi.registerCommand("verbatim-compact", {
    description: "Run Pi compaction through the verbatim strategy",
    handler: async (args, ctx) => {
      await ctx.waitForIdle();
      const customInstructions = args.trim();
      ctx.compact({
        ...(customInstructions ? { customInstructions } : {}),
        onComplete: () =>
          ctx.ui.notify("Verbatim compaction completed.", "info"),
        onError: (error) => ctx.ui.notify(error.message, "error"),
      });
    },
  });
}

function warn(ctx: ExtensionContext, message: string) {
  try {
    ctx.ui.notify(message, "warning");
  } catch {
    // Notification failure must not prevent cancellation.
  }
}

async function handleCompaction(
  pi: ExtensionAPI,
  event: SessionBeforeCompactEvent,
  ctx: ExtensionContext,
  settings: ExtensionSettings,
  state: RuntimeState,
  speculation: SpeculationController,
  guard: Guard,
): Promise<SessionBeforeCompactResult | undefined> {
  const compactionEvent = event;
  const prepared = prepareCompaction(compactionEvent, settings);
  if (prepared === undefined) {
    if (!permitsNative(guard)) throw new CompactionBlocked();
    state.counters.fallbacks += 1;
    appendCompactionLog(
      pi,
      verbatimFailedLogData("transcript preparation failed", event.reason),
    );
    return undefined;
  }

  if (ctx.hasUI)
    ctx.ui.setStatus("verbatim-compaction", "planning verbatim compaction");
  try {
    const speculative = await speculation.consume(
      compactionEvent,
      prepared,
      settings,
      ctx,
    );
    if (speculative !== undefined) return speculative.result;

    const foreground = await runForegroundCompaction(
      guard,
      compactionEvent,
      ctx,
      settings,
      (usage) => recordPlannerUsage(state, usage),
    );
    if (foreground === undefined) {
      if (!permitsNative(guard)) throw new CompactionBlocked();
      state.counters.fallbacks += 1;
      const message = "planner ranges did not meet the retention target";
      notifyFallback(ctx, settings, message);
      appendCompactionLog(pi, verbatimFailedLogData(message, event.reason));
      return undefined;
    }
    return foreground.result;
  } catch (error) {
    if (compactionEvent.signal.aborted) {
      return { cancel: true };
    }
    if (!permitsNative(guard)) throw error;
    state.counters.fallbacks += 1;
    const message = plannerErrorMessage(error);
    notifyFallback(ctx, settings, message);
    appendCompactionLog(pi, verbatimFailedLogData(message, event.reason));
    return undefined;
  } finally {
    if (ctx.hasUI) ctx.ui.setStatus("verbatim-compaction", undefined);
  }
}

function restoreState(ctx: ExtensionContext, state: RuntimeState): void {
  Object.assign(state.counters, {
    compactions: 0,
    fallbacks: 0,
    plannerResponses: 0,
    plannerInputTokens: 0,
    plannerOutputTokens: 0,
    plannerCostUsd: 0,
    speculationGenerated: 0,
    speculationHits: 0,
    speculationStale: 0,
    speculationErrors: 0,
  });
  state.lastCompaction = undefined;
  for (const entry of ctx.sessionManager.getBranch()) {
    if (entry.type !== "compaction" || !isVerbatimDetails(entry.details))
      continue;
    state.counters.compactions += 1;
    state.lastCompaction = entry.details;
  }
}

function isVerbatimDetails(value: unknown): value is VerbatimCompactionDetails {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return false;
  const details = value as Partial<VerbatimCompactionDetails>;
  return (
    details.strategy === STRATEGY &&
    details.strategyVersion === 1 &&
    typeof details.sourceTokens === "number" &&
    typeof details.outputTokens === "number" &&
    (details.planSource === "foreground" ||
      details.planSource === "speculative")
  );
}

function notifyFallback(
  ctx: ExtensionContext,
  settings: ExtensionSettings,
  message: string,
): void {
  if (settings.debug && ctx.hasUI) {
    ctx.ui.notify(`Verbatim compaction fell back to Pi: ${message}`, "warning");
  }
}

function plannerErrorMessage(error: unknown): string {
  if (error instanceof PlannerFailure) {
    const diagnostics = error.diagnostics;
    const shape = diagnostics
      ? [
          diagnostics.failureCategory,
          `stop=${diagnostics.stopReason}`,
          `chars=${diagnostics.outputCharacters}`,
          `lines=${diagnostics.outputLines}`,
          `range-lines=${diagnostics.rangeLikeLines}`,
          diagnostics.acceptedRangeRecords === undefined
            ? undefined
            : `accepted=${diagnostics.acceptedRangeRecords}`,
          diagnostics.discardedRangeRecords === undefined
            ? undefined
            : `discarded=${diagnostics.discardedRangeRecords}`,
          diagnostics.invalidRangeRecords
            ? `invalid=${diagnostics.invalidRangeRecords}`
            : undefined,
          diagnostics.outOfBoundsRangeRecords
            ? `out-of-bounds=${diagnostics.outOfBoundsRangeRecords}`
            : undefined,
          diagnostics.duplicateRangeRecords
            ? `duplicates=${diagnostics.duplicateRangeRecords}`
            : undefined,
          diagnostics.firstDiscardedRecord === undefined
            ? undefined
            : `first-discarded=${diagnostics.firstDiscardedRecord}`,
        ]
          .filter((value) => value !== undefined)
          .join(", ")
      : "";
    const message =
      error.reason === "model-error"
        ? "Planner provider returned an error."
        : error.message;
    return `${error.reason}: ${message}${shape ? ` (${shape})` : ""}`;
  }
  const kind =
    error instanceof TypeError
      ? "TypeError"
      : error instanceof RangeError
        ? "RangeError"
        : error instanceof SyntaxError
          ? "SyntaxError"
          : error instanceof Error
            ? "Error"
            : typeof error;
  return `unexpected-error (${kind}): Planner failed unexpectedly.`;
}

function recordPlannerUsage(state: RuntimeState, usage: Usage): void {
  state.counters.plannerResponses += 1;
  state.counters.plannerInputTokens += usage.input;
  state.counters.plannerOutputTokens += usage.output;
  state.counters.plannerCostUsd += usage.cost.total;
}

function formatStatus(
  settings: ExtensionSettings,
  state: RuntimeState,
  planner: string,
  modelError?: string,
): string {
  const last = state.lastCompaction;
  return [
    `Verbatim compaction: ${settings.enabled ? "enabled" : "disabled"}`,
    `Planner: ${planner}`,
    ...(modelError ? [`Planner model configuration: ${modelError}`] : []),
    `Retention target: ${(settings.retention.ratio * 100).toFixed(0)}%`,
    `Compactions: ${state.counters.compactions}`,
    `Native fallbacks: ${state.counters.fallbacks}`,
    `Speculation: ${settings.speculation.enabled ? "enabled" : "disabled"}`,
    `Speculation generated/hit/stale/error: ${state.counters.speculationGenerated}/${state.counters.speculationHits}/${state.counters.speculationStale}/${state.counters.speculationErrors}`,
    `Planner responses/tokens/cost: ${state.counters.plannerResponses} / ${state.counters.plannerInputTokens.toLocaleString()} in + ${state.counters.plannerOutputTokens.toLocaleString()} out / $${state.counters.plannerCostUsd.toFixed(4)}`,
    ...(last
      ? [
          "Last compaction:",
          `  ${last.sourceTokens.toLocaleString()} → ${last.outputTokens.toLocaleString()} estimated tokens`,
          `  ${last.deletedLines.toLocaleString()} lines removed in ${last.rangesApplied} ranges`,
          `  ${last.planSource} ${last.plannerProvider}/${last.plannerModel}, ${last.plannerLatencyMs}ms`,
        ]
      : ["Last compaction: none in this branch"]),
  ].join("\n");
}

function truncateObjective(value: string): string {
  if (value.length === 0) return "Continue the current coding task.";
  return value.length <= 6_000
    ? value
    : `${value.slice(0, 6_000)}\n[objective truncated]`;
}
