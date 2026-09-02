import { describe, expect, it } from 'vitest';

import {
  agentTrustPolicyAvailabilityV1,
  changeAgentTrustPolicyV1,
  evaluateAgentProposalReviewV1,
  hasActiveSessionAllowlistGrantV1,
  procedureMilestoneEligibilityV1,
} from './agentTrustPolicy';
import {
  AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS,
  createAgentOperationAllowlistV1,
  expireAgentOperationAllowlistV1,
  grantAgentOperationClassV1,
  revokeAgentOperationClassV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
import { digestAgentProcedureReviewPlanV3 } from '@/lib/automation/procedure/agentProcedureExecutionContractV3';

const digest = (character: string) => character.repeat(64);

async function milestoneEvidence() {
  const planWithoutDigest = {
    version: 'agent-procedure-review-plan-v3' as const,
    sourceDigest: digest('a'),
    executionDigest: digest('b'),
    bindingDigest: digest('c'),
    profileId: 'procedure-m' as const,
    reviewPolicy: 'human-approved-checked-local-milestones' as const,
    maxUncheckedMutations: 4,
    checkedLocalInvariantKinds: ['opacity'] as const,
    invariantKinds: ['revision-pair'] as const,
    milestones: [{ nodeId: 'tone', label: 'Review tone', maxUncheckedMutations: 4 }] as const,
    humanApproved: false as const,
  };
  return {
    audit: {
      sourceDigest: planWithoutDigest.sourceDigest,
      executionDigest: planWithoutDigest.executionDigest,
      worstCaseMutations: 4,
      worstCaseReviews: 2,
      reviewPolicy: 'human-approved-checked-local-milestones',
      execution: 'local-only',
      providerContacted: false,
      durability: 'in-tab-only',
    },
    reviewPlan: {
      ...planWithoutDigest,
      planDigest: await digestAgentProcedureReviewPlanV3(planWithoutDigest),
    },
  };
}

describe('Agent Run trust policy', () => {
  it('maps review every change to Interactive S without any schedule', async () => {
    await expect(agentTrustPolicyAvailabilityV1('review-every-change')).resolves.toMatchObject({
      available: true,
      policy: { profileId: 'interactive-s', mode: 'review-every-change' },
    });
  });

  it('admits milestones only for an exact local Procedure M schedule', async () => {
    const evidence = await milestoneEvidence();
    await expect(procedureMilestoneEligibilityV1(undefined)).resolves.toBe(false);
    await expect(procedureMilestoneEligibilityV1(evidence)).resolves.toBe(true);
    await expect(agentTrustPolicyAvailabilityV1('review-at-milestones', evidence)).resolves.toMatchObject({
      available: true,
      policy: { profileId: 'procedure-m' },
    });
    await expect(agentTrustPolicyAvailabilityV1('review-at-milestones', {
      ...evidence,
      audit: { ...evidence.audit, executionDigest: digest('d') },
    })).resolves.toMatchObject({ available: false, code: 'milestone-schedule-required' });
  });

  it('never makes the destructive-only tier available', async () => {
    await expect(agentTrustPolicyAvailabilityV1('review-destructive-only', await milestoneEvidence())).resolves.toMatchObject({
      available: false,
      code: 'destructive-tier-unavailable',
      reason: expect.stringContaining('exact local review'),
    });
  });

  it('makes a policy change explicitly invalidate previews, consent, and grants without authority', async () => {
    const change = await changeAgentTrustPolicyV1('review-every-change', 'review-at-milestones', await milestoneEvidence());
    expect(change).toMatchObject({
      invalidates: { preview: true, consent: true, unconsumedGrants: true },
      authorityGranted: false,
    });
    expect(Object.keys(change)).not.toContain('permit');
  });
});

const clockAt = (nowMs: number) => ({ nowMs: () => nowMs });
const scopeAt = (nowMs: number, documentId = 'doc-1', runId = 'run-1') => ({ documentId, runId, nowMs });

function allowlistWith(operationClass: string, nowMs = 1_000) {
  const result = grantAgentOperationClassV1(
    createAgentOperationAllowlistV1('doc-1', 'run-1'),
    operationClass,
    clockAt(nowMs),
  );
  if (!result.granted) throw new Error('expected an allowlistable class');
  return result.state;
}

describe('ADR 0010 session-allowlist availability', () => {
  it('makes review-at-milestones available through an active allowlist grant while staying Interactive S', async () => {
    const evidence = { state: allowlistWith('non-destructive-effects'), scope: scopeAt(1_001) };
    expect(hasActiveSessionAllowlistGrantV1(evidence)).toBe(true);
    await expect(agentTrustPolicyAvailabilityV1('review-at-milestones', undefined, evidence)).resolves.toMatchObject({
      available: true,
      policy: { profileId: 'interactive-s', mode: 'review-at-milestones' },
    });
  });

  it('stays unavailable with an empty, revoked, or expired allowlist', async () => {
    const empty = { state: createAgentOperationAllowlistV1('doc-1', 'run-1'), scope: scopeAt(1_001) };
    const revoked = {
      state: revokeAgentOperationClassV1(allowlistWith('non-destructive-effects'), 'non-destructive-effects'),
      scope: scopeAt(1_001),
    };
    const expired = {
      state: allowlistWith('non-destructive-effects'),
      scope: scopeAt(1_000 + AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS),
    };
    for (const evidence of [undefined, empty, revoked, expired]) {
      expect(hasActiveSessionAllowlistGrantV1(evidence)).toBe(false);
      await expect(agentTrustPolicyAvailabilityV1('review-at-milestones', undefined, evidence)).resolves.toMatchObject({
        available: false,
        code: 'milestone-schedule-required',
      });
    }
  });

  it('never makes the destructive-only tier available even with every grant active', async () => {
    let state = allowlistWith('non-destructive-effects');
    const layer = grantAgentOperationClassV1(state, 'layer-properties', clockAt(1_000));
    if (layer.granted) state = layer.state;
    await expect(agentTrustPolicyAvailabilityV1('review-destructive-only', await milestoneEvidence(), {
      state,
      scope: scopeAt(1_001),
    })).resolves.toMatchObject({ available: false, code: 'destructive-tier-unavailable' });
  });
});

describe('ADR 0010 proposal review evaluation', () => {
  it('defers only an allowlisted non-destructive class at the milestone dial position', () => {
    const state = allowlistWith('non-destructive-effects');
    expect(evaluateAgentProposalReviewV1('non-destructive-effects', state, 'review-at-milestones', scopeAt(1_001)))
      .toBe('defer-to-milestone');
    // The other allowlistable class has no grant yet: review now.
    expect(evaluateAgentProposalReviewV1('layer-properties', state, 'review-at-milestones', scopeAt(1_001)))
      .toBe('review-now');
  });

  it('reviews now at every other dial position regardless of grants', () => {
    const state = allowlistWith('non-destructive-effects');
    expect(evaluateAgentProposalReviewV1('non-destructive-effects', state, 'review-every-change', scopeAt(1_001)))
      .toBe('review-now');
    expect(evaluateAgentProposalReviewV1('non-destructive-effects', state, 'review-destructive-only', scopeAt(1_001)))
      .toBe('review-now');
  });

  it('always reviews destructive, selection, spatial, export, and cross-document classes now', () => {
    const state = allowlistWith('non-destructive-effects');
    for (const reviewEveryChange of [
      'crop-and-pixel-transform',
      'raster-layer-flip',
      'canvas-size',
      'selection-algebra',
      'layer-transform',
      'layer-stack',
      'masks-and-merge',
      'reviewed-bounded-export',
      'reviewed-cross-document-copy',
      'paint-and-fill',
      'open-save',
    ]) {
      expect(evaluateAgentProposalReviewV1(reviewEveryChange, state, 'review-at-milestones', scopeAt(1_001)))
        .toBe('review-now');
    }
  });

  it('fails closed for unknown classes, expiry, and scope mismatches', () => {
    const state = allowlistWith('non-destructive-effects');
    expect(evaluateAgentProposalReviewV1('not-a-class', state, 'review-at-milestones', scopeAt(1_001)))
      .toBe('review-now');
    expect(evaluateAgentProposalReviewV1(undefined, state, 'review-at-milestones', scopeAt(1_001)))
      .toBe('review-now');
    expect(evaluateAgentProposalReviewV1(
      'non-destructive-effects',
      state,
      'review-at-milestones',
      scopeAt(1_000 + AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS),
    )).toBe('review-now');
    expect(evaluateAgentProposalReviewV1('non-destructive-effects', state, 'review-at-milestones', scopeAt(1_001, 'doc-2')))
      .toBe('review-now');
    expect(evaluateAgentProposalReviewV1('non-destructive-effects', null, 'review-at-milestones', scopeAt(1_001)))
      .toBe('review-now');
    const revoked = expireAgentOperationAllowlistV1(state, 'revoked-all');
    expect(evaluateAgentProposalReviewV1('non-destructive-effects', revoked, 'review-at-milestones', scopeAt(1_001)))
      .toBe('review-now');
  });
});
