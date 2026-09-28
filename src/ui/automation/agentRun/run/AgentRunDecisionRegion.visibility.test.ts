import { describe, expect, it } from 'vitest';

import { agentRunDecisionVisibleV1 } from './AgentRunDecisionRegion';

const empty = {
  controllerPresent: false,
  deferredResults: [],
  hasRunReceipt: false,
  instantHostPresent: false,
  pendingPlanReview: null,
  pendingProposalReview: null,
  renderedResultConversation: null,
  repairOffer: null,
  repairShortfall: [],
  rewindRehydrationRefusal: null,
  rollbackContext: null,
} as const;

describe('agentRunDecisionVisibleV1', () => {
  it('omits the empty decision region', () => {
    expect(agentRunDecisionVisibleV1(empty)).toBe(false);
  });

  it.each([
    ['plan review', { pendingPlanReview: {} }],
    ['proposal review', { pendingProposalReview: {} }],
    ['Instant host', { instantHostPresent: true }],
    ['result conversation', { renderedResultConversation: {} }],
    ['deferred result without a controller', { deferredResults: [{}] }],
    ['repair offer without a controller', { repairOffer: {} }],
    ['repair shortfall', { repairShortfall: [{}] }],
    ['receipt', { hasRunReceipt: true }],
    ['rollback context', { rollbackContext: {} }],
    ['rewind rehydration refusal', { rewindRehydrationRefusal: 'run-not-found' }],
  ] as const)('keeps %s mounted', (_, patch) => {
    expect(agentRunDecisionVisibleV1({ ...empty, ...patch } as never)).toBe(true);
  });

  it('hides controller-gated recovery while preserving independent shortfalls', () => {
    expect(agentRunDecisionVisibleV1({ ...empty, controllerPresent: true, deferredResults: [{}] } as never)).toBe(false);
    expect(agentRunDecisionVisibleV1({ ...empty, controllerPresent: true, repairOffer: {} } as never)).toBe(false);
    expect(agentRunDecisionVisibleV1({ ...empty, controllerPresent: true, repairShortfall: [{}] } as never)).toBe(true);
  });

  it('keeps result conversation hidden behind a pending proposal review', () => {
    expect(agentRunDecisionVisibleV1({ ...empty, renderedResultConversation: {}, pendingProposalReview: {} } as never)).toBe(true);
  });
});
