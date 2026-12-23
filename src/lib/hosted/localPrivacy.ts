import { removeUnusedImportedOriginals } from '@/lib/library/importedOriginals';
import {
  clearCreativeExampleDataV1,
  clearProjectSyncConsentsV1,
  clearRecentAssets,
  openCreativeExampleDatabaseV1,
} from '@/lib/library/libraryDb';
import { clearProviderKeys } from '@/lib/library/providerKeyStore';
import { localStoreNamed, localStoresOf, type ErasedLibraryTable, type LocalStore } from '@/lib/platform/localStores';

/** Sent before the databases go, for work that outlives the editor's screens and could write one back. */
export const WORKSPACE_ERASE_EVENT = 'gimpshop:workspace-erase';

const DELETE_TIMEOUT_MS = 2_000;
/** Each open window holds one lock per name here; pages and undo records carry the lock's owner in their name. */
const WINDOW_LOCKS = ['gimpshop-photo-pages-session:', 'gimpshop-undo-spill-session:'] as const;

export type LocalWorkspaceEraseResult =
  | { readonly complete: true }
  /** `remaining` names, in the person's words, what is still in this browser. */
  | { readonly complete: false; readonly remaining: readonly string[] };

function clearOwnedKeys(storage: Storage): void {
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
  for (const key of keys) if (key && localStoreNamed('key', key)) storage.removeItem(key);
}

/** Blocked is not failed yet: a connection in this window closes a moment later. Only the deadline settles it. */
function deleteDatabase(name: string): Promise<boolean> {
  return new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(name);
    const timeout = globalThis.setTimeout(() => resolve(false), DELETE_TIMEOUT_MS);
    const finish = (deleted: boolean) => { globalThis.clearTimeout(timeout); resolve(deleted); };
    request.onsuccess = () => finish(true);
    request.onerror = () => finish(false);
  });
}

async function databaseNames(): Promise<string[]> {
  return (await indexedDB.databases?.() ?? []).flatMap(({ name }) => name ? [name] : []);
}

/** Lock owners of other open windows. Their pages hold work that is on screen there, so an erase here leaves them. */
async function ownersInOtherWindows(): Promise<readonly string[]> {
  const locks = globalThis.navigator?.locks;
  if (typeof locks?.query !== 'function') return [];
  const probe = `gimpshop-erase:${crypto.randomUUID()}`;
  const { held = [] } = await locks.request(probe, () => locks.query());
  const self = held.find(lock => lock.name === probe)?.clientId;
  return held.flatMap(({ name = '', clientId }) => {
    const prefix = WINDOW_LOCKS.find(start => name.startsWith(start));
    return prefix && clientId !== self ? [name.slice(prefix.length)] : [];
  });
}

async function eraseDatabase(store: LocalStore, openElsewhere: readonly string[]): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return true;
  // Every window's undo records share one database, so it stays while another window is working.
  if (store.name === 'gimpshop-undo-spill' && openElsewhere.length > 0) return !(await databaseNames()).includes(store.name);
  if (!store.family) return deleteDatabase(store.name);
  const names = (await databaseNames()).filter(name => name.startsWith(store.name));
  const removed = await Promise.all(names.map(name => !openElsewhere.some(owner => name.includes(owner)) && deleteDatabase(name)));
  return removed.every(Boolean);
}

/** Empties the folder and leaves it: code that already opened it in this window can go on using it. */
async function eraseFolder(store: LocalStore, openElsewhere: readonly string[]): Promise<boolean> {
  if (store.name === 'gimpshop-imported-originals') return removeUnusedImportedOriginals(openCreativeExampleDatabaseV1, null);
  const root = await globalThis.navigator?.storage?.getDirectory?.();
  if (!root) return true;
  const present: string[] = [];
  for await (const name of root.keys()) present.push(name);
  if (!present.includes(store.name)) return true;
  const folder = await root.getDirectoryHandle(store.name);
  const files: string[] = [];
  for await (const name of folder.keys()) files.push(name);
  let complete = true;
  for (const name of files) {
    if (openElsewhere.some(owner => name.includes(owner))) { complete = false; continue; }
    try { await folder.removeEntry(name, { recursive: true }); } catch { complete = false; }
  }
  return complete;
}

const LIBRARY_TABLE_ERASERS: Record<ErasedLibraryTable, () => Promise<boolean>> = {
  recentAssets: clearRecentAssets,
  providerKeys: clearProviderKeys,
  creativeExamples: clearCreativeExampleDataV1,
  projectSyncConsents: async () => (await clearProjectSyncConsentsV1()).complete,
};

async function eraseStore(store: LocalStore, openElsewhere: readonly string[]): Promise<boolean> {
  switch (store.kind) {
    case 'indexeddb': return eraseDatabase(store, openElsewhere);
    case 'opfs': return eraseFolder(store, openElsewhere);
    case 'library-table': return LIBRARY_TABLE_ERASERS[store.name as ErasedLibraryTable]();
    case 'key': return true; // Cleared before and after everything else, below.
    case 'cache': return !(await globalThis.caches?.keys() ?? []).includes(store.name) || globalThis.caches.delete(store.name);
  }
}

/**
 * Erases every store `localStores.ts` does not mark as kept, after the editor has been unmounted. It touches only
 * GIMPshop's own names, never another app's data on this origin or a file outside the browser's storage. It never
 * rejects, and it reports complete only when a second look finds nothing left.
 */
export async function eraseLocalWorkspaceData(): Promise<LocalWorkspaceEraseResult> {
  globalThis.dispatchEvent?.(new Event(WORKSPACE_ERASE_EVENT));
  const remaining = new Set<string>();
  const clearKeys = () => {
    for (const read of [() => window.localStorage, () => window.sessionStorage]) {
      try { clearOwnedKeys(read()); } catch { remaining.add(localStoresOf('key')[0]!.label); }
    }
  };
  clearKeys();
  const openElsewhere = await ownersInOtherWindows().catch(() => []);
  const stores = (['library-table', 'indexeddb', 'opfs', 'cache'] as const).flatMap(localStoresOf).filter(store => !store.kept);
  await Promise.all(stores.map(async (store) => {
    if (!await eraseStore(store, openElsewhere).catch(() => false)) remaining.add(store.label);
  }));
  // Work that was still finishing when the erase began may have written again.
  clearKeys();
  if (typeof indexedDB !== 'undefined') {
    for (const name of await databaseNames().catch(() => [])) {
      const store = localStoreNamed('indexeddb', name);
      if (store && !store.kept) remaining.add(store.label);
    }
  }
  return remaining.size === 0 ? { complete: true } : { complete: false, remaining: [...remaining].sort() };
}
