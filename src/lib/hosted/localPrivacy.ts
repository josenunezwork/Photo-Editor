// Exact GIMPshop-owned names only. Do not enumerate origin databases here:
// account cleanup must not gain authority over other apps sharing an origin.
const PRIVATE_DATABASES = [
  'gimpshop-recovery',
  'gimpshop-tile-checkpoints',
  'gimpshop-automation-memory',
  'gimpshop-automation-jobs',
] as const;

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
 * origin data alone.
 */
export async function eraseLocalWorkspaceData(): Promise<LocalWorkspaceEraseResult> {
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
  const deletedDatabases = await Promise.all(PRIVATE_DATABASES.map(deleteDatabase));
  return { complete: storageCleared && deletedDatabases.every(Boolean) };
}
