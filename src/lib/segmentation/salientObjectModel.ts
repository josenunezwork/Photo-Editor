// The on-device object segmentation model: identity, preprocessing and output decoding, shared by the browser
// runtime and the command-line adapter so both hand the same tensor to the same file and read the same answer.
//
// IS-Net "general-use" (xuebinqin/DIS, Apache-2.0) as published in LiteRT form by litert-community. It runs on the
// LiteRT runtime the editor already ships, so it adds no runtime code. The file is not bundled: it is fetched once on
// first use from the pinned revision below, checked against its SHA-256 and byte length, and cached on the device.
// Nothing about the photograph is sent anywhere; the request carries only the fixed model URL.

import { SALIENT_OBJECT_MODEL_BYTES } from './salientObjectModelFacts';

export const SALIENT_OBJECT_SIZE = 1024;

export const SALIENT_OBJECT_MODEL = /* @__PURE__ */ Object.freeze({
  id: 'isnet-general-use-1024-f32-v1',
  fileName: 'isnet-general-use-1024-f32.tflite',
  /** Revision-pinned, so the bytes behind the URL cannot change; the hash below is still checked on every load. */
  url: 'https://huggingface.co/litert-community/DIS-ISNet-LiteRT/resolve/1b966dbe2f33bd5ca1299cf94fbab59265210b6b/dis.tflite',
  byteLength: SALIENT_OBJECT_MODEL_BYTES,
  sha256: '0c3c93b6a2a65e7c69137ec82596944e6bfb97d982c75bab03acb0738dbaa087',
  licence: 'Apache-2.0',
  size: SALIENT_OBJECT_SIZE,
});

/** A probability plane on the model's square grid, 0..255. */
export interface SalientObjectProbability {
  readonly width: number;
  readonly height: number;
  readonly alpha: Uint8Array;
}

/**
 * RGB to the model's NCHW input: the whole frame stretched to 1024 square (the model was trained on stretched
 * frames, not letterboxed ones), area-averaged so a 50 MP photograph is not aliased, then `x / 255 - 0.5`.
 */
export function preprocessForSalientObject(rgba: Uint8Array, width: number, height: number): Float32Array {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || rgba.length !== width * height * 4) throw new Error('Invalid image for local object segmentation.');
  const size = SALIENT_OBJECT_SIZE, plane = size * size;
  const out = new Float32Array(3 * plane);
  // Precompute the source span of each output column and row; both axes are resampled independently.
  const span = (count: number, source: number) => {
    const start = new Int32Array(count), end = new Int32Array(count);
    for (let i = 0; i < count; i++) {
      const a = (i * source) / count, b = ((i + 1) * source) / count;
      start[i] = Math.min(source - 1, Math.floor(a));
      end[i] = Math.max(start[i]! + 1, Math.min(source, Math.ceil(b)));
    }
    return { start, end };
  };
  const columns = span(size, width), rows = span(size, height);
  // Each source row is reduced horizontally into one integer sum per output column at most once (the row shared by
  // two neighbouring output rows is kept), then summed vertically; exact integers, so the result is unchanged.
  const rowCache = new Uint32Array(size * 3), acc = new Uint32Array(size * 3);
  let cachedRow = -1;
  const reduceRow = (sy: number) => {
    const base = sy * width * 4;
    for (let x = 0; x < size; x++) {
      const x1 = columns.end[x]!;
      let r = 0, g = 0, b = 0;
      for (let sx = columns.start[x]!, p = base + sx * 4; sx < x1; sx++, p += 4) { r += rgba[p]!; g += rgba[p + 1]!; b += rgba[p + 2]!; }
      rowCache[x * 3] = r; rowCache[x * 3 + 1] = g; rowCache[x * 3 + 2] = b;
    }
    cachedRow = sy;
  };
  for (let y = 0; y < size; y++) {
    acc.fill(0);
    const y0 = rows.start[y]!, y1 = rows.end[y]!;
    for (let sy = y0; sy < y1; sy++) {
      if (sy !== cachedRow) reduceRow(sy);
      for (let k = 0; k < size * 3; k++) acc[k] += rowCache[k]!;
    }
    for (let x = 0; x < size; x++) {
      const scale = 1 / (255 * (columns.end[x]! - columns.start[x]!) * (y1 - y0)), i = y * size + x;
      out[i] = acc[x * 3]! * scale - 0.5; out[plane + i] = acc[x * 3 + 1]! * scale - 0.5; out[2 * plane + i] = acc[x * 3 + 2]! * scale - 0.5;
    }
  }
  return out;
}

/** Largest value the pinned file can emit: the sigmoid of a probability of 1. */
const DOUBLE_SIGMOID_CEILING = 1 / (1 + Math.exp(-1));

/**
 * The pinned file's output to an 8-bit probability plane. That export applies a sigmoid to IS-Net's own sigmoid
 * output, so every value lies in 0.5..0.731 (measured: a constant grey frame returns 0.5005 everywhere); inverting
 * the outer sigmoid recovers the model's probability. A value outside that range means the model did not run
 * correctly, and is refused rather than read.
 */
export function salientObjectProbability(values: ArrayLike<number>): SalientObjectProbability {
  const size = SALIENT_OBJECT_SIZE;
  if (values.length !== size * size) throw new Error('The local object segmentation model returned an unexpected output.');
  const alpha = new Uint8Array(size * size);
  for (let i = 0; i < alpha.length; i++) {
    const v = values[i]!;
    if (!Number.isFinite(v) || v < 0.4999 || v > DOUBLE_SIGMOID_CEILING + 1e-4) throw new Error('The local object segmentation model returned an unexpected output.');
    const p = Math.log(v / (1 - v));
    alpha[i] = Math.round(Math.min(1, Math.max(0, p)) * 255);
  }
  return { width: size, height: size, alpha };
}
