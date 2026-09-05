import { describe, expect, it } from 'vitest';

import {
  AGENT_SPECULATIVE_RENDER_BUDGET_MS_V1,
  AGENT_SPECULATIVE_RENDER_MAX_SOURCE_PIXELS_V1,
} from '@/lib/automation/agent/ghost/agentSpeculativeRenderLimits';
import type { ProposalStrengthVariantV2 } from '@/automationRuntime/proposalPreviewCoordinator';
import type { AgentPlanStepV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { AgentRunPlanStateV1 } from '@/lib/automation/agent/run/agentRunPlan';
import type { DisplayedTransientFrameV1 } from '@/ui/canvas/agent/agentDisplayedTransientFrameInspection';
import type { Document } from '@/model/Document';

import {
  agentProposalStrengthIdentityIsCurrentV1,
  agentProposalStrengthReleaseAuthorityV1,
  agentProposalStrengthSettleAdmissibleV1,
  agentProposalStrengthSourceAdmissibleV1,
  beginAgentProposalStrengthSessionV1,
  beginAgentProposalStrengthSettleV1,
  cancelAgentProposalStrengthSessionV1,
  markAgentProposalStrengthUnavailableV1,
  requestAgentProposalStrengthV1,
  settleAgentProposalStrengthFrameV1,
  type AgentProposalStrengthPlanCaptureV1,
  type AgentProposalStrengthPlanSeatV1,
  type AgentProposalStrengthReviewIdentityV1,
} from './agentProposalStrengthSession';

const DOCUMENT = Object.freeze({ id: 'doc-1', revision: 7, width: 1_600, height: 1_000 }) as unknown as Document;
const REVIEW = Object.freeze({ actionId: 'action-1' });
const STEP = Object.freeze({ tool: 'add_adjustment' }) as unknown as AgentPlanStepV1;
const PLAN_BEFORE = Object.freeze({ cursor: 0, status: 'approved' }) as unknown as AgentRunPlanStateV1;
const PLAN_AFTER = Object.freeze({ cursor: 1, status: 'approved' }) as unknown as AgentRunPlanStateV1;

const PLAN: AgentProposalStrengthPlanCaptureV1 = Object.freeze({
  planBefore: PLAN_BEFORE,
  planAfter: PLAN_AFTER,
  step: STEP,
  cursorBefore: 0,
  cursorAfter: 1,
});

function identity(
  overrides: Partial<AgentProposalStrengthReviewIdentityV1> = {},
): AgentProposalStrengthReviewIdentityV1 {
  return Object.freeze({
    review: REVIEW,
    runSource: 'local-planner',
    runId: 'run-1',
    actionId: 'action-1',
    documentId: 'doc-1',
    document: DOCUMENT,
    revision: 7,
    generation: 3,
    sourceProposalFingerprint: 'a'.repeat(64),
    operationClass: 'non-destructive-effects',
    slotOwnerToken: 'canvas-reply:run-1:action-1:doc-1:7',
    plan: PLAN,
    planSeat: null,
    ...overrides,
  });
}

function live(overrides: Partial<Parameters<typeof agentProposalStrengthIdentityIsCurrentV1>[1] & object> = {}) {
  return {
    review: REVIEW as object | null,
    runSource: 'local-planner',
    runId: 'run-1',
    actionId: 'action-1',
    document: DOCUMENT as Document | null,
    generation: 3,
    plan: PLAN as AgentProposalStrengthPlanCaptureV1 | null,
    planSeat: null as AgentProposalStrengthPlanSeatV1 | null,
    ...overrides,
  };
}

function variant(strengthPermille: number): ProposalStrengthVariantV2 {
  return Object.freeze({
    strengthPermille,
    family: 'add-adjustment' as const,
    exactValues: Object.freeze([]),
    fingerprint: 'b'.repeat(64),
    proposal: Object.freeze({}),
    request: Object.freeze({}),
    atNeutralBaseline: strengthPermille === 0,
  }) as unknown as ProposalStrengthVariantV2;
}

function frame(): DisplayedTransientFrameV1 {
  return Object.freeze({
    lease: Object.freeze({}),
    ownerToken: 'canvas-reply:run-1:action-1:doc-1:7',
    leaseToken: 'lease-1',
    frameSequence: 1,
    documentId: 'doc-1',
    sourceRevision: 7,
    transientRenderRevision: -12,
  });
}

describe('review identity', () => {
  it('accepts the exact live review, document, and plan transition', () => {
    expect(agentProposalStrengthIdentityIsCurrentV1(identity(), live())).toBe(true);
  });

  it('refuses an ABA review or document carrying the same ids', () => {
    const aba = Object.freeze({ actionId: 'action-1' });
    expect(agentProposalStrengthIdentityIsCurrentV1(identity(), live({ review: aba }))).toBe(false);
    const abaDocument = Object.freeze({ id: 'doc-1', revision: 7, width: 1_600, height: 1_000 }) as unknown as Document;
    expect(agentProposalStrengthIdentityIsCurrentV1(identity(), live({ document: abaDocument }))).toBe(false);
  });

  it('refuses run, action, revision, and generation drift', () => {
    expect(agentProposalStrengthIdentityIsCurrentV1(identity(), live({ runId: 'run-2' }))).toBe(false);
    expect(agentProposalStrengthIdentityIsCurrentV1(identity(), live({ actionId: 'action-2' }))).toBe(false);
    expect(agentProposalStrengthIdentityIsCurrentV1(identity(), live({ generation: 4 }))).toBe(false);
    expect(agentProposalStrengthIdentityIsCurrentV1(identity({ revision: 8 }), live())).toBe(false);
  });

  it('refuses any run source but the local planner, on both sides', () => {
    expect(agentProposalStrengthIdentityIsCurrentV1(identity({ runSource: 'gemini' }), live({ runSource: 'gemini' })))
      .toBe(false);
    expect(agentProposalStrengthIdentityIsCurrentV1(identity(), live({ runSource: 'gemini' }))).toBe(false);
  });

  it('refuses a replaced plan object, step, or cursor transition', () => {
    const replacedPlan = Object.freeze({ ...PLAN, planAfter: Object.freeze({ cursor: 1 }) as unknown as AgentRunPlanStateV1 });
    expect(agentProposalStrengthIdentityIsCurrentV1(identity(), live({ plan: replacedPlan }))).toBe(false);
    const replacedStep = Object.freeze({ ...PLAN, step: Object.freeze({ tool: 'add_adjustment' }) as unknown as AgentPlanStepV1 });
    expect(agentProposalStrengthIdentityIsCurrentV1(identity(), live({ plan: replacedStep }))).toBe(false);
    expect(agentProposalStrengthIdentityIsCurrentV1(identity(), live({ plan: null }))).toBe(false);
    expect(agentProposalStrengthIdentityIsCurrentV1(identity({ plan: null }), live())).toBe(false);
    expect(agentProposalStrengthIdentityIsCurrentV1(identity({ plan: null }), live({ plan: null }))).toBe(true);
  });

  it('refuses a replaced plan CARD object, step, or index on the plan seat', () => {
    // CR3c. Same discipline as the approved-step seat: object identity, so a
    // card rebuilt from equal wire steps is a different plan and different
    // pixels. The two seats are also mutually exclusive — a rail claiming both
    // would be claiming two authorities for one release.
    const seat = Object.freeze({
      planProposed: Object.freeze({ status: 'proposed', cursor: 0 }) as unknown as AgentRunPlanStateV1,
      step: STEP,
      stepIndex: 1,
    });
    const seated = identity({ plan: null, planSeat: seat });
    expect(agentProposalStrengthIdentityIsCurrentV1(seated, live({ plan: null, planSeat: seat }))).toBe(true);
    expect(agentProposalStrengthIdentityIsCurrentV1(seated, live({ plan: null, planSeat: null }))).toBe(false);
    expect(agentProposalStrengthIdentityIsCurrentV1(identity({ plan: null }), live({ plan: null, planSeat: seat }))).toBe(false);
    expect(agentProposalStrengthIdentityIsCurrentV1(seated, live({
      plan: null,
      planSeat: Object.freeze({ ...seat, planProposed: Object.freeze({ status: 'proposed', cursor: 0 }) as unknown as AgentRunPlanStateV1 }),
    }))).toBe(false);
    expect(agentProposalStrengthIdentityIsCurrentV1(seated, live({
      plan: null,
      planSeat: Object.freeze({ ...seat, step: Object.freeze({ tool: 'add_adjustment' }) as unknown as AgentPlanStepV1 }),
    }))).toBe(false);
    expect(agentProposalStrengthIdentityIsCurrentV1(seated, live({
      plan: null,
      planSeat: Object.freeze({ ...seat, stepIndex: 0 }),
    }))).toBe(false);
  });

  it('refuses a missing identity or a missing live snapshot', () => {
    expect(agentProposalStrengthIdentityIsCurrentV1(null, live())).toBe(false);
    expect(agentProposalStrengthIdentityIsCurrentV1(identity(), null)).toBe(false);
  });
});

/**
 * CR3d / ADR 0069 — the three-way authority answer, and the seat that keeps it
 * keyless.
 */
describe('the release authority for one identity', () => {
  const SEAT: AgentProposalStrengthPlanSeatV1 = Object.freeze({
    planProposed: PLAN_BEFORE,
    step: STEP,
    stepIndex: 0,
  });

  it('names the approved plan step when one was captured', () => {
    expect(agentProposalStrengthReleaseAuthorityV1(identity())).toEqual({
      kind: 'approved-plan-step',
      planBefore: PLAN_BEFORE,
      planAfter: PLAN_AFTER,
      step: STEP,
      cursorBefore: 0,
      cursorAfter: 1,
    });
  });

  it('names the plan card seat when the handle is bound to a proposed step', () => {
    expect(agentProposalStrengthReleaseAuthorityV1(identity({ plan: null, planSeat: SEAT })))
      .toEqual({ kind: 'proposed-plan-step', planProposed: PLAN_BEFORE, step: STEP, stepIndex: 0 });
  });

  it('names ADR 0069s unplanned member for a keyless proposal review with no plan at all', () => {
    expect(agentProposalStrengthReleaseAuthorityV1(identity({ plan: null, planSeat: null })))
      .toEqual({ kind: 'unplanned-keyless' });
  });

  it('refuses every seat but the keyless planner, and never infers one', () => {
    // ADR 0069 is keyless-only. A provider seat, a browser provider, and a
    // source this module has never heard of all answer `null`, which is what
    // leaves the rail on its authority-pending copy.
    for (const runSource of ['gemini', 'openai-browser', 'gemini-browser', 'auto', ''] as const) {
      expect(
        agentProposalStrengthReleaseAuthorityV1(identity({ plan: null, planSeat: null, runSource })),
        runSource,
      ).toBeNull();
    }
  });

  it('returns exactly one authority, and prefers the step the run loop can still prove', () => {
    const both = identity({ planSeat: SEAT });
    expect(agentProposalStrengthReleaseAuthorityV1(both)).toMatchObject({ kind: 'approved-plan-step' });
  });
});

describe('session transitions', () => {
  it('opens at the supplied starting position without displaying anything', () => {
    const session = beginAgentProposalStrengthSessionV1(identity(), 1_000);
    expect(session).toMatchObject({ state: 'preparing', desiredPermille: 1_000, sequence: 1 });
  });

  it('coalesces a fast drag to the newest value rather than queueing frames', () => {
    let session = beginAgentProposalStrengthSessionV1(identity(), 1_000);
    session = requestAgentProposalStrengthV1(session, 1_200);
    session = requestAgentProposalStrengthV1(session, 1_450);
    session = requestAgentProposalStrengthV1(session, 1_700);
    expect(session).toMatchObject({ state: 'preparing', desiredPermille: 1_700, sequence: 4 });
  });

  it('admits a frame only for the current sequence and the current desired value', () => {
    let session = beginAgentProposalStrengthSessionV1(identity(), 1_000);
    session = requestAgentProposalStrengthV1(session, 1_700);
    const current = session.state === 'preparing' ? session.sequence : -1;

    // A derivation that resolves behind the newest request is discarded: it
    // would paint pixels the operator has already dragged past.
    const stale = settleAgentProposalStrengthFrameV1(session, {
      sequence: current - 1,
      displayed: variant(1_000),
      frame: frame(),
    });
    expect(stale.state).toBe('preparing');

    // Right sequence, wrong value — a coalescing bug, refused the same way.
    const mismatched = settleAgentProposalStrengthFrameV1(session, {
      sequence: current,
      displayed: variant(1_000),
      frame: frame(),
    });
    expect(mismatched.state).toBe('preparing');

    const settled = settleAgentProposalStrengthFrameV1(session, {
      sequence: current,
      displayed: variant(1_700),
      frame: frame(),
    });
    expect(settled).toMatchObject({ state: 'active', desiredPermille: 1_700 });
  });

  it('settles from a preparing or an active session, and from nothing else', () => {
    // A pointerup between the captured value and its displayed frame is the
    // normal case, not an error: settling re-derives and re-displays before it
    // can approve, so the state name is not what protects the operator.
    const preparing = beginAgentProposalStrengthSessionV1(identity(), 1_000);
    expect(beginAgentProposalStrengthSettleV1(preparing)).toMatchObject({
      state: 'settling',
      desiredPermille: 1_000,
    });
    const active = settleAgentProposalStrengthFrameV1(preparing, {
      sequence: 1,
      displayed: variant(1_000),
      frame: frame(),
    });
    expect(beginAgentProposalStrengthSettleV1(active)).toMatchObject({ state: 'settling', desiredPermille: 1_000 });
    expect(beginAgentProposalStrengthSettleV1({ state: 'idle' }).state).toBe('idle');
    const withdrawn = markAgentProposalStrengthUnavailableV1(active, 'settle-too-slow');
    expect(beginAgentProposalStrengthSettleV1(withdrawn)).toBe(withdrawn);
  });

  it('freezes a settling value against a late pointer event', () => {
    const active = settleAgentProposalStrengthFrameV1(
      beginAgentProposalStrengthSessionV1(identity(), 1_000),
      { sequence: 1, displayed: variant(1_000), frame: frame() },
    );
    const settling = beginAgentProposalStrengthSettleV1(active);
    expect(requestAgentProposalStrengthV1(settling, 1_900)).toBe(settling);
  });

  it('keeps the identity when it becomes unavailable, and drops everything on cancel', () => {
    const active = settleAgentProposalStrengthFrameV1(
      beginAgentProposalStrengthSessionV1(identity(), 1_000),
      { sequence: 1, displayed: variant(1_000), frame: frame() },
    );
    const withdrawn = markAgentProposalStrengthUnavailableV1(active, 'settle-too-slow');
    expect(withdrawn).toMatchObject({ state: 'unavailable', reason: 'settle-too-slow' });
    // A withdrawn session is terminal: the fixed fallback owns the surface now.
    expect(requestAgentProposalStrengthV1(withdrawn, 1_500)).toBe(withdrawn);
    expect(markAgentProposalStrengthUnavailableV1({ state: 'idle' }, 'frame-lost')).toEqual({ state: 'idle' });
    expect(cancelAgentProposalStrengthSessionV1()).toEqual({ state: 'idle' });
  });
});

describe('the device fuse', () => {
  it('keeps exactly 24 MP and exactly 4,000 ms eligible', () => {
    expect(agentProposalStrengthSourceAdmissibleV1({ width: 6_000, height: 4_000 })).toBe(true);
    expect(AGENT_SPECULATIVE_RENDER_MAX_SOURCE_PIXELS_V1).toBe(24_000_000);
    expect(agentProposalStrengthSettleAdmissibleV1(AGENT_SPECULATIVE_RENDER_BUDGET_MS_V1)).toBe(true);
  });

  it('withdraws one pixel and one millisecond over', () => {
    expect(agentProposalStrengthSourceAdmissibleV1({ width: 6_001, height: 4_000 })).toBe(false);
    expect(agentProposalStrengthSettleAdmissibleV1(AGENT_SPECULATIVE_RENDER_BUDGET_MS_V1 + 1)).toBe(false);
  });

  it('treats an unmeasurable source or settle as the worst case', () => {
    expect(agentProposalStrengthSourceAdmissibleV1(null)).toBe(false);
    expect(agentProposalStrengthSourceAdmissibleV1({ width: Number.NaN, height: 10 })).toBe(false);
    expect(agentProposalStrengthSettleAdmissibleV1(Number.NaN)).toBe(false);
    expect(agentProposalStrengthSettleAdmissibleV1(-1)).toBe(false);
  });
});
