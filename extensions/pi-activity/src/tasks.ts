export interface Task {
  readonly id: string;
  readonly label: string;
  readonly startedAt: number;
  readonly dueAt?: number;
  readonly detail?: () => string;
  readonly cancel?: () => void;
}

export interface TaskSource {
  list(): readonly Task[];
  subscribe(refresh: (outputId?: string) => void): () => void;
}

export function createTasks(showCount: (count: number) => void) {
  const active = new Map<string, Task>();
  const listeners = new Set<(outputId?: string) => void>();
  const refresh = (outputId?: string) => {
    for (const listener of listeners) listener(outputId);
  };
  function add(task: Task) {
    const previous = active.get(task.id);
    active.set(task.id, task);
    if (!previous) showCount(active.size);
    refresh();
  }
  function remove(id: string) {
    if (!active.delete(id)) return false;
    showCount(active.size);
    refresh();
    return true;
  }
  return {
    add,
    remove,
    refresh,
    list: () => Array.from(active.values()),
    subscribe(refresh: (outputId?: string) => void) {
      listeners.add(refresh);
      return () => listeners.delete(refresh);
    },
    // Other extensions own their work. They publish {id, label} and finish with {id, done: true}.
    report(data: unknown) {
      if (
        !data ||
        typeof data !== "object" ||
        !("id" in data) ||
        typeof data.id !== "string" ||
        !data.id.trim()
      )
        return;
      const id = `external:${data.id}`;
      if ("done" in data && data.done === true) remove(id);
      else if (
        "label" in data &&
        typeof data.label === "string" &&
        data.label.trim()
      ) {
        add({
          id,
          label: data.label,
          startedAt: active.get(id)?.startedAt ?? Date.now(),
        });
      }
    },
    shutdown() {
      if (!active.size) return;
      const pending = Array.from(active.values());
      active.clear();
      for (const task of pending) task.cancel?.();
      showCount(0);
      refresh();
    },
  };
}
