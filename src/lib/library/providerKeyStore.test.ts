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
  setProviderKey,
} from './providerKeyStore';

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

  it('creates the complete v11 schema through the public provider-key entry', async () => {
    await setProviderKey('openai', KEY);

    expect(await currentLibrarySchema()).toEqual({
      version: 11,
      stores: ['creativeContinuity', 'creativeExamples', 'documentThumbnails', 'imageCohorts', 'imageCollectionItems', 'imageCollectionSources', 'imageCollectionSpool', 'imageCollections', 'imageMethods', 'projectFileHandles', 'projects', 'providerKeys', 'recentAssets'],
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
