/// <reference lib="webworker" />
import { preparePictureForTrace, tracePreparedPicture, type PreparedTracePicture } from './tracePicture';
import { TRACE_QUICK_PIXELS, type TraceOptions, type TracePictureAnalysis, type TraceResult } from './traceTypes';

export type TraceWorkerRequest =
  /** Memory shared with the page, which writes into it the number of the last request it no longer wants. */
  | { readonly kind: 'stops'; readonly buffer: SharedArrayBuffer }
  | { readonly kind: 'look'; readonly id: number; readonly width: number; readonly height: number; readonly rgba: ArrayBuffer; readonly seen?: TracePictureAnalysis }
  /** `quick` draws from a smaller copy. */
  | { readonly kind: 'trace'; readonly id: number; readonly options: TraceOptions; readonly quick: boolean };

export type TraceWorkerAnswer =
  | { readonly kind: 'progress'; readonly id: number; readonly share: number }
  | { readonly kind: 'looked'; readonly id: number; readonly seen: TracePictureAnalysis }
  | { readonly kind: 'traced'; readonly id: number; readonly result: TraceResult }
  | { readonly kind: 'failed'; readonly id: number };

const scope = self as DedicatedWorkerGlobalScope;
const say = (answer: TraceWorkerAnswer) => { scope.postMessage(answer); };

let stops: Int32Array | null = null;
let picture: { readonly rgba: Uint8ClampedArray; readonly width: number; readonly height: number } | null = null;
let whole: PreparedTracePicture | null = null;
let small: PreparedTracePicture | null = null;

scope.onmessage = ({ data }: MessageEvent<TraceWorkerRequest>) => {
  if (data.kind === 'stops') { stops = new Int32Array(data.buffer); return; }
  const { id } = data;
  const signal = { get aborted() { return stops !== null && Atomics.load(stops, 0) >= id; } };
  if (signal.aborted) return;
  try {
    if (data.kind === 'look') {
      picture = { height: data.height, rgba: new Uint8ClampedArray(data.rgba), width: data.width };
      small = null;
      whole = preparePictureForTrace(picture.rgba, picture.width, picture.height, undefined, data.seen);
      say({ kind: 'looked', id, seen: whole.analysis });
      return;
    }
    if (!picture || !whole) throw new Error('There is no picture yet.');
    if (data.quick) small ??= preparePictureForTrace(picture.rgba, picture.width, picture.height, TRACE_QUICK_PIXELS, whole.analysis);
    let told = 0;
    const result = tracePreparedPicture(data.quick && small ? small : whole, data.options, {
      signal,
      onProgress: (share) => { if (share - told >= 0.05) { told = share; say({ kind: 'progress', id, share }); } },
    });
    say({ kind: 'traced', id, result });
  } catch {
    if (!signal.aborted) say({ kind: 'failed', id });
  }
};
