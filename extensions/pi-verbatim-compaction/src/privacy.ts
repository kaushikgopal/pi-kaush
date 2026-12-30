import { createRequire } from "node:module";
import type { guardV1 } from "@pi-kaush/pi-neuralyzer/guard";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { Usage } from "@earendil-works/pi-ai";
import { resolvePlannerModel, runPlanner } from "./planner.ts";
import type { PlannerInput, PlannerSettings, PlannerResult } from "./types.ts";

export type Guard = ReturnType<typeof guardV1>;

// A static import failure would prevent registration of both cancellation hooks.
// The official client is synchronous ESM on the supported Node and Bun runtimes.
export function captureGuard(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  signal?: AbortSignal,
): Guard {
  try {
    const client: typeof import("@pi-kaush/pi-neuralyzer/guard") =
      createRequire(import.meta.url)("@pi-kaush/pi-neuralyzer/guard");
    return client.guardV1(pi, ctx, signal);
  } catch {
    return {
      mode: "blocked",
      isCurrent: () => false,
      endedOff: () => false,
      run: async () => ({ status: "blocked" }),
    };
  }
}

export function permitsNative(guard: Guard): boolean {
  return (guard.mode === "absent" || guard.mode === "off") && guard.isCurrent();
}

export class CompactionBlocked extends Error {}

export async function guardedPlanner(
  guard: Guard,
  input: PlannerInput,
  settings: PlannerSettings,
  ctx: ExtensionContext,
  onResponse?: (usage: Usage) => void,
  selected = resolvePlannerModel(ctx),
): Promise<PlannerResult> {
  const protectedRun = !permitsNative(guard);
  if (!guard.isCurrent() || (protectedRun && !selected.configured))
    throw new CompactionBlocked();
  const leaf = ctx.sessionManager.getLeafId();
  const items = [{ id: "objective", text: input.objective }];
  if (input.customInstructions)
    items.push({ id: "focus", text: input.customInstructions });
  for (const line of input.transcript.lines) {
    if (
      selected.kind === "classifier" &&
      (!line.decisionRole || line.protected)
    )
      continue;
    items.push({ id: "line-" + line.id, text: line.text });
  }

  const result = await guard.run(
    { model: selected.model, configured: selected.configured, items },
    async ({ model, items: fields, signal }) => {
      if (
        ctx.sessionManager.getLeafId() !== leaf ||
        signal.aborted ||
        fields.length !== items.length ||
        items.some((item, i) => item.id !== fields[i]?.id)
      )
        throw new CompactionBlocked();
      if (
        protectedRun &&
        resolvePlannerModel(ctx).configured !== selected.configured
      )
        throw new CompactionBlocked();
      const texts = new Map(fields.map(({ id, text }) => [id, text]));
      const lines = input.transcript.lines.map((line) => {
        const text = texts.get("line-" + line.id) ?? "";
        if (protectedRun && /[\r\n]/.test(text)) throw new CompactionBlocked();
        return { ...line, text };
      });
      // Line IDs and decision spans are local positions. Never number scrubbed prose
      // by splitting it again, or use it as the source of the persisted summary.
      const request: PlannerInput = {
        objective: fields[0].text,
        customInstructions: texts.get("focus"),
        targetRetainedTokens: input.targetRetainedTokens,
        transcript: {
          ...input.transcript,
          lines,
          text: lines.map((line) => line.text).join("\n"),
          numberedText: lines
            .map((line) => line.id + "→" + line.text)
            .join("\n"),
        },
      };
      try {
        const plan = await runPlanner(
          request,
          settings,
          ctx,
          signal,
          onResponse,
          model.type === "classifier"
            ? { kind: "classifier", model }
            : { kind: "chat", model },
          protectedRun,
        );
        return { plan };
      } catch (error) {
        // Preserve normal planner diagnostics and fallback only for off/absent.
        return { error };
      }
    },
  );
  if (
    result.status !== "sent" ||
    !guard.isCurrent() ||
    ctx.sessionManager.getLeafId() !== leaf
  )
    throw new CompactionBlocked();
  if ("error" in result.value) throw result.value.error;
  return result.value.plan;
}
