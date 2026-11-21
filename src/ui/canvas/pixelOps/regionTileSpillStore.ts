export type RegionTileSpillResult = 'opfs' | 'idb' | 'quota' | 'unavailable';

type Storage = typeof import('./regionTileSpillStorage');
let loaded: Storage | null = null;
let nextSpillSequence = 0;
const spillSessionPrefix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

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
  return `spill-${spillSessionPrefix}-${nextSpillSequence.toString(36)}`;
}

export async function writeRegionTileSpillRecord(spillId: string, payload: Uint8Array): Promise<RegionTileSpillResult> {
  try { return await (await storage()).writeRegionTileSpillRecord(spillId, payload); }
  catch { return 'unavailable'; }
}

export async function readRegionTileSpillRecord(spillId: string): Promise<Uint8Array | null> {
  try { return await (await storage()).readRegionTileSpillRecord(spillId); }
  catch { return null; }
}

export async function deleteRegionTileSpillRecord(spillId: string): Promise<void> {
  try { await (await storage()).deleteRegionTileSpillRecord(spillId); }
  catch { /* Retirement remains best effort if the storage module is unavailable. */ }
}

export function resetRegionTileSpillStoreForTests(): void {
  loaded?.resetRegionTileSpillStoreForTests();
}
