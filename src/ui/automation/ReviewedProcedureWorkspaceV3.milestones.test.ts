import { describe, expect, it } from "vitest";

import {
  compileAgentProcedureV3,
  parseAgentProcedureV3,
} from "@/lib/automation/procedure/agentProcedureV3";
import { deriveAgentProcedureReviewPlanForWorkspaceV3 } from "./ReviewedProcedureWorkspaceV3";

const bindingDigest = "b".repeat(64);

async function derive(args: Record<string, unknown>) {
  const parsed = parseAgentProcedureV3({
    version: "agent-procedure-v3",
    title: "Four Changes",
    policy: {
      review: "human-approved-checked-local-milestones",
      assertionFailure: "stop-for-review",
    },
    roles: [{ key: "subject", label: "Subject", accepts: ["raster"] }],
    targetSets: [],
    body: Array.from({ length: 4 }, (_, index) => ({
      kind: "call",
      id: `change-${index}`,
      title: `Change ${index}`,
      tool: "gimpshop.set_layer_properties",
      target: { kind: "role", role: "subject" },
      args: { ...args },
    })),
  });
  expect(parsed).not.toBeNull();
  const ir = await compileAgentProcedureV3(parsed!);
  expect(ir).not.toBeNull();
  return deriveAgentProcedureReviewPlanForWorkspaceV3(ir!, bindingDigest);
}

describe("Reviewed Procedure V3 milestone derivation", () => {
  it("derives a bounded opacity schedule only from closed checked-local calls", async () => {
    await expect(derive({ opacityBps: 5001 })).resolves.toMatchObject({
      reviewPolicy: "human-approved-checked-local-milestones",
      maxUncheckedMutations: 4,
      checkedLocalInvariantKinds: ["opacity"],
    });
  });

  it("does not let a source policy relax blend-mode or mixed mutations", async () => {
    await expect(derive({ blendMode: "multiply" })).resolves.toMatchObject({
      reviewPolicy: "after-every-mutation",
      maxUncheckedMutations: 1,
      checkedLocalInvariantKinds: [],
    });
    await expect(derive({ opacityBps: 5001, visible: true })).resolves.toMatchObject({
      reviewPolicy: "after-every-mutation",
      maxUncheckedMutations: 1,
      checkedLocalInvariantKinds: [],
    });
  });
});
