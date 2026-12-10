import { fork, type ChildProcess } from 'node:child_process';
import { freemem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { confidentExclusions, withCorroboratedPeople, type MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import { METHOD_SAM_VERSION, type MethodSamResponse } from '@/lib/automation/generalImage/methodSamProtocol';
import { localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import { bytesToBase64, decodeGeneralImageBytes } from '@/lib/automation/generalImage/pixels';
import { downscaleForSam } from '@/lib/segmentation/localSamRaster';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { decodeSourceSrgb, startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { batchRead } from './batchJournal';
import { LIFESTYLE_SOURCE_HOLD } from './lifestyleSource';

type Frame = { readonly width: number; readonly height: number; readonly rgba: Uint8Array };

/**
 * What the release-level person check found on one original about to be released:
 * - `clear`: the bundled person model found no person;
 * - `set-aside`: its mask lay on the product and SAM 3.1 confidently saw no person or animal (a selfie-model false alarm);
 * - `person`: a person is kept, so the photo is held as a lifestyle photo;
 * - `unavailable`: the check itself failed, so the photo is held rather than released unchecked.
 */
export interface ReleasePersonReading {
  readonly verdict: 'clear' | 'set-aside' | 'person' | 'unavailable';
  /** Share of the working frame the person mask covers. */
  readonly personShare?: number;
  /** SAM 3.1's answer: true sees a person or animal, null could not say. Absent when not asked (no mask, or no SAM). */
  readonly samSeesPerson?: boolean | null;
  readonly error?: string;
}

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
  /** Whether SAM 3.1 confidently sees a person or animal in the frame; null when it cannot say. */
  readonly samSeesPerson?: (source: Frame) => Promise<boolean | null>;
}

/**
 * Below this share of the frame a person mask is a speck, not a hand: set aside when SAM 3.1 confidently sees no person
 * or animal. Measured: product specks 0.0012 (batchrun headphones2-v23); persons 0.128 to 0.887 (20 calibration photos).
 */
export const RELEASE_PERSON_SPECK_SHARE = 0.01;

/**
 * One original: the person model on the source, then Method's own corroboration (`withCorroboratedPeople`): a mask lying
 * almost wholly on the product is set aside only when SAM 3.1 confidently finds no person or animal. Without SAM or the
 * object model the mask keeps the hold.
 */
export async function readReleasePerson(source: Frame, ports: ReleasePersonPorts): Promise<ReleasePersonReading> {
  const working = localMethodWorkingSource(source);
  const frame = { width: working.width, height: working.height, rgba: working.data };
  const people = await ports.segmentPeople(frame);
  const area = people ? people.reduce((sum, value) => sum + Number(value >= 128), 0) : 0;
  if (!people || !area) return { verdict: 'clear' };
  const personShare = area / people.length;
  if (!ports.segmentObject || !ports.samSeesPerson) return { verdict: 'person', personShare };
  // SAM first: it answers in about 0.2 s where the object model takes about 5 s, and any answer but a confident "no"
  // keeps the mask whatever the product measures, so the object model runs only when its measure can still matter.
  const samSeesPerson = await ports.samSeesPerson(source).catch(() => null);
  if (samSeesPerson !== false) return { verdict: 'person', personShare, samSeesPerson };
  // A speck SAM confidently calls no person is set aside wherever it lies (a 0.12% speck by a corner badge held a plain
  // headphone shot); the smallest real hand or person measured 12.8% of the frame.
  if (personShare < RELEASE_PERSON_SPECK_SHARE) return { verdict: 'set-aside', personShare, samSeesPerson };
  const corroborated = withCorroboratedPeople({ segmentObject: ports.segmentObject, segmentPeople: async () => people }, async () => samSeesPerson);
  await corroborated.segmentObject(source);
  const kept = await corroborated.segmentPeople(frame);
  return { verdict: kept ? 'person' : 'set-aside', personShare, samSeesPerson };
}

const EXCLUDED_NOUNS = ['person', 'animal'] as const;

/** SAM 3.1 asked for a person and an animal, read with Method's own confidence floor (`confidentExclusions`). */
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
    for (const noun of EXCLUDED_NOUNS) {
      if (confidentExclusions(decode(await port.segment({ ...base, mode: 'text', text: noun }, signal))).length) return true;
    }
    return false;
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
 * SAM 3.1 only for a mask lying on the product.
 */
export function openReleasePersonReader(input: string, method: unknown): ReleasePersonReader {
  let opened: Promise<{ ports: ReleasePersonPorts; close(): Promise<void> }> | undefined;
  let decoder: Promise<BrowserColorDecoder> | undefined;
  const open = async () => {
    const [{ openLocalPersonModel }, { openCatalogueSubjectSupport }] = await Promise.all([import('./localPersonEvidence'), import('./localMethod')]);
    const person = openLocalPersonModel();
    const { support, close } = await openCatalogueSubjectSupport({ method });
    const segmenter = support.segmenter;
    const ports: ReleasePersonPorts = {
      segmentPeople: frame => person.segmentPeople(frame),
      ...(support.objectModel ? { segmentObject: support.objectModel.segmentObject } : {}),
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
        const decoded = await decodeSourceSrgb(bytes, () => decoder ??= startBrowserColorDecoder());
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

type WorkerRequest = { readonly type: 'read'; readonly input: string; readonly method: unknown; readonly source: string };

const forkPersonWorker = () => fork(fileURLToPath(new URL('../../node_modules/vite-node/vite-node.mjs', import.meta.url)),
  [fileURLToPath(import.meta.url), '--release-person-worker'], { serialization: 'advanced', stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: [] });

/** A worker that exits this many times running without one answer is not started again: each start costs 35-45 s. */
export const RELEASE_PERSON_WORKER_EXITS = 2;

/**
 * The same reader in a child process, started on first read and started again if it exits. After
 * `RELEASE_PERSON_WORKER_EXITS` exits in a row with no answer between them, every later photo is `unavailable` at once.
 */
export function forkReleasePersonReader(input: string, method: unknown, start: () => ChildProcess = forkPersonWorker): ReleasePersonReader {
  let child: ChildProcess | undefined;
  let exited: Promise<void> = Promise.resolve();
  let exits = 0;
  const launch = () => {
    const started = start();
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
      return new Promise<ReleasePersonReading>(resolve => {
        const cleanup = () => { worker.off('message', message); worker.off('disconnect', gone); worker.off('error', failed); };
        const message = (reading: ReleasePersonReading) => { exits = 0; cleanup(); resolve(reading); };
        const gone = () => { exits++; cleanup(); resolve(unavailable(new Error('person-check-worker-exited'))); };
        const failed = (cause: Error) => { exits++; cleanup(); resolve(unavailable(cause)); };
        worker.once('message', message); worker.once('disconnect', gone); worker.once('error', failed);
        worker.send({ type: 'read', input, method, source } satisfies WorkerRequest, cause => { if (cause) failed(cause); });
      });
    },
    async close() {
      if (child?.connected) child.disconnect();
      await exited;
    },
  };
}

/** Past 4 workers the check gains little: 165 photos took 221 s on 4 and 203 s on 8. */
export const RELEASE_PERSON_MAX_WORKERS = 4;
/** One worker's own person model, object model and SAM 3.1 child: 10,600 MB peak across 4 workers, rounded up. */
const RELEASE_PERSON_WORKER_BYTES = 2.75 * 1024 ** 3;

/**
 * Person-check workers for `count` photos: the release's --jobs, at most `RELEASE_PERSON_MAX_WORKERS`, and no more than
 * fit the memory free now after 1 GiB of headroom. --jobs is sized for Method's workers, which are smaller.
 */
export function releasePersonWorkerCount(jobs: number, count: number, available = process.availableMemory?.() ?? freemem()): number {
  const fit = Math.floor((available - 1024 ** 3) / RELEASE_PERSON_WORKER_BYTES);
  return Math.max(1, Math.min(jobs, count, RELEASE_PERSON_MAX_WORKERS, fit));
}

/**
 * The release's person check over the originals about to be released, on `releasePersonWorkerCount` worker processes.
 * One worker, or one photo, reads in this process.
 */
export function runReleasePersonCheck(input: string, method: unknown, sources: readonly string[], jobs = 1) {
  const workers = releasePersonWorkerCount(jobs, sources.length);
  return runReleasePersonPool(sources, workers, workers === 1
    ? () => openReleasePersonReader(input, method) : () => forkReleasePersonReader(input, method));
}

if (process.argv.includes('--release-person-worker')) {
  let reader: ReleasePersonReader | undefined;
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    await reader?.close().catch(() => undefined);
    process.exit();
  };
  process.once('disconnect', () => { void close(); });
  process.once('SIGTERM', () => { void close(); });
  process.once('SIGINT', () => { void close(); });
  process.on('message', (request: WorkerRequest) => {
    reader ??= openReleasePersonReader(request.input, request.method);
    void reader.read(request.source).then(reading => {
      if (process.connected) process.send?.(reading, error => { if (error && process.connected) process.disconnect?.(); });
    });
  });
}
