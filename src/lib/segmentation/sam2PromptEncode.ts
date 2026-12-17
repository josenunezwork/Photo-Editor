// Host-side prompt encoding for the on-device object model (promptObjectModel.ts). The decoder file has no
// trigonometry in its graph, so the point's Fourier positional encoding is built here from the 3 KB constants file
// and handed over as the [1, 2, 256] sparse prompt.
//
// The constants hold only the positive-point embedding and the padding token: there is no box-corner and no
// negative-point embedding. So the only valid prompts are one point plus padding, or two positive points. A brush
// stroke is therefore one decode per sampled point (see sam2MaskSelection.ts), and erasing stays deterministic.
//
// Worker-safe: pure functions over typed arrays.

import { PROMPT_OBJECT_INPUT_SIZE, PROMPT_OBJECT_MODEL, PROMPT_OBJECT_TOKEN_WIDTH } from './promptObjectModel';

const HALF = PROMPT_OBJECT_TOKEN_WIDTH / 2;

export interface PromptPoint {
  readonly x: number;
  readonly y: number;
}

/** prompt_encode_const.bin: 768 little-endian float32 values. */
export interface Sam2PromptConstants {
  /** [2, 128]: row 0 multiplies x, row 1 multiplies y. */
  readonly posmat: Float32Array;
  /** [256]: added to a positive point's sin/cos features. */
  readonly pointEmbed: Float32Array;
  /** [256]: the padding token that fills the second slot of a one-point prompt. */
  readonly notAPoint: Float32Array;
}

export function parseSam2PromptConstants(bytes: ArrayBuffer | Uint8Array): Sam2PromptConstants {
  const view = bytes instanceof Uint8Array ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new DataView(bytes);
  if (view.byteLength !== PROMPT_OBJECT_MODEL.files.promptConst.byteLength) throw new Error('The object selector prompt constants have an unexpected size.');
  const values = new Float32Array(view.byteLength / 4);
  for (let i = 0; i < values.length; i++) {
    const v = view.getFloat32(i * 4, true);
    if (!Number.isFinite(v)) throw new Error('The object selector prompt constants are not readable.');
    values[i] = v;
  }
  return {
    posmat: values.subarray(0, 2 * HALF),
    pointEmbed: values.subarray(2 * HALF, 2 * HALF + PROMPT_OBJECT_TOKEN_WIDTH),
    notAPoint: values.subarray(2 * HALF + PROMPT_OBJECT_TOKEN_WIDTH, 2 * HALF + 2 * PROMPT_OBJECT_TOKEN_WIDTH),
  };
}

/** One positive point at (x, y) in the model's 1024 square, written into `out` at `offset`. */
export function encodePointToken(constants: Sam2PromptConstants, x1024: number, y1024: number, out = new Float32Array(PROMPT_OBJECT_TOKEN_WIDTH), offset = 0): Float32Array {
  const size = PROMPT_OBJECT_INPUT_SIZE;
  const cx = 2 * ((x1024 + 0.5) / size) - 1, cy = 2 * ((y1024 + 0.5) / size) - 1;
  const { posmat, pointEmbed } = constants;
  for (let j = 0; j < HALF; j++) {
    const v = 2 * Math.PI * (cx * posmat[j]! + cy * posmat[HALF + j]!);
    out[offset + j] = Math.sin(v) + pointEmbed[j]!;
    out[offset + HALF + j] = Math.cos(v) + pointEmbed[HALF + j]!;
  }
  return out;
}

/**
 * The decoder's sparse prompt for one or two positive points given in source pixels of a `width` x `height` photo.
 * Points map through the same stretch the encoder input used (x * 1024 / width), clamped into the frame.
 */
export function encodeSparsePrompt(constants: Sam2PromptConstants, points: readonly PromptPoint[], width: number, height: number): Float32Array {
  if (points.length < 1 || points.length > 2) throw new Error('The object selector takes one or two points per prompt.');
  if (!(width > 0) || !(height > 0)) throw new Error('Invalid image for the object selector.');
  const out = new Float32Array(2 * PROMPT_OBJECT_TOKEN_WIDTH);
  points.forEach((point, slot) => {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error('Invalid point for the object selector.');
    const x = Math.min(width - 1, Math.max(0, point.x)), y = Math.min(height - 1, Math.max(0, point.y));
    encodePointToken(constants, (x * PROMPT_OBJECT_INPUT_SIZE) / width, (y * PROMPT_OBJECT_INPUT_SIZE) / height, out, slot * PROMPT_OBJECT_TOKEN_WIDTH);
  });
  if (points.length === 1) out.set(constants.notAPoint, PROMPT_OBJECT_TOKEN_WIDTH);
  return out;
}

export interface StrokeSampleOptions {
  /** Most decodes one stroke may cost (about 6 ms each on a laptop GPU). */
  readonly maxPoints?: number;
  /** Least spacing between samples, as a fraction of the photo's diagonal. */
  readonly spacingFraction?: number;
}

/**
 * Points to decode for a brush stroke: evenly spaced by arc length along the stroke's path, both ends included,
 * at most `maxPoints`. A stroke shorter than the spacing is one point (its midpoint by length).
 */
export function sampleStrokePrompts(path: readonly PromptPoint[], width: number, height: number, options: StrokeSampleOptions = {}): PromptPoint[] {
  const maxPoints = Math.max(1, Math.floor(options.maxPoints ?? 8));
  const spacing = Math.max(1, (options.spacingFraction ?? 0.05) * Math.hypot(width, height));
  const pts = path.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (pts.length === 0) return [];
  const cumulative = [0];
  for (let i = 1; i < pts.length; i++) cumulative.push(cumulative[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y));
  const length = cumulative[cumulative.length - 1]!;
  const at = (distance: number): PromptPoint => {
    let i = 1;
    while (i < pts.length - 1 && cumulative[i]! < distance) i++;
    const a = pts[i - 1]!, b = pts[Math.min(i, pts.length - 1)]!;
    const segment = cumulative[Math.min(i, pts.length - 1)]! - cumulative[i - 1]!;
    const t = segment > 0 ? Math.min(1, Math.max(0, (distance - cumulative[i - 1]!) / segment)) : 0;
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  };
  if (length < spacing) return [at(length / 2)];
  const count = Math.min(maxPoints, Math.floor(length / spacing) + 1);
  if (count === 1) return [at(length / 2)];
  return Array.from({ length: count }, (_, k) => at((k * length) / (count - 1)));
}
