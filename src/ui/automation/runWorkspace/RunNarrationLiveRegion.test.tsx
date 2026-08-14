// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import {
  AGENT_RUN_NARRATION_COPY_V1,
  type AgentRunNarrationBudgetPressureV1,
  type AgentRunNarrationVerdictV1,
} from "@/lib/automation/agent/agentRunNarration";
import type { AgentRunKeyStageV1 } from "@/lib/automation/agent/agentRunKeymap";

import { RunNarrationLiveRegion } from "./RunNarrationLiveRegion";

afterEach(cleanup);

interface Props {
  readonly budgetPressure?: AgentRunNarrationBudgetPressureV1 | null;
  readonly proposalPending: boolean;
  readonly stage: AgentRunKeyStageV1;
  readonly verdict?: AgentRunNarrationVerdictV1 | null;
}

function region(): HTMLElement {
  const found = document.querySelector<HTMLElement>(
    "[data-agent-run-narration], p[aria-live='polite']",
  );
  if (!found) throw new Error("narration region is not mounted");
  return found;
}

describe("RunNarrationLiveRegion", () => {
  it("is a single polite status region that is mounted before it has anything to say", () => {
    render(<RunNarrationLiveRegion proposalPending={false} stage="idle" />);
    const regions = document.querySelectorAll("p[aria-live='polite']");
    expect(regions).toHaveLength(1);
    const node = regions[0];
    expect(node?.getAttribute("role")).toBe("status");
    expect(node?.className).toContain("sr-only");
  });

  it("announces the stage it mounts in", () => {
    render(<RunNarrationLiveRegion proposalPending={false} stage="requesting" />);
    expect(region().textContent).toBe(
      AGENT_RUN_NARRATION_COPY_V1["stage-requesting"],
    );
    expect(region().dataset.agentRunNarration).toBe("stage-requesting");
  });

  it("announces a local preview without implying provider transfer", () => {
    render(
      <RunNarrationLiveRegion
        proposalPending={false}
        runSource="local-planner"
        stage="awaiting-consent"
      />,
    );
    expect(region().textContent).toContain("on-device planner will use");
    expect(region().textContent).toContain("nothing leaves this browser");
    expect(region().textContent).not.toContain("anything is sent");
  });

  it("re-announces source-specific consent copy when the source changes at the same stage", () => {
    const { rerender } = render(
      <RunNarrationLiveRegion
        proposalPending={false}
        runSource="gemini"
        stage="awaiting-consent"
      />,
    );
    expect(region().textContent).toContain("anything is sent");

    rerender(
      <RunNarrationLiveRegion
        proposalPending={false}
        runSource="local-planner"
        stage="awaiting-consent"
      />,
    );
    expect(region().textContent).toContain("on-device planner will use");
    expect(region().textContent).toContain("nothing leaves this browser");
    expect(region().textContent).not.toContain("anything is sent");
  });

  it("announces a proposal arrival, then the verdict, then the terminal stage", () => {
    const { rerender } = render(
      <RunNarrationLiveRegion proposalPending={false} stage="requesting" />,
    );
    rerender(<RunNarrationLiveRegion proposalPending stage="requesting" />);
    expect(region().textContent).toBe(
      AGENT_RUN_NARRATION_COPY_V1["proposal-ready"],
    );
    rerender(
      <RunNarrationLiveRegion
        proposalPending={false}
        stage="paused"
        verdict="fail"
      />,
    );
    expect(region().textContent).toBe(
      AGENT_RUN_NARRATION_COPY_V1["verdict-fail"],
    );
    rerender(
      <RunNarrationLiveRegion
        proposalPending={false}
        stage="stopped"
        verdict="fail"
      />,
    );
    expect(region().textContent).toBe(
      AGENT_RUN_NARRATION_COPY_V1["stage-stopped"],
    );
  });

  it("keeps the same text node across re-renders that do not change the message", () => {
    const props: Props = { proposalPending: true, stage: "requesting" };
    const { rerender } = render(<RunNarrationLiveRegion {...props} />);
    const first = region().firstChild;
    expect(first?.textContent).toBe(
      AGENT_RUN_NARRATION_COPY_V1["proposal-ready"],
    );
    // Same snapshot, and an unrelated change that resolves to the same event.
    rerender(<RunNarrationLiveRegion {...props} />);
    rerender(<RunNarrationLiveRegion {...props} budgetPressure="critical" />);
    // An untouched text node is what stops assistive technology from repeating
    // an announcement on every render.
    expect(region().firstChild).toBe(first);
    expect(region().textContent).toBe(
      AGENT_RUN_NARRATION_COPY_V1["proposal-ready"],
    );
  });

  it("holds the last announcement when a snapshot narrates nothing", () => {
    const { rerender } = render(
      <RunNarrationLiveRegion proposalPending={false} stage="paused" />,
    );
    expect(region().textContent).toBe(AGENT_RUN_NARRATION_COPY_V1["stage-paused"]);
    rerender(
      <RunNarrationLiveRegion
        proposalPending={false}
        stage={"teleported" as unknown as AgentRunKeyStageV1}
      />,
    );
    expect(region().textContent).toBe(AGENT_RUN_NARRATION_COPY_V1["stage-paused"]);
  });

  it("announces budget escalation when a HUD supplies it and stays quiet without one", () => {
    const { rerender } = render(
      <RunNarrationLiveRegion proposalPending={false} stage="executing" />,
    );
    expect(region().textContent).toBe(
      AGENT_RUN_NARRATION_COPY_V1["stage-executing"],
    );
    rerender(
      <RunNarrationLiveRegion
        budgetPressure="elevated"
        proposalPending={false}
        stage="executing"
      />,
    );
    expect(region().textContent).toBe(
      AGENT_RUN_NARRATION_COPY_V1["budget-elevated"],
    );
  });

  it("announces a plan consent gate that arrives while the run is executing", () => {
    const { rerender } = render(
      <RunNarrationLiveRegion proposalPending={false} stage="executing" />,
    );
    rerender(
      <RunNarrationLiveRegion planReviewPending proposalPending={false} stage="executing" />,
    );
    expect(region().textContent).toBe(
      AGENT_RUN_NARRATION_COPY_V1["plan-review-ready"],
    );
    expect(region().getAttribute("data-agent-run-narration")).toBe(
      "plan-review-ready",
    );
  });

  it("announces the repair offer and the milestone review, which arrive at a terminal stage", () => {
    const { rerender } = render(
      <RunNarrationLiveRegion proposalPending={false} stage="stopped" />,
    );
    rerender(
      <RunNarrationLiveRegion proposalPending={false} repairOfferPending stage="stopped" />,
    );
    expect(region().textContent).toBe(
      AGENT_RUN_NARRATION_COPY_V1["repair-offer-ready"],
    );

    rerender(
      <RunNarrationLiveRegion
        milestoneReviewPending
        proposalPending={false}
        stage="stopped"
      />,
    );
    expect(region().textContent).toBe(
      AGENT_RUN_NARRATION_COPY_V1["milestone-review-ready"],
    );
  });

  it("says why a terminal run ended once a continuation is offered", () => {
    const { rerender } = render(
      <RunNarrationLiveRegion proposalPending={false} stage="executing" />,
    );
    rerender(
      <RunNarrationLiveRegion
        continuation="budget-exhausted"
        proposalPending={false}
        stage="stopped"
      />,
    );
    expect(region().textContent).toBe(
      AGENT_RUN_NARRATION_COPY_V1["continuation-budget-reached"],
    );
  });

  it("never renders provider prose — it exposes no prop that could carry it", () => {
    render(
      <RunNarrationLiveRegion
        proposalPending
        stage="requesting"
        verdict="pass"
      />,
    );
    const announced = region().textContent ?? "";
    expect(Object.values(AGENT_RUN_NARRATION_COPY_V1)).toContain(announced);
    expect(screen.queryByText(/agent says/i)).toBeNull();
  });
});
