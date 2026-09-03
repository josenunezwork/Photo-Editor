import { describe, expect, it } from 'vitest';

import { AGENT_RUN_PLAN_MAX_AGE_MS, type AgentRunPlanStateV1 } from '@/lib/automation/agent/run/agentRunPlan';
import {
  AGENT_SEGMENT_PREVIEW_CONSENT_MAX_AGE_MS,
  AGENT_SEGMENT_PREVIEW_CONSENT_MAX_OBSERVATIONS_V1,
  agentPlanPreviewConsentIsLiveV1,
  agentPreviewConsentPartsSentenceV1,
  agentSegmentPreviewConsentIsLiveV1,
  agentSegmentPreviewConsentRemainingV1,
  grantAgentPlanPreviewConsentV1,
  grantAgentSegmentPreviewConsentV1,
  type AgentSegmentPreviewConsentGrantInputV1,
  type AgentSegmentPreviewConsentScopeV1,
} from './agentPreviewConsent';
import { agentBriefAttachmentDisclosureV1 } from '@/ui/automation/agentBrief/agentBriefAttachmentDisclosure';

function plan(status: AgentRunPlanStateV1['status'] = 'approved'): AgentRunPlanStateV1 {
  return Object.freeze({
    version: 'agent-run-plan-v1',
    status,
    steps: Object.freeze([]),
    cursor: status === 'completed' ? 0 : 0,
    documentId: 'document-1',
    runId: 'run-1',
    proposedAtMs: 10,
    approvedAtMs: 20,
    teardownCode: status === 'torn-down' ? 'plan-drift' : null,
    durability: 'in-memory-session-only',
    authorityGranted: false,
    // ADR 0022 (lane C) plan-derived budget; the consent grant never reads it.
    budget: null,
  });
}

describe('plan-scoped preview consent', () => {
  it('requires the explicit unchecked-by-default checkbox gesture', () => {
    expect(grantAgentPlanPreviewConsentV1(false, plan())).toBeNull();
    expect(grantAgentPlanPreviewConsentV1(true, plan('proposed'))).toBeNull();
    expect(grantAgentPlanPreviewConsentV1(true, plan())).toMatchObject({ scope: 'plan' });
  });

  it('dies on completion, drift, continuation, expiry, and explicit revocation', () => {
    const grant = grantAgentPlanPreviewConsentV1(true, plan())!;
    const scope = { documentId: 'document-1', runId: 'run-1', nowMs: 21 };
    expect(agentPlanPreviewConsentIsLiveV1(grant, plan(), scope)).toBe(true);
    expect(agentPlanPreviewConsentIsLiveV1(grant, plan('completed'), scope)).toBe(false);
    expect(agentPlanPreviewConsentIsLiveV1(grant, plan('torn-down'), scope)).toBe(false);
    expect(agentPlanPreviewConsentIsLiveV1(grant, plan(), { ...scope, runId: 'continuation-run' })).toBe(false);
    expect(agentPlanPreviewConsentIsLiveV1(grant, plan(), { ...scope, nowMs: 20 + AGENT_RUN_PLAN_MAX_AGE_MS })).toBe(false);
    expect(agentPlanPreviewConsentIsLiveV1(null, plan(), scope)).toBe(false);
  });
});

describe('agentPreviewConsentPartsSentenceV1 (ADR 0033)', () => {
  it('names exactly what rides, in enumeration order', () => {
    expect(
      agentPreviewConsentPartsSentenceV1({ before: false, diff: false, crop: null }),
    ).toBe('This review sends the current image to the provider.');
    expect(
      agentPreviewConsentPartsSentenceV1({ before: true, diff: false, crop: null }),
    ).toBe(
      'This review sends the current image and the pre-edit image to the provider.',
    );
    expect(
      agentPreviewConsentPartsSentenceV1({ before: true, diff: true, crop: null }),
    ).toBe(
      'This review sends the current image, the pre-edit image, and a change heatmap to the provider.',
    );
    expect(
      agentPreviewConsentPartsSentenceV1({
        before: true,
        diff: true,
        crop: { x: 10, y: 20, width: 300, height: 200 },
      }),
    ).toBe(
      'This review sends the current image, the pre-edit image, a change heatmap, and a close-up crop of the 300 × 200 px rectangle at (10, 20) to the provider.',
    );
  });
});

function segmentInput(
  overrides: Partial<AgentSegmentPreviewConsentGrantInputV1> = {},
): AgentSegmentPreviewConsentGrantInputV1 {
  return {
    primaryConsentGiven: true,
    documentId: 'document-1',
    runId: 'run-1',
    authorityProfile: 'interactive-s',
    runSource: 'gemini',
    providerTransportKind: 'companion',
    nowMs: 1_000,
    remainingObservationBudget: 4,
    ...overrides,
  };
}

function segmentScope(
  overrides: Partial<AgentSegmentPreviewConsentScopeV1> = {},
): AgentSegmentPreviewConsentScopeV1 {
  return {
    documentId: 'document-1',
    runId: 'run-1',
    authorityProfile: 'interactive-s',
    runSource: 'gemini',
    providerTransportKind: 'companion',
    nowMs: 1_000,
    observationsSpent: 0,
    terminal: false,
    ...overrides,
  };
}

describe('segment-scoped preview consent (ADR 0061)', () => {
  it('grantAgentSegmentPreviewConsentV1 requires the explicit checkbox, primary consent, valid ids, the interactive-s profile, and a live remaining budget', () => {
    expect(grantAgentSegmentPreviewConsentV1(false, segmentInput())).toBeNull();
    expect(
      grantAgentSegmentPreviewConsentV1(true, segmentInput({ primaryConsentGiven: false })),
    ).toBeNull();
    expect(
      grantAgentSegmentPreviewConsentV1(true, segmentInput({ runId: '' })),
    ).toBeNull();
    expect(
      grantAgentSegmentPreviewConsentV1(
        true,
        // @ts-expect-error — deliberately wrong profile to prove the fence.
        segmentInput({ authorityProfile: 'procedure-m' }),
      ),
    ).toBeNull();
    expect(
      grantAgentSegmentPreviewConsentV1(true, segmentInput({ remainingObservationBudget: 0 })),
    ).toBeNull();
    expect(grantAgentSegmentPreviewConsentV1(true, segmentInput())).toMatchObject({
      scope: 'segment',
      observationAllowance: 4,
    });
  });

  it.each([
    [0, null],
    [1, 1],
    [3, 3],
    [4, 4],
    [12, 4],
  ] as const)(
    'clamps the allowance to min(remaining, %s) -> %s',
    (remainingObservationBudget, expectedAllowance) => {
      const grant = grantAgentSegmentPreviewConsentV1(
        true,
        segmentInput({ remainingObservationBudget }),
      );
      if (expectedAllowance === null) {
        expect(grant).toBeNull();
      } else {
        expect(grant?.observationAllowance).toBe(expectedAllowance);
      }
    },
  );

  it('never lets the allowance exceed the remaining budget even if the ceiling is higher', () => {
    const grant = grantAgentSegmentPreviewConsentV1(true, segmentInput({ remainingObservationBudget: 1 }));
    expect(grant?.observationAllowance).toBe(1);
    expect(grant?.observationAllowance).toBeLessThanOrEqual(
      AGENT_SEGMENT_PREVIEW_CONSENT_MAX_OBSERVATIONS_V1,
    );
  });

  it('agentSegmentPreviewConsentIsLiveV1 dies on every one of its nine fail-closed clauses', () => {
    const grant = grantAgentSegmentPreviewConsentV1(true, segmentInput())!;
    expect(grant).toBeTruthy();
    // Live under the exact granting scope.
    expect(agentSegmentPreviewConsentIsLiveV1(grant, segmentScope())).toBe(true);
    // 1. terminal stage
    expect(agentSegmentPreviewConsentIsLiveV1(grant, segmentScope({ terminal: true }))).toBe(false);
    // 2. wrong documentId
    expect(
      agentSegmentPreviewConsentIsLiveV1(grant, segmentScope({ documentId: 'document-2' })),
    ).toBe(false);
    // 3. wrong runId
    expect(agentSegmentPreviewConsentIsLiveV1(grant, segmentScope({ runId: 'run-2' }))).toBe(
      false,
    );
    // 4. wrong authorityProfile
    expect(
      agentSegmentPreviewConsentIsLiveV1(
        grant,
        segmentScope({ authorityProfile: 'procedure-m' }),
      ),
    ).toBe(false);
    // 5. wrong runSource
    expect(
      agentSegmentPreviewConsentIsLiveV1(grant, segmentScope({ runSource: 'openai-browser' })),
    ).toBe(false);
    // 6. wrong providerTransportKind
    expect(
      agentSegmentPreviewConsentIsLiveV1(grant, segmentScope({ providerTransportKind: 'hosted' })),
    ).toBe(false);
    // 7. observationsSpent === allowance (exhausted)
    expect(
      agentSegmentPreviewConsentIsLiveV1(
        grant,
        segmentScope({ observationsSpent: grant.observationAllowance }),
      ),
    ).toBe(false);
    // 8. past the age bound
    expect(
      agentSegmentPreviewConsentIsLiveV1(
        grant,
        segmentScope({ nowMs: grant.grantedAtMs + AGENT_SEGMENT_PREVIEW_CONSENT_MAX_AGE_MS }),
      ),
    ).toBe(false);
    // 9. nowMs < grantedAtMs
    expect(
      agentSegmentPreviewConsentIsLiveV1(grant, segmentScope({ nowMs: grant.grantedAtMs - 1 })),
    ).toBe(false);
    // null grant
    expect(agentSegmentPreviewConsentIsLiveV1(null, segmentScope())).toBe(false);
  });

  it('agentSegmentPreviewConsentRemainingV1 clamps to [0, allowance]', () => {
    const grant = grantAgentSegmentPreviewConsentV1(true, segmentInput())!;
    expect(agentSegmentPreviewConsentRemainingV1(grant, 0)).toBe(4);
    expect(agentSegmentPreviewConsentRemainingV1(grant, 2)).toBe(2);
    expect(agentSegmentPreviewConsentRemainingV1(grant, 4)).toBe(0);
    expect(agentSegmentPreviewConsentRemainingV1(grant, 99)).toBe(0);
    expect(agentSegmentPreviewConsentRemainingV1(null, 0)).toBe(0);
  });
});

describe('agent brief attachment consent additions', () => {
  it('adds a separate, enumerated local-reference disclosure', () => {
    expect(
      agentBriefAttachmentDisclosureV1({
        attachmentCount: 1,
        imageAttachmentCounts: {
          activeDocument: 0,
          fileDrop: 1,
          libraryThumbnail: 0,
        },
        insertedDescriptionCount: 1,
        preparedPreview: true,
        recipientLabel: 'OpenAI',
      }),
    ).toContain(
      '1 local description currently in your goal is sent to OpenAI as part of your goal text',
    );
  });
});
