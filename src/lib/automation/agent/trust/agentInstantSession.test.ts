import { describe, expect, it } from 'vitest';

import {
  AGENT_INSTANT_ADMISSION_REFUSAL_CODES_V1,
  AGENT_INSTANT_MAX_UNREVIEWED_MUTATIONS_V1,
  AGENT_INSTANT_SESSION_VERSION,
  admitsAgentInstantWindowV1,
  advanceAgentInstantGrantGenerationV1,
  advanceAgentInstantGrantPlanFenceV1,
  agentInstantGrantAdmitsMutationV1,
  agentInstantGrantAdmitsReadV1,
  agentInstantWindowExhaustedV1,
  revokeAgentInstantGrantV1,
  spendAgentInstantWindowSlotV1,
  type AgentInstantAdmissionInputV1,
  type AgentInstantSessionGrantV1,
} from './agentInstantSession';
import {
  AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
import {
  createDefaultAgentOperationPolicyV1,
  setAgentOperationPolicyClassV1,
  unreadableAgentOperationPolicyResolutionV1,
  type AgentOperationPolicyResolutionV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import {
  AGENT_RUN_RESTORE_POINT_VERSION,
  type AgentRunRestorePointV1,
} from '@/lib/automation/agent/run/agentRunRestorePoint';
import type { TransientComparisonCheckpointHandleV1 } from '@/lib/effect/effectComparison';

const RESTORE_POINT: AgentRunRestorePointV1 = Object.freeze({
  version: AGENT_RUN_RESTORE_POINT_VERSION,
  projectId: 'library-project-1',
  refId: 'library-doc-ref-1',
  tileDocumentId: 'tile-1',
  capturedAt: 1_700_000_000_000,
  revisionAtCapture: 7,
  fidelity: 'editable',
});

const HANDLE = 'transient-checkpoint:nonce-1' as TransientComparisonCheckpointHandleV1;

function readyPolicy(): AgentOperationPolicyResolutionV1 {
  return Object.freeze({
    status: 'ready' as const,
    origin: 'stored' as const,
    policy: createDefaultAgentOperationPolicyV1(),
  });
}

/**
 * A fully eligible admission. Every named case below changes exactly ONE
 * conjunct, so a refusal proves that arm rather than a lucky combination.
 */
function eligibleInput(
  overrides: Partial<AgentInstantAdmissionInputV1> = {},
): AgentInstantAdmissionInputV1 {
  return {
    version: AGENT_INSTANT_SESSION_VERSION,
    runSource: 'local-planner',
    providerTransportsPresent: false,
    policyRead: readyPolicy(),
    restoreProof: { status: 'minted', restorePoint: RESTORE_POINT },
    fence: {
      documentId: 'doc-1',
      documentGeneration: 3,
      revision: 7,
      admissionEpoch: 1,
    },
    planDigest: 'plan-digest-1',
    comparisonProof: { status: 'captured', handle: HANDLE },
    parentSessionId: 'parent-1',
    childRunId: 'child-1',
    windowIndex: 0,
    ...overrides,
  };
}

function eligibleGrant(): AgentInstantSessionGrantV1 {
  const result = admitsAgentInstantWindowV1(eligibleInput());
  if (!result.eligible) throw new Error('fixture must be eligible: ' + result.reason);
  return result.grant;
}

describe('admitsAgentInstantWindowV1', () => {
  it('admits an exact keyless window with a minted restore and a captured checkpoint', () => {
    const result = admitsAgentInstantWindowV1(eligibleInput());
    expect(result.eligible).toBe(true);
    if (!result.eligible) return;
    expect(result.grant.allowedClasses).toEqual(AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1);
    expect(result.grant.remainingUnreviewedMutations).toBe(
      AGENT_INSTANT_MAX_UNREVIEWED_MUTATIONS_V1,
    );
    expect(result.grant.restorePoint).toBe(RESTORE_POINT);
    expect(result.grant.comparisonHandle).toBe(HANDLE);
    expect(result.grant.durability).toBe('in-memory-session-only');
    expect(result.grant.authorityGranted).toBe(false);
    expect(Object.isFrozen(result.grant)).toBe(true);
  });

  it('caps the window at the protocol mutation budget and never at a second number', () => {
    expect(AGENT_INSTANT_MAX_UNREVIEWED_MUTATIONS_V1).toBe(4);
  });

  it('admits only the five ADR 0010/0021 plan-scoped classes', () => {
    const result = admitsAgentInstantWindowV1(eligibleInput());
    if (!result.eligible) throw new Error('expected eligible');
    expect([...result.grant.allowedClasses].sort()).toEqual(
      [
        'layer-mask-authoring',
        'layer-properties',
        'non-destructive-effects',
        'selection-algebra',
        'text-creation',
      ].sort(),
    );
  });

  // § 11's first named case. The mutation script's arm 1 inverts the source
  // comparison; with every other conjunct satisfied, this is what goes red.
  it('refuses Gemini even with a minted restore', () => {
    const result = admitsAgentInstantWindowV1(
      eligibleInput({ runSource: 'gemini', providerTransportsPresent: false }),
    );
    expect(result).toEqual({ eligible: false, reason: 'source-not-local' });
  });

  it('refuses a browser-provider source even with a minted restore', () => {
    const result = admitsAgentInstantWindowV1(
      eligibleInput({ runSource: 'gemini-browser', providerTransportsPresent: false }),
    );
    expect(result).toEqual({ eligible: false, reason: 'source-not-local' });
  });

  it('refuses a local source that still carries a provider transport', () => {
    const result = admitsAgentInstantWindowV1(
      eligibleInput({ providerTransportsPresent: true }),
    );
    expect(result).toEqual({ eligible: false, reason: 'provider-transport-present' });
  });

  // § 11's second named case. Arm 2 of the mutation script inverts the restore
  // comparison; this input is otherwise fully eligible, so the mutant admits.
  it('refuses a refused restore even for exact local-planner', () => {
    const result = admitsAgentInstantWindowV1(
      eligibleInput({
        restoreProof: { status: 'refused', reason: 'version-slots-full' },
      }),
    );
    expect(result).toEqual({ eligible: false, reason: 'version-slots-full' });
  });

  it('carries every restore refusal code straight through to the operator', () => {
    for (const reason of [
      'document-not-in-library',
      'document-source-not-snapshot',
      'version-slots-full',
      'snapshot-capacity-unavailable',
      'capture-failed',
      'library-write-refused',
    ] as const) {
      const result = admitsAgentInstantWindowV1(
        eligibleInput({ restoreProof: { status: 'refused', reason } }),
      );
      expect(result).toEqual({ eligible: false, reason });
    }
  });

  // § 11's third named case, acceptance 10.1.21.
  it('refuses a persisted ask on any admissible class', () => {
    for (const operationClass of AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1) {
      const edit = setAgentOperationPolicyClassV1(
        createDefaultAgentOperationPolicyV1(),
        operationClass,
        'ask',
      );
      if (!edit.ok) throw new Error('policy edit must succeed');
      const result = admitsAgentInstantWindowV1(
        eligibleInput({
          policyRead: { status: 'ready', origin: 'stored', policy: edit.policy },
        }),
      );
      expect(result).toEqual({
        eligible: false,
        reason: 'persisted-ask-not-overridable',
      });
      // The stored row is untouched: admission reads, it never writes.
      expect(edit.policy.classes[operationClass]).toBe('ask');
    }
  });

  it('refuses a persisted block on any admissible class', () => {
    for (const operationClass of AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1) {
      const edit = setAgentOperationPolicyClassV1(
        createDefaultAgentOperationPolicyV1(),
        operationClass,
        'block',
      );
      if (!edit.ok) throw new Error('policy edit must succeed');
      const result = admitsAgentInstantWindowV1(
        eligibleInput({
          policyRead: { status: 'ready', origin: 'stored', policy: edit.policy },
        }),
      );
      expect(result).toEqual({ eligible: false, reason: 'policy-blocked' });
    }
  });

  it('ignores a stored ask on a class Instant never admits', () => {
    const edit = setAgentOperationPolicyClassV1(
      createDefaultAgentOperationPolicyV1(),
      'reviewed-bounded-export',
      'ask',
    );
    if (!edit.ok) throw new Error('policy edit must succeed');
    const result = admitsAgentInstantWindowV1(
      eligibleInput({
        policyRead: { status: 'ready', origin: 'stored', policy: edit.policy },
      }),
    );
    expect(result.eligible).toBe(true);
  });

  it('fails closed on an unreadable policy', () => {
    const result = admitsAgentInstantWindowV1(
      eligibleInput({
        policyRead: unreadableAgentOperationPolicyResolutionV1('policy-storage-unavailable'),
      }),
    );
    expect(result).toEqual({ eligible: false, reason: 'policy-unreadable' });
  });

  it('treats an unloaded policy as the catalog baseline', () => {
    expect(admitsAgentInstantWindowV1(eligibleInput({ policyRead: null })).eligible).toBe(true);
  });

  it('refuses when the comparison checkpoint could not be captured', () => {
    const result = admitsAgentInstantWindowV1(
      eligibleInput({ comparisonProof: { status: 'refused' } }),
    );
    expect(result).toEqual({ eligible: false, reason: 'comparison-checkpoint-refused' });
  });

  it('refuses a malformed fence as drift rather than admitting it', () => {
    for (const fence of [
      { documentId: '', documentGeneration: 3, revision: 7, admissionEpoch: 1 },
      { documentId: 'doc-1', documentGeneration: -1, revision: 7, admissionEpoch: 1 },
      { documentId: 'doc-1', documentGeneration: 3, revision: 1.5, admissionEpoch: 1 },
      { documentId: 'doc-1', documentGeneration: 3, revision: 7, admissionEpoch: Number.NaN },
    ]) {
      expect(admitsAgentInstantWindowV1(eligibleInput({ fence }))).toEqual({
        eligible: false,
        reason: 'document-drifted',
      });
    }
    expect(admitsAgentInstantWindowV1(eligibleInput({ planDigest: '' }))).toEqual({
      eligible: false,
      reason: 'document-drifted',
    });
  });

  it('exposes every refusal code it can return', () => {
    expect(new Set(AGENT_INSTANT_ADMISSION_REFUSAL_CODES_V1).size).toBe(
      AGENT_INSTANT_ADMISSION_REFUSAL_CODES_V1.length,
    );
    expect(AGENT_INSTANT_ADMISSION_REFUSAL_CODES_V1).toHaveLength(13);
  });
});

describe('agentInstantGrantAdmitsMutationV1', () => {
  const probe = {
    operationClass: 'non-destructive-effects' as const,
    documentId: 'doc-1',
    documentGeneration: 3,
    planDigest: 'plan-digest-1',
    childRunId: 'child-1',
    admissionEpoch: 1,
  };

  it('admits an in-fence proposal of an admitted class', () => {
    expect(agentInstantGrantAdmitsMutationV1(eligibleGrant(), probe)).toBe(true);
  });

  it('refuses with no grant at all', () => {
    expect(agentInstantGrantAdmitsMutationV1(null, probe)).toBe(false);
  });

  it('refuses a class outside the five', () => {
    for (const operationClass of [
      'reviewed-bounded-export',
      'spatial-region-edit',
      'open-save',
      'nonsense',
      null,
    ]) {
      expect(
        agentInstantGrantAdmitsMutationV1(eligibleGrant(), { ...probe, operationClass }),
      ).toBe(false);
    }
  });

  it('refuses every kind of fence drift independently', () => {
    const grant = eligibleGrant();
    expect(agentInstantGrantAdmitsMutationV1(grant, { ...probe, documentId: 'doc-2' })).toBe(false);
    expect(agentInstantGrantAdmitsMutationV1(grant, { ...probe, documentGeneration: 4 })).toBe(false);
    expect(agentInstantGrantAdmitsMutationV1(grant, { ...probe, planDigest: 'other' })).toBe(false);
    expect(agentInstantGrantAdmitsMutationV1(grant, { ...probe, childRunId: 'child-2' })).toBe(false);
    expect(agentInstantGrantAdmitsMutationV1(grant, { ...probe, admissionEpoch: 2 })).toBe(false);
  });

  it('refuses once the window is spent, and a fifth spend cannot resurrect it', () => {
    let grant = eligibleGrant();
    for (let index = 0; index < AGENT_INSTANT_MAX_UNREVIEWED_MUTATIONS_V1; index += 1) {
      expect(agentInstantGrantAdmitsMutationV1(grant, probe)).toBe(true);
      grant = spendAgentInstantWindowSlotV1(grant);
    }
    expect(grant.remainingUnreviewedMutations).toBe(0);
    expect(agentInstantWindowExhaustedV1(grant)).toBe(true);
    expect(agentInstantGrantAdmitsMutationV1(grant, probe)).toBe(false);
    expect(spendAgentInstantWindowSlotV1(grant)).toBe(grant);
    expect(agentInstantGrantAdmitsMutationV1(spendAgentInstantWindowSlotV1(grant), probe)).toBe(false);
  });
});

describe('agentInstantGrantAdmitsReadV1', () => {
  const probe = {
    toolId: 'gimpshop.inspect_image',
    sideEffect: 'none' as const,
    listedByAcceptedPlan: true,
    documentId: 'doc-1',
    documentGeneration: 3,
    planDigest: 'plan-digest-1',
    childRunId: 'child-1',
    admissionEpoch: 1,
    policyBlocksRead: false,
  };

  it('auto-approves a closed inspect read listed by the accepted plan', () => {
    expect(agentInstantGrantAdmitsReadV1(eligibleGrant(), probe)).toBe(true);
    expect(
      agentInstantGrantAdmitsReadV1(eligibleGrant(), { ...probe, sideEffect: 'visual-inspection' }),
    ).toBe(true);
  });

  it('pauses a read the accepted plan does not list', () => {
    expect(
      agentInstantGrantAdmitsReadV1(eligibleGrant(), { ...probe, listedByAcceptedPlan: false }),
    ).toBe(false);
  });

  it('pauses a read with any other side effect, and one the policy blocks', () => {
    expect(agentInstantGrantAdmitsReadV1(eligibleGrant(), { ...probe, sideEffect: 'other' })).toBe(false);
    expect(agentInstantGrantAdmitsReadV1(eligibleGrant(), { ...probe, policyBlocksRead: true })).toBe(false);
  });

  it('pauses a read whose window has drifted', () => {
    expect(agentInstantGrantAdmitsReadV1(eligibleGrant(), { ...probe, admissionEpoch: 9 })).toBe(false);
    expect(agentInstantGrantAdmitsReadV1(null, probe)).toBe(false);
  });
});

describe('revokeAgentInstantGrantV1', () => {
  it('always lands on Ask', () => {
    expect(revokeAgentInstantGrantV1()).toBe('ask');
  });
});

/**
 * CR4-window § 11.23 — the two fences that make a window a window.
 *
 * Both transitions are re-arms of an existing fence rather than widenings, and
 * every refusal returns the grant UNCHANGED — which leaves the fence standing
 * and sends the next proposal to the ordinary review.
 */
describe('advanceAgentInstantGrantGenerationV1', () => {
  const mutationProbe = {
    operationClass: AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1[0],
    documentId: 'doc-1',
    documentGeneration: 3,
    planDigest: 'plan-digest-1',
    childRunId: 'child-1',
    admissionEpoch: 1,
  };

  it('is what makes the SECOND edit in a window admissible at all', () => {
    const grant = spendAgentInstantWindowSlotV1(eligibleGrant());
    // The first edit published generation 4. Without the advance the window
    // still fences on 3, so its own next proposal cannot match.
    expect(
      agentInstantGrantAdmitsMutationV1(grant, { ...mutationProbe, documentGeneration: 4 }),
    ).toBe(false);
    const advanced = advanceAgentInstantGrantGenerationV1(grant, {
      documentId: 'doc-1',
      markedGeneration: 4,
    });
    expect(advanced.documentGeneration).toBe(4);
    expect(
      agentInstantGrantAdmitsMutationV1(advanced, { ...mutationProbe, documentGeneration: 4 }),
    ).toBe(true);
  });

  it('advances nothing else: the slot count, the classes and the proof are the grant it was given', () => {
    const grant = spendAgentInstantWindowSlotV1(eligibleGrant());
    const advanced = advanceAgentInstantGrantGenerationV1(grant, {
      documentId: 'doc-1',
      markedGeneration: 4,
    });
    expect(advanced.remainingUnreviewedMutations).toBe(grant.remainingUnreviewedMutations);
    expect(advanced.allowedClasses).toBe(grant.allowedClasses);
    expect(advanced.restorePoint).toBe(grant.restorePoint);
    expect(advanced.comparisonHandle).toBe(grant.comparisonHandle);
    expect(advanced.planDigest).toBe(grant.planDigest);
    expect(advanced.childRunId).toBe(grant.childRunId);
    expect(advanced.admissionEpoch).toBe(grant.admissionEpoch);
    expect(advanced.authorityGranted).toBe(false);
    expect(Object.isFrozen(advanced)).toBe(true);
  });

  it('refuses a generation the mark did not produce', () => {
    const grant = eligibleGrant();
    // Another document's publication is not this window's edit.
    expect(
      advanceAgentInstantGrantGenerationV1(grant, { documentId: 'doc-2', markedGeneration: 4 }),
    ).toBe(grant);
    // A generation at or behind the fence is a replay, not a new publication.
    expect(
      advanceAgentInstantGrantGenerationV1(grant, { documentId: 'doc-1', markedGeneration: 3 }),
    ).toBe(grant);
    expect(
      advanceAgentInstantGrantGenerationV1(grant, { documentId: 'doc-1', markedGeneration: 2 }),
    ).toBe(grant);
    // And a value that is not a bounded index is not a generation.
    expect(
      advanceAgentInstantGrantGenerationV1(grant, { documentId: 'doc-1', markedGeneration: 4.5 }),
    ).toBe(grant);
    expect(
      advanceAgentInstantGrantGenerationV1(grant, {
        documentId: 'doc-1',
        markedGeneration: Number.NaN,
      }),
    ).toBe(grant);
  });

  it('leaves an unmarked generation change refusing, which is what still revokes', () => {
    // The hand-edit case: History moved to 4 and nothing marked it, so no
    // caller ever advances the fence and the probe stays refused.
    const grant = eligibleGrant();
    expect(
      agentInstantGrantAdmitsMutationV1(grant, { ...mutationProbe, documentGeneration: 4 }),
    ).toBe(false);
  });
});

describe('advanceAgentInstantGrantPlanFenceV1', () => {
  it('moves the goal fence onto the plan the operator accepted, once', () => {
    const grant = eligibleGrant();
    expect(grant.planFenceRebound).toBe(false);
    const rebound = advanceAgentInstantGrantPlanFenceV1(grant, {
      acceptedPlanDigest: 'plan:run-1:1700:live:goal text',
    });
    expect(rebound.planDigest).toBe('plan:run-1:1700:live:goal text');
    expect(rebound.planFenceRebound).toBe(true);
    // A second plan in the same window is a different thing to have approved.
    expect(
      advanceAgentInstantGrantPlanFenceV1(rebound, {
        acceptedPlanDigest: 'plan:run-1:1800:live:goal text',
      }),
    ).toBe(rebound);
  });

  it('refuses to re-fence a window that has already applied an edit', () => {
    const spent = spendAgentInstantWindowSlotV1(eligibleGrant());
    expect(
      advanceAgentInstantGrantPlanFenceV1(spent, { acceptedPlanDigest: 'plan:run-1:1700:live:x' }),
    ).toBe(spent);
  });

  it('refuses an empty, oversized, or unchanged digest', () => {
    const grant = eligibleGrant();
    expect(advanceAgentInstantGrantPlanFenceV1(grant, { acceptedPlanDigest: '' })).toBe(grant);
    expect(
      advanceAgentInstantGrantPlanFenceV1(grant, { acceptedPlanDigest: 'x'.repeat(257) }),
    ).toBe(grant);
    expect(
      advanceAgentInstantGrantPlanFenceV1(grant, { acceptedPlanDigest: grant.planDigest }),
    ).toBe(grant);
  });

  it('changes nothing but the fence it is named for', () => {
    const grant = eligibleGrant();
    const rebound = advanceAgentInstantGrantPlanFenceV1(grant, {
      acceptedPlanDigest: 'plan:run-1:1700:live:goal text',
    });
    expect(rebound.remainingUnreviewedMutations).toBe(grant.remainingUnreviewedMutations);
    expect(rebound.documentGeneration).toBe(grant.documentGeneration);
    expect(rebound.allowedClasses).toBe(grant.allowedClasses);
    expect(rebound.authorityGranted).toBe(false);
    expect(Object.isFrozen(rebound)).toBe(true);
  });
});
