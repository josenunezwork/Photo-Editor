/**
 * Source policies are deliberately non-authorizing.  The workspace may admit
 * the milestone spelling, but only its separate local review-plan witness can
 * ever turn that proposal into a bounded execution schedule.
 */
import type { AgentProcedureV3, AgentProcedureV3Ir } from "./agentProcedureV3";

export const MAX_AGENT_PROCEDURE_CHECKPOINT_RECEIPTS_V3 = 16;
export const MAX_AGENT_PROCEDURE_CHECKPOINT_ENVIRONMENT_V3 = 16;
export const AGENT_PROCEDURE_EXECUTION_POLICY_V3 = Object.freeze({
  review: "after-every-mutation" as const,
  maxUncheckedMutations: 1,
  providerContacted: false as const,
  jobsCreated: false as const,
  durability: "in-tab-only" as const,
});
export function admitsAgentProcedureExecutionPolicyV3(
  procedure: AgentProcedureV3,
): boolean {
  return (
    (procedure.policy.review === AGENT_PROCEDURE_EXECUTION_POLICY_V3.review ||
      procedure.policy.review ===
        "human-approved-checked-local-milestones") &&
    procedure.policy.assertionFailure === "stop-for-review"
  );
}

/**
 * The frozen V3 checkpoint grammar retains at most 16 receipts and 16 numeric
 * environments. This first mounted interpreter keeps the complete chain in
 * tab, so reject an IR that cannot be represented instead of exposing a Run
 * control that can only stop at `checkpoint-capacity`.
 */
export function admitsAgentProcedureIrExecutionPolicyV3(
  ir: AgentProcedureV3Ir,
): boolean {
  const capacity = measureBlock(ir.instructions);
  return (
    capacity.receipts <= MAX_AGENT_PROCEDURE_CHECKPOINT_RECEIPTS_V3 &&
    capacity.environment <= MAX_AGENT_PROCEDURE_CHECKPOINT_ENVIRONMENT_V3
  );
}

interface CheckpointCapacityV3 {
  readonly receipts: number;
  readonly environment: number;
}

function measureBlock(
  instructions: AgentProcedureV3Ir["instructions"],
): CheckpointCapacityV3 {
  let receipts = 0;
  let environment = 0;
  for (let index = 0; index < instructions.length; index += 1) {
    const instruction = instructions[index]!;
    if (instruction.kind === "inspect") {
      receipts += 1;
      environment += 1;
      continue;
    }
    if (instruction.kind === "call") {
      receipts += instruction.postcondition ? 2 : 1;
      environment += instruction.postcondition ? 1 : 0;
      continue;
    }
    if (instruction.kind === "if") {
      const thenCapacity = measureBlock(instruction.thenInstructions ?? []);
      const elseCapacity = measureBlock(instruction.elseInstructions ?? []);
      receipts += 1 + Math.max(thenCapacity.receipts, elseCapacity.receipts);
      environment += Math.max(
        thenCapacity.environment,
        elseCapacity.environment,
      );
      continue;
    }
    const body = measureBlock(instruction.thenInstructions ?? []);
    const iterations = instruction.iterations?.length ?? 0;
    receipts += body.receipts * iterations;
    environment += body.environment * iterations;
  }
  return { receipts, environment };
}
