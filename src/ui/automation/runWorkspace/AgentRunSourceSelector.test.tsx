// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1,
  KEYLESS_LOCAL_PLANNER_STARTERS_V1,
} from "./keylessLocalPlannerPresentation";
import { AgentRunSourceSelector } from "./AgentRunSourceSelector";

describe("Agent Run source selector presentations", () => {
  it("renders the shipped keyless presentation without provider controls or copy", () => {
    render(
      <AgentRunSourceSelector
        choice="auto"
        companionReady={false}
        disabled={false}
        effective="local-planner"
        onChoose={vi.fn()}
        showCompanion={false}
      />,
    );

    expect(screen.getAllByText("Local planner").length).toBeGreaterThan(0);
    expect(screen.queryByText(/Gemini/i)).toBeNull();
    expect(screen.queryByText(/chosen automatically/i)).toBeNull();
    expect(screen.queryByTestId("agent-run-source-gemini")).toBeNull();
  });

  it("keeps the development companion presentation intact", () => {
    render(
      <AgentRunSourceSelector
        choice="auto"
        companionReady={false}
        disabled={false}
        effective="local-planner"
        onChoose={vi.fn()}
        showCompanion
      />,
    );

    expect(screen.getByText(/chosen automatically/i)).toBeTruthy();
    expect(screen.getByTestId("agent-run-source-gemini")).toBeTruthy();
  });

  it("projects starters from the planner intent identities rather than a copied list", () => {
    expect(KEYLESS_LOCAL_PLANNER_STARTERS_V1).toHaveLength(
      KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1.length,
    );
    for (const starter of KEYLESS_LOCAL_PLANNER_STARTERS_V1) {
      expect(KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1).toContain(starter.intent);
      expect(starter.goal).toEqual(expect.any(String));
    }
  });
});
