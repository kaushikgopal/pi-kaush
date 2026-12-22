import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    setupFiles: ["./tests/pi-agent-setup.js"],
    env: {
      // Exercise the default UI unless a test opts in to the thinking rail.
      PI_TOOL_CALL_MARKERS_THINKING_RAIL: "0",
    },
  },
});
