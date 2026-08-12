import { describe, expect, it } from "vitest";

import { AGENT_RUN_TERMINAL_TONES } from "@/lib/automation/agent/agentRunInsights";

import {
  TONE_CHART_TEXT_CLASSES,
  TONE_HEADINGS,
  TONE_ROW_CLASSES,
} from "./runHistoryTone";

describe("runHistoryTone", () => {
  it("covers every terminal tone in each presentation map", () => {
    for (const tone of AGENT_RUN_TERMINAL_TONES) {
      expect(TONE_HEADINGS[tone]).toBeTruthy();
      expect(TONE_ROW_CLASSES[tone]).toBeTruthy();
      expect(TONE_CHART_TEXT_CLASSES[tone]).toBeTruthy();
    }
  });

  /**
   * IMP30 R0-P4 moved this map out of `AgentRunInsightsPanel.tsx` unchanged.
   * The strings are pinned so the move stays a move: the insights charts fill
   * with `currentColor`, so any edit here repaints them.
   */
  it("keeps the chart colour token the insights panel shipped with", () => {
    expect(TONE_CHART_TEXT_CLASSES).toEqual({
      completed: "text-accent",
      stopped: "text-yellow-300",
      attention: "text-danger",
      update: "text-muted",
    });
  });

  /**
   * The chart map is single-token by necessity and the row map is a
   * border/background/text triple; they are not interchangeable, and the row
   * map deliberately renders `completed` and `update` as the same neutral
   * chrome while the chart map must keep every tone distinct.
   */
  it("keeps row chrome and chart colour as separate maps", () => {
    expect(TONE_ROW_CLASSES.completed).toBe(TONE_ROW_CLASSES.update);
    expect(TONE_CHART_TEXT_CLASSES.completed).not.toBe(
      TONE_CHART_TEXT_CLASSES.update,
    );
    expect(new Set(Object.values(TONE_CHART_TEXT_CLASSES)).size).toBe(
      AGENT_RUN_TERMINAL_TONES.length,
    );
  });
});
