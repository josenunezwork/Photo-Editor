import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  EMPTY_AGENT_TASTE_LEDGER_V1,
  recordAgentTasteVerdictV1,
  serializeAgentTasteLedgerV1,
} from './agentTasteLedger';
import {
  AGENT_TASTE_LEDGER_STORAGE_KEY,
  clearAgentTasteLedgerV1,
  inspectAgentTasteLedgerV1,
  loadAgentTasteLedgerV1,
  recordAgentTasteStrengthPickDurablyV1,
  recordAgentTasteVerdictDurablyV1,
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
