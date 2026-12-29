import { anotherProjectTabDetected } from '@/lib/library/libraryNotifications';
import { beginOpening, OpeningCancelled } from '@/lib/platform/openingWait';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';

export type ProjectPhotoWriteRefusal = 'open-in-other-tab' | 'peer-tab' | 'editor-busy';

interface PresenceEntry {
  readonly release: () => void;
  readonly ready: Promise<void>;
}

const heldPresence = new Map<string, PresenceEntry>();
const openingCounts = new Map<string, number>();
let syncedKeys = new Set<string>();

const openName = (key: string) => `${scopedResourceName(PROCESS_RESOURCE_NAMES.projectPhotoOpen)}:${key}`;
const writeName = (key: string) => `${scopedResourceName(PROCESS_RESOURCE_NAMES.projectPhotoWrite)}:${key}`;
export const projectPhotoLockKey = (projectId: string, refId: string) => JSON.stringify([projectId, refId]);

function ensurePresence(key: string): Promise<void> | null {
  const locks = globalThis.navigator?.locks;
  if (!locks) return null;
  const existing = heldPresence.get(key);
  if (existing) return existing.ready;
  let release!: () => void;
  const untilClosed = new Promise<void>(resolve => { release = resolve; });
  let markReady!: () => void;
  const ready = new Promise<void>(resolve => { markReady = resolve; });
  const entry: PresenceEntry = { release, ready };
  heldPresence.set(key, entry);
  // Register presence behind the same gate writers hold through commit. A
  // writer can distinguish remote holders without dropping its own shared lock.
  void locks.request(writeName(key), async () => {
    if (heldPresence.get(key) !== entry) {
      markReady();
      return;
    }
    await new Promise<void>((granted, reject) => {
      void locks.request(openName(key), { mode: 'shared' }, () => {
        granted();
        markReady();
        return untilClosed;
      }).catch(reject);
    });
  }).catch(() => {
    if (heldPresence.get(key) === entry) heldPresence.delete(key);
    markReady();
  });
  return ready;
}

function reconcilePresence(key: string): void {
  if (syncedKeys.has(key) || (openingCounts.get(key) ?? 0) > 0) return;
  const entry = heldPresence.get(key);
  if (!entry) return;
  heldPresence.delete(key);
  entry.release();
}

export function syncOpenProjectPhotoLocks(keys: ReadonlySet<string>): void {
  syncedKeys = new Set(keys);
  for (const key of [...heldPresence.keys()]) {
    reconcilePresence(key);
  }
  const locks = globalThis.navigator?.locks;
  if (!locks) return;
  for (const key of syncedKeys) {
    ensurePresence(key);
  }
}

/**
 * Announces this tab's presence on `(projectId, refId)` BEFORE the editor reads
 * the photo, waiting behind any in-flight write lock so a writer finishes first
 * and any later replacement is refused as open in another tab. Calling the
 * returned release function drops the opening token; if the tab finished linking
 * the document first, the shared open lock stays held without a gap.
 */
export async function acquireOpeningProjectPhotoPresence(
  projectId: string,
  refId: string,
  name = '',
): Promise<() => void> {
  const key = projectPhotoLockKey(projectId, refId);
  openingCounts.set(key, (openingCounts.get(key) ?? 0) + 1);
  let released = false;
  const releaseOpening = () => {
    if (released) return;
    released = true;
    const remaining = (openingCounts.get(key) ?? 0) - 1;
    if (remaining > 0) openingCounts.set(key, remaining);
    else openingCounts.delete(key);
    reconcilePresence(key);
  };
  try {
    const ready = ensurePresence(key);
    if (ready) {
      const opening = beginOpening(name, 'queued');
      try { await opening.race(ready); } catch (error) {
        if (!opening.signal.aborted) throw error;
        releaseOpening();
        throw new OpeningCancelled();
      } finally { opening.end(); }
    }
  } catch (error) {
    if (error instanceof OpeningCancelled) throw error;
    // Post-open head verification still guards against a winning replacement if Web Locks fails.
  }
  return releaseOpening;
}

/** True while an editor tab in this tab has the photo open or is opening it (the write gate only refuses other tabs). */
export function isProjectPhotoOpenInThisTab(projectId: string, refId: string): boolean {
  const key = projectPhotoLockKey(projectId, refId);
  return syncedKeys.has(key) || (openingCounts.get(key) ?? 0) > 0;
}

/** Those of the photos that an editor has open, in this tab or another window. */
export async function openProjectPhotos(projectId: string, refIds: readonly string[]): Promise<string[]> {
  const held = new Set((await globalThis.navigator?.locks?.query())?.held?.map(lock => lock.name));
  return refIds.filter(refId => isProjectPhotoOpenInThisTab(projectId, refId) || held.has(openName(projectPhotoLockKey(projectId, refId))));
}

export async function withProjectPhotoWrite<T>(projectId: string, refId: string, run: () => Promise<T>): Promise<T | ProjectPhotoWriteRefusal> {
  const locks = globalThis.navigator?.locks;
  if (!locks) return await anotherProjectTabDetected() ? 'peer-tab' : run();
  const key = projectPhotoLockKey(projectId, refId);
  const name = openName(key);
  return locks.request(writeName(key), { ifAvailable: true }, async lock => {
    if (!lock) return 'editor-busy';
    const { held } = await locks.query();
    const clientId = held?.find(entry => entry.name === lock.name)?.clientId;
    if (held?.some(entry => entry.name === name && (!clientId || entry.clientId !== clientId))) return 'open-in-other-tab';
    return run();
  });
}
