/**
 * Model profiles — shared, machine-local routing policy for Pi extensions.
 *
 * A model profile is a named, ordered list of model candidates with optional
 * thinking levels. Profiles describe compute, not behavior: consumers (e.g.
 * pi-agent-mode, the delegated-subagent extension) compose a profile with an
 * agent definition and decide how the winning candidate is applied.
 *
 * Configuration lives in one machine-local file, `~/.pi/agent/profiles.yaml`
 * (gitignored; `profiles.template.yaml` alongside it illustrates the schema).
 * This library never mutates session state, registers commands, or talks to
 * providers; it only parses, validates, and selects.
 */

import * as fs from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";

export type ModelThinkingLevel =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

const THINKING_LEVELS = new Set<ModelThinkingLevel>([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);
const PROFILE_NAME_PATTERN = /^[a-z][a-z0-9-]*$/;

export interface ModelProfileCandidate {
  /** Canonical `provider/model` reference; never a fuzzy pattern. */
  model: string;
  thinkingLevel?: ModelThinkingLevel;
}

export interface ModelProfile {
  description: string;
  /** Ordered fallback ladder; the first available candidate wins. */
  candidates: ModelProfileCandidate[];
}

export interface ModelProfilesConfig {
  version: 1;
  profiles: Record<string, ModelProfile>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
  throw new Error(`Invalid model profiles: ${message}`);
}

function parseProfile(profileName: string, value: unknown): ModelProfile {
  if (!isRecord(value)) fail(`profile "${profileName}" must be an object`);

  const description = value.description;
  if (typeof description !== "string" || !description.trim()) {
    fail(`profile "${profileName}" must have a non-empty description`);
  }
  if (!Array.isArray(value.candidates) || value.candidates.length === 0) {
    fail(`profile "${profileName}" must have at least one candidate`);
  }

  return {
    description: description.trim(),
    candidates: parseProfileCandidates(
      `profile "${profileName}"`,
      value.candidates,
    ),
  };
}

function parseProfileCandidates(
  /** Names the entry in error messages, e.g. `profile "quick"`. */
  owner: string,
  rawCandidates: unknown[],
): ModelProfileCandidate[] {
  const seenModels = new Set<string>();
  return rawCandidates.map((rawCandidate, index): ModelProfileCandidate => {
    if (!isRecord(rawCandidate))
      fail(`${owner} candidate ${index + 1} must be an object`);
    const model = rawCandidate.model;
    if (typeof model !== "string" || !model.trim() || !model.includes("/")) {
      fail(
        `${owner} candidate ${index + 1} must use a canonical provider/model reference`,
      );
    }
    const normalizedModel = model.trim();
    if (seenModels.has(normalizedModel))
      fail(`${owner} repeats model "${normalizedModel}"`);
    seenModels.add(normalizedModel);

    const thinkingLevel = rawCandidate.thinkingLevel;
    if (
      thinkingLevel !== undefined &&
      !THINKING_LEVELS.has(thinkingLevel as ModelThinkingLevel)
    ) {
      fail(
        `${owner} candidate ${index + 1} has unsupported thinking level "${thinkingLevel}"`,
      );
    }
    return {
      model: normalizedModel,
      ...(thinkingLevel !== undefined
        ? { thinkingLevel: thinkingLevel as ModelThinkingLevel }
        : {}),
    };
  });
}

export function parseModelProfiles(value: unknown): ModelProfilesConfig {
  if (!isRecord(value)) fail("root must be an object");
  if (value.version !== 1) fail('"version" must be 1');
  if (!isRecord(value.profiles) || Object.keys(value.profiles).length === 0) {
    fail('"profiles" must be a non-empty object');
  }

  const profiles: Record<string, ModelProfile> = {};
  for (const [name, rawProfile] of Object.entries(value.profiles)) {
    if (!PROFILE_NAME_PATTERN.test(name))
      fail(`profile name "${name}" must use lowercase kebab-case`);
    profiles[name] = parseProfile(name, rawProfile);
  }

  return { version: 1, profiles };
}

export function loadModelProfiles(filePath: string): ModelProfilesConfig {
  let content: string;
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    throw new Error(
      `Failed to read model profiles at ${filePath}: ${error instanceof Error ? error.message : error}`,
    );
  }

  try {
    return parseModelProfiles(parseYaml(content));
  } catch (error) {
    if (
      error instanceof SyntaxError ||
      (error instanceof Error && error.name === "YAMLParseError")
    ) {
      throw new Error(
        `Invalid YAML in model profiles at ${filePath}: ${error.message}`,
      );
    }
    throw error;
  }
}

/**
 * Resolve the machine-local profiles file under Pi's agent directory
 * (pass `getAgentDir()`). profiles.yaml is required (gitignored,
 * per-machine); profiles.template.yaml is a schema reference only and is
 * never loaded.
 * @throws if profiles.yaml is absent.
 */
export function resolveProfilesPath(agentDir: string): string {
  const local = join(agentDir, "profiles.yaml");
  if (!fs.existsSync(local)) {
    throw new Error(
      [
        `Model profiles not found. Create ${local} with canonical provider/model references for this machine; profiles.yaml is per-machine and never committed. Minimal schema:`,
        "",
        "version: 1",
        "profiles:",
        "  quick:",
        "    description: Fast, low-cost execution.",
        "    candidates:",
        "      - model: provider/model-id",
        "        thinkingLevel: high",
        "",
        "Copy profiles.template.yaml from the @pi-kaush/pi-model-profiles package (or repo) for a full illustration.",
      ].join("\n"),
    );
  }
  return local;
}

export function formatProfileCandidate(
  candidate: ModelProfileCandidate,
): string {
  return candidate.thinkingLevel
    ? `${candidate.model}:${candidate.thinkingLevel}`
    : candidate.model;
}

export function formatProfileGuidance(config: ModelProfilesConfig): string {
  return Object.entries(config.profiles)
    .map(([name, profile]) => `${name}: ${profile.description}`)
    .join("; ");
}

/**
 * Split a profile's candidates into those accepted by `isAvailable` (in
 * order) and the rest. Fallback is a launch-time decision: consumers walk
 * `available` and must not silently switch models mid-request.
 */
export function selectProfileCandidates(
  profile: ModelProfile,
  isAvailable: (model: string) => boolean,
): {
  available: ModelProfileCandidate[];
  unavailable: ModelProfileCandidate[];
} {
  const available: ModelProfileCandidate[] = [];
  const unavailable: ModelProfileCandidate[] = [];
  for (const candidate of profile.candidates) {
    (isAvailable(candidate.model) ? available : unavailable).push(candidate);
  }
  return { available, unavailable };
}

export interface ExtensionModels {
  /** Ordered candidates; empty when the extension has no entry. */
  candidates: ModelProfileCandidate[];
  /** Why the file or entry was ignored, for status output. */
  error?: string;
}

/**
 * Read one extension's model ladder from the `extensions` section of
 * profiles.yaml:
 *
 * ```yaml
 * extensions:
 *   pi-tab-name:
 *     candidates:
 *       - model: google/gemini-flash-lite-latest
 * ```
 *
 * Unlike `profiles`, these entries are not compute choices, so subagent and
 * `/model` listings never show them. Never throws: a missing file, section, or
 * entry yields no candidates, and invalid content yields none plus `error`, so
 * callers fall back to their built-in defaults.
 */
export function loadExtensionModels(
  agentDir: string,
  extension: string,
): ExtensionModels {
  const filePath = join(agentDir, "profiles.yaml");
  let content: string;
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch {
    return { candidates: [] };
  }
  try {
    return { candidates: parseExtensionModels(parseYaml(content), extension) };
  } catch (error) {
    return {
      candidates: [],
      error: `Ignoring ${filePath}: ${error instanceof Error ? error.message : error}`,
    };
  }
}

/** The `extensions.<extension>.candidates` ladder of parsed YAML. */
export function parseExtensionModels(
  value: unknown,
  extension: string,
): ModelProfileCandidate[] {
  if (!isRecord(value)) fail("root must be an object");
  const section = value.extensions;
  if (section === undefined) return [];
  if (!isRecord(section)) fail('"extensions" must be an object');
  const entry = section[extension];
  if (entry === undefined) return [];
  const owner = `extensions entry "${extension}"`;
  if (!isRecord(entry)) fail(`${owner} must be an object`);
  if (!Array.isArray(entry.candidates) || entry.candidates.length === 0) {
    fail(`${owner} must have at least one candidate`);
  }
  return parseProfileCandidates(owner, entry.candidates);
}
