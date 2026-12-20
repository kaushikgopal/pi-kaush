import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { showTasks } from "./panel.ts";
import { runShell } from "./shell.ts";
import { createTasks } from "./tasks.ts";

const statusKey = "priority:activity";

export default function activity(pi: ExtensionAPI) {
  let session: ExtensionContext | undefined;
  let nextId = 0;
  let panelOpen = false;
  const tasks = createTasks(showCount);

  function showCount(count: number) {
    if (!session?.hasUI) return;
    const { ui } = session;
    ui.setStatus(
      statusKey,
      count ? `${ui.theme.fg("warning", "●")} ${count}` : undefined,
    );
  }

  async function openPanel() {
    if (!session?.hasUI || panelOpen) return;
    panelOpen = true;
    try {
      await showTasks(session, tasks);
    } finally {
      panelOpen = false;
    }
  }

  pi.on("session_start", (_event, ctx) => {
    session = ctx;
    // Another extension may have reported work in an earlier session_start handler.
    const count = tasks.list().length;
    if (count) showCount(count);
  });
  const stopReports = pi.events.on("activity:update", tasks.report);
  const stopClicks = pi.events.on("status:activate", (data) => {
    if (
      data &&
      typeof data === "object" &&
      "key" in data &&
      data.key === statusKey
    )
      return openPanel();
  });
  pi.on("session_shutdown", () => {
    stopReports();
    stopClicks();
    tasks.shutdown();
    session = undefined;
  });
  pi.registerCommand("tasks", {
    description: "Inspect or cancel active tasks",
    handler: openPanel,
  });
  pi.registerShortcut("alt+j", {
    description: "Show active tasks",
    handler: openPanel,
  });

  function wake(content: string) {
    pi.sendMessage(
      { customType: "activity", content, display: true },
      { triggerTurn: true, deliverAs: "followUp" },
    );
  }

  function startShell(
    command: string,
    ctx: ExtensionContext,
    notifyAgent: boolean,
  ) {
    const id = String(++nextId);
    const controller = new AbortController();
    const job = runShell(command, ctx.cwd, controller.signal, () =>
      tasks.refresh(id),
    );
    tasks.add({
      id,
      label: command,
      startedAt: Date.now(),
      detail: job.detail,
      cancel: () => controller.abort(),
    });
    void job.finished.then((result) => {
      if (!tasks.remove(id) || controller.signal.aborted) return;
      const message = `Background task ${id}: ${result}`;
      if (notifyAgent) wake(message);
      else
        ctx.ui.notify(
          message,
          result === "Exited with code 0" ? "info" : "warning",
        );
    });
    return id;
  }
  pi.registerCommand("bg", {
    description: "Run a local background command. Inspect with /tasks",
    handler: async (args, ctx) => {
      if (!args.trim()) return ctx.ui.notify("Usage: /bg <command>", "warning");
      const id = startShell(args, ctx, false);
      ctx.ui.notify(`Started background task ${id}. See /tasks.`, "info");
    },
  });

  pi.registerTool({
    name: "background_shell",
    label: "Background shell",
    description:
      "Run a local command in the background with user approval. Its exit status (not output) wakes you in this session. Do not append &.",
    parameters: Type.Object({ command: Type.String({ minLength: 1 }) }),
    async execute(_call, { command }, signal, _update, ctx) {
      if (!session || !ctx.hasUI || !pi.getActiveTools().includes("bash"))
        throw new Error("Requires an interactive session with bash enabled.");
      if (!command.trim() || /[\x00-\x1f\x7f-\x9f]/.test(command))
        throw new Error("Use a single line without control characters.");
      if (
        signal?.aborted ||
        !(await ctx.ui.confirm(
          "Run in local Bash outside custom shell handlers?",
          command,
        )) ||
        signal?.aborted ||
        !session
      )
        throw new Error("Background command cancelled.");
      const id = startShell(command, ctx, true);
      return {
        content: [
          {
            type: "text",
            text: `Started background task ${id}. Wait for its exit status.`,
          },
        ],
        details: { id },
      };
    },
  });
  pi.registerTool({
    name: "schedule_wakeup",
    label: "Schedule wakeup",
    description:
      "Resume this session once after a delay. End your turn instead of sleeping. Closing or switching the session cancels the timer.",
    parameters: Type.Object({
      seconds: Type.Integer({ minimum: 1, maximum: 2147483 }),
      reminder: Type.String({ minLength: 1 }),
    }),
    async execute(_call, { seconds, reminder }, signal, _update, ctx) {
      if (!session || !ctx.hasUI || signal?.aborted)
        throw new Error("Requires an active interactive session.");
      const id = String(++nextId);
      const startedAt = Date.now();
      const delay = seconds * 1000;
      const timer = setTimeout(() => {
        if (tasks.remove(id)) wake(`Timer ${id} elapsed: ${reminder}`);
      }, delay);
      tasks.add({
        id,
        label: reminder,
        startedAt,
        dueAt: startedAt + delay,
        cancel: () => {
          clearTimeout(timer);
          tasks.remove(id);
        },
      });
      return {
        content: [
          {
            type: "text",
            text: `Timer ${id} will wake this session in ${seconds}s.`,
          },
        ],
        details: { id },
      };
    },
  });
}
