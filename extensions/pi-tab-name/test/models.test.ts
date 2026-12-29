import { expect, test } from "vitest";
import { rankAttempts, type ChatModelInfo } from "../src/models.ts";

function model(
  ref: string,
  input: number,
  output: number,
  subscription = false,
): ChatModelInfo {
  const [provider, ...id] = ref.split("/");
  return {
    provider: provider!,
    id: id.join("/"),
    input: ["text"],
    cost: { input, output },
    subscription,
  };
}

const keys = (attempts: ReturnType<typeof rankAttempts>) =>
  attempts.map((a) => `${a.kind}:${a.provider}/${a.id}`);

test("Flash-Lite leads, then the decision model, small models and Gemma", () => {
  const ranked = rankAttempts(
    [
      model("google/gemma-4-31b-it", 0, 0),
      model("google/gemini-3.5-flash", 1.5, 7.5),
      model("google/gemini-flash-lite-latest", 0.3, 2.5),
      model("openrouter/anthropic/claude-haiku-5.5", 0.1, 0.5),
      model("anthropic/claude-opus-5", 5, 25),
    ],
    { configured: [], hasDecision: true },
  );
  expect(keys(ranked)).toEqual([
    "chat:google/gemini-flash-lite-latest",
    "decision:google-decisions/gemini-decision-2",
    "chat:openrouter/anthropic/claude-haiku-5.5",
    "chat:google/gemma-4-31b-it",
  ]);
});

test("subscription logins come before cheaper paid models", () => {
  const ranked = rankAttempts(
    [
      model("openai/gpt-5.4-nano", 0.05, 0.4),
      model("openai-codex/gpt-6-luna", 0.1, 0.5, true),
    ],
    { configured: [], hasDecision: false },
  );
  expect(keys(ranked)).toEqual([
    "chat:openai-codex/gpt-6-luna",
    "chat:openai/gpt-5.4-nano",
  ]);
});

test("gemini is not mistaken for mini, and specialised variants are skipped", () => {
  const ranked = rankAttempts(
    [
      model("google/gemini-helium", 1.5, 7.5),
      model("openrouter/google/gemini-nano-banana-3", 0.1, 0.1),
      model("openai/gpt-6-luna-decisions", 0.1, 0),
      model("openai/gpt-4o-mini", 0.15, 0.6),
    ],
    { configured: [], hasDecision: false },
  );
  expect(keys(ranked)).toEqual(["chat:openai/gpt-4o-mini"]);
});

test("configured candidates go first, keep their thinking level, and are not repeated", () => {
  const ranked = rankAttempts(
    [
      model("google/gemini-flash-lite-latest", 0.3, 2.5),
      model("claude-code/claude-haiku-5-5", 0.1, 0.5),
    ],
    {
      configured: [
        { model: "claude-code/claude-haiku-5-5", thinkingLevel: "low" },
      ],
      hasDecision: false,
    },
  );
  expect(ranked).toEqual([
    {
      kind: "chat",
      provider: "claude-code",
      id: "claude-haiku-5-5",
      thinkingLevel: "low",
    },
    { kind: "chat", provider: "google", id: "gemini-flash-lite-latest" },
  ]);
});

test("a configured model outside the chat list is tried as a decision model", () => {
  const ranked = rankAttempts([], {
    configured: [{ model: "google-decisions/gemini-decision-1" }],
    hasDecision: true,
  });
  expect(keys(ranked)).toEqual([
    "decision:google-decisions/gemini-decision-1",
    "decision:google-decisions/gemini-decision-2",
  ]);
});

test("nothing logged in means nothing to try", () => {
  expect(rankAttempts([], { configured: [], hasDecision: false })).toEqual([]);
  expect(
    rankAttempts([], {
      configured: [{ model: "nonsense" }],
      hasDecision: false,
    }),
  ).toEqual([]);
});
