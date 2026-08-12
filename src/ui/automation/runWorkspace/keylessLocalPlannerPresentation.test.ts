import { describe, expect, it } from "vitest";

import {
  AGENT_LOCAL_PLANNER_REFUSAL_CODES,
  AGENT_LOCAL_PLANNER_REFUSAL_COPY,
} from "@/lib/automation/agent/agentLocalPlanner";
import { AGENT_LOCAL_PLANNER_INTENTS_V1 } from "@/lib/automation/agent/agentLocalPlannerLexicon";
import {
  KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1,
  KEYLESS_LOCAL_PLANNER_STARTERS_V1,
  agentLocalPlannerRefusalCopyV1,
} from "./keylessLocalPlannerPresentation";

describe("keyless local planner starters", () => {
  it("projects one runnable starter per matchable intent", () => {
    expect(KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1).toBe(
      AGENT_LOCAL_PLANNER_INTENTS_V1,
    );
    expect(KEYLESS_LOCAL_PLANNER_STARTERS_V1).toHaveLength(
      AGENT_LOCAL_PLANNER_INTENTS_V1.length,
    );
    for (const starter of KEYLESS_LOCAL_PLANNER_STARTERS_V1) {
      expect(starter.goal.length).toBeGreaterThan(0);
      expect(starter.title.length).toBeGreaterThan(0);
    }
  });
});

describe("local planner refusal copy for display", () => {
  it("returns the closed local copy unchanged when no companion is reachable", () => {
    for (const code of AGENT_LOCAL_PLANNER_REFUSAL_CODES) {
      expect(agentLocalPlannerRefusalCopyV1(code, { companionAvailable: false }))
        .toBe(AGENT_LOCAL_PLANNER_REFUSAL_COPY[code]);
    }
  });

  it("never names a provider in a keyless build", () => {
    // The permanent leak guard for the display path: a shipped build has no
    // provider source to select, so the name must not appear at all.
    for (const code of AGENT_LOCAL_PLANNER_REFUSAL_CODES) {
      expect(
        agentLocalPlannerRefusalCopyV1(code, { companionAvailable: false }),
      ).not.toMatch(/gemini/iu);
    }
  });

  it("suggests the provider source only for an unmatched goal, and only when it exists", () => {
    const withCompanion = agentLocalPlannerRefusalCopyV1("goal-unmatched", {
      companionAvailable: true,
    });
    expect(withCompanion).toMatch(/gemini/iu);
    expect(withCompanion.startsWith(AGENT_LOCAL_PLANNER_REFUSAL_COPY["goal-unmatched"]))
      .toBe(true);
    expect(
      agentLocalPlannerRefusalCopyV1("goal-unmatched", {
        companionAvailable: false,
      }),
    ).not.toMatch(/gemini/iu);
  });

  it("never appends the suggestion to any other refusal code", () => {
    for (const code of AGENT_LOCAL_PLANNER_REFUSAL_CODES) {
      if (code === "goal-unmatched") continue;
      for (const companionAvailable of [true, false]) {
        const copy = agentLocalPlannerRefusalCopyV1(code, { companionAvailable });
        expect(copy).toBe(AGENT_LOCAL_PLANNER_REFUSAL_COPY[code]);
        expect(copy).not.toMatch(/gemini/iu);
      }
    }
  });
});
