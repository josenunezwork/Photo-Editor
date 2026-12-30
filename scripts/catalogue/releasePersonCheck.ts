import { fork, type ChildProcess } from 'node:child_process';
import { freemem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { areMadeAnimals, confidentExclusions, withCorroboratedPeople, type MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import { METHOD_SAM_VERSION, type MethodSamRequest, type MethodSamResponse } from '@/lib/automation/generalImage/methodSamProtocol';
import { localMethodWorkingSource, resampleAlphaArea } from '@/lib/automation/generalImage/methodLocalSubject';
import { bytesToBase64, decodeGeneralImageBytes } from '@/lib/automation/generalImage/pixels';
import { downscaleForSam } from '@/lib/segmentation/localSamRaster';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { isThingAlone } from '@/lib/segmentation/thingOrPerson';
import { startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { decodeSourceSrgbOrRaw } from './rawSource';
import { flattenStraightAlphaOverColor, hasTransparency, isCutoutPhoto } from './sourceAlpha';
import { batchRead } from './batchJournal';
import type { LocalModelRun } from '../marketplaceBatch/localObjectModel';
import type { KeptMethodWorkers } from './keptMethodWorkers';
import type { CatalogueSubjectSupport } from './localMethod';
import type { SharedMethodSamPort } from './methodWorker';
import { samWorkerPlan, SAM_PERSON_WORKERS_PER_CHILD } from './samWorkerPlan';
import { LIFESTYLE_SOURCE_HOLD } from './lifestyleSource';

type Frame = { readonly width: number; readonly height: number; readonly rgba: Uint8Array };

export interface ReleasePersonReading {
  readonly verdict: 'clear' | 'set-aside' | 'person' | 'unavailable';
  readonly personShare?: number;
  readonly samSeesPerson?: boolean | null;
  readonly error?: string;
}

export const decisiveReading = (reading: ReleasePersonReading): boolean => reading.verdict !== 'unavailable' && reading.samSeesPerson !== null;

export function releasePersonHoldReason(reading: ReleasePersonReading | undefined): string | null {
  if (!reading) return null;
  return reading.verdict === 'person' ? LIFESTYLE_SOURCE_HOLD : reading.verdict === 'unavailable' ? 'person-check-unavailable' : null;
}

export interface ReleasePersonPorts {
  readonly segmentPeople: LocalObjectModelPorts['segmentPeople'];
  readonly segmentObject?: LocalObjectModelPorts['segmentObject'];
  readonly samSeesPerson?: (source: Frame) => Promise<boolean | null>;
  readonly readBodyShare?: LocalObjectModelPorts['readBodyShare'];
}

// Measured: product specks ~0.0012 vs real persons 0.128-0.887 across 20 calibration photos.
// Below 0.01 a person mask is treated as a speck and set aside when SAM sees no person or animal.
export const RELEASE_PERSON_SPECK_SHARE = 0.01;

export async function readReleasePerson(original: Frame, ports: ReleasePersonPorts): Promise<ReleasePersonReading> {
  const source = hasTransparency(original.rgba)
    ? { width: original.width, height: original.height, rgba: flattenStraightAlphaOverColor(original.rgba, [255, 255, 255]) } : original;
  const working = localMethodWorkingSource(source);
  const frame = { width: working.width, height: working.height, rgba: working.data };
  const people = await ports.segmentPeople(frame);
  const area = people ? people.reduce((sum, value) => sum + Number(value >= 128), 0) : 0;
  if (!people || !area) return { verdict: 'clear' };
  const personShare = area / people.length;
  // Skip SAM on cutouts: SAM answers yes to printed animals on product packaging (such as fish drawn on a box).
  if (personShare < RELEASE_PERSON_SPECK_SHARE && isCutoutPhoto(original.rgba)) return { verdict: 'set-aside', personShare };
  const { segmentObject, readBodyShare } = ports;
  if (!segmentObject) return { verdict: 'person', personShare };
  const keepsPerson = async (sees: () => Promise<boolean | null>) => {
    const corroborated = withCorroboratedPeople({ segmentObject, segmentPeople: async () => people }, sees);
    await corroborated.segmentObject(source);
    return await corroborated.segmentPeople(frame) !== null;
  };
  if (!ports.samSeesPerson) {
    const thing = readBodyShare !== undefined && !await keepsPerson(async () => {
      const { alpha, width, height } = await segmentObject(source);
      return !await isThingAlone(frame, resampleAlphaArea(alpha, width, height, frame.width, frame.height), readBodyShare);
    });
    return { verdict: thing ? 'set-aside' : 'person', personShare };
  }
  const samSeesPerson = await ports.samSeesPerson(source).catch(() => null);
  if (samSeesPerson !== false) return { verdict: 'person', personShare, samSeesPerson };
  // A speck SAM confidently calls no person is set aside wherever it lies (a 0.12% speck by a corner badge held a plain
  // headphone shot); the smallest real hand or person measured 12.8% of the frame.
  if (personShare < RELEASE_PERSON_SPECK_SHARE) return { verdict: 'set-aside', personShare, samSeesPerson };
  return { verdict: await keepsPerson(async () => samSeesPerson) ? 'person' : 'set-aside', personShare, samSeesPerson };
}

export async function samSeesPersonOrAnimal(port: MethodSamPort, source: Frame): Promise<boolean | null> {
  try {
    const { raster } = downscaleForSam(source);
    const digest = await sha256Bytes(raster.rgba);
    const signal = AbortSignal.timeout(180_000);
    const base = { version: METHOD_SAM_VERSION, requestId: 'release-person-' + digest.slice(0, 16),
      source: { width: raster.width, height: raster.height, rgbaBase64: bytesToBase64(raster.rgba), sha256: digest } };
    const decode = (response: MethodSamResponse) => response.masks.map(entry => {
      const mask = decodeGeneralImageBytes(entry.alpha8Base64, raster.width * raster.height);
      if (!mask) throw new Error('invalid-local-sam-mask');
      return { mask, score: entry.score };
    });
    const ask = async (noun: string) => confidentExclusions(decode(await port.segment({ ...base, mode: 'text', text: noun }, signal))).map(entry => entry.mask);
    if ((await ask('person')).length) return true;
    const animals = await ask('animal');
    return animals.length > 0 && !await areMadeAnimals(animals, ask);
  } catch {
    return null;
  }
}

export interface ReleasePersonReader {
  read(source: string): Promise<ReleasePersonReading>;
  close(): Promise<void>;
}

const unavailable = (error: unknown): ReleasePersonReading =>
  ({ verdict: 'unavailable', error: error instanceof Error ? error.message.split('\n', 1)[0]! : String(error) });

export async function runReleasePersonPool(sources: readonly string[], workers: number,
  open: () => ReleasePersonReader): Promise<Map<string, ReleasePersonReading>> {
  const readings: ReleasePersonReading[] = [];
  const readers: ReleasePersonReader[] = [];
  let next = 0;
  try {
    await Promise.all(Array.from({ length: Math.max(1, Math.min(workers, sources.length)) }, async () => {
      if (next >= sources.length) return;
      const reader = open();
      readers.push(reader);
      while (next < sources.length) {
        const index = next++;
        readings[index] = await reader.read(sources[index]!).catch(unavailable);
      }
    }));
  } finally {
    await Promise.allSettled(readers.map(reader => reader.close()));
  }
  return new Map(sources.map((source, index) => [source, readings[index]!]));
}

export function openReleasePersonReader(input: string, method: unknown, sharedSegmenter?: MethodSamPort, lent?: {
  readonly support: () => Promise<Pick<CatalogueSubjectSupport, 'segmenter' | 'objectModel'>>;
  readonly runModel?: LocalModelRun;
  readonly decoder: () => Promise<BrowserColorDecoder>;
}): ReleasePersonReader {
  let opened: Promise<{ ports: ReleasePersonPorts; close(): Promise<void> }> | undefined;
  let decoder: Promise<BrowserColorDecoder> | undefined;
  const open = async () => {
    const [{ openLocalPersonModel }, { openCatalogueSubjectSupport }] = await Promise.all([import('./localPersonEvidence'), import('./localMethod')]);
    const person = openLocalPersonModel('subject', undefined, lent?.runModel);
    const { support, close } = lent ? { support: await lent.support(), close: async () => {} }
      : await openCatalogueSubjectSupport({ method, ...(sharedSegmenter ? { segmenter: sharedSegmenter } : {}) });
    const segmenter = support.segmenter;
    const ports: ReleasePersonPorts = {
      segmentPeople: frame => person.segmentPeople(frame),
      ...(support.objectModel ? { segmentObject: support.objectModel.segmentObject, readBodyShare: support.objectModel.readBodyShare } : {}),
      ...(segmenter ? { samSeesPerson: (source: Frame) => samSeesPersonOrAnimal(segmenter, source) } : {}),
    };
    return { ports, close: async () => { await Promise.all([person.close(), close()]); } };
  };
  return {
    async read(source) {
      try {
        const bytes = new Uint8Array(await batchRead(join(input, source), 128 * 1024 ** 2));
        const { ports } = await (opened ??= open());
        const decoded = await decodeSourceSrgbOrRaw(bytes, lent?.decoder ?? (() => decoder ??= startBrowserColorDecoder()));
        if (!decoded.ok) throw new Error(decoded.reason);
        return await readReleasePerson(decoded.source, ports);
      } catch (error) {
        return unavailable(error);
      }
    },
    async close() {
      await Promise.all([opened?.then(models => models.close(), () => undefined), decoder?.then(opened => opened.close(), () => undefined)]);
    },
  };
}

export type WorkerRequest =
  | { readonly type: 'read'; readonly input: string; readonly method: unknown; readonly source: string; readonly sharedSam?: true }
  | { readonly type: 'segmented'; readonly id: number; readonly response: MethodSamResponse }
  | { readonly type: 'segment-failed'; readonly id: number; readonly reason: string };
export type WorkerSegment =
  | { readonly kind: 'segment'; readonly id: number; readonly request: MethodSamRequest }
  | { readonly kind: 'segment-cancel'; readonly id: number };
export type WorkerMessage = ReleasePersonReading | WorkerSegment;
const isSegment = (message: WorkerMessage): message is WorkerSegment => 'kind' in message;

const forkPersonWorker = () => fork(fileURLToPath(new URL('../../node_modules/vite-node/vite-node.mjs', import.meta.url)),
  [fileURLToPath(import.meta.url), '--release-person-worker'], { serialization: 'advanced', stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: [] });

export const RELEASE_PERSON_WORKER_EXITS = 2;

/**
 * The same reader in a child process, started on first read and started again if it exits. After
 * `RELEASE_PERSON_WORKER_EXITS` exits in a row with no answer between them, every later photo is `unavailable` at once.
 * With `segmenter` the worker asks this process for SAM 3.1 instead of starting a child of its own; a request the
 * worker leaves behind (it exited, or withdrew it) is aborted here, so it never holds the shared queue.
 */
export function forkReleasePersonReader(input: string, method: unknown, start: () => ChildProcess = forkPersonWorker,
  segmenter?: SharedMethodSamPort): ReleasePersonReader {
  let child: ChildProcess | undefined;
  let exited: Promise<void> = Promise.resolve();
  let exits = 0;
  let job: object = {};
  const serve = (started: ChildProcess, port: SharedMethodSamPort) => {
    const segments = new Map<number, AbortController>();
    const reply = (message: WorkerRequest) => { if (started.connected) started.send(message, () => undefined); };
    const drop = () => { for (const controller of segments.values()) controller.abort(); segments.clear(); };
    started.once('disconnect', drop); started.once('exit', drop); started.once('error', drop);
    started.on('message', (message: WorkerMessage) => {
      if (!isSegment(message)) return;
      if (message.kind === 'segment-cancel') { segments.get(message.id)?.abort(); segments.delete(message.id); return; }
      const { id } = message;
      const controller = new AbortController();
      segments.set(id, controller);
      port.segment(message.request, controller.signal, job).then(
        response => { if (segments.delete(id)) reply({ type: 'segmented', id, response }); },
        (error: unknown) => { if (segments.delete(id)) reply({ type: 'segment-failed', id, reason: error instanceof Error ? error.message : String(error) }); });
    });
  };
  const launch = () => {
    const started = start();
    if (segmenter) serve(started, segmenter);
    exited = new Promise<void>(resolve => {
      started.once('exit', () => resolve());
      if (started.pid === undefined) started.once('error', () => resolve());
    });
    return started;
  };
  return {
    async read(source) {
      if (!child?.connected) {
        if (exits >= RELEASE_PERSON_WORKER_EXITS) return unavailable(new Error('person-check-worker-exited'));
        await exited;
        child = launch();
      }
      const worker = child;
      job = {};
      return new Promise<ReleasePersonReading>(resolve => {
        const cleanup = () => { worker.off('message', message); worker.off('disconnect', gone); worker.off('error', failed); };
        const message = (reading: WorkerMessage) => { if (isSegment(reading)) return; exits = 0; cleanup(); resolve(reading); };
        const gone = () => { exits++; cleanup(); resolve(unavailable(new Error('person-check-worker-exited'))); };
        const failed = (cause: Error) => { exits++; cleanup(); resolve(unavailable(cause)); };
        worker.on('message', message); worker.once('disconnect', gone); worker.once('error', failed);
        worker.send({ type: 'read', input, method, source, ...(segmenter ? { sharedSam: true as const } : {}) } satisfies WorkerRequest,
          cause => { if (cause) failed(cause); });
      });
    },
    async close() {
      if (child?.connected) child.disconnect();
      await exited;
    },
  };
}

/**
 * The most person-check workers. Measured 2026-12-10 (w-samscale, 20 synthetic person photos, median of 3 interleaved):
 * 4 workers on one shared SAM 3.1 child 28.3 s, 8 on one 29.8 s, 8 on two children 25.0 s, 4 on four 31.6 s. More
 * workers only help with a child per `RELEASE_PERSON_WORKERS_PER_CHILD` of them.
 */
export const RELEASE_PERSON_MAX_WORKERS = 8;
export const RELEASE_PERSON_WORKERS_PER_CHILD = SAM_PERSON_WORKERS_PER_CHILD;
/**
 * One worker's person model and object model: 1,682 MB peak running both on a 4:5 1K photo, rounded up. Its SAM 3.1
 * is a shared child (`RELEASE_PERSON_SAM_BYTES`). Measured 2026-12-10 (`ps` RSS every 100 ms).
 */
const RELEASE_PERSON_WORKER_BYTES = 1.75 * 1024 ** 3;
// One shared SAM 3.1 child peaked at 4.47-5.05 GiB including MPS memory, rounded up to 5.25 GiB.
const RELEASE_PERSON_SAM_BYTES = 5.25 * 1024 ** 3;

/**
 * Person-check workers for `count` photos (`samWorkerPlan`): as many shared SAM 3.1 children as fit in the memory free
 * now after 1 GiB of headroom, `RELEASE_PERSON_WORKERS_PER_CHILD` workers each, at most the release's --jobs, the
 * photo count and `RELEASE_PERSON_MAX_WORKERS`. --jobs is sized for Method's workers.
 */
export function releasePersonWorkerCount(jobs: number, count: number, available = process.availableMemory?.() ?? freemem()): number {
  return samWorkerPlan({ available, cores: Number.MAX_SAFE_INTEGER, perWorkerBytes: RELEASE_PERSON_WORKER_BYTES, childBytes: RELEASE_PERSON_SAM_BYTES,
    ratio: RELEASE_PERSON_WORKERS_PER_CHILD, maxWorkers: Math.max(1, Math.min(jobs, count, RELEASE_PERSON_MAX_WORKERS)) }).workers;
}

type SubjectSupport = { readonly support: { readonly segmenter?: MethodSamPort }; close(): Promise<void> };
export interface ReleasePersonCheckOptions {
  readonly openSupport?: (method: unknown) => Promise<SubjectSupport>;
  readonly fork?: () => ChildProcess;
  readonly workers?: number;
  readonly perChild?: number;
  readonly kept?: KeptMethodWorkers;
}

export async function runReleasePersonCheck(input: string, method: unknown, sources: readonly string[], jobs = 1,
  options: ReleasePersonCheckOptions = {}): Promise<Map<string, ReleasePersonReading>> {
  const { kept, ...fresh } = options;
  const readers = kept?.readers.slice(0, RELEASE_PERSON_MAX_WORKERS) ?? [];
  if (kept && readers.length) {
    const free = readers.values();
    const readings = await runReleasePersonPool(sources, readers.length, () => {
      const read = free.next().value!;
      return { read: source => read(input, method, source), close: async () => {} };
    });
    await kept.close();
    const unread = sources.filter(source => !decisiveReading(readings.get(source)!));
    if (unread.length) for (const [source, reading] of await runReleasePersonCheck(input, method, unread, jobs, fresh)) readings.set(source, reading);
    return readings;
  }
  const workers = options.workers ?? releasePersonWorkerCount(jobs, sources.length);
  if (workers === 1) return runReleasePersonPool(sources, workers, () => openReleasePersonReader(input, method));
  const openSupport = options.openSupport ?? (async (method: unknown) => (await import('./localMethod')).openCatalogueSubjectSupport({ method }));
  const subject = await openSupport(method).catch(() => undefined);
  const port = subject?.support.segmenter;
  const segmenters = port ? (await import('./methodWorker')).shareMethodSegmenters(port, () => openSupport(method), options.perChild ?? RELEASE_PERSON_WORKERS_PER_CHILD) : undefined;
  let opened = 0;
  try {
    return await runReleasePersonPool(sources, workers,
      () => forkReleasePersonReader(input, method, options.fork, segmenters?.forWorker(opened++)));
  } finally {
    await segmenters?.close();
    await subject?.close();
  }
}

export interface ReleasePersonWorkerChannel {
  readonly connected: boolean;
  send(message: WorkerMessage, callback?: (error: Error | null) => void): unknown;
  disconnect(): void;
  on(event: 'message', listener: (request: WorkerRequest) => void): unknown;
}

export function serveReleasePersonWorker(channel: ReleasePersonWorkerChannel,
  open: (input: string, method: unknown, segmenter?: MethodSamPort) => ReleasePersonReader = openReleasePersonReader) {
  let reader: ReleasePersonReader | undefined;
  const segments = new Map<number, { resolve(response: MethodSamResponse): void; reject(error: Error): void }>();
  let nextSegment = 0;
  const parentSam: MethodSamPort = {
    segment(request, signal) {
      if (signal.aborted || !channel.connected) return Promise.reject(new Error('sam31-cancelled'));
      const id = nextSegment++;
      return new Promise<MethodSamResponse>((resolve, reject) => {
        const settle = <T>(done: (value: T) => void) => (value: T) => { signal.removeEventListener('abort', abort); segments.delete(id); done(value); };
        const abort = () => {
          segments.delete(id);
          if (channel.connected) channel.send({ kind: 'segment-cancel', id });
          reject(new Error('sam31-cancelled'));
        };
        segments.set(id, { resolve: settle(resolve), reject: settle(reject) });
        signal.addEventListener('abort', abort, { once: true });
        channel.send({ kind: 'segment', id, request }, error => { if (error) segments.get(id)?.reject(error); });
      });
    },
  };
  channel.on('message', request => {
    if (request.type === 'segmented') { segments.get(request.id)?.resolve(request.response); return; }
    if (request.type === 'segment-failed') { segments.get(request.id)?.reject(new Error(request.reason)); return; }
    reader ??= open(request.input, request.method, request.sharedSam ? parentSam : undefined);
    void reader.read(request.source).then(reading => {
      if (channel.connected) channel.send(reading, error => { if (error && channel.connected) channel.disconnect(); });
    });
  });
  return { close: async () => { await reader?.close().catch(() => undefined); } };
}

if (process.argv.includes('--release-person-worker')) {
  const worker = serveReleasePersonWorker(process as unknown as ReleasePersonWorkerChannel);
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    await worker.close();
    process.exit();
  };
  process.once('disconnect', () => { void close(); });
  process.once('SIGTERM', () => { void close(); });
  process.once('SIGINT', () => { void close(); });
}
