import { enlargeMask } from '@/lib/selection/areaMaskFeather';
import { cutoutEdgeTiles } from '@/lib/selection/cutoutEdgeColor';
import { edgeFromPhoto } from '@/ui/canvas/put-behind-lazy/inFrontEdge';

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
  | { readonly id: number; readonly kind: 'read'; readonly width: number; readonly height: number }
  | { readonly id: number; readonly kind: 'settle'; readonly mark: Float32Array; readonly first: Float32Array; readonly width: number; readonly height: number }
  | { readonly id: number; readonly kind: 'cut'; readonly mark: Float32Array; readonly width: number; readonly height: number };
export type OtherPhotoAnswer = { readonly id: number } & ({ readonly error: string } | { readonly value: PhotoPixels | CutThing | Float32Array | null });

/** The strip round the thing in which its edge is looked for, as a share of its longer side; and the one it keeps, narrow so that the handles of its layer lie close round it. */
const ROOM = 0.25, KEPT = 0.04, LEAST_KEPT = 16;

let photo: ImageBitmap | null = null;

/** The part of the photo inside `from`, `width` x `height` large. */
function draw(from: PixelBox, width: number, height: number): PhotoPixels {
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
  context.imageSmoothingQuality = 'high';
  context.drawImage(photo!, from.x, from.y, from.w, from.h, 0, 0, width, height);
  return { width, height, data: new Uint8Array(context.getImageData(0, 0, width, height).data.buffer) };
}

function boxOf(mask: Float32Array, width: number, height: number, from: number): PixelBox | null {
  let left = width, right = -1, top = height, foot = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (mask[y * width + x]! >= from) {
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); foot = Math.max(foot, y);
  }
  return right < 0 ? null : { x: left, y: top, w: right - left + 1, h: foot - top + 1 };
}

/** The marked thing with some room round it: its box in the mark, that part of the mark, and the same box in the photo. */
function partRound(mark: Float32Array, width: number, height: number): { readonly box: PixelBox; readonly near: Float32Array; readonly part: PixelBox } | null {
  const marked = boxOf(mark, width, height, 0.5);
  if (!marked) return null;
  const room = Math.ceil(Math.max(marked.w, marked.h) * ROOM), across = photo!.width / width, down = photo!.height / height;
  const left = Math.max(0, marked.x - room), top = Math.max(0, marked.y - room);
  const w = Math.min(width, marked.x + marked.w + room) - left, h = Math.min(height, marked.y + marked.h + room) - top, box = { x: left, y: top, w, h };
  const x = Math.round(left * across), y = Math.round(top * down);
  return { box, near: partOf(mark, width, box), part: { x, y, w: Math.min(photo!.width - x, Math.round(w * across)), h: Math.min(photo!.height - y, Math.round(h * down)) } };
}

function partOf(mark: Float32Array, width: number, { h, w, x: left, y: top }: PixelBox): Float32Array {
  const part = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) part[y * w + x] = Math.max(0, mark[(y + top) * width + left + x]!);
  return part;
}

/** The mark without the ground it holds and with the pieces it leaves out. `first` is the mark before the closer look. */
function settle(mark: Float32Array, first: Float32Array, width: number, height: number): Float32Array {
  const round = partRound(mark, width, height);
  if (!round) return mark;
  const { box, near, part } = round, { h, w, x, y } = box, settled = settleMark(near, draw(part, w, h), partOf(first, width, box));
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

/** Reads the outline of the marked thing at the photo's own size, and takes the old background out of its rim. */
async function cut(mark: Float32Array, width: number, height: number): Promise<CutThing | null> {
  const round = partRound(mark, width, height);
  if (!round) return null;
  const { box: { h, w }, near, part } = round, pixels = draw(part, part.w, part.h);
  const rough = enlargeMask(near, w, h, part.w, part.h);
  // The finder's soft rim is no part of the thing: where the photo cannot tell the two apart it would stay as a haze.
  for (let at = 0; at < rough.length; at += 1) rough[at] = Math.max(0, Math.min(1, (rough[at]! - 0.5) * 4 + 0.5));
  const mask = await edgeFromPhoto(rough, pixels, null, new AbortController().signal, pixels.data);
  const box = boxOf(mask, part.w, part.h, 0.5);
  if (!box) return null;
  const kept = Uint8Array.from(mask, (share) => Math.round(share * 255));
  for (const { pixels: own, rect } of cutoutEdgeTiles({ width: part.w, height: part.h, rgba: pixels.data, kept })) {
    for (let row = 0; row < rect.h; row += 1) {
      pixels.data.set(own.subarray(row * rect.w * 4, (row + 1) * rect.w * 4), ((rect.y + row) * part.w + rect.x) * 4);
    }
  }
  return trimmed({ ...pixels, mask, box, at: part });
}

async function answer(request: OtherPhotoRequest): Promise<PhotoPixels | CutThing | Float32Array | null> {
  if (request.kind === 'open') {
    const { photo: given } = request;
    photo = given instanceof ImageBitmap ? given : await createImageBitmap(
      new ImageData(new Uint8ClampedArray(given.data.buffer as ArrayBuffer), given.width, given.height), { colorSpaceConversion: 'none' },
    );
    return null;
  }
  if (!photo) throw new Error('There is no photo.');
  if (request.kind === 'read') return draw({ x: 0, y: 0, w: photo.width, h: photo.height }, request.width, request.height);
  const { height, mark, width } = request;
  return request.kind === 'settle' ? settle(mark, request.first, width, height) : cut(mark, width, height);
}

self.onmessage = async ({ data }: MessageEvent<OtherPhotoRequest>) => {
  const { id } = data;
  try {
    const value = await answer(data);
    const buffers = !value ? [] : value instanceof Float32Array ? [value.buffer] : [value.data.buffer, ...('mask' in value ? [value.mask.buffer] : [])];
    self.postMessage({ id, value } satisfies OtherPhotoAnswer, { transfer: buffers as ArrayBuffer[] });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) } satisfies OtherPhotoAnswer);
  }
};
