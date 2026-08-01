// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  type AgentTrustPolicyChangeV1,
  type AgentTrustMilestoneEvidenceV1,
} from "@/lib/automation/agent/agentTrustPolicy";
import { digestAgentProcedureReviewPlanV3 } from "@/lib/automation/procedure/agentProcedureExecutionContractV3";

import { AgentTrustDial } from "./AgentTrustDial";

afterEach(cleanup);

function changeHandler() {
  return vi.fn<(change: AgentTrustPolicyChangeV1) => void>();
}

async function verifiedMilestoneEvidence(): Promise<AgentTrustMilestoneEvidenceV1> {
  const digest = (character: string) => character.repeat(64);
  const reviewPlan = {
    version: "agent-procedure-review-plan-v3" as const,
    sourceDigest: digest("a"),
    executionDigest: digest("b"),
    bindingDigest: digest("c"),
    profileId: "procedure-m" as const,
    reviewPolicy: "human-approved-checked-local-milestones" as const,
    maxUncheckedMutations: 4,
    checkedLocalInvariantKinds: ["opacity"] as const,
    invariantKinds: ["revision-pair"] as const,
    milestones: [{ nodeId: "tone", label: "Review tone", maxUncheckedMutations: 4 }] as const,
    humanApproved: false as const,
  };
  return {
    audit: {
      sourceDigest: reviewPlan.sourceDigest,
      executionDigest: reviewPlan.executionDigest,
      worstCaseMutations: 4,
      worstCaseReviews: 2,
      reviewPolicy: "human-approved-checked-local-milestones",
      execution: "local-only",
      providerContacted: false,
      durability: "in-tab-only",
    },
    reviewPlan: { ...reviewPlan, planDigest: await digestAgentProcedureReviewPlanV3(reviewPlan) },
  };
}

describe("AgentTrustDial", () => {
  it("defaults to keyboard-labelled Interactive S and honestly disables unavailable tiers", async () => {
    const user = userEvent.setup();
    render(<AgentTrustDial onTrustPolicyChange={changeHandler()} />);

    const everyChange = screen.getByRole("radio", { name: /Review Every Change/i }) as HTMLInputElement;
    const milestones = screen.getByRole("radio", { name: /Review At Milestones/i }) as HTMLInputElement;
    const destructiveOnly = screen.getByRole("radio", { name: /Review Destructive Only/i }) as HTMLInputElement;
    expect(everyChange.checked).toBe(true);
    expect(milestones.disabled).toBe(true);
    expect(destructiveOnly.disabled).toBe(true);
    await waitFor(() => expect(screen.getByText(/exact locally compiled Procedure M schedule/i)).toBeTruthy());
    expect(screen.getByText(/does not grant a destructive-only automation tier/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set Up Procedure M…" })).toBeTruthy();
    expect(everyChange.getAttribute("aria-describedby")).toContain("every-detail");
    await user.tab();
    expect(document.activeElement).toBe(everyChange);
  });

  it("enables milestone review only after verified local Procedure M evidence", async () => {
    const onTrustPolicyChange = changeHandler();
    const user = userEvent.setup();
    render(<AgentTrustDial milestoneEvidence={await verifiedMilestoneEvidence()} onTrustPolicyChange={onTrustPolicyChange} />);

    const milestones = screen.getByRole("radio", { name: /Review At Milestones/i }) as HTMLInputElement;
    await waitFor(() => expect(milestones.disabled).toBe(false));
    await user.click(milestones);
    await waitFor(() => expect(milestones.checked).toBe(true));
    expect(onTrustPolicyChange).toHaveBeenCalledWith(expect.objectContaining({
      requested: "review-at-milestones",
      availability: expect.objectContaining({ available: true }),
      authorityGranted: false,
    }));
  });

  it("notifies the host to invalidate review material before it presents a selected policy", async () => {
    const onTrustPolicyChange = changeHandler();
    const user = userEvent.setup();
    render(<AgentTrustDial onTrustPolicyChange={onTrustPolicyChange} />);

    await user.click(screen.getByRole("button", { name: "Set Up Procedure M…" }));
    await waitFor(() => expect(onTrustPolicyChange).toHaveBeenCalledTimes(1));
    expect(onTrustPolicyChange).toHaveBeenCalledWith(expect.objectContaining({
      previous: "review-every-change",
      requested: "review-at-milestones",
      authorityGranted: false,
      invalidates: { preview: true, consent: true, unconsumedGrants: true },
    }));
    expect(screen.getAllByText(/Review at milestones needs an exact locally compiled Procedure M schedule/i)).toHaveLength(2);
  });

  it("routes an unavailable milestone request to Procedure setup and never creates authority", async () => {
    const onTrustPolicyChange = changeHandler();
    const onOpenProcedureSetup = vi.fn();
    const user = userEvent.setup();
    render(<AgentTrustDial onOpenProcedureSetup={onOpenProcedureSetup} onTrustPolicyChange={onTrustPolicyChange} />);

    await user.click(screen.getByRole("button", { name: "Set Up Procedure M…" }));
    await waitFor(() => expect(onOpenProcedureSetup).toHaveBeenCalledTimes(1));
    expect(onTrustPolicyChange.mock.calls[0]?.[0].authorityGranted).toBe(false);
    expect((screen.getByRole("radio", { name: /Review Every Change/i }) as HTMLInputElement).checked).toBe(true);
  });

  it("freezes the dial while an execution lease is active", async () => {
    render(<AgentTrustDial hasActiveLease onTrustPolicyChange={changeHandler()} />);

    expect((screen.getByRole("radio", { name: /Review Every Change/i }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toMatch(/active execution lease cannot be changed/i);
  });
});
