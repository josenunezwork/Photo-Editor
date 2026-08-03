import { describe, expect, it } from "vitest";

import {
  agentTrustPolicyAvailabilityV1,
  changeAgentTrustPolicyV1,
  procedureMilestoneEligibilityV1,
} from "./agentTrustPolicy";
import { digestAgentProcedureReviewPlanV3 } from "../procedure/agentProcedureExecutionContractV3";

const digest = (character: string) => character.repeat(64);

async function milestoneEvidence() {
  const planWithoutDigest = {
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
      sourceDigest: planWithoutDigest.sourceDigest,
      executionDigest: planWithoutDigest.executionDigest,
      worstCaseMutations: 4,
      worstCaseReviews: 2,
      reviewPolicy: "human-approved-checked-local-milestones",
      execution: "local-only",
      providerContacted: false,
      durability: "in-tab-only",
    },
    reviewPlan: {
      ...planWithoutDigest,
      planDigest: await digestAgentProcedureReviewPlanV3(planWithoutDigest),
    },
  };
}

describe("Agent Run trust policy", () => {
  it("maps review every change to Interactive S without any schedule", async () => {
    await expect(agentTrustPolicyAvailabilityV1("review-every-change")).resolves.toMatchObject({
      available: true,
      policy: { profileId: "interactive-s", mode: "review-every-change" },
    });
  });

  it("admits milestones only for an exact local Procedure M schedule", async () => {
    const evidence = await milestoneEvidence();
    await expect(procedureMilestoneEligibilityV1(undefined)).resolves.toBe(false);
    await expect(procedureMilestoneEligibilityV1(evidence)).resolves.toBe(true);
    await expect(agentTrustPolicyAvailabilityV1("review-at-milestones", evidence)).resolves.toMatchObject({
      available: true,
      policy: { profileId: "procedure-m" },
    });
    await expect(agentTrustPolicyAvailabilityV1("review-at-milestones", {
      ...evidence,
      audit: { ...evidence.audit, executionDigest: digest("d") },
    })).resolves.toMatchObject({ available: false, code: "milestone-schedule-required" });
  });

  it("never makes the destructive-only tier available", async () => {
    await expect(agentTrustPolicyAvailabilityV1("review-destructive-only", await milestoneEvidence())).resolves.toMatchObject({
      available: false,
      code: "destructive-tier-unavailable",
      reason: expect.stringContaining("exact local review"),
    });
  });

  it("makes a policy change explicitly invalidate previews, consent, and grants without authority", async () => {
    const change = await changeAgentTrustPolicyV1("review-every-change", "review-at-milestones", await milestoneEvidence());
    expect(change).toMatchObject({
      invalidates: { preview: true, consent: true, unconsumedGrants: true },
      authorityGranted: false,
    });
    expect(Object.keys(change)).not.toContain("permit");
  });
});
