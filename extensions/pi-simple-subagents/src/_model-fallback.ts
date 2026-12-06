/**
 * Mid-run model fallback for subagent children.
 *
 * A child starts on one candidate from its execution profile. The parent
 * passes the candidates after it in `PI_SUBAGENT_MODEL_FALLBACKS`. When a
 * model turn fails and Pi will not retry it again, the child switches its own
 * session to the next candidate and asks Pi for one more turn. The session
 * keeps every completed tool call and result, so the new model continues the
 * same task instead of starting over.
 *
 * The parent still owns fallback before any tool runs: a bounded run relaunches
 * the next candidate in a fresh process, and an interactive worker relaunches
 * its initial assignment in a fresh session. The child defers to that path so
 * one failure never walks the candidate list twice.
 */
import {
  isContextOverflow,
  type AssistantMessage,
} from "@earendil-works/pi-ai";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
  decodeModelFallbacks,
  MODEL_FALLBACKS_ENV,
  parseModelSpec,
} from "./_delegation.ts";

export const MODEL_FALLBACK_MESSAGE_TYPE = "subagent-model-fallback";

const FALLBACK_ERROR_PREVIEW_CHARS = 500;

/**
 * True when the failed run should continue on the next candidate.
 *
 * This rule is deliberately broad. It falls back on any model error that Pi
 * gave up on: account and quota limits, auth failures, unknown models, and
 * transient errors that outlasted Pi's own retries (`retry.maxRetries`). It
 * reads no provider error text, because quota wording differs by provider and
 * changes without notice; Pi's retry classification already ran before this
 * point. It skips context overflow, which Pi handles by compacting and which a
 * different model's smaller window could make worse, and runs that ended
 * without an error (completed or aborted).
 *
 * REVISIT (future agents): the broad rule also switches models for errors no
 * model can fix, such as a malformed request (HTTP 400) or a content-policy
 * refusal. Each such switch wastes one turn on the next candidate before the
 * run fails. If transcripts show wasted switches, exclude those errors here
 * with a short, documented pattern list instead of widening this function.
 * Also consider: remembering an exhausted provider across runs so new
 * children skip it until its quota resets (not implemented; today each new
 * child starts on its first candidate again).
 */
export function shouldFallBack(input: {
  readonly outcome: "completed" | "aborted" | "error";
  readonly lastAssistant: AssistantMessage | undefined;
  readonly contextWindow: number;
  /** The parent will relaunch on the next candidate itself. */
  readonly parentWillRelaunch: boolean;
}): boolean {
  if (input.outcome !== "error") return false;
  const message = input.lastAssistant;
  if (message?.stopReason !== "error") return false;
  if (isContextOverflow(message, input.contextWindow)) return false;
  return !input.parentWillRelaunch;
}

function formatModel(ctx: ExtensionContext): string {
  return ctx.model
    ? `${ctx.model.provider}/${ctx.model.id}`
    : "the previous model";
}

/** Switches the session to `ref`; false when Pi cannot resolve or authenticate it. */
async function switchModel(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  ref: string,
): Promise<boolean> {
  const { model: qualified, thinkingLevel } = parseModelSpec(ref);
  const slash = qualified.indexOf("/");
  if (slash <= 0) return false;
  const model = ctx.modelRegistry.find(
    qualified.slice(0, slash),
    qualified.slice(slash + 1),
  );
  if (!model) return false;
  try {
    if (!(await pi.setModel(model))) return false;
  } catch {
    return false;
  }
  if (thinkingLevel) pi.setThinkingLevel(thinkingLevel);
  return true;
}

function fallbackNotice(from: string, to: string, error: string): string {
  const reason = error.trim()
    ? error.slice(0, FALLBACK_ERROR_PREVIEW_CHARS)
    : "unknown error";
  return [
    `The previous model (${from}) stopped with an error: ${reason}`,
    `This session now runs on ${to}.`,
    "Continue the current task from where it stopped. Do not redo steps that already completed.",
  ].join("\n");
}

export interface ModelFallbackOptions {
  /** Candidates after the starting model, in profile order. */
  readonly fallbacks: readonly string[];
  readonly parentWillRelaunch: () => boolean;
}

/** Registers the fallback hooks; a child with no remaining candidates registers nothing. */
export function registerModelFallback(
  pi: ExtensionAPI,
  options: ModelFallbackOptions,
): void {
  const remaining = [...options.fallbacks];
  if (remaining.length === 0) return;
  let lastAssistant: AssistantMessage | undefined;
  pi.on("message_end", (event) => {
    if (event.message.role === "assistant")
      // SAFETY: Pi's assistant agent messages are pi-ai AssistantMessages.
      lastAssistant = event.message as AssistantMessage;
  });
  pi.on("agent_before_settle", async (event, ctx) => {
    if (
      remaining.length === 0 ||
      !shouldFallBack({
        outcome: event.outcome,
        lastAssistant,
        contextWindow: ctx.model?.contextWindow ?? 0,
        parentWillRelaunch: options.parentWillRelaunch(),
      })
    )
      return;
    const from = formatModel(ctx);
    const error = lastAssistant?.errorMessage ?? "";
    // A candidate Pi cannot resolve or authenticate is skipped, not retried.
    while (remaining.length > 0) {
      const ref = remaining.shift()!;
      if (!(await switchModel(pi, ctx, ref))) continue;
      return {
        entries: [
          ...event.entries,
          {
            type: "custom_message" as const,
            customType: MODEL_FALLBACK_MESSAGE_TYPE,
            content: fallbackNotice(from, ref, error),
            display: true,
          },
        ],
        continue: true,
      };
    }
    return undefined;
  });
}

/**
 * Bounded children: the parent relaunches the next candidate in a fresh
 * process only while the child shows no tool activity, so fall back here
 * only after it. Mirrors the parent's `isDelegatedToolActivity`: a tool call
 * in an assistant message counts, even when that message failed.
 */
export function registerBoundedModelFallback(
  pi: ExtensionAPI,
  env: NodeJS.ProcessEnv = process.env,
): void {
  let toolActivity = false;
  pi.on("message_end", (event) => {
    const message = event.message;
    if (
      message.role === "toolResult" ||
      (message.role === "assistant" &&
        message.content.some((part) => part.type === "toolCall"))
    )
      toolActivity = true;
  });
  registerModelFallback(pi, {
    fallbacks: decodeModelFallbacks(env[MODEL_FALLBACKS_ENV]),
    parentWillRelaunch: () => !toolActivity,
  });
}
