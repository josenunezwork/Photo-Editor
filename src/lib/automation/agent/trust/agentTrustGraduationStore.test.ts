import { describe, expect, it, vi } from 'vitest';

import {
  createAgentOperationAllowlistV1,
  grantAgentOperationClassV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
import {
  createAgentTrustGraduationDocumentV1,
  recordAgentTrustGraduationSuppressionV1,
  type AgentTrustGraduationDocumentV1,
} from './agentTrustGraduation';
import {
  AGENT_TRUST_GRADUATION_STORAGE_KEY,
  clearAgentTrustGraduationV1,
  loadAgentTrustGraduationV1,
  saveAgentTrustGraduationV1,
} from './agentTrustGraduationStore';

const NOW = 1_700_000_000_000;

interface RecordingStorage extends Storage {
  readonly writes: string[];
  readonly map: Map<string, string>;
}

function memoryStorage(seed: Record<string, string> = {}): RecordingStorage {
  const map = new Map(Object.entries(seed));
  const writes: string[] = [];
  return {
    map,
    writes,
    get length() {
      return map.size;
    },
    clear: () => {
      writes.push('clear');
      map.clear();
    },
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      writes.push(`remove:${key}`);
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      writes.push(`set:${key}`);
      map.set(key, value);
    },
  };
}

function revokedDocument(): AgentTrustGraduationDocumentV1 {
  const written = recordAgentTrustGraduationSuppressionV1(
    createAgentTrustGraduationDocumentV1(),
    'layer-properties',
    'revoked',
    NOW,
  );
  if (!written.ok) throw new Error('expected write to succeed');
  return written.document;
}

describe('storage key', () => {
  it('is gimpshop:-prefixed so Erase Local Data covers it with zero edits elsewhere', () => {
    expect(AGENT_TRUST_GRADUATION_STORAGE_KEY).toBe('gimpshop:agentTrustGraduation');
    expect(AGENT_TRUST_GRADUATION_STORAGE_KEY.startsWith('gimpshop:')).toBe(true);
  });
});

describe('load', () => {
  it('treats an absent key as the empty baseline, not a degraded state', () => {
    const resolution = loadAgentTrustGraduationV1(memoryStorage());
    expect(resolution).toMatchObject({ status: 'ready', origin: 'empty-baseline' });
    if (resolution.status !== 'ready') return;
    expect(resolution.document.suppressions).toEqual([]);
    expect(Object.isFrozen(resolution)).toBe(true);
  });

  it('round-trips a saved suppression memory', () => {
    const storage = memoryStorage();
    const document = revokedDocument();
    expect(saveAgentTrustGraduationV1(document, storage)).toEqual({ ok: true });
    const resolution = loadAgentTrustGraduationV1(storage);
    expect(resolution).toMatchObject({ status: 'ready', origin: 'stored' });
    if (resolution.status !== 'ready') return;
    expect(resolution.document).toEqual(document);
  });

  it('reports a malformed value as unreadable and leaves it byte-unchanged (reading never writes)', () => {
    const malformed = '{"version":"agent-trust-graduation-document-v1"';
    const storage = memoryStorage({ [AGENT_TRUST_GRADUATION_STORAGE_KEY]: malformed });
    const resolution = loadAgentTrustGraduationV1(storage);
    expect(resolution).toEqual({ status: 'unreadable', code: 'graduation-document-invalid' });
    expect(storage.map.get(AGENT_TRUST_GRADUATION_STORAGE_KEY)).toBe(malformed);
    expect(storage.writes).toEqual([]);
  });

  it('reports an oversized value with its own code, still without writing', () => {
    const storage = memoryStorage({
      [AGENT_TRUST_GRADUATION_STORAGE_KEY]: `"${'x'.repeat(9_000)}"`,
    });
    expect(loadAgentTrustGraduationV1(storage)).toEqual({
      status: 'unreadable',
      code: 'graduation-document-too-large',
    });
    expect(storage.writes).toEqual([]);
  });

  it('fails closed when storage is unavailable or throws on property access', () => {
    expect(loadAgentTrustGraduationV1(null)).toEqual({
      status: 'unreadable',
      code: 'graduation-storage-unavailable',
    });
    const throwing = new Proxy({} as Storage, {
      get: () => {
        throw new Error('blocked');
      },
    });
    expect(loadAgentTrustGraduationV1(throwing)).toEqual({
      status: 'unreadable',
      code: 'graduation-storage-unavailable',
    });
  });

  it('never hydrates anything grant-shaped from storage, even from hostile bytes (ADR 0065)', () => {
    // A stored value that TRIES to smuggle grant fields in must come back as
    // a refusal, never as data; and a well-formed load result carries exactly
    // the documented resolution keys — there is no field a grant could ride.
    const smuggling = JSON.stringify({
      version: 'agent-trust-graduation-document-v1',
      direction: 'suppress-only',
      carriesGrant: false,
      authorityGranted: false,
      suppressions: [],
      grants: [{ operationClass: 'non-destructive-effects', grantedAtMs: 1, expiresAtMs: 2 }],
    });
    const smuggled = loadAgentTrustGraduationV1(
      memoryStorage({ [AGENT_TRUST_GRADUATION_STORAGE_KEY]: smuggling }),
    );
    expect(smuggled).toEqual({ status: 'unreadable', code: 'graduation-document-invalid' });

    const storage = memoryStorage();
    saveAgentTrustGraduationV1(revokedDocument(), storage);
    const resolution = loadAgentTrustGraduationV1(storage);
    expect(Object.keys(resolution).sort()).toEqual(['document', 'origin', 'status']);
    if (resolution.status !== 'ready') throw new Error('expected a ready resolution');
    expect(Object.keys(resolution.document).sort()).toEqual([
      'authorityGranted',
      'carriesGrant',
      'direction',
      'suppressions',
      'version',
    ]);
    for (const spelling of [
      'grantedAtMs',
      'expiresAtMs',
      'gesture',
      'explicit-human-toggle',
      'in-memory-session-only',
    ]) {
      expect(JSON.stringify(resolution)).not.toContain(spelling);
    }
  });
});

describe('save', () => {
  it('stores bytes that carry no session-grant spelling while a live grant exists in memory', () => {
    // The AX7 profile-store persistence prohibition, extended to this lane's
    // document: a live ADR 0010 grant is in session memory during the save
    // and none of its fields may reach the stored bytes.
    const empty = createAgentOperationAllowlistV1('doc-1', 'run-1');
    const granted = grantAgentOperationClassV1(empty, 'non-destructive-effects', {
      nowMs: () => NOW,
    });
    if (!granted.granted) throw new Error('expected grant to succeed');

    const storage = memoryStorage();
    expect(saveAgentTrustGraduationV1(revokedDocument(), storage)).toEqual({ ok: true });
    const stored = storage.map.get(AGENT_TRUST_GRADUATION_STORAGE_KEY)!;
    for (const spelling of [
      'grantedAtMs',
      'expiresAtMs',
      'gesture',
      'explicit-human-toggle',
      'in-memory-session-only',
    ]) {
      expect(stored).not.toContain(spelling);
    }
    expect(stored).toContain('"direction":"suppress-only"');
    expect(stored).toContain('"carriesGrant":false');
    expect(stored).toContain('"authorityGranted":false');
  });

  it('refuses a malformed in-memory document visibly, before any byte is written', () => {
    const storage = memoryStorage();
    const duplicated: AgentTrustGraduationDocumentV1 = {
      ...revokedDocument(),
      suppressions: [
        ...revokedDocument().suppressions,
        ...revokedDocument().suppressions,
      ],
    };
    expect(saveAgentTrustGraduationV1(duplicated, storage)).toEqual({
      ok: false,
      code: 'graduation-document-invalid',
    });
    expect(storage.writes).toEqual([]);
  });

  it('surfaces quota or dead-channel failures as codes and leaves the prior value standing', () => {
    const storage = memoryStorage();
    saveAgentTrustGraduationV1(revokedDocument(), storage);
    const before = storage.map.get(AGENT_TRUST_GRADUATION_STORAGE_KEY);
    const quota: Storage = {
      ...storage,
      setItem: () => {
        throw new DOMException('quota', 'QuotaExceededError');
      },
      getItem: (key: string) => storage.getItem(key),
    };
    expect(saveAgentTrustGraduationV1(createAgentTrustGraduationDocumentV1(), quota)).toEqual({
      ok: false,
      code: 'graduation-storage-write-failed',
    });
    expect(storage.map.get(AGENT_TRUST_GRADUATION_STORAGE_KEY)).toBe(before);
    expect(saveAgentTrustGraduationV1(createAgentTrustGraduationDocumentV1(), null)).toEqual({
      ok: false,
      code: 'graduation-storage-unavailable',
    });
  });
});

describe('clear', () => {
  it('removes the key rather than writing an empty document', () => {
    const storage = memoryStorage();
    saveAgentTrustGraduationV1(revokedDocument(), storage);
    expect(clearAgentTrustGraduationV1(storage)).toEqual({ ok: true });
    expect(storage.map.has(AGENT_TRUST_GRADUATION_STORAGE_KEY)).toBe(false);
    // Clearing an absent key is a safe no-op.
    expect(clearAgentTrustGraduationV1(storage)).toEqual({ ok: true });
    expect(clearAgentTrustGraduationV1(null)).toEqual({
      ok: false,
      code: 'graduation-storage-unavailable',
    });
  });
});

describe('ambient storage guard', () => {
  it('resolves a throwing ambient localStorage to unavailable without throwing', () => {
    vi.stubGlobal('localStorage', undefined);
    try {
      expect(loadAgentTrustGraduationV1()).toEqual({
        status: 'unreadable',
        code: 'graduation-storage-unavailable',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
