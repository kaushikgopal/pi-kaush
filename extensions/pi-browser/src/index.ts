/**
 * pi-browser — thin Pi-native driver for the user's already-running browser.
 *
 * Tools proxy through a persistent daemon holding the single CDP connection
 * (one consent prompt per daemon lifetime, tabs surviving pi sessions).
 * Covers: navigate, tabs, AX snapshot with actionable [eN] refs, compositor
 * click, framework-safe fill, press_key, scroll, upload_file, wait_for,
 * evaluate, screenshot, network/console capture, run_script, profile pinning,
 * and /browser-status + /browser-profile commands.
 */

import type {
  ExtensionAPI,
  ToolNamespace,
} from "@earendil-works/pi-coding-agent";
import { registerCommands } from "./commands.ts";
import { registerCaptureTools } from "./tools/capture.ts";
import { registerInteractionTools } from "./tools/interaction.ts";
import { registerReadTools } from "./tools/read.ts";
import { registerScriptTool } from "./tools/script.ts";
import { registerTabTools } from "./tools/tabs.ts";

const BROWSER_NAMESPACE: ToolNamespace = {
  name: "browser",
  description:
    "Drive the user's running browser over CDP via the persistent pi-browser daemon.",
};

function withCodemodeExposure(pi: ExtensionAPI): ExtensionAPI {
  const registerTool: ExtensionAPI["registerTool"] = (tool) =>
    pi.registerTool({
      ...tool,
      exposure: tool.exposure ?? "codemode",
      namespace: tool.namespace ?? BROWSER_NAMESPACE,
    });
  return new Proxy(pi, {
    get(target, prop, receiver) {
      if (prop === "registerTool") return registerTool;
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export default function piBrowser(pi: ExtensionAPI) {
  const codemodePi = withCodemodeExposure(pi);
  registerReadTools(codemodePi);
  registerInteractionTools(codemodePi);
  registerTabTools(codemodePi);
  registerCaptureTools(codemodePi);
  registerScriptTool(codemodePi);
  registerCommands(pi);

  // Owned tabs deliberately survive pi sessions: the daemon owns them and
  // closes them on idle timeout or explicit close, not on session shutdown.
}
