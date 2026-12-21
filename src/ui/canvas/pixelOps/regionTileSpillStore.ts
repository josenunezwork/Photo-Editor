export type RegionTileSpillResult = 'opfs' | 'idb' | 'quota' | 'unavailable';

type Storage = typeof import('./regionTileSpillStorage');
let loaded: Storage | null = null;
let nextSpillSequence = 0;
let spillSessionStamp = newSessionStamp();
let spillSessionOwner = null as string | null;
let ownerRequested = false;
let ownerReady = Promise.resolve(null) as Promise<string | null>;
let sweep = null as Promise<number> | null;

/** Held for the life of the page by the session that owns `spill-<owner>-…` records. */
export const REGION_TILE_SPILL_SESSION_LOCK = 'gimpshop-undo-spill-session:';

/** Records named with an owner can be swept once that owner's lock is free; older names never are. */
const OWNED_SPILL_ID = /^spill-(o-[0-9a-z]+-[0-9a-z]+)-[0-9a-z]+$/;

export interface RegionTileSpillLockManager {
  request(name: string, options: { ifAvailable?: boolean; mode?: 'exclusive' }, callback: (lock: unknown) => unknown): Promise<unknown>;
}

function newSessionStamp(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function regionTileSpillLockManager(): RegionTileSpillLockManager | null {
  try {
    const locks: unknown = (globalThis.navigator as { locks?: unknown } | undefined)?.locks;
    return locks && typeof (locks as RegionTileSpillLockManager).request === 'function' ? locks as RegionTileSpillLockManager : null;
  } catch {
    // Some privacy modes throw on the property access itself.
    return null;
  }
}

/** The owner a record belongs to, or null for a record no sweep may ever remove. */
export function regionTileSpillOwner(spillId: string): string | null {
  return OWNED_SPILL_ID.exec(spillId)?.[1] ?? null;
}

/**
 * Records are named with an owner only once its lock has been granted, so a
 * window can never hold owned records without a lock behind them. Until then
 * (and if the lock is refused or there is no lock manager) ids keep the older
 * name that no sweep touches.
 */
function sessionOwner(): string | null {
  if (!ownerRequested) {
    ownerRequested = true;
    const locks = regionTileSpillLockManager();
    const stamp = spillSessionStamp;
    const owner = `o-${stamp}`;
    if (locks) {
      ownerReady = new Promise<string | null>((resolve) => {
        try {
          void Promise.resolve(locks.request(REGION_TILE_SPILL_SESSION_LOCK + owner, { mode: 'exclusive' }, () => {
            if (stamp === spillSessionStamp) spillSessionOwner = owner;
            resolve(owner);
            return new Promise<never>(() => {});
          })).catch(() => resolve(null));
        } catch {
          resolve(null);
        }
      });
    }
  }
  return spillSessionOwner;
}

async function storage(): Promise<Storage> {
  return loaded ??= await import('./regionTileSpillStorage');
}

/** Planning stays synchronous; opening a database waits until a command actually spills. */
export function isRegionTileSpillAvailable(): boolean {
  if (loaded) return loaded.isRegionTileSpillAvailable();
  const storage = (globalThis.navigator as { storage?: { getDirectory?: unknown } } | undefined)?.storage;
  return typeof storage?.getDirectory === 'function'
    || (typeof globalThis.indexedDB !== 'undefined' && globalThis.indexedDB !== null);
}

export function createRegionTileSpillId(): string {
  nextSpillSequence += 1;
  const owner = sessionOwner();
  return `spill-${owner ?? spillSessionStamp}-${nextSpillSequence.toString(36)}`;
}

/** Leftovers of closed or crashed windows are removed once, after this session's first spill. */
function sweepOnce(loadedStorage: Storage): void {
  if (sweep) return;
  const owner = sessionOwner();
  const locks = regionTileSpillLockManager();
  // Only a session holding its own lock sweeps; until then a later spill retries.
  if (owner && locks) sweep = loadedStorage.sweepOrphanedRegionTileSpills(owner, locks).catch(() => 0);
}

export async function writeRegionTileSpillRecord(spillId: string, payload: Uint8Array): Promise<RegionTileSpillResult> {
  try {
    const loadedStorage = await storage();
    const result = await loadedStorage.writeRegionTileSpillRecord(spillId, payload);
    sweepOnce(loadedStorage);
    return result;
  } catch { return 'unavailable'; }
}

export async function readRegionTileSpillRecord(spillId: string): Promise<Uint8Array | null> {
  try { return await (await storage()).readRegionTileSpillRecord(spillId); }
  catch { return null; }
}

export async function deleteRegionTileSpillRecord(spillId: string): Promise<void> {
  try { await (await storage()).deleteRegionTileSpillRecord(spillId); }
  catch { /* Retirement remains best effort if the storage module is unavailable. */ }
}

/** Resolves with this session's owner once its lock is granted, or null when it never will be. */
export function regionTileSpillOwnerReadyForTests(): Promise<string | null> {
  sessionOwner();
  return ownerReady;
}

/** Resolves with the number of records the startup sweep removed (0 before it starts). */
export function regionTileSpillSweepForTests(): Promise<number> {
  return sweep ?? Promise.resolve(0);
}

export function resetRegionTileSpillStoreForTests(): void {
  loaded?.resetRegionTileSpillStoreForTests();
  spillSessionStamp = newSessionStamp();
  spillSessionOwner = null;
  ownerRequested = false;
  ownerReady = Promise.resolve(null);
  sweep = null;
}
