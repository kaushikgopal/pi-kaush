import { expect, test } from "vitest";
import {
  candidateWords,
  cleanTitle,
  isDefaultHerdrLabel,
  localName,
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

test("scrubbing removes identifying fragments before any word is kept", () => {
  const words = candidateWords(
    promptText(
      "email jane@acme.com about invoice 48213 for the Chase card, see ~/docs/tax.pdf, `sk-live-abc` and ssh://host/x",
    ),
  ).map((w) => w.text);
  expect(words).toEqual(["email", "invoice", "Chase", "card"]);
});

test("keys, hashes and long tokens are never keywords", () => {
  const words = candidateWords(
    "deploy aB3dE5fG7hI9jK1lM3nO5pQ7rS9tU1 with token abcdefghijklmnopqrstuvwxyz",
  ).map((w) => w.text);
  expect(words).toEqual(["deploy", "token"]);
});

test("at most eight keywords leave the prompt", () => {
  expect(
    candidateWords(
      "alpha bravo charlie delta echo foxtrot golf hotel india juliet",
    ),
  ).toHaveLength(8);
});

test("local names skip generic request verbs when they can", () => {
  expect(localName(candidateWords("fix the flaky checkout tests in ci"))).toBe(
    "flaky checkout tests",
  );
  expect(localName(candidateWords("review and fix"))).toBe("review fix");
  expect(localName(candidateWords("hi"))).toBeUndefined();
});

test("handles, bare domains and links without // are scrubbed", () => {
  const words = candidateWords(
    promptText(
      "ask @alice about internal.example.com, mailto:bob@x.io, file:secrets urn:isbn:123 and C:\\Users\\kg\\tax",
    ),
  ).map((w) => w.text);
  expect(words).toEqual(["ask"]);
});
