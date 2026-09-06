import { describe, expect, it } from 'vitest';

import {
  createAgentProjectLookGrantRegistryV1,
  createAgentProjectLookGrantV1,
  MAX_PROJECT_LOOK_GRANT_TARGETS,
  PROJECT_LOOK_GRANT_TTL_MS,
  type AgentProjectLookGrantRequestV1,
} from './agentProjectLookGrant';

const NOW = 1_724_800_000_000;

function request(overrides: Partial<AgentProjectLookGrantRequestV1> = {}): AgentProjectLookGrantRequestV1 {
  return {
    runId: 'run-1',
    runSource: 'local-planner',
    canaryKeepWitness: 'keep-witness-1',
    assignmentId: 'assignment-1',
    assignmentRecordDigest: 'assignment-digest',
    projectId: 'project-1',
    projectUpdatedAt: 1_000,
    orderedTargetIds: ['doc-a', 'doc-b', 'doc-c'],
    recipeDigest: 'abcdef0123456789',
    displayedCount: 3,
    ...overrides,
  };
}

function granted(overrides: Partial<AgentProjectLookGrantRequestV1> = {}) {
  const result = createAgentProjectLookGrantV1(request(overrides), NOW);
  if (result.status !== 'granted') throw new Error(`expected a grant, got ${result.reason}`);
  return result.grant;
}

describe('createAgentProjectLookGrantV1', () => {
  it('grants exactly the count the person read, bound to every witness', () => {
    const grant = granted();

    expect(grant.grantedCount).toBe(3);
    expect(grant.remainingCount).toBe(3);
    expect(grant.orderedTargetIds).toEqual(['doc-a', 'doc-b', 'doc-c']);
    expect(grant.expiresAt).toBe(NOW + PROJECT_LOOK_GRANT_TTL_MS);
    expect(grant.runSource).toBe('local-planner');
  });

  it('refuses a provider seat outright, whatever else is true', () => {
    for (const seat of ['gemini', 'hosted-proxy', 'byo-key', 'companion', '']) {
      expect(createAgentProjectLookGrantV1(request({ runSource: seat }), NOW))
        .toEqual({ status: 'refused', reason: 'provider-seat' });
    }
  });

  it('refuses when the button and the target list disagree about the count', () => {
    expect(createAgentProjectLookGrantV1(request({ displayedCount: 4 }), NOW))
      .toEqual({ status: 'refused', reason: 'count-mismatch' });
    expect(createAgentProjectLookGrantV1(request({ displayedCount: 2 }), NOW))
      .toEqual({ status: 'refused', reason: 'count-mismatch' });
  });

  it('refuses an empty, duplicated, or over-cap target list', () => {
    expect(createAgentProjectLookGrantV1(request({ orderedTargetIds: [], displayedCount: 0 }), NOW))
      .toEqual({ status: 'refused', reason: 'no-targets' });
    expect(createAgentProjectLookGrantV1(request({ orderedTargetIds: ['doc-a', 'doc-a'], displayedCount: 2 }), NOW))
      .toEqual({ status: 'refused', reason: 'duplicate-targets' });
    const overCap = Array.from({ length: MAX_PROJECT_LOOK_GRANT_TARGETS + 1 }, (_unused, index) => `doc-${index.toString()}`);
    expect(createAgentProjectLookGrantV1(request({ orderedTargetIds: overCap, displayedCount: overCap.length }), NOW))
      .toEqual({ status: 'refused', reason: 'too-many-targets' });
  });

  it('caps the whole reviewed scope at 24: one canary plus 23 others', () => {
    const exactly23 = Array.from({ length: MAX_PROJECT_LOOK_GRANT_TARGETS }, (_unused, index) => `doc-${index.toString()}`);

    expect(createAgentProjectLookGrantV1(request({ orderedTargetIds: exactly23, displayedCount: 23 }), NOW).status)
      .toBe('granted');
    expect(MAX_PROJECT_LOOK_GRANT_TARGETS + 1).toBe(24);
  });
});

describe('the grant registry', () => {
  it('spends one count per exact target and refuses a second claim on the same one', () => {
    const registry = createAgentProjectLookGrantRegistryV1();
    registry.register('job-1', granted());

    expect(registry.claimTarget('job-1', 'doc-a', NOW)).toBe(true);
    expect(registry.claimTarget('job-1', 'doc-a', NOW)).toBe(false);
    expect(registry.peek('job-1')?.remainingCount).toBe(2);
  });

  it('refuses a target the person never saw counted', () => {
    const registry = createAgentProjectLookGrantRegistryV1();
    registry.register('job-1', granted());

    // A photo that arrived after the press, or a substitute for a skipped one,
    // is a different decision. The grant does not stretch to cover it.
    expect(registry.claimTarget('job-1', 'doc-new', NOW)).toBe(false);
    expect(registry.peek('job-1')?.remainingCount).toBe(3);
  });

  it('is spent exactly, and then gone', () => {
    const registry = createAgentProjectLookGrantRegistryV1();
    registry.register('job-1', granted());

    expect(registry.claimTarget('job-1', 'doc-a', NOW)).toBe(true);
    expect(registry.claimTarget('job-1', 'doc-b', NOW)).toBe(true);
    expect(registry.claimTarget('job-1', 'doc-c', NOW)).toBe(true);

    expect(registry.hasLiveGrant('job-1', NOW)).toBe(false);
    expect(registry.claimTarget('job-1', 'doc-a', NOW)).toBe(false);
    expect(registry.lastRevocation('job-1')).toBe('spent');
  });

  it('expires on its own, without anybody pressing anything', () => {
    const registry = createAgentProjectLookGrantRegistryV1();
    registry.register('job-1', granted());

    expect(registry.hasLiveGrant('job-1', NOW + PROJECT_LOOK_GRANT_TTL_MS - 1)).toBe(true);
    expect(registry.hasLiveGrant('job-1', NOW + PROJECT_LOOK_GRANT_TTL_MS)).toBe(false);
    expect(registry.claimTarget('job-1', 'doc-a', NOW + PROJECT_LOOK_GRANT_TTL_MS)).toBe(false);
    expect(registry.lastRevocation('job-1')).toBe('expired');
  });

  it('every revoker prevents the next claim and says why', () => {
    for (const reason of [
      'ask-before-each', 'stopped', 'canary-undone', 'run-drift', 'assignment-drift',
      'project-drift', 'recipe-drift', 'target-drift', 'uncertain-mutation', 'unmounted',
    ] as const) {
      const registry = createAgentProjectLookGrantRegistryV1();
      registry.register('job-1', granted());

      registry.revoke('job-1', reason);

      expect(registry.hasLiveGrant('job-1', NOW), reason).toBe(false);
      expect(registry.claimTarget('job-1', 'doc-a', NOW), reason).toBe(false);
      expect(registry.lastRevocation('job-1'), reason).toBe(reason);
    }
  });

  it('revokeAll clears every job at once, for a tab that is going away', () => {
    const registry = createAgentProjectLookGrantRegistryV1();
    registry.register('job-1', granted());
    registry.register('job-2', granted({ runId: 'run-2' }));

    registry.revokeAll('unmounted');

    expect(registry.hasLiveGrant('job-1', NOW)).toBe(false);
    expect(registry.hasLiveGrant('job-2', NOW)).toBe(false);
  });

  it('refuses a second registration, so a second press cannot top the count back up', () => {
    const registry = createAgentProjectLookGrantRegistryV1();

    expect(registry.register('job-1', granted())).toBe(true);
    expect(registry.claimTarget('job-1', 'doc-a', NOW)).toBe(true);
    expect(registry.register('job-1', granted())).toBe(false);
    expect(registry.peek('job-1')?.remainingCount).toBe(2);
  });

  it('a fresh registry knows nothing: this is what a reload looks like', () => {
    const before = createAgentProjectLookGrantRegistryV1();
    before.register('job-1', granted());
    expect(before.hasLiveGrant('job-1', NOW)).toBe(true);

    const afterReload = createAgentProjectLookGrantRegistryV1();

    expect(afterReload.hasLiveGrant('job-1', NOW)).toBe(false);
    expect(afterReload.claimTarget('job-1', 'doc-a', NOW)).toBe(false);
  });

  it('the grant is never serialisable into anything durable', () => {
    const grant = granted();
    const serialised = JSON.stringify(grant);

    // It CAN be stringified — nothing stops that — so the guarantee has to be
    // that nothing durable ever does. What this pins is the shape: no consent
    // proof, no credential, no token, no pixels, only witnesses and a count.
    expect(Object.keys(grant).sort()).toEqual([
      'assignmentId', 'assignmentRecordDigest', 'canaryKeepWitness', 'expiresAt',
      'grantedAt', 'grantedCount', 'orderedTargetIds', 'projectId', 'projectUpdatedAt',
      'recipeDigest', 'remainingCount', 'runId', 'runSource', 'version',
    ]);
    expect(serialised).not.toMatch(/token|secret|password|consent|authoriz/i);
  });
});

describe('rehearsal-bound grants', () => {
  it('keeps the canonical digest and rejects malformed supplied evidence', () => {
    expect(granted({ rehearsalDigest: 'a'.repeat(64) }).rehearsalDigest).toBe('a'.repeat(64));
    for (const rehearsalDigest of ['', 'a'.repeat(63), 'A'.repeat(64), 'not-a-digest']) {
      expect(createAgentProjectLookGrantV1(request({ rehearsalDigest }), NOW))
        .toEqual({ status: 'refused', reason: 'invalid-rehearsal-digest' });
    }
  });

  it.each([undefined, 'b'.repeat(64)])('revokes all unspent targets when evidence becomes %s', (digest) => {
    const registry = createAgentProjectLookGrantRegistryV1();
    registry.register('rehearsed', granted({ rehearsalDigest: 'a'.repeat(64) }));
    expect(registry.claimTarget('rehearsed', 'doc-a', NOW, digest)).toBe(false);
    expect(registry.lastRevocation('rehearsed')).toBe('rehearsal-drift');
    expect(registry.claimTarget('rehearsed', 'doc-b', NOW, 'a'.repeat(64))).toBe(false);
  });

  it('spends matching evidence and rejects upgrading a legacy grant after approval', () => {
    const registry = createAgentProjectLookGrantRegistryV1();
    registry.register('rehearsed', granted({ rehearsalDigest: 'a'.repeat(64) }));
    expect(registry.claimTarget('rehearsed', 'doc-a', NOW, 'a'.repeat(64))).toBe(true);
    registry.register('legacy', granted());
    expect(registry.claimTarget('legacy', 'doc-a', NOW, 'a'.repeat(64))).toBe(false);
  });
});

it('revokes a changed durable scope even when its rehearsal digest was left unchanged', () => {
  const registry = createAgentProjectLookGrantRegistryV1();
  registry.register('bound', granted({ rehearsalDigest: 'a'.repeat(64) }), 'original-scope');
  expect(registry.claimTarget('bound', 'doc-a', NOW, 'a'.repeat(64), 'changed-target-witness')).toBe(false);
  expect(registry.lastRevocation('bound')).toBe('rehearsal-drift');
  expect(registry.hasLiveGrant('bound', NOW)).toBe(false);
});
