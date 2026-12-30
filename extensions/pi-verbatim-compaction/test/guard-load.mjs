// Run with Node (not Bun): node --import ../../tests/pi-agent-setup.js test/guard-load.mjs
// Loads the extension through Pi's own loader and runs real compaction, so a
// missing guard package is exercised the way Pi resolves it in production.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";

const GUARD = "@pi-kaush/pi-neuralyzer/guard";
const missing = process.argv.includes("--missing");
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (missing && specifier === GUARD)
      throw new Error("Synthetic missing guard");
    return next(specifier, context);
  },
});

const cwd = await mkdtemp(join(tmpdir(), "pi-verbatim-guard-"));
try {
  const settingsManager = SettingsManager.inMemory({
    compaction: { enabled: true, reserveTokens: 256, keepRecentTokens: 100 },
  });
  const faux = fauxProvider({
    provider: "guard-faux",
    api: "guard-faux-api",
    models: [{ id: "m", name: "M", contextWindow: 100_000, maxTokens: 4_096 }],
  });
  const modelRuntime = await ModelRuntime.create({
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(faux.provider);
  const agentDir = process.env.PI_CODING_AGENT_DIR;
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    additionalExtensionPaths: [
      fileURLToPath(new URL("../index.ts", import.meta.url)),
    ],
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await resourceLoader.reload();
  const sessionManager = SessionManager.inMemory(cwd);
  const stamp = () => Date.now();
  sessionManager.appendMessage({
    role: "user",
    content: "synthetic objective\n" + "noise\n".repeat(600),
    timestamp: stamp(),
  });
  sessionManager.appendMessage({
    role: "assistant",
    content: [
      { type: "text", text: "synthetic result\n" + "out\n".repeat(600) },
    ],
    api: "guard-faux-api",
    provider: "guard-faux",
    model: "m",
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "stop",
    timestamp: stamp(),
  });
  sessionManager.appendMessage({
    role: "user",
    content: "now",
    timestamp: stamp(),
  });
  const { session, extensionsResult } = await createAgentSession({
    cwd,
    agentDir,
    model: faux.getModel(),
    modelRuntime,
    sessionManager,
    settingsManager,
    resourceLoader,
    tools: [],
  });
  assert.deepEqual(extensionsResult.errors, []);
  // Unparseable planner output: verbatim fails and, without a guard veto, Pi
  // falls back to native summarization with the second response.
  faux.setResponses([
    fauxAssistantMessage("not a plan"),
    fauxAssistantMessage("native summary"),
  ]);
  try {
    if (missing) {
      await assert.rejects(session.compact(), /Compaction cancelled/);
      assert.equal(faux.state.callCount, 0, "no provider request may be sent");
    } else {
      // Default retention skips the small transcript, so Pi's native
      // summarizer consumes the first scripted response.
      const result = await session.compact();
      assert.match(result.summary, /not a plan|native summary/);
      assert.ok(faux.state.callCount >= 1);
    }
  } finally {
    session.dispose();
  }
  console.log(missing ? "missing guard cancelled" : "absent guard fell back");
} finally {
  hooks.deregister();
  await rm(cwd, { recursive: true, force: true });
}
