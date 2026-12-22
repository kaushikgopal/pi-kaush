/**
 * Model usage a child reports per assistant turn, in the shape the parent
 * records with `pi.appendUsage()` (Pi 1.11+) so footer cost and session stats
 * include subagents. Older Pi versions have no `appendUsage`; callers skip it.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { finiteNumber, isPlainRecord, nonEmptyString } from "./_parse.ts";

/** Pi's `Usage` for one assistant message. */
export interface TurnUsageDetail {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly totalTokens: number;
  readonly cost: {
    readonly input: number;
    readonly output: number;
    readonly cacheRead: number;
    readonly cacheWrite: number;
    readonly total: number;
  };
}

/** One child assistant turn: the model that ran it and what it used. */
export interface TurnUsageRecord {
  readonly provider: string;
  readonly model: string;
  readonly usage: TurnUsageDetail;
}

/** A record as `pi.appendUsage()` takes it. */
export interface SubagentUsageRecord extends TurnUsageRecord {
  readonly kind: "subagent";
  readonly note?: string;
}

export type AppendUsage = (record: SubagentUsageRecord) => void;

/**
 * Parses a Pi assistant message, or a stored record of the same shape.
 * Undefined when the model is unknown or the turn used nothing.
 */
export function parseTurnUsageRecord(
  value: unknown,
): TurnUsageRecord | undefined {
  if (!isPlainRecord(value) || !isPlainRecord(value.usage)) return undefined;
  const provider = nonEmptyString(value.provider);
  const model = nonEmptyString(value.model);
  if (!provider || !model) return undefined;
  const count = (field: unknown) => finiteNumber(field) ?? 0;
  const { usage } = value;
  const cost = isPlainRecord(usage.cost) ? usage.cost : {};
  const input = count(usage.input);
  const output = count(usage.output);
  const cacheRead = count(usage.cacheRead);
  const cacheWrite = count(usage.cacheWrite);
  const costInput = count(cost.input);
  const costOutput = count(cost.output);
  const costCacheRead = count(cost.cacheRead);
  const costCacheWrite = count(cost.cacheWrite);
  const costTotal =
    finiteNumber(cost.total) ??
    costInput + costOutput + costCacheRead + costCacheWrite;
  const totalTokens =
    finiteNumber(usage.totalTokens) ?? input + output + cacheRead + cacheWrite;
  if (totalTokens === 0 && costTotal === 0) return undefined;
  return {
    provider,
    model,
    usage: {
      input,
      output,
      cacheRead,
      cacheWrite,
      totalTokens,
      cost: {
        input: costInput,
        output: costOutput,
        cacheRead: costCacheRead,
        cacheWrite: costCacheWrite,
        total: costTotal,
      },
    },
  };
}

/**
 * The host's `pi.appendUsage`, or undefined on Pi versions that lack it.
 * The returned function throws whatever Pi throws, for example a stale
 * extension context; callers decide whether that is fatal.
 */
export function usageAppender(pi: ExtensionAPI): AppendUsage | undefined {
  // `appendUsage` arrived after this package's minimum Pi version.
  const candidate = (pi as { appendUsage?: unknown }).appendUsage;
  if (typeof candidate !== "function") return undefined;
  return (record) => {
    candidate.call(pi, record);
  };
}
