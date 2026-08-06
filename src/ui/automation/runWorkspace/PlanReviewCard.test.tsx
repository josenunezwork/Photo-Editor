// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import {
  admitAgentRunPlanV1,
  agentRunPlanViewModelV1,
  approveAgentRunPlanV1,
  type AgentRunPlanViewV1,
} from "@/lib/automation/agent/agentRunPlan";
import {
  createDefaultAgentOperationPolicyV1,
  type AgentOperationPolicyResolutionV1,
} from "@/lib/automation/agent/agentOperationPolicy";
import {
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
} from "@/lib/automation/agent/agentRunProtocol";

import { PlanModeToggle, PlanReviewCard } from "./PlanReviewCard";

afterEach(cleanup);

const readyPolicy: AgentOperationPolicyResolutionV1 = Object.freeze({
  status: "ready" as const,
  origin: "catalog-default" as const,
  policy: createDefaultAgentOperationPolicyV1(),
});

function planView(): AgentRunPlanViewV1 {
  const admission = admitAgentRunPlanV1({
    steps: [
      { targetKind: "none", tool: "gimpshop.inspect_image" },
      { targetKind: "active-layer", tool: "gimpshop.manage_effect" },
    ],
    armed: true,
    alreadyProposed: false,
    trustMode: "review-at-milestones",
    policy: readyPolicy,
    budget: {
      maxTurns: MAX_AGENT_TURNS,
      maxMutations: MAX_AGENT_MUTATIONS,
      maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
      planTurn: 1,
      mutationsConsumed: 0,
      visualsConsumed: 0,
    },
    documentId: "doc-1",
    runId: "run-1",
    now: () => 1_000,
  });
  if (!admission.ok) throw new Error("fixture plan refused: " + admission.code);
  return agentRunPlanViewModelV1(approveAgentRunPlanV1(admission.state, () => 1_000));
}

describe("PlanReviewCard", () => {
  it("renders one row per step with its derived class and target", () => {
    render(
      <PlanReviewCard onApprove={() => undefined} onDecline={() => undefined} view={planView()} />,
    );
    const card = screen.getByTestId("agent-run-plan-review");
    const rows = card.querySelectorAll("li[data-agent-plan-step-tool]");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.getAttribute("data-agent-plan-step-tool")).toBe("gimpshop.inspect_image");
    expect(rows[0]?.getAttribute("data-agent-plan-step-class")).toBe("inspect-document");
    expect(rows[0]?.getAttribute("data-agent-plan-step-mutates")).toBe("false");
    expect(rows[1]?.getAttribute("data-agent-plan-step-class")).toBe("non-destructive-effects");
    expect(rows[1]?.getAttribute("data-agent-plan-step-mutates")).toBe("true");
  });

  it("offers exactly two gestures, and each fires once", () => {
    const onApprove = vi.fn();
    const onDecline = vi.fn();
    render(<PlanReviewCard onApprove={onApprove} onDecline={onDecline} view={planView()} />);
    const buttons = screen
      .getByTestId("agent-run-plan-review")
      .querySelectorAll("button");
    expect(buttons).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Approve Plan" }));
    fireEvent.click(screen.getByRole("button", { name: "Decline Plan" }));
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onDecline).toHaveBeenCalledTimes(1);
  });

  it("states that approval grants nothing and that drift restores per-change review", () => {
    render(
      <PlanReviewCard onApprove={() => undefined} onDecline={() => undefined} view={planView()} />,
    );
    const text = screen.getByTestId("agent-run-plan-review").textContent ?? "";
    expect(text).toContain("grants no new authority");
    expect(text).toContain("reviewed one at a time");
    expect(text).toContain("One of these steps changes the document");
  });

  it("renders no provider narration: a plan carries no free text at all", () => {
    const view = planView();
    render(<PlanReviewCard onApprove={() => undefined} onDecline={() => undefined} view={view} />);
    const text = screen.getByTestId("agent-run-plan-review").textContent ?? "";
    // Everything rendered is either local enum copy or a catalog label; there
    // is no `intent`, `expectation`, goal text, handle, or parameter anywhere.
    expect(JSON.stringify(view)).not.toContain("intent");
    expect(JSON.stringify(view)).not.toContain("expectation");
    expect(text).not.toContain("Agent says");
    expect(text).not.toContain("layer-2");
  });

  it("keeps the card a labelled region with a focusable heading", () => {
    render(
      <PlanReviewCard onApprove={() => undefined} onDecline={() => undefined} view={planView()} />,
    );
    const region = screen.getByRole("region", { name: "Agent Run plan review" });
    expect(region).toBeTruthy();
    const heading = screen.getByRole("heading", { name: "Review This Plan" });
    expect(heading.getAttribute("tabindex")).toBe("-1");
  });
});

describe("PlanModeToggle", () => {
  it("reports the operator's gesture and honours its disabled state", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <PlanModeToggle armed={false} disabled={false} onChange={onChange} />,
    );
    const toggle = screen.getByTestId("agent-run-plan-mode-toggle") as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith(true);

    rerender(<PlanModeToggle armed onChange={onChange} disabled />);
    const locked = screen.getByTestId("agent-run-plan-mode-toggle") as HTMLInputElement;
    expect(locked.checked).toBe(true);
    expect(locked.disabled).toBe(true);
    onChange.mockClear();
    fireEvent.click(locked);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("names the review-timing envelope it is limited to", () => {
    render(<PlanModeToggle armed={false} disabled={false} onChange={() => undefined} />);
    const text = screen.getByText("Plan Mode").parentElement?.textContent ?? "";
    expect(text).toContain("review at milestones");
    expect(text).toContain("non-destructive effects");
  });
});
