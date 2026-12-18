// Release-candidate and evidence encodes off the Prepare coordinator's thread. Parallel Prepare slots render in
// their editor sessions and qualify in their own children, but the final encode ran here, on the one thread that
// serves every slot. A small worker_threads pool runs the same `encodeOutput`/`encodeRgba8Png` modules, so the bytes
// are the inline bytes; the caller awaits each result where it used the inline value, so nothing is hashed, written or
// reported before its encode settles. A worker that cannot start, crashes or fails an encode hands that job back to the
// in-thread encode (same bytes, or the same error the inline path throws).
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { encodeOutput, type ExportedImage } from '../marketplaceBatch/exportImage';
import { message } from './storage';

export interface PngImage { readonly width: number; readonly height: number; readonly data: Uint8Array }

export interface ReleaseEncoder {
  encodeOutput(rgba: Uint8Array, width: number, height: number, format: 'png' | 'jpeg', quality: number): Promise<ExportedImage>;
  encodePng(image: PngImage): Promise<Uint8Array>;
  close(): Promise<void>;
}

export interface ReleaseEncodePool extends ReleaseEncoder {
  /** Workers started and still running (`open`, 0 once closed); `pooled` counts encodes a worker answered, `fallbacks`
   * the jobs handed back to this thread. */
  readonly stats: { readonly size: number; readonly open: number; readonly pooled: number; readonly fallbacks: number };
}

export const inThreadEncoder: ReleaseEncoder = {
  encodeOutput: async (rgba, width, height, format, quality) => encodeOutput(rgba, width, height, format, quality),
  encodePng: async image => encodeRgba8Png(image),
  close: async () => undefined,
};

/** Cores left after the editor sessions, at least one, and never more than the slots that can ask at once. */
export function releaseEncodePoolSize(editorSessions: number, cores: number): number {
  return Math.max(1, Math.min(editorSessions, cores - editorSessions));
}

const SRC = resolve(import.meta.dirname, '../../src') + '/';
const MODULES = {
  exportImage: pathToFileURL(resolve(import.meta.dirname, '../marketplaceBatch/exportImage.ts')).href,
  pngWriter: pathToFileURL(resolve(SRC, 'lib/export/pngWriter.ts')).href,
};

// The worker loads the TypeScript sources with Node's type stripping; the hook maps the `@/` alias to src/ and adds
// the `.ts` (or `/index.ts`) the repo's extensionless imports leave out. Plain CommonJS so `eval: true` runs it.
export const RELEASE_ENCODE_WORKER_SOURCE = String.raw`
const { registerHooks } = require('node:module');
const { existsSync } = require('node:fs');
const { pathToFileURL, fileURLToPath } = require('node:url');
const { parentPort, workerData } = require('node:worker_threads');
registerHooks({ resolve(specifier, context, next) {
  let target = specifier;
  if (target.startsWith('@/')) target = pathToFileURL(workerData.src + target.slice(2)).href;
  if ((target.startsWith('file:') || target.startsWith('.')) && !/\.(?:[cm]?[jt]s|json|wasm)$/.test(target)) {
    const url = new URL(target, context.parentURL);
    const path = fileURLToPath(url);
    if (existsSync(path + '.ts')) return next(url.href + '.ts', context);
    if (existsSync(path + '/index.ts')) return next(url.href + '/index.ts', context);
  }
  return next(target, context);
} });
const modules = Promise.all([import(workerData.modules.exportImage), import(workerData.modules.pngWriter)]);
parentPort.on('message', async job => {
  const [{ encodeOutput }, { encodeRgba8Png }] = await modules;
  try {
    const rgba = new Uint8Array(job.rgba);
    let reply;
    if (job.kind === 'output') {
      const encoded = encodeOutput(rgba, job.width, job.height, job.format, job.quality);
      reply = { format: encoded.format, bytes: encoded.bytes, encoder: encoded.encoder };
    } else {
      reply = { bytes: encodeRgba8Png({ width: job.width, height: job.height, data: rgba }) };
    }
    // A fresh buffer of exactly the encoded bytes, so the transfer never detaches memory an encoder keeps (a Buffer's
    // slice() is a view, hence the explicit copy).
    const bytes = new Uint8Array(reply.bytes.byteLength);
    bytes.set(reply.bytes);
    parentPort.postMessage({ id: job.id, ok: true, ...reply, bytes }, [bytes.buffer]);
  } catch (error) {
    parentPort.postMessage({ id: job.id, ok: false, error: String(error && error.message || error) });
  }
});
`;

type Job = {
  readonly id: number;
  readonly message: { kind: 'output' | 'png'; width: number; height: number; format?: 'png' | 'jpeg'; quality?: number };
  readonly rgba: Uint8Array;
  readonly inline: () => ExportedImage | Uint8Array;
  readonly accept: (value: ExportedImage | Uint8Array) => void;
  readonly reject: (error: unknown) => void;
};
type Reply = { id: number; ok: true; bytes: Uint8Array; format?: 'png' | 'jpeg'; encoder?: ExportedImage['encoder'] }
  | { id: number; ok: false; error: string };
type Slot = { readonly worker: Worker; job: Job | null; dead: boolean };

export interface ReleaseEncodePoolOptions {
  /** One line per worker that stopped (cannot start or crashed) and per encode a worker refused. */
  readonly onFallback?: (reason: string) => void;
  /** Test seam: the worker's CommonJS source (defaults to the real encoder). */
  readonly workerSource?: string;
}

export function startReleaseEncodePool(size: number, options: ReleaseEncodePoolOptions = {}): ReleaseEncodePool {
  const onFallback = options.onFallback ?? (() => {});
  const stats = { size: 0, open: 0, pooled: 0, fallbacks: 0 };
  const queue: Job[] = [];
  const slots: Slot[] = [];
  let nextId = 0;
  let closed = false;

  const inline = (job: Job) => {
    stats.fallbacks++;
    try { job.accept(job.inline()); } catch (error) { job.reject(error); }
  };
  const live = () => slots.filter(slot => !slot.dead);
  const pump = () => {
    for (const slot of slots) {
      if (slot.dead || slot.job) continue;
      const job = queue.shift();
      if (!job) return;
      slot.job = job;
      slot.worker.ref();
      // One copy into a buffer the worker owns; the caller's pixels stay readable for the inline fallback.
      // (An explicit copy: a Buffer's slice() is a view, and transferring it would detach the caller's memory.)
      const rgba = new Uint8Array(job.rgba.byteLength);
      rgba.set(job.rgba);
      slot.worker.postMessage({ id: job.id, ...job.message, rgba: rgba.buffer }, [rgba.buffer]);
    }
    if (!live().length) for (const job of queue.splice(0)) inline(job);
  };
  const stop = (slot: Slot, reason: string) => {
    if (slot.dead) return;
    slot.dead = true;
    if (!closed) onFallback(reason);
    void slot.worker.terminate();
    const job = slot.job;
    slot.job = null;
    if (job) inline(job);
    pump();
  };

  for (let index = 0; index < size; index += 1) {
    let worker: Worker;
    try {
      worker = new Worker(options.workerSource ?? RELEASE_ENCODE_WORKER_SOURCE, { eval: true, workerData: { src: SRC, modules: MODULES } });
    } catch (error) {
      onFallback(`encode worker ${index + 1} could not start: ${message(error).split('\n', 1)[0]}`);
      continue;
    }
    // An idle worker never holds the process open; a busy one does until its answer arrives.
    worker.unref();
    const slot: Slot = { worker, job: null, dead: false };
    slots.push(slot);
    stats.size++;
    stats.open++;
    worker.on('message', (reply: Reply) => {
      const job = slot.job;
      if (!job || job.id !== reply.id) return;
      slot.job = null;
      worker.unref();
      if (reply.ok) {
        stats.pooled++;
        const bytes = new Uint8Array(reply.bytes.buffer, reply.bytes.byteOffset, reply.bytes.byteLength);
        job.accept(job.message.kind === 'output' ? { format: reply.format!, bytes, encoder: reply.encoder! } : bytes);
      } else {
        if (!closed) onFallback(`encode worker ${index + 1} refused an encode: ${reply.error.split('\n', 1)[0]}`);
        inline(job);
      }
      pump();
    });
    worker.on('error', error => stop(slot, `encode worker ${index + 1} failed: ${message(error).split('\n', 1)[0]}`));
    worker.on('exit', code => { stats.open--; stop(slot, `encode worker ${index + 1} exited with code ${code}`); });
  }

  const submit = <T extends ExportedImage | Uint8Array>(message: Job['message'], rgba: Uint8Array, encode: () => T): Promise<T> =>
    new Promise<T>((accept, reject) => {
      const job: Job = { id: nextId++, message, rgba, inline: encode, accept: accept as Job['accept'], reject };
      if (closed || !live().length) { inline(job); return; }
      queue.push(job);
      pump();
    });

  return {
    stats,
    encodeOutput: (rgba, width, height, format, quality) => submit({ kind: 'output', width, height, format, quality }, rgba,
      () => encodeOutput(rgba, width, height, format, quality)),
    encodePng: image => submit({ kind: 'png', width: image.width, height: image.height }, image.data, () => encodeRgba8Png(image)),
    async close() {
      if (closed) return;
      closed = true;
      // Anything still queued or in flight finishes here rather than being dropped.
      for (const job of queue.splice(0)) inline(job);
      await Promise.all(slots.map(async slot => {
        const job = slot.job;
        slot.job = null;
        slot.dead = true;
        if (job) inline(job);
        await slot.worker.terminate();
      }));
    },
  };
}
