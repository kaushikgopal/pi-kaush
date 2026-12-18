import { existsSync } from "node:fs";
import { basename, resolve } from "node:path";
import type { SubagentLimitsConfig } from "./_limits.ts";

export type SubagentTimeoutReason = "inactivity" | "runtime";

/** Cancels one scheduled timer; calling it after the timer fired is harmless. */
type CancelTimer = () => void;

/** One-shot timers for the watchdog. The returned cancel function is the timer's opaque handle. */
export interface TimerScheduler {
  set(callback: () => void, delayMs: number): CancelTimer;
}

/** Real timers that never keep the process alive on their own. */
const defaultScheduler: TimerScheduler = {
  set(callback, delayMs) {
    const handle = setTimeout(callback, delayMs);
    handle.unref?.();
    return () => clearTimeout(handle);
  },
};

export interface SubagentIsolationOptions {
  readonly noExtensions?: boolean;
  /** Extra extension paths/specs loaded when `noExtensions` is true (bounded runs only). */
  readonly extensions?: readonly string[];
  readonly noSkills?: boolean;
  readonly noContextFiles?: boolean;
  readonly noPromptTemplates?: boolean;
  readonly noThemes?: boolean;
  readonly noMcp?: boolean;
}

/** Build only explicit isolation flags; extension discovery stays unchanged by default. */
export function buildSubagentIsolationArgs(
  isolation: SubagentIsolationOptions | undefined,
  extensionEntrypoint: string,
): string[] {
  if (!isolation) return [];
  const args: string[] = [];
  if (isolation.noExtensions) {
    const seen = new Set<string>([extensionEntrypoint]);
    args.push("--no-extensions", "--extension", extensionEntrypoint);
    for (const ext of isolation.extensions ?? []) {
      const trimmed = ext.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        args.push("--extension", trimmed);
      }
    }
  }
  if (isolation.noSkills) args.push("--no-skills");
  if (isolation.noContextFiles) args.push("--no-context-files");
  if (isolation.noPromptTemplates) args.push("--no-prompt-templates");
  if (isolation.noThemes) args.push("--no-themes");
  if (isolation.noMcp) args.push("--no-mcp");
  return args;
}

export interface SubagentExecutionWatchdog {
  recordActivity(): void;
  stop(): void;
}

export function createSubagentExecutionWatchdog(
  limits: Pick<SubagentLimitsConfig, "maxRuntimeMs" | "maxInactivityMs">,
  onTimeout: (reason: SubagentTimeoutReason) => void,
  scheduler: TimerScheduler = defaultScheduler,
): SubagentExecutionWatchdog {
  let cancelRuntime: CancelTimer | undefined;
  let cancelInactivity: CancelTimer | undefined;
  let stopped = false;

  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    cancelRuntime?.();
    cancelInactivity?.();
    cancelRuntime = undefined;
    cancelInactivity = undefined;
  };
  const expire = (reason: SubagentTimeoutReason): void => {
    if (stopped) return;
    stop();
    onTimeout(reason);
  };
  const armInactivityTimer = (): void => {
    cancelInactivity?.();
    cancelInactivity =
      limits.maxInactivityMs > 0
        ? scheduler.set(() => expire("inactivity"), limits.maxInactivityMs)
        : undefined;
  };

  if (limits.maxRuntimeMs > 0) {
    cancelRuntime = scheduler.set(() => expire("runtime"), limits.maxRuntimeMs);
  }
  armInactivityTimer();

  return {
    recordActivity() {
      if (!stopped) armInactivityTimer();
    },
    stop,
  };
}

export function formatSubagentTimeoutMessage(
  reason: SubagentTimeoutReason,
  limits: Pick<SubagentLimitsConfig, "maxRuntimeMs" | "maxInactivityMs">,
): string {
  const durationMs =
    reason === "runtime" ? limits.maxRuntimeMs : limits.maxInactivityMs;
  const duration = formatDuration(durationMs);
  return reason === "runtime"
    ? `Subagent exceeded the total runtime limit of ${duration}.`
    : `Subagent exceeded the inactivity limit after ${duration} without output.`;
}

export function formatDuration(durationMs: number): string {
  if (durationMs === 0) return "disabled";
  if (durationMs % 3_600_000 === 0) {
    const hours = durationMs / 3_600_000;
    return `${hours} hour${hours === 1 ? "" : "s"}`;
  }
  if (durationMs % 60_000 === 0) {
    const minutes = durationMs / 60_000;
    return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  }
  if (durationMs % 1_000 === 0) {
    const seconds = durationMs / 1_000;
    return `${seconds} second${seconds === 1 ? "" : "s"}`;
  }
  return `${durationMs} ms`;
}

export function getPiInvocation(
  args: string[],
  runtimePath = process.execPath,
  scriptPath = process.argv[1],
): { command: string; args: string[] } {
  // A long-lived Pi process can outlive a Homebrew Node upgrade. Its old
  // process.execPath then vanishes, so use the currently installed Pi instead.
  if (!existsSync(runtimePath)) return { command: "pi", args };

  const isBunVirtualScript = scriptPath?.startsWith("/$bunfs/root/");
  const script =
    scriptPath && !isBunVirtualScript ? resolve(scriptPath) : undefined;
  if (script && existsSync(script)) {
    return { command: runtimePath, args: [script, ...args] };
  }

  const execName = basename(runtimePath).toLowerCase();
  const isGenericRuntime = /^(node|bun)(\.exe)?$/.test(execName);
  if (!isGenericRuntime) return { command: runtimePath, args };

  return { command: "pi", args };
}
