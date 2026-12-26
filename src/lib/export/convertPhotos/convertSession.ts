import type { ConvertedPhoto, ConvertReply, ConvertRequest } from './convertPhotos.worker';
import type { ConvertPlan } from './convertPhotosModel';

export interface PhotoToConvert {
  readonly id: number;
  readonly file: File;
  /** The last file made of it. It stays in sight while the next one is being made. */
  readonly made: ConvertedPhoto | null;
  readonly failure: Error | null;
  /** Whether that is the answer to the plan as it stands now. */
  readonly settled: boolean;
}

export interface ConvertWorker {
  onmessage: ((event: MessageEvent<ConvertReply>) => void) | null;
  onerror: ((event: Event) => void) | null;
  postMessage: (request: ConvertRequest) => void;
  terminate: () => void;
}

const createConvertWorker = (): ConvertWorker =>
  new Worker(new URL('./convertPhotos.worker.ts', import.meta.url), { type: 'module' }) as unknown as ConvertWorker;

/** A worker that stopped says why; one whose file never arrived does not, and is worded as a browser words such a file. */
const stoppedWorker = (event: Event): Error => new Error('message' in event ? 'The photo could not be read.' : 'Failed to load module script');

/** A photo of 24 megapixels takes about 300 MB while it is worked on: four at once at most, and fewer on a small computer. */
function photosAtOnce(): number {
  const { hardwareConcurrency = 4, deviceMemory = 8 } = navigator as Navigator & { deviceMemory?: number };
  return Math.max(1, Math.min(4, hardwareConcurrency - 1, Math.floor(deviceMemory / 2)));
}

/** A photo that takes longer than this has stopped its worker, not slowed it. */
const STUCK_MS = 120_000;

function failureOf(reply: { error: string; name?: string; code?: string }): Error {
  return Object.assign(new Error(reply.error), reply.name ? { name: reply.name } : {}, reply.code ? { code: reply.code } : {});
}

export type ConvertSession = ReturnType<typeof createConvertSession>;

/**
 * The photos of one window and the workers that convert them. Whatever changes, a photo or the plan, the photos that
 * have no answer to the plan are made next, a few at once; one that breaks its worker is set down as failed and the rest go on.
 */
export function createConvertSession(createWorker = createConvertWorker, atOnce = photosAtOnce()) {
  let photos: readonly PhotoToConvert[] = [];
  let plan: ConvertPlan | null = null;
  let lookedAt: number | null = null;
  let lastId = 0;
  const idle: ConvertWorker[] = [];
  const busy = new Map<number, { readonly worker: ConvertWorker; readonly stuck: ReturnType<typeof setTimeout> }>();
  const listeners = new Set<() => void>();

  const publish = (next: readonly PhotoToConvert[]) => {
    photos = next;
    for (const listener of [...listeners]) listener();
  };

  const release = (id: number, keepWorker: boolean) => {
    const job = busy.get(id);
    if (!job) return;
    clearTimeout(job.stuck);
    busy.delete(id);
    if (keepWorker) idle.push(job.worker);
    else job.worker.terminate();
  };

  const settle = (id: number, outcome: Partial<PhotoToConvert>, keepWorker: boolean) => {
    if (!busy.has(id)) return;
    release(id, keepWorker);
    publish(photos.map((photo) => photo.id === id ? { ...photo, ...outcome, settled: true } : photo));
    feed();
  };

  const start = ({ id, file }: PhotoToConvert, current: ConvertPlan) => {
    const worker = idle.pop() ?? createWorker();
    const broke = (failure: Error) => settle(id, { made: null, failure: Object.assign(failure, { fileName: file.name }) }, false);
    const stalled = () => Object.assign(new Error('The photo took too long to read.'), { name: 'ImageDecodeStalledError' });
    busy.set(id, { worker, stuck: setTimeout(() => broke(stalled()), STUCK_MS) });
    worker.onmessage = ({ data }) => {
      if ('photo' in data) settle(data.id, { made: data.photo, failure: null }, true);
      else if ('error' in data) settle(data.id, { made: null, failure: failureOf(data) }, true);
    };
    worker.onerror = (event) => broke(stoppedWorker(event));
    worker.postMessage({ id, file, plan: current });
  };

  const feed = () => {
    if (!plan) return;
    const waiting = photos.filter((photo) => !photo.settled && !busy.has(photo.id));
    waiting.sort((a, b) => Number(b.id === lookedAt) - Number(a.id === lookedAt));
    for (const photo of waiting.slice(0, Math.max(0, atOnce - busy.size))) start(photo, plan);
    // A worker holds on to the memory of its largest photo, so none waits about for the next change.
    if (busy.size === 0) for (const worker of idle.splice(0)) worker.terminate();
  };

  const stop = () => {
    for (const id of [...busy.keys()]) release(id, false);
  };

  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    photos: () => photos,
    add(files: readonly File[]) {
      if (files.length === 0) return;
      publish([...photos, ...files.map((file) => ({ id: ++lastId, file, made: null, failure: null, settled: false }))]);
      feed();
    },
    remove(id: number) {
      release(id, false);
      publish(photos.filter((photo) => photo.id !== id));
      feed();
    },
    /** A plan equal to the last one changes nothing. Any other is a new question to every photo. */
    follow(next: ConvertPlan) {
      if (JSON.stringify(next) === JSON.stringify(plan)) return;
      plan = next;
      stop();
      publish(photos.map((photo) => ({ ...photo, settled: false })));
      feed();
    },
    /** The photo on screen is made before the others. */
    lookAt(id: number | null) { lookedAt = id; },
    /** Waits until every photo has its answer, or until the person stops waiting. */
    answers(stop: AbortSignal): Promise<void> {
      return new Promise((resolve) => {
        const look = () => {
          if (!stop.aborted && photos.some((photo) => !photo.settled)) return;
          listeners.delete(look);
          stop.removeEventListener('abort', look);
          resolve();
        };
        listeners.add(look);
        stop.addEventListener('abort', look);
        look();
      });
    },
    close() {
      plan = null;
      stop();
      for (const worker of idle.splice(0)) worker.terminate();
    },
  };
}

/** The photo as it was, in a form a page can show. */
export function readOriginal(file: File, signal: AbortSignal, createWorker = createConvertWorker): Promise<Blob> {
  const worker = createWorker();
  return new Promise<Blob>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
    worker.onmessage = ({ data }) => {
      if ('original' in data) resolve(data.original);
      else if ('error' in data) reject(failureOf(data));
    };
    worker.onerror = (event) => reject(stoppedWorker(event));
    worker.postMessage({ id: 0, file });
  }).finally(() => worker.terminate());
}
