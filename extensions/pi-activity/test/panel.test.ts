import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
import { visibleWidth } from "@earendil-works/pi-tui";
import { afterEach, expect, test, vi } from "vitest";
import { showTasks } from "../src/panel.ts";
import type { Task, TaskSource } from "../src/tasks.ts";

function harness(initial: Task[]) {
  let items = initial;
  let listener: ((outputId?: string) => void) | undefined;
  let component: (Component & { dispose?(): void }) | undefined;
  let complete: (() => void) | undefined;
  const requestRender = vi.fn();
  const source: TaskSource = {
    list: () => items,
    subscribe: (refresh) => {
      listener = refresh;
      return () => {
        listener = undefined;
      };
    },
  };
  const ctx = {
    ui: {
      custom: (factory: Function, options: unknown) => {
        expect(options).toMatchObject({ overlay: true });
        return new Promise<void>((resolve) => {
          complete = resolve;
          component = factory(
            { requestRender },
            {
              fg: (_color: string, text: string) => text,
              bg: (_color: string, text: string) => text,
              bold: (text: string) => text,
            },
            {},
            resolve,
          );
        });
      },
    },
  } as unknown as ExtensionContext;
  const result = showTasks(ctx, source);
  if (!component) throw new Error("component not created");
  const panel = component;
  return {
    panel,
    result,
    requestRender,
    update(next: Task[], notify = true) {
      items = next;
      if (notify) listener?.();
    },
    output: (id: string) => listener?.(id),
    isSubscribed: () => listener !== undefined,
    dispose() {
      panel.dispose?.();
      complete?.();
    },
    input(key: string) {
      panel.handleInput?.(key);
    },
    text(width = 80) {
      return panel
        .render(width)
        .map((line) => line.trim())
        .join("\n");
    },
  };
}

afterEach(() => vi.useRealTimers());

test("frames even a single task with native borders and padding", async () => {
  const h = harness([{ id: "a", label: "Build", startedAt: 0 }]);
  const rows = h.panel.render(52);
  expect(rows[0]).toBe("─".repeat(52));
  expect(rows.at(-1)).toBe(rows[0]);
  expect(rows[1]).toBe(" ".repeat(52));
  expect(rows[2]).toContain("  Background tasks");
  expect(rows[4]).toContain("  → Build");
  h.dispose();
  await h.result;
});

test("updates live, inspects, cancels the selected task and closes", async () => {
  const cancel = vi.fn();
  const h = harness([
    { id: "a", label: "First", startedAt: 0 },
    {
      id: "b",
      label: "Second",
      startedAt: 0,
      detail: () => "old\nrow1\nrow2\nDetails",
      cancel,
    },
  ]);
  h.input("\u001b[B");
  h.input("\r");
  expect(h.text()).toContain("→ Second\nStarted ");
  expect(h.text()).toContain("\nrow1\nrow2\nDetails");
  expect(h.text()).not.toContain("old");
  h.input("c");
  expect(cancel).toHaveBeenCalledOnce();
  h.update([{ id: "a", label: "Updated", startedAt: 0 }]);
  expect(h.text()).toContain("Updated");
  expect(h.text()).not.toContain("Details");
  h.input("\u001b");
  await h.result;
  expect(h.isSubscribed()).toBe(false);
});

test("never cancels a different task when selection disappears before notification", async () => {
  const cancel = vi.fn();
  const h = harness([{ id: "a", label: "First", startedAt: 0 }]);
  h.update([{ id: "b", label: "Replacement", startedAt: 0, cancel }], false);
  h.input("c");
  expect(cancel).not.toHaveBeenCalled();
  h.input("\u001b[B");
  h.input("c");
  expect(cancel).toHaveBeenCalledOnce();
  h.dispose();
  await h.result;
});

test("sanitizes task text and fits narrow widths", async () => {
  const h = harness([
    {
      id: "a",
      label: "wide界\u001b[31mred\nnext\u009b",
      startedAt: 0,
      detail: () => "hi\u001b]0;bad\u0007there\r!",
    },
  ]);
  h.input("\r");
  expect(h.text()).toContain("wide界red next");
  expect(h.text()).toContain("hithere !");
  for (const width of [0, 1, 2, 8, 20]) {
    for (const line of h.panel.render(width))
      expect(visibleWidth(line)).toBeLessThanOrEqual(width);
  }
  h.dispose();
  await h.result;
});

test("only redraws for output being inspected", async () => {
  const h = harness([
    { id: "a", label: "Shell", startedAt: 0, detail: () => "log" },
  ]);
  h.output("a");
  expect(h.requestRender).not.toHaveBeenCalled();
  h.input("\r");
  h.requestRender.mockClear();
  h.output("b");
  expect(h.requestRender).not.toHaveBeenCalled();
  h.output("a");
  expect(h.requestRender).toHaveBeenCalledOnce();
  h.dispose();
  await h.result;
});

test("refreshes remaining time only while the overlay is open", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const h = harness([{ id: "a", label: "Timer", startedAt: 0, dueAt: 65000 }]);
  expect(h.text()).toContain("1:05 remaining");
  vi.advanceTimersByTime(1000);
  expect(h.text()).toContain("1:04 remaining");
  expect(h.requestRender).toHaveBeenCalled();
  h.input("\u001b");
  await h.result;
  h.requestRender.mockClear();
  vi.advanceTimersByTime(3000);
  expect(h.requestRender).not.toHaveBeenCalled();
  expect(h.isSubscribed()).toBe(false);
});
