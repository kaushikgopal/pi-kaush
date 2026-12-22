import { expect, test } from "bun:test";
import { homedir } from "node:os";
import { join } from "node:path";

test("bun tests run against the fixture agent dir, not ~/.pi/agent", () => {
  const dir = process.env.PI_CODING_AGENT_DIR;
  expect(dir).toBeTruthy();
  expect(dir!.startsWith(join(homedir(), ".pi"))).toBe(false);
  expect(dir!.startsWith("/Users/kg/.pi")).toBe(false);
});
