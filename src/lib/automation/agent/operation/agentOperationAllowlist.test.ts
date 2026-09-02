import { describe, expect, it, vi } from 'vitest';

import { AGENT_CAPABILITY_CATALOG_V1 } from '@/lib/automation/agent/capability/agentCapabilityCatalog';
import {
  AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1,
  AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS,
  AGENT_OPERATION_ALLOWLIST_EXPIRY_REASONS_V1,
  AGENT_OPERATION_ALLOWLIST_VERSION,
  AGENT_OPERATION_CLASS_IDS_V1,
  activeAgentOperationAllowlistClassesV1,
  agentOperationAllowlistReceiptNoteV1,
  createAgentOperationAllowlistV1,
  expireAgentOperationAllowlistV1,
  grantAgentOperationClassV1,
  isAgentOperationClassAllowlistedV1,
  isAllowlistableOperationClassV1,
  parseAgentOperationClassV1,
  pruneAgentOperationAllowlistV1,
  revokeAgentOperationClassV1,
} from './agentOperationAllowlist';

const clockAt = (nowMs: number) => ({ nowMs: () => nowMs });
const scopeAt = (nowMs: number, documentId = 'doc-1', runId = 'run-1') => ({ documentId, runId, nowMs });

function grantedState(nowMs = 1_000) {
  const empty = createAgentOperationAllowlistV1('doc-1', 'run-1');
  const result = grantAgentOperationClassV1(empty, 'non-destructive-effects', clockAt(nowMs));
  if (!result.granted) throw new Error('expected grant to succeed');
  return result.state;
}

describe('ADR 0010 operation-class vocabulary', () => {
  it('is byte-equal to the capability catalog ids (closed enum guard)', () => {
    const catalogIds = AGENT_CAPABILITY_CATALOG_V1.map((item) => item.id);
    expect([...AGENT_OPERATION_CLASS_IDS_V1].sort()).toEqual([...catalogIds].sort());
    expect(new Set(catalogIds).size).toBe(catalogIds.length);
  });

  it('pins exactly ADR 0021\'s five plan-deferrable non-destructive classes', () => {
    expect([...AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1].sort()).toEqual([
      'layer-mask-authoring',
      'layer-properties',
      'non-destructive-effects',
      'selection-algebra',
      'text-creation',
    ]);
    expect(isAllowlistableOperationClassV1('layer-properties')).toBe(true);
    expect(isAllowlistableOperationClassV1('non-destructive-effects')).toBe(true);
    expect(isAllowlistableOperationClassV1('selection-algebra')).toBe(true);
    expect(isAllowlistableOperationClassV1('layer-mask-authoring')).toBe(true);
    expect(isAllowlistableOperationClassV1('text-creation')).toBe(true);
  });

  it('parses only known classes and never widens allowlistability', () => {
    expect(parseAgentOperationClassV1('layer-properties')).toBe('layer-properties');
    expect(parseAgentOperationClassV1('not-a-class')).toBeNull();
    expect(parseAgentOperationClassV1(42)).toBeNull();
    for (const destructiveOrGated of [
      'crop-and-pixel-transform',
      'raster-layer-flip',
      'canvas-size',
      'layer-transform',
      'layer-stack',
      'masks-and-merge',
      'reviewed-bounded-export',
      'reviewed-cross-document-copy',
      'paint-and-fill',
      'open-save',
    ]) {
      expect(parseAgentOperationClassV1(destructiveOrGated)).toBe(destructiveOrGated);
      expect(isAllowlistableOperationClassV1(destructiveOrGated)).toBe(false);
    }
  });
});

describe('allowlist grant/revoke/expiry state machine', () => {
  it('publishes no run-ended reason when run teardown replaces the scoped state', () => {
    expect(AGENT_OPERATION_ALLOWLIST_EXPIRY_REASONS_V1).toEqual([
      'document-switched',
      'document-closed',
      'revoked-all',
    ]);
  });

  it('creates empty session-only state with the non-authority markers', () => {
    const state = createAgentOperationAllowlistV1('doc-1', 'run-1');
    expect(state).toMatchObject({
      version: AGENT_OPERATION_ALLOWLIST_VERSION,
      documentId: 'doc-1',
      runId: 'run-1',
      grants: [],
      durability: 'in-memory-session-only',
      authorityGranted: false,
    });
    expect(Object.isFrozen(state)).toBe(true);
    expect(() => createAgentOperationAllowlistV1('', 'run-1')).toThrow();
    expect(() => createAgentOperationAllowlistV1('doc-1', '')).toThrow();
  });

  it('grants an allowlistable class from an explicit gesture and stays immutable', () => {
    const state = grantedState(1_000);
    expect(state.grants).toEqual([{
      operationClass: 'non-destructive-effects',
      grantedAtMs: 1_000,
      expiresAtMs: 1_000 + AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS,
      gesture: 'explicit-human-toggle',
    }]);
    expect(Object.isFrozen(state.grants)).toBe(true);
    expect(isAgentOperationClassAllowlistedV1(state, 'non-destructive-effects', scopeAt(2_000))).toBe(true);
  });

  it('fails closed for unknown, destructive, and gated classes', () => {
    const empty = createAgentOperationAllowlistV1('doc-1', 'run-1');
    for (const rejected of ['crop-and-pixel-transform', 'masks-and-merge', 'reviewed-bounded-export', 'reviewed-cross-document-copy', 'unknown-class', '', 7, null]) {
      const result = grantAgentOperationClassV1(empty, rejected, clockAt(1_000));
      expect(result.granted).toBe(false);
      if (!result.granted) expect(result.code).toBe('class-not-allowlistable');
      expect(result.state).toBe(empty);
    }
  });

  it('fails closed on an invalid clock', () => {
    const empty = createAgentOperationAllowlistV1('doc-1', 'run-1');
    for (const bad of [Number.NaN, -1, 0.5, Number.POSITIVE_INFINITY]) {
      const result = grantAgentOperationClassV1(empty, 'layer-properties', clockAt(bad));
      expect(result).toMatchObject({ granted: false, code: 'invalid-clock' });
    }
  });

  it('re-granting the same class refreshes expiry without duplicating grants', () => {
    const first = grantedState(1_000);
    const second = grantAgentOperationClassV1(first, 'non-destructive-effects', clockAt(5_000));
    if (!second.granted) throw new Error('expected re-grant to succeed');
    expect(second.state.grants).toHaveLength(1);
    expect(second.state.grants[0]!.expiresAtMs).toBe(5_000 + AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS);
  });

  it('revocation is one click and takes effect immediately', () => {
    const state = grantedState(1_000);
    const revoked = revokeAgentOperationClassV1(state, 'non-destructive-effects');
    expect(revoked.grants).toEqual([]);
    expect(isAgentOperationClassAllowlistedV1(revoked, 'non-destructive-effects', scopeAt(1_001))).toBe(false);
    // Revoking an absent class is a safe no-op.
    expect(revokeAgentOperationClassV1(revoked, 'layer-properties').grants).toEqual([]);
  });

  it('expires everything for each published reason', () => {
    for (const reason of AGENT_OPERATION_ALLOWLIST_EXPIRY_REASONS_V1) {
      const expired = expireAgentOperationAllowlistV1(grantedState(1_000), reason);
      expect(expired.grants).toEqual([]);
      expect(isAgentOperationClassAllowlistedV1(expired, 'non-destructive-effects', scopeAt(1_001))).toBe(false);
    }
  });

  it('ages out at the expiry boundary (fail closed at exactly expiresAtMs)', () => {
    const state = grantedState(1_000);
    const lastLiveMs = 1_000 + AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS - 1;
    expect(isAgentOperationClassAllowlistedV1(state, 'non-destructive-effects', scopeAt(lastLiveMs))).toBe(true);
    expect(isAgentOperationClassAllowlistedV1(state, 'non-destructive-effects', scopeAt(lastLiveMs + 1))).toBe(false);
    expect(pruneAgentOperationAllowlistV1(state, lastLiveMs + 1).grants).toEqual([]);
    expect(pruneAgentOperationAllowlistV1(state, lastLiveMs).grants).toHaveLength(1);
  });

  it('fails closed when the clock runs backwards past the grant instant', () => {
    const state = grantedState(1_000);
    expect(isAgentOperationClassAllowlistedV1(state, 'non-destructive-effects', scopeAt(999))).toBe(false);
  });

  it('never applies across documents, runs, or invalid scopes', () => {
    const state = grantedState(1_000);
    expect(isAgentOperationClassAllowlistedV1(state, 'non-destructive-effects', scopeAt(1_001, 'doc-2', 'run-1'))).toBe(false);
    expect(isAgentOperationClassAllowlistedV1(state, 'non-destructive-effects', scopeAt(1_001, 'doc-1', 'run-2'))).toBe(false);
    expect(isAgentOperationClassAllowlistedV1(state, 'non-destructive-effects', scopeAt(Number.NaN))).toBe(false);
    expect(isAgentOperationClassAllowlistedV1(state, 'non-destructive-effects', scopeAt(1_001, '', 'run-1'))).toBe(false);
    expect(isAgentOperationClassAllowlistedV1(null, 'non-destructive-effects', scopeAt(1_001))).toBe(false);
    expect(isAgentOperationClassAllowlistedV1(undefined, 'non-destructive-effects', scopeAt(1_001))).toBe(false);
  });
});

describe('receipt projection', () => {
  it('records only the factual, bounded review-policy note and never an authority claim', () => {
    const state = grantedState(1_000);
    const active = agentOperationAllowlistReceiptNoteV1(state, scopeAt(1_001));
    expect(active).toEqual({
      kind: 'review-policy-note',
      milestoneReviewPolicyActive: true,
      activeClassCount: 1,
      authorityClaim: false,
    });
    expect(Object.keys(active).sort()).toEqual([
      'activeClassCount',
      'authorityClaim',
      'kind',
      'milestoneReviewPolicyActive',
    ]);
    const expired = agentOperationAllowlistReceiptNoteV1(state, scopeAt(1_000 + AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS));
    expect(expired).toMatchObject({ milestoneReviewPolicyActive: false, activeClassCount: 0 });
    expect(activeAgentOperationAllowlistClassesV1(state, scopeAt(1_001))).toEqual(['non-destructive-effects']);
  });
});

describe('persistence prohibition', () => {
  it('never touches localStorage or indexedDB across a full grant→revoke→expire cycle (ADR 0010)', () => {
    // ADR 0010: grants are never persisted. Instrumented storage globals
    // record every read, write, and membership probe; the whole lifecycle
    // must complete with zero touches.
    const touches: string[] = [];
    const recordingStorage = (name: string) =>
      new Proxy(Object.create(null) as Record<string, unknown>, {
        get: (_target, property) => {
          touches.push(`${name}.${String(property)}`);
          return () => undefined;
        },
        set: (_target, property) => {
          touches.push(`${name}.${String(property)}=`);
          return true;
        },
        has: (_target, property) => {
          touches.push(`${name} in ${String(property)}`);
          return false;
        },
      });
    vi.stubGlobal('localStorage', recordingStorage('localStorage'));
    vi.stubGlobal('indexedDB', recordingStorage('indexedDB'));
    try {
      const empty = createAgentOperationAllowlistV1('doc-1', 'run-1');
      const granted = grantAgentOperationClassV1(empty, 'non-destructive-effects', clockAt(1_000));
      if (!granted.granted) throw new Error('expected grant to succeed');
      expect(isAgentOperationClassAllowlistedV1(granted.state, 'non-destructive-effects', scopeAt(2_000))).toBe(true);
      expect(pruneAgentOperationAllowlistV1(granted.state, 2_000).grants).toHaveLength(1);
      expect(revokeAgentOperationClassV1(granted.state, 'non-destructive-effects').grants).toEqual([]);
      expect(expireAgentOperationAllowlistV1(granted.state, 'revoked-all').grants).toEqual([]);
      // The structural never-persist marker survives the whole cycle...
      expect(granted.state.durability).toBe('in-memory-session-only');
      expect(granted.state.authorityGranted).toBe(false);
      // ...and no durable storage API was touched at any point.
      expect(touches).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
