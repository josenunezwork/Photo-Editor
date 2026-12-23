import { removeUnusedImportedOriginals } from '@/lib/library/importedOriginals';
import {
  clearCreativeExampleDataV1,
  clearProjectSyncConsentsV1,
  clearRecentAssets,
  openCreativeExampleDatabaseV1,
} from '@/lib/library/libraryDb';
import { clearProviderKeys } from '@/lib/library/providerKeyStore';
import { localStoreNamed, localStoresOf, type ErasedLibraryTable, type LocalStore, type LocalStoreKind } from '@/lib/platform/localStores';

/** Sent before the databases go, for work that outlives the editor's screens and could write one back. */
export const WORKSPACE_ERASE_EVENT = 'gimpshop:workspace-erase';

/** The only databases found by listing, so the ones a failed listing leaves unknown. */
const OPEN_PHOTO_DATABASES = 'gimpshop-resource-pages-';
const DELETE_TIMEOUT_MS = 2_000;
/** Each open window holds one lock per name here; pages and undo records carry the lock's owner in their name. */
const WINDOW_LOCKS = ['gimpshop-photo-pages-session:', 'gimpshop-undo-spill-session:'] as const;

export type LocalWorkspaceEraseResult =
  | { readonly complete: true }
  /** `remaining` names, in the person's words, what is still in this browser. */
  | { readonly complete: false; readonly remaining: readonly string[] };

/** True when none of the app's keys is left. */
function clearOwnedKeys(storage: Storage): boolean {
  const owned = () => Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(key => key !== null && localStoreNamed('key', key));
  for (const key of owned()) storage.removeItem(key!);
  return owned().length === 0;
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

/** Throws where the browser cannot list its databases: then nobody can say that nothing is left. */
async function databaseNames(): Promise<string[]> {
  return (await indexedDB.databases()).flatMap(({ name }) => name ? [name] : []);
}

/** Lock owners of other open windows. Their pages hold work that is on screen there, so an erase here leaves them.
 *  Null when the browser would not say: then every page may be in use. */
type OwnersElsewhere = readonly string[] | null;
/** A window names its first pages without an owner until its lock is granted, so those may be a live window's too. */
const maybeInUse = (name: string, openElsewhere: OwnersElsewhere) => openElsewhere === null || openElsewhere.length > 0
  && (openElsewhere.some(owner => name.includes(owner)) || !/(?:^|-)o-/.test(name));

async function ownersInOtherWindows(): Promise<OwnersElsewhere> {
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

async function eraseDatabase(store: LocalStore, openElsewhere: OwnersElsewhere): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return true;
  // Every window's undo records share one database, so it stays while another window is working.
  if (store.name === 'gimpshop-undo-spill' && openElsewhere?.length !== 0) return !(await databaseNames()).includes(store.name);
  if (!store.family) return deleteDatabase(store.name);
  const names = (await databaseNames()).filter(name => name.startsWith(store.name));
  const removed = await Promise.all(names.map(name => !maybeInUse(name, openElsewhere) && deleteDatabase(name)));
  return removed.every(Boolean);
}

/** Empties the folder and leaves it: code that already opened it in this window can go on using it. */
async function eraseFolder(store: LocalStore, openElsewhere: OwnersElsewhere): Promise<boolean> {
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
    if (maybeInUse(name, openElsewhere)) { complete = false; continue; }
    try { await folder.removeEntry(name, { recursive: true }); } catch { complete = false; }
  }
  // Work still finishing in this window may have written one more.
  for await (const _left of folder.keys()) return false;
  return complete;
}

const LIBRARY_TABLE_ERASERS: Record<ErasedLibraryTable, () => Promise<boolean>> = {
  recentAssets: clearRecentAssets,
  providerKeys: clearProviderKeys,
  creativeExamples: clearCreativeExampleDataV1,
  projectSyncConsents: async () => (await clearProjectSyncConsentsV1()).complete,
};

async function eraseStore(store: LocalStore, openElsewhere: OwnersElsewhere): Promise<boolean> {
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
      try { if (!clearOwnedKeys(read())) throw new Error('A key came back.'); } catch { remaining.add(localStoresOf('key')[0]!.label); }
    }
  };
  clearKeys();
  const openElsewhere = await ownersInOtherWindows().catch(() => null);
  const erase = (kinds: readonly LocalStoreKind[]) => Promise.all(kinds.flatMap(localStoresOf).filter(store => !store.kept).map(async (store) => {
    if (!await eraseStore(store, openElsewhere).catch(() => false)) remaining.add(store.label);
  }));
  // Library rows first: an image collection erased here must not keep an original photo from going.
  await erase(['library-table']);
  await erase(['indexeddb', 'opfs', 'cache']);
  // Work that was still finishing when the erase began may have written again.
  clearKeys();
  if (typeof indexedDB !== 'undefined') {
    for (const name of await databaseNames().catch(() => null) ?? [OPEN_PHOTO_DATABASES]) {
      const store = localStoreNamed('indexeddb', name);
      if (store && !store.kept) remaining.add(store.label);
    }
  }
  return remaining.size === 0 ? { complete: true } : { complete: false, remaining: [...remaining].sort() };
}
