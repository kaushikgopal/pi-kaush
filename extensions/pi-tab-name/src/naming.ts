/**
 * Pure naming rules: which scrubbed keywords a prompt offers, the local name
 * they make, which ones the decision model chose, whether a chat model's
 * answer is a usable title, and when a Herdr tab label is still the default.
 *
 * Only keywords from `candidateWords` ever leave the machine; the prompt
 * itself never does.
 */

export const PROMPT_CHARS = 500;
/** Keywords kept from a prompt: all a remote model ever sees. */
export const MAX_CANDIDATES = 8;
/** Longer tokens look like keys, hashes or IDs rather than topic words. */
const MAX_WORD_CHARS = 24;
export const MIN_WORDS = 2;
export const PICK_COUNT = 3;
export const PICK_THRESHOLD = 0.5;
export const MAX_TITLE_WORDS = 6;
export const MAX_TITLE_CHARS = 50;

const STOPWORDS = new Set(
  `a about above after again all also am an and any are as at be because been
  before being below between both but by can could did do does doing done down
  during each either else even ever every few for from further get gets getting
  give go going gonna got had has have having he her here hers him his how i if
  in into is it its it's i'm i've i'll i'd just know let let's like look make
  me might more most much must my need no nor not now of off ok okay on once
  only or other our ours out over own please pls really same see she should
  so some something still such sure take than thank thanks that that's the
  their them then there there's these they thing things think this those
  through to too try under until up us use very via wanna want was we we're
  well were what what's when where which while who why will with would yes yet
  you your yours you're can't don't doesn't isn't won't wouldn't shouldn't
  couldn't hey hi hello help maybe actually basically since last old new
  better looks tell pull`.split(/\s+/),
);

/** Request verbs that rarely tell one session from another. */
const GENERIC = new Set(
  `add build can change check compare create debug do draft explain explore
  find fix figure implement improve investigate list migrate plan review
  run set setup show start summarize test update write`.split(/\s+/),
);

export interface Candidate {
  /** Word as it first appears in the prompt. */
  text: string;
  /** Position of its first appearance, used to keep prompt order. */
  index: number;
}
/**
 * The prompt as the user typed it, up to PROMPT_CHARS: only skill bodies Pi
 * expanded into it are removed. This is what an opted-in model receives.
 */
export function typedPrompt(prompt: string): string {
  return prompt
    .replace(/<skill\b[^>]*>[\s\S]*?<\/skill>/g, " ")
    .trim()
    .slice(0, PROMPT_CHARS);
}

/**
 * The typed part of a prompt with identifying fragments removed: expanded
 * skill bodies, code, links of any scheme, emails and @handles, paths, and
 * dotted names such as domains and hosts.
 */
export function promptText(prompt: string): string {
  return prompt
    .replace(/<skill\b[^>]*>[\s\S]*?<\/skill>/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/\b[a-z][a-z0-9+.-]*:[^\s:]\S*/gi, " ")
    .replace(/\S*@\S+/g, " ")
    .replace(/\S*[/\\]\S*/g, " ")
    .replace(/\S*[\p{L}\p{N}]\.[\p{L}\p{N}]\S*/gu, " ")
    .slice(0, PROMPT_CHARS)
    .trim();
}

/**
 * Distinct content keywords in prompt order, scrubbed of anything with a
 * digit (account numbers, dates, IDs) and of key-like long tokens. Fewer than
 * MIN_WORDS means wait for a later prompt.
 */
export function candidateWords(prompt: string): Candidate[] {
  const seen = new Set<string>();
  const words: Candidate[] = [];
  for (const match of prompt.matchAll(/[\p{L}\p{N}][\p{L}\p{N}.+#'_-]*/gu)) {
    const text = match[0].replace(/[.'_-]+$/, "");
    const key = text.toLowerCase();
    if (text.length < 2 || text.length > MAX_WORD_CHARS) continue;
    if (/\p{N}/u.test(text) || STOPWORDS.has(key) || seen.has(key)) continue;
    seen.add(key);
    words.push({ text, index: words.length });
    if (words.length === MAX_CANDIDATES) break;
  }
  return words;
}

/**
 * A name made on the machine: the first PICK_COUNT topic words, preferring
 * words other than generic request verbs, in prompt order.
 */
export function localName(words: readonly Candidate[]): string | undefined {
  const specific = words.filter((w) => !GENERIC.has(w.text.toLowerCase()));
  const picked = (specific.length >= MIN_WORDS ? specific : words).slice(
    0,
    PICK_COUNT,
  );
  return picked.length >= MIN_WORDS
    ? picked.map((w) => w.text).join(" ")
    : undefined;
}

/**
 * Picks the PICK_COUNT most likely topic words and returns them in prompt
 * order. Returns undefined when fewer than MIN_WORDS clear the threshold, so
 * an unsure decision model hands off to the next tier.
 */
export function pickWords(
  words: readonly Candidate[],
  probabilities: readonly (number | undefined)[],
): string | undefined {
  const picked = words
    .map((word, i) => ({ word, p: probabilities[i] ?? 0 }))
    .filter(({ p }) => p >= PICK_THRESHOLD)
    .sort((a, b) => b.p - a.p)
    .slice(0, PICK_COUNT)
    .sort((a, b) => a.word.index - b.word.index)
    .map(({ word }) => word.text);
  return picked.length >= MIN_WORDS ? picked.join(" ") : undefined;
}

/** A chat model's answer as a title, or undefined when it is not one. */
export function cleanTitle(raw: string): string | undefined {
  const line = raw
    .trim()
    .split("\n")[0]
    ?.replace(/^(title|name)\s*:\s*/i, "")
    .replace(/^["'`*\s]+|["'`*.!\s]+$/g, "")
    .trim();
  if (!line) return undefined;
  const words = line.split(/\s+/).length;
  if (words < MIN_WORDS || words > MAX_TITLE_WORDS) return undefined;
  if (line.length > MAX_TITLE_CHARS) return undefined;
  return line;
}

/** Neuralyzer's placeholders, such as `[PERSON_1]`, never belong in a name. */
export function stripPlaceholders(text: string): string {
  return text
    .replace(/\[[A-Z][A-Z_]*_[1-9][0-9]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The terminal title Pi itself shows for a named session. */
export function piTitle(name: string, folder: string): string {
  return `π - ${name} - ${folder}`;
}

/**
 * Herdr labels new tabs with their number. Any other label was set by hand,
 * except one this extension wrote earlier in Pi's title format.
 */
export function isDefaultHerdrLabel(label: string, number: number): boolean {
  return label === String(number) || label.startsWith("π - ");
}

/**
 * The first user prompt in a session branch with at least MIN_WORDS candidate
 * words, so a resumed session is named from how it began.
 */
export function firstPromptInHistory(
  entries: readonly unknown[],
): string | undefined {
  for (const entry of entries) {
    const message = (entry as { type?: string; message?: unknown }).message as
      | { role?: string; content?: unknown }
      | undefined;
    if ((entry as { type?: string }).type !== "message") continue;
    if (message?.role !== "user") continue;
    const text = promptText(textOf(message.content));
    if (candidateWords(text).length >= MIN_WORDS) return text;
  }
  return undefined;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((part) =>
      part?.type === "text" && typeof part.text === "string" ? [part.text] : [],
    )
    .join("\n");
}
