/**
 * Virtual Models adapter for `@pi-kaush/pi-model-profiles`.
 *
 * Exposes each entry in `~/.pi/agent/profiles.yaml` as a selectable Pi virtual
 * model (`profile/<name>` by default) in `/model`, `--model`, scoped models,
 * and settings — keeping `profiles.yaml` as the single source of truth.
 *
 * Routing semantics match the core library contract:
 * - Candidate fallback happens only when no physical model is pinned yet on
 *   the current session branch (first authenticated, non-virtual candidate wins).
 * - `continuation` and `retry` stay on `request.failed ?? request.previous` to
 *   preserve prompt caches and thinking signatures.
 * - `user` and `direct` turns reuse the branch-pinned physical model while it
 *   remains available and authenticated, returning `request.state` by reference
 *   when unchanged so Pi does not emit redundant state entries.
 */

import * as fs from "node:fs";
import { join } from "node:path";
import type { Api, Model, ModelThinkingLevel } from "@earendil-works/pi-ai";
import {
  getAgentDir,
  type ExtensionAPI,
  type ExtensionContext,
  type ExtensionVirtualModel,
  type ModelRoute,
  type ModelRouteRequest,
} from "@earendil-works/pi-coding-agent";
import {
  loadModelProfiles,
  selectProfileCandidates,
  type ModelProfile,
  type ModelProfilesConfig,
} from "./index.ts";

export const DEFAULT_VIRTUAL_PROVIDER = "profile";
const VIRTUAL_API = "pi-virtual";

export interface ProfileRouteState {
  model: string;
  thinkingLevel: ModelThinkingLevel;
}

export interface ProfileVirtualModelsOptions {
  /** Provider ID under which virtual models are listed. Defaults to `"profile"`. */
  provider?: string;
}

export type ProfileRegistryLike = Pick<
  ExtensionContext["modelRegistry"],
  "find" | "hasConfiguredAuth"
>;

function parseCanonicalModel(
  canonical: string,
): { provider: string; id: string } | undefined {
  const slash = canonical.indexOf("/");
  if (slash <= 0 || slash === canonical.length - 1) return undefined;
  return {
    provider: canonical.slice(0, slash),
    id: canonical.slice(slash + 1),
  };
}

function findAvailablePhysicalModel(
  canonical: string,
  registry: ProfileRegistryLike,
): Model<Api> | undefined {
  const parsed = parseCanonicalModel(canonical);
  if (!parsed) return undefined;
  const found = registry.find(parsed.provider, parsed.id);
  if (!found || found.api === VIRTUAL_API) return undefined;
  if (!registry.hasConfiguredAuth(found)) return undefined;
  return found;
}

export function routeProfileRequest(
  name: string,
  profile: ModelProfile,
  request: ModelRouteRequest<ProfileRouteState>,
  registry: ProfileRegistryLike,
): ModelRoute<ProfileRouteState> {
  if (request.reason === "continuation" || request.reason === "retry") {
    const sticky = request.failed ?? request.previous;
    if (sticky && sticky.model.api !== VIRTUAL_API) {
      return {
        model: sticky.model,
        thinkingLevel:
          sticky.thinkingLevel ??
          request.state?.thinkingLevel ??
          profile.candidates[0]?.thinkingLevel ??
          "off",
        ...(request.state !== undefined ? { state: request.state } : {}),
      };
    }
  }

  if (request.state !== undefined) {
    const pinned = findAvailablePhysicalModel(request.state.model, registry);
    if (pinned) {
      return {
        model: pinned,
        thinkingLevel: request.state.thinkingLevel,
        state: request.state,
      };
    }
  }

  const { available, unavailable } = selectProfileCandidates(
    profile,
    (canonical) =>
      findAvailablePhysicalModel(canonical, registry) !== undefined,
  );
  const winner = available[0];
  if (!winner) {
    const tried = unavailable.map((candidate) => candidate.model).join(", ");
    throw new Error(
      `Model profile "${name}" has no available authenticated candidates (tried: ${tried}).`,
    );
  }
  const model = findAvailablePhysicalModel(winner.model, registry);
  if (!model) {
    throw new Error(
      `Model profile "${name}" candidate "${winner.model}" is unavailable.`,
    );
  }
  const thinkingLevel: ModelThinkingLevel = winner.thinkingLevel ?? "off";
  return {
    model,
    thinkingLevel,
    state: { model: winner.model, thinkingLevel },
  };
}

export function buildProfileVirtualModel(
  name: string,
  profile: ModelProfile,
  provider = DEFAULT_VIRTUAL_PROVIDER,
): ExtensionVirtualModel<ProfileRouteState> {
  const defaultThinking: ModelThinkingLevel =
    profile.candidates[0]?.thinkingLevel ?? "off";
  return {
    provider,
    id: name,
    name: `${name} — ${profile.description}`,
    thinkingLevels: [defaultThinking],
    route(request, ctx) {
      return routeProfileRequest(name, profile, request, ctx.modelRegistry);
    },
  };
}

export function syncProfileVirtualModels(
  pi: Pick<ExtensionAPI, "registerVirtualModel" | "unregisterVirtualModel">,
  config: ModelProfilesConfig,
  options: ProfileVirtualModelsOptions = {},
  previouslyRegistered: ReadonlySet<string> = new Set(),
): Set<string> {
  const provider = options.provider ?? DEFAULT_VIRTUAL_PROVIDER;
  const next = new Set<string>();
  for (const [name, profile] of Object.entries(config.profiles)) {
    pi.registerVirtualModel(buildProfileVirtualModel(name, profile, provider));
    next.add(name);
  }
  for (const stale of previouslyRegistered) {
    if (!next.has(stale)) {
      pi.unregisterVirtualModel(provider, stale);
    }
  }
  return next;
}

export function registerProfileVirtualModels(
  pi: Pick<ExtensionAPI, "registerVirtualModel" | "unregisterVirtualModel">,
  options: ProfileVirtualModelsOptions & { agentDir?: string } = {},
): Set<string> {
  const agentDir = options.agentDir ?? getAgentDir();
  const profilesPath = join(agentDir, "profiles.yaml");
  if (!fs.existsSync(profilesPath)) {
    return new Set();
  }
  const config = loadModelProfiles(profilesPath);
  return syncProfileVirtualModels(pi, config, options);
}

export default function piModelProfilesVirtualModels(pi: ExtensionAPI): void {
  registerProfileVirtualModels(pi);
}
