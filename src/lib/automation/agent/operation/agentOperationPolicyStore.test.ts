import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createDefaultAgentOperationPolicyV1,
  evaluateAgentOperationPolicyV1,
  serializeAgentOperationPolicyDocumentV1,
  setAgentOperationPolicyClassV1,
  type AgentOperationPolicyV1,
} from './agentOperationPolicy';
import {
  AGENT_OPERATION_POLICY_STORAGE_KEY,
  clearAgentOperationPolicyV1,
  loadAgentOperationPolicyV1,
  saveAgentOperationPolicyV1,
} from './agentOperationPolicyStore';

interface MemoryStorage extends Storage {
  readonly writes: string[];
  readonly reads: string[];
}

function memoryStorage(seed?: Readonly<Record<string, string>>): MemoryStorage {
  const map = new Map<string, string>(Object.entries(seed ?? {}));
  const writes: string[] = [];
  const reads: string[] = [];
  return {
    get length() {
      return map.size;
    },
    clear: () => {
      writes.push('clear');
      map.clear();
    },
    getItem: (key: string) => {
      reads.push(key);
      return map.get(key) ?? null;
    },
    key: (index: number) => [...map.keys()][index] ?? null,
    reads,
    removeItem: (key: string) => {
      writes.push('remove:' + key);
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      writes.push('set:' + key);
      map.set(key, value);
    },
    writes,
  } as MemoryStorage;
}

function blockedPolicy(): AgentOperationPolicyV1 {
  const result = setAgentOperationPolicyClassV1(
    createDefaultAgentOperationPolicyV1(),
    'canvas-size',
    'block',
  );
  if (!result.ok) throw new Error('expected a legal edit');
  return result.policy;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ADR 0014 policy storage key', () => {
  it('starts with gimpshop: so the local erase path covers it with no edit', () => {
    // src/lib/hosted/localPrivacy.ts:26-28 —
    //   return key.startsWith('gimpshop:') || key.startsWith('gimpshop.');
    expect(AGENT_OPERATION_POLICY_STORAGE_KEY.startsWith('gimpshop:')).toBe(true);
    expect(AGENT_OPERATION_POLICY_STORAGE_KEY).toBe('gimpshop:agentOperationPolicy');
  });
});

describe('ADR 0014 policy load', () => {
  it('returns catalog defaults for an absent key and writes nothing', () => {
    const storage = memoryStorage();
    const resolution = loadAgentOperationPolicyV1(storage);
    expect(resolution.status).toBe('ready');
    if (resolution.status !== 'ready') return;
    expect(resolution.origin).toBe('catalog-default');
    expect(Object.values(resolution.policy.classes).every((state) => state === 'allow')).toBe(true);
    expect(storage.writes).toEqual([]);
  });

  it('round-trips a saved policy', () => {
    const storage = memoryStorage();
    expect(saveAgentOperationPolicyV1(blockedPolicy(), storage)).toEqual({ ok: true });
    const resolution = loadAgentOperationPolicyV1(storage);
    expect(resolution.status).toBe('ready');
    if (resolution.status !== 'ready') return;
    expect(resolution.origin).toBe('stored');
    expect(resolution.policy.classes['canvas-size']).toBe('block');
    expect(evaluateAgentOperationPolicyV1(resolution, 'canvas-size')).toBe('policy-blocked');
  });

  it('degrades on a corrupt value and does NOT rewrite the stored value', () => {
    const storage = memoryStorage({ [AGENT_OPERATION_POLICY_STORAGE_KEY]: '{ not json' });
    const resolution = loadAgentOperationPolicyV1(storage);
    expect(resolution.status).toBe('unreadable');
    if (resolution.status !== 'unreadable') return;
    expect(resolution.code).toBe('policy-malformed');
    expect(storage.writes).toEqual([]);
    expect(storage.getItem(AGENT_OPERATION_POLICY_STORAGE_KEY)).toBe('{ not json');
    // Degraded means more review everywhere and a block nowhere.
    expect(evaluateAgentOperationPolicyV1(resolution, 'canvas-size')).toBe(
      'policy-unreadable-forces-review',
    );
  });

  it('degrades on a checksum mismatch without touching the stored value', () => {
    const text = serializeAgentOperationPolicyDocumentV1(blockedPolicy());
    const tampered = text.replace('"canvas-size":"block"', '"canvas-size":"allow"');
    expect(tampered).not.toBe(text);
    const storage = memoryStorage({ [AGENT_OPERATION_POLICY_STORAGE_KEY]: tampered });
    const resolution = loadAgentOperationPolicyV1(storage);
    expect(resolution.status).toBe('unreadable');
    if (resolution.status !== 'unreadable') return;
    expect(resolution.code).toBe('policy-document-checksum-mismatch');
    expect(storage.writes).toEqual([]);
  });

  it('degrades when the storage channel is missing or throws, and never throws itself', () => {
    expect(loadAgentOperationPolicyV1(null)).toEqual({
      code: 'policy-storage-unavailable',
      status: 'unreadable',
    });

    vi.stubGlobal('localStorage', undefined);
    expect(loadAgentOperationPolicyV1()).toEqual({
      code: 'policy-storage-unavailable',
      status: 'unreadable',
    });

    const hostile = {
      getItem: () => {
        throw new Error('storage is blocked');
      },
    } as unknown as Storage;
    expect(() => loadAgentOperationPolicyV1(hostile)).not.toThrow();
    expect(loadAgentOperationPolicyV1(hostile)).toEqual({
      code: 'policy-storage-unavailable',
      status: 'unreadable',
    });
  });
});

describe('ADR 0014 policy write', () => {
  it('returns a coded result when the quota refuses the write', () => {
    const quotaFull = {
      getItem: () => null,
      removeItem: () => undefined,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    } as unknown as Storage;
    expect(saveAgentOperationPolicyV1(blockedPolicy(), quotaFull)).toEqual({
      code: 'policy-storage-write-failed',
      ok: false,
    });
    expect(() => saveAgentOperationPolicyV1(blockedPolicy(), quotaFull)).not.toThrow();
  });

  it('returns a coded result when the storage channel is absent', () => {
    expect(saveAgentOperationPolicyV1(blockedPolicy(), null)).toEqual({
      code: 'policy-storage-unavailable',
      ok: false,
    });
    expect(clearAgentOperationPolicyV1(null)).toEqual({
      code: 'policy-storage-unavailable',
      ok: false,
    });
  });

  it('resets by removing the key, so no policy stays literally absent', () => {
    const storage = memoryStorage();
    expect(saveAgentOperationPolicyV1(blockedPolicy(), storage)).toEqual({ ok: true });
    expect(clearAgentOperationPolicyV1(storage)).toEqual({ ok: true });
    expect(storage.getItem(AGENT_OPERATION_POLICY_STORAGE_KEY)).toBeNull();
    const resolution = loadAgentOperationPolicyV1(storage);
    expect(resolution.status).toBe('ready');
    if (resolution.status === 'ready') expect(resolution.origin).toBe('catalog-default');
  });
});
