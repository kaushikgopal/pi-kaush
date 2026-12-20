import { describe, expect, it } from "vitest";
import { runShell } from "../src/shell.ts";

describe("runShell", () => {
  it("captures output separately from the exit status", async () => {
    let updates = 0;
    const job = runShell(
      "printf 'hello'; printf ' error' >&2; exit 7",
      process.cwd(),
      new AbortController().signal,
      () => updates++,
    );

    expect(await job.finished).toBe("Exited with code 7");
    expect(job.detail()).toContain("hello");
    expect(job.detail()).toContain(" error");
    expect(updates).toBeGreaterThan(0);
  });

  it("keeps a bounded UTF-8 tail", async () => {
    const job = runShell(
      "printf 'start'; head -c 20000 /dev/zero | tr '\\0' x; printf '🌍end'",
      process.cwd(),
      new AbortController().signal,
      () => {},
    );
    expect(await job.finished).toBe("Exited with code 0");
    expect(Buffer.byteLength(job.detail())).toBeLessThanOrEqual(16 * 1024);
    expect(job.detail()).not.toContain("start");
    expect(job.detail()).toMatch(/🌍end$/);
    expect(job.detail()).not.toContain("�");
  });

  it("cancels a running process", async () => {
    const controller = new AbortController();
    let outputReady: () => void = () => {};
    const ready = new Promise<void>((resolve) => {
      outputReady = resolve;
    });
    const job = runShell(
      "printf ready; sleep 30",
      process.cwd(),
      controller.signal,
      outputReady,
    );
    await ready;
    controller.abort();
    expect(await job.finished).toBe("Cancelled");
    expect(job.detail()).toBe("ready");
  });

  it("handles pre-aborted signals and launch failures without rejecting", async () => {
    const controller = new AbortController();
    controller.abort();
    expect(
      await runShell("printf no", process.cwd(), controller.signal, () => {})
        .finished,
    ).toBe("Cancelled");
    expect(
      await runShell(
        "printf no",
        "/nonexistent-pi-activity-cwd",
        new AbortController().signal,
        () => {},
      ).finished,
    ).toBe("Failed to run command");
  });
});
