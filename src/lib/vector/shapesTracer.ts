import type { TraceWorkerAnswer, TraceWorkerRequest } from './traceShapes.worker';
import TraceShapesWorker from './traceShapes.worker?worker';
import { TraceCancelledError, type TraceOptions, type TracePictureAnalysis, type TraceResult } from './traceTypes';

interface TracePixels {
  readonly data: Uint8Array | Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

type Answer<K extends TraceWorkerAnswer['kind']> = Extract<TraceWorkerAnswer, { readonly kind: K }>;

/** The worker of one open window. It keeps the picture, so that each new setting is drawn without reading it again. */
export interface ShapesTracer {
  /** Takes the picture and says what it looks like. */
  look(picture: TracePixels, signal: AbortSignal): Promise<TracePictureAnalysis>;
  /** `quick` draws from a smaller copy. A stopped one rejects at once. */
  trace(options: TraceOptions, signal: AbortSignal, how?: Readonly<{ quick?: boolean; onProgress?: (share: number) => void }>): Promise<TraceResult>;
  close(): void;
}

export function createShapesTracer(): ShapesTracer {
  let worker: Worker | null = null, stops: Int32Array | null = null, picture: TracePixels | null = null, seen: TracePictureAnalysis | undefined, isHanded = false, last = 0;

  const close = () => { worker?.terminate(); worker = null; stops = null; isHanded = false; };
  const start = (): Worker => {
    const next = new TraceShapesWorker();
    if (globalThis.crossOriginIsolated && typeof SharedArrayBuffer === 'function') {
      const buffer = new SharedArrayBuffer(4);
      stops = new Int32Array(buffer);
      next.postMessage({ kind: 'stops', buffer } satisfies TraceWorkerRequest);
    }
    return next;
  };

  /** One request and its answer. */
  const ask = <K extends 'looked' | 'traced'>(kind: K, request: (id: number) => TraceWorkerRequest, signal: AbortSignal, { onProgress, transfer = [] }: Readonly<{ onProgress?: (share: number) => void; transfer?: Transferable[] }> = {}) => (
    new Promise<Answer<K>>((resolve, reject) => {
      if (signal.aborted) { reject(new TraceCancelledError()); return; }
      const asked = worker ??= start(), id = last += 1;
      const settle = (finish: () => void) => {
        asked.removeEventListener('message', hear);
        asked.removeEventListener('error', fail);
        signal.removeEventListener('abort', stop);
        finish();
      };
      const fail = () => settle(() => { close(); reject(new Error('The shapes were not drawn.')); });
      const stop = () => settle(() => {
        // Without shared memory only the end of the worker stops it, and the next request starts another.
        if (stops) Atomics.store(stops, 0, Math.max(id, Atomics.load(stops, 0))); else close();
        reject(new TraceCancelledError());
      });
      const hear = ({ data }: MessageEvent<TraceWorkerAnswer>) => {
        if (data.id !== id) return;
        if (data.kind === 'progress') onProgress?.(data.share);
        else if (data.kind === kind) settle(() => resolve(data as Answer<K>));
        else fail();
      };
      asked.addEventListener('message', hear);
      asked.addEventListener('error', fail);
      signal.addEventListener('abort', stop, { once: true });
      asked.postMessage(request(id), transfer);
    })
  );
  const hand = async (signal: AbortSignal): Promise<TracePictureAnalysis> => {
    if (!picture) throw new Error('There is no picture yet.');
    // A copy: a worker that starts again gets the picture again.
    const { height, width } = picture, rgba = picture.data.slice().buffer as ArrayBuffer;
    seen = (await ask('looked', (id) => ({ kind: 'look', id, height, rgba, width, ...(seen ? { seen } : {}) }), signal, { transfer: [rgba] })).seen;
    isHanded = true;
    return seen;
  };

  return {
    look: (next, signal) => { picture = next; seen = undefined; return hand(signal); },
    trace: async (options, signal, { onProgress, quick = false } = {}) => {
      if (!isHanded) await hand(signal);
      return (await ask('traced', (id) => ({ kind: 'trace', id, options, quick }), signal, { onProgress })).result;
    },
    close,
  };
}
