import { homedir, userInfo } from "node:os";
import { describe, expect, it } from "vitest";
import { join, relative, isAbsolute } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { getAgentDir } from "@earendil-works/pi-coding-agent";

// userInfo() ignores $HOME, so this is the real account home.
const realAgentDir = join(userInfo().homedir, ".pi", "agent");

describe("test isolation from the real Pi agent dir", () => {
  it("points PI_CODING_AGENT_DIR at a copy of the fixture", () => {
    const dir = process.env["PI_CODING_AGENT_DIR"];
    expect(dir).toBeTruthy();
    expect(getAgentDir()).toBe(dir);
    expect(readFileSync(join(dir!, "settings.json"), "utf8").trim()).toBe("{}");
  });

  it("keeps the agent dir and home away from ~/.pi", () => {
    const dir = getAgentDir();
    for (const forbidden of [realAgentDir, join(homedir(), ".pi")]) {
      const rel = relative(forbidden, dir);
      expect(rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))).toBe(
        false,
      );
    }
    expect(existsSync(join(homedir(), ".pi"))).toBe(false);
  });
});
