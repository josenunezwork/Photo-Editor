/** The page's end of the stronger cut-out model: whether this device can run it and has it, its download on the person's press, and its one worker. */
import { primeDeviceMemoryFromHost, readDeviceMemoryGb } from '@/lib/platform/deviceMemoryBudget';
import { ObjectSegmentationPort, type ObjectSegmentationConnection, type ObjectSegmentationControl } from '@/lib/segmentation/objectSegmentationPort';
import type { SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import { STRONG_MODEL_FILE, STRONG_RUNTIME_FILE } from '@/lib/segmentation/strongCutterModel';

import { retireIdleWorker } from './objectSegmentationClient';
import { LOCAL_MODEL_CACHE } from './objectSegmentationRuntime';

export type ToStrongWorker = { readonly kind: 'fetch'; /** The finder of before comes along. */ readonly withSpare?: boolean } | { readonly kind: 'stop' } | /** Started ahead of the first photo. */ { readonly kind: 'warm' };
export type StrongFetched = 'here' | 'failed' | /** It came, and could not be kept. */ 'no-room';
export type FromStrongWorker = { readonly progress: { readonly loaded: number; readonly total: number } } | { readonly fetched: StrongFetched } | { readonly busy: 1 | -1 } | { readonly broke: true };

/** Its memory goes back this long after the last photo; a set asks again sooner. */
const RESTS_MS = 15_000;
/** While Ask is at work the next look comes after an answer or after the person's next words: it stays, where there is memory enough. At rest it holds a fraction of what a run takes. */
const RESTS_IN_ASK_MS = 180_000, WARM_LEAST_GB = 16;
let isAskOpen = false;

let canRun: Promise<boolean> | null = null;
/** Its runtime needs the graphics card and a WebAssembly that can wait (Chromium 137 and the Mac app). Elsewhere the finder of before stays. */
export const canRunStrong = (): Promise<boolean> => canRun ??= (async () => 'Suspending' in WebAssembly && Boolean(await (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu?.requestAdapter()))().catch(() => false);

/** It answered nonsense or broke here: until the app is opened again the finder of before does the work. */
let isBroken = false;
export const isStrongBroken = (): boolean => isBroken;
export async function isStrongHere(): Promise<boolean> {
  if (isBroken || !await canRunStrong()) return false;
  const cache = await caches.open(LOCAL_MODEL_CACHE).catch(() => null), all = await Promise.all([STRONG_RUNTIME_FILE, STRONG_MODEL_FILE].map(({ url }) => cache?.match(url)));
  return all.every(Boolean);
}
const LEAST_GB = 8;
/** Whether it may be offered: this device can run it, has the memory for it (about 4 GB while it works, as the finder of before), and it did not fail here. */
export async function mayOfferStrong(): Promise<boolean> {
  if (isBroken || !await canRunStrong()) return false;
  await primeDeviceMemoryFromHost();
  return (readDeviceMemoryGb() ?? LEAST_GB) >= LEAST_GB;
}

interface Running { readonly worker: Worker; jobs: number; /** Of those who are connected now or wait for a download. */ readonly failures: Map<number, () => void>; rest: ReturnType<typeof setTimeout> | undefined }
let running: Running | null = null, last = 0;

function end(one: Running): void {
  clearTimeout(one.rest);
  one.worker.terminate();
  if (running === one) running = null;
  for (const fail of [...one.failures.values()]) fail();
  one.failures.clear();
}
function restSoon(one: Running): void {
  clearTimeout(one.rest);
  if (one.jobs === 0 && one.failures.size === 0) one.rest = setTimeout(() => { end(one); }, isAskOpen ? RESTS_IN_ASK_MS : RESTS_MS);
}
function start(): Running {
  if (running) return running;
  const worker = new Worker(new URL('./strongCutter.worker.ts', import.meta.url), { type: 'module' }), one: Running = running = { worker, jobs: 0, failures: new Map(), rest: undefined };
  worker.addEventListener('message', ({ data }: MessageEvent<FromStrongWorker>) => { if ('busy' in data) { one.jobs += data.busy; restSoon(one); } else if ('broke' in data) isBroken = true; });
  worker.onerror = (event) => { event.preventDefault(); isBroken = true; end(one); };
  return one;
}

export function connectStrong(onFailure: () => void): ObjectSegmentationConnection {
  // The finder of before may lie idle in memory after other work, with about 4 GB. Whoever needs it next has it again in a second.
  retireIdleWorker();
  const one = start(), id = last += 1, { port1, port2 } = new MessageChannel();
  one.failures.set(id, onFailure);
  one.worker.postMessage({ kind: 'attach', id, port: port1, wasmUrl: '' } satisfies ObjectSegmentationControl, [port1]);
  clearTimeout(one.rest);
  return { port: port2, disconnect: () => { port2.close(); if (!one.failures.delete(id) || running !== one) return; one.worker.postMessage({ kind: 'detach', id } satisfies ObjectSegmentationControl); restSoon(one); } };
}

/** Whether there is memory for work that nobody waits for yet. */
export async function hasRoomAhead(): Promise<boolean> { await primeDeviceMemoryFromHost(); return (readDeviceMemoryGb() ?? 0) >= WARM_LEAST_GB; }
/** A wish over a photo was sent: the model starts now, while the first answer is written, and not at the first look. Nothing is fetched, and nothing waits for it. */
export async function warmStrong(signal: AbortSignal): Promise<void> {
  if (!await isStrongHere()) return;
  const hasRoom = await hasRoomAhead();
  // Ask may be closed again by now: then nobody would give its memory back early.
  if (signal.aborted || !hasRoom || isBroken) return;
  isAskOpen = true;
  retireIdleWorker();
  const one = start();
  clearTimeout(one.rest);
  one.worker.postMessage({ kind: 'warm' } satisfies ToStrongWorker);
}
/** Ask was closed: its memory goes back as soon as after any other work. */
export function restStrong(): void {
  isAskOpen = false;
  if (running) restSoon(running);
}

/** One photo. It throws where the model cannot do it, and the finder of before is asked. */
export const strongSegment = (source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array }, signal: AbortSignal): Promise<SalientObjectProbability> => throughPort((port) => port.model(signal).segmentObject(source), signal);
/** The same for a photo already made small (`preprocessForSalientObject`). */
export const strongPrepared = (input: Float32Array, signal: AbortSignal): Promise<SalientObjectProbability> => throughPort((port) => port.segmentPrepared(input, signal), signal);
async function throughPort(ask: (port: ObjectSegmentationPort) => Promise<SalientObjectProbability>, signal: AbortSignal): Promise<SalientObjectProbability> {
  let port: ObjectSegmentationPort | null = null;
  const line = connectStrong(() => { port?.close(); });
  port = new ObjectSegmentationPort(line.port);
  try { return await ask(port); } catch (error) { if (!signal.aborted) isBroken = true; throw error; } finally { line.disconnect(); }
}

/** Call only in the person's press. What came whole stays, so a second press fetches only the rest. */
export function fetchStrong(onProgress: (progress: { readonly loaded: number; readonly total: number }) => void, signal: AbortSignal, withSpare = false): Promise<StrongFetched> {
  signal.throwIfAborted();
  const one = start();
  clearTimeout(one.rest);
  return new Promise((resolve, reject) => {
    const id = last += 1, done = (act: () => void): void => { one.worker.removeEventListener('message', hear); signal.removeEventListener('abort', halt); one.failures.delete(id); restSoon(one); act(); };
    const hear = ({ data }: MessageEvent<FromStrongWorker>): void => { if ('progress' in data) onProgress(data.progress); else if ('fetched' in data) done(() => { resolve(data.fetched); }); };
    const halt = (): void => { one.worker.postMessage({ kind: 'stop' } satisfies ToStrongWorker); done(() => { reject(signal.reason as Error); }); };
    one.failures.set(id, () => { done(() => { resolve('failed'); }); });
    one.worker.addEventListener('message', hear);
    signal.addEventListener('abort', halt, { once: true });
    one.worker.postMessage({ kind: 'fetch', withSpare } satisfies ToStrongWorker);
  });
}
