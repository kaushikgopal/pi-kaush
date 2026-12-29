/**
 * Which models to try, in order, from the ones the user is logged into.
 * Pure: the registry facts arrive as plain data.
 */

export const PREFERRED_CHAT = "google/gemini-flash-lite-latest";
export const DECISION_MODEL = "google-decisions/gemini-decision-2";
export const MAX_ATTEMPTS = 3;

/** Small, cheap model lines. Delimiters keep `gemini` from matching `mini`. */
const SMALL =
  /(?:^|[-/~._])(?:flash-lite|haiku|luna|nano|mini)(?=$|[-/~._\d])/i;
const FREE_FALLBACK = /(?:^|[-/~._])gemma(?=$|[-/~._\d])/i;
/** Specialised variants that share a small model's name but can't title text. */
const SPECIALISED =
  /banana|decision|image|audio|tts|realtime|embed|transcri|search|health/i;

export interface ChatModelInfo {
  provider: string;
  id: string;
  input: readonly string[];
  /** USD per million tokens, from Pi's catalog. */
  cost: { input: number; output: number };
  /** Logged in through a subscription, so a request adds no charge. */
  subscription: boolean;
}

export interface Attempt {
  kind: "chat" | "decision";
  provider: string;
  id: string;
  /** From a profiles.yaml candidate; otherwise the model gets no thinking. */
  thinkingLevel?: string;
}

/** A `profiles.yaml` candidate: `provider/id` plus an optional thinking level. */
export interface ConfiguredModel {
  model: string;
  thinkingLevel?: string;
}

export function modelKey(m: { provider: string; id: string }): string {
  return `${m.provider}/${m.id}`;
}

/** Splits `provider/id`; model IDs may themselves contain slashes. */
export function parseModelRef(
  ref: string | undefined,
): { provider: string; id: string } | undefined {
  const trimmed = ref?.trim() ?? "";
  const slash = trimmed.indexOf("/");
  if (slash <= 0 || slash === trimmed.length - 1) return undefined;
  return { provider: trimmed.slice(0, slash), id: trimmed.slice(slash + 1) };
}

/** Approximate price of one name: ~500 input tokens, ~20 output tokens. */
function namePrice(m: ChatModelInfo): number {
  return m.cost.input * 500 + m.cost.output * 20;
}

/**
 * Orders the attempts: configured candidates, Flash-Lite, the decision model,
 * other small models (subscription logins first, then by catalog price), then
 * Gemma. Models absent from `available` are skipped, except configured
 * candidates and the decision model, which the caller resolves itself.
 */
export function rankAttempts(
  available: readonly ChatModelInfo[],
  options: { configured: readonly ConfiguredModel[]; hasDecision: boolean },
): Attempt[] {
  const chat = new Map(
    available
      .filter((m) => m.input.includes("text") && !SPECIALISED.test(m.id))
      .map((m) => [modelKey(m), m]),
  );
  const attempts: Attempt[] = [];
  const seen = new Set<string>();
  const add = (attempt: Attempt) => {
    const key = modelKey(attempt);
    if (seen.has(key)) return;
    seen.add(key);
    attempts.push(attempt);
  };

  for (const { model, thinkingLevel } of options.configured) {
    const parsed = parseModelRef(model);
    if (!parsed) continue;
    add({
      kind: chat.has(modelKey(parsed)) ? "chat" : "decision",
      ...parsed,
      ...(thinkingLevel ? { thinkingLevel } : {}),
    });
  }
  const preferred = chat.get(PREFERRED_CHAT);
  if (preferred) add({ kind: "chat", ...ref(preferred) });
  if (options.hasDecision) {
    add({ kind: "decision", ...parseModelRef(DECISION_MODEL)! });
  }

  const byCheapest = (a: ChatModelInfo, b: ChatModelInfo) =>
    Number(b.subscription) - Number(a.subscription) ||
    namePrice(a) - namePrice(b) ||
    modelKey(a).localeCompare(modelKey(b));
  const pool = [...chat.values()];
  for (const m of pool.filter((m) => SMALL.test(m.id)).sort(byCheapest)) {
    add({ kind: "chat", ...ref(m) });
  }
  for (const m of pool
    .filter((m) => FREE_FALLBACK.test(m.id))
    .sort(byCheapest)) {
    add({ kind: "chat", ...ref(m) });
  }
  return attempts;
}

function ref(m: ChatModelInfo): { provider: string; id: string } {
  return { provider: m.provider, id: m.id };
}
