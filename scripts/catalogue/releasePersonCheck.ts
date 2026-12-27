import { fork, type ChildProcess } from 'node:child_process';
import { freemem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { confidentExclusions, withCorroboratedPeople, type MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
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

/**
 * What the release-level person check found on one original about to be released:
 * - `clear`: the bundled person model found no person;
 * - `set-aside`: its mask lay on the product and SAM 3.1 confidently saw no person or animal (a selfie-model false alarm),
 *   or, where no SAM 3.1 is set up, the person model itself found no hair and no skin on a thing that stands free;
 * - `person`: a person is kept, so the photo is held as a lifestyle photo;
 * - `unavailable`: the check itself failed, so the photo is held rather than released unchecked.
 */
export interface ReleasePersonReading {
  readonly verdict: 'clear' | 'set-aside' | 'person' | 'unavailable';
  /** Share of the working frame the person mask covers. */
  readonly personShare?: number;
  /** SAM 3.1's answer: true sees a person or live animal, null could not say. Absent when not asked (no mask, or no SAM). */
  readonly samSeesPerson?: boolean | null;
  readonly error?: string;
}

/** A reading worth keeping: the check answered, and SAM 3.1 did not fail to. */
export const decisiveReading = (reading: ReleasePersonReading): boolean => reading.verdict !== 'unavailable' && reading.samSeesPerson !== null;

/** The held reason a person reading gives a row, or null when the row may be released. */
export function releasePersonHoldReason(reading: ReleasePersonReading | undefined): string | null {
  if (!reading) return null;
  return reading.verdict === 'person' ? LIFESTYLE_SOURCE_HOLD : reading.verdict === 'unavailable' ? 'person-check-unavailable' : null;
}

export interface ReleasePersonPorts {
  /** The bundled person model on the Method's working grid (`openLocalPersonModel`). */
  readonly segmentPeople: LocalObjectModelPorts['segmentPeople'];
  /** The object model's product plane; absent, a person mask cannot be measured against the product and is kept. */
  readonly segmentObject?: LocalObjectModelPorts['segmentObject'];
  /** Whether SAM 3.1 confidently sees a person or live animal in the frame; null when it cannot say. */
  readonly samSeesPerson?: (source: Frame) => Promise<boolean | null>;
  /** The second reading where there is no SAM 3.1. */
  readonly readBodyShare?: LocalObjectModelPorts['readBodyShare'];
}

/**
 * Below this share of the frame a person mask is a speck, not a hand: set aside when SAM 3.1 confidently sees no person
 * or animal. Measured: product specks 0.0012 (batchrun headphones2-v23); persons 0.128 to 0.887 (20 calibration photos).
 */
export const RELEASE_PERSON_SPECK_SHARE = 0.01;

/**
 * One original: the person model on the source, then Method's own corroboration (`withCorroboratedPeople`): a mask lying
 * almost wholly on the product is set aside only when SAM 3.1 confidently finds no person or animal. Without SAM the person
 * model is read again (`isThingAlone`); without the object model the mask keeps the hold. The models take no alpha channel, so a transparent photo is shown to them on
 * white: given its raw colours they saw the product on whatever is hidden under the clear pixels.
 */
export async function readReleasePerson(original: Frame, ports: ReleasePersonPorts): Promise<ReleasePersonReading> {
  const source = hasTransparency(original.rgba)
    ? { width: original.width, height: original.height, rgba: flattenStraightAlphaOverColor(original.rgba, [255, 255, 255]) } : original;
  const working = localMethodWorkingSource(source);
  const frame = { width: working.width, height: working.height, rgba: working.data };
  const people = await ports.segmentPeople(frame);
  const area = people ? people.reduce((sum, value) => sum + Number(value >= 128), 0) : 0;
  if (!people || !area) return { verdict: 'clear' };
  const personShare = area / people.length;
  // A shop's own cutout has no room behind it, so a speck there is print on the product, not somebody in a scene. SAM is
  // not asked: it also answers yes to a printed animal (fish drawn on a box held a kit with nobody in it).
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
  // SAM first: it answers in about 0.2 s where the object model takes about 5 s, and any answer but a confident "no"
  // keeps the mask whatever the product measures, so the object model runs only when its measure can still matter.
  const samSeesPerson = await ports.samSeesPerson(source).catch(() => null);
  if (samSeesPerson !== false) return { verdict: 'person', personShare, samSeesPerson };
  // A speck SAM confidently calls no person is set aside wherever it lies (a 0.12% speck by a corner badge held a plain
  // headphone shot); the smallest real hand or person measured 12.8% of the frame.
  if (personShare < RELEASE_PERSON_SPECK_SHARE) return { verdict: 'set-aside', personShare, samSeesPerson };
  return { verdict: await keepsPerson(async () => samSeesPerson) ? 'person' : 'set-aside', personShare, samSeesPerson };
}

/**
 * Things made in an animal's shape. Six live animals got no answer to either; a clay bull, a jackal statue and a plush
 * lion each got one at 0.84 or more.
 */
const MADE_ANIMAL_NOUNS = ['toy', 'sculpture'] as const;

/** Share of every animal's mask that toys and sculptures must cover. A live pet beside its toy leaves its own mask bare. */
export const MADE_ANIMAL_COVER = 0.9;

/**
 * SAM 3.1 asked for a person and an animal, read with Method's own confidence floor (`confidentExclusions`). It calls a
 * figurine an animal too, so an animal that is wholly a toy or sculpture is the product and does not count.
 */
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
    if (!animals.length) return false;
    const made: Uint8Array[] = [];
    for (const noun of MADE_ANIMAL_NOUNS) {
      made.push(...await ask(noun));
      if (animals.every(animal => {
        let area = 0, covered = 0;
        animal.forEach((value, i) => { if (value >= 128) { area += 1; if (made.some(mask => mask[i]! >= 128)) covered += 1; } });
        return covered >= area * MADE_ANIMAL_COVER;
      })) return false;
    }
    return true;
  } catch {
    return null;
  }
}

/** Reads one original at a time; a reading it cannot make is `unavailable`, never thrown. */
export interface ReleasePersonReader {
  read(source: string): Promise<ReleasePersonReading>;
  close(): Promise<void>;
}

const unavailable = (error: unknown): ReleasePersonReading =>
  ({ verdict: 'unavailable', error: error instanceof Error ? error.message.split('\n', 1)[0]! : String(error) });

/**
 * The check over `sources` on up to `workers` readers at once, each taking the next photo as it finishes one. The map
 * lists the sources in the order given, whatever order the readers finished in, so the result equals a serial run.
 */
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

/**
 * The person check in this process. Models load on first need: the object model only for a photo with a person mask,
 * SAM 3.1 only for a mask lying on the product. With `sharedSegmenter` (a worker's line to the parent's shared SAM 3.1 child)
 * no child of its own is started. With `lent` the models and the decoder are the caller's, already loaded, and stay open.
 */
export function openReleasePersonReader(input: string, method: unknown, sharedSegmenter?: MethodSamPort, lent?: {
  readonly support: () => Promise<Pick<CatalogueSubjectSupport, 'segmenter' | 'objectModel'>>;
  /** Runs the person model where it is loaded; absent, this process loads the bundled one. */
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
        // The file first: a photo that cannot be read fails on its own account, before any model is loaded.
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

/**
 * Parent to worker: a photo to read (`sharedSam`: SAM 3.1 is asked of the parent, not a child of the worker's own), or
 * the answer to a SAM 3.1 request the worker made while reading. Worker to parent: the reading, or a SAM 3.1 request
 * (`segment`) and its withdrawal (`segment-cancel`). A reading carries no `kind`.
 */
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

/** A worker that exits this many times running without one answer is not started again: each start costs 35-45 s. */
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
  /** The photo being read, as the shared port's budget key: one fresh object per read, never the photo's bytes. */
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
/** Workers per shared SAM 3.1 child: 4 (8 on two children was the fastest arm; 8 on one, and one each, were slower). */
export const RELEASE_PERSON_WORKERS_PER_CHILD = SAM_PERSON_WORKERS_PER_CHILD;
/**
 * One worker's person model and object model: 1,682 MB peak running both on a 4:5 1K photo, rounded up. Its SAM 3.1
 * is a shared child (`RELEASE_PERSON_SAM_BYTES`). Measured 2026-12-10 (`ps` RSS every 100 ms).
 */
const RELEASE_PERSON_WORKER_BYTES = 1.75 * 1024 ** 3;
/**
 * One shared SAM 3.1 child: 4.47-5.05 GiB peak `top` footprint (MPS memory included) across the w-samscale person arms
 * (2026-12-10), rounded up to a quarter GiB. It was 7 GiB (w-personsamshare: 6,908 MB RSS at load).
 */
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
  /** Opens this process's subject support (`openCatalogueSubjectSupport`); tests substitute a fake SAM 3.1. */
  readonly openSupport?: (method: unknown) => Promise<SubjectSupport>;
  readonly fork?: () => ChildProcess;
  readonly workers?: number;
  /** Workers per shared SAM 3.1 child (`shareMethodSegmenters`); the bench varies it, the release uses the default. */
  readonly perChild?: number;
  /** Method's workers with their models still loaded, when a Method run came just before. */
  readonly kept?: KeptMethodWorkers;
}

/**
 * The release's person check over the originals about to be released, on `releasePersonWorkerCount` worker processes.
 * One worker, or one photo, reads in this process. On several workers this process keeps the one SAM 3.1 child they
 * all ask (`shareMethodSegmenters`, as Method's workers share theirs), started on the first request; without an
 * installed SAM 3.1 each worker reads as it always has.
 *
 * After a Method run its own open workers read instead (`kept`), so no model is loaded twice. A photo they give no
 * answer for, or that their SAM 3.1 could not judge, is then read as above on fresh models.
 */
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

/** A worker's end of the IPC channel: `process` in a forked worker; tests pass an in-process pair. */
export interface ReleasePersonWorkerChannel {
  readonly connected: boolean;
  send(message: WorkerMessage, callback?: (error: Error | null) => void): unknown;
  disconnect(): void;
  on(event: 'message', listener: (request: WorkerRequest) => void): unknown;
}

/**
 * The worker loop: reads each photo the parent sends, one at a time. A read marked `sharedSam` asks the parent for
 * SAM 3.1 over the channel (`segment`, answered by `segmented` or `segment-failed`); a request the reader aborts is
 * withdrawn (`segment-cancel`), and a refused one fails, which `samSeesPersonOrAnimal` reads as "cannot say".
 */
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
