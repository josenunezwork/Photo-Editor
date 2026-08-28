import { describe, expect, it } from 'vitest';

import { AGENT_RUN_PLAN_MAX_AGE_MS, type AgentRunPlanStateV1 } from '@/lib/automation/agent/agentRunPlan';
import {
  agentPlanPreviewConsentIsLiveV1,
  agentPreviewConsentPartsSentenceV1,
  grantAgentPlanPreviewConsentV1,
} from './agentPreviewConsent';
import { agentBriefAttachmentDisclosureV1 } from '../agentBrief/agentBriefAttachmentDisclosure';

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
