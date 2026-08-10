import { describe, expect, it } from 'vitest';

import {
  AGENT_RUN_DEFAULT_BUDGET_V1,
  parseAgentProposalV1,
  proposalConsumesMutationV1,
  proposalSideEffectV1,
} from './agentRunProtocol';

function parsedTool(tool: string, args: Record<string, unknown>) {
  const proposal = parseAgentProposalV1({ kind: 'tool-call', tool, args });
  expect(proposal).not.toBeNull();
  return proposal!;
}

function mutationCount(proposals: readonly ReturnType<typeof parsedTool>[]): number {
  return proposals.filter(proposalConsumesMutationV1).length;
}

describe('Agent Run mutation-budget economics (ADR 0020)', () => {
  it('charges the local selection, adjustment, mask, and effect workflow exactly four times', () => {
    const proposals = [
      parsedTool('gimpshop.manage_selection', {
        operation: 'color-range', reference: 'foreground', threshold: 24,
      }),
      // The existing typed adjustment is the base-surface equivalent of IMP21
      // Lane A's adjustment-layer creation; integration re-runs this proof
      // against Lane A's newly exposed creation proposal.
      parsedTool('gimpshop.add_adjustment', {
        action: 'add', target: 'document', op: 'exposure', params: { exposure: 0.25 },
      }),
      parsedTool('gimpshop.manage_layer_mask', { operation: 'add-mask-from-selection' }),
      parsedTool('gimpshop.manage_effect', {
        action: 'add', target: 'document', op: 'brightness-contrast', params: { brightness: 0.1 },
      }),
    ];

    expect(proposals.map(proposalSideEffectV1)).toEqual(['mutation', 'mutation', 'mutation', 'mutation']);
    // ADR 0022: the canonical workflow fills the FLAT default budget exactly;
    // the raised wire ceiling (8) is reachable only through an approved plan.
    expect(mutationCount(proposals)).toBe(AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations);
  });

  it('charges one global correction after a read-only inspection and two independent adjustments twice', () => {
    const inspection = parsedTool('gimpshop.inspect_image', {
      metrics: ['luminance-percentiles'], scope: 'document',
    });
    const globalCorrection = parsedTool('gimpshop.manage_effect', {
      action: 'add', target: 'document', op: 'exposure', params: { exposure: 0.25 },
    });
    const secondCorrection = parsedTool('gimpshop.manage_effect', {
      action: 'add', target: 'document', op: 'vibrance', params: { vibrance: 0.2 },
    });

    expect(proposalSideEffectV1(inspection)).toBe('none');
    expect(mutationCount([inspection, globalCorrection])).toBe(1);
    expect(mutationCount([inspection, globalCorrection, secondCorrection])).toBe(2);
  });
});
