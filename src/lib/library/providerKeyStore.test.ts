import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BROWSER_PROVIDER_IDS,
  MAX_PROVIDER_KEY_CHARS,
  MIN_PROVIDER_KEY_CHARS,
  clearProviderKeys,
  forgetProviderKey,
  getProviderKey,
  listStoredProviders,
  setProviderKey, readStoredProviderListing,
} from './providerKeyStore';
import { installPlatformHost, webPlatformHost, type PlatformHost, type PlatformKeysSection } from '@/lib/platform/host/platformHost';
import { indexedDbProviderKeyRows, migrateProviderKeysToHost, type ProviderKeyRows } from './providerKeyMigration';

/**
 * A plausible opaque key that is deliberately NOT vendor-shaped. The build-time
 * key-shape rule fails any artifact carrying a real key literal, and a test file
 * is source too — so every fixture here is shaped like a key without being one.
 */
const KEY = 'zzzz0000-1111-2222-3333-444455556666';
const OTHER_KEY = 'yyyy9999-8888-7777-6666-555544443333';

/** Reads one raw row, to prove what the durable record actually holds. */
function readRaw(id: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('gimpshop-library');
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('providerKeys')) {
        db.createObjectStore('providerKeys', { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      const read = db.transaction('providerKeys', 'readonly').objectStore('providerKeys').get(id);
      read.onsuccess = () => {
        db.close();
        resolve(read.result as unknown);
      };
      read.onerror = () => {
        db.close();
        reject(read.error ?? new Error('raw read failed'));
      };
    };
    request.onerror = () => reject(request.error ?? new Error('raw open failed'));
  });
}

/** Writes a raw (unvalidated) row, to exercise corrupt-record tolerance. */
function putRaw(value: unknown, version?: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('gimpshop-library', version);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('projects')) {
        db.createObjectStore('projects', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('recentAssets')) {
        db.createObjectStore('recentAssets', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('providerKeys')) {
        db.createObjectStore('providerKeys', { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('providerKeys', 'readwrite');
      tx.objectStore('providerKeys').put(value as never);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('raw put failed'));
      };
    };
    request.onerror = () => reject(request.error ?? new Error('raw open failed'));
  });
}

async function currentLibrarySchema(): Promise<{ version: number; stores: string[]; creativeIndexes: string[]; continuityIndexes: string[] }> {
  const request = indexedDB.open('gimpshop-library');
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('schema open failed'));
  });
  const schema = {
    version: db.version,
    stores: [...db.objectStoreNames].sort(),
    creativeIndexes: [...db.transaction('creativeExamples', 'readonly').objectStore('creativeExamples').indexNames].sort(),
    continuityIndexes: [...db.transaction('creativeContinuity', 'readonly').objectStore('creativeContinuity').indexNames].sort(),
  };
  db.close();
  return schema;
}

/** Seeds a v2 database (records and all) so the module's open runs v2 → v3. */
function seedVersion2Library(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('gimpshop-library', 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('projects', { keyPath: 'id' });
      db.createObjectStore('recentAssets', { keyPath: 'id' });
    };
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('recentAssets', 'readwrite');
      tx.objectStore('recentAssets').put({ id: 'image:hero.png', updatedAt: 7 } as never);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('v2 seed failed'));
      };
    };
    request.onerror = () => reject(request.error ?? new Error('v2 open failed'));
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
});

describe('provider key store', () => {
  it('round-trips a key and reports the provider as stored', async () => {
    await setProviderKey('openai', KEY);

    expect(await getProviderKey('openai')).toBe(KEY);
    expect(await listStoredProviders()).toEqual(['openai']);
  });

  it('creates the complete v12 schema through the public provider-key entry', async () => {
    await setProviderKey('openai', KEY);

    expect(await currentLibrarySchema()).toEqual({
      version: 12,
      stores: ['creativeContinuity', 'creativeExamples', 'documentThumbnails', 'imageCohorts', 'imageCollectionItems', 'imageCollectionSources', 'imageCollectionSpool', 'imageCollections', 'imageMethods', 'projectFileHandles', 'projectPictures', 'projects', 'providerKeys', 'recentAssets'],
      creativeIndexes: ['assignmentId', 'projectId'],
      continuityIndexes: ['assignmentId', 'projectId'],
    });
    expect(await getProviderKey('openai')).toBe(KEY);
  });

  it('keeps the two providers independent and lists them in canonical order', async () => {
    await setProviderKey('gemini', OTHER_KEY);
    await setProviderKey('openai', KEY);

    expect(await getProviderKey('gemini')).toBe(OTHER_KEY);
    expect(await getProviderKey('openai')).toBe(KEY);
    expect(await listStoredProviders()).toEqual([...BROWSER_PROVIDER_IDS]);
  });

  it('replaces a previous key rather than accumulating rows', async () => {
    await setProviderKey('openai', KEY);
    await setProviderKey('openai', OTHER_KEY);

    expect(await getProviderKey('openai')).toBe(OTHER_KEY);
    expect(await listStoredProviders()).toEqual(['openai']);
  });

  it('reads a missing key as null rather than throwing', async () => {
    expect(await getProviderKey('openai')).toBeNull();
    expect(await listStoredProviders()).toEqual([]);
  });

  it('trims surrounding whitespace from a pasted key before storing it', async () => {
    await setProviderKey('openai', `\n  ${KEY}\t `);

    expect(await getProviderKey('openai')).toBe(KEY);
    expect(await readRaw('openai')).toEqual({ id: 'openai', key: KEY });
  });

  it.each([
    ['empty', ''],
    ['whitespace only', '   \n '],
    ['too short', 'a'.repeat(MIN_PROVIDER_KEY_CHARS - 1)],
    ['too long', 'a'.repeat(MAX_PROVIDER_KEY_CHARS + 1)],
    ['interior space', `${KEY.slice(0, 10)} ${KEY.slice(10)}`],
    ['interior newline', `${KEY.slice(0, 10)}\n${KEY.slice(10)}`],
    ['control character', `${KEY.slice(0, 10)}\u0007${KEY.slice(10)}`],
    ['zero-width format character', `${KEY.slice(0, 10)}\u200b${KEY.slice(10)}`],
  ])('refuses a %s key and stores nothing', async (_label, candidate) => {
    await expect(setProviderKey('openai', candidate)).rejects.toThrow(/provider key must be/i);
    expect(await getProviderKey('openai')).toBeNull();
  });

  it('accepts a key at each length bound', async () => {
    await setProviderKey('openai', 'a'.repeat(MIN_PROVIDER_KEY_CHARS));
    expect(await getProviderKey('openai')).toHaveLength(MIN_PROVIDER_KEY_CHARS);

    await setProviderKey('gemini', 'b'.repeat(MAX_PROVIDER_KEY_CHARS));
    expect(await getProviderKey('gemini')).toHaveLength(MAX_PROVIDER_KEY_CHARS);
  });

  it('validates by shape alone, accepting a key with no recognizable vendor prefix', async () => {
    // The build-time rule forbids a key-shaped literal in shipped source, so this
    // module must never learn a vendor's prefix. A key it cannot classify is
    // still a key.
    await setProviderKey('openai', '0123456789012345678901234567890123456789');

    expect(await getProviderKey('openai')).toBe('0123456789012345678901234567890123456789');
  });

  it('never puts the key value in a rejection message', async () => {
    const secret = `${KEY} ${KEY}`;

    const error = await setProviderKey('openai', secret).catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(Error);
    // Both the whole rejected input and the fragment that would survive a naive
    // "first token" echo: a key leaks just as completely in halves.
    expect(String(error)).not.toContain(secret);
    expect(String(error)).not.toContain(KEY);
    expect((error as Error).stack ?? '').not.toContain(KEY);
  });

  it('never logs the key value on any path', async () => {
    const consoleSpies = {
      debug: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };
    vi.stubGlobal('console', consoleSpies);

    await setProviderKey('openai', KEY);
    await getProviderKey('openai');
    await listStoredProviders();
    await setProviderKey('openai', 'too short').catch(() => undefined);
    await forgetProviderKey('openai');

    const written = Object.values(consoleSpies).flatMap((spy) => spy.mock.calls.flat());
    expect(written.map((value) => String(value)).join('\n')).not.toContain(KEY);
    // Stricter than the scan above, and the reason the scan can stay simple:
    // this module has no diagnostic voice at all, so there is no log line a
    // future change could quietly widen into a key.
    expect(written).toEqual([]);
  });

  it('forgets one provider without disturbing the other', async () => {
    await setProviderKey('openai', KEY);
    await setProviderKey('gemini', OTHER_KEY);

    await expect(forgetProviderKey('openai')).resolves.toBe(true);

    expect(await getProviderKey('openai')).toBeNull();
    expect(await readRaw('openai')).toBeUndefined();
    expect(await getProviderKey('gemini')).toBe(OTHER_KEY);
    expect(await listStoredProviders()).toEqual(['gemini']);
  });

  it('empties every stored key in place, leaving the durable database intact', async () => {
    await setProviderKey('openai', KEY);
    await setProviderKey('gemini', OTHER_KEY);

    await expect(clearProviderKeys()).resolves.toBe(true);

    expect(await listStoredProviders()).toEqual([]);
    expect(await getProviderKey('openai')).toBeNull();
    expect(await getProviderKey('gemini')).toBeNull();
    // The database itself survives: an account erase is not a project deletion.
    expect(await readRaw('openai')).toBeUndefined();
  });

  it('reads a corrupt or tampered row as no key at all', async () => {
    // Fail closed: a row that no longer passes the write contract must never be
    // handed to a transport just because it is durable.
    await putRaw({ id: 'openai', key: 42 });
    expect(await getProviderKey('openai')).toBeNull();

    await putRaw({ id: 'openai', key: 'short' });
    expect(await getProviderKey('openai')).toBeNull();

    await putRaw({ id: 'openai' });
    expect(await getProviderKey('openai')).toBeNull();
  });

  it('ignores a row stored under an unrecognized provider id', async () => {
    await putRaw({ id: 'anthropic', key: KEY });

    expect(await listStoredProviders()).toEqual([]);
  });

  it('adds the store in place when opening a version 2 database, keeping its records', async () => {
    await seedVersion2Library();

    // The first module open runs the v2 → v3 upgrade, which creates the store
    // and rewrites nothing.
    await setProviderKey('openai', KEY);

    expect(await getProviderKey('openai')).toBe(KEY);
    const surviving = await new Promise<unknown>((resolve, reject) => {
      const request = indexedDB.open('gimpshop-library');
      request.onsuccess = () => {
        const db = request.result;
        const read = db.transaction('recentAssets', 'readonly').objectStore('recentAssets').get('image:hero.png');
        read.onsuccess = () => {
          db.close();
          resolve(read.result as unknown);
        };
        read.onerror = () => {
          db.close();
          reject(read.error ?? new Error('post-upgrade read failed'));
        };
      };
      request.onerror = () => reject(request.error ?? new Error('post-upgrade open failed'));
    });
    expect(surviving).toEqual({ id: 'image:hero.png', updatedAt: 7 });
  });

  it('fails closed when IndexedDB is unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined);

    await expect(setProviderKey('openai', KEY)).rejects.toThrow(/IndexedDB is unavailable/);
    expect(await getProviderKey('openai')).toBeNull();
    expect(await listStoredProviders()).toEqual([]);
    // Nothing was ever written, so both kill paths are trivially satisfied.
    await expect(forgetProviderKey('openai')).resolves.toBe(true);
    await expect(clearProviderKeys()).resolves.toBe(true);
  });
});

// The provider-key store on the desktop shell: with `getPlatformHost().keys` present every call
// goes to the shell (after the one-time move), and IndexedDB is never written. With no `keys`
// section (the web) it is the IndexedDB store, unchanged. Synthetic SENTINEL keys only; every
// thrown error and console call is searched for them.
//
// `providerKeyNeverLeaves.test.ts` pins the five surfaces a key must never reach (project file,
// run report, receipt, export, cloud backup) for a key read through `getProviderKey`. On desktop
// that read returns the same string from the shell instead of IndexedDB, and nothing in those five
// surfaces calls the store, so the same sentinel reasoning holds; the last test here pins that
// `getProviderKey` on desktop hands back exactly the shell's value and writes nothing to the page.
describe('providerKeyStore.host', () => {
  const SENTINEL = 'SENTINEL-hoststore-0000111122223333';
  const SENTINEL_2 = 'SENTINEL-hoststore-4444555566667777';

  function fakeKeys(initial: Record<string, string> = {}) {
    const held = new Map(Object.entries(initial));
    const faults = { unavailable: false };
    const no = { ok: false as const, code: 'unavailable' as const };
    const spies = {
      list: vi.fn(async () => (faults.unavailable ? no : { ok: true as const, value: { providers: BROWSER_PROVIDER_IDS.filter(provider => held.has(provider)) } })),
      get: vi.fn(async ({ provider }: { provider: string }) => (faults.unavailable ? no : { ok: true as const, value: { value: held.get(provider) ?? null } })),
      set: vi.fn(async ({ provider, value }: { provider: string; value: string }) => {
        if (faults.unavailable) return no;
        held.set(provider, value);
        return { ok: true as const, value: null };
      }),
      forget: vi.fn(async ({ provider }: { provider: string }) => {
        if (faults.unavailable) return no;
        held.delete(provider);
        return { ok: true as const, value: null };
      }),
    };
    return { keys: spies as unknown as PlatformKeysSection, spies, held, faults };
  }

  function installDesktop(keys: PlatformKeysSection): void {
    installPlatformHost({ ...webPlatformHost, keys } as PlatformHost);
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
    installPlatformHost(webPlatformHost);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('provider keys on the web (no keys section)', () => {
    it('stay in IndexedDB exactly as before', async () => {
      await setProviderKey('openai', SENTINEL);
      expect(await indexedDbProviderKeyRows.read('openai')).toEqual({ id: 'openai', key: SENTINEL });
      expect(await getProviderKey('openai')).toBe(SENTINEL);
      expect(await listStoredProviders()).toEqual(['openai']);
      expect(await forgetProviderKey('openai')).toBe(true);
      expect(await indexedDbProviderKeyRows.read('openai')).toBeUndefined();
    });
  });

  describe('provider keys on the desktop shell', () => {
    it('set, get, list, forget and clear go to the shell; IndexedDB is never written', async () => {
      const host = fakeKeys();
      installDesktop(host.keys);
      await setProviderKey('openai', `  ${SENTINEL}  `);
      await setProviderKey('gemini', SENTINEL_2);
      expect(host.spies.set).toHaveBeenCalledWith({ provider: 'openai', value: SENTINEL });
      expect(await indexedDbProviderKeyRows.read('openai')).toBeUndefined();
      expect(await getProviderKey('openai')).toBe(SENTINEL);
      expect(await readStoredProviderListing()).toEqual({ status: 'listed', providers: ['openai', 'gemini'] });
      expect(await forgetProviderKey('openai')).toBe(true);
      expect(host.held.has('openai')).toBe(false);
      expect(await clearProviderKeys()).toBe(true);
      expect(host.held.size).toBe(0);
      expect(JSON.stringify(consoleCalls)).not.toContain('SENTINEL');
    });

    it('an old IndexedDB row (as main writes it today) reads unchanged and is moved on the first call', async () => {
      await setProviderKey('openai', SENTINEL); // web host: the shape main writes today
      const host = fakeKeys();
      installDesktop(host.keys);
      expect(await getProviderKey('openai')).toBe(SENTINEL);
      expect(host.held.get('openai')).toBe(SENTINEL);
      expect(await indexedDbProviderKeyRows.read('openai')).toBeUndefined();
    });

    it('when the shell cannot store, set throws without the value and never falls back to IndexedDB', async () => {
      const host = fakeKeys();
      host.faults.unavailable = true;
      installDesktop(host.keys);
      const error = await setProviderKey('openai', SENTINEL).then(() => null, (thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(Error);
      expect(String((error as Error).message)).not.toContain('SENTINEL');
      expect(await indexedDbProviderKeyRows.read('openai')).toBeUndefined();
      expect(await readStoredProviderListing()).toEqual({ status: 'unreadable' });
      expect(await getProviderKey('openai')).toBeNull();
    });

    it('a key the move could not move stays usable from IndexedDB, and Forget removes both copies', async () => {
      await setProviderKey('openai', SENTINEL); // web host
      const host = fakeKeys();
      host.faults.unavailable = true; // e.g. a rebuilt app whose Keychain access is refused
      installDesktop(host.keys);
      expect(await getProviderKey('openai')).toBe(SENTINEL);
      expect(await indexedDbProviderKeyRows.read('openai')).toEqual({ id: 'openai', key: SENTINEL });
      host.faults.unavailable = false;
      expect(await readStoredProviderListing()).toEqual({ status: 'listed', providers: ['openai'] });
      expect(await forgetProviderKey('openai')).toBe(true);
      expect(await indexedDbProviderKeyRows.read('openai')).toBeUndefined();
      expect(await getProviderKey('openai')).toBeNull();
    });

    it('a new key saved on desktop replaces the older page copy, so the next start cannot bring it back', async () => {
      await setProviderKey('openai', SENTINEL); // web host
      const host = fakeKeys();
      host.faults.unavailable = true;
      installDesktop(host.keys);
      await getProviderKey('openai'); // move fails, page copy kept
      host.faults.unavailable = false;
      await setProviderKey('openai', SENTINEL_2);
      expect(await indexedDbProviderKeyRows.read('openai')).toBeUndefined();
      expect(await getProviderKey('openai')).toBe(SENTINEL_2);
    });

    it('the provider turn read returns exactly the shell value and writes nothing to the page', async () => {
      const host = fakeKeys({ gemini: SENTINEL_2 });
      installDesktop(host.keys);
      expect(await getProviderKey('gemini')).toBe(SENTINEL_2);
      expect(host.spies.set).not.toHaveBeenCalled();
      expect(await indexedDbProviderKeyRows.read('gemini')).toBeUndefined();
    });
  });
});

describe('providerKeyMigration', () => {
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
});
