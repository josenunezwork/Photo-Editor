import { linearToSrgb, srgbToLinear } from '@/lib/color/color';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/textureFill';
import { dilate } from '@/lib/marketplace/morphology';
import { ensureFeatheredAreaMask } from '@/lib/selection/areaMaskFeather';
import { SOLID_ALPHA, selectionFillMargin } from '@/ui/canvas/pixelOps/selectionFillWorkerProtocol';
import type { CutThing, PhotoPixels, PixelBox } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto.worker';

import { darkBeside, FAINT, shadePlace, shadowIn, type Cells } from './thingShadow';

// Runs in the worker that holds the photo, and looks only at the thing's box and its surround.

/** How far round a thing its place is filled, as a share of the photo's long side: its rim has colored the ground there. */
const RIM = 0.002;
/** Over how much of its own length a shadow fades that the photo's edge cuts off. */
const FADE = 0.15;
/** Less than this much of a pixel is not seen. */
const SEEN = 0.02;
/** Less coverage than this cannot change a byte. */
const LEAST_COVERAGE = 0.5 / 255;
/** A place larger than this share of the photo is more than its surround can explain. */
const LARGE_PLACE = 0.2;

const LINEAR = Float32Array.from({ length: 256 }, (_, code) => srgbToLinear(code / 255));

/** The photo round the thing, with what the fill has to know of each pixel. The answer is the same pixels, filled. */
export interface PlaceToFill {
  readonly fill: { readonly w: number; readonly h: number };
  readonly pixels: Uint8ClampedArray<ArrayBuffer>;
  readonly state: Uint8Array<ArrayBuffer>;
}

export interface LiftedPart { readonly data: Uint8Array; readonly box: PixelBox }

export interface LiftedThing {
  /** What stood behind the thing, drawn. */
  readonly ground: LiftedPart;
  /** The thing over its own shadow. */
  readonly thing: LiftedPart;
  /** The surround cannot tell well what stood behind: the photo's edge cuts the thing off, or its place is large. */
  readonly hardPlace: boolean;
}

/** `box` with `room` round it, as far as the photo goes. */
function widened({ h, w, x, y }: PixelBox, room: number, { height, width }: Pick<PhotoPixels, 'height' | 'width'>): PixelBox {
  const left = Math.max(0, x - room), top = Math.max(0, y - room);
  return { x: left, y: top, w: Math.min(width, x + w + room) - left, h: Math.min(height, y + h + room) - top };
}

function boxOf(width: number, height: number, holds: (at: number) => boolean): PixelBox | null {
  let left = width, right = -1, top = height, foot = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (holds(y * width + x)) {
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); foot = Math.max(foot, y);
  }
  return right < 0 ? null : { x: left, y: top, w: right - left + 1, h: foot - top + 1 };
}

function partOf({ data, width }: Pick<PhotoPixels, 'data' | 'width'>, { h, w, x, y }: PixelBox): Uint8Array<ArrayBuffer> {
  const part = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row += 1) part.set(data.subarray(((y + row) * width + x) * 4, ((y + row) * width + x + w) * 4), row * w * 4);
  return part;
}

/** The handles of a layer lie close round what is seen of it. */
function closelyCut(data: Uint8Array, place: PixelBox): LiftedPart {
  const seen = boxOf(place.w, place.h, (i) => data[i * 4 + 3]! > 255 * SEEN) ?? { x: 0, y: 0, w: place.w, h: place.h };
  return { data: partOf({ data, width: place.w }, seen), box: { ...seen, x: place.x + seen.x, y: place.y + seen.y } };
}

/** The part `place` of the photo with what stood behind `hole` (0 to 1 over `place`) drawn in, clear outside it. Null when that cannot be told, or when the photo is see-through there. */
function* groundBehind(photo: PhotoPixels, hole: Float32Array, place: PixelBox): Generator<PlaceToFill, Uint8Array | null, Uint8ClampedArray | null> {
  const { h, w } = place, holed = boxOf(w, h, (i) => hole[i]! > LEAST_COVERAGE);
  if (!holed) return null;
  const changed = { ...holed, x: holed.x + place.x, y: holed.y + place.y }, region = widened(changed, selectionFillMargin('texture', changed.w, changed.h), photo);
  const pixels = new Uint8ClampedArray(partOf(photo, region).buffer), state = new Uint8Array(region.w * region.h).fill(FILL_KNOWN);
  let known = 0;
  for (const least of [SOLID_ALPHA, 1]) {
    for (let i = 0; i < state.length; i += 1) state[i] = pixels[i * 4 + 3]! >= least ? FILL_KNOWN : FILL_IGNORED;
    for (let y = 0; y < changed.h; y += 1) for (let x = 0; x < changed.w; x += 1) if (hole[(y + holed.y) * w + x + holed.x]! > LEAST_COVERAGE) {
      const at = (y + changed.y - region.y) * region.w + x + changed.x - region.x;
      if (pixels[at * 4 + 3] !== 255) return null;
      state[at] = FILL_HOLE;
    }
    known = state.reduce((sum, is) => sum + Number(is === FILL_KNOWN), 0);
    if (known > 0) break;
  }
  if (known === 0) return null;
  const filled = yield { fill: { w: region.w, h: region.h }, pixels, state };
  if (!filled) return null;
  const ground = partOf(photo, place);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const to = y * w + x, share = hole[to]!;
    if (!share) { ground[to * 4 + 3] = 0; continue; }
    if (share <= LEAST_COVERAGE) continue;
    const from = (y + place.y - region.y) * region.w + x + place.x - region.x;
    for (let c = 0; c < 3; c += 1) ground[to * 4 + c] = Math.round(ground[to * 4 + c]! * (1 - share) + filled[from * 4 + c]! * share);
  }
  return ground;
}

/** The thing over its own shadow, which goes with it: black, and as strong as `shadow` tells (0 to 1). */
function thingWithShadow({ h, w, x: left, y: top }: PixelBox, whole: PhotoPixels, cut: CutThing, shadow: Float32Array | undefined): Uint8Array {
  const out = new Uint8Array(w * h * 4), own = new Int32Array(w * h).fill(-1);
  for (let y = 0; y < cut.height; y += 1) for (let x = 0; x < cut.width; x += 1) {
    const px = x + cut.at.x - left, py = y + cut.at.y - top;
    // The strip round the thing may reach out of its place; nothing is seen there.
    if (px >= 0 && py >= 0 && px < w && py < h) own[py * w + px] = y * cut.width + x;
  }
  // A shadow that ran out of the photo fades there, or its cut end would lie in the picture as a straight edge.
  const cutOff = { left: left === 0, right: left + w === whole.width, top: top === 0, foot: top + h === whole.height }, fade = Math.max(w, h) * FADE;
  for (let i = 0; i < own.length; i += 1) {
    const x = i % w, y = (i - x) / w, over = own[i]! < 0 ? 0 : cut.mask[own[i]!]!;
    const inside = Math.min(cutOff.left ? x : Infinity, cutOff.right ? w - 1 - x : Infinity, cutOff.top ? y : Infinity, cutOff.foot ? h - 1 - y : Infinity);
    const alpha = over + (shadow?.[i] ?? 0) * Math.min(1, inside / fade) * (1 - over);
    if (alpha <= 0) continue;
    for (let c = 0; over > 0 && c < 3; c += 1) {
      const color = cut.data[own[i]! * 4 + c]!;
      out[i * 4 + c] = alpha === over ? color : Math.round(255 * linearToSrgb((LINEAR[color]! * over) / alpha));
    }
    out[i * 4 + 3] = Math.round(alpha * 255);
  }
  return out;
}

/**
 * Takes `cut` off `photo`: the thing with its shadow, and the place it leaves. The fill has a worker of its own, so each
 * step hands out a place to fill and goes on with the answer. `look` is a small copy of the photo. Null when it cannot be done.
 */
export function* liftFrom(photo: PhotoPixels, look: PhotoPixels, cut: CutThing): Generator<PlaceToFill, LiftedThing | null, Uint8ClampedArray | null> {
  const { height, width } = photo, beside = darkBeside(look, cut, width), rim = Math.max(2, Math.round(Math.max(width, height) * RIM));
  const zoom = beside?.zoom ?? 1, found = beside && boxOf(beside.width, beside.height, (i) => beside.mask[i]! > 0);
  const left = Math.min(cut.at.x, found ? Math.floor(found.x * zoom) : Infinity), top = Math.min(cut.at.y, found ? Math.floor(found.y * zoom) : Infinity);
  const right = Math.max(cut.at.x + cut.width, found ? Math.ceil((found.x + found.w) * zoom) : 0), foot = Math.max(cut.at.y + cut.height, found ? Math.ceil((found.y + found.h) * zoom) : 0);
  const place = widened({ x: left, y: top, w: right - left, h: foot - top }, Math.max(rim * 3, Math.ceil(FAINT * zoom)), photo), { h, w } = place;

  const cells: Cells = { columns: Math.max(1, Math.round(w / zoom)), rows: Math.max(1, Math.round(h / zoom)), w, h }, { columns, rows } = cells;
  const thing = new Uint8Array(w * h), covered = new Uint8Array(columns * rows);
  for (let y = 0; y < cut.height; y += 1) for (let x = 0; x < cut.width; x += 1) if (cut.mask[y * cut.width + x]! > SEEN) {
    const px = x + cut.at.x - place.x, py = y + cut.at.y - place.y;
    thing[py * w + px] = 1;
    covered[Math.floor((py * rows) / h) * columns + Math.floor((px * columns) / w)] = 1;
  }
  const dark = beside && covered.map((_, i) => {
    const column = i % columns, x = Math.floor((place.x + ((column + 0.5) * w) / columns) / zoom), y = Math.floor((place.y + (((i - column) / columns + 0.5) * h) / rows) / zoom);
    return beside.mask[Math.min(beside.height - 1, y) * beside.width + Math.min(beside.width - 1, x)]!;
  });
  const own = ensureFeatheredAreaMask(Float32Array.from(dilate(thing, w, h, rim * 2)), w, h, { featherRadiusPx: rim });
  /** The ground without the thing and without `shade`. */
  const groundWithout = (shade: Uint8Array | null) => {
    const around = shade && shadePlace(shade, cells);
    return groundBehind(photo, around ? own.map((share, i) => Math.max(share, around[i]!)) : own, place);
  };
  // The ground is drawn twice: without all that is dark there, which tells what of it is shadow, and then without only that.
  const bare = dark && (yield* groundWithout(dark)), shadow = bare && dark && shadowIn(dark, covered, partOf(photo, place), bare, cells);
  const ground = shadow?.all ? bare : yield* groundWithout(shadow && shadow.mask);
  if (!ground) return null;
  const seen = boxOf(cut.width, cut.height, (i) => cut.mask[i]! >= 0.5)!, x = seen.x + cut.at.x, y = seen.y + cut.at.y;
  const taken = own.reduce((sum, share) => sum + share, 0);
  return {
    ground: closelyCut(ground, place), thing: closelyCut(thingWithShadow(place, photo, cut, shadow?.strength), place),
    hardPlace: x === 0 || y === 0 || x + seen.w === width || y + seen.h === height || taken > width * height * LARGE_PLACE,
  };
}
