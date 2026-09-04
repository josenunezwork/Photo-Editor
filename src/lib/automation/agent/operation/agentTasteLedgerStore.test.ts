import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  EMPTY_AGENT_TASTE_LEDGER_V1,
  EMPTY_AGENT_TASTE_LEDGER_V2,
  recordAgentTasteStrengthPickV1,
  recordAgentTasteVerdictV1,
  serializeAgentTasteLedgerV1,
} from './agentTasteLedger';
import {
  AGENT_TASTE_LEDGER_LOCK_NAME_V1,
  AGENT_TASTE_LEDGER_STORAGE_KEY,
  clearAgentTasteLedgerV1,
  inspectAgentTasteLedgerV1,
  inspectAgentTasteLedgerV2,
  loadAgentTasteLedgerV1,
  loadAgentTasteLedgerV2,
  recordAgentTasteStrengthPermilleDurablyV2,
  recordAgentTasteStrengthPickDurablyV1,
  recordAgentTasteVerdictDurablyV1,
  recordAgentTasteVerdictDurablyV2,
  recordAgentTasteVerdictSerializedV2,
  resetAgentTasteStrengthDurablyV2,
  resolveAgentTasteUsualStrengthV2,
  saveAgentTasteLedgerV1,
} from './agentTasteLedgerStore';

interface MemoryStorage extends Storage {
  readonly writes: string[];
}

function memoryStorage(seed?: Readonly<Record<string, string>>): MemoryStorage {
  const map = new Map<string, string>(Object.entries(seed ?? {}));
  const writes: string[] = [];
  return {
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

function storedLedgerText(): string {
  const ledger = recordAgentTasteVerdictV1(
    recordAgentTasteVerdictV1(EMPTY_AGENT_TASTE_LEDGER_V1, 'photo-actions', 'kept'),
    'photo-actions',
    'undone',
  );
  return serializeAgentTasteLedgerV1(ledger);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('taste ledger storage key', () => {
  it('starts with gimpshop: so Erase Local Data covers it with no edit elsewhere', () => {
    // src/lib/hosted/localPrivacy.ts:29-31 —
    //   return key.startsWith('gimpshop:') || key.startsWith('gimpshop.');
    // The sweep itself lives outside this lane; this pins the prefix it keys on.
    expect(AGENT_TASTE_LEDGER_STORAGE_KEY.startsWith('gimpshop:')).toBe(true);
    expect(AGENT_TASTE_LEDGER_STORAGE_KEY).toBe('gimpshop:agentTasteLedger');
  });
});

describe('taste ledger load', () => {
  it('treats an absent key as the empty baseline and writes nothing', () => {
    const storage = memoryStorage();
    const resolution = loadAgentTasteLedgerV1(storage);
    expect(resolution).toEqual({
      status: 'ready',
      origin: 'absent',
      ledger: EMPTY_AGENT_TASTE_LEDGER_V1,
    });
    expect(storage.writes).toEqual([]);
  });

  it('round-trips a saved ledger, and the read performs zero writes', () => {
    const storage = memoryStorage();
    const ledger = recordAgentTasteVerdictV1(null, 'layer-stack', 'undone');
    expect(saveAgentTasteLedgerV1(ledger, storage)).toEqual({ ok: true });
    const writesAfterSave = [...storage.writes];
    const resolution = loadAgentTasteLedgerV1(storage);
    expect(resolution.status).toBe('ready');
    if (resolution.status !== 'ready') return;
    expect(resolution.origin).toBe('stored');
    expect(resolution.ledger).toEqual(ledger);
    // Reading never writes — not even a normalizing rewrite of a VALID value.
    expect(storage.writes).toEqual(writesAfterSave);
  });

  it('reading never writes: a malformed value stays on disk byte for byte (criterion 5)', () => {
    const storage = memoryStorage({ [AGENT_TASTE_LEDGER_STORAGE_KEY]: '{ not json' });
    const resolution = loadAgentTasteLedgerV1(storage);
    expect(resolution).toEqual({ status: 'unreadable', code: 'taste-ledger-malformed' });
    expect(storage.writes).toEqual([]);
    expect(storage.getItem(AGENT_TASTE_LEDGER_STORAGE_KEY)).toBe('{ not json');
  });

  it('rejects a structurally-valid document carrying an extra field, without touching it', () => {
    const smuggled = storedLedgerText().replace('"rows"', '"note":"free text","rows"');
    const storage = memoryStorage({ [AGENT_TASTE_LEDGER_STORAGE_KEY]: smuggled });
    expect(loadAgentTasteLedgerV1(storage)).toEqual({
      status: 'unreadable',
      code: 'taste-ledger-malformed',
    });
    expect(storage.writes).toEqual([]);
    expect(storage.getItem(AGENT_TASTE_LEDGER_STORAGE_KEY)).toBe(smuggled);
  });

  it('degrades to a coded refusal when the channel is missing or throws, and never throws', () => {
    expect(loadAgentTasteLedgerV1(null)).toEqual({
      status: 'unavailable',
      code: 'taste-storage-unavailable',
    });

    vi.stubGlobal('localStorage', undefined);
    expect(loadAgentTasteLedgerV1()).toEqual({
      status: 'unavailable',
      code: 'taste-storage-unavailable',
    });

    const hostile = {
      getItem: () => {
        throw new Error('storage is blocked');
      },
    } as unknown as Storage;
    expect(() => loadAgentTasteLedgerV1(hostile)).not.toThrow();
    expect(loadAgentTasteLedgerV1(hostile)).toEqual({
      status: 'unavailable',
      code: 'taste-storage-unavailable',
    });
  });
});

describe('taste ledger write', () => {
  it('returns a coded, visible result when the quota refuses the write', () => {
    const quotaFull = {
      getItem: () => null,
      removeItem: () => undefined,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    } as unknown as Storage;
    const ledger = recordAgentTasteVerdictV1(null, 'photo-actions', 'kept');
    expect(saveAgentTasteLedgerV1(ledger, quotaFull)).toEqual({
      code: 'taste-storage-write-failed',
      ok: false,
    });
    expect(() => saveAgentTasteLedgerV1(ledger, quotaFull)).not.toThrow();
  });

  it('returns a coded result when the storage channel is absent', () => {
    const ledger = recordAgentTasteVerdictV1(null, 'photo-actions', 'kept');
    expect(saveAgentTasteLedgerV1(ledger, null)).toEqual({
      code: 'taste-storage-unavailable',
      ok: false,
    });
    expect(clearAgentTasteLedgerV1(null)).toEqual({
      code: 'taste-storage-unavailable',
      ok: false,
    });
  });

  it('resets by removing the key, so no ledger stays literally absent', () => {
    const storage = memoryStorage({ [AGENT_TASTE_LEDGER_STORAGE_KEY]: storedLedgerText() });
    expect(clearAgentTasteLedgerV1(storage)).toEqual({ ok: true });
    expect(storage.getItem(AGENT_TASTE_LEDGER_STORAGE_KEY)).toBeNull();
    const resolution = loadAgentTasteLedgerV1(storage);
    expect(resolution.status).toBe('ready');
    if (resolution.status === 'ready') expect(resolution.origin).toBe('absent');
  });

  it('reset clears a malformed value too — the explicit human overwrite path', () => {
    const storage = memoryStorage({ [AGENT_TASTE_LEDGER_STORAGE_KEY]: '{ not json' });
    expect(clearAgentTasteLedgerV1(storage)).toEqual({ ok: true });
    expect(storage.getItem(AGENT_TASTE_LEDGER_STORAGE_KEY)).toBeNull();
  });
});

describe('taste ledger record-through helpers', () => {
  it('creates the document from the empty baseline on first record', () => {
    const storage = memoryStorage();
    const result = recordAgentTasteVerdictDurablyV1('photo-actions', 'kept', storage);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.ledger.rows).toEqual([
      { operationClass: 'photo-actions', kept: 1, undone: 0, picks50: 0, picks100: 0, picks150: 0 },
    ]);
    const resolution = loadAgentTasteLedgerV1(storage);
    expect(resolution.status).toBe('ready');
    if (resolution.status === 'ready') expect(resolution.ledger).toEqual(result.ledger);
  });

  it('increments an existing row, for verdicts and for strength picks', () => {
    const storage = memoryStorage();
    expect(recordAgentTasteVerdictDurablyV1('photo-actions', 'kept', storage).ok).toBe(true);
    expect(recordAgentTasteVerdictDurablyV1('photo-actions', 'undone', storage).ok).toBe(true);
    const picked = recordAgentTasteStrengthPickDurablyV1('photo-actions', 50, storage);
    expect(picked.ok).toBe(true);
    if (!picked.ok) return;
    expect(picked.ledger.rows[0]).toEqual({
      operationClass: 'photo-actions',
      kept: 1,
      undone: 1,
      picks50: 1,
      picks100: 0,
      picks150: 0,
    });
  });

  it('refuses to overwrite a malformed document, with a code and zero writes', () => {
    const storage = memoryStorage({ [AGENT_TASTE_LEDGER_STORAGE_KEY]: '{ not json' });
    expect(recordAgentTasteVerdictDurablyV1('photo-actions', 'kept', storage)).toEqual({
      code: 'taste-ledger-malformed',
      ok: false,
    });
    expect(storage.writes).toEqual([]);
    expect(storage.getItem(AGENT_TASTE_LEDGER_STORAGE_KEY)).toBe('{ not json');
  });

  it('refuses an out-of-vocabulary class or scale, with a code and zero writes', () => {
    const storage = memoryStorage();
    expect(recordAgentTasteVerdictDurablyV1('watercolor', 'kept', storage)).toEqual({
      code: 'taste-verdict-ignored',
      ok: false,
    });
    expect(recordAgentTasteStrengthPickDurablyV1('photo-actions', 75, storage)).toEqual({
      code: 'taste-verdict-ignored',
      ok: false,
    });
    expect(storage.writes).toEqual([]);
  });

  it('surfaces a refused write as a code and never throws (quota path)', () => {
    const quotaFull = {
      getItem: () => null,
      removeItem: () => undefined,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    } as unknown as Storage;
    expect(() => recordAgentTasteVerdictDurablyV1('photo-actions', 'kept', quotaFull)).not.toThrow();
    expect(recordAgentTasteVerdictDurablyV1('photo-actions', 'kept', quotaFull)).toEqual({
      code: 'taste-storage-write-failed',
      ok: false,
    });
  });

  it('surfaces an absent channel as a code', () => {
    expect(recordAgentTasteVerdictDurablyV1('photo-actions', 'kept', null)).toEqual({
      code: 'taste-storage-unavailable',
      ok: false,
    });
  });
});

describe('taste ledger inspection', () => {
  it('reports the calm empty baseline, with zero writes', () => {
    const storage = memoryStorage();
    expect(inspectAgentTasteLedgerV1(storage)).toEqual({ status: 'empty', rows: [] });
    expect(storage.writes).toEqual([]);
  });

  it('lists only nonzero rows, each with its counts and derived words', () => {
    const storage = memoryStorage();
    for (let index = 0; index < 4; index += 1) {
      expect(recordAgentTasteVerdictDurablyV1('photo-actions', 'undone', storage).ok).toBe(true);
    }
    expect(recordAgentTasteVerdictDurablyV1('photo-actions', 'kept', storage).ok).toBe(true);
    for (let index = 0; index < 5; index += 1) {
      expect(recordAgentTasteStrengthPickDurablyV1('layer-stack', 50, storage).ok).toBe(true);
    }
    const inspection = inspectAgentTasteLedgerV1(storage);
    expect(inspection.status).toBe('ready');
    expect(inspection.rows).toEqual([
      {
        operationClass: 'photo-actions',
        kept: 1,
        undone: 4,
        picks50: 0,
        picks100: 0,
        picks150: 0,
        direction: 'net-undone',
        strengthLean: 'unknown',
      },
      {
        operationClass: 'layer-stack',
        kept: 0,
        undone: 0,
        picks50: 5,
        picks100: 0,
        picks150: 0,
        direction: 'unknown',
        strengthLean: 'prefers-subtle',
      },
    ]);
  });

  it('surfaces a malformed document as unreadable, with zero writes', () => {
    const storage = memoryStorage({ [AGENT_TASTE_LEDGER_STORAGE_KEY]: '{ not json' });
    expect(inspectAgentTasteLedgerV1(storage)).toEqual({
      status: 'unreadable',
      code: 'taste-ledger-malformed',
      rows: [],
    });
    expect(storage.writes).toEqual([]);
  });

  it('surfaces a missing channel as unavailable', () => {
    expect(inspectAgentTasteLedgerV1(null)).toEqual({
      status: 'unavailable',
      code: 'taste-storage-unavailable',
      rows: [],
    });
  });
});

// ---------------------------------------------------------------------------
// V2 — per-mille strength persistence (CR3)
// ---------------------------------------------------------------------------

function storedV1PicksText(): string {
  let ledger = recordAgentTasteStrengthPickV1(EMPTY_AGENT_TASTE_LEDGER_V1, 'photo-actions', 50);
  ledger = recordAgentTasteStrengthPickV1(ledger, 'photo-actions', 150);
  ledger = recordAgentTasteVerdictV1(ledger, 'photo-actions', 'kept');
  return serializeAgentTasteLedgerV1(ledger);
}

describe('taste ledger V2 persistence', () => {
  it('shares the one storage key so Erase Local Data still covers both versions', () => {
    const storage = memoryStorage();
    expect(recordAgentTasteStrengthPermilleDurablyV2('photo-actions', 1_400, storage).ok).toBe(true);
    expect(storage.writes).toEqual(['set:' + AGENT_TASTE_LEDGER_STORAGE_KEY]);
    expect(storage.getItem(AGENT_TASTE_LEDGER_STORAGE_KEY)).toContain('agent-taste-ledger-v2');
  });

  it('treats an absent key as the empty V2 baseline and writes nothing', () => {
    const storage = memoryStorage();
    expect(loadAgentTasteLedgerV2(storage)).toEqual({
      status: 'ready',
      origin: 'absent',
      ledger: EMPTY_AGENT_TASTE_LEDGER_V2,
    });
    expect(storage.writes).toEqual([]);
  });

  it('migrates a stored V1 document on read WITHOUT writing anything', () => {
    const storage = memoryStorage({ [AGENT_TASTE_LEDGER_STORAGE_KEY]: storedV1PicksText() });
    const resolution = loadAgentTasteLedgerV2(storage);
    expect(resolution.status).toBe('ready');
    if (resolution.status !== 'ready') throw new Error('expected a ready resolution');
    expect(resolution.origin).toBe('migrated-v1');
    // One 50% pick and one 150% pick read as 500 + 1500 per mille.
    expect(resolution.ledger.rows[0]!.strength).toEqual({ samples: 2, sumPermille: 2_000 });
    expect(resolution.ledger.rows[0]!.kept).toBe(1);
    expect(storage.writes).toEqual([]);
    // The stored bytes are still the original V1 document.
    expect(storage.getItem(AGENT_TASTE_LEDGER_STORAGE_KEY)).toBe(storedV1PicksText());
  });

  it('writes V2 on the next explicit record, carrying the migrated counts forward', () => {
    const storage = memoryStorage({ [AGENT_TASTE_LEDGER_STORAGE_KEY]: storedV1PicksText() });
    const recorded = recordAgentTasteStrengthPermilleDurablyV2('photo-actions', 1_000, storage);
    expect(recorded.ok).toBe(true);
    if (!recorded.ok) throw new Error('expected a record');
    expect(recorded.ledger.rows[0]!.strength).toEqual({ samples: 3, sumPermille: 3_000 });
    const reloaded = loadAgentTasteLedgerV2(storage);
    if (reloaded.status !== 'ready') throw new Error('expected a ready resolution');
    expect(reloaded.origin).toBe('stored-v2');
    expect(reloaded.ledger).toEqual(recorded.ledger);
  });

  it('refuses without recording on unusable storage, a malformed document, or an ignored value', () => {
    expect(recordAgentTasteStrengthPermilleDurablyV2('photo-actions', 1_000, null))
      .toEqual({ ok: false, code: 'taste-storage-unavailable' });

    const malformed = memoryStorage({ [AGENT_TASTE_LEDGER_STORAGE_KEY]: '{"schemaVersion":9}' });
    expect(recordAgentTasteStrengthPermilleDurablyV2('photo-actions', 1_000, malformed))
      .toEqual({ ok: false, code: 'taste-ledger-malformed' });
    // The malformed original stays on disk for the operator to inspect.
    expect(malformed.writes).toEqual([]);
    expect(malformed.getItem(AGENT_TASTE_LEDGER_STORAGE_KEY)).toBe('{"schemaVersion":9}');

    const ok = memoryStorage();
    expect(recordAgentTasteStrengthPermilleDurablyV2('not-a-class', 1_000, ok))
      .toEqual({ ok: false, code: 'taste-verdict-ignored' });
    expect(recordAgentTasteStrengthPermilleDurablyV2('photo-actions', 2_001, ok))
      .toEqual({ ok: false, code: 'taste-verdict-ignored' });
    expect(ok.writes).toEqual([]);

    const failing = memoryStorage();
    const refusingWrite: Storage = {
      ...failing,
      setItem: () => { throw new Error('quota'); },
    } as Storage;
    expect(recordAgentTasteStrengthPermilleDurablyV2('photo-actions', 1_000, refusingWrite))
      .toEqual({ ok: false, code: 'taste-storage-write-failed' });
  });

  it('resolves a usual starting position only after five samples, and never writes to read one', () => {
    const storage = memoryStorage();
    for (let index = 0; index < 4; index += 1) {
      expect(recordAgentTasteStrengthPermilleDurablyV2('photo-actions', 1_600, storage).ok).toBe(true);
      expect(resolveAgentTasteUsualStrengthV2('photo-actions', storage)).toEqual({ status: 'insufficient' });
    }
    expect(recordAgentTasteStrengthPermilleDurablyV2('photo-actions', 1_600, storage).ok).toBe(true);

    const writesBefore = storage.writes.length;
    expect(resolveAgentTasteUsualStrengthV2('photo-actions', storage))
      .toEqual({ status: 'usual', strengthPermille: 1_600 });
    // Reading a usual position writes nothing and authorizes nothing.
    expect(storage.writes.length).toBe(writesBefore);
    expect(resolveAgentTasteUsualStrengthV2('layer-properties', storage)).toEqual({ status: 'insufficient' });

    expect(resolveAgentTasteUsualStrengthV2('photo-actions', null))
      .toEqual({ status: 'unavailable', code: 'taste-storage-unavailable' });
    const malformed = memoryStorage({ [AGENT_TASTE_LEDGER_STORAGE_KEY]: 'not json' });
    expect(resolveAgentTasteUsualStrengthV2('photo-actions', malformed))
      .toEqual({ status: 'unreadable', code: 'taste-ledger-malformed' });
    expect(malformed.writes).toEqual([]);
  });

  it('resets one class strength aggregate by explicit gesture, keeping every other counter', () => {
    const storage = memoryStorage();
    recordAgentTasteVerdictDurablyV2('photo-actions', 'kept', storage);
    for (let index = 0; index < 5; index += 1) {
      recordAgentTasteStrengthPermilleDurablyV2('photo-actions', 1_900, storage);
    }
    recordAgentTasteStrengthPermilleDurablyV2('layer-properties', 300, storage);

    const reset = resetAgentTasteStrengthDurablyV2('photo-actions', storage);
    expect(reset.ok).toBe(true);
    if (!reset.ok) throw new Error('expected a reset');
    expect(reset.ledger.rows.find((row) => row.operationClass === 'photo-actions'))
      .toEqual({ operationClass: 'photo-actions', kept: 1, undone: 0, strength: { samples: 0, sumPermille: 0 } });
    expect(reset.ledger.rows.find((row) => row.operationClass === 'layer-properties')?.strength)
      .toEqual({ samples: 1, sumPermille: 300 });
    expect(resolveAgentTasteUsualStrengthV2('photo-actions', storage)).toEqual({ status: 'insufficient' });
    // Reset removes the aggregate, not the key.
    expect(storage.getItem(AGENT_TASTE_LEDGER_STORAGE_KEY)).not.toBeNull();
    // Nothing left to clear refuses rather than writing again.
    expect(resetAgentTasteStrengthDurablyV2('photo-actions', storage))
      .toEqual({ ok: false, code: 'taste-verdict-ignored' });
  });

  it('inspects the V2 document as data without writing', () => {
    const storage = memoryStorage();
    expect(inspectAgentTasteLedgerV2(storage)).toEqual({ status: 'empty', rows: [] });
    for (let index = 0; index < 5; index += 1) {
      recordAgentTasteStrengthPermilleDurablyV2('photo-actions', 700, storage);
    }
    const writesBefore = storage.writes.length;
    const inspection = inspectAgentTasteLedgerV2(storage);
    expect(inspection.status).toBe('ready');
    expect(inspection.rows[0]).toEqual({
      operationClass: 'photo-actions',
      kept: 0,
      undone: 0,
      strengthSamples: 5,
      strengthSumPermille: 3_500,
      direction: 'unknown',
      usualStrengthPermille: 700,
    });
    expect(storage.writes.length).toBe(writesBefore);
    expect(inspectAgentTasteLedgerV2(null))
      .toEqual({ status: 'unavailable', code: 'taste-storage-unavailable', rows: [] });
  });

  it('leaves every V1 store entry point behaving exactly as before', () => {
    const storage = memoryStorage({ [AGENT_TASTE_LEDGER_STORAGE_KEY]: storedLedgerText() });
    const resolution = loadAgentTasteLedgerV1(storage);
    expect(resolution.status).toBe('ready');
    expect(storage.writes).toEqual([]);
    expect(recordAgentTasteVerdictDurablyV1('photo-actions', 'kept', storage).ok).toBe(true);
    expect(recordAgentTasteStrengthPickDurablyV1('photo-actions', 100, storage).ok).toBe(true);
  });
});

/**
 * A single-holder Web Lock, exactly as the browser behaves: a second request
 * for a held name waits, and an aborted wait rejects.
 */
function serialLockManager() {
  const taken: string[] = [];
  let tail: Promise<unknown> = Promise.resolve();
  return {
    taken,
    manager: {
      request: async <T,>(
        name: string,
        options: { mode: 'exclusive'; signal?: AbortSignal },
        callback: () => Promise<T> | T,
      ): Promise<T> => {
        if (options.signal?.aborted) throw new Error('aborted');
        const previous = tail;
        let release: () => void = () => undefined;
        tail = new Promise<void>((resolve) => { release = resolve; });
        await previous;
        taken.push(name);
        try {
          return await callback();
        } finally {
          release();
        }
      },
    },
  };
}

describe('the serialized taste-ledger adapter (CR4 — the first production writer)', () => {
  it('takes the one named lock and records through the V2 row type', async () => {
    const storage = memoryStorage();
    const { manager, taken } = serialLockManager();

    const result = await recordAgentTasteVerdictSerializedV2('non-destructive-effects', 'kept', {
      lockManager: manager,
      storage,
    });

    expect(taken).toEqual([AGENT_TASTE_LEDGER_LOCK_NAME_V1]);
    expect(result.ok).toBe(true);
    expect(result.ok && result.ledger.rows[0]).toMatchObject({
      kept: 1,
      operationClass: 'non-destructive-effects',
      undone: 0,
    });
  });

  it('reads and writes INSIDE the lock — the whole reason it exists', async () => {
    // A same-realm test cannot reproduce a cross-tab lost update: the
    // synchronous adapter it wraps can never interleave with itself here. What
    // IS falsifiable, and what actually prevents the lost update, is the
    // ordering — the read must happen after acquisition, not before it. So
    // this asserts the sequence rather than a race it could only fake.
    const order: string[] = [];
    const base = memoryStorage();
    const storage: Storage = {
      ...base,
      get length() { return base.length; },
      clear: () => base.clear(),
      key: (index: number) => base.key(index),
      getItem: (key: string) => { order.push('read'); return base.getItem(key); },
      removeItem: (key: string) => base.removeItem(key),
      setItem: (key: string, value: string) => { order.push('write'); base.setItem(key, value); },
    };
    const manager = {
      request: async <T,>(
        _name: string,
        _options: { mode: 'exclusive'; signal?: AbortSignal },
        callback: () => Promise<T> | T,
      ): Promise<T> => {
        order.push('acquire');
        try {
          return await callback();
        } finally {
          order.push('release');
        }
      },
    };

    await recordAgentTasteVerdictSerializedV2('non-destructive-effects', 'kept', {
      lockManager: manager,
      storage,
    });

    expect(order).toEqual(['acquire', 'read', 'write', 'release']);
  });

  it('accumulates verdicts across successive writes', async () => {
    const storage = memoryStorage();
    const { manager } = serialLockManager();

    await Promise.all([
      recordAgentTasteVerdictSerializedV2('non-destructive-effects', 'kept', { lockManager: manager, storage }),
      recordAgentTasteVerdictSerializedV2('non-destructive-effects', 'kept', { lockManager: manager, storage }),
      recordAgentTasteVerdictSerializedV2('non-destructive-effects', 'undone', { lockManager: manager, storage }),
    ]);

    const rows = inspectAgentTasteLedgerV2(storage);
    expect(rows.status).toBe('ready');
    expect(rows.rows[0]).toMatchObject({ kept: 2, operationClass: 'non-destructive-effects', undone: 1 });
  });

  it('leaves CR3\u2019s strength aggregate alone', async () => {
    const storage = memoryStorage();
    const { manager } = serialLockManager();
    await recordAgentTasteStrengthPermilleDurablyV2('non-destructive-effects', 1_500, storage);
    const before = inspectAgentTasteLedgerV2(storage).rows[0];

    await recordAgentTasteVerdictSerializedV2('non-destructive-effects', 'kept', { lockManager: manager, storage });

    const after = inspectAgentTasteLedgerV2(storage).rows[0];
    expect(after?.strengthSamples).toBe(before?.strengthSamples);
    expect(after?.strengthSumPermille).toBe(before?.strengthSumPermille);
    expect(after?.kept).toBe((before?.kept ?? 0) + 1);
  });

  it('refuses without writing when there is no Web Locks channel', async () => {
    const storage = memoryStorage();
    const result = await recordAgentTasteVerdictSerializedV2('non-destructive-effects', 'kept', {
      lockManager: null,
      storage,
    });
    expect(result).toEqual({ code: 'taste-lock-unavailable', ok: false });
    expect(storage.writes).toEqual([]);
  });

  it('refuses without writing when the lock cannot be taken', async () => {
    const storage = memoryStorage();
    const rejecting = {
      request: <T,>(): Promise<T> => Promise.reject(new Error('AbortError')),
    };

    const result = await recordAgentTasteVerdictSerializedV2('non-destructive-effects', 'kept', {
      lockManager: rejecting,
      storage,
    });
    expect(result).toEqual({ code: 'taste-lock-unavailable', ok: false });
    expect(storage.writes).toEqual([]);
  });

  it('keeps every storage refusal a code, and leaves a malformed document on disk', async () => {
    const malformed = memoryStorage({ [AGENT_TASTE_LEDGER_STORAGE_KEY]: '{ not json' });
    const { manager } = serialLockManager();
    expect(await recordAgentTasteVerdictSerializedV2('non-destructive-effects', 'kept', {
      lockManager: manager,
      storage: malformed,
    })).toEqual({ code: 'taste-ledger-malformed', ok: false });
    expect(malformed.writes).toEqual([]);
    expect(malformed.getItem(AGENT_TASTE_LEDGER_STORAGE_KEY)).toBe('{ not json');

    const noStorage = await recordAgentTasteVerdictSerializedV2('non-destructive-effects', 'kept', {
      lockManager: serialLockManager().manager,
      storage: null,
    });
    expect(noStorage).toEqual({ code: 'taste-storage-unavailable', ok: false });

    const unknownClass = await recordAgentTasteVerdictSerializedV2('file-export', 'kept', {
      lockManager: serialLockManager().manager,
      storage: memoryStorage(),
    });
    expect(unknownClass).toEqual({ code: 'taste-verdict-ignored', ok: false });
  });
});
