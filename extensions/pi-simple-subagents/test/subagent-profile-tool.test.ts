import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
vi.mock("@earendil-works/pi-coding-agent", async () => {
  const { createPiCodingAgentMock } = await import("./pi-coding-agent.mock.ts");
  return createPiCodingAgentMock();
});
vi.mock("@earendil-works/pi-ai", async () => {
  const { createPiAiMock } = await import("./pi-mocks.ts");
  return createPiAiMock();
});
vi.mock("@earendil-works/pi-tui", async () => {
  const { createPiTuiMock } = await import("./pi-mocks.ts");
  return createPiTuiMock();
});
vi.mock("typebox", async () => {
  const { createTypeboxMock } = await import("./pi-mocks.ts");
  return createTypeboxMock();
});

const { registerSubagent } = await import("../src/subagent.ts");

// registerSubagent loads profiles.yaml from the mocked agent dir and
// limits.json from the extension dir it is given. The runtime profiles.yaml
// is gitignored and per-machine, so tests write a minimal ladder into the
// mocked agent dir and copy the checked-in limits.json into a throwaway
// extension dir.
const srcDir = join(import.meta.dirname, "..", "src");
function makeTestExtensionDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "pi-subagent-tool-"));
  writeFileSync(
    join(dir, "profiles.yaml"),
    "version: 1\nprofiles:\n  quick: { description: d, candidates: [{ model: p/m }, { model: p/n }] }\n  coder: { description: d, candidates: [{ model: p/m }] }\n  default: { description: d, candidates: [{ model: p/m }] }\n  thinker: { description: d, candidates: [{ model: p/m }] }\n  deep-thinker: { description: d, candidates: [{ model: p/m }] }\n",
  );
  copyFileSync(join(srcDir, "limits.json"), join(dir, "limits.json"));
  // Keep the mocked agent dir's ladder in sync: registration and call-time
  // reloads both read profiles.yaml from getAgentDir().
  const agentDir = join(tmpdir(), "pi-agent");
  mkdirSync(agentDir, { recursive: true });
  copyFileSync(join(dir, "profiles.yaml"), join(agentDir, "profiles.yaml"));
  const agentsDir = join(agentDir, "agents");
  mkdirSync(agentsDir, { recursive: true });
  writeFileSync(
    join(agentsDir, "redteam.md"),
    "---\nname: redteam\ndescription: Independent adversarial reviewer.\nprofile: thinker\n---\nReview adversarially.\n",
  );
  writeFileSync(
    join(agentsDir, "both.md"),
    "---\nname: both\ndescription: Invalid agent.\nprofile: thinker\nmodel: p/m\n---\nDo not run.\n",
  );
  return dir;
}

function registerTestTool(): {
  tool: any;
  tools: any[];
  handlers: Record<string, () => Promise<void>>;
} {
  let tool: any;
  const tools: any[] = [];
  const handlers: Record<string, () => Promise<void>> = {};
  registerSubagent(
    {
      registerTool: (definition: unknown) => {
        tool = definition;
        tools.push(definition);
      },
      on: (event: string, handler: () => Promise<void>) =>
        (handlers[event] = handler),
      registerCommand: () => undefined,
    } as any,
    makeTestExtensionDir(),
  );
  return { tool, tools, handlers };
}

describe("subagent profile tool surface", () => {
  function projectFixture() {
    const { tool } = registerTestTool();
    const cwd = mkdtempSync(join(tmpdir(), "subagent-project-"));
    for (const name of ["one", "two"]) {
      const dir = join(cwd, name, ".pi", "agents");
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "local.md"),
        `---\nname: local\ndescription: test\nmodel: missing-${name}\n---\nTest\n`,
      );
    }
    const sources: string[] = [];
    const run = (args: object, allow = true) =>
      tool.execute(
        "project",
        { agentScope: "project", ...args },
        undefined,
        undefined,
        {
          cwd,
          hasUI: true,
          ui: {
            confirm: async (_title: string, message: string) => {
              sources.push(message);
              return allow;
            },
          },
          modelRegistry: {
            refresh: async () => {},
            getAvailable: () => [
              { provider: "p", id: "m" },
              { provider: "p", id: "n" },
            ],
          },
          sessionManager: {
            getSessionId: () => "root-session",
            getEntries: () => [],
          },
        },
      );
    const tasks = ["one", "two"].map((name) => ({
      agent: "local",
      task: "test",
      cwd: name,
    }));
    return { cwd, sources, run, tasks };
  }

  test("resolves project agents from absolute cwd only when scope permits", async () => {
    const { run, cwd } = projectFixture();
    const args = { agent: "local", task: "test", cwd: join(cwd, "one") };
    const result = await run(args);
    expect(result.details.projectAgentsDir).toBe(
      join(cwd, "one", ".pi", "agents"),
    );
    expect(result.content[0].text).toContain('Model "missing-one"');
    expect(
      (await run({ ...args, agentScope: "user" })).content[0].text,
    ).toContain("Unknown agent");
  });

  test("confirms each source and keeps same-name parallel agents distinct", async () => {
    const { run, tasks, sources, cwd } = projectFixture();
    const result = await run({ tasks });
    expect(sources.join("\n")).toContain(join(cwd, "one", ".pi", "agents"));
    expect(sources.join("\n")).toContain(join(cwd, "two", ".pi", "agents"));
    expect(
      result.details.results.map((r: { stderr: string }) => r.stderr),
    ).toEqual([
      expect.stringContaining('Model "missing-one"'),
      expect.stringContaining('Model "missing-two"'),
    ]);
  });

  test("interactive batch uses inherited and overridden cwd with approval override", async () => {
    const { run, sources, tasks } = projectFixture();
    const result = await run({
      action: "interactive",
      cwd: "one",
      agentScope: "both",
      confirmProjectAgents: false,
      tasks: [{ agent: "local", task: "test" }, tasks[1]],
    });
    expect(sources).toEqual([]);
    expect(result.content[0].text).toContain('Model "missing-one"');
    expect(result.content[0].text).toContain('Model "missing-two"');
  });

  test.each(["chain", "interactive"])(
    "honors denied project approval before %s launch",
    async (mode) => {
      const { run, tasks, sources, cwd } = projectFixture();
      const result = await run(
        mode === "chain" ? { chain: tasks } : { action: "interactive", tasks },
        false,
      );
      expect(sources[0]).toContain(join(cwd, "one", ".pi", "agents"));
      expect(result.content[0].text).toContain("not approved");
    },
  );

  test("reports an unknown agent before trying profile candidates", async () => {
    const { run } = projectFixture();
    const result = await run({
      agent: "missing",
      task: "test",
      profile: "quick",
    });
    expect(result.content[0].text).toContain('Unknown agent: "missing"');
    expect(result.details.results[0].attempts).toBeUndefined();
  });

  test("publishes profiles in every mode and renders the selected profile in brackets", () => {
    const { tool, handlers } = registerTestTool();
    expect(typeof handlers.session_shutdown).toBe("function");

    const expectedProfiles = [
      "quick",
      "coder",
      "default",
      "thinker",
      "deep-thinker",
    ];
    expect(tool.parameters.properties.profile.enum).toEqual(expectedProfiles);
    expect(
      tool.parameters.properties.tasks.items.properties.profile.enum,
    ).toEqual(expectedProfiles);
    expect(
      tool.parameters.properties.chain.items.properties.profile.enum,
    ).toEqual(expectedProfiles);
    expect(tool.parameters.properties.tasks.maxItems).toBe(5);
    expect(tool.parameters.properties.chain.maxItems).toBe(5);
    expect(tool.parameters.properties.context.optional).toBe(true);
    expect(tool.parameters.properties.context.description).toContain(
      "every task in parallel mode",
    );
    expect(tool.description).toContain(
      "Agents select behavior and tools; profiles select compute",
    );
    expect(tool.description).toContain(
      "their order in the user's wording does not matter",
    );
    expect(tool.description).toContain("Available user agents:");
    expect(tool.description).toContain(
      "redteam (user): Independent adversarial reviewer.",
    );
    expect(tool.description).toContain(
      'Phrases "thinker redteam" and "redteam thinker" both mean agent "redteam" with profile "thinker".',
    );
    expect(tool.parameters.properties.agent.description).toContain(
      "Agent name; selects behavior and tools. Profile separately selects compute.",
    );
    expect(
      tool.parameters.properties.tasks.items.properties.agent.description,
    ).toContain("Profile separately selects compute.");
    expect(tool.promptGuidelines.join(" ")).toContain(
      "When the user names both in either order, preserve both",
    );
    expect(tool.promptGuidelines.join(" ")).toContain(
      '"thinker redteam" and "redteam thinker"',
    );
    expect(tool.description).toContain("Execution profiles: quick:");
    expect(tool.description).toContain(
      "5 active child processes per Pi session",
    );
    expect(tool.description).toContain("2 hours total runtime");
    expect(tool.description).toContain("15 minutes without output");
    expect(tool.description).toContain("do not apply to the orchestrator");
    expect(tool.description).toContain("private JSONL artifacts");
    expect(tool.description).toContain("bounded previews");
    expect(tool.description).toContain("share one immutable context string");

    const theme = {
      fg: (_color: string, text: string) => text,
      bold: (text: string) => text,
      italic: (text: string) => `<i>${text}</i>`,
    };
    const rendered = tool.renderCall(
      { agent: "bee", task: "Do the work", profile: "quick" },
      theme,
      { cwd: "/tmp", state: {} },
    ) as { text: string };

    expect(rendered.text).toContain("bee [quick] [user]");
  });

  test("registers yield only inside delegated child sessions", () => {
    const previousDepth = process.env.PI_SUBAGENT_DEPTH;
    const previousManagedDir = process.env.PI_MANAGED_SUBAGENT_DIR;
    try {
      delete process.env.PI_MANAGED_SUBAGENT_DIR;
      delete process.env.PI_SUBAGENT_DEPTH;
      expect(registerTestTool().tools.map((tool) => tool.name)).toEqual([
        "subagent",
      ]);

      process.env.PI_SUBAGENT_DEPTH = "1";
      expect(registerTestTool().tools.map((tool) => tool.name)).toEqual([
        "yield",
        "subagent",
      ]);
      process.env.PI_MANAGED_SUBAGENT_DIR = "/managed/worker";
      expect(registerTestTool().tools.map((tool) => tool.name)).toEqual([
        "subagent",
      ]);
    } finally {
      if (previousDepth === undefined) delete process.env.PI_SUBAGENT_DEPTH;
      else process.env.PI_SUBAGENT_DEPTH = previousDepth;
      if (previousManagedDir === undefined)
        delete process.env.PI_MANAGED_SUBAGENT_DIR;
      else process.env.PI_MANAGED_SUBAGENT_DIR = previousManagedDir;
    }
  });

  test("hides the profile badge when an explicit model overrides it", () => {
    const { tool } = registerTestTool();
    const theme = {
      fg: (_color: string, text: string) => text,
      bold: (text: string) => text,
      italic: (text: string) => `<i>${text}</i>`,
    };
    const rendered = tool.renderCall(
      {
        agent: "bee",
        task: "Do the work",
        profile: "deep-thinker",
        model: "provider/model",
      },
      theme,
      { cwd: "/tmp", state: {} },
    ) as { text: string };

    expect(rendered.text).not.toContain("deep-thinker");
  });

  test("refreshes the catalog and ignores a stale parent cycling scope", async () => {
    const { tool } = registerTestTool();
    let available: { provider: string; id: string }[] = [];
    const aborted = new AbortController();
    aborted.abort();
    const result = await tool.execute(
      "call-stale-scope",
      { agent: "redteam", task: "must not start", profile: "quick" },
      aborted.signal,
      undefined,
      {
        cwd: "/tmp",
        scopedModels: [{ model: { provider: "other", id: "old" } }],
        modelRegistry: {
          refresh: async () => {
            available = [{ provider: "p", id: "m" }];
          },
          getAvailable: () => available,
        },
        sessionManager: {
          getSessionId: () => "root-session",
          getEntries: () => [],
        },
      },
    );
    expect(result.details.results[0]).toMatchObject({
      agent: "redteam",
      profile: "quick",
      requestedModel: "p/m",
    });
    expect(result.content[0].text).toContain("aborted before it started");
  });

  test("agent frontmatter selects a profile; invocation profile and model override it", async () => {
    const { tool } = registerTestTool();
    const ctx = {
      cwd: "/tmp",
      modelRegistry: { refresh: async () => {}, getAvailable: () => [] },
      sessionManager: {
        getSessionId: () => "root-session",
        getEntries: () => [],
      },
    };
    const run = async (overrides: Record<string, string> = {}) =>
      tool.execute(
        "call-agent-profile",
        { agent: "redteam", task: "must not start", ...overrides },
        undefined,
        undefined,
        ctx,
      );

    const configured = await run();
    expect(configured.content[0].text).toContain(
      'Profile "thinker" has no available candidate models',
    );
    expect(configured.details.results[0].profile).toBe("thinker");

    const overridden = await run({ profile: "quick" });
    expect(overridden.content[0].text).toContain(
      'Profile "quick" has no available candidate models',
    );
    expect(overridden.details.results[0].profile).toBe("quick");

    const explicit = await run({ profile: "quick", model: "unavailable" });
    expect(explicit.content[0].text).toContain(
      'Model "unavailable" is not available',
    );
    expect(explicit.details.results[0].profile).toBeUndefined();
  });

  test("rejects agents that declare both a profile and a model", async () => {
    const { tool } = registerTestTool();
    const result = await tool.execute(
      "call-conflicting-agent",
      { agent: "both", task: "must not start", profile: "quick" },
      undefined,
      undefined,
      {
        cwd: "/tmp",
        modelRegistry: { refresh: async () => {}, getAvailable: () => [] },
        sessionManager: {
          getSessionId: () => "root-session",
          getEntries: () => [],
        },
      },
    );
    expect(result.content[0].text).toContain(
      'declare either "profile" or "model" in frontmatter, not both',
    );
  });

  test("rejects shared context outside parallel mode", async () => {
    const { tool } = registerTestTool();
    const result = await tool.execute(
      "call-context-single",
      { agent: "bee", task: "must not start", context: "shared" },
      undefined,
      undefined,
      {
        cwd: "/tmp",
        scopedModels: [],
        modelRegistry: { refresh: async () => {}, getAvailable: () => [] },
        sessionManager: {
          getSessionId: () => "root-session",
          getEntries: () => [],
        },
      },
    );

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(
      "context is supported only with parallel tasks[]",
    );
  });

  test("treats empty shared context as omitted in single mode", async () => {
    const { tool } = registerTestTool();
    const result = await tool.execute(
      "call-empty-context-single",
      { agent: "missing", task: "must not start", context: "" },
      undefined,
      undefined,
      {
        cwd: "/tmp",
        scopedModels: [],
        modelRegistry: { refresh: async () => {}, getAvailable: () => [] },
        sessionManager: {
          getSessionId: () => "root-session",
          getEntries: () => [],
        },
      },
    );

    expect(result.content[0].text).not.toContain("context is supported only");
    expect(result.content[0].text).toContain("Unknown agent");
  });

  test("blocks execution beyond the hard delegation depth", async () => {
    const { tool } = registerTestTool();
    const previousDepth = process.env.PI_SUBAGENT_DEPTH;
    process.env.PI_SUBAGENT_DEPTH = "2";
    try {
      const result = await tool.execute(
        "call-depth-3",
        { agent: "bee", task: "must not start" },
        undefined,
        undefined,
        {
          cwd: "/tmp",
          sessionManager: {
            getSessionId: () => "root-session",
            getEntries: () => [],
          },
        },
      );

      expect(result.content[0].text).toContain("blocked at depth 3");
      expect(result.details.concurrency).toMatchObject({
        active: 0,
        limit: 5,
        available: 5,
      });
    } finally {
      if (previousDepth === undefined) delete process.env.PI_SUBAGENT_DEPTH;
      else process.env.PI_SUBAGENT_DEPTH = previousDepth;
    }
  });
});
