import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PlatformKeysSection } from '@/lib/platform/host/platformHost';

import { indexedDbProviderKeyRows, migrateProviderKeysToHost, type ProviderKeyRows } from './providerKeyMigration';
import { BROWSER_PROVIDER_IDS, MAX_PROVIDER_KEY_CHARS, MIN_PROVIDER_KEY_CHARS } from './providerKeyStore';

/** Synthetic keys only; every outcome, error and console call is searched for the marker. */
const SENTINEL = 'SENTINEL-migrate-0000111122223333';
const SENTINEL_2 = 'SENTINEL-migrate-4444555566667777';

const isStorable = (value: unknown): value is string => typeof value === 'string'
  && value.length >= MIN_PROVIDER_KEY_CHARS && value.length <= MAX_PROVIDER_KEY_CHARS && !/[\s\p{Cc}\p{Cf}]/u.test(value);
const options = (rows?: ProviderKeyRows) => ({ providers: BROWSER_PROVIDER_IDS, isStorable, ...(rows ? { rows } : {}) });

/** The shell's `keys` section as the renderer sees it, over an in-memory map. */
function fakeKeys(initial: Record<string, string> = {}) {
  const held = new Map(Object.entries(initial));
  const faults = { setFails: false, getLies: false, getFails: false };
  const keys = {
    list: vi.fn(async () => ({ ok: true as const, value: { providers: BROWSER_PROVIDER_IDS.filter(provider => held.has(provider)) } })),
    get: vi.fn(async ({ provider }: { provider: string }) => {
      if (faults.getFails) return { ok: false as const, code: 'unavailable' as const };
      const value = held.get(provider) ?? null;
      return { ok: true as const, value: { value: faults.getLies && value !== null ? `${value.slice(0, -1)}X` : value } };
    }),
    set: vi.fn(async ({ provider, value }: { provider: string; value: string }) => {
      if (faults.setFails) return { ok: false as const, code: 'unavailable' as const };
      held.set(provider, value);
      return { ok: true as const, value: null };
    }),
    forget: vi.fn(async ({ provider }: { provider: string }) => { held.delete(provider); return { ok: true as const, value: null }; }),
  };
  return { keys: keys as unknown as PlatformKeysSection, spies: keys, held, faults };
}

/** Writes a row exactly as main's `setProviderKey` writes it today: `{ id, key }` in `providerKeys`. */
async function putOldShapeRow(id: string, key: unknown): Promise<void> {
  const { setProviderKey } = await import('./providerKeyStore');
  if (typeof key === 'string' && isStorable(key)) {
    await setProviderKey(id as 'openai', key);
    return;
  }
  // A row the write contract would refuse (tampered or older): written raw.
  await setProviderKey(id as 'openai', 'placeholder-key-000000000000');
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('gimpshop-library');
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('providerKeys', 'readwrite');
      tx.objectStore('providerKeys').put({ id, key } as never);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(new Error('raw put failed')); };
    };
    request.onerror = () => reject(new Error('raw open failed'));
  });
}

const consoleCalls: unknown[][] = [];

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  consoleCalls.length = 0;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => { consoleCalls.push(args); });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function expectNoSentinel(...values: unknown[]): void {
  for (const value of values) expect(JSON.stringify(value) ?? '').not.toContain('SENTINEL');
  expect(JSON.stringify(consoleCalls)).not.toContain('SENTINEL');
}

describe('moving page keys into the shell', () => {
  it('moves an old-shape row: set, verified read-back, then the IndexedDB copy is deleted', async () => {
    await putOldShapeRow('openai', SENTINEL);
    await putOldShapeRow('gemini', SENTINEL_2);
    const host = fakeKeys();
    const outcome = await migrateProviderKeysToHost(host.keys, options());
    expect(outcome).toEqual({ moved: 2, kept: 0 });
    expect(host.held.get('openai')).toBe(SENTINEL);
    expect(host.held.get('gemini')).toBe(SENTINEL_2);
    expect(await indexedDbProviderKeyRows.read('openai')).toBeUndefined();
    expect(await indexedDbProviderKeyRows.read('gemini')).toBeUndefined();
    expectNoSentinel(outcome);
  });

  it('keeps the IndexedDB copy when the read-back differs', async () => {
    await putOldShapeRow('openai', SENTINEL);
    const host = fakeKeys();
    host.faults.getLies = true;
    const outcome = await migrateProviderKeysToHost(host.keys, options());
    expect(outcome).toEqual({ moved: 0, kept: 1 });
    expect(await indexedDbProviderKeyRows.read('openai')).toEqual({ id: 'openai', key: SENTINEL });
    expectNoSentinel(outcome);
  });

  it('keeps the IndexedDB copy when the read-back fails or the set is refused', async () => {
    await putOldShapeRow('openai', SENTINEL);
    const refused = fakeKeys();
    refused.faults.setFails = true;
    expect(await migrateProviderKeysToHost(refused.keys, options())).toEqual({ moved: 0, kept: 1 });
    const unreadable = fakeKeys();
    unreadable.faults.getFails = true;
    expect(await migrateProviderKeysToHost(unreadable.keys, options())).toEqual({ moved: 0, kept: 1 });
    expect(await indexedDbProviderKeyRows.read('openai')).toEqual({ id: 'openai', key: SENTINEL });
  });

  it('a crash between the set and the delete is safe: both copies agree, and the next start finishes the move', async () => {
    await putOldShapeRow('openai', SENTINEL);
    const host = fakeKeys();
    const crashing: ProviderKeyRows = { read: indexedDbProviderKeyRows.read, remove: async () => { throw new Error('tab closed'); } };
    expect(await migrateProviderKeysToHost(host.keys, options(crashing))).toEqual({ moved: 0, kept: 1 });
    expect(host.held.get('openai')).toBe(SENTINEL);
    expect(await indexedDbProviderKeyRows.read('openai')).toEqual({ id: 'openai', key: SENTINEL });
    // Next start.
    expect(await migrateProviderKeysToHost(host.keys, options())).toEqual({ moved: 1, kept: 0 });
    expect(host.held.get('openai')).toBe(SENTINEL);
    expect(await indexedDbProviderKeyRows.read('openai')).toBeUndefined();
  });

  it('never overwrites a different key the person already saved in the shell', async () => {
    await putOldShapeRow('openai', SENTINEL);
    const host = fakeKeys({ openai: SENTINEL_2 });
    expect(await migrateProviderKeysToHost(host.keys, options())).toEqual({ moved: 0, kept: 1 });
    expect(host.spies.set).not.toHaveBeenCalled();
    expect(host.held.get('openai')).toBe(SENTINEL_2);
    expect(await indexedDbProviderKeyRows.read('openai')).toEqual({ id: 'openai', key: SENTINEL });
  });

  it('leaves a row that fails the key rule in place and never sends it', async () => {
    await putOldShapeRow('openai', 'SENTINEL short');
    const host = fakeKeys();
    expect(await migrateProviderKeysToHost(host.keys, options())).toEqual({ moved: 0, kept: 1 });
    expect(host.spies.set).not.toHaveBeenCalled();
    expect(await indexedDbProviderKeyRows.read('openai')).toEqual({ id: 'openai', key: 'SENTINEL short' });
  });

  it('does nothing with an empty or unreadable page store', async () => {
    const host = fakeKeys();
    expect(await migrateProviderKeysToHost(host.keys, options())).toEqual({ moved: 0, kept: 0 });
    vi.stubGlobal('indexedDB', undefined);
    expect(await migrateProviderKeysToHost(host.keys, options())).toEqual({ moved: 0, kept: 0 });
    expect(host.spies.set).not.toHaveBeenCalled();
  });
});
