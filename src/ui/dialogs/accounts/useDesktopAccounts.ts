// State for the desktop Power screen: which keys are stored (with their last four characters), the AI command-line
// tools' sign-in state, and the engine's setup. Nothing here holds or receives a key: Save hands the typed value to
// `providerKeyStore` and keeps nothing, and no reply carries one.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import type { DesktopAccountList, DesktopEngineSetup, DesktopKeyProvider } from '@/lib/platform/host/desktopBridgeContract';
// Loaded on use: the store is already in the app, and a static import would add exports to the boot chunks.
const keyStore = () => import('@/lib/library/providerKeyStore');

/** The key store the dialog uses; the real one routes to the shell's keychain on desktop. */
export interface AccountsKeyStore {
  readonly list: () => Promise<readonly DesktopKeyProvider[] | null>;
  readonly set: (provider: DesktopKeyProvider, value: string) => Promise<void>;
  readonly forget: (provider: DesktopKeyProvider) => Promise<boolean>;
}

export const providerKeyStoreForAccounts: AccountsKeyStore = Object.freeze({
  list: async () => {
    const listing = await (await keyStore()).readStoredProviderListing();
    return listing.status === 'listed' ? listing.providers : null;
  },
  set: async (provider: DesktopKeyProvider, value: string) => (await keyStore()).setProviderKey(provider, value),
  forget: async (provider: DesktopKeyProvider) => (await keyStore()).forgetProviderKey(provider),
});

export interface StoredKeys {
  /** Null when the store could not be read. */
  readonly saved: ReadonlySet<DesktopKeyProvider> | null;
  /** Last four characters per saved key, when the shell gives them. */
  readonly hints: Readonly<Partial<Record<DesktopKeyProvider, string>>>;
}

export interface DesktopAccountsState {
  readonly keys: StoredKeys | null;
  /** Null while loading or without an `accounts` section; `unreadable` when the shell could not answer. */
  readonly clis: DesktopAccountList | 'unreadable' | null;
  readonly checkingClis: boolean;
  /** Null without `engine.setup`, or while it loads. */
  readonly setup: DesktopEngineSetup | null;
  /** The first reads after opening (keys, tools, setup) have all answered or failed, so the rows are in place. */
  readonly loaded: boolean;
}

/** How soon an engine that has not decided what makes pictures is asked again. */
const PICTURES_RECHECK_MS = 2_000;
const EMPTY: DesktopAccountsState = Object.freeze({ keys: null, clis: null, checkingClis: false, setup: null, loaded: false });

/** Whether this host can show the Accounts dialog at all. */
export function hasDesktopAccounts(host: PlatformHost): boolean {
  return host.keys !== null || host.accounts !== null;
}

async function readKeys(host: PlatformHost, store: AccountsKeyStore): Promise<StoredKeys | null> {
  if (host.keys === null) return null;
  const [saved, described] = await Promise.all([
    store.list().catch(() => null),
    host.keys.describe({}).catch(() => null),
  ]);
  const hints: Partial<Record<DesktopKeyProvider, string>> = {};
  if (described?.ok) for (const entry of described.value.providers) hints[entry.provider] = entry.hint;
  return { saved: saved === null ? null : new Set(saved), hints };
}

async function readSetup(host: PlatformHost): Promise<DesktopEngineSetup | null> {
  const engine = host.engine;
  if (engine === null || typeof engine.setup !== 'function') return null;
  try {
    const reply = await engine.setup({});
    return reply.ok ? reply.value : null;
  } catch { return null; }
}

export function useDesktopAccounts(host: PlatformHost, store: AccountsKeyStore, open: boolean) {
  const [state, setState] = useState<DesktopAccountsState>(EMPTY);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const patch = useCallback((next: Partial<DesktopAccountsState>) => {
    if (alive.current) setState(current => ({ ...current, ...next }));
  }, []);

  // After Save or Forget the key list and the engine setup (planner choices depend on the keys) are read again.
  // A setup read older than the last configure reply is dropped, so it cannot undo a switch clicked meanwhile.
  const setupSeq = useRef(0);
  const reloadKeys = useCallback(async () => {
    const seq = setupSeq.current;
    const [keys, setup] = await Promise.all([readKeys(host, store), readSetup(host)]);
    patch(setup === null || seq !== setupSeq.current ? { keys } : { keys, setup });
  }, [host, store, patch]);

  // Check again on the helper row, and after a fresh look at the tools: only the engine setup is read again, under the same guard. False when the read failed;
  // a reply dropped because a planner switch happened meanwhile still counts as read.
  const reloadSetup = useCallback(async (): Promise<boolean> => {
    const seq = setupSeq.current;
    const setup = await readSetup(host);
    if (setup === null) return false;
    if (seq === setupSeq.current) patch({ setup });
    return true;
  }, [host, patch]);

  const checkClis = useCallback(async (fresh: boolean) => {
    const accounts = host.accounts;
    if (accounts === null) return;
    patch({ checkingClis: true });
    try {
      const ask = fresh ? accounts.refresh : accounts.list;
      let reply = await ask({ refusals: true });
      if (!reply.ok && reply.code === 'bad-request') reply = await ask({});
      patch({ clis: reply.ok ? reply.value : 'unreadable', checkingClis: false });
    } catch { patch({ clis: 'unreadable', checkingClis: false }); }
    // A tool just signed in to or installed may now do the thinking.
    if (fresh) await reloadSetup();
  }, [host, patch, reloadSetup]);

  useEffect(() => {
    if (!open) return undefined;
    patch({ loaded: false });
    const seq = setupSeq.current;
    // `loaded` belongs to this open: reads from an earlier open that settle late never mark it.
    let current = true;
    void Promise.allSettled([
      reloadKeys(),
      checkClis(false),
      readSetup(host).then(setup => { if (setup !== null && seq === setupSeq.current) patch({ setup }); }),
    ]).then(() => { if (current) patch({ loaded: true }); });
    const accounts = host.accounts;
    let detach = null as (() => void) | null;
    try { detach = accounts?.onChanged(list => patch({ clis: list })) ?? null; } catch { detach = null; }
    // Back from Terminal (after Sign in…), the rows check again.
    const onFocus = () => { void checkClis(true); };
    window.addEventListener('focus', onFocus);
    return () => {
      // Closed (or a new host): the next open starts unloaded, so its focus step waits for its own reads.
      current = false;
      patch({ loaded: false });
      window.removeEventListener('focus', onFocus);
      try { detach?.(); } catch { /* Already gone. */ }
    };
  }, [open, host, reloadKeys, checkClis, patch]);

  // The engine is starting or still deciding what makes pictures; only it can say, so it is asked again until it has.
  const checkingPictures = open && state.setup?.picturesInUse === 'checking';
  useEffect(() => {
    if (!checkingPictures) return undefined;
    let asking = false;
    const timer = window.setInterval(() => {
      if (asking) return;
      asking = true;
      void reloadSetup().finally(() => { asking = false; });
    }, PICTURES_RECHECK_MS);
    return () => { window.clearInterval(timer); };
  }, [checkingPictures, reloadSetup]);

  return {
    state,
    reloadKeys,
    reloadSetup,
    checkClis: () => checkClis(true),
    setSetup: (setup: DesktopEngineSetup) => { setupSeq.current += 1; patch({ setup }); },
  };
}
