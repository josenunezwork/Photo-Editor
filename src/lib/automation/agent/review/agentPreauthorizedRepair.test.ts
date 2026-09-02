import { describe, expect, it } from 'vitest';

import {
  AGENT_PREAUTHORIZED_REPAIR_REFUSALS,
  AGENT_PREAUTHORIZED_REPAIR_REVERT_ACTION_ID,
  agentPreauthorizedRepairConsumeV1,
  agentPreauthorizedRepairOfferableV1,
  agentRepairRetryAutoPreviewAllowedV1,
  mintAgentPreauthorizedRepairGrantV1,
  type AgentPreauthorizedRepairConsumeContextV1,
  type AgentPreauthorizedRepairRefusalV1,
} from './agentPreauthorizedRepair';

const GRANT_FIELDS = {
  actionId: 'action-7',
  documentId: 'doc-1',
  expectationKey: 'luminance-p50|increase|100:500',
  generation: 3,
  revision: 12,
  runId: 'run-a',
} as const;

const MATCHING_CONTEXT: AgentPreauthorizedRepairConsumeContextV1 =
  Object.freeze({
    ...GRANT_FIELDS,
    deferredToMilestone: false,
    retryEligible: true,
  });

const mintGrant = () => mintAgentPreauthorizedRepairGrantV1(GRANT_FIELDS);

describe('agentPreauthorizedRepairOfferableV1', () => {
  // ADR 0062: the control is offered only in the default posture, only
  // beside a displayed prediction, and only for a retry-eligible step. Each
  // case flips exactly one conjunct.
  it.each([
    ['the posture is milestone-deferred', { deferredToMilestone: true, expectationPresent: true, retryEligible: true }],
    ['no expectation is displayed', { deferredToMilestone: false, expectationPresent: false, retryEligible: true }],
    ['the step is not retry-eligible (destructive/external class)', { deferredToMilestone: false, expectationPresent: true, retryEligible: false }],
  ] as const)('refuses the control when %s', (_reason, input) => {
    expect(agentPreauthorizedRepairOfferableV1(input)).toBe(false);
  });

  it('offers the control only when every conjunct holds', () => {
    expect(
      agentPreauthorizedRepairOfferableV1({
        deferredToMilestone: false,
        expectationPresent: true,
        retryEligible: true,
      }),
    ).toBe(true);
  });
});

describe('agentPreauthorizedRepairConsumeV1', () => {
  it('returns null for a null grant — no pre-authorization is the ordinary offer path, not a refusal', () => {
    expect(agentPreauthorizedRepairConsumeV1(null, MATCHING_CONTEXT)).toBe(
      null,
    );
  });

  it('returns auto-revert on an exact six-field identity match with both gates true', () => {
    expect(
      agentPreauthorizedRepairConsumeV1(mintGrant(), MATCHING_CONTEXT),
    ).toBe('auto-revert');
  });

  it('never returns auto-revert twice for one grant', () => {
    const grant = mintGrant();
    expect(agentPreauthorizedRepairConsumeV1(grant, MATCHING_CONTEXT)).toBe(
      'auto-revert',
    );
    expect(agentPreauthorizedRepairConsumeV1(grant, MATCHING_CONTEXT)).toBe(
      'already-consumed',
    );
  });

  it('refuses action-mismatch when only the action id differs', () => {
    expect(
      agentPreauthorizedRepairConsumeV1(mintGrant(), {
        ...MATCHING_CONTEXT,
        actionId: 'action-8',
      }),
    ).toBe('action-mismatch');
  });

  it('refuses expectation-mismatch when only the canonical expectation key differs', () => {
    expect(
      agentPreauthorizedRepairConsumeV1(mintGrant(), {
        ...MATCHING_CONTEXT,
        expectationKey: 'saturation-mean|increase|100:500',
      }),
    ).toBe('expectation-mismatch');
  });

  it('refuses revision-drift when only the revision differs', () => {
    expect(
      agentPreauthorizedRepairConsumeV1(mintGrant(), {
        ...MATCHING_CONTEXT,
        revision: 13,
      }),
    ).toBe('revision-drift');
  });

  it('refuses revision-drift when only the document identity differs', () => {
    // Document drift and revision drift share one refusal code, but each
    // comparison has its own test: dropping either comparison alone lets
    // this exact case fall through to auto-revert.
    expect(
      agentPreauthorizedRepairConsumeV1(mintGrant(), {
        ...MATCHING_CONTEXT,
        documentId: 'doc-2',
      }),
    ).toBe('revision-drift');
  });

  it('refuses generation-drift when only the generation differs', () => {
    expect(
      agentPreauthorizedRepairConsumeV1(mintGrant(), {
        ...MATCHING_CONTEXT,
        generation: 4,
      }),
    ).toBe('generation-drift');
  });

  it('refuses run-identity-changed when only the run id differs', () => {
    expect(
      agentPreauthorizedRepairConsumeV1(mintGrant(), {
        ...MATCHING_CONTEXT,
        runId: 'run-b',
      }),
    ).toBe('run-identity-changed');
  });

  it('refuses not-retry-eligible when the gate went false after the grant', () => {
    expect(
      agentPreauthorizedRepairConsumeV1(mintGrant(), {
        ...MATCHING_CONTEXT,
        retryEligible: false,
      }),
    ).toBe('not-retry-eligible');
  });

  it('refuses posture-mismatch when the posture deferred to a milestone after the grant', () => {
    expect(
      agentPreauthorizedRepairConsumeV1(mintGrant(), {
        ...MATCHING_CONTEXT,
        deferredToMilestone: true,
      }),
    ).toBe('posture-mismatch');
  });

  it('leaves the grant unconsumed on a refusal, so it degrades to the offer without burning itself', () => {
    const grant = mintGrant();
    expect(
      agentPreauthorizedRepairConsumeV1(grant, {
        ...MATCHING_CONTEXT,
        revision: 13,
      }),
    ).toBe('revision-drift');
    expect(grant.used).toBe(false);
  });

  it('reaches every member of the closed refusal vocabulary', () => {
    // Exhaustiveness over the frozen array: each refusal code must be
    // producible by this function, so a code can neither be minted without a
    // path nor lose its path silently.
    const producers: Record<
      AgentPreauthorizedRepairRefusalV1,
      () => 'auto-revert' | AgentPreauthorizedRepairRefusalV1 | null
    > = {
      'action-mismatch': () =>
        agentPreauthorizedRepairConsumeV1(mintGrant(), {
          ...MATCHING_CONTEXT,
          actionId: 'other',
        }),
      'expectation-mismatch': () =>
        agentPreauthorizedRepairConsumeV1(mintGrant(), {
          ...MATCHING_CONTEXT,
          expectationKey: 'other',
        }),
      'revision-drift': () =>
        agentPreauthorizedRepairConsumeV1(mintGrant(), {
          ...MATCHING_CONTEXT,
          revision: 99,
        }),
      'generation-drift': () =>
        agentPreauthorizedRepairConsumeV1(mintGrant(), {
          ...MATCHING_CONTEXT,
          generation: 99,
        }),
      'run-identity-changed': () =>
        agentPreauthorizedRepairConsumeV1(mintGrant(), {
          ...MATCHING_CONTEXT,
          runId: 'other',
        }),
      'already-consumed': () => {
        const grant = mintGrant();
        agentPreauthorizedRepairConsumeV1(grant, MATCHING_CONTEXT);
        return agentPreauthorizedRepairConsumeV1(grant, MATCHING_CONTEXT);
      },
      'not-retry-eligible': () =>
        agentPreauthorizedRepairConsumeV1(mintGrant(), {
          ...MATCHING_CONTEXT,
          retryEligible: false,
        }),
      'posture-mismatch': () =>
        agentPreauthorizedRepairConsumeV1(mintGrant(), {
          ...MATCHING_CONTEXT,
          deferredToMilestone: true,
        }),
    };
    expect(Object.keys(producers).sort()).toEqual(
      [...AGENT_PREAUTHORIZED_REPAIR_REFUSALS].sort(),
    );
    for (const refusal of AGENT_PREAUTHORIZED_REPAIR_REFUSALS)
      expect(producers[refusal](), refusal).toBe(refusal);
  });
});

describe('the pre-authorized revert action id', () => {
  it("is 'preauthorized', and never collapses into the operator-click path", () => {
    // The journal actionId is what keeps a pre-authorized revert
    // distinguishable from an operator-clicked one on the receipt while the
    // workspace wiring is pending; the receipt summary code stays
    // `repair-attempt-reverted` with no new STATUS_COPY key.
    expect(AGENT_PREAUTHORIZED_REPAIR_REVERT_ACTION_ID).toBe('preauthorized');
    expect(AGENT_PREAUTHORIZED_REPAIR_REVERT_ACTION_ID).not.toBe('offer');
  });
});

describe('agentRepairRetryAutoPreviewAllowedV1', () => {
  const ALLOWED = {
    alreadyAttempted: false,
    previewBusy: false,
    previewable: true,
    repairOrigin: 'offer-accepted',
  } as const;

  it('allows exactly one auto-render for an operator-requested retry of a previewable family', () => {
    expect(agentRepairRetryAutoPreviewAllowedV1(ALLOWED)).toBe(true);
    expect(
      agentRepairRetryAutoPreviewAllowedV1({
        ...ALLOWED,
        repairOrigin: 'preauthorized',
      }),
    ).toBe(true);
  });

  it('never allows a spontaneous auto-preview: no upstream operator gesture, no render', () => {
    expect(
      agentRepairRetryAutoPreviewAllowedV1({ ...ALLOWED, repairOrigin: null }),
    ).toBe(false);
  });

  it('refuses a non-previewable family, a repeat render, and a busy coordinator', () => {
    expect(
      agentRepairRetryAutoPreviewAllowedV1({ ...ALLOWED, previewable: false }),
    ).toBe(false);
    expect(
      agentRepairRetryAutoPreviewAllowedV1({
        ...ALLOWED,
        alreadyAttempted: true,
      }),
    ).toBe(false);
    expect(
      agentRepairRetryAutoPreviewAllowedV1({ ...ALLOWED, previewBusy: true }),
    ).toBe(false);
  });
});
