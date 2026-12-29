/**
 * Where destinations and the delivery ledger are kept: one small database on this device, `gimpshop-project-deliveries`.
 * Its own database, so a build that does not know it never opens it, and an upgrade never touches the library.
 *
 * Every row is keyed under its project, and read and checked on its own: a row this build cannot read is skipped and
 * left where it is. Nothing here is synced, archived or sent.
 */
import { createIndexedDbEnvelope, idbRequestResult, type IndexedDbEnvelope } from '@/lib/platform/indexedDb';
import { MAX_PROJECT_DESTINATIONS, isStoredId, isStoredTimestamp, parseDestination, type DestinationProjectKey, type ProjectDestination } from './destination';
import { parseDeliveryChoiceRow, parseDeliveryRow, type DeliveryChoiceRow, type DeliveryRow } from './deliveryState';

export const PROJECT_DELIVERIES_DB_NAME = 'gimpshop-project-deliveries';
export const PROJECT_DELIVERIES_DB_VERSION = 1;
/** Rows kept per destination; the oldest go first. A project holds far fewer photos. */
export const MAX_DELIVERY_ROWS = 5_000;
/** Projects whose rows could not be removed, tried again the next time the store is read. */
export const PENDING_DELIVERY_REMOVALS_KEY = 'gimpshop.projectDeliveriesRemovalPending.v1';
const MAX_PENDING_REMOVALS = 200;

const DESTINATIONS = 'destinations';
const DELIVERIES = 'deliveries';
const CHOICES = 'choices';
const STORES = [DESTINATIONS, DELIVERIES, CHOICES] as const;
const CHANNEL = 'gimpshop.projectDeliveries';

export interface ProjectDeliveries {
  /** Oldest first, the order they were added in. */
  readonly destinations: readonly ProjectDestination[];
  /** Destination id → photo id → row. */
  readonly deliveries: ReadonlyMap<string, ReadonlyMap<string, DeliveryRow>>;
  readonly choices: ReadonlyMap<string, ReadonlyMap<string, DeliveryChoiceRow>>;
}

export interface DeliveryStore {
  readonly read: (project: DestinationProjectKey) => Promise<ProjectDeliveries>;
  /**
   * Adds or changes one destination. False when the project already has as many as it may hold. `from` is the destination
   * as the person was shown it: what they left as it was keeps the value stored now, which another window may have changed.
   */
  readonly saveDestination: (destination: ProjectDestination, from?: ProjectDestination) => Promise<boolean>;
  /** Removes one destination with its ledger rows and choices. */
  readonly removeDestination: (project: DestinationProjectKey, destinationId: string) => Promise<void>;
  /** Writes ledger rows; a row for a destination that is gone, or older than the one kept, is not written. */
  readonly record: (rows: readonly DeliveryRow[]) => Promise<void>;
  /** Sets one answer for several photos of one destination; null goes back to the usual rule. */
  readonly choose: (project: DestinationProjectKey, destinationId: string, photoIds: readonly string[],
    choice: DeliveryChoiceRow['choice'] | null) => Promise<void>;
  readonly removeProject: (project: DestinationProjectKey) => Promise<void>;
}

const FAILED = 'The project’s destinations could not be read.';

function envelope(factory?: IDBFactory): IndexedDbEnvelope {
  return createIndexedDbEnvelope({
    databaseName: PROJECT_DELIVERIES_DB_NAME,
    version: PROJECT_DELIVERIES_DB_VERSION,
    ...(factory ? { indexedDb: factory } : {}),
    syncOpenFailureFallback: FAILED,
    upgrade: db => {
      if (!db.objectStoreNames.contains(DESTINATIONS)) db.createObjectStore(DESTINATIONS, { keyPath: ['projectId', 'projectCreatedAt', 'id'] });
      for (const name of [DELIVERIES, CHOICES]) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: ['projectId', 'projectCreatedAt', 'destinationId', 'photoId'] });
      }
    },
    messages: { unavailable: FAILED, openFailed: FAILED, blocked: FAILED, timeout: FAILED, transactionAborted: FAILED, transactionFailed: FAILED },
  });
}

const ask = <T>(request: IDBRequest<T>): Promise<T> => idbRequestResult(request, FAILED);
/** Every key that starts with these parts: an empty array sorts above every number and string. */
const under = (...parts: (string | number)[]) => IDBKeyRange.bound(parts, [...parts, []]);
const projectParts = (project: DestinationProjectKey) => [project.projectId, project.projectCreatedAt] as const;

function byDestination<T extends { readonly destinationId: string; readonly photoId: string }>(
  rows: readonly unknown[], parse: (row: unknown) => T | null,
): Map<string, Map<string, T>> {
  const found = new Map<string, Map<string, T>>();
  for (const raw of rows) {
    const row = parse(raw);
    if (!row) continue;
    const photos = found.get(row.destinationId) ?? new Map<string, T>();
    photos.set(row.photoId, row);
    found.set(row.destinationId, photos);
  }
  return found;
}

type Listener = (projectId: string) => void;
const listeners = new Set<Listener>();
let channel = undefined as BroadcastChannel | null | undefined;

function openChannel(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
  channel?.addEventListener('message', event => {
    if (typeof event.data === 'string') for (const listener of [...listeners]) listener(event.data);
  });
  return channel;
}

function announce(projectId: string): void {
  for (const listener of [...listeners]) listener(projectId);
  openChannel()?.postMessage(projectId);
}

/** Called with the project id after a change here or in another tab. */
export function subscribeProjectDeliveries(listener: Listener): () => void {
  listeners.add(listener);
  openChannel();
  return () => { listeners.delete(listener); };
}

export function createDeliveryStore(factory?: IDBFactory): DeliveryStore {
  const database = envelope(factory);
  const removeProject = (project: DestinationProjectKey) => database.transact(STORES, 'readwrite', async tx => {
    for (const name of STORES) await ask(tx.objectStore(name).delete(under(...projectParts(project))));
  });
  return {
    read: project => database.transact(STORES, 'readonly', async tx => {
      const range = under(...projectParts(project));
      const [destinations, deliveries, choices] = await Promise.all(STORES.map(name => ask<unknown[]>(tx.objectStore(name).getAll(range))));
      return {
        destinations: destinations!.map(parseDestination).filter(row => row !== null)
          .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)),
        deliveries: byDestination(deliveries!, parseDeliveryRow),
        choices: byDestination(choices!, parseDeliveryChoiceRow),
      };
    }),
    async saveDestination(destination, from) {
      const row = parseDestination(destination);
      if (!row) throw new Error(FAILED);
      const saved = await database.transact(DESTINATIONS, 'readwrite', async tx => {
        const store = tx.objectStore(DESTINATIONS);
        const keys = await ask(store.getAllKeys(under(...projectParts(row))));
        const known = keys.some(key => Array.isArray(key) && key[2] === row.id);
        if (!known && keys.length >= MAX_PROJECT_DESTINATIONS) return false;
        // What a later build added to this row is not this build's to drop.
        const kept = known ? await ask<unknown>(store.get([...projectParts(row), row.id])) as Partial<ProjectDestination> : null;
        const stored = kept && from ? parseDestination(kept) : null;
        const changed = <T extends object>(mine: T, shown: T, now: T): T =>
          Object.fromEntries(Object.entries(mine).map(([field, value]) => [field, value === shown[field as keyof T] ? now[field as keyof T] : value])) as T;
        const merged = stored && from
          ? { ...row, name: row.name === from.name ? stored.name : row.name, recipe: changed(row.recipe, from.recipe, stored.recipe) } : row;
        await ask(store.put({ ...kept, ...merged, recipe: { ...kept?.recipe, ...merged.recipe } }));
        return true;
      });
      if (saved) announce(row.projectId);
      return saved;
    },
    async removeDestination(project, destinationId) {
      await database.transact(STORES, 'readwrite', async tx => {
        await ask(tx.objectStore(DESTINATIONS).delete([...projectParts(project), destinationId]));
        for (const name of [DELIVERIES, CHOICES]) await ask(tx.objectStore(name).delete(under(...projectParts(project), destinationId)));
      });
      announce(project.projectId);
    },
    async record(rows) {
      const checked = rows.map(parseDeliveryRow).filter(row => row !== null);
      if (checked.length === 0) return;
      await database.transact(STORES, 'readwrite', async tx => {
        const store = tx.objectStore(DELIVERIES);
        const destinations = new Map<string, boolean>();
        for (const row of checked) {
          const key = JSON.stringify([...projectParts(row), row.destinationId]);
          if (!destinations.has(key)) {
            destinations.set(key, await ask(tx.objectStore(DESTINATIONS).getKey([...projectParts(row), row.destinationId])) !== undefined);
          }
          if (!destinations.get(key)) continue;
          const kept = parseDeliveryRow(await ask(store.get([...projectParts(row), row.destinationId, row.photoId])));
          if (!kept || kept.at <= row.at) await ask(store.put(row));
        }
        for (const [key, exists] of destinations) {
          if (!exists) continue;
          const range = under(...JSON.parse(key) as [string, number, string]);
          if (await ask(store.count(range)) <= MAX_DELIVERY_ROWS) continue;
          const all = await ask<unknown[]>(store.getAll(range));
          const oldest = all.map(parseDeliveryRow).filter(row => row !== null).sort((a, b) => a.at - b.at)
            .slice(0, all.length - MAX_DELIVERY_ROWS);
          for (const row of oldest) await ask(store.delete([...projectParts(row), row.destinationId, row.photoId]));
        }
      });
      for (const projectId of new Set(checked.map(row => row.projectId))) announce(projectId);
    },
    async choose(project, destinationId, photoIds, choice) {
      const at = Date.now();
      await database.transact([DESTINATIONS, CHOICES], 'readwrite', async tx => {
        const store = tx.objectStore(CHOICES);
        if (await ask(tx.objectStore(DESTINATIONS).getKey([...projectParts(project), destinationId])) === undefined) return;
        for (const photoId of photoIds) {
          const key = [...projectParts(project), destinationId, photoId];
          if (choice === null) { await ask(store.delete(key)); continue; }
          const row = parseDeliveryChoiceRow({ v: 1, ...project, destinationId, photoId, choice, at });
          if (row) await ask(store.put(row));
        }
      });
      announce(project.projectId);
    },
    async removeProject(project) {
      await removeProject(project);
      announce(project.projectId);
    },
  };
}

let shared = null as DeliveryStore | null;
let drained = false;

/** The page's store. The first use also finishes removals an earlier visit could not. */
export function projectDeliveryStore(): DeliveryStore {
  shared ??= createDeliveryStore();
  if (!drained) {
    drained = true;
    void drainPendingDeliveryRemovals(shared);
  }
  return shared;
}

const isKey = (value: unknown): value is DestinationProjectKey => typeof value === 'object' && value !== null
  && isStoredId((value as DestinationProjectKey).projectId) && isStoredTimestamp((value as DestinationProjectKey).projectCreatedAt);

function pendingRemovals(): DestinationProjectKey[] {
  try {
    const parsed: unknown = JSON.parse(globalThis.localStorage.getItem(PENDING_DELIVERY_REMOVALS_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(isKey) : [];
  } catch { return []; }
}

function writePendingRemovals(list: readonly DestinationProjectKey[]): void {
  try {
    if (list.length === 0) globalThis.localStorage.removeItem(PENDING_DELIVERY_REMOVALS_KEY);
    else globalThis.localStorage.setItem(PENDING_DELIVERY_REMOVALS_KEY, JSON.stringify(list.slice(-MAX_PENDING_REMOVALS)));
  } catch { /* Storage refused too: the rows hold no pictures or names of files, and stay until the workspace is erased. */ }
}

export async function drainPendingDeliveryRemovals(store: DeliveryStore): Promise<void> {
  for (const project of pendingRemovals()) {
    try {
      await store.removeProject(project);
      writePendingRemovals(pendingRemovals().filter(entry => entry.projectId !== project.projectId || entry.projectCreatedAt !== project.projectCreatedAt));
    } catch { /* Left in the list for the next visit. */ }
  }
}

/** For a project deleted for good. Never throws: a failed removal is kept in a list and tried again later. */
export async function removeProjectDeliveries(project: DestinationProjectKey, store: DeliveryStore = projectDeliveryStore()): Promise<void> {
  try { await store.removeProject(project); }
  catch { writePendingRemovals([...pendingRemovals(), { projectId: project.projectId, projectCreatedAt: project.projectCreatedAt }]); }
}
