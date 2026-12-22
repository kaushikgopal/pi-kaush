import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  appendUsageJournal,
  managedPaths,
  readUsageCursor,
  readUsageJournal,
  writeUsageCursor,
} from "../src/_managed-store.ts";
import { parseTurnUsageRecord, usageAppender } from "../src/_usage-record.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    fs.rmSync(root, { recursive: true, force: true });
});

function assistant(total: number) {
  return {
    role: "assistant",
    provider: "anthropic",
    model: "claude",
    usage: {
      input: 10,
      output: 5,
      cacheRead: 1,
      cacheWrite: 2,
      totalTokens: 18,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total },
    },
  };
}

describe("subagent usage record", () => {
  test("parses an assistant turn and ignores turns with no model or no usage", () => {
    expect(parseTurnUsageRecord(assistant(0.25))).toEqual({
      provider: "anthropic",
      model: "claude",
      usage: {
        input: 10,
        output: 5,
        cacheRead: 1,
        cacheWrite: 2,
        totalTokens: 18,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.25 },
      },
    });
    expect(
      parseTurnUsageRecord({ ...assistant(0.25), provider: undefined }),
    ).toBeUndefined();
    expect(
      parseTurnUsageRecord({
        ...assistant(0),
        usage: { totalTokens: 0, cost: { total: 0 } },
      }),
    ).toBeUndefined();
  });

  test("usageAppender is absent on a Pi without appendUsage", () => {
    expect(usageAppender({} as never)).toBeUndefined();
    const seen: unknown[] = [];
    const pi = {
      appendUsage(this: unknown, record: unknown) {
        seen.push([this === pi, record]);
      },
    };
    usageAppender(pi as never)?.({ kind: "subagent" } as never);
    expect(seen).toEqual([[true, { kind: "subagent" }]]);
  });

  test("the journal hands out each complete line once, across appends by later boots", () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "usage-journal-"));
    roots.push(dir);
    const { usageJournal, usageCursor } = managedPaths(dir);
    const first = parseTurnUsageRecord(assistant(0.1))!;
    const second = parseTurnUsageRecord(assistant(0.2))!;
    appendUsageJournal(usageJournal, first);

    let read = readUsageJournal(usageJournal, readUsageCursor(usageCursor));
    expect(read.records.map((entry) => entry.turn)).toEqual([first]);
    writeUsageCursor(usageCursor, read.lines);

    // A resumed worker appends to the same journal; a partial line waits.
    appendUsageJournal(usageJournal, second);
    fs.appendFileSync(usageJournal, '{"provider":"x"');
    read = readUsageJournal(usageJournal, readUsageCursor(usageCursor));
    expect(read.records.map((entry) => entry.turn)).toEqual([second]);
    writeUsageCursor(usageCursor, read.lines);

    read = readUsageJournal(usageJournal, readUsageCursor(usageCursor));
    expect(read.records).toEqual([]);
  });
});
