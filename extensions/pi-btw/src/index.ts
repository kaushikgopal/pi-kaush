import {
  SessionManager,
  type ExtensionAPI,
  type ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";
import { guardV1 } from "@pi-kaush/pi-neuralyzer/guard";
import { randomUUID } from "node:crypto";
import { accessSync, constants, existsSync } from "node:fs";
import { unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join, resolve, sep } from "node:path";
import { compactPrompt } from "./compact.ts";

const PRIVACY_WARNING =
  "Side session withheld: Pi cannot verify Neuralyzer protection in the child before sharing conversation data.";
const HERDR_TIMEOUT_MS = 15_000;
const HERDR_BUSY_RETRIES = 30;
const HERDR_BUSY_DELAY_MS = 100;
const REX_TIMEOUT_MS = 15_000;
const REX_INLINE_PROMPT_LIMIT = 4_096;
const READ_ONLY_EXCLUDE_TOOLS = "edit,write,bash,subagent";
const USAGE = "Usage: /btw [--ro|--read-only] [--model <spec>] <question>";
const REX_FORWARD_ENV_KEYS = [
  "PI_CODING_AGENT_DIR",
  "PI_PACKAGE_DIR",
  "PI_OFFLINE",
  "PI_SKIP_VERSION_CHECK",
  "PI_TELEMETRY",
  "PI_CACHE_RETENTION",
] as const;

type ExecResult = Awaited<ReturnType<ExtensionAPI["exec"]>>;

type LaunchResult =
  | { ok: true; target: string }
  | { ok: false; reason: string };

type SessionTarget = {
  flag: "--fork" | "--session";
  path: string;
};

type BtwOptions = {
  readOnly: boolean;
  model?: string;
};

type ParsedBtwArgs =
  | ({ ok: true; prompt: string } & BtwOptions)
  | { ok: false; error: string };

function parseBtwArgs(raw: string): ParsedBtwArgs {
  let rest = raw.trimStart();
  let readOnly = false;
  let model: string | undefined;

  while (rest.length > 0) {
    if (rest === "--" || /^--\s/.test(rest)) {
      rest = rest.slice(2).trimStart();
      break;
    }
    if (/^--(?:ro|read-only)(?:\s|$)/.test(rest)) {
      readOnly = true;
      rest = rest.replace(/^--(?:ro|read-only)\s*/, "");
      continue;
    }
    const inlineModel = rest.match(/^--model=(\S*)(?:\s+([\s\S]*)|$)/);
    if (inlineModel) {
      const value = inlineModel[1] ?? "";
      if (!value) return { ok: false, error: USAGE };
      model = value;
      rest = (inlineModel[2] ?? "").trimStart();
      continue;
    }
    if (/^--model(?:\s|$)/.test(rest)) {
      const after = rest.replace(/^--model\s*/, "");
      const next = after.match(/^(\S+)(?:\s+([\s\S]*)|$)/);
      if (!next?.[1] || next[1] === "--") return { ok: false, error: USAGE };
      model = next[1];
      rest = (next[2] ?? "").trimStart();
      continue;
    }
    break;
  }

  const prompt = rest.trim();
  if (!prompt) return { ok: false, error: USAGE };
  return {
    ok: true,
    readOnly,
    ...(model !== undefined ? { model } : {}),
    prompt,
  };
}

function piLaunchOptions(options: BtwOptions): string[] {
  const args: string[] = [];
  if (options.readOnly) args.push("--exclude-tools", READ_ONLY_EXCLUDE_TOOLS);
  if (options.model) args.push("--model", options.model);
  return args;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function execFailure(result: ExecResult, fallback: string): string | undefined {
  if (result.killed) return result.stderr.trim() || `${fallback} timed out`;
  if (result.code === 0) return undefined;
  return result.stderr.trim() || result.stdout.trim() || fallback;
}

function isHerdrPaneBusy(result: ExecResult): boolean {
  try {
    const parsed = JSON.parse(result.stderr || result.stdout) as {
      error?: { code?: unknown };
    };
    return parsed.error?.code === "agent_pane_busy";
  } catch {
    return false;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function executableAvailable(bin: string): boolean {
  const candidates =
    isAbsolute(bin) || bin.includes(sep)
      ? [bin]
      : (process.env.PATH ?? "")
          .split(delimiter)
          .map((directory) => join(directory, bin));
  return candidates.some((candidate) => {
    try {
      accessSync(candidate, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

function rexExecutable(): string | undefined {
  const binDir = process.env.REX_BIN_DIR?.trim();
  const candidates = binDir ? [join(binDir, "rex"), "rex"] : ["rex"];
  return candidates.find(executableAvailable);
}

function rexSession():
  | { bin: string; session: string; block: string }
  | undefined {
  const block = process.env.REX_BLOCK?.trim();
  if (!block) return undefined;
  const bin = rexExecutable();
  if (!bin) return undefined;
  // Newer Rex versions accept the block ID as the session selector.
  const session = process.env.REX_SESSION?.trim() || block;
  return { bin, session, block };
}

function rexForwardEnvironment(): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key of REX_FORWARD_ENV_KEYS) {
    const value = process.env[key];
    if (value) result[key] = value;
  }
  return result;
}

function rexIntercomScopeEnvironment(): string[] {
  const scope = process.env.PI_INTERCOM_SCOPE_ID;
  return scope?.trim()
    ? ["PI_INTERCOM_SCOPE_ID=" + scope]
    : ["-u", "PI_INTERCOM_SCOPE_ID"];
}

function herdrIntercomScopeEnvironment(): string[] {
  const scope = (process.env.PI_INTERCOM_SCOPE_ID ?? "").trim();
  return ["--env", "PI_INTERCOM_SCOPE_ID=" + scope];
}

function getPiInvocation(): { command: string; args: string[] } {
  const scriptPath = process.argv[1];
  if (existsSync(process.execPath) && scriptPath && existsSync(scriptPath)) {
    return { command: process.execPath, args: [resolve(scriptPath)] };
  }
  return { command: "pi", args: [] };
}

function rexPrompt(prompt: string): string {
  // Pi parses leading @ as a file argument even after --; whitespace keeps it text.
  return prompt.startsWith("@") ? ` ${prompt}` : prompt;
}

function needsRexPromptFile(prompt: string): boolean {
  return prompt.length > REX_INLINE_PROMPT_LIMIT || /[\r\n]/.test(prompt);
}

async function launchRex(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  host: { bin: string; session: string; block: string },
  sessionTarget: SessionTarget | undefined,
  prompt: string,
  options: BtwOptions,
  canShare: () => boolean,
): Promise<LaunchResult> {
  const forwardEnv = rexForwardEnvironment();
  const invocation = getPiInvocation();
  const normalizedPrompt = rexPrompt(prompt);
  const baseCommand = [
    "env",
    ...rexIntercomScopeEnvironment(),
    ...Object.entries(forwardEnv).map(([key, value]) => `${key}=${value}`),
    invocation.command,
    ...invocation.args,
    ...(sessionTarget ? [sessionTarget.flag, sessionTarget.path] : []),
    ...piLaunchOptions(options),
  ];

  let promptFile: string | undefined;
  let command: string[];
  if (needsRexPromptFile(normalizedPrompt)) {
    promptFile = join(tmpdir(), `pi-btw-prompt-${randomUUID()}.txt`);
    try {
      await writeFile(promptFile, normalizedPrompt, {
        encoding: "utf8",
        mode: 0o600,
      });
    } catch (error) {
      return {
        ok: false,
        reason: `Could not write prompt file: ${errorMessage(error)}`,
      };
    }
    command = [
      "sh",
      "-c",
      'f=$1; shift; p=$(cat "$f"); rm -f "$f"; exec "$@" -- "$p"',
      "_",
      promptFile,
      ...baseCommand,
    ];
  } else {
    command = [...baseCommand, "--", normalizedPrompt];
  }

  if (!canShare()) {
    if (promptFile) await unlink(promptFile).catch(() => {});
    return { ok: false, reason: PRIVACY_WARNING };
  }
  let split: ExecResult;
  try {
    split = await pi.exec(
      host.bin,
      [
        "split",
        "-s",
        host.session,
        "-b",
        host.block,
        "--split=right",
        "--focus=false",
        "--label",
        "btw",
        "-c",
        ctx.cwd,
        "--json",
        "--",
        ...command,
      ],
      { timeout: REX_TIMEOUT_MS },
    );
  } catch (error) {
    if (promptFile) await unlink(promptFile).catch(() => {});
    return { ok: false, reason: errorMessage(error) };
  }

  const failure = execFailure(split, "Rex split failed");
  if (failure) {
    if (promptFile) await unlink(promptFile).catch(() => {});
    return { ok: false, reason: failure };
  }

  try {
    const response = JSON.parse(split.stdout) as {
      block_ids?: unknown;
    } | null;
    const blockIds = response?.block_ids;
    const blockId = Array.isArray(blockIds) ? blockIds[0] : undefined;
    if (typeof blockId !== "string" || !blockId) {
      throw new Error("Rex split did not return a block ID");
    }
    return { ok: true, target: blockId };
  } catch (error) {
    return {
      ok: false,
      reason:
        error instanceof SyntaxError
          ? "Rex split returned non-JSON output"
          : errorMessage(error),
    };
  }
}

async function launchHerdr(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  sessionTarget: SessionTarget | undefined,
  prompt: string,
  options: BtwOptions,
  canShare: () => boolean,
): Promise<LaunchResult> {
  if (!process.env.HERDR_PANE_ID) {
    return {
      ok: false,
      reason: "Herdr is active but the current pane identity is missing.",
    };
  }

  const herdr = process.env.HERDR_BIN_PATH || "herdr";
  let split: ExecResult;
  try {
    split = await pi.exec(
      herdr,
      [
        "pane",
        "split",
        "--current",
        "--direction",
        "right",
        "--cwd",
        ctx.cwd,
        "--no-focus",
        ...herdrIntercomScopeEnvironment(),
      ],
      { timeout: HERDR_TIMEOUT_MS },
    );
  } catch (error) {
    return { ok: false, reason: errorMessage(error) };
  }

  const splitFailure = execFailure(split, "Herdr pane split failed");
  if (splitFailure) return { ok: false, reason: splitFailure };

  let paneId: string;
  try {
    const response = JSON.parse(split.stdout) as {
      result?: { pane?: { pane_id?: unknown } };
    };
    if (typeof response.result?.pane?.pane_id !== "string") {
      throw new Error("missing .result.pane.pane_id");
    }
    paneId = response.result.pane.pane_id;
  } catch (error) {
    return {
      ok: false,
      reason: `Could not read the new Herdr pane id: ${errorMessage(error)}`,
    };
  }

  const agentName = `pi-btw-${randomUUID().slice(0, 8)}`;
  const startArgs = [
    "agent",
    "start",
    agentName,
    "--kind",
    "pi",
    "--pane",
    paneId,
    "--timeout",
    "10000",
    "--",
    ...(sessionTarget ? [sessionTarget.flag, sessionTarget.path] : []),
    ...piLaunchOptions(options),
  ];

  let start: ExecResult | undefined;
  try {
    for (let attempt = 0; attempt < HERDR_BUSY_RETRIES; attempt++) {
      if (!canShare()) return { ok: false, reason: PRIVACY_WARNING };
      start = await pi.exec(herdr, startArgs, { timeout: HERDR_TIMEOUT_MS });
      if (!isHerdrPaneBusy(start) || start.code === 0 || start.killed) break;
      await delay(HERDR_BUSY_DELAY_MS);
    }
  } catch (error) {
    return {
      ok: false,
      reason: `Pane ${paneId} was created, but Pi could not start: ${errorMessage(error)}`,
    };
  }

  const startFailure = execFailure(start!, "Herdr agent start failed");
  if (startFailure) {
    return {
      ok: false,
      reason: `Pane ${paneId} was created, but Pi could not start: ${startFailure}`,
    };
  }

  if (!canShare()) return { ok: false, reason: PRIVACY_WARNING };
  let submitted: ExecResult;
  try {
    submitted = await pi.exec(herdr, ["agent", "prompt", agentName, prompt], {
      timeout: HERDR_TIMEOUT_MS,
    });
  } catch (error) {
    return {
      ok: false,
      reason: `Pi started as ${agentName}, but the question was not sent: ${errorMessage(error)}`,
    };
  }

  const promptFailure = execFailure(submitted, "Herdr agent prompt failed");
  if (promptFailure) {
    return {
      ok: false,
      reason: `Pi started as ${agentName}, but the question was not sent: ${promptFailure}`,
    };
  }

  return { ok: true, target: agentName };
}

// Pi reloads extensions on replacement. withSession supplies the child context,
// but only the new extension instance has the matching API for guard discovery.
type Guard = ReturnType<typeof guardV1>;
type Replacement = "fork" | "new";
const checksKey = Symbol.for("@pi-kaush/pi-btw/replacement-checks/v1");
const runtime: typeof globalThis & {
  [checksKey]?: WeakMap<
    object,
    (reason: Replacement, mode: Guard["mode"]) => boolean
  >;
} = globalThis;
const childChecks = (runtime[checksKey] ??= new WeakMap());

async function replaceSession(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  guard: Guard,
  question: string,
  reason: Replacement,
): Promise<void> {
  const leafId = ctx.sessionManager.getLeafId();
  if (reason === "fork" && !leafId) {
    ctx.ui.notify(
      "The current session has no conversation to fork yet.",
      "warning",
    );
    return;
  }
  // The old context is stale by withSession. For an absent plugin the last
  // opportunity to confirm absence is session_shutdown, before invalidation.
  let endedAbsent = false;
  // Last cancellable point before Pi copies the branch or replaces the parent.
  const unchanged = () => ({ cancel: !guard.isCurrent() });
  const unsubscribe = [
    reason === "fork"
      ? pi.on("session_before_fork", unchanged)
      : pi.on("session_before_switch", (event) =>
          event.reason === "new" ? unchanged() : undefined,
        ),
    pi.on("session_shutdown", (event) => {
      endedAbsent =
        event.reason === reason && guard.mode === "absent" && guard.isCurrent();
    }),
  ];
  const withSession: NonNullable<
    Parameters<ExtensionCommandContext["newSession"]>[0]
  >["withSession"] = async (child) => {
    const check = childChecks.get(child.sessionManager);
    childChecks.delete(child.sessionManager);
    if (
      !(endedAbsent || guard.endedOff(reason)) ||
      !check?.(reason, guard.mode)
    ) {
      child.ui.notify(
        reason === "fork"
          ? "Question withheld: Neuralyzer protection changed during the fork. Pi already copied this conversation into the new local session. Use /resume to return."
          : "Question withheld: Neuralyzer protection changed while opening the new session. Use /resume to return.",
        "warning",
      );
      return;
    }
    await child.sendUserMessage(question);
    child.ui.notify(
      reason === "fork"
        ? "Herdr or Rex is unavailable, so /btw switched to a fork. The original session is saved but dormant; use /resume to return."
        : "Opened a fresh session. Use /resume to return to the original.",
      "info",
    );
  };
  try {
    const result =
      reason === "fork" && leafId
        ? await ctx.fork(leafId, { position: "at", withSession })
        : await ctx.newSession({ withSession });
    if (result.cancelled)
      ctx.ui.notify(
        guard.isCurrent()
          ? reason === "fork"
            ? "The side-session fork was cancelled."
            : "New session cancelled."
          : PRIVACY_WARNING,
        "warning",
      );
  } finally {
    for (const stop of unsubscribe) stop();
  }
}

// Pi >= 1.8 stores snapshots in the default directory unless told otherwise.
// getCustomSessionDir() is absent in older Pi, which kept the source folder.
function customSessionDir(
  sessionManager: ExtensionCommandContext["sessionManager"],
): string | undefined {
  const reader = sessionManager as {
    getCustomSessionDir?: () => string | undefined;
  };
  return reader.getCustomSessionDir?.();
}

function snapshotAt(
  sessionFile: string,
  leafId: string,
  sessionDir: string | undefined,
): SessionTarget {
  const snapshot = SessionManager.open(
    sessionFile,
    sessionDir,
  ).createBranchedSession(leafId);
  if (!snapshot) {
    throw new Error("Pi did not create a persisted side-session snapshot.");
  }
  return { flag: "--session", path: snapshot };
}

function getHostedSessionTarget(
  ctx: ExtensionCommandContext,
  activeRunBaseLeafId: string | null | undefined,
): SessionTarget | undefined {
  const sessionFile = ctx.sessionManager.getSessionFile();
  if (
    !sessionFile ||
    !existsSync(sessionFile) ||
    !ctx.sessionManager.getLeafId()
  ) {
    ctx.ui.notify(
      "/btw needs at least one completed response before it can fork context.",
      "warning",
    );
    return undefined;
  }

  let sessionTarget: SessionTarget = {
    flag: "--fork",
    path: sessionFile,
  };
  if (!ctx.isIdle()) {
    const checkpointLeafId =
      activeRunBaseLeafId === undefined
        ? ctx.sessionManager.getLeafId()
        : activeRunBaseLeafId;
    if (!checkpointLeafId) {
      ctx.ui.notify(
        "/btw needs at least one completed response before it can fork context.",
        "warning",
      );
      return undefined;
    }
    try {
      sessionTarget = snapshotAt(
        sessionFile,
        checkpointLeafId,
        customSessionDir(ctx.sessionManager),
      );
    } catch (error) {
      ctx.ui.notify(
        `Failed to snapshot the last completed response: ${errorMessage(error)}`,
        "error",
      );
      return undefined;
    }
  }
  return sessionTarget;
}

async function runBtw(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  args: string,
  activeRunBaseLeafId: string | null | undefined,
  command: "btw" | "btwc",
): Promise<void> {
  const parsed = parseBtwArgs(args);
  if (!parsed.ok) {
    ctx.ui.notify(parsed.error.replace("/btw", `/${command}`), "warning");
    return;
  }
  const { prompt, readOnly, model } = parsed;
  const options: BtwOptions = {
    readOnly,
    ...(model !== undefined ? { model } : {}),
  };

  if (ctx.mode !== "tui") {
    ctx.ui.notify(`/${command} requires an interactive Pi session.`, "warning");
    return;
  }
  // Forking exposes history before withSession runs. Even a fresh session
  // invalidates the parent before we can verify its replacement.
  const guard = guardV1(pi, ctx);
  const canShare = () =>
    (guard.mode === "absent" || guard.mode === "off") && guard.isCurrent();
  if (!canShare()) {
    ctx.ui.notify(PRIVACY_WARNING, "warning");
    return;
  }
  const rex = process.env.HERDR_ENV === "1" ? undefined : rexSession();
  const hosted = process.env.HERDR_ENV === "1" || rex;
  const compact = command === "btwc";
  if (!hosted && (readOnly || model !== undefined)) {
    ctx.ui.notify(
      compact
        ? "--read-only and --model require Herdr or Rex."
        : "--read-only and --model require Herdr or Rex and are not applied to an in-place fork.",
      "warning",
    );
    return;
  }
  if (!hosted && !ctx.isIdle()) {
    ctx.ui.notify(
      `Wait for the current response to finish before using /${command} without Herdr or Rex.`,
      "warning",
    );
    return;
  }
  if (!hosted && !compact)
    return replaceSession(pi, ctx, guard, prompt, "fork");
  const leaf = ctx.isIdle()
    ? ctx.sessionManager.getLeafId()
    : (activeRunBaseLeafId ?? null);
  const question = compact ? await compactPrompt(ctx, leaf, prompt) : prompt;
  if (!canShare()) {
    ctx.ui.notify(PRIVACY_WARNING, "warning");
    return;
  }
  if (hosted) {
    const sessionTarget = compact
      ? undefined
      : getHostedSessionTarget(ctx, activeRunBaseLeafId);
    if (!compact && !sessionTarget) return;

    const hostName = rex ? "Rex" : "Herdr";
    const result = rex
      ? await launchRex(
          pi,
          ctx,
          rex,
          sessionTarget,
          question,
          options,
          canShare,
        )
      : await launchHerdr(pi, ctx, sessionTarget, question, options, canShare);
    if (!result.ok) {
      ctx.ui.notify(`Failed to open side session: ${result.reason}`, "error");
      return;
    }

    ctx.ui.notify(
      `Opened a ${hostName} side session (${result.target}) and sent the question.`,
      "info",
    );
    return;
  }

  if (!ctx.isIdle() || ctx.sessionManager.getLeafId() !== leaf) {
    ctx.ui.notify("The conversation changed. Run /btwc again.", "warning");
    return;
  }
  return replaceSession(pi, ctx, guard, question, "new");
}

export default function piBtw(pi: ExtensionAPI) {
  let activeRunBaseLeafId: string | null | undefined;

  pi.on("session_start", (event, ctx) => {
    if (event.reason !== "new" && event.reason !== "fork") return;
    const id = ctx.sessionManager.getSessionId();
    childChecks.set(ctx.sessionManager, (reason, mode) => {
      const child = guardV1(pi, ctx);
      return (
        event.reason === reason &&
        child.mode === mode &&
        child.isCurrent() &&
        ctx.sessionManager.getSessionId() === id
      );
    });
  });
  pi.on("before_agent_start", (_event, ctx) => {
    activeRunBaseLeafId = ctx.sessionManager.getLeafId();
  });
  pi.on("agent_settled", () => {
    activeRunBaseLeafId = undefined;
  });

  pi.registerCommand("btw", {
    description:
      "Ask a question in a fork of the current Pi session (supports --ro/--read-only and --model <spec> in Herdr/Rex).",
    handler: (args, ctx) => runBtw(pi, ctx, args, activeRunBaseLeafId, "btw"),
  });
  pi.registerCommand("btwc", {
    description:
      "Ask in a fresh session using relevant excerpts (direct Gemini Decisions if available, otherwise local matching).",
    handler: (args, ctx) => runBtw(pi, ctx, args, activeRunBaseLeafId, "btwc"),
  });
}
