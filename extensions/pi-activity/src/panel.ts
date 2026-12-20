import {
  DynamicBorder,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
  Box,
  Container,
  matchesKey,
  stripTerminalSequences,
  truncateToWidth,
} from "@earendil-works/pi-tui";
import type { TaskSource } from "./tasks.ts";

function safeText(text: string): string {
  return stripTerminalSequences(text).replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
}

function remaining(dueAt: number): string {
  const seconds = Math.max(0, Math.ceil((dueAt - Date.now()) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} remaining`;
}

export async function showTasks(
  ctx: ExtensionContext,
  tasks: TaskSource,
): Promise<void> {
  let cleanup = () => {};
  try {
    await ctx.ui.custom<void>(
      (tui, theme, _keys, done) => {
        let selectedId = tasks.list()[0]?.id;
        let inspecting = false;
        let timer: ReturnType<typeof setInterval> | undefined;
        let closed = false;

        const updateTimer = () => {
          const needsTimer = tasks
            .list()
            .some((task) => task.dueAt !== undefined);
          if (needsTimer && timer === undefined)
            timer = setInterval(() => tui.requestRender(), 1000);
          if (!needsTimer && timer !== undefined) {
            clearInterval(timer);
            timer = undefined;
          }
        };
        const refresh = (outputId?: string) => {
          if (closed) return;
          if (outputId !== undefined) {
            if (inspecting && outputId === selectedId) tui.requestRender();
            return;
          }
          if (
            selectedId !== undefined &&
            !tasks.list().some((task) => task.id === selectedId)
          ) {
            selectedId = undefined;
            inspecting = false;
          }
          updateTimer();
          tui.requestRender();
        };
        const unsubscribe = tasks.subscribe(refresh);
        cleanup = () => {
          if (closed) return;
          closed = true;
          unsubscribe();
          if (timer !== undefined) clearInterval(timer);
        };
        updateTimer();

        const dialog = new Container();
        const border = new DynamicBorder((text) => theme.fg("border", text));
        const body = new Box(2, 1, (line) => theme.bg("userMessageBg", line));
        dialog.addChild(border);
        dialog.addChild(body);
        dialog.addChild(border);
        body.addChild({
          invalidate() {},
          render(width: number): string[] {
            const items = tasks.list();
            const selectedIndex = items.findIndex(
              (task) => task.id === selectedId,
            );
            const start = Math.max(
              0,
              Math.min(selectedIndex - 7, items.length - 8),
            );
            const lines = [
              theme.fg("accent", theme.bold("Background tasks")),
              "",
            ];
            if (items.length === 0) lines.push("No active tasks");
            for (const task of items.slice(start, start + 8)) {
              const suffix =
                task.dueAt === undefined ? "" : ` · ${remaining(task.dueAt)}`;
              const label = safeText(task.label) + suffix;
              lines.push(
                task.id === selectedId
                  ? theme.fg("accent", `→ ${label}`)
                  : `  ${label}`,
              );
            }
            const selected = items.find((task) => task.id === selectedId);
            if (inspecting && selected) {
              const time = new Date(selected.startedAt).toLocaleTimeString();
              lines.push(
                theme.fg(
                  "dim",
                  `Started ${time} · ${safeText(selected.label)}`,
                ),
              );
              const output = selected.detail?.();
              if (output) {
                const tail = output.trimEnd().split(/\r?\n/).slice(-3);
                for (const row of tail)
                  lines.push(theme.fg("dim", safeText(row)));
              }
            }
            const hints = [];
            if (items.length > 1 || (!selected && items.length))
              hints.push("↑/↓ select");
            if (selected)
              hints.push(inspecting ? "enter hide" : "enter inspect");
            if (selected?.cancel) hints.push("c cancel");
            hints.push("esc close");
            lines.push("", theme.fg("muted", hints.join(" · ")));
            return lines.map((line) =>
              truncateToWidth(line, Math.max(0, width)),
            );
          },
        });
        return {
          render(width: number) {
            if (width < 5) return [];
            return dialog.render(width);
          },
          handleInput(data: string): void {
            if (matchesKey(data, "escape")) {
              cleanup();
              done();
              return;
            }
            const items = tasks.list();
            const index = items.findIndex((task) => task.id === selectedId);
            if (matchesKey(data, "up") || matchesKey(data, "down")) {
              const next =
                index < 0
                  ? 0
                  : Math.max(
                      0,
                      Math.min(
                        items.length - 1,
                        index + (matchesKey(data, "up") ? -1 : 1),
                      ),
                    );
              selectedId = items[next]?.id;
              inspecting = false;
            } else if (matchesKey(data, "return")) {
              if (index >= 0) inspecting = !inspecting;
            } else if (matchesKey(data, "c")) {
              // Resolve the selected identity against the current source, never a stale row index.
              if (index >= 0) items[index]?.cancel?.();
            } else return;
            refresh();
          },
          invalidate() {
            dialog.invalidate();
          },
          dispose: cleanup,
        };
      },
      {
        overlay: true,
        overlayOptions: { anchor: "center", width: 76 },
      },
    );
  } finally {
    cleanup();
  }
}
