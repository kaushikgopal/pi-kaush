import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// Tests must not see KG's real Pi agent dir or home, or the state of a Pi
// session that launched them (a subagent sets PI_SUBAGENT_* for its children).
for (const name of Object.keys(process.env)) {
  if (name.startsWith("PI_SUBAGENT_")) delete process.env[name];
}

const root = mkdtempSync(join(tmpdir(), "pi-test-"));
const home = join(root, "home");
const agent = join(root, "agent");
mkdirSync(home);
cpSync(
  fileURLToPath(new URL("../test-fixtures/pi-agent", import.meta.url)),
  agent,
  {
    recursive: true,
  },
);
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.PI_CODING_AGENT_DIR = agent;

process.on("exit", () => rmSync(root, { recursive: true, force: true }));
