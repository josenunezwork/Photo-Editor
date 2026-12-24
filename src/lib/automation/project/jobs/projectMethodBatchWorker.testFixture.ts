import { AsyncLocalStorage } from 'node:async_hooks';
import { IDBFactory } from 'fake-indexeddb';
import { vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { sampleTestProof, sampleTestSources, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import type { LibraryProject } from '@/lib/library/types';
import { AutomationJobCoordinator } from './coordinator';
import { AutomationJobsDatabase } from './database';
import type { ProjectMethodWorkerConfig, ProjectMethodWorkerOutcome, ProjectMethodWorkerRequest, ProjectMethodWorkerResponse } from './projectMethodBatchProtocol';
import type { AutomationJobPlan } from './types';
import { prepareProjectMethodPhoto } from './projectMethodPhotoPrepare';
import { readProjectMethodPlan } from './projectMethodPlan';
import type { ProjectMethodPublicationRequest, ProjectMethodUndoRequest } from './projectMethodKeep';
import { createProjectMethodSubmission } from './projectMethodPlan';
import { PROJECT_METHOD_FILE_DECODER, PROJECT_METHOD_SNAPSHOT_DECODER } from './projectMethodSourceReader';

/**
 * Runs the real `projectMethodBatch.worker.ts` under vitest. Each `new Worker(...)` evaluates its own copy of the
 * module (a unique import query) against its own `self`, and every message in either direction is delivered as a
 * structured clone (transfer list honoured, functions refused) on a later task, as a browser worker boundary does.
 *
 * The module reads `self` at evaluation and again on every reply, long after other workers were created, so `self`
 * is an accessor over an async-local store: each worker's evaluation and every message delivered to it run inside
 * that worker's store, and every await the module makes inherits it. A plain global assignment per worker would let
 * one worker's replies reach another worker's page side.
 */
interface WorkerScope {
  readonly index: number;
  readonly listeners: ((event: { data: ProjectMethodWorkerRequest }) => void)[];
  postMessage(message: ProjectMethodWorkerResponse, options?: StructuredSerializeOptions | Transferable[]): void;
  addEventListener(type: string, listener: (event: { data: ProjectMethodWorkerRequest }) => void): void;
}

const scopes = new AsyncLocalStorage<WorkerScope>();
// Outside a worker's store `self` is what the environment gave the page (absent in Node, the window under jsdom);
// the page side never sees a worker's scope.
const pageSelf: unknown = (globalThis as { self?: unknown }).self;
Object.defineProperty(globalThis, 'self', { configurable: true, get: () => scopes.getStore() ?? pageSelf });

/** What the harness saw: one entry per worker created, and every message that crossed. */
export interface RealWorkerTrace {
  readonly created: number;
  /** Message listeners each worker's own module evaluation registered; one each proves one module per worker. */
  readonly listenersPerWorker: readonly number[];
  readonly configs: readonly ProjectMethodWorkerConfig[];
  readonly toWorker: readonly ProjectMethodWorkerRequest['kind'][];
  readonly fromWorker: readonly ProjectMethodWorkerResponse[];
  readonly terminated: number;
}

const transferList = (options?: StructuredSerializeOptions | Transferable[]): Transferable[] =>
  Array.isArray(options) ? options : [...(options?.transfer ?? [])];

let instances = 0;

/**
 * Installs real workers as the global `Worker` (plus the `OffscreenCanvas` and `navigator` the executor's worker test
 * reads) until `vi.unstubAllGlobals()`. Returns the live trace.
 */
export function realProjectMethodWorkers(options: { readonly hardwareConcurrency?: number } = {}): RealWorkerTrace {
  const trace = { created: 0, listenersPerWorker: [] as number[], configs: [] as ProjectMethodWorkerConfig[],
    toWorker: [] as ProjectMethodWorkerRequest['kind'][], fromWorker: [] as ProjectMethodWorkerResponse[], terminated: 0 };
  class RealProjectMethodWorker {
    onmessage: ((event: MessageEvent<ProjectMethodWorkerResponse>) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    onmessageerror: ((event: unknown) => void) | null = null;
    private terminated = false;
    private readonly scope: WorkerScope;
    private readonly ready: Promise<void>;

    constructor(url: URL | string) {
      if (!String(url).includes('projectMethodBatch.worker')) throw new Error(`Unexpected worker module: ${String(url)}`);
      const index = trace.created++;
      trace.listenersPerWorker.push(0);
      const listeners: WorkerScope['listeners'] = [];
      this.scope = {
        index, listeners,
        postMessage: (message, transfer) => {
          const data = structuredClone(message, { transfer: transferList(transfer) });
          // Delivered outside every worker's store, on a later task, and never after terminate().
          scopes.exit(() => setTimeout(() => {
            if (this.terminated) return;
            trace.fromWorker.push(data);
            this.onmessage?.({ data } as MessageEvent<ProjectMethodWorkerResponse>);
          }, 0));
        },
        addEventListener(type, listener) {
          if (type !== 'message') return;
          listeners.push(listener);
          trace.listenersPerWorker[index]!++;
        },
      };
      const instance = ++instances;
      this.ready = scopes.run(this.scope, () => import(/* @vite-ignore */ `./projectMethodBatch.worker.ts?instance=${instance}`))
        .then(() => undefined, (error: unknown) => {
          setTimeout(() => { if (!this.terminated) this.onerror?.(error); }, 0);
          throw error;
        });
    }

    postMessage(message: ProjectMethodWorkerRequest, transfer?: StructuredSerializeOptions | Transferable[]): void {
      // Cloned now, as a browser does, so a function throws here and a transferred buffer detaches at once.
      const data = structuredClone(message, { transfer: transferList(transfer) });
      if (this.terminated) return;
      trace.toWorker.push(data.kind);
      if (data.kind === 'configure') trace.configs.push(data.config);
      // Messages sent before the module finished evaluating wait for it, in order.
      void this.ready.then(() => new Promise<void>(resolve => setTimeout(() => {
        if (!this.terminated) scopes.run(this.scope, () => { for (const listener of this.scope.listeners) listener({ data }); });
        resolve();
      }, 0)), () => undefined);
    }

    terminate(): void {
      if (!this.terminated) trace.terminated++;
      this.terminated = true;
    }
  }
  vi.stubGlobal('navigator', { hardwareConcurrency: options.hardwareConcurrency ?? 8 });
  vi.stubGlobal('Worker', RealProjectMethodWorker);
  vi.stubGlobal('OffscreenCanvas', class {});
  return trace;
}

/** Pixels the mocked snapshot store returns, by tile document id. Test files mock `loadProjectDocumentSnapshotResource` over it. */
export type ProjectMethodSnapshotPixels = Map<string, PixelBuffer>;

/**
 * The read the worker makes for a snapshot photo (`readProjectMethodPixels`), served from `pixels`: a copy each time,
 * `null` for a tile it does not hold, and a refusal over the pixel bound.
 */
export async function readTestSnapshot(pixels: ProjectMethodSnapshotPixels, tileDocumentId: string, maxPixels?: number): Promise<PixelBuffer | null> {
  const stored = pixels.get(tileDocumentId);
  if (!stored) return null;
  if (maxPixels !== undefined && stored.width * stored.height > maxPixels) throw new Error('The snapshot is larger than its bound.');
  return { width: stored.width, height: stored.height, data: new Uint8Array(stored.data) };
}

export interface RealWorkerSetupOptions {
  readonly total?: number;
  readonly now?: () => number;
  readonly reviewDrafts?: boolean;
  /** The look's output edge and the photos' scale, as `methodJobTestSetup`'s `dimensions`. */
  readonly targetEdge?: number;
  readonly sourceScale?: number;
  /** Photo 0 is a linked file with these bytes at run time (the witness records the setup's own bytes). */
  readonly linkedFileBytes?: Uint8Array;
  /** The job's id (default `method-job`). The worker pool keeps per-tab retry memory by job id. */
  readonly jobId?: string;
  /** Photos neither path can read: no snapshot pixels, and the host's `readSource` port throws. */
  readonly unreadable?: readonly number[];
}

/**
 * `methodJobTestSetup` with every photo shaped as the worker reads it: a snapshot photo's source carries the revision,
 * decoder and byte digest `readProjectMethodPixels` builds, so the host's `readSource` port and the worker's own read
 * give the same witness. Fills `snapshots` with each photo's pixels under its tile id `head-<ordinal>`.
 */
export async function realWorkerJobSetup(snapshots: ProjectMethodSnapshotPixels, options: RealWorkerSetupOptions = {}) {
  const total = options.total ?? 5;
  const version = await sampleTestVersion(options.targetEdge);
  const { proof } = await sampleTestProof(version, 3, undefined, options.sourceScale);
  const bases = await sampleTestSources(3, options.sourceScale);
  const sources: LocalMethodSource[] = await Promise.all(Array.from({ length: total }, async (_, index) => {
    const base = bases[index % bases.length]!;
    const rgba = new Uint8Array(base.rgba);
    snapshots.set(`head-${index}`, { width: base.width, height: base.height, data: new Uint8Array(rgba) });
    return { width: base.width, height: base.height, rgba, identity: `catalogue-photo-${index}`, revision: `snapshot:head-${index}:1`,
      decoder: PROJECT_METHOD_SNAPSHOT_DECODER, orientation: 1, profile: 'srgb' as const,
      originalByteDigest: await sha256Bytes(rgba), originalByteLength: rgba.byteLength };
  }));
  const project: LibraryProject = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1, documents: sources.map((source, index) => ({
    thumbnail: null, id: source.identity, title: `Photo ${index}`, addedAt: 1, width: source.width, height: source.height, layerCount: 1,
    revisionAtAdd: 1, source: { kind: 'snapshot' as const, tileDocumentId: `head-${index}`, fidelity: 'editable' as const }, versions: [],
  })) };
  let witnessSources = sources;
  const readSources = [...sources];
  if (options.linkedFileBytes) {
    // The witness records the file as imported; the file on disk now holds `linkedFileBytes`.
    const recorded = sources[0]!;
    const fileBytes = new Uint8Array(recorded.rgba);
    const witnessed = { ...recorded, revision: `file:1234:${fileBytes.byteLength}`, decoder: PROJECT_METHOD_FILE_DECODER,
      originalByteDigest: await sha256Bytes(fileBytes), originalByteLength: fileBytes.byteLength };
    witnessSources = [witnessed, ...sources.slice(1)];
    const changed = options.linkedFileBytes;
    // What the page's own decode of the changed file gives the in-thread driver: other pixels under the same revision.
    readSources[0] = { ...witnessed, rgba: new Uint8Array(changed), originalByteDigest: await sha256Bytes(changed) };
    const file = new File([new Uint8Array(changed)], 'photo.png', { type: 'image/png', lastModified: 1234 });
    project.documents[0]!.source = { kind: 'handle', handle: { kind: 'file', name: 'photo.png', getFile: async () => file } as unknown as FileSystemFileHandle };
  }
  const unreadable = new Set((options.unreadable ?? []).map(ordinal => sources[ordinal]!.identity));
  for (const ordinal of options.unreadable ?? []) snapshots.delete(`head-${ordinal}`);
  const witnesses = await Promise.all(witnessSources.map(source => methodSampleWitness(source.identity, source)));
  const submission = await createProjectMethodSubmission({ id: options.jobId ?? 'method-job', dedupeKey: 'run-1', project, version, proof,
    ...(options.reviewDrafts ? { reviewDrafts: true } : {}),
    targets: witnesses.map((witness, index) => ({ documentRefId: sources[index]!.identity, source: witness! })) });
  const indexedDb = new IDBFactory();
  const databaseName = `method-${crypto.randomUUID()}`;
  const database = new AutomationJobsDatabase({ indexedDb, databaseName, now: options.now, readProject: async () => project });
  await database.submit(submission);
  const readSource = vi.fn(async (_project: LibraryProject, id: string) => {
    const source = readSources.find(row => row.identity === id);
    if (!source || unreadable.has(id)) throw new Error('project-photo-unavailable');
    return { ...source, rgba: new Uint8Array(source.rgba) };
  });
  const coordinator = new AutomationJobCoordinator({ database, ownerId: 'tab', getRuntime: () => null, getProject: async () => project,
    projectMethod: { readSource } });
  let commands = 0;
  const beforeRefs = new Map<string, LibraryProject['documents'][number]>();
  // Keep and Undo as the pool parity test drives them: one History command per kept photo, restored refs on Undo.
  const publication = {
    readSource,
    getProject: async () => project,
    publish: vi.fn(async (request: ProjectMethodPublicationRequest, start: () => Promise<boolean>) => {
      const ref = project.documents.find(row => row.id === request.target.documentRefId)!;
      if (!await start()) throw new Error('Intent refused');
      if (!request.assertCurrent(project)) throw new Error('stale');
      // Shallow: Keep replaces the ref's source and versions, never mutates them, and a linked handle cannot be cloned.
      beforeRefs.set(request.operationId, { ...ref });
      ref.versions = [...(ref.versions ?? []), { id: request.operationId, tileDocumentId: request.target.headTileDocumentId!,
        estimatedBytes: 0, revisionAtSave: ref.revisionAtAdd ?? 0, savedAt: 2 }];
      ref.source = { kind: 'snapshot', tileDocumentId: request.operationId, fidelity: 'editable' };
      commands++;
      return { operationId: request.operationId, commandId: `command-${commands}`, versionId: request.operationId,
        headTileDocumentId: request.operationId, priorHeadTileDocumentId: request.target.headTileDocumentId!,
        documentRevision: ref.revisionAtAdd ?? 0 };
    }),
    undo: vi.fn(async (request: ProjectMethodUndoRequest, start: () => Promise<boolean>) => {
      const ref = project.documents.find(row => row.id === request.documentRefId)!;
      if (ref.source.kind !== 'snapshot' || ref.source.tileDocumentId !== request.receipt.headTileDocumentId) return false;
      const before = beforeRefs.get(request.receipt.operationId);
      if (!before || !await start()) return false;
      Object.assign(ref, before);
      return true;
    }),
  };
  /** Every row of `storeName` exactly as IndexedDB holds it, before any decoder reads it. */
  const readRawRows = (storeName: string) => new Promise<unknown[]>((resolve, reject) => {
    const open = indexedDb.open(databaseName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const request = db.transaction(storeName, 'readonly').objectStore(storeName).getAll();
      request.onerror = () => { db.close(); reject(request.error); };
      request.onsuccess = () => { db.close(); resolve(request.result as unknown[]); };
    };
  });
  return { database, coordinator, sources, project, version, proof, submission, publication, commands: () => commands, readRawRows };
}

export type RealWorkerSetup = Awaited<ReturnType<typeof realWorkerJobSetup>>;

/**
 * What the real worker answers for one photo, without a worker: the real per-photo procedure
 * (`prepareProjectMethodPhoto`) over the setup's own source, for a test whose stub worker or pool is scripted on
 * purpose (slow, crashing, out of order) but whose candidate must be the one a real worker would send.
 */
export async function realPreparedOutcome(args: {
  readonly jobId: string;
  readonly plan: AutomationJobPlan;
  readonly ordinal: number;
  readonly source: LocalMethodSource;
  readonly reviewDrafts?: boolean;
}): Promise<ProjectMethodWorkerOutcome> {
  const config: ProjectMethodWorkerConfig = { jobId: args.jobId, plan: args.plan, markSet: null, useBrowserSubject: false,
    ...(args.reviewDrafts ? { reviewDrafts: true } : {}), capabilitySummaries: [] };
  const parsed = await readProjectMethodPlan(args.plan);
  const target = parsed.scope.targets[args.ordinal]!;
  const outcome = await prepareProjectMethodPhoto(
    { kind: 'prepare', ordinal: args.ordinal, usePairedSam: false, source: { kind: 'snapshot', id: target.documentRefId, tileDocumentId: `head-${args.ordinal}` } },
    { config: () => config, readPlan: async () => parsed, readPixels: async () => ({ ...args.source, rgba: new Uint8Array(args.source.rgba) }),
      capabilitySessions: () => new Map(), getObjectModel: async () => { throw new Error('No object model in this test.'); },
      portsDone: () => undefined, assertActive: () => undefined });
  return outcome;
}
