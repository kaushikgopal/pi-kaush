// The calls a codemode script makes, as Pi reports them in the tool
// result's `details.calls`: one record per nested call in start order,
// streamed through partial results while the script runs. Each record's
// `args` is a JSON preview Pi caps at 200 characters, so a long argument
// can end inside a JSON string.
//
// Everything here is pure; index.ts owns styling and layout.

export type NestedCallStatus = "running" | "ok" | "error" | "cancelled";

export type NestedCall = {
  readonly name: string;
  readonly marker?: {
    readonly glyph: string;
    readonly group: string;
    readonly label?: string;
  };
  // The argument that identifies the call: a path, pattern, command, query,
  // or URL. Empty when the preview has none.
  readonly target: string;
  readonly status: NestedCallStatus;
  readonly error?: string;
};

// Calls sharing a short name, in first-seen order. The status is the most
// urgent of the group's calls: a failure outranks a running call, which
// outranks a cancelled or finished one.
export type NameGroup = {
  readonly name: string;
  readonly count: number;
  readonly status: NestedCallStatus;
};

// The calls a fixed number of call lines show. When the calls outnumber
// the lines, failures take the shown lines first and the last line
// summarizes the rest.
export type CallLines = {
  readonly shown: readonly NestedCall[];
  readonly hidden: readonly NestedCall[];
};

const STATUSES: ReadonlySet<string> = new Set([
  "running",
  "ok",
  "error",
  "cancelled",
]);

const STATUS_RANK: Record<NestedCallStatus, number> = {
  error: 0,
  running: 1,
  cancelled: 2,
  ok: 3,
};

// The argument each known tool is identified by. Other tools use their
// first string argument.
const TARGET_FIELDS: ReadonlyMap<string, string> = new Map([
  ["bash", "command"],
  ["read", "path"],
  ["write", "path"],
  ["edit", "path"],
  ["ls", "path"],
  ["grep", "pattern"],
  ["ffgrep", "pattern"],
  ["find", "pattern"],
  ["fffind", "pattern"],
  ["web_search", "query"],
  ["fetch_content", "url"],
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

const JSON_STRING = String.raw`"((?:[^"\\]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*)`;

// Reads one string field from a complete or truncated JSON preview. Only
// complete escape sequences are decoded; script text is never evaluated.
function previewField(args: string, field: string | undefined): string {
  try {
    const parsed: unknown = JSON.parse(args);
    if (!isRecord(parsed)) return "";
    const value =
      field === undefined
        ? Object.values(parsed).find((entry) => typeof entry === "string")
        : parsed[field];
    return typeof value === "string" ? value : "";
  } catch {
    if (!args.endsWith("...")) return "";
    const prefix = args.slice(0, -3);
    const key =
      field === undefined ? String.raw`"[^"]*"` : JSON.stringify(field);
    const match = new RegExp(
      String.raw`[{,]\s*${key}\s*:\s*${JSON_STRING}`,
    ).exec(prefix);
    if (!match || match.index === undefined) return "";
    try {
      const value: unknown = JSON.parse('"' + match[1] + '"');
      const closed = prefix[match.index + match[0].length] === '"';
      return typeof value === "string" ? value + (closed ? "" : "…") : "";
    } catch {
      return "";
    }
  }
}

export function callTarget(name: string, args: unknown): string {
  if (typeof args !== "string") return "";
  return previewField(args, TARGET_FIELDS.get(name));
}

export function nestedCalls(details: unknown): NestedCall[] {
  const calls = isRecord(details) ? details.calls : undefined;
  if (!Array.isArray(calls)) return [];
  const result: NestedCall[] = [];
  for (const call of calls) {
    if (!isRecord(call)) continue;
    const { name, status, error } = call;
    if (typeof name !== "string" || name.length === 0) continue;
    result.push({
      name,
      target: callTarget(name, call.args),
      // Records without a status predate the field; Pi only appends a
      // record once its call starts, so they count as finished.
      status:
        typeof status === "string" && STATUSES.has(status)
          ? (status as NestedCallStatus)
          : "ok",
      ...(typeof error === "string" && error.trim() ? { error } : {}),
    });
  }
  return result;
}

// Group marked reads by resource and shell calls by program.
export function shortName(call: NestedCall): string {
  if (call.marker) return `${call.marker.glyph} ${call.marker.group}`;
  if (call.name !== "bash") return call.name;
  const program = call.target.trim().split(/\s+/)[0];
  return program ? program.replace(/…$/, "") || "bash" : "bash";
}

export function nameGroups(calls: readonly NestedCall[]): NameGroup[] {
  const groups = new Map<string, { count: number; status: NestedCallStatus }>();
  for (const call of calls) {
    const name = shortName(call);
    const group = groups.get(name);
    if (!group) {
      groups.set(name, { count: 1, status: call.status });
      continue;
    }
    group.count++;
    if (STATUS_RANK[call.status] < STATUS_RANK[group.status])
      group.status = call.status;
  }
  return [...groups].map(([name, group]) => ({ name, ...group }));
}

// Scripts name tools as identifiers (`tools.read`) or quoted keys
// (`tools["mcp__x"]`). Each occurrence is one call site.
const TOOL_REFERENCE =
  /\btools\s*(?:\??\.\s*([A-Za-z_$][\w$]*)|\[\s*(["'`])([^"'`]+)\2\s*\])/g;

export function callSites(code: string): string[] {
  const sites: string[] = [];
  for (const match of code.matchAll(TOOL_REFERENCE)) {
    const name = match[1] ?? match[3];
    if (name) sites.push(name);
  }
  return sites;
}

export function planCallLines(
  calls: readonly NestedCall[],
  lines: number,
): CallLines {
  if (calls.length <= lines) return { shown: calls, hidden: [] };
  const visible = Math.max(0, lines - 1);
  const ordered = [
    ...calls.filter((call) => call.status === "error"),
    ...calls.filter((call) => call.status !== "error"),
  ];
  const shown = new Set(ordered.slice(0, visible));
  return {
    // Shown calls keep their start order; failures only win the lines.
    shown: calls.filter((call) => shown.has(call)),
    hidden: calls.filter((call) => !shown.has(call)),
  };
}

function trimNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function formatMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${trimNumber(Math.round(seconds * 10) / 10)}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds - minutes * 60);
  return rest > 0 ? `${minutes}m${rest}s` : `${minutes}m`;
}

function formatCount(value: number): string {
  if (value < 1000) return String(value);
  return `${trimNumber(Math.round(value / 100) / 10)}k`;
}

// `// @options: {"timeout_ms": 10000, "max_output_tokens": 2500}` reads as
// `timeout 10s · max 2.5k tokens`. Unknown options keep their key.
export function formatOptions(options: Record<string, unknown>): string {
  return Object.entries(options)
    .map(([key, value]) => {
      if (key === "timeout_ms" && typeof value === "number" && value >= 0)
        return `timeout ${formatMs(value)}`;
      if (
        key === "max_output_tokens" &&
        typeof value === "number" &&
        value >= 0
      )
        return `max ${formatCount(value)} tokens`;
      return `${key} ${typeof value === "string" ? value : JSON.stringify(value)}`;
    })
    .join(" · ");
}
