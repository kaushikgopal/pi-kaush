// Experiment, off by default: PI_TOOL_CALL_MARKERS_THINKING_RAIL=1 labels
// settled thinking like a tool row (`* thought · 4.2s`) and lets a
// thinking-only assistant row join the surrounding block of collapsed tool
// rows. Pi has
// no thinking-render hook, so both halves ride the existing prototype
// patches: the thinking merger restyles the label, and the container
// grouping draws the row inline. Read once at load.
export const THINKING_RAIL_ENV = "PI_TOOL_CALL_MARKERS_THINKING_RAIL";

export function thinkingRailEnabled(): boolean {
  return ["1", "true", "yes", "on"].includes(
    process.env[THINKING_RAIL_ENV]?.trim().toLowerCase() ?? "",
  );
}

export const THINKING_RAIL_WORD = "thought";
