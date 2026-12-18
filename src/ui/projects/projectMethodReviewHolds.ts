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
    if (event.key === null || event.key.startsWith(KEY_PREFIX)) listener();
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
      // Move the changed job to the end so the cap keeps the jobs most recently changed.
      if (jobs.size === MAX_JOBS) {
        const oldest = jobs.keys().next();
        if (!oldest.done) jobs.delete(oldest.value);
      }
      jobs.set(jobId, holds);
    }
    store.setItem(key, JSON.stringify({
      v: 1,
      jobs: Object.fromEntries(Array.from(jobs, ([id, records]) => [
        id, Array.from(records, ([ordinal, documentRefId]) => ({ ordinal, documentRefId })),
      ])),
    }));
    for (const listener of [...listeners]) listener();
    return true;
  } catch {
    return false;
  }
}

export function setHold(project: ProjectIdentity, jobId: string, ordinal: number, documentRefId: string, on: boolean, storage?: HoldStorage): boolean {
  if (!isOrdinal(ordinal) || !isId(documentRefId) || typeof on !== 'boolean') return false;
  return updateHolds(project, jobId, storage, holds => {
    const existing = holds.get(ordinal);
    if (!on) return existing === documentRefId && holds.delete(ordinal);
    if (existing === documentRefId) return false;
    holds.set(ordinal, documentRefId);
    return true;
  });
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

export function pruneHolds(project: ProjectIdentity, jobId: string, keepOrdinals: ReadonlySet<number>, storage?: HoldStorage): boolean {
  return updateHolds(project, jobId, storage, holds => {
    const size = holds.size;
    for (const ordinal of holds.keys()) if (!keepOrdinals.has(ordinal)) holds.delete(ordinal);
    return holds.size !== size;
  });
}
