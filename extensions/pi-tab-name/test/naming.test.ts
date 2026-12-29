import { expect, test } from "vitest";
import {
  candidateWords,
  cleanTitle,
  isDefaultHerdrLabel,
  pickWords,
  promptText,
} from "../src/naming.ts";

test("candidate words drop filler, duplicates, URLs and skill bodies", () => {
  const prompt = promptText(
    '<skill name="tdd">long skill body about tests</skill> can you help me fix the Postgres lock, the postgres lock on orders? see https://x.dev/a',
  );
  expect(candidateWords(prompt).map((w) => w.text)).toEqual([
    "fix",
    "Postgres",
    "lock",
    "orders",
  ]);
});

test("short prompts offer too few words to name a session", () => {
  expect(candidateWords("hi")).toEqual([]);
  expect(candidateWords("ok go on, thanks")).toEqual([]);
});

test("picked words keep prompt order", () => {
  const words = candidateWords("migrate postgres orders table locks");
  expect(pickWords(words, [0.2, 0.9, 0.8, 0.1, 0.95])).toBe(
    "postgres orders locks",
  );
});

test("an unsure decision model yields no name", () => {
  const words = candidateWords("draft changes description");
  expect(pickWords(words, [0.9, 0.3, 0.1])).toBeUndefined();
});

test("chat answers become titles only when short and plain", () => {
  expect(cleanTitle('"Postgres orders lock."\n')).toBe("Postgres orders lock");
  expect(cleanTitle("Title: Firefox adapter PR")).toBe("Firefox adapter PR");
  expect(cleanTitle("")).toBeUndefined();
  expect(cleanTitle("ok")).toBeUndefined();
  expect(
    cleanTitle("Here is a title for your request about the lock"),
  ).toBeUndefined();
});

test("herdr tab labels count as default only when numbered or ours", () => {
  expect(isDefaultHerdrLabel("3", 3)).toBe(true);
  expect(isDefaultHerdrLabel("π - old name - api", 3)).toBe(true);
  expect(isDefaultHerdrLabel("logs", 3)).toBe(false);
  expect(isDefaultHerdrLabel("2", 3)).toBe(false);
});
