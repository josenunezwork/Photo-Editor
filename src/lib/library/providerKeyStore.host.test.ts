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

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installPlatformHost, webPlatformHost, type PlatformHost, type PlatformKeysSection } from '@/lib/platform/host/platformHost';

import { indexedDbProviderKeyRows } from './providerKeyMigration';
import {
  BROWSER_PROVIDER_IDS,
  clearProviderKeys,
  forgetProviderKey,
  getProviderKey,
  listStoredProviders,
  readStoredProviderListing,
  setProviderKey,
} from './providerKeyStore';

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
