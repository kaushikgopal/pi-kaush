import {
  getAgentDir,
  VERSION,
  type ExtensionAPI,
  type Theme,
  type ThemeColor,
} from "@earendil-works/pi-coding-agent";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import {
  backgroundAnsi,
  type Color,
  foregroundAnsi,
  isAppleTerminalSession,
  rgbColor,
  type Component,
  type Container,
  Spacer,
  type TUI,
  type TuiMouseEvent,
  type TuiMouseEventResult,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";

export const WELCOME_SIDE_PADDING = 2;
const MAX_STACKED_COLUMN_WIDTH = 80;
const MIN_GRID_COLUMN_WIDTH = 40;
const MAX_GRID_COLUMN_WIDTH = 60;
const GRID_COLUMN_GAP = 4;
const MAX_LIST_ROWS_PER_COLUMN = 6;
const MIN_LIST_COLUMN_WIDTH = 22;
// Narrowest cell an open list may truncate to when splitting a tall column.
const MIN_TRUNCATED_CELL_WIDTH = 14;
const LIST_COLUMN_GAP = 2;
// Widest collapsed view: room for a several-column open list, still centered.
const MAX_COLLAPSED_WIDTH = MAX_GRID_COLUMN_WIDTH * 2 + GRID_COLUMN_GAP;
const RESOURCE_POLL_INTERVAL_MS = 50;
const MAX_RESOURCE_RETRIES = 3;
const LAYOUT_NOTICE =
  "pi-welcome-screen: unrecognized Pi layout — using native panel";
const RESOURCE_PANEL_INDEX = 1;
/** Set to a truthy value to always show every list instead of headings. */
export const ALWAYS_EXPANDED_ENV = "PI_WELCOME_SCREEN_EXPANDED";

export function alwaysExpandedFromEnv(): boolean {
  return ["1", "true", "yes", "on"].includes(
    process.env[ALWAYS_EXPANDED_ENV]?.trim().toLowerCase() ?? "",
  );
}

// Pi 1.0 brand logo: fixed colors across themes, mirroring pi's own piLogoLines().
const PI_BRAND_CORAL = rgbColor(228, 138, 122);
const PI_BRAND_BLUE = rgbColor(79, 142, 179);
const PI_BRAND_YELLOW = rgbColor(234, 182, 93);
const ANSI_RESET = "\x1b[0m";

export type WelcomeSection = "Context" | "Skills" | "Prompts" | "Extensions";
const WELCOME_SECTIONS: readonly WelcomeSection[] = [
  "Context",
  "Skills",
  "Prompts",
  "Extensions",
];

/**
 * Expanded shows every list, like Pi's own Ctrl+O resource view. Collapsed
 * keeps the grid but shows each heading with a count; clicking a heading opens
 * that one section below the grid.
 */
export interface WelcomeView {
  expanded: boolean;
  open?: WelcomeSection;
}

const EXPANDED_VIEW: WelcomeView = { expanded: true };
const COLLAPSED_BADGE = "✗";
// Heaviest single-column dot; "⬤" renders double-width in many terminals.
const SUMMARY_SEPARATOR = "●";

/** A clickable collapsed heading: zero-based row and [start, end) columns. */
export interface SectionToggle {
  section: WelcomeSection;
  row: number;
  start: number;
  end: number;
}

export interface WelcomeResources {
  context: string[];
  skills: string[];
  prompts: string[];
  extensions: string[];
  /** Context files inside the working directory; rendered one step brighter. */
  projectContext?: string[];
  /** Skill names loaded from the project scope; rendered one step brighter. */
  projectSkills?: string[];
  /** Prompt names loaded from the project scope; rendered one step brighter. */
  projectPrompts?: string[];
  /** Extensions loaded from npm or git packages. */
  packageExtensions?: string[];
  /** Local extension entry points outside Pi's extension directories. */
  sourceExtensions?: string[];
  /** @deprecated Use packageExtensions. */
  vendoredExtensions?: string[];
}

/**
 * Health assessment for npm-installed package extensions, gathered
 * asynchronously once the welcome header has rendered its first snapshot.
 * Local and source-path extensions are skipped: they have no registry or
 * store manifest to compare against.
 */
export type ExtensionHealthSeverity = "ok" | "behind" | "blocked" | "odd";

export interface ExtensionHealth {
  /** Installed version read from the agent npm store manifest. */
  installed?: string;
  /** Range the package is pinned to in the agent npm store's package.json. */
  declaredRange?: string;
  /** Latest published version from the npm registry, when reachable. */
  latest?: string;
  /** Bare import specifiers not covered by the package's declared deps/peers. */
  undeclaredImports?: string[];
  /** Direct dependencies whose package directory is absent from the store. */
  missingDeps?: string[];
  severity: ExtensionHealthSeverity;
}

export type ExtensionHealthMap = ReadonlyMap<string, ExtensionHealth>;

// Pi's extension loader makes the SDK scope importable without those packages
// being materialized in the npm store, so they never count as oddities.
const LOADER_BACKED_SCOPES = ["@earendil-works"];

const NPM_PACKAGE_NAME = /^(?:@[^/]+\/)?[^/@\s]+$/;

export function compareVersions(left: string, right: string): number {
  const parse = (version: string) =>
    (version.split("-", 1)[0] ?? "")
      .split(".")
      .map((part) => Number.parseInt(part, 10) || 0);
  const a = parse(left);
  const b = parse(right);
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const leftPart = a[index] ?? 0;
    const rightPart = b[index] ?? 0;
    if (leftPart !== rightPart) return leftPart < rightPart ? -1 : 1;
  }
  return 0;
}

/**
 * True when the store's declared range cannot reach the latest published
 * major — the `^1.20.0` pinned against `2.7.1` rpiv-todo shape.
 */
export function rangeBlocksMajor(
  range: string | undefined,
  latest: string | undefined,
): boolean {
  if (!range || !latest) return false;
  const normalized = range.trim();
  if (normalized === "*" || normalized === "latest") return false;
  const pinnedMajor = /^[\^~]?(\d+)(?:\.|$)/.exec(normalized)?.[1];
  const latestMajor = /^(\d+)/.exec(latest)?.[1];
  if (!pinnedMajor || !latestMajor) return false;
  return Number.parseInt(pinnedMajor, 10) < Number.parseInt(latestMajor, 10);
}

/**
 * Import specifiers in source, with comments stripped so strings inside them
 * do not match.
 */
export function extractImportSpecifiers(source: string): string[] {
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, ""))
    .join("\n");
  const specifiers: string[] = [];
  const staticImport = /\bfrom\s*["']([^"']+)["']/g;
  let match: RegExpExecArray | null;
  while ((match = staticImport.exec(withoutComments))) {
    specifiers.push(match[1] ?? "");
  }
  const dynamicImport = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
  while ((match = dynamicImport.exec(withoutComments))) {
    specifiers.push(match[1] ?? "");
  }
  return specifiers;
}

function isRelativeSpecifier(specifier: string): boolean {
  return /^(?:\.\.?\/|\/|~\/|[A-Za-z]:\\)/.test(specifier);
}

/** Bare specifiers neither relative, node builtins, loader-backed, nor declared. */
export function findUndeclaredImports(
  source: string,
  declared: ReadonlySet<string>,
): string[] {
  return unique(
    extractImportSpecifiers(source).filter((specifier) => {
      if (specifier.startsWith("node:")) return false;
      if (isRelativeSpecifier(specifier)) return false;
      if (
        LOADER_BACKED_SCOPES.some(
          (scope) => specifier === scope || specifier.startsWith(`${scope}/`),
        )
      )
        return false;
      const isDeclared = [...declared].some(
        (dependency) =>
          specifier === dependency || specifier.startsWith(`${dependency}/`),
      );
      return !isDeclared;
    }),
  );
}

/** Injectable runtime for health collection so tests never touch disk or network. */
export interface ExtensionHealthEnvironment {
  /** Agent npm store root (holds the store's package.json). */
  storeRoot: string;
  /** Installed package manifest directory (store/node_modules). */
  storeModules: string;
  readJson: (path: string) => unknown | undefined;
  readText: (path: string) => string | undefined;
  exists: (path: string) => boolean;
  fetchLatestVersion: (
    name: string,
    signal: AbortSignal,
  ) => Promise<string | undefined>;
}

interface PackageManifest {
  version?: unknown;
  main?: unknown;
  exports?: unknown;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

export function createHealthEnvironment(
  baseDir: string,
): ExtensionHealthEnvironment {
  const storeRoot = join(baseDir, "npm");
  return {
    storeRoot,
    storeModules: join(storeRoot, "node_modules"),
    readJson(path) {
      try {
        return JSON.parse(readFileSync(path, "utf8")) as unknown;
      } catch {
        return undefined;
      }
    },
    readText(path) {
      try {
        return readFileSync(path, "utf8");
      } catch {
        return undefined;
      }
    },
    exists: existsSync,
    fetchLatestVersion: fetchNpmLatestVersion,
  };
}

/**
 * Latest published version for a package, or undefined when the registry is
 * unreachable. Honors the caller's abort signal and adds its own timeout so a
 * stalled network never blocks the welcome render.
 */
export async function fetchNpmLatestVersion(
  name: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  timeoutMs = 3000,
): Promise<string | undefined> {
  if (signal.aborted) return undefined;
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort);
  const timer = setTimeout(abort, timeoutMs);
  try {
    const encoded = name.split("/").map(encodeURIComponent).join("/");
    const response = await fetcher(
      `https://registry.npmjs.org/${encoded}/latest`,
      { signal: controller.signal, headers: { accept: "application/json" } },
    );
    if (!response.ok) return undefined;
    const body = (await response.json()) as { version?: unknown };
    return typeof body.version === "string" ? body.version : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

function resolveEntryFile(
  name: string,
  manifest: PackageManifest,
  env: ExtensionHealthEnvironment,
): string | undefined {
  const candidates: string[] = [];
  const exportsField = manifest.exports;
  if (typeof exportsField === "string") {
    candidates.push(exportsField);
  } else if (exportsField && typeof exportsField === "object") {
    const entryPoint = (exportsField as Record<string, unknown>)["."];
    if (typeof entryPoint === "string") {
      candidates.push(entryPoint);
    } else if (entryPoint && typeof entryPoint === "object") {
      const importTarget = (entryPoint as Record<string, unknown>)["import"];
      const defaultTarget = (entryPoint as Record<string, unknown>)["default"];
      if (typeof importTarget === "string") candidates.push(importTarget);
      else if (typeof defaultTarget === "string")
        candidates.push(defaultTarget);
    }
  }
  if (typeof manifest.main === "string") candidates.push(manifest.main);
  candidates.push("./src/index.ts", "./index.ts");

  for (const candidate of candidates) {
    if (env.exists(join(env.storeModules, name, candidate))) return candidate;
  }
  return undefined;
}

export function assessHealthSeverity(health: {
  installed?: string | undefined;
  declaredRange?: string | undefined;
  latest?: string | undefined;
  undeclaredImports?: string[] | undefined;
  missingDeps?: string[] | undefined;
}): ExtensionHealthSeverity {
  const blockedPin = rangeBlocksMajor(health.declaredRange, health.latest);
  if (blockedPin || (health.missingDeps?.length ?? 0) > 0) return "blocked";
  if (
    health.installed !== undefined &&
    health.latest !== undefined &&
    compareVersions(health.installed, health.latest) < 0
  )
    return "behind";
  if ((health.undeclaredImports?.length ?? 0) > 0) return "odd";
  return "ok";
}

async function assessPackageHealth(
  name: string,
  env: ExtensionHealthEnvironment,
  signal: AbortSignal,
): Promise<ExtensionHealth | undefined> {
  const manifest = env.readJson(
    join(env.storeModules, name, "package.json"),
  ) as PackageManifest | undefined;
  if (!manifest || typeof manifest.version !== "string") return undefined;

  const storeManifest = env.readJson(join(env.storeRoot, "package.json")) as
    | { dependencies?: Record<string, string> }
    | undefined;
  const declaredRange = storeManifest?.dependencies?.[name];

  const declared = new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
  ]);
  const missingDeps = Object.keys(manifest.dependencies ?? {}).filter(
    (dependency) => !env.exists(join(env.storeModules, dependency)),
  );
  const entry = resolveEntryFile(name, manifest, env);
  const source = entry
    ? (env.readText(join(env.storeModules, name, entry)) ?? "")
    : "";
  const undeclaredImports =
    source.length > 0 ? findUndeclaredImports(source, declared) : undefined;

  const latest = await env.fetchLatestVersion(name, signal);
  const installed = manifest.version;
  const severity = assessHealthSeverity({
    installed,
    declaredRange,
    latest,
    undeclaredImports,
    missingDeps,
  });
  return {
    severity,
    ...(installed !== undefined ? { installed } : {}),
    ...(declaredRange !== undefined ? { declaredRange } : {}),
    ...(latest !== undefined ? { latest } : {}),
    ...(undeclaredImports !== undefined && undeclaredImports.length > 0
      ? { undeclaredImports }
      : {}),
    ...(missingDeps.length > 0 ? { missingDeps } : {}),
  };
}

export async function collectExtensionHealth(
  names: readonly string[],
  env: ExtensionHealthEnvironment,
  signal: AbortSignal,
): Promise<ExtensionHealthMap> {
  const results = await Promise.allSettled(
    names.map((name) => assessPackageHealth(name, env, signal)),
  );
  const health = new Map<string, ExtensionHealth>();
  results.forEach((result, index) => {
    const name = names[index];
    if (name && result.status === "fulfilled" && result.value) {
      health.set(name, result.value);
    }
  });
  return health;
}

export function describeHealthIssue(
  name: string,
  health: ExtensionHealth,
): string {
  if (health.severity === "blocked") {
    if (health.declaredRange && health.latest) {
      return `${name} pinned ${health.declaredRange} — ${health.latest} available`;
    }
    if ((health.missingDeps?.length ?? 0) > 0) {
      return `${name}: missing ${health.missingDeps?.join(", ")}`;
    }
  }
  if (health.severity === "behind" && health.installed && health.latest) {
    return `${name} ${health.installed} → ${health.latest}`;
  }
  if ((health.undeclaredImports?.length ?? 0) > 0) {
    const count = health.undeclaredImports?.length ?? 0;
    return `${name}: ${count} undeclared import${count === 1 ? "" : "s"}`;
  }
  return `${name}: ${health.severity}`;
}

interface CollapsedTextComponent extends Component {
  getCollapsedText?: () => string;
  getExpandedText?: () => string;
}

// Pi 1.0 resource sections: ExpandableText stores its content thunks behind a
// `build` callback and the current expansion in `state.expanded`.
interface ExpandableTextComponent extends Component {
  build?: () => string;
  state?: { expanded?: boolean };
}

interface ResourcePanel extends Component {
  children: Component[];
  addChild(component: Component): void;
  removeChild(component: Component): void;
}

interface RemovedResourceChild {
  component: Component;
  originalIndex: number;
}

interface ResourceBridge {
  panel: ResourcePanel;
  removedChildren: RemovedResourceChild[];
}

interface ResourcePanelSnapshot {
  resourceText: string;
  expandedExtensionsText?: string;
  expandedSkillsText?: string;
  expandedPromptsText?: string;
  knownChildren: Component[];
}

function stripAnsi(text: string): string {
  return text.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "");
}

function isResourcePanel(
  component: Component | undefined,
): component is ResourcePanel {
  if (!component || typeof component !== "object") return false;
  const candidate = component as Partial<Container>;
  return (
    Array.isArray(candidate.children) &&
    typeof candidate.addChild === "function" &&
    typeof candidate.removeChild === "function"
  );
}

function getSectionHeading(text: string): string | undefined {
  return stripAnsi(text.split("\n", 1)[0] ?? "")
    .trim()
    .match(/^\[([^\]]+)\]$/)?.[1];
}

/** Collapsed section text across Pi 0.84 method API and Pi 1.0 ExpandableText shape. */
function readCollapsedText(child: Component): string | undefined {
  const method = child as CollapsedTextComponent;
  if (typeof method.getCollapsedText === "function") {
    return method.getCollapsedText();
  }
  const expandable = child as ExpandableTextComponent;
  if (
    typeof expandable.build !== "function" ||
    !expandable.state ||
    typeof expandable.state.expanded !== "boolean"
  ) {
    return undefined;
  }
  const wasExpanded = expandable.state.expanded;
  try {
    expandable.state.expanded = false;
    return expandable.build();
  } finally {
    expandable.state.expanded = wasExpanded;
  }
}

/** Expanded section text across both Pi shapes, or undefined when unavailable. */
function readExpandedText(child: Component): string | undefined {
  const method = child as CollapsedTextComponent;
  if (typeof method.getExpandedText === "function") {
    return method.getExpandedText();
  }
  const expandable = child as ExpandableTextComponent;
  if (
    typeof expandable.build !== "function" ||
    !expandable.state ||
    typeof expandable.state.expanded !== "boolean"
  ) {
    return undefined;
  }
  const wasExpanded = expandable.state.expanded;
  try {
    expandable.state.expanded = true;
    return expandable.build();
  } finally {
    expandable.state.expanded = wasExpanded;
  }
}

function inspectResourcePanel(panel: ResourcePanel): ResourcePanelSnapshot {
  const sections: string[] = [];
  const knownChildren: Component[] = [];
  let expandedExtensionsText: string | undefined;
  let expandedSkillsText: string | undefined;
  let expandedPromptsText: string | undefined;

  for (const child of panel.children) {
    const text = readCollapsedText(child);
    if (text === undefined) continue;

    const heading = getSectionHeading(text);
    if (heading === "Themes") {
      knownChildren.push(child);
      continue;
    }
    if (!WELCOME_SECTIONS.some((section) => section === heading)) continue;

    knownChildren.push(child);
    sections.push(text);
    const expanded = readExpandedText(child);
    if (expanded === undefined) continue;

    if (
      heading === "Extensions" ||
      /(?:^|\n)\s*\[Extensions\]\s*(?:\n|$)/.test(stripAnsi(text))
    ) {
      expandedExtensionsText = expanded;
    } else if (heading === "Skills") {
      expandedSkillsText = expanded;
    } else if (heading === "Prompts") {
      expandedPromptsText = expanded;
    }
  }

  return {
    resourceText: sections.join("\n"),
    ...(expandedExtensionsText ? { expandedExtensionsText } : {}),
    ...(expandedSkillsText ? { expandedSkillsText } : {}),
    ...(expandedPromptsText ? { expandedPromptsText } : {}),
    knownChildren,
  };
}

function splitList(body: string[]): string[] {
  return body
    .join(" ")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function normalizeExtensionName(label: string): string {
  let name = label.trim().replace(/^npm:/, "").replace(/\\/g, "/");
  // Windows drive letters use a colon as part of the path, not as the
  // separator between a package name and its extension entry point.
  const packageSeparator = /^[A-Za-z]:\//.test(name) ? -1 : name.indexOf(":");
  const isPackageLabel = packageSeparator !== -1;
  if (isPackageLabel) name = name.slice(0, packageSeparator);

  name = name.replace(/\/$/, "");
  if (!isPackageLabel && !name.startsWith("@")) {
    if (/\/(?:index)\.(?:[cm]?[jt]s)$/.test(name)) return name;
    const segments = name.split("/").filter(Boolean);
    const fileName = segments.pop() ?? name;
    name = fileName;
  }
  return name.replace(/\.(?:[cm]?[jt]s)$/, "");
}

function isWelcomeScreenExtension(name: string): boolean {
  const normalized = name.replace(/\\/g, "/");
  return (
    name === "welcome-screen" ||
    name === "pi-welcome-screen" ||
    name === "@pi-kaush/pi-welcome-screen" ||
    /\/(?:pi-)?welcome-screen(?:\/|$)/.test(normalized)
  );
}

export function sortExtensionNames(names: string[]): string[] {
  return [...names].sort((left, right) => {
    const scopeOrder =
      Number(left.startsWith("@")) - Number(right.startsWith("@"));
    return scopeOrder || left.localeCompare(right);
  });
}

function unique(items: string[]): string[] {
  return [...new Set(items.filter(Boolean))];
}

interface ExtensionGroups {
  localExtensions: string[];
  packageExtensions: string[];
  sourceExtensions: string[];
}

function isPackageSource(label: string): boolean {
  return label.startsWith("npm:") || label.startsWith("git:");
}

function normalizePackageSource(label: string): string {
  return label.replace(/^(?:npm|git):/, "");
}

interface GitPackageSource {
  label: string;
  revision: string | undefined;
}

function splitGitRevision(pathWithRevision: string): {
  path: string;
  revision: string | undefined;
} {
  const separator = pathWithRevision.indexOf("@");
  if (separator === -1) return { path: pathWithRevision, revision: undefined };
  return {
    path: pathWithRevision.slice(0, separator),
    revision: pathWithRevision.slice(separator + 1),
  };
}

function parseGitPackageSource(source: string): GitPackageSource {
  const value = source.replace(/^git:/, "");
  const scpMatch = value.match(/^git@([^:]+):(.+)$/);
  if (scpMatch) {
    const { path, revision } = splitGitRevision(scpMatch[2] ?? "");
    return {
      label: `${scpMatch[1] ?? ""}/${path}`.replace(/\.git$/, ""),
      revision,
    };
  }

  if (value.includes("://")) {
    try {
      const url = new URL(value);
      const { path, revision } = splitGitRevision(
        url.pathname.replace(/^\/+/, ""),
      );
      return {
        label: `${url.hostname}/${path}`.replace(/\.git$/, ""),
        revision,
      };
    } catch {
      return { label: value, revision: undefined };
    }
  }

  const slash = value.indexOf("/");
  if (slash === -1) return { label: value, revision: undefined };
  const { path, revision } = splitGitRevision(value.slice(slash + 1));
  return {
    label: `${value.slice(0, slash)}/${path}`.replace(/\.git$/, ""),
    revision,
  };
}

function formatPackageExtensionLabel(
  source: string,
  extensionPaths: string[],
): string {
  const extensionNames = unique(
    extensionPaths
      .map((path) => path.replace(/\\/g, "/").split("/").pop() ?? "")
      .filter((name) => /\.[cm]?[jt]s$/.test(name)),
  );
  if (!source.startsWith("git:")) {
    return [normalizePackageSource(source), ...extensionNames].join(" ");
  }

  const { label, revision } = parseGitPackageSource(source);
  return [
    label,
    ...extensionNames,
    ...(revision ? [`@${revision.slice(0, 6)}`] : []),
  ].join(" ");
}

function isExplicitSourcePath(label: string): boolean {
  const normalized = label.replace(/\\/g, "/");
  return (
    normalized.startsWith("/") ||
    normalized.startsWith("~/") ||
    normalized.startsWith("./") ||
    normalized.startsWith("../") ||
    /^[A-Za-z]:\//.test(normalized) ||
    /\/(?:index)\.(?:[cm]?[jt]s)$/.test(normalized)
  );
}

function parseExpandedExtensionGroups(
  text: string | undefined,
  localExtensionNames: Set<string>,
): ExtensionGroups | undefined {
  if (!text || getSectionHeading(text) !== "Extensions") return undefined;

  const localExtensions: string[] = [];
  const packageExtensions: string[] = [];
  const sourceExtensions: string[] = [];
  let foundItem = false;
  let currentPackageSource: string | undefined;
  let currentPackagePaths: string[] = [];
  const flushPackage = () => {
    if (!currentPackageSource) return;
    packageExtensions.push(
      formatPackageExtensionLabel(currentPackageSource, currentPackagePaths),
    );
    currentPackageSource = undefined;
    currentPackagePaths = [];
  };

  for (const rawLine of text.split("\n").slice(1)) {
    const line = stripAnsi(rawLine).replace(/\s+$/, "");
    const packageSource = line.match(/^ {4}((?:npm|git):.+)$/)?.[1];
    if (packageSource) {
      flushPackage();
      currentPackageSource = packageSource;
      foundItem = true;
      continue;
    }

    const packagePath = line.match(/^ {6}(\S.*)$/)?.[1];
    if (packagePath && currentPackageSource) {
      currentPackagePaths.push(packagePath);
      continue;
    }

    flushPackage();
    const path = line.match(/^ {4}(\S.*)$/)?.[1];
    if (!path || /^(?:project|user|path)$/.test(path)) continue;

    const name = normalizeExtensionName(path);
    if (
      localExtensionNames.has(name) ||
      /(?:^|\/)\.pi\/(?:agent\/)?extensions(?:\/|$)/.test(
        path.replace(/\\/g, "/"),
      )
    ) {
      localExtensions.push(name);
    } else {
      sourceExtensions.push(path.replace(/\\/g, "/"));
    }
    foundItem = true;
  }

  flushPackage();

  if (!foundItem) return undefined;
  return {
    localExtensions: sortExtensionNames(unique(localExtensions)),
    packageExtensions: sortExtensionNames(unique(packageExtensions)),
    sourceExtensions: sortExtensionNames(unique(sourceExtensions)),
  };
}

function classifyCompactExtensionLabels(
  labels: string[],
  localExtensionNames: Set<string>,
): ExtensionGroups {
  const localExtensions: string[] = [];
  const packageExtensions: string[] = [];
  const sourceExtensions: string[] = [];

  for (const label of labels) {
    const name = normalizeExtensionName(label);
    const indexParent = label
      .replace(/\\/g, "/")
      .match(/(?:^|\/)([^/]+)\/index\.(?:[cm]?[jt]s)$/)?.[1];
    if (
      localExtensionNames.has(name) ||
      localExtensionNames.has(indexParent ?? "")
    )
      localExtensions.push(name);
    else if (isPackageSource(label) || name.startsWith("@"))
      packageExtensions.push(
        isPackageSource(label) ? normalizePackageSource(label) : name,
      );
    else if (isExplicitSourcePath(label)) sourceExtensions.push(name);
    else packageExtensions.push(name);
  }

  return {
    localExtensions: sortExtensionNames(unique(localExtensions)),
    packageExtensions: sortExtensionNames(unique(packageExtensions)),
    sourceExtensions: sortExtensionNames(unique(sourceExtensions)),
  };
}

function getLocalExtensionNames(): Set<string> {
  const extensionsDir = join(getAgentDir(), "extensions");
  try {
    return new Set(
      readdirSync(extensionsDir, { withFileTypes: true }).flatMap((entry) => {
        if (/\.[cm]?[jt]s$/.test(entry.name))
          return normalizeExtensionName(entry.name);
        if (
          entry.isDirectory() &&
          existsSync(join(extensionsDir, entry.name, "index.ts"))
        ) {
          return entry.name;
        }
        return [];
      }),
    );
  } catch {
    return new Set();
  }
}

/** Skill name for a displayed path; frontmatter names may differ from the directory. */
function skillNameFromPath(path: string): string {
  const segments = path.replace(/\\/g, "/").split("/").filter(Boolean);
  const file = segments[segments.length - 1] ?? "";
  if (/^SKILL\.md$/i.test(file)) return segments[segments.length - 2] ?? "";
  return file.replace(/\.md$/i, "");
}

/**
 * Visits the direct entries Pi lists under a `project` scope header in an
 * expanded resource listing. Package skills or prompts nested under an
 * `npm:`/`git:` source are not project entries.
 */
function forEachExpandedProjectEntry(
  text: string | undefined,
  heading: string,
  visit: (entry: string) => void,
): void {
  if (!text || getSectionHeading(text) !== heading) return;

  let inProjectGroup = false;

  for (const rawLine of text.split("\n").slice(1)) {
    const line = stripAnsi(rawLine).replace(/\s+$/, "");
    if (!line.trim()) continue;

    if (/^ {2}\S/.test(line)) {
      inProjectGroup = line.trim() === "project";
      continue;
    }
    if (!inProjectGroup) continue;

    const entry = /^ {4}(\S.*)$/.exec(line)?.[1];
    if (!entry || isPackageSource(entry)) continue;
    visit(entry);
  }
}

/**
 * Skill names Pi loaded from the project scope. Pi renders paths rather
 * than names, so a frontmatter name that differs from its directory keeps
 * the dim default instead of guessing.
 */
function parseExpandedProjectSkills(text: string | undefined): string[] {
  const names: string[] = [];
  forEachExpandedProjectEntry(text, "Skills", (entry) => {
    const name = skillNameFromPath(entry);
    if (name) names.push(name);
  });
  return unique(names);
}

/** Prompt names (`/name`) Pi loaded from the project scope. */
function parseExpandedProjectPrompts(
  text: string | undefined,
  knownPrompts: readonly string[],
): string[] {
  const known = new Set(knownPrompts);
  const names: string[] = [];
  forEachExpandedProjectEntry(text, "Prompts", (entry) => {
    // Pi renders templates as `/name`; unmatched display paths never equal
    // a collapsed `/name` entry, so the known set filters them out.
    if (known.has(entry)) names.push(entry);
  });
  return unique(names);
}

/**
 * Pi renders context files inside the working directory as cwd-relative
 * paths and everything else as home-abbreviated or absolute paths, so the
 * display shape alone distinguishes project context from global context.
 */
function isProjectContextEntry(entry: string): boolean {
  return !entry.startsWith("~") && !isAbsolute(entry);
}

export function parseWelcomeResources(
  text: string,
  localExtensionNames = getLocalExtensionNames(),
  expandedExtensionsText?: string,
  expandedSkillsText?: string,
  expandedPromptsText?: string,
): WelcomeResources {
  const bodies = new Map<WelcomeSection, string[]>();
  let currentSection: WelcomeSection | undefined;

  for (const rawLine of text.split("\n")) {
    const line = stripAnsi(rawLine).trim();
    const header = line.match(/^\[([^\]]+)\]$/)?.[1];
    if (header) {
      currentSection = WELCOME_SECTIONS.find((section) => section === header);
      if (currentSection && !bodies.has(currentSection))
        bodies.set(currentSection, []);
      continue;
    }

    if (line && currentSection) bodies.get(currentSection)?.push(line);
  }

  const context = unique(splitList(bodies.get("Context") ?? []));
  const skills = unique(splitList(bodies.get("Skills") ?? []));
  const prompts = unique(splitList(bodies.get("Prompts") ?? []));
  const extensionLabels = unique(splitList(bodies.get("Extensions") ?? []));
  const groups =
    parseExpandedExtensionGroups(expandedExtensionsText, localExtensionNames) ??
    classifyCompactExtensionLabels(extensionLabels, localExtensionNames);
  const extensions = [
    ...groups.localExtensions,
    ...groups.packageExtensions,
    ...groups.sourceExtensions,
  ];

  return {
    context,
    skills,
    prompts,
    extensions,
    projectContext: context.filter(isProjectContextEntry),
    projectSkills: parseExpandedProjectSkills(expandedSkillsText),
    projectPrompts: parseExpandedProjectPrompts(expandedPromptsText, prompts),
    packageExtensions: groups.packageExtensions,
    sourceExtensions: groups.sourceExtensions,
  };
}

function findResourcePanel(tui: TUI): ResourcePanel | undefined {
  // TODO: Replace this bridge when Pi exposes structured startup resources
  // through its custom-header API.
  //
  // Pi 0.84 mounts one stable document in both regular and fullscreen modes:
  // [header, loaded-resources, chat]. Fullscreen scrolls that document without
  // changing the mounted TUI children, so keep both containers mounted.
  const documentContainer = tui.children[0];
  if (isResourcePanel(documentContainer)) {
    const [header, panel, chat] = documentContainer.children;
    if (
      isResourcePanel(header) &&
      isResourcePanel(panel) &&
      isResourcePanel(chat)
    ) {
      return panel;
    }
  }

  // Pi 0.80–0.83 place the loaded-resources container directly after the
  // header. Keep the old full-shape guard so an unknown layout stays untouched.
  if (
    tui.children.length >= 8 &&
    isResourcePanel(tui.children[0]) &&
    isResourcePanel(tui.children[RESOURCE_PANEL_INDEX])
  ) {
    return tui.children[RESOURCE_PANEL_INDEX];
  }

  return undefined;
}

function removeKnownResourceChildren(
  panel: ResourcePanel,
  knownChildren: Component[],
): ResourceBridge {
  const currentChildren = [...panel.children];
  const known = new Set(
    knownChildren.filter((child) => currentChildren.includes(child)),
  );
  const removedChildren = currentChildren.flatMap(
    (component, originalIndex) => {
      const previous = currentChildren[originalIndex - 1];
      const next = currentChildren[originalIndex + 1];
      const remove =
        known.has(component) ||
        (component instanceof Spacer &&
          Boolean(
            (previous && known.has(previous)) || (next && known.has(next)),
          ));
      return remove ? [{ component, originalIndex }] : [];
    },
  );

  for (const { component } of removedChildren) panel.removeChild(component);
  return { panel, removedChildren };
}

function restoreResourcePanel(bridge: ResourceBridge): void {
  for (const { component, originalIndex } of bridge.removedChildren) {
    if (bridge.panel.children.includes(component)) continue;
    const index = Math.min(originalIndex, bridge.panel.children.length);
    bridge.panel.children.splice(index, 0, component);
  }
}

/**
 * The container that holds the custom header: inside Pi 0.84's document
 * container, or the first TUI child in the flat 0.80–0.83 layout.
 */
function findHeaderContainer(
  tui: TUI,
  header: Component,
): ResourcePanel | undefined {
  const first = tui.children[0];
  const candidates = isResourcePanel(first) ? [first.children[0], first] : [];
  return candidates.find(
    (candidate): candidate is ResourcePanel =>
      isResourcePanel(candidate) && candidate.children.includes(header),
  );
}

/** Pi's fullscreen `Model scope:` row after the header, and its spacer. */
function findModelScopeRows(
  container: ResourcePanel,
  header: Component,
): RemovedResourceChild[] {
  const children = container.children;
  const start = children.indexOf(header);
  const index = children.findIndex(
    (child, position) =>
      position > start &&
      !(child instanceof Spacer) &&
      stripAnsi(child.render(80).join(" ")).trim().startsWith("Model scope:"),
  );
  if (index === -1) return [];
  const rows = [
    { component: children[index] as Component, originalIndex: index },
  ];
  const next = children[index + 1];
  if (next instanceof Spacer)
    rows.push({ component: next, originalIndex: index + 1 });
  return rows;
}

function centerBlockLine(
  line: string,
  blockWidth: number,
  width: number,
): string {
  const clipped = truncateToWidth(line, width, "");
  return (
    " ".repeat(Math.max(0, Math.floor((width - blockWidth) / 2))) + clipped
  );
}

function wrapPrefixed(prefix: string, text: string, width: number): string[] {
  const prefixWidth = visibleWidth(prefix);
  if (width <= prefixWidth) return [truncateToWidth(prefix, width, "")];

  const wrapped = wrapTextWithAnsi(text, width - prefixWidth);
  const continuation = " ".repeat(prefixWidth);
  return wrapped.map(
    (line, index) => `${index === 0 ? prefix : continuation}${line}`,
  );
}

type ItemColor = (item: string) => ThemeColor;

function appendSingleColumnRows(
  lines: string[],
  items: string[],
  theme: Theme,
  columnWidth: number,
  itemColor?: ItemColor,
): void {
  for (const item of items) {
    const color = itemColor?.(item) ?? "dim";
    lines.push(
      ...wrapPrefixed(
        theme.fg(color, "  • "),
        theme.fg(color, item),
        columnWidth,
      ),
    );
  }
}

function healthRowText(
  item: string,
  theme: Theme,
  health?: ExtensionHealthMap,
): string {
  const entry = health?.get(item);
  if (!entry || entry.severity === "ok") return theme.fg("dim", item);
  const suffix = healthRowSuffix(entry);
  const text = suffix ? `${item} ${suffix}` : item;
  if (entry.severity === "blocked") return theme.fg("error", text);
  return theme.fg("warning", text);
}

function healthRowSuffix(health: ExtensionHealth): string | undefined {
  if (health.installed && health.latest) {
    if (health.severity === "behind" || health.severity === "blocked") {
      return `↻ ${health.installed}→${health.latest}`;
    }
  }
  if (health.severity === "blocked" && health.declaredRange) {
    return `! pinned ${health.declaredRange}`;
  }
  const importCount = health.undeclaredImports?.length ?? 0;
  if (importCount > 0) {
    return `! ${importCount} undeclared import${importCount === 1 ? "" : "s"}`;
  }
  return undefined;
}

function appendHealthRows(
  lines: string[],
  items: string[],
  theme: Theme,
  columnWidth: number,
  health?: ExtensionHealthMap,
): void {
  for (const item of items) {
    lines.push(
      ...wrapPrefixed(
        theme.fg("dim", "  • "),
        healthRowText(item, theme, health),
        columnWidth,
      ),
    );
  }
}

function getColumnWidths(listWidth: number, columnCount: number): number[] {
  const totalCellWidth = listWidth - LIST_COLUMN_GAP * (columnCount - 1);
  const baseCellWidth = Math.floor(totalCellWidth / columnCount);
  const widerCellCount = totalCellWidth % columnCount;
  return Array.from(
    { length: columnCount },
    (_, index) => baseCellWidth + (index < widerCellCount ? 1 : 0),
  );
}

function canUseThreeColumns(items: string[], columnWidth: number): boolean {
  const listWidth = Math.max(1, columnWidth - 2);
  const fittingColumns = Math.floor(
    (listWidth + LIST_COLUMN_GAP) / (MIN_LIST_COLUMN_WIDTH + LIST_COLUMN_GAP),
  );
  if (fittingColumns < 3) return false;

  const rowsPerColumn = Math.ceil(items.length / 3);
  const cellWidths = getColumnWidths(listWidth, 3);
  return items.every((item, index) => {
    const column = Math.floor(index / rowsPerColumn);
    return visibleWidth(`• ${item}`) <= (cellWidths[column] ?? 0);
  });
}

function getSharedMultiColumnCount(
  resources: WelcomeResources,
  columnWidth: number,
): 2 | 3 {
  const packageExtensions = new Set(
    resources.packageExtensions ??
      resources.vendoredExtensions ??
      resources.extensions.filter((name) => name.startsWith("@")),
  );
  const sourceExtensions = new Set(resources.sourceExtensions ?? []);
  const localExtensions = resources.extensions.filter(
    (name) => !packageExtensions.has(name) && !sourceExtensions.has(name),
  );
  const multiColumnLists = [resources.skills, localExtensions].filter(
    (items) => items.length > MAX_LIST_ROWS_PER_COLUMN,
  );
  return multiColumnLists.every((items) =>
    canUseThreeColumns(items, columnWidth),
  )
    ? 3
    : 2;
}

function appendColumnRows(
  lines: string[],
  items: string[],
  theme: Theme,
  columnWidth: number,
  sharedColumnCount?: 2 | 3,
  itemColor?: ItemColor,
): void {
  const listWidth = Math.max(1, columnWidth - 2);
  const desiredColumns = Math.ceil(items.length / MAX_LIST_ROWS_PER_COLUMN);
  const fittingColumns = Math.max(
    1,
    Math.floor(
      (listWidth + LIST_COLUMN_GAP) / (MIN_LIST_COLUMN_WIDTH + LIST_COLUMN_GAP),
    ),
  );
  const requestedColumns =
    sharedColumnCount && items.length > MAX_LIST_ROWS_PER_COLUMN
      ? sharedColumnCount
      : desiredColumns;
  const columnCount = Math.min(requestedColumns, fittingColumns);

  appendColumnCells(lines, items, theme, columnWidth, columnCount, itemColor);
}

/** Lays items out top-to-bottom in exactly `columnCount` equal columns. */
function appendColumnCells(
  lines: string[],
  items: string[],
  theme: Theme,
  columnWidth: number,
  columnCount: number,
  itemColor?: ItemColor,
): void {
  if (columnCount === 1) {
    appendSingleColumnRows(lines, items, theme, columnWidth, itemColor);
    return;
  }

  const listWidth = Math.max(1, columnWidth - 2);
  const rowsPerColumn = Math.ceil(items.length / columnCount);
  const cellWidths = getColumnWidths(listWidth, columnCount);

  for (let row = 0; row < rowsPerColumn; row += 1) {
    const cells = cellWidths.map((cellWidth, column) => {
      const item = items[column * rowsPerColumn + row];
      if (!item) return " ".repeat(cellWidth);

      // truncateToWidth inserts ANSI resets around its ellipsis. Strip those
      // and color each cell individually so a highlighted item cannot reset
      // the color of the cells that follow it.
      const cell = stripAnsi(truncateToWidth(`• ${item}`, cellWidth, "…"));
      const padding = " ".repeat(Math.max(0, cellWidth - visibleWidth(cell)));
      return theme.fg(itemColor?.(item) ?? "dim", cell) + padding;
    });
    lines.push(`  ${cells.join(" ".repeat(LIST_COLUMN_GAP))}`.trimEnd());
  }
}
/**
 * Columns as wide as the longest label rather than stretched across the
 * width, so an open panel keeps the grid's spacing. When full labels would
 * force a long list into one tall column, cells shrink to typical label
 * widths and only the outliers truncate.
 */
function appendFittedColumns(
  lines: string[],
  items: string[],
  theme: Theme,
  width: number,
  itemColor?: ItemColor,
): void {
  const labelWidths = items.map((item) => visibleWidth(`• ${item}`));
  const fittingColumns = (cellWidth: number) =>
    Math.max(
      1,
      Math.floor((width - 2 + LIST_COLUMN_GAP) / (cellWidth + LIST_COLUMN_GAP)),
    );
  const desiredColumns = Math.ceil(items.length / MAX_LIST_ROWS_PER_COLUMN);

  const fullCellWidth = Math.max(MIN_LIST_COLUMN_WIDTH, ...labelWidths);
  const truncate = desiredColumns > 1 && fittingColumns(fullCellWidth) === 1;
  const sortedWidths = [...labelWidths].sort((left, right) => left - right);
  const typicalCellWidth = Math.max(
    MIN_LIST_COLUMN_WIDTH,
    sortedWidths[Math.floor((sortedWidths.length - 1) * 0.75)] ?? 0,
  );
  // Halving a tall list beats full names: when truncating, allow two narrow
  // columns even where two typical cells would not fit.
  const canSplit = width - 2 >= 2 * MIN_TRUNCATED_CELL_WIDTH + LIST_COLUMN_GAP;
  const cellWidth = truncate ? typicalCellWidth : fullCellWidth;
  const columns = Math.min(
    desiredColumns,
    truncate && canSplit
      ? Math.max(2, fittingColumns(cellWidth))
      : fittingColumns(cellWidth),
  );
  // Truncated cells share the whole width so as few labels as possible clip.
  const fittedWidth = truncate
    ? width
    : Math.min(
        width,
        2 + columns * cellWidth + (columns - 1) * LIST_COLUMN_GAP,
      );
  appendColumnCells(lines, items, theme, fittedWidth, columns, itemColor);
}

function appendSection(
  lines: string[],
  title: WelcomeSection,
  body: string[],
  theme: Theme,
  columnWidth: number,
  layout: "single" | "columns" | "fitted",
  sharedColumnCount?: 2 | 3,
  itemColor?: ItemColor,
): void {
  if (body.length === 0) return;
  if (lines.length > 0) lines.push("");
  lines.push(theme.fg("mdHeading", `[${title}]`));

  if (layout === "single")
    appendSingleColumnRows(lines, body, theme, columnWidth, itemColor);
  else if (layout === "fitted")
    appendFittedColumns(lines, body, theme, columnWidth, itemColor);
  else
    appendColumnRows(
      lines,
      body,
      theme,
      columnWidth,
      sharedColumnCount,
      itemColor,
    );
}

function appendExtensionsSection(
  lines: string[],
  extensions: string[],
  packageExtensionNames: string[] | undefined,
  sourceExtensionNames: string[] | undefined,
  theme: Theme,
  columnWidth: number,
  sharedColumnCount: 2 | 3 | undefined,
  health?: ExtensionHealthMap,
  fitColumns = false,
): void {
  if (extensions.length === 0) return;
  if (lines.length > 0) lines.push("");
  lines.push(theme.fg("mdHeading", "[Extensions]"));

  const packageExtensions = new Set(
    // Keep direct callers that provide only `extensions` backward compatible.
    packageExtensionNames ?? extensions.filter((name) => name.startsWith("@")),
  );
  const sourceExtensions = new Set(sourceExtensionNames ?? []);
  const localExtensions = extensions.filter(
    (name) => !packageExtensions.has(name) && !sourceExtensions.has(name),
  );
  const installedPackageExtensions = extensions.filter((name) =>
    packageExtensions.has(name),
  );
  const linkedSourceExtensions = extensions.filter((name) =>
    sourceExtensions.has(name),
  );
  const groups = [
    { title: "Local", items: localExtensions, multiColumn: true },
    {
      title: "Packages",
      items: installedPackageExtensions,
      multiColumn: false,
    },
    {
      title: "Source paths",
      items: linkedSourceExtensions,
      multiColumn: false,
    },
  ].filter(({ items }) => items.length > 0);

  for (const [index, group] of groups.entries()) {
    if (index > 0) lines.push("");
    lines.push(theme.fg("muted", `  ${group.title}`));
    if (group.multiColumn && fitColumns) {
      appendFittedColumns(lines, group.items, theme, columnWidth);
    } else if (group.multiColumn) {
      appendColumnRows(
        lines,
        group.items,
        theme,
        columnWidth,
        sharedColumnCount,
      );
    } else if (group.title === "Packages") {
      appendHealthRows(lines, group.items, theme, columnWidth, health);
    } else {
      appendSingleColumnRows(lines, group.items, theme, columnWidth);
    }
  }
}

function piLogoLines(theme: Theme): string[] {
  const mode = theme.getColorMode();
  const fg = (color: Color) => foregroundAnsi(color, mode);
  // The fourth cell of the top line is empty, so it is padded to the bottom line's width.
  const top = `${fg(PI_BRAND_CORAL)}${backgroundAnsi(PI_BRAND_BLUE, mode)}▀${ANSI_RESET}${fg(PI_BRAND_CORAL)}▀█${ANSI_RESET} `;
  const bottom = `${fg(PI_BRAND_BLUE)}█▀${ANSI_RESET} ${fg(PI_BRAND_YELLOW)}█${ANSI_RESET}`;
  return [top, bottom];
}

/** Text fallback for terminals that misrender half-block pixels (Apple Terminal). */
function piWordmark(theme: Theme): string {
  const mode = theme.getColorMode();
  return `${foregroundAnsi(PI_BRAND_CORAL, mode)}P${ANSI_RESET}${foregroundAnsi(PI_BRAND_YELLOW, mode)}i${ANSI_RESET}`;
}

function renderBrandColumn(theme: Theme, columnWidth: number): string[] {
  const lines: string[] = [];
  const logo = isAppleTerminalSession()
    ? [piWordmark(theme)]
    : piLogoLines(theme);
  const logoWidth = Math.max(...logo.map((line) => visibleWidth(line)));
  for (const logoLine of logo) {
    lines.push(centerBlockLine(logoLine, logoWidth, columnWidth));
  }
  lines.push("");
  const versionSummary = theme.fg(
    "dim",
    theme.name ? `v${VERSION} [${theme.name}]` : `v${VERSION}`,
  );
  lines.push(
    centerBlockLine(versionSummary, visibleWidth(versionSummary), columnWidth),
  );
  return lines;
}

function appendResourceSection(
  lines: string[],
  title: WelcomeSection,
  resources: WelcomeResources,
  theme: Theme,
  columnWidth: number,
  sharedColumnCount: 2 | 3 | undefined,
  health?: ExtensionHealthMap,
  /** Size list columns to their labels, for the full-width open panel. */
  fitColumns = false,
): void {
  if (title === "Extensions") {
    appendExtensionsSection(
      lines,
      resources.extensions,
      resources.packageExtensions ?? resources.vendoredExtensions,
      resources.sourceExtensions,
      theme,
      columnWidth,
      sharedColumnCount,
      health,
      fitColumns,
    );
    return;
  }

  const sectionOptions = {
    Context: {
      body: resources.context,
      projectEntries: new Set(resources.projectContext ?? []),
      layout: "single" as const,
      columnCount: undefined,
    },
    Skills: {
      body: resources.skills,
      projectEntries: new Set(resources.projectSkills ?? []),
      layout: fitColumns ? ("fitted" as const) : ("columns" as const),
      columnCount: sharedColumnCount,
    },
    Prompts: {
      body: resources.prompts,
      projectEntries: new Set(resources.projectPrompts ?? []),
      layout: fitColumns ? ("fitted" as const) : ("columns" as const),
      columnCount: undefined,
    },
  };
  const section = sectionOptions[title];

  appendSection(
    lines,
    title,
    section.body,
    theme,
    columnWidth,
    section.layout,
    section.columnCount,
    (item) => (section.projectEntries.has(item) ? "muted" : "dim"),
  );
}
function sectionItemCount(
  title: WelcomeSection,
  resources: WelcomeResources,
): number {
  const bodies: Record<WelcomeSection, string[]> = {
    Context: resources.context,
    Skills: resources.skills,
    Prompts: resources.prompts,
    Extensions: resources.extensions,
  };
  return bodies[title].length;
}

/**
 * Flagged packages as glyph counts for the Extensions summary: red `!!N`
 * for blocked packages, yellow `!N` for outdated or otherwise odd ones.
 */
function healthNote(
  resources: WelcomeResources,
  theme: Theme,
  health?: ExtensionHealthMap,
): string | undefined {
  let errors = 0;
  let warnings = 0;
  for (const name of resources.packageExtensions ??
    resources.vendoredExtensions ??
    []) {
    const severity = health?.get(name)?.severity;
    if (severity === "blocked") errors += 1;
    else if (severity === "behind" || severity === "odd") warnings += 1;
  }
  const parts = [
    ...(errors > 0 ? [theme.fg("error", `!!${errors}`)] : []),
    ...(warnings > 0 ? [theme.fg("warning", `!${warnings}`)] : []),
  ];
  return parts.length > 0 ? parts.join(" ") : undefined;
}

function collapsedHeading(
  title: WelcomeSection,
  resources: WelcomeResources,
  theme: Theme,
  view: WelcomeView,
  health?: ExtensionHealthMap,
): string {
  // Link color marks headings as clickable; the open heading's count switches
  // to the theme accent so the selection stands out.
  const countColor = view.open === title ? "accent" : "dim";
  const note =
    title === "Extensions" ? healthNote(resources, theme, health) : undefined;
  return [
    theme.fg("mdLink", title),
    theme.fg(
      countColor,
      `${COLLAPSED_BADGE} ${sectionItemCount(title, resources)}`,
    ),
    ...(note ? [note] : []),
  ].join(" ");
}

/** An open section's list without its heading, which the caller draws. */
function renderOpenSection(
  title: WelcomeSection,
  resources: WelcomeResources,
  theme: Theme,
  width: number,
  health?: ExtensionHealthMap,
): string[] {
  const section: string[] = [];
  appendResourceSection(
    section,
    title,
    resources,
    theme,
    width,
    undefined,
    health,
    true,
  );
  return section.slice(1);
}

/** Centers a block by its widest line, keeping its lines left-aligned. */
function centerBlock(lines: string[], width: number): string[] {
  const blockWidth = Math.max(0, ...lines.map((line) => visibleWidth(line)));
  const pad = " ".repeat(Math.max(0, Math.floor((width - blockWidth) / 2)));
  return lines.map((line) => (line ? pad + line : line));
}

/** Drops the list indent that only made sense beneath a left-aligned heading. */
function outdent(lines: string[]): string[] {
  return lines.map((line) => (line.startsWith("  ") ? line.slice(2) : line));
}

/**
 * Lays summary items out in the fewest balanced rows that fit: four items
 * wrap as 2×2, never 3+1. Every row shares the column widths, so separators
 * line up when the summary wraps, and the grid centers as one block.
 */
function layoutSummary(
  items: string[],
  separator: string,
  width: number,
): string[] {
  const separatorWidth = visibleWidth(separator);
  const itemWidths = items.map((item) => visibleWidth(item));
  for (let rowCount = 1; rowCount <= items.length; rowCount += 1) {
    const columns = Math.ceil(items.length / rowCount);
    const columnWidths = Array.from({ length: columns }, (_, column) =>
      Math.max(...itemWidths.filter((_, index) => index % columns === column)),
    );
    const rowWidth =
      columnWidths.reduce((sum, columnWidth) => sum + columnWidth, 0) +
      separatorWidth * (columns - 1);
    if (rowWidth > width && columns > 1) continue;

    const rows: string[] = [];
    for (let start = 0; start < items.length; start += columns) {
      const row = items.slice(start, start + columns);
      rows.push(
        row
          .map((item, column) =>
            column < row.length - 1
              ? padToWidth(item, columnWidths[column] ?? 0)
              : item,
          )
          .join(separator),
      );
    }
    return centerBlock(rows, width);
  }
  return centerBlock(items, width);
}

/**
 * The collapsed view: brand on top, one centered summary line beneath it,
 * and an open section's list below that. Package problems ride on the
 * Extensions summary, so they stay visible without an extra row.
 */
function renderCollapsedWelcome(
  resources: WelcomeResources,
  theme: Theme,
  width: number,
  view: WelcomeView,
  health?: ExtensionHealthMap,
): string[] {
  const sections = WELCOME_SECTIONS.filter(
    (title) => sectionItemCount(title, resources) > 0,
  );
  let lines = layoutSummary(
    sections.map((title) =>
      collapsedHeading(title, resources, theme, view, health),
    ),
    theme.fg("dim", `  ${SUMMARY_SEPARATOR}  `),
    width,
  );

  if (view.open && sections.includes(view.open)) {
    const panel = centerBlock(
      outdent(renderOpenSection(view.open, resources, theme, width, health)),
      width,
    );
    lines = [...lines, "", ...panel];
  }

  return ["", ...renderBrandColumn(theme, width), "", ...lines, ""];
}

// One matcher per section, built once. The health glyphs belong to the
// Extensions item, so they click too.
const SECTION_TOGGLE_PATTERNS = WELCOME_SECTIONS.map(
  (section) =>
    [
      section,
      new RegExp(
        `(?<![\\w-])${section} ${COLLAPSED_BADGE} \\d+(?: !{1,2}\\d+)*`,
      ),
    ] as const,
);

/** Locates collapsed summary items in rendered lines so clicks can toggle them. */
export function findSectionToggles(lines: readonly string[]): SectionToggle[] {
  const toggles: SectionToggle[] = [];
  lines.forEach((line, row) => {
    if (!line.includes(COLLAPSED_BADGE)) return;
    const plain = stripAnsi(line);
    for (const [section, pattern] of SECTION_TOGGLE_PATTERNS) {
      const match = pattern.exec(plain);
      if (match)
        toggles.push({
          section,
          row,
          start: match.index,
          end: match.index + match[0].length,
        });
    }
  });
  return toggles;
}

function renderResourceColumn(
  resources: WelcomeResources,
  theme: Theme,
  columnWidth: number,
  health?: ExtensionHealthMap,
): string[] {
  const lines: string[] = [];
  const sharedColumnCount = getSharedMultiColumnCount(resources, columnWidth);
  for (const title of WELCOME_SECTIONS)
    appendResourceSection(
      lines,
      title,
      resources,
      theme,
      columnWidth,
      sharedColumnCount,
      health,
    );
  return lines;
}

type WelcomeGridItem = "Brand" | WelcomeSection;

const GRID_COLUMNS: Record<2 | 3, readonly (readonly WelcomeGridItem[])[]> = {
  2: [["Context", "Skills", "Prompts"], ["Extensions"]],
  3: [["Brand"], ["Context", "Skills", "Prompts"], ["Extensions"]],
};

function renderGridItem(
  item: WelcomeGridItem,
  resources: WelcomeResources,
  theme: Theme,
  columnWidth: number,
  sharedColumnCount: 2 | 3,
  health?: ExtensionHealthMap,
): string[] {
  if (item === "Brand") return renderBrandColumn(theme, columnWidth);

  const lines: string[] = [];
  appendResourceSection(
    lines,
    item,
    resources,
    theme,
    columnWidth,
    sharedColumnCount,
    health,
  );
  return lines;
}

function renderGridWelcome(
  resources: WelcomeResources,
  theme: Theme,
  columnWidth: number,
  columnCount: 2 | 3,
  health?: ExtensionHealthMap,
): string[] {
  const sharedColumnCount = getSharedMultiColumnCount(resources, columnWidth);
  const topAlignedColumns = GRID_COLUMNS[columnCount].map((items) =>
    items
      .map((item) =>
        renderGridItem(
          item,
          resources,
          theme,
          columnWidth,
          sharedColumnCount,
          health,
        ),
      )
      .filter((block) => block.length > 0)
      .flatMap((block, index) => [...(index > 0 ? [""] : []), ...block]),
  );
  const rowCount = Math.max(
    ...topAlignedColumns.map((column) => column.length),
  );
  if (columnCount === 2) {
    const layoutWidth = columnWidth * 2 + GRID_COLUMN_GAP;
    const resourceRows = Array.from({ length: rowCount }, (_, row) =>
      topAlignedColumns
        .map((column) => padToWidth(column[row] ?? "", columnWidth))
        .join(" ".repeat(GRID_COLUMN_GAP))
        .trimEnd(),
    );
    return ["", ...renderBrandColumn(theme, layoutWidth), "", ...resourceRows];
  }

  const columns = topAlignedColumns.map((column, index) =>
    index === 0
      ? [
          ...Array.from(
            { length: Math.floor((rowCount - column.length) / 2) },
            () => "",
          ),
          ...column,
        ]
      : column,
  );

  return Array.from({ length: rowCount }, (_, row) =>
    columns
      .map((column) => padToWidth(column[row] ?? "", columnWidth))
      .join(" ".repeat(GRID_COLUMN_GAP))
      .trimEnd(),
  );
}

function renderStackedWelcome(
  resources: WelcomeResources | undefined,
  theme: Theme,
  columnWidth: number,
  notice?: string,
  health?: ExtensionHealthMap,
): string[] {
  const lines = ["", ...renderBrandColumn(theme, columnWidth)];
  if (notice) {
    const noticeText = theme.fg("dim", notice);
    lines.push(
      centerBlockLine(noticeText, visibleWidth(noticeText), columnWidth),
    );
  }
  if (resources)
    lines.push(
      "",
      ...renderResourceColumn(resources, theme, columnWidth, health),
    );
  lines.push("");
  return lines;
}

function padToWidth(text: string, width: number): string {
  const clipped = truncateToWidth(text, width, "");
  return clipped + " ".repeat(Math.max(0, width - visibleWidth(clipped)));
}

function getGridColumnCount(width: number): 1 | 2 | 3 {
  if (width >= MIN_GRID_COLUMN_WIDTH * 3 + GRID_COLUMN_GAP * 2) return 3;
  if (width >= MIN_GRID_COLUMN_WIDTH * 2 + GRID_COLUMN_GAP) return 2;
  return 1;
}

export function renderCenteredWelcome(
  resources: WelcomeResources | undefined,
  theme: Theme,
  width: number,
  notice?: string,
  health?: ExtensionHealthMap,
  view: WelcomeView = EXPANDED_VIEW,
): string[] {
  if (width <= 0) return [];
  const sidePadding = Math.min(
    WELCOME_SIDE_PADDING,
    Math.max(0, Math.floor((width - 1) / 2)),
  );
  const contentWidth = width - sidePadding * 2;
  if (resources && !view.expanded) {
    const collapsedWidth = Math.min(MAX_COLLAPSED_WIDTH, contentWidth);
    const collapsedPadding = " ".repeat(
      sidePadding + Math.floor((contentWidth - collapsedWidth) / 2),
    );
    return renderCollapsedWelcome(
      resources,
      theme,
      collapsedWidth,
      view,
      health,
    ).map((line) =>
      line ? collapsedPadding + truncateToWidth(line, collapsedWidth, "") : "",
    );
  }
  const columnCount = resources ? getGridColumnCount(contentWidth) : 1;
  const columnWidth =
    columnCount === 1
      ? Math.min(MAX_STACKED_COLUMN_WIDTH, contentWidth)
      : Math.min(
          MAX_GRID_COLUMN_WIDTH,
          Math.floor(
            (contentWidth - GRID_COLUMN_GAP * (columnCount - 1)) / columnCount,
          ),
        );
  const layoutWidth =
    columnWidth * columnCount + GRID_COLUMN_GAP * (columnCount - 1);
  const leftPadding = " ".repeat(
    sidePadding + Math.floor((contentWidth - layoutWidth) / 2),
  );
  const lines =
    columnCount !== 1 && resources
      ? renderGridWelcome(resources, theme, columnWidth, columnCount, health)
      : renderStackedWelcome(resources, theme, layoutWidth, notice, health);

  return lines.map((line) =>
    line ? leftPadding + truncateToWidth(line, layoutWidth, "") : "",
  );
}

class WelcomeHeader implements Component {
  private resourceReadyTimer: ReturnType<typeof setTimeout> | undefined;
  private resources: WelcomeResources | undefined;
  private notice: string | undefined;
  private cachedWidth: number | undefined;
  private cachedLines: string[] | undefined;
  private readonly bridges = new Map<ResourcePanel, ResourceBridge>();
  private sawResourcePanel = false;
  // Set once Pi fills the panel, complete or not.
  private sawResourceText = false;
  private disposed = false;
  private readonly notify: (
    message: string,
    type?: "info" | "warning" | "error",
  ) => void;
  private health: ExtensionHealthMap | undefined;
  private healthCheckStarted = false;
  // Pi 1.0 calls setExpanded right after mounting the header. Older Pi never
  // does, so default to the full view and keep its lists reachable.
  private view: WelcomeView = EXPANDED_VIEW;
  // Kept apart from `bridges`: that container holds this header, so
  // invalidating it from invalidate() would recurse.
  private modelScopeBridge: ResourceBridge | undefined;
  private toggles: SectionToggle[] = [];
  private healthController: AbortController | undefined;

  constructor(
    private readonly tui: TUI,
    private readonly theme: Theme,
    forceInitialRender: boolean,
    notify: (message: string, type?: "info" | "warning" | "error") => void,
    quiet = false,
    private readonly alwaysExpanded = false,
  ) {
    this.notify = notify;
    if (quiet) return;
    // session_start runs just before Pi populates its loaded-resource panel.
    this.resourceReadyTimer = setTimeout(
      () => this.captureResourcesWhenReady(forceInitialRender, 0),
      0,
    );
  }

  private captureResourcesWhenReady(
    forceInitialRender: boolean,
    attempt: number,
  ): void {
    if (this.disposed) return;

    if (!this.tryCaptureResources() && attempt === 0) {
      this.tui.requestRender(forceInitialRender);
    }

    // Keep watching briefly after capture. On /reload Pi can rebuild its native
    // resource children after session_start; a later snapshot must replace the
    // stale generation rather than appearing below the custom summary.
    if (attempt < MAX_RESOURCE_RETRIES) {
      this.resourceReadyTimer = setTimeout(
        () => this.captureResourcesWhenReady(false, attempt + 1),
        RESOURCE_POLL_INTERVAL_MS,
      );
      return;
    }

    this.resourceReadyTimer = undefined;
    if (!this.sawResourcePanel) {
      this.notice = LAYOUT_NOTICE;
      this.clearRenderCache();
      this.tui.requestRender(false);
    }
  }

  /**
   * Replaces Pi's resource rows once their snapshot is complete. Returns
   * false and leaves the panel untouched while discovery is still filling it.
   */
  private tryCaptureResources(): boolean {
    let panel: ResourcePanel | undefined;
    let snapshot: ResourcePanelSnapshot | undefined;
    try {
      panel = findResourcePanel(this.tui);
      if (panel) {
        this.sawResourcePanel = true;
        snapshot = inspectResourcePanel(panel);
        if (snapshot.resourceText) this.sawResourceText = true;
      }
    } catch {
      panel = undefined;
      snapshot = undefined;
    }

    const {
      resourceText,
      expandedExtensionsText,
      expandedSkillsText,
      expandedPromptsText,
    } = snapshot ?? {
      resourceText: "",
      expandedExtensionsText: undefined,
      expandedSkillsText: undefined,
      expandedPromptsText: undefined,
    };
    const candidateResources = resourceText
      ? parseWelcomeResources(
          resourceText,
          getLocalExtensionNames(),
          expandedExtensionsText,
          expandedSkillsText,
          expandedPromptsText,
        )
      : undefined;
    // Do not alter a partial panel: resource discovery may still be filling it.
    const resourcePanelIsComplete = Boolean(
      candidateResources?.extensions.some(isWelcomeScreenExtension),
    );
    if (!resourcePanelIsComplete || !panel || !snapshot) return false;

    this.bridges.set(
      panel,
      removeKnownResourceChildren(panel, snapshot.knownChildren),
    );
    // That row shares a container with this header, which Pi may be drawing
    // right now: removing a sibling mid-draw makes Pi read a missing row.
    // The resource panel is drawn after the header, so removing its rows is safe.
    queueMicrotask(() => {
      if (this.disposed) return;
      this.hideModelScopeNotice();
      this.tui.requestRender(true);
    });
    this.resources = candidateResources;
    if (candidateResources) this.startHealthCheck(candidateResources);
    this.notice = undefined;
    this.clearRenderCache();
    // The document height changed. Force a redraw so retained diagnostics or
    // third-party rows cannot leave stale content below the custom header.
    this.tui.requestRender(true);
    return true;
  }

  /** Hides Pi's fullscreen `Model scope:` row beneath the header, once. */
  private hideModelScopeNotice(): void {
    try {
      const container = findHeaderContainer(this.tui, this);
      if (this.modelScopeBridge || !container) return;
      const removedChildren = findModelScopeRows(container, this);
      for (const { component } of removedChildren)
        container.removeChild(component);
      this.modelScopeBridge = { panel: container, removedChildren };
    } catch {
      // An unexpected header shape leaves Pi's row in place.
    }
  }

  private clearRenderCache(): void {
    this.cachedWidth = undefined;
    this.cachedLines = undefined;
  }

  private startHealthCheck(resources: WelcomeResources): void {
    if (this.healthCheckStarted) return;
    const names = unique(
      (resources.packageExtensions ?? []).filter((name) =>
        NPM_PACKAGE_NAME.test(name),
      ),
    );
    if (names.length === 0) return;
    this.healthCheckStarted = true;
    const controller = new AbortController();
    this.healthController = controller;
    // The checks read package files synchronously (~10 ms for a dozen
    // packages). Capture can run inside Pi's first frame, so start them after
    // that frame has painted rather than delaying it.
    setTimeout(() => {
      if (controller.signal.aborted) return;
      void collectExtensionHealth(
        names,
        createHealthEnvironment(getAgentDir()),
        controller.signal,
      )
        .then((health) => {
          if (this.disposed) return;
          this.health = health;
          this.clearRenderCache();
          this.tui.requestRender();
          this.announceHealth(health);
        })
        .catch(() => undefined);
    }, 0);
  }

  private announceHealth(health: ExtensionHealthMap): void {
    const flagged = [...health.entries()].filter(
      ([, entry]) => entry.severity !== "ok",
    );
    if (flagged.length === 0) return;
    const type = flagged.some(([, entry]) => entry.severity === "blocked")
      ? "error"
      : "warning";
    this.notify(
      flagged
        .map(([name, entry]) => describeHealthIssue(name, entry))
        .join(" · ")
        .slice(0, 160),
      type,
    );
  }

  /** Pi's Ctrl+O (`app.tools.expand`) toggle, shared with tool output. */
  setExpanded(expanded: boolean): void {
    if (this.alwaysExpanded) return;
    if (this.view.expanded === expanded && !this.view.open) return;
    this.view = { expanded };
    this.clearRenderCache();
    this.tui.requestRender();
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.button !== "left") return undefined;
    const toggle = this.toggles.find(
      ({ row, start, end }) =>
        row === event.y && event.x >= start && event.x < end,
    );
    if (!toggle) return undefined;
    // Claim the press too: Pi only sends the click to its press target.
    if (event.type === "press" || event.type === "release")
      return { handled: true, render: false };
    if (event.type !== "click") return undefined;
    this.view = {
      expanded: false,
      ...(this.view.open === toggle.section ? {} : { open: toggle.section }),
    };
    this.clearRenderCache();
    return { handled: true, render: true };
  }

  render(width: number): string[] {
    // Pi redraws the header just before the resource rows it fills in after
    // session_start, so capturing here swaps them in the same frame instead
    // of flashing the native list until the next poll. Slow session_start
    // handlers can delay those rows past the poll, so keep checking while
    // the recognized panel is still empty; that check stays cheap.
    const awaitingRows = this.sawResourcePanel && !this.sawResourceText;
    if (
      !this.resources &&
      !this.disposed &&
      (this.resourceReadyTimer || awaitingRows)
    )
      this.tryCaptureResources();
    if (this.cachedLines && this.cachedWidth === width) {
      return this.cachedLines;
    }

    const resources = this.resources;
    const lines = renderCenteredWelcome(
      resources,
      this.theme,
      width,
      this.notice,
      this.health,
      this.view,
    );
    this.toggles =
      resources && !this.view.expanded ? findSectionToggles(lines) : [];
    if (resources) {
      this.cachedWidth = width;
      this.cachedLines = lines;
    }
    return lines;
  }

  invalidate(): void {
    this.clearRenderCache();
    for (const bridge of this.bridges.values()) bridge.panel.invalidate();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.healthController?.abort();
    if (this.resourceReadyTimer) clearTimeout(this.resourceReadyTimer);
    if (this.modelScopeBridge) restoreResourcePanel(this.modelScopeBridge);
    for (const bridge of this.bridges.values()) restoreResourcePanel(bridge);
  }
}

export default function (pi: ExtensionAPI) {
  // Read once at load, like the other pi-kaush environment switches.
  const alwaysExpanded = alwaysExpandedFromEnv();
  pi.on("session_start", (event, ctx) => {
    if (ctx.mode !== "tui") return;

    // Respect Pi's quietStartup: true silences the header entirely, and
    // "header" keeps the header but hides the loaded resources this
    // extension summarizes, so it renders the brand block only.
    const quietStartup = pi.getSettings().quietStartup;
    if (quietStartup === true) return;

    const notify = (message: string, type?: "info" | "warning" | "error") =>
      ctx.ui.notify(message, type);
    ctx.ui.setHeader(
      (tui, theme) =>
        new WelcomeHeader(
          tui,
          theme,
          event.reason === "startup",
          notify,
          quietStartup === "header",
          alwaysExpanded,
        ),
    );
  });
}
