import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Api, Model } from "@earendil-works/pi-ai";
import type {
  ExtensionVirtualModel,
  ModelRouteRequest,
} from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { parseModelProfiles } from "../src/index.ts";
import {
  DEFAULT_VIRTUAL_PROVIDER,
  registerProfileVirtualModels,
  routeProfileRequest,
  syncProfileVirtualModels,
  type ProfileRegistryLike,
  type ProfileRouteState,
} from "../src/virtual-models.ts";

function fakeModel(
  provider: string,
  id: string,
  api = "openai-responses",
): Model<Api> {
  return {
    provider,
    id,
    name: id,
    api,
    baseUrl: "https://example.test",
    reasoning: true,
    input: ["text"],
    cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 16_000,
  } as Model<Api>;
}

const VIRTUAL_MODEL = fakeModel("profile", "thinker", "pi-virtual");

const CONFIG = parseModelProfiles({
  version: 1,
  profiles: {
    quick: {
      description: "Fast work",
      candidates: [{ model: "prov/fast", thinkingLevel: "low" }],
    },
    thinker: {
      description: "Deep work",
      candidates: [
        { model: "prov/big", thinkingLevel: "high" },
        { model: "other/fallback", thinkingLevel: "medium" },
      ],
    },
  },
});

function makeRequest(
  overrides: Partial<ModelRouteRequest<ProfileRouteState>> = {},
): ModelRouteRequest<ProfileRouteState> {
  return {
    model: VIRTUAL_MODEL,
    thinkingLevel: "high",
    reason: "user",
    messages: [],
    ...overrides,
  };
}

describe("routeProfileRequest", () => {
  it("walks the fallback ladder and pins the first authenticated physical candidate", () => {
    const big = fakeModel("prov", "big");
    const fallback = fakeModel("other", "fallback");
    const registry: ProfileRegistryLike = {
      find: (provider, id) =>
        provider === "prov" && id === "big"
          ? big
          : provider === "other" && id === "fallback"
            ? fallback
            : undefined,
      hasConfiguredAuth: (model) => model === fallback,
    };

    const route = routeProfileRequest(
      "thinker",
      CONFIG.profiles.thinker!,
      makeRequest(),
      registry,
    );
    expect(route).toEqual({
      model: fallback,
      thinkingLevel: "medium",
      state: { model: "other/fallback", thinkingLevel: "medium" },
    });
  });

  it("reuses pinned branch state by reference when still available", () => {
    const big = fakeModel("prov", "big");
    const fallback = fakeModel("other", "fallback");
    const registry: ProfileRegistryLike = {
      find: (provider, id) =>
        provider === "prov" && id === "big" ? big : fallback,
      hasConfiguredAuth: () => true,
    };
    const pinned: ProfileRouteState = {
      model: "other/fallback",
      thinkingLevel: "medium",
    };

    const route = routeProfileRequest(
      "thinker",
      CONFIG.profiles.thinker!,
      makeRequest({ state: pinned }),
      registry,
    );
    expect(route.model).toBe(fallback);
    expect(route.state).toBe(pinned);
  });

  it("stays sticky on previous for continuation and failed for retry", () => {
    const big = fakeModel("prov", "big");
    const registry: ProfileRegistryLike = {
      find: () => undefined,
      hasConfiguredAuth: () => false,
    };
    const cont = routeProfileRequest(
      "thinker",
      CONFIG.profiles.thinker!,
      makeRequest({
        reason: "continuation",
        previous: { model: big, thinkingLevel: "high" },
      }),
      registry,
    );
    expect(cont.model).toBe(big);
    expect(cont.thinkingLevel).toBe("high");

    const retry = routeProfileRequest(
      "thinker",
      CONFIG.profiles.thinker!,
      makeRequest({
        reason: "retry",
        failed: {
          model: big,
          thinkingLevel: "high",
          message: {} as never,
        },
      }),
      registry,
    );
    expect(retry.model).toBe(big);
    expect(retry.thinkingLevel).toBe("high");
  });

  it("skips virtual models and throws when no candidate is available", () => {
    const virtualCandidate = fakeModel("prov", "fast", "pi-virtual");
    const registry: ProfileRegistryLike = {
      find: () => virtualCandidate,
      hasConfiguredAuth: () => true,
    };
    expect(() =>
      routeProfileRequest(
        "quick",
        CONFIG.profiles.quick!,
        makeRequest(),
        registry,
      ),
    ).toThrow(/no available authenticated candidates/);
  });
});

describe("syncProfileVirtualModels and registerProfileVirtualModels", () => {
  it("registers profiles and unregisters removed entries on re-sync", () => {
    const registered: ExtensionVirtualModel<unknown>[] = [];
    const unregistered: Array<[string, string]> = [];
    const pi = {
      registerVirtualModel: vi.fn((def: ExtensionVirtualModel<unknown>) => {
        registered.push(def);
      }),
      unregisterVirtualModel: vi.fn((provider: string, id: string) => {
        unregistered.push([provider, id]);
      }),
    };

    const first = syncProfileVirtualModels(pi, CONFIG);
    expect([...first].sort()).toEqual(["quick", "thinker"]);
    expect(registered[0]?.provider).toBe(DEFAULT_VIRTUAL_PROVIDER);

    const smaller = parseModelProfiles({
      version: 1,
      profiles: {
        quick: CONFIG.profiles.quick!,
      },
    });
    const second = syncProfileVirtualModels(pi, smaller, {}, first);
    expect([...second]).toEqual(["quick"]);
    expect(unregistered).toEqual([["profile", "thinker"]]);
  });

  it("skips quietly when profiles.yaml does not exist and loads when present", () => {
    const emptyDir = mkdtempSync(join(tmpdir(), "pi-profiles-empty-"));
    const pi = {
      registerVirtualModel: vi.fn(),
      unregisterVirtualModel: vi.fn(),
    };
    expect(registerProfileVirtualModels(pi, { agentDir: emptyDir }).size).toBe(
      0,
    );
    expect(pi.registerVirtualModel).not.toHaveBeenCalled();

    writeFileSync(join(emptyDir, "profiles.yaml"), JSON.stringify(CONFIG));
    expect(registerProfileVirtualModels(pi, { agentDir: emptyDir }).size).toBe(
      2,
    );
    expect(pi.registerVirtualModel).toHaveBeenCalledTimes(2);
  });
});
