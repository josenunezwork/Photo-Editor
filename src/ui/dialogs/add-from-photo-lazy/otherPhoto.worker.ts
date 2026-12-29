import { enlargeMask } from '@/lib/selection/areaMaskFeather';
import { cutoutEdgeTiles } from '@/lib/selection/cutoutEdgeColor';
import { completeMark } from '@/ui/canvas/move-thing-lazy/completeMark';
import { liftFrom, type FilledPlace, type LiftedThing, type LiftRefused, type PlaceToFill } from '@/ui/canvas/move-thing-lazy/liftWork';
import { edgeFromPhoto, type EdgeToRead } from '@/ui/canvas/put-behind-lazy/inFrontEdge';

import { settleMark } from './settleMark';

// Holds the other photo at its own size while the window is open, so the page never does: 24 megapixels are 96 MB.

export interface PhotoPixels { readonly width: number; readonly height: number; readonly data: Uint8Array }
export interface PixelBox { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/** The marked thing at the photo's own size, with a strip of the photo round it for whoever mends the mask. */
export interface CutThing extends PhotoPixels {
  /** How much of each pixel the thing covers, 0 to 1. */
  readonly mask: Float32Array;
  /** Where the thing lies in these pixels. */
  readonly box: PixelBox;
  /** Where these pixels lie in the photo. */
  readonly at: { readonly x: number; readonly y: number };
}

export type OtherPhotoRequest =
  | { readonly id: number; readonly kind: 'open'; readonly photo: ImageBitmap | PhotoPixels }
  /** Needs no photo held here: Put Behind has it at hand, and wants only its edge read off the page. */
  | { readonly id: number; readonly kind: 'edge' } & EdgeToRead
  | { readonly id: number; readonly kind: 'read'; readonly width: number; readonly height: number; readonly from?: PixelBox; readonly keepLook?: boolean; readonly fromLook?: boolean }
  | { readonly id: number; readonly kind: 'settle'; readonly mark: Float32Array; readonly first: Float32Array; readonly width: number; readonly height: number }
  | { readonly id: number; readonly kind: 'cut'; readonly mark: Float32Array; readonly width: number; readonly height: number }
  /** `guessed`: the mark was made without the object finder. */
  | { readonly id: number; readonly kind: 'lift'; readonly mark: Float32Array; readonly guessed: boolean; readonly width: number; readonly height: number }
  /** The answer to a `PlaceToFill`; null when it could not be filled. */
  | { readonly id: number; readonly kind: 'filled'; readonly filled: FilledPlace | null };
export type OtherPhotoValue = PhotoPixels | CutThing | Float32Array | PlaceToFill | LiftedThing | LiftRefused | null;
export type OtherPhotoAnswer = { readonly id: number } & ({ readonly error: string } | { readonly value: OtherPhotoValue });

/** The strip round the thing in which its edge is looked for, as a share of its longer side; and the one it keeps, narrow so that the handles of its layer lie close round it. */
const ROOM = 0.25, KEPT = 0.04, LEAST_KEPT = 16, READ_BAND = 512;
/** Long side of the picture a lifted thing's shadow is looked for in. */
const SHADOW_EDGE = 1024;

export interface OtherPhotoState {
  photo: PhotoPixels | null;
  /** The small copy that the window looks for things in. */
  look?: PhotoPixels;
  /** The lift that waits for a filled place. */
  lift?: ReturnType<typeof liftFrom>;
}

const workerState: OtherPhotoState = { photo: null };

/** Copies a decoded ImageBitmap into RAM pixels in strips and closes it, so worker/GPU eviction can never blank it. */
function readBitmapPixels(bitmap: ImageBitmap): PhotoPixels {
  const { width, height } = bitmap;
  const data = new Uint8Array(width * height * 4);
  const band = Math.min(READ_BAND, height);
  const canvas = new OffscreenCanvas(width, band);
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  try {
    for (let y = 0; y < height; y += band) {
      const rows = Math.min(band, height - y);
      context.clearRect(0, 0, width, rows);
      context.drawImage(bitmap, 0, y, width, rows, 0, 0, width, rows);
      const slice = context.getImageData(0, 0, width, rows).data;
      data.set(new Uint8Array(slice.buffer, slice.byteOffset, slice.byteLength), y * width * 4);
    }
    return { width, height, data };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    bitmap.close();
  }
}

function cropPixels(source: PhotoPixels, { h, w, x, y }: PixelBox): Uint8Array {
  if (x === 0 && y === 0 && w === source.width && h === source.height) return source.data.slice();
  const out = new Uint8Array(w * h * 4);
  const rowBytes = w * 4;
  for (let row = 0; row < h; row += 1) {
    const start = ((y + row) * source.width + x) * 4;
    out.set(source.data.subarray(start, start + rowBytes), row * rowBytes);
  }
  return out;
}

/** The part of the photo inside `from`, `width` x `height` large. */
function draw(source: PhotoPixels, from: PixelBox, width: number, height: number): PhotoPixels {
  const raw = cropPixels(source, from);
  if (width === from.w && height === from.h) return { width, height, data: raw };
  const srcCanvas = new OffscreenCanvas(from.w, from.h);
  const dstCanvas = new OffscreenCanvas(width, height);
  try {
    srcCanvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(raw.buffer as ArrayBuffer, raw.byteOffset, raw.byteLength), from.w, from.h), 0, 0);
    const context = dstCanvas.getContext('2d', { willReadFrequently: true })!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(srcCanvas, 0, 0, from.w, from.h, 0, 0, width, height);
    return { width, height, data: new Uint8Array(context.getImageData(0, 0, width, height).data.buffer) };
  } finally {
    srcCanvas.width = 0;
    srcCanvas.height = 0;
    dstCanvas.width = 0;
    dstCanvas.height = 0;
  }
}

function boxOf(mask: Float32Array, width: number, height: number, from: number): PixelBox | null {
  let left = width, right = -1, top = height, foot = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (mask[y * width + x]! >= from) {
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); foot = Math.max(foot, y);
  }
  return right < 0 ? null : { x: left, y: top, w: right - left + 1, h: foot - top + 1 };
}

/** The marked thing with some room round it: its box in the mark, that part of the mark, and the same box in the photo. */
function partRound(source: PhotoPixels, mark: Float32Array, width: number, height: number): { readonly box: PixelBox; readonly near: Float32Array; readonly part: PixelBox } | null {
  const marked = boxOf(mark, width, height, 0.5);
  if (!marked) return null;
  const room = Math.ceil(Math.max(marked.w, marked.h) * ROOM), across = source.width / width, down = source.height / height;
  const left = Math.max(0, marked.x - room), top = Math.max(0, marked.y - room);
  const w = Math.min(width, marked.x + marked.w + room) - left, h = Math.min(height, marked.y + marked.h + room) - top, box = { x: left, y: top, w, h };
  const x = Math.round(left * across), y = Math.round(top * down);
  return { box, near: partOf(mark, width, box), part: { x, y, w: Math.min(source.width - x, Math.round(w * across)), h: Math.min(source.height - y, Math.round(h * down)) } };
}

function partOf(mark: Float32Array, width: number, { h, w, x: left, y: top }: PixelBox): Float32Array {
  const part = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) part[y * w + x] = Math.max(0, mark[(y + top) * width + left + x]!);
  return part;
}

/** The mark without the ground it holds and with the pieces it leaves out. `first` is the mark before the closer look. */
function settle(source: PhotoPixels, mark: Float32Array, first: Float32Array, width: number, height: number): Float32Array {
  const round = partRound(source, mark, width, height);
  if (!round) return mark;
  const { box, near, part } = round, { h, w, x, y } = box, settled = settleMark(near, draw(source, part, w, h), partOf(first, width, box));
  for (let row = 0; row < h; row += 1) mark.set(settled.subarray(row * w, (row + 1) * w), (row + y) * width + x);
  return mark;
}

/** All that is seen of a thing, and the strip it keeps. */
function trimmed({ at, box, data, height, mask, width }: CutThing): CutThing {
  const seen = boxOf(mask, width, height, 0.02)!, strip = Math.max(LEAST_KEPT, Math.round(Math.max(box.w, box.h) * KEPT));
  const left = Math.max(0, Math.min(seen.x, box.x - strip)), top = Math.max(0, Math.min(seen.y, box.y - strip));
  const w = Math.min(width, Math.max(seen.x + seen.w, box.x + box.w + strip)) - left, h = Math.min(height, Math.max(seen.y + seen.h, box.y + box.h + strip)) - top;
  const part = { data: new Uint8Array(w * h * 4), mask: new Float32Array(w * h) };
  for (let row = 0; row < h; row += 1) {
    const from = (top + row) * width + left;
    part.data.set(data.subarray(from * 4, (from + w) * 4), row * w * 4);
    part.mask.set(mask.subarray(from, from + w), row * w);
  }
  return { ...part, width: w, height: h, box: { ...box, x: box.x - left, y: box.y - top }, at: { x: at.x + left, y: at.y + top } };
}

function hasVisibleCut({ data, mask }: Pick<CutThing, 'data' | 'mask'>): boolean {
  for (let at = 0; at < mask.length; at += 1) {
    if (mask[at]! > 0 && (data[at * 4 + 3] ?? 0) > 0) return true;
  }
  return false;
}

/** Reads the outline of the marked thing at the photo's own size, and takes the old background out of its rim. */
async function cut(source: PhotoPixels, mark: Float32Array, width: number, height: number): Promise<CutThing | null> {
  const round = partRound(source, mark, width, height);
  if (!round) return null;
  const { box: { h, w }, near, part } = round, pixels = draw(source, part, part.w, part.h);
  let hasAlpha = false;
  for (let alpha = 3; alpha < pixels.data.length; alpha += 4) if (pixels.data[alpha]! > 0) { hasAlpha = true; break; }
  if (!hasAlpha) return null;
  const rough = enlargeMask(near, w, h, part.w, part.h);
  // The finder's soft rim is no part of the thing: where the photo cannot tell the two apart it would stay as a haze.
  for (let at = 0; at < rough.length; at += 1) rough[at] = Math.max(0, Math.min(1, (rough[at]! - 0.5) * 4 + 0.5));
  const mask = await edgeFromPhoto(rough, pixels, null, new AbortController().signal);
  const box = boxOf(mask, part.w, part.h, 0.5);
  if (!box) return null;
  const kept = Uint8Array.from(mask, (share) => Math.round(share * 255));
  for (const { pixels: own, rect } of cutoutEdgeTiles({ width: part.w, height: part.h, rgba: pixels.data, kept })) {
    for (let row = 0; row < rect.h; row += 1) {
      pixels.data.set(own.subarray(row * rect.w * 4, (row + 1) * rect.w * 4), ((rect.y + row) * part.w + rect.x) * 4);
    }
  }
  const result = trimmed({ ...pixels, mask, box, at: part });
  return hasVisibleCut(result) ? result : null;
}

export async function handleOtherPhotoRequest(
  request: OtherPhotoRequest,
  state: OtherPhotoState = workerState,
): Promise<OtherPhotoValue> {
  if (request.kind === 'open') {
    const { photo: given } = request;
    state.photo = typeof ImageBitmap !== 'undefined' && given instanceof ImageBitmap ? readBitmapPixels(given) : given as PhotoPixels;
    return null;
  }
  if (request.kind === 'edge') {
    const { hair, letters, mask, photo, twice } = request, { signal } = new AbortController();
    return edgeFromPhoto(twice ? await edgeFromPhoto(mask, photo, null, signal, hair) : mask, photo, letters, signal, hair);
  }
  if (!state.photo) throw new Error('There is no photo.');
  if (request.kind === 'read') {
    const source = request.fromLook && state.look ? state.look : state.photo;
    const from = request.from ?? { x: 0, y: 0, w: source.width, h: source.height };
    const look = draw(source, from, request.width, request.height);
    if (request.keepLook !== false && !request.from && !request.fromLook) state.look = { ...look, data: look.data.slice() };
    return look;
  }
  if (request.kind === 'filled') return state.lift?.next(request.filled).value ?? null;
  const { height, mark, width } = request;
  if (request.kind === 'lift') {
    const { photo } = state, look = state.look ?? draw(photo, { x: 0, y: 0, w: photo.width, h: photo.height }, width, height);
    const thing = await cut(photo, request.guessed ? completeMark(mark, look) : mark, width, height);
    if (!thing) return { refused: 'nothing-marked' };
    // The shadow is looked for in the same small copy as the thing itself.
    const smaller = Math.min(1, SHADOW_EDGE / Math.max(width, height));
    state.lift = liftFrom(photo, draw(look, { x: 0, y: 0, w: width, h: height }, Math.max(1, Math.round(width * smaller)), Math.max(1, Math.round(height * smaller))), thing, request.guessed);
    return state.lift.next(null).value;
  }
  return request.kind === 'settle' ? settle(state.photo, mark, request.first, width, height) : cut(state.photo, mark, width, height);
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function') {
  self.onmessage = async ({ data }: MessageEvent<OtherPhotoRequest>) => {
    const { id } = data;
    try {
      const value = await handleOtherPhotoRequest(data);
      const parts = !value || 'refused' in value ? [] : value instanceof Float32Array ? [value] : 'fill' in value ? [value.pixels, value.state] : 'ground' in value ? [value.ground.data, value.thing.data, ...(value.otherGround ? [value.otherGround.data] : [])] : [value.data, ...('mask' in value ? [value.mask] : [])];
      const buffers = parts.map(({ buffer }) => buffer);
      self.postMessage({ id, value } satisfies OtherPhotoAnswer, { transfer: buffers as ArrayBuffer[] });
    } catch (error) {
      self.postMessage({ id, error: error instanceof Error ? error.message : String(error) } satisfies OtherPhotoAnswer);
    }
  };
}
