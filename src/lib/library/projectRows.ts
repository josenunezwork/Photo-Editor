/**
 * What this device notes about a project outside its Library row: which photos an export delivered, its last export.
 * One row per project and kind, with no limit on projects, in `gimpshop-project-notes`; deleted with the project.
 * Nothing here is synced, archived or sent. A row a newer build wrote is neither read nor written over.
 */
import { isRecord } from '@/lib/guards';
import { createIndexedDbEnvelope, idbRequestResult } from '@/lib/platform/indexedDb';
import { storedText, storeText } from '@/lib/platform/storedList';

export interface ProjectRowKey { readonly projectId: string; readonly projectCreatedAt: number }

export interface ProjectRows<T> {
  /** The project's value, or null. Undefined until it has been read here (the first question reads it), and when it cannot be read. */
  readonly read: (project: ProjectRowKey) => T | null | undefined;
  readonly load: (project: ProjectRowKey) => Promise<T | null | undefined>;
  /** `change` runs again on the stored value, which another window may have written, so running it twice must change nothing
   *  more. False when it could not be stored: this window goes on with it and stores it with its next change. */
  readonly change: (project: ProjectRowKey, change: (value: T | null) => T | null) => Promise<boolean>;
  /** Changes made here, in another window, or by an older build that still writes the old list. */
  readonly subscribe: (listener: () => void) => () => void;
}

export interface ProjectRowsOptions<T> {
  readonly kind: string;
  /** Null for a value this build cannot read. */
  readonly parse: (value: unknown) => T | null;
  /** The one localStorage list all projects shared before. */
  readonly old?: {
    readonly key: string;
    /** Null when the list is not one this build can read: it is then left where it is. */
    readonly entries: (raw: string) => readonly { readonly project: ProjectRowKey; readonly value: T }[] | null;
    /** The list with only what this build cannot read, or null when nothing is left. */
    readonly left: (raw: string) => string | null;
    readonly join: (stored: T | null, older: T) => T;
  };
}

const FAILED = 'What this device noted about a project is unavailable.';
const STORE = 'notes';
const database = createIndexedDbEnvelope({
  databaseName: 'gimpshop-project-notes', version: 1,
  messages: { unavailable: FAILED, openFailed: FAILED, blocked: FAILED, timeout: FAILED, transactionAborted: FAILED, transactionFailed: FAILED },
  upgrade(db) { db.createObjectStore(STORE, { keyPath: ['projectId', 'projectCreatedAt', 'kind'] }); },
});
const ask = <T>(request: IDBRequest<T>) => idbRequestResult(request, FAILED);

/** Every question asked before the page's next turn shares one read: a start asks for each project it shows. */
let asked: { readonly key: IDBValidKey; readonly answer: (row: unknown) => void; readonly fail: (error: unknown) => void }[] = [];
function rowOf(key: IDBValidKey): Promise<unknown> {
  return new Promise((answer, fail) => {
    if (asked.push({ key, answer, fail }) > 1) return;
    queueMicrotask(() => {
      const questions = asked;
      asked = [];
      database.transact(STORE, 'readonly', tx => Promise.all(questions.map(question => ask<unknown>(tx.objectStore(STORE).get(question.key)))))
        .then(rows => questions.forEach((question, index) => question.answer(rows[index])), (error: unknown) => questions.forEach(question => question.fail(error)));
    });
  });
}

let writes: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = writes.then(work);
  writes = next.catch(() => undefined);
  return next;
}

let channel: BroadcastChannel | null | undefined;
const hearers = new Map<string, (project: ProjectRowKey) => void>();
function openChannel(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('gimpshop.projectNotes');
  channel?.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
    if (isRecord(data) && typeof data.kind === 'string' && typeof data.projectId === 'string' && typeof data.projectCreatedAt === 'number') {
      hearers.get(data.kind)?.({ projectId: data.projectId, projectCreatedAt: data.projectCreatedAt });
    }
  });
  return channel;
}

/** For tests: a window that has read nothing yet. */
export const forgetProjectRowsForTests = () => { for (const forget of forgetters) forget(null); };

const forgetters = new Set<(project: ProjectRowKey | null) => void>();
/** For a project deleted for good: every kind at once. */
export async function deleteProjectRows({ projectId, projectCreatedAt }: ProjectRowKey): Promise<void> {
  await inTurn(() => database.transact(STORE, 'readwrite', async tx => {
    await ask(tx.objectStore(STORE).delete(IDBKeyRange.bound([projectId, projectCreatedAt], [projectId, projectCreatedAt, []])));
  }));
  for (const forget of forgetters) forget({ projectId, projectCreatedAt });
}

interface Held<T> { value: T | null | undefined; waiting: ((value: T | null) => T | null)[]; reading: Promise<void> | null }

export function createProjectRows<T>({ kind, parse, old }: ProjectRowsOptions<T>): ProjectRows<T> {
  const held = new Map<string, Held<T>>();
  const listeners = new Set<() => void>();
  const tell = () => { for (const listener of [...listeners]) listener(); };
  const name = ({ projectId, projectCreatedAt }: ProjectRowKey) => JSON.stringify([projectId, projectCreatedAt]);
  const idOf = ({ projectId, projectCreatedAt }: ProjectRowKey) => [projectId, projectCreatedAt, kind];
  const heldFor = (project: ProjectRowKey): Held<T> => {
    let entry = held.get(name(project));
    if (!entry) held.set(name(project), entry = { value: undefined, waiting: [], reading: null });
    return entry;
  };
  const valueOf = (row: unknown): T | null => {
    if (row === undefined) return null;
    const value = isRecord(row) ? parse(row.value) : null;
    if (value === null) throw new Error(FAILED);
    return value;
  };
  const after = (value: T | null, changes: Held<T>['waiting']) => changes.reduce<T | null>((next, change) => change(next), value);
  const changed = async (project: ProjectRowKey, changes: Held<T>['waiting']) => database.transact(STORE, 'readwrite', async tx => {
    const store = tx.objectStore(STORE);
    const value = after(valueOf(await ask<unknown>(store.get(idOf(project)))), changes);
    if (value === null) await ask(store.delete(idOf(project)));
    else await ask(store.put({ projectId: project.projectId, projectCreatedAt: project.projectCreatedAt, kind, value }));
    return value;
  });

  const oldRaw = () => old ? storedText(old.key) : null;
  let moving: Promise<void> | null = null;
  /** The old list goes only once its rows are committed and only if nothing wrote to it since: a kill in between repeats
   *  the move, and an older window beside this one loses nothing. */
  const moveOldList = async () => {
    for (let raw = oldRaw(), tries = 0; old && raw !== null && tries < 5; raw = oldRaw(), tries += 1) {
      const entries = old.entries(raw);
      if (!entries) return;
      if (entries.length) await database.transact(STORE, 'readwrite', async tx => {
        const store = tx.objectStore(STORE);
        await Promise.all(entries.map(async ({ project, value }) => {
          const row = await ask<unknown>(store.get(idOf(project)));
          const stored = isRecord(row) ? parse(row.value) : null;
          if (row === undefined || stored !== null) await ask(store.put({ ...project, kind, value: old.join(stored, value) }));
        }));
      });
      if (oldRaw() !== raw) continue;
      const left = old.left(raw);
      if (left !== raw) storeText(old.key, left, true);
      return;
    }
  };
  const moved = (): Promise<void> => {
    if (!moving && oldRaw() === null) return Promise.resolve();
    return moving ??= moveOldList().finally(() => { moving = null; });
  };

  const load = (project: ProjectRowKey): Promise<T | null | undefined> => {
    const entry = heldFor(project);
    entry.reading ??= (async () => {
      try {
        await moved().catch(() => undefined);
        await writes;
        const value = valueOf(await rowOf(idOf(project)));
        entry.value = after(value, entry.waiting);
      } catch { /* Unknown, which is not the same as nothing noted. */ }
      tell();
    })();
    return entry.reading.then(() => entry.value);
  };
  const readAgain = (project: ProjectRowKey) => {
    const entry = held.get(name(project));
    if (!entry) return;
    entry.reading = null;
    void load(project);
  };

  hearers.set(kind, readAgain);
  forgetters.add(project => {
    if (!project) held.clear();
    else if (held.delete(name(project))) tell();
  });
  const onStorage = (event: StorageEvent) => {
    if (!old || event.key !== old.key || event.newValue === null) return;
    for (const key of held.keys()) { const [projectId, projectCreatedAt] = JSON.parse(key) as [string, number]; readAgain({ projectId, projectCreatedAt }); }
  };

  return {
    read(project) {
      const entry = heldFor(project);
      if (!entry.reading) void load(project);
      return entry.value;
    },
    load,
    async change(project, change) {
      const entry = heldFor(project);
      entry.waiting.push(change);
      if (entry.value !== undefined) { entry.value = change(entry.value); tell(); }
      try {
        return await inTurn(async () => {
          const changes = [...entry.waiting];
          if (!changes.includes(change)) return true;
          await moved();
          const value = await changed(project, changes);
          entry.waiting = entry.waiting.filter(waiting => !changes.includes(waiting));
          entry.value = after(value, entry.waiting);
          entry.reading ??= Promise.resolve();
          tell();
          openChannel()?.postMessage({ kind, projectId: project.projectId, projectCreatedAt: project.projectCreatedAt });
          return true;
        });
      } catch {
        if (entry.value === undefined) await load(project);
        return false;
      }
    },
    subscribe(listener) {
      if (listeners.size === 0 && typeof window !== 'undefined') window.addEventListener('storage', onStorage);
      listeners.add(listener);
      openChannel();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
      };
    },
  };
}
