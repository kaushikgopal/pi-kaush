import {
  createEventBus,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
import { afterEach, expect, test, vi } from "vitest";
import activity from "../src/index.ts";

function setup() {
  const events = createEventBus();
  const handlers = new Map<
    string,
    (event: unknown, ctx: ExtensionContext) => void
  >();
  const commands = new Map<
    string,
    { handler: (args: string, ctx: ExtensionContext) => Promise<void> }
  >();
  type TestTool = {
    name: string;
    execute: (
      call: string,
      args: unknown,
      signal: AbortSignal | undefined,
      update: undefined,
      ctx: ExtensionContext,
    ) => Promise<unknown>;
  };
  const tools = new Map<string, TestTool>();
  const sendMessage = vi.fn();
  const setStatus = vi.fn();
  const notify = vi.fn();
  const confirm = vi.fn().mockResolvedValue(true);
  let panel: Component | undefined;
  const ctx = {
    cwd: process.cwd(),
    hasUI: true,
    ui: {
      theme: { fg: (_color: string, text: string) => text },
      setStatus,
      notify,
      confirm,
      custom: (factory: Function) =>
        new Promise<void>((resolve) => {
          panel = factory(
            { requestRender() {} },
            {
              fg: (_color: string, text: string) => text,
              bg: (_color: string, text: string) => text,
              bold: (text: string) => text,
            },
            {},
            resolve,
          );
        }),
    },
  } as unknown as ExtensionContext;
  activity({
    events,
    on: (
      name: string,
      handler: (event: unknown, ctx: ExtensionContext) => void,
    ) => handlers.set(name, handler),
    registerCommand: (
      name: string,
      command: {
        handler: (args: string, ctx: ExtensionContext) => Promise<void>;
      },
    ) => commands.set(name, command),
    registerShortcut() {},
    registerTool: (tool: TestTool) => tools.set(tool.name, tool),
    getActiveTools: () => ["bash"],
    sendMessage,
  } as unknown as ExtensionAPI);
  const fire = (name: string) => handlers.get(name)?.({}, ctx);
  fire("session_start");
  return {
    events,
    sendMessage,
    setStatus,
    notify,
    confirm,
    fire,
    run: (name: string, args: unknown) => {
      const tool = tools.get(name);
      if (!tool) throw new Error(`Missing tool: ${name}`);
      return tool.execute("call", args, undefined, undefined, ctx);
    },
    command: (name: string, args = "") => {
      const command = commands.get(name);
      if (!command) throw new Error(`Missing command: ${name}`);
      return command.handler(args, ctx);
    },
    input: (key: string) => {
      if (!panel?.handleInput) throw new Error("Panel not open");
      panel.handleInput(key);
    },
    text: () => panel?.render(100).join("\n"),
  };
}

afterEach(() => vi.useRealTimers());

test("counts timers and opt-in events and wakes once as a follow-up", async () => {
  vi.useFakeTimers();
  const h = setup();
  await h.run("schedule_wakeup", { seconds: 1, reminder: "check" });
  h.events.emit("activity:update", { id: "other", label: "External" });
  expect(h.setStatus.mock.calls).toEqual([
    ["priority:activity", "● 1"],
    ["priority:activity", "● 2"],
  ]);
  await vi.advanceTimersByTimeAsync(1000);
  expect(h.sendMessage.mock.calls).toEqual([
    [
      {
        customType: "activity",
        content: "Timer 1 elapsed: check",
        display: true,
      },
      { triggerTurn: true, deliverAs: "followUp" },
    ],
  ]);
  expect(h.setStatus).toHaveBeenLastCalledWith("priority:activity", "● 1");
  h.events.emit("activity:update", { id: "other", done: true });
  expect(h.setStatus).toHaveBeenLastCalledWith("priority:activity", undefined);
  await vi.advanceTimersByTimeAsync(5000);
  expect(h.sendMessage).toHaveBeenCalledOnce();
  h.fire("session_shutdown");
});

test("panel cancellation and shutdown cancel timers without waking", async () => {
  vi.useFakeTimers();
  const h = setup();
  await h.run("schedule_wakeup", { seconds: 1, reminder: "cancel me" });
  const panel = h.command("tasks");
  expect(h.text()).toContain("cancel me");
  h.input("c");
  expect(h.text()).toContain("No active tasks");
  h.input("\u001b");
  await panel;
  await h.run("schedule_wakeup", { seconds: 1, reminder: "shutdown" });
  h.fire("session_shutdown");
  expect(h.setStatus).toHaveBeenLastCalledWith("priority:activity", undefined);
  await vi.advanceTimersByTimeAsync(2000);
  expect(h.sendMessage).not.toHaveBeenCalled();
});

test("escape closes the panel without cancelling its timer", async () => {
  vi.useFakeTimers();
  const h = setup();
  await h.run("schedule_wakeup", { seconds: 1, reminder: "still active" });
  const panel = h.command("tasks");
  h.input("\u001b");
  await panel;
  expect(h.setStatus).toHaveBeenLastCalledWith("priority:activity", "● 1");
  await vi.advanceTimersByTimeAsync(1000);
  expect(h.sendMessage).toHaveBeenCalledOnce();
  h.fire("session_shutdown");
});

test("ignores invalid and duplicate external events and unsubscribes on shutdown", () => {
  const h = setup();
  for (const data of [
    null,
    {},
    { id: " ", label: "bad" },
    { id: 1, label: "bad" },
    { id: "x", label: " " },
    { id: "missing", done: true },
  ])
    h.events.emit("activity:update", data);
  expect(h.setStatus).not.toHaveBeenCalled();
  h.events.emit("activity:update", { id: "x", label: "First" });
  h.events.emit("activity:update", { id: "x", label: "Updated" });
  expect(h.setStatus.mock.calls).toEqual([["priority:activity", "● 1"]]);
  h.events.emit("activity:update", { id: "x", done: true });
  h.events.emit("activity:update", { id: "x", done: true });
  expect(h.setStatus.mock.calls).toEqual([
    ["priority:activity", "● 1"],
    ["priority:activity", undefined],
  ]);
  h.fire("session_shutdown");
  h.events.emit("activity:update", { id: "new", label: "ignored" });
  expect(h.setStatus).toHaveBeenCalledTimes(2);
});

test("shell approval denies execution; approved output never enters the wake", async () => {
  const h = setup();
  h.confirm.mockResolvedValueOnce(false);
  await expect(
    h.run("background_shell", { command: "printf denied" }),
  ).rejects.toThrow("Background command cancelled.");
  expect(h.setStatus).not.toHaveBeenCalled();
  expect(h.sendMessage).not.toHaveBeenCalled();
  await h.run("background_shell", { command: "printf secret-output; exit 7" });
  await vi.waitFor(() => expect(h.sendMessage).toHaveBeenCalledOnce());
  expect(h.sendMessage.mock.calls).toEqual([
    [
      {
        customType: "activity",
        content: "Background task 1: Exited with code 7",
        display: true,
      },
      { triggerTurn: true, deliverAs: "followUp" },
    ],
  ]);
  expect(h.setStatus).toHaveBeenLastCalledWith("priority:activity", undefined);
  h.fire("session_shutdown");
});

test("/bg reports completion without waking the agent", async () => {
  const h = setup();
  await h.command("bg", "printf background-output");
  await vi.waitFor(() =>
    expect(h.notify).toHaveBeenCalledWith(
      "Background task 1: Exited with code 0",
      "info",
    ),
  );
  expect(h.sendMessage).not.toHaveBeenCalled();
  expect(h.setStatus).toHaveBeenLastCalledWith("priority:activity", undefined);
  h.fire("session_shutdown");
});
