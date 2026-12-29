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

export type Attempt =
  | { kind: "chat"; provider: string; id: string }
  | { kind: "decision"; provider: string; id: string };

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
 * Orders the attempts: an explicit choice, Flash-Lite, the decision model,
 * other small models (subscription logins first, then by catalog price), then
 * Gemma. Models absent from `available` are skipped, except the explicit
 * choice and the decision model, which the caller resolves itself.
 */
export function rankAttempts(
  available: readonly ChatModelInfo[],
  options: { override?: string; hasDecision: boolean },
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

  const override = parseModelRef(options.override);
  if (override) {
    add({
      kind: chat.has(modelKey(override)) ? "chat" : "decision",
      ...override,
    });
  }
  const preferred = chat.get(PREFERRED_CHAT);
  if (preferred) add({ kind: "chat", ...preferred });
  if (options.hasDecision) {
    add({ kind: "decision", ...parseModelRef(DECISION_MODEL)! });
  }

  const byCheapest = (a: ChatModelInfo, b: ChatModelInfo) =>
    Number(b.subscription) - Number(a.subscription) ||
    namePrice(a) - namePrice(b) ||
    modelKey(a).localeCompare(modelKey(b));
  const pool = [...chat.values()];
  for (const m of pool.filter((m) => SMALL.test(m.id)).sort(byCheapest)) {
    add({ kind: "chat", ...m });
  }
  for (const m of pool
    .filter((m) => FREE_FALLBACK.test(m.id))
    .sort(byCheapest)) {
    add({ kind: "chat", ...m });
  }
  return attempts.map(({ kind, provider, id }) => ({ kind, provider, id }));
}
