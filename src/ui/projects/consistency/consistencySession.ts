/**
 * Measures a project's photos for Check Consistency in workers. One check runs at a time and carries on with its
 * dialog closed; each photo version is measured once and its numbers are kept on this device. It reads photos only:
 * no permission prompt, no change to any photo, nothing sent.
 */
import { isLinkedSource, readLinkedFile } from '@/lib/library/linkedSource';
import { photoMeasurementFileKey, photoMeasurementSourceKey } from '@/lib/library/photoMeasurementCache';
import {
  readConsistencyRows, removeConsistencyRows, writeConsistencyRows,
  type ConsistencyMeasurement, type ConsistencyPhotoRow,
} from '@/lib/library/projectConsistencyStore';
import type { ConsistencyProjectKey } from '@/lib/library/projectConsistencyDatabase';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { WORKSPACE_ERASE_EVENT } from '@/lib/hosted/localPrivacy';
import { useLibraryStore } from '@/state/libraryStore';
import type { ConsistencyPhoto } from '@/lib/automation/agent/creativePartner/photoSet/consistencyFindings';
import type { CatalogueRequest, CatalogueResponse } from './catalogueWorkerRequests';

export interface ConsistencyCheckState {
  readonly projectId: string | null;
  readonly phase: 'idle' | 'running' | 'done' | 'failed';
  readonly done: number;
  readonly total: number;
  readonly unreadable: number;
  readonly photos: readonly ConsistencyPhoto[];
}

const IDLE: ConsistencyCheckState = { projectId: null, phase: 'idle', done: 0, total: 0, unreadable: 0, photos: [] };
/** Only a worker that hangs should meet this: on a busy computer a large photo can take half a minute. */
const PHOTO_TIMEOUT_MS = 90_000;
const WRITE_BATCH = 24;
/** Screen updates per second at most: a cached project of hundreds settles in a few paints. */
const PUBLISH_MS = 250;

let state = IDLE;
let running: { readonly signature: string; readonly controller: AbortController } | null = null;
const listeners = new Set<() => void>();
const publish = (next: ConsistencyCheckState) => { state = next; listeners.forEach(listener => listener()); };

export const consistencyCheckState = () => state;
export function subscribeConsistencyCheck(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Half the machine at most, so the page, other tabs and the person's other work keep their share. */
export function consistencyWorkerCount(cores = globalThis.navigator?.hardwareConcurrency || 2): number {
  return Math.min(6, Math.max(1, Math.floor(cores / 2)));
}

export type MeasureRequest = Extract<CatalogueRequest, { kind: 'consistency-snapshot' | 'consistency-file' }>;
export interface ConsistencyMeasurer { measure(request: MeasureRequest, signal: AbortSignal): Promise<ConsistencyMeasurement | null>; close(): void }

function workerMeasurer(): ConsistencyMeasurer {
  let worker: Worker | null = null;
  const stop = () => { worker?.terminate(); worker = null; };
  return {
    close: stop,
    measure: (request, signal) => new Promise(resolve => {
      if (signal.aborted) { resolve(null); return; }
      const active = worker ??= new Worker(new URL('@/ui/projects/project-methods-lazy/projectMethodSampleSubject.worker.ts', import.meta.url), { type: 'module' });
      const settle = (result: ConsistencyMeasurement | null, broken: boolean) => {
        clearTimeout(timeout);
        signal.removeEventListener('abort', fail);
        active.onmessage = active.onerror = active.onmessageerror = null;
        if (broken) stop();
        resolve(result);
      };
      const fail = () => settle(null, true);
      const timeout = setTimeout(fail, PHOTO_TIMEOUT_MS);
      signal.addEventListener('abort', fail, { once: true });
      active.onmessage = ({ data }: MessageEvent<CatalogueResponse>) => settle(data as ConsistencyMeasurement | null, false);
      active.onerror = active.onmessageerror = fail;
      try { active.postMessage(request); } catch { fail(); }
    }),
  };
}

/** Reads an already granted link; a photo that would need a prompt is reported as unread. */
async function linkedFile(photo: LibraryDocumentRef): Promise<File | null> {
  if (!isLinkedSource(photo.source)) return null;
  const read = await readLinkedFile(photo.source, {
    mustBe: 'whatever-is-there',
    prompt: false, permission: async handle => await handle.queryPermission?.({ mode: 'read' }) === 'granted',
  });
  return read.ok ? read.file : null;
}

async function measurable(photo: LibraryDocumentRef): Promise<{ key: string; request: MeasureRequest } | null> {
  const source = photoMeasurementSourceKey(photo);
  if (photo.source.kind === 'snapshot') return { key: source, request: { kind: 'consistency-snapshot', tileId: photo.source.tileDocumentId } };
  const file = await linkedFile(photo);
  return file && { key: source + photoMeasurementFileKey(file), request: { kind: 'consistency-file', file } };
}

function stillThere(project: ConsistencyProjectKey): boolean {
  return useLibraryStore.getState().projects.some(entry => entry.id === project.id && entry.createdAt === project.createdAt && entry.deletedAt === undefined);
}

async function run(project: LibraryProject, documents: readonly LibraryDocumentRef[], signal: AbortSignal, newMeasurer: () => ConsistencyMeasurer): Promise<void> {
  // Without stored rows (a private window, a full disk) every photo is simply measured again.
  const rows = await readConsistencyRows(project).catch(() => new Map<string, ConsistencyPhotoRow>());
  const live = new Set(project.documents.map(ref => ref.id));
  void removeConsistencyRows(project, [...rows.keys()].filter(id => !live.has(id))).catch(() => undefined);
  const found = new Map<string, ConsistencyPhoto>();
  let done = 0, next = 0, published = 0;
  let unsaved: ConsistencyPhotoRow[] = [];
  const photos = () => documents.flatMap(ref => { const photo = found.get(ref.id); return photo ? [photo] : []; });
  const save = async () => {
    const batch = unsaved;
    unsaved = [];
    // What a stopped check measured is kept; after a workspace erase nothing may be written back.
    if (signal.reason !== WORKSPACE_ERASE_EVENT && batch.length && stillThere(project)) await writeConsistencyRows(project, batch).catch(() => undefined);
  };
  const tell = (phase: ConsistencyCheckState['phase']) => {
    if (signal.aborted) return;
    published = performance.now();
    publish({ projectId: project.id, phase, done, total: documents.length, unreadable: done - found.size, photos: photos() });
  };
  const work = async () => {
    let measurer: ConsistencyMeasurer | null = null;
    try {
      while (next < documents.length && !signal.aborted) {
        const ref = documents[next++]!;
        const source = await measurable(ref).catch(() => null);
        const cached = rows.get(ref.id);
        let measurement = source && cached?.sourceKey === source.key ? cached.measurement : null;
        if (source && !measurement) {
          measurement = await (measurer ??= newMeasurer()).measure(source.request, signal);
          if (signal.aborted) return;
          if (measurement) unsaved.push({ refId: ref.id, sourceKey: source.key, measurement });
          if (unsaved.length >= WRITE_BATCH) void save();
        }
        done++;
        if (source && measurement) found.set(ref.id, { refId: ref.id, sourceKey: source.key, measurement });
        if (performance.now() - published >= PUBLISH_MS) {
          tell('running');
          await new Promise(resolve => setTimeout(resolve, 0));
        }
      }
    } finally { measurer?.close(); }
  };
  await Promise.all(Array.from({ length: Math.min(consistencyWorkerCount(), Math.max(1, documents.length)) }, work));
  await save();
  tell('done');
}

/** Starts, or carries on with, the check of these photos of the project; `ids` null is all of them. */
export function startConsistencyCheck(project: LibraryProject, ids: ReadonlySet<string> | null, again = false, newMeasurer = workerMeasurer): void {
  const documents = project.documents.filter(ref => ref.source.kind !== 'placeholder' && (!ids || ids.has(ref.id)));
  const signature = JSON.stringify([project.id, project.createdAt, documents.map(ref => [ref.id, photoMeasurementSourceKey(ref)])]);
  // A finished check stands unless a linked file could have changed on disk since; cached photos make that re-read cheap.
  const linked = documents.some(ref => ref.source.kind !== 'snapshot');
  if (!again && running?.signature === signature && (state.phase === 'running' || (state.phase === 'done' && !linked))) return;
  running?.controller.abort();
  const controller = new AbortController();
  running = { signature, controller };
  publish({ projectId: project.id, phase: 'running', done: 0, total: documents.length, unreadable: 0, photos: [] });
  run(project, documents, controller.signal, newMeasurer).catch(() => {
    if (!controller.signal.aborted) publish({ ...state, phase: 'failed' });
  });
}

export function stopConsistencyCheck(reason?: string): void {
  running?.controller.abort(reason);
  running = null;
  publish(IDLE);
}
globalThis.addEventListener?.(WORKSPACE_ERASE_EVENT, () => { stopConsistencyCheck(WORKSPACE_ERASE_EVENT); });
