import {
  clearCreativeExampleDataV1,
  clearProjectSyncConsentsV1,
  clearRecentAssets,
} from '@/lib/library/libraryDb';
import { clearProviderKeys } from '@/lib/library/providerKeyStore';

// Exact GIMPshop-owned names only. Do not enumerate origin databases here:
// account cleanup must not gain authority over other apps sharing an origin.
//
// Every database listed here is a byproduct of a session — recovery
// checkpoints, automation memory and jobs, agent run history (which retains the
// user's own typed goal text), reviewed spatial masks, and generated reference
// objects (up to 256 MiB). None of them has another cleanup path.
//
// `gimpshop-library` and `gimpshop-library-tiles` are deliberately NOT here:
// they hold the user's durable saved projects, and an account-level erase is
// not a project-deletion command. Two *side tables* inside the library database
// are not durable projects, though, so they are emptied in place below: the
// recents table (thumbnails plus re-grantable `FileSystemFileHandle`s) and the
// ADR 0046 BYO-key table (the user's own provider credentials, for which an
// account erase is one of the two documented kill paths).
// ADR 0078's creative examples/events are a third private companion side table.
const PRIVATE_DATABASES = [
  'gimpshop-recovery',
  'gimpshop-tile-checkpoints',
  'gimpshop-automation-memory',
  'gimpshop-automation-jobs',
  'gimpshop-agent-run-history',
  'gimpshop-agent-project-fanout',
  'gimpshop-spatial-masks',
  'gimpshop-generated-references',
  'gimpshop-batch-result-previews',
  'gimpshop-project-consistency',
  'gimpshop-brand-kits',
  'gimpshop-project-deliveries',
] as const;

/** Sent before the databases go, for work that outlives the editor's screens and could write one back. */
export const WORKSPACE_ERASE_EVENT = 'gimpshop:workspace-erase';

function isGimpshopKey(key: string): boolean {
  return key.startsWith('gimpshop:') || key.startsWith('gimpshop.');
}

function clearGimpshopStorage(storage: Storage): void {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key && isGimpshopKey(key)) keys.push(key);
  }
  keys.forEach((key) => storage.removeItem(key));
}

function deleteDatabase(name: string): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(true);

  return new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(name);
    let settled = false;
    const finish = (deleted: boolean) => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timeout);
      resolve(deleted);
    };
    const timeout = globalThis.setTimeout(() => finish(false), 2_000);
    request.onsuccess = () => finish(true);
    request.onerror = () => finish(false);
    request.onblocked = () => finish(false);
  });
}

export interface LocalWorkspaceEraseResult {
  complete: boolean;
}

/**
 * Best-effort privacy cleanup used only after the editor has been unmounted.
 * It deliberately targets GIMPshop-owned keys/databases and leaves unrelated
 * origin data alone. Saved Library projects survive by design; see the note on
 * `PRIVATE_DATABASES`.
 */
export async function eraseLocalWorkspaceData(): Promise<LocalWorkspaceEraseResult> {
  globalThis.dispatchEvent?.(new Event(WORKSPACE_ERASE_EVENT));
  let storageCleared = true;
  try {
    clearGimpshopStorage(window.localStorage);
  } catch {
    storageCleared = false;
  }
  try {
    clearGimpshopStorage(window.sessionStorage);
  } catch {
    storageCleared = false;
  }
  const [
    deletedDatabases,
    recentAssetsCleared,
    providerKeysCleared,
    creativeExamplesCleared,
    projectSyncConsentsCleared,
  ] = await Promise.all([
    Promise.all(PRIVATE_DATABASES.map(deleteDatabase)),
    clearRecentAssets(),
    clearProviderKeys(),
    clearCreativeExampleDataV1(),
    clearProjectSyncConsentsV1().then((result) => result.complete, () => false),
  ]);
  return {
    complete: storageCleared
      && recentAssetsCleared
      && providerKeysCleared
      && creativeExamplesCleared
      && projectSyncConsentsCleared
      && deletedDatabases.every(Boolean),
  };
}
