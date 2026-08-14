// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1,
  KEYLESS_LOCAL_PLANNER_STARTERS_V1,
} from "./keylessLocalPlannerPresentation";
import { AgentRunSourceSelector } from "./AgentRunSourceSelector";

// Without this, every render in this file accumulated in one document, so a
// `getByTestId` that should match one disclosure matched all of them.
afterEach(cleanup);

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

  // IMP30 lane B: the disclosure now states that it opens, and the effective
  // source line wraps instead of being clipped by `truncate`.
  it("marks itself as expandable and keeps the effective source unclipped", () => {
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

    const disclosure = screen.getByTestId("agent-run-source-disclosure");
    expect(disclosure.tagName).toBe("DETAILS");
    const summary = disclosure.querySelector("summary");
    expect(summary?.getAttribute("aria-label")).toBe("Run source");
    expect(summary?.querySelector("svg")).toBeTruthy();
    const effective = screen.getByTestId("agent-run-source-summary");
    expect(effective.textContent).toBe("Local planner");
    expect(effective.className).not.toContain("truncate");
  });

  it("projects starters from the planner intent identities rather than a copied list", () => {
    const singleEditStarters = KEYLESS_LOCAL_PLANNER_STARTERS_V1.filter(
      (starter) => starter.kind === "single-edit",
    );
    expect(singleEditStarters).toHaveLength(
      KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1.length,
    );
    for (const starter of singleEditStarters) {
      expect(KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1).toContain(starter.intent);
      expect(starter.goal).toEqual(expect.any(String));
    }
  });
});
