import { storeText } from '@/lib/platform/storedList';
import { isRecord } from '@/lib/guards';

interface ProjectIdentity {
  readonly id: string;
  readonly createdAt: number;
}

type HoldStorage = Pick<Storage, 'getItem' | 'setItem'>;
type LoadedHolds = { readonly ok: true; readonly holds: ReadonlyMap<number, string> } | { readonly ok: false };
type HoldsByJob = Map<string, Map<number, string>>;
const MAX_JOBS = 20;
const KEY_PREFIX = 'gimpshop.projectMethodReview.holds.v1:';
const listeners = new Set<() => void>();

/** Reports saved Hold changes from this tab and, in a browser, from other tabs. */
export function subscribeHolds(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(KEY_PREFIX) || event.key.startsWith(ASIDE_KEY_PREFIX)) listener();
  };
  listeners.add(listener);
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isOrdinal(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function storageKey(project: ProjectIdentity, jobId: string): string {
  if (!isId(project.id) || !isOrdinal(project.createdAt) || !isId(jobId)) throw new Error('Invalid Hold scope');
  return `${KEY_PREFIX}${project.id}:${project.createdAt}`;
}

function readJobs(storage: HoldStorage, key: string): HoldsByJob {
  const saved = storage.getItem(key);
  const jobs: HoldsByJob = new Map();
  if (saved === null) return jobs;

  const value: unknown = JSON.parse(saved);
  if (!isRecord(value) || Object.keys(value).length !== 2 || value.v !== 1 || !isRecord(value.jobs)) {
    throw new Error('Invalid saved Holds');
  }
  const entries = Object.entries(value.jobs);
  if (entries.length > MAX_JOBS) throw new Error('Too many saved Hold jobs');
  for (const [jobId, records] of entries) {
    if (!isId(jobId) || !Array.isArray(records)) throw new Error('Invalid saved Hold job');
    const holds = new Map<number, string>();
    for (const record of records as unknown[]) {
      if (!isRecord(record) || Object.keys(record).length !== 2 || !isOrdinal(record.ordinal)
        || !isId(record.documentRefId) || holds.has(record.ordinal)) throw new Error('Invalid saved Hold');
      holds.set(record.ordinal, record.documentRefId);
    }
    jobs.set(jobId, holds);
  }
  return jobs;
}

export function loadHolds(project: ProjectIdentity, jobId: string, storage?: HoldStorage): LoadedHolds {
  try {
    return { ok: true, holds: readJobs(storage ?? window.localStorage, storageKey(project, jobId)).get(jobId) ?? new Map() };
  } catch {
    return { ok: false };
  }
}

/**
 * The results set aside with "Not This One", by run: a companion list beside the Holds (same scope, its own key). It
 * holds run ids and ordinals only. Bulk keeps skip what it names even after the Holds list has pushed that run out, so
 * the Holds list can push out its oldest run as it always did. It keeps the newest MAX_ASIDE_JOBS runs; a run that
 * falls off it reads as not set aside everywhere that reads it. Unreadable reads as null.
 */
const ASIDE_KEY_PREFIX = 'gimpshop.projectMethodReview.asides.v1:';
export const MAX_ASIDE_JOBS = 200;
type AsidesByJob = Map<string, Set<number>>;

function readAsides(storage: HoldStorage, project: ProjectIdentity): AsidesByJob | null {
  try {
    const saved = storage.getItem(`${ASIDE_KEY_PREFIX}${project.id}:${project.createdAt}`);
    const out: AsidesByJob = new Map();
    if (saved === null) return out;
    const value: unknown = JSON.parse(saved);
    if (!isRecord(value) || value.v !== 1 || !isRecord(value.jobs)) return null;
    for (const [jobId, ordinals] of Object.entries(value.jobs)) {
      if (!isId(jobId) || !Array.isArray(ordinals) || !ordinals.every(isOrdinal)) return null;
      out.set(jobId, new Set(ordinals as number[]));
    }
    return out;
  } catch {
    return null;
  }
}

/** Writes the runs that still set something aside; past the cap the oldest runs other than `newest` fall off. */
function writeAsides(storage: HoldStorage, project: ProjectIdentity, asides: AsidesByJob, newest: string): void {
  const runs = [...asides].filter(([, ordinals]) => ordinals.size > 0);
  let over = runs.length - MAX_ASIDE_JOBS;
  const kept = runs.filter(([id]) => id === newest || over-- <= 0);
  if (!storeText(`${ASIDE_KEY_PREFIX}${project.id}:${project.createdAt}`, JSON.stringify({
    v: 1, jobs: Object.fromEntries(kept.map(([id, ordinals]) => [id, [...ordinals]])),
  }), true, storage)) throw new Error('The set-asides could not be stored.');
  for (const listener of [...listeners]) listener();
}

/**
 * A run's Holds with its set-asides added: an ordinal set aside and no longer on the Holds list reads as held for the
 * photo the run made it for (`targetAt`). Unreadable when either list is. What bulk keeps and the page's counts read.
 */
export function loadHoldsWithAsides(project: ProjectIdentity, jobId: string, targetAt: (ordinal: number) => string | undefined,
  storage?: HoldStorage): LoadedHolds {
  const saved = loadHolds(project, jobId, storage);
  if (!saved.ok) return saved;
  let asides: AsidesByJob | null = null;
  try { asides = readAsides(storage ?? window.localStorage, project); } catch { asides = null; }
  if (!asides) return { ok: false };
  const marks = asides.get(jobId);
  if (!marks?.size) return saved;
  const holds = new Map(saved.holds);
  for (const ordinal of marks) {
    const documentRefId = targetAt(ordinal);
    if (documentRefId && !holds.has(ordinal)) holds.set(ordinal, documentRefId);
  }
  return { ok: true, holds };
}

function updateHolds(project: ProjectIdentity, jobId: string, storage: HoldStorage | undefined,
  update: (holds: Map<number, string>) => boolean, evict = true): boolean {
  try {
    const store = storage ?? window.localStorage;
    const key = storageKey(project, jobId);
    const jobs = readJobs(store, key);
    const holds = jobs.get(jobId) ?? new Map<number, string>();
    // A new run on a full list would push out the oldest run's Holds; a caller that may not do that is refused.
    if (!evict && !jobs.has(jobId) && jobs.size >= MAX_JOBS) return false;
    if (!update(holds)) return true;

    jobs.delete(jobId);
    if (holds.size) {
      // Move the changed job to the end so the cap keeps the jobs most recently changed, and push out the oldest. A
      // set-aside of the run pushed out stays out of bulk keeps through its own list (`loadHoldsWithAsides`).
      if (jobs.size === MAX_JOBS) jobs.delete(jobs.keys().next().value!);
      jobs.set(jobId, holds);
    }
    if (!storeText(key, JSON.stringify({
      v: 1,
      jobs: Object.fromEntries(Array.from(jobs, ([id, records]) => [
        id, Array.from(records, ([ordinal, documentRefId]) => ({ ordinal, documentRefId })),
      ])),
    }), true, store)) return false;
    for (const listener of [...listeners]) listener();
    return true;
  } catch {
    return false;
  }
}

/** Review's Hold. Releasing one also clears a set-aside mark on that ordinal, so a release is never undone by the mark. */
export function setHold(project: ProjectIdentity, jobId: string, ordinal: number, documentRefId: string, on: boolean, storage?: HoldStorage): boolean {
  if (!isOrdinal(ordinal) || !isId(documentRefId) || typeof on !== 'boolean') return false;
  if (on) {
    return updateHolds(project, jobId, storage, holds => {
      if (holds.get(ordinal) === documentRefId) return false;
      holds.set(ordinal, documentRefId);
      return true;
    });
  }
  try {
    const store = storage ?? window.localStorage;
    const key = storageKey(project, jobId);
    const asides = readAsides(store, project);
    if (!asides) return false;
    const beforeHolds = store.getItem(key);
    let holdsMutated = false;
    const saved = updateHolds(project, jobId, store, holds => {
      if (holds.get(ordinal) !== documentRefId) return false;
      holds.delete(ordinal);
      holdsMutated = true;
      return true;
    });
    if (!saved) return false;
    if (asides.get(jobId)?.delete(ordinal)) {
      try {
        writeAsides(store, project, asides, jobId);
      } catch {
        if (holdsMutated && beforeHolds !== null) {
          if (storeText(key, beforeHolds, true, store)) for (const listener of [...listeners]) listener();
        }
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Holds one draft without ever pushing out another run's Holds: false when the list is full of other runs, or when it
 * could not be saved. For a writer the person did not aim at those runs (Forget's Put Back).
 */
export function addHoldKeepingOthers(project: ProjectIdentity, jobId: string, ordinal: number, documentRefId: string, storage?: HoldStorage): boolean {
  if (!isOrdinal(ordinal) || !isId(documentRefId)) return false;
  return updateHolds(project, jobId, storage, holds => {
    if (holds.get(ordinal) === documentRefId) return false;
    holds.set(ordinal, documentRefId);
    return true;
  }, false);
}

/** Whether this run's Holds can be saved without pushing out another run's: it has Holds already, or the list has room. */
export function holdsHaveRoomFor(project: ProjectIdentity, jobId: string, storage?: HoldStorage): boolean {
  try {
    const jobs = readJobs(storage ?? window.localStorage, storageKey(project, jobId));
    return jobs.has(jobId) || jobs.size < MAX_JOBS;
  } catch {
    return false;
  }
}

/** Drops this run's Holds outside `keepOrdinals`, except results set aside with "Not This One" (or when those cannot be read). */
export function pruneHolds(project: ProjectIdentity, jobId: string, keepOrdinals: ReadonlySet<number>, storage?: HoldStorage): boolean {
  let asides: ReadonlySet<number> | null = null;
  try { asides = readAsides(storage ?? window.localStorage, project)?.get(jobId) ?? new Set(); } catch { asides = null; }
  if (!asides) return false;
  const kept = asides;
  return updateHolds(project, jobId, storage, holds => {
    const size = holds.size;
    for (const ordinal of holds.keys()) if (!keepOrdinals.has(ordinal) && !kept.has(ordinal)) holds.delete(ordinal);
    return holds.size !== size;
  });
}

/**
 * "Not This One" and Put Back. On: marks the result as set aside, then holds it as Review's Hold does, pushing out the
 * oldest run's Holds when the list is full (false, and no mark left, when nothing could be saved). Off: clears the Hold
 * and the mark. A set-aside then stays out of bulk keeps while its run is among the newest MAX_ASIDE_JOBS.
 */
export function setAsideHold(project: ProjectIdentity, jobId: string, ordinal: number, documentRefId: string, on: boolean, storage?: HoldStorage): boolean {
  if (!isOrdinal(ordinal) || !isId(documentRefId) || typeof on !== 'boolean') return false;
  if (!on) return setHold(project, jobId, ordinal, documentRefId, false, storage);
  try {
    const store = storage ?? window.localStorage;
    storageKey(project, jobId);
    const asides = readAsides(store, project);
    if (!asides) return false;
    const key = `${ASIDE_KEY_PREFIX}${project.id}:${project.createdAt}`;
    const before = store.getItem(key);
    const marks = asides.get(jobId) ?? new Set<number>();
    marks.add(ordinal);
    // Re-inserted, so this run is the newest on the list and the cap drops the oldest.
    asides.delete(jobId);
    asides.set(jobId, marks);
    writeAsides(store, project, asides, jobId);
    if (setHold(project, jobId, ordinal, documentRefId, true, storage)) return true;
    // Not saved: the list goes back to exactly what it was, so a refused press drops no older run either.
    storeText(key, before ?? '{"v":1,"jobs":{}}', true, store);
    return false;
  } catch {
    return false;
  }
}
