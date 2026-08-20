import type { AgentProcedureReceiptV3 } from './agentProcedureExecutionContractV3';

/**
 * The only V3 terminal-completion data a caller may retain for local outcome
 * memory. It intentionally has no identifiers, text, bindings, digests,
 * authority, preview, document, or parameter values.
 */
export type AgentProcedureTerminalOutcomeProofV3 = Readonly<{
  readonly version: 'agent-procedure-terminal-outcome-proof-v3';
  readonly completion: 'complete';
  readonly settlement: 'proven';
  readonly humanReview: 'accepted';
  readonly operationClassCounts: Readonly<{
    readonly inspection: number;
    readonly branch: number;
    readonly mutation: number;
    readonly assertion: number;
  }>;
  readonly closedActionClassCounts: Readonly<{
    readonly 'set-layer-opacity': number;
    readonly 'set-layer-visibility': number;
  }>;
  readonly assertionOutcomeCounts: Readonly<{
    readonly passed: number;
    readonly failed: number;
  }>;
}>;

export type AgentProcedureTerminalActionClassV3 =
  | 'set-layer-opacity'
  | 'set-layer-visibility';

/**
 * Creates a fixed-shape, parameter-free outcome summary. The caller must
 * separately establish the exact terminal document/history/preview fence;
 * this helper only reduces already-authenticated closed receipts.
 */
export function createAgentProcedureTerminalOutcomeProofV3(
  receipts: readonly AgentProcedureReceiptV3[],
  mutationActionClasses: readonly AgentProcedureTerminalActionClassV3[],
): AgentProcedureTerminalOutcomeProofV3 | null {
  if (
    receipts.length > 16 ||
    mutationActionClasses.length > 16
  ) return null;
  const operationClassCounts = {
    inspection: 0,
    branch: 0,
    mutation: 0,
    assertion: 0,
  };
  const closedActionClassCounts = {
    'set-layer-opacity': 0,
    'set-layer-visibility': 0,
  };
  const assertionOutcomeCounts = { passed: 0, failed: 0 };
  let mutationIndex = 0;
  for (let index = 0; index < receipts.length; index += 1) {
    const receipt = receipts[index]!;
    operationClassCounts[receipt.kind] += 1;
    if (receipt.kind === 'mutation') {
      const actionClass = mutationActionClasses[mutationIndex];
      if (!actionClass) return null;
      closedActionClassCounts[actionClass] += 1;
      mutationIndex += 1;
    } else if (receipt.kind === 'assertion') {
      assertionOutcomeCounts[receipt.outcome] += 1;
    }
  }
  if (mutationIndex !== mutationActionClasses.length) return null;
  return Object.freeze({
    version: 'agent-procedure-terminal-outcome-proof-v3',
    completion: 'complete',
    settlement: 'proven',
    humanReview: 'accepted',
    operationClassCounts: Object.freeze(operationClassCounts),
    closedActionClassCounts: Object.freeze(closedActionClassCounts),
    assertionOutcomeCounts: Object.freeze(assertionOutcomeCounts),
  });
}
