import { expect, test } from "vitest";
import { parseModelRef, pickRemoteModel } from "../src/models.ts";

const chat = new Set(["google/flash-lite", "claude-code/haiku"]);
const decision = new Set(["google-decisions/gemini-decision-2"]);
const pick = (configured: Parameters<typeof pickRemoteModel>[0]) =>
  pickRemoteModel(
    configured,
    (p, id) => chat.has(`${p}/${id}`),
    (p, id) => decision.has(`${p}/${id}`),
  );

test("nothing configured means no remote model", () => {
  expect(pick([])).toBeUndefined();
});

test("the first usable configured model wins and keeps its thinking level", () => {
  expect(
    pick([
      { model: "openai/not-logged-in" },
      { model: "claude-code/haiku", thinkingLevel: "low" },
      { model: "google/flash-lite" },
    ]),
  ).toEqual({
    kind: "chat",
    provider: "claude-code",
    id: "haiku",
    configured: "claude-code/haiku",
    thinkingLevel: "low",
  });
});

test("a configured decision model is recognised", () => {
  expect(pick([{ model: "google-decisions/gemini-decision-2" }])).toEqual({
    kind: "decision",
    provider: "google-decisions",
    id: "gemini-decision-2",
    configured: "google-decisions/gemini-decision-2",
  });
});

test("nothing usable or malformed means no remote model", () => {
  expect(pick([{ model: "nonsense" }, { model: "a/b" }])).toBeUndefined();
});

test("model IDs may contain slashes", () => {
  expect(parseModelRef("openrouter/anthropic/haiku")).toEqual({
    provider: "openrouter",
    id: "anthropic/haiku",
  });
});
