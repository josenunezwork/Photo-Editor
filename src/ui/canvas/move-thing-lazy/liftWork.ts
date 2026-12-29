import { linearToSrgb } from '@/lib/color/color';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/textureFill';
import { dilate } from '@/lib/marketplace/morphology';
import { enlargeMask, ensureFeatheredAreaMask } from '@/lib/selection/areaMaskFeather';
import { SOLID_ALPHA, selectionFillMargin } from '@/ui/canvas/pixelOps/selectionFillWorkerProtocol';
import { LINEAR } from '@/ui/canvas/put-behind-lazy/inFrontEdge';
import type { CutThing, PhotoPixels, PixelBox } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto.worker';

import { isTorn } from './completeMark';
import { splitPhoto } from './groundAndShade';
import { darkBeside, FAINT, shadePlace, shadowIn, type Cells } from './thingShadow';

// Runs in the worker that holds the photo, and looks only at the thing's box and its surround.

/** How far round a thing its place is filled, as a share of the photo's long side: its rim has colored the ground there. */
const RIM = 0.002;
/** Over how much of its own length a shadow fades that the photo's edge cuts off. */
const FADE = 0.15;
/** Less than this much of a pixel is not seen. */
const SEEN = 0.02;
/** The same for a photo taken apart: what is left out here must not change it by a level. */
const SEEN_APART = 0.009;
/** Less coverage than this cannot change a byte. */
const LEAST_COVERAGE = 0.5 / 255;
/** A place larger than this share of the photo is more than its surround can explain. */
const LARGE_PLACE = 0.2;

/** The photo round the thing, with what the fill has to know of each pixel. The answer is the same pixels, filled. */
export interface PlaceToFill {
  readonly fill: { readonly w: number; readonly h: number };
  readonly pixels: Uint8ClampedArray<ArrayBuffer>;
  readonly state: Uint8Array<ArrayBuffer>;
  /** Drawn small, only to tell a shadow from other dark things: nobody sees it, so it needs no model. */
  readonly onlyToLook: boolean;
}

/** The place, filled; `other` is a second fill that looked worse, where there are two. */
export interface FilledPlace { readonly pixels: Uint8ClampedArray; readonly other?: Uint8ClampedArray }

export interface LiftedPart { readonly data: Uint8Array; readonly box: PixelBox }

export interface LiftedThing {
  /** What stood behind the thing, drawn. */
  readonly ground: LiftedPart;
  /** The same place filled the other way, where there are two. */
  readonly otherGround: LiftedPart | null;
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

/** The box round all that `holds`; null when nothing does. */
export function boxOf(width: number, height: number, holds: (at: number) => boolean): PixelBox | null {
  let left = width, right = -1, top = height, foot = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (holds(y * width + x)) {
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); foot = Math.max(foot, y);
  }
  return right < 0 ? null : { x: left, y: top, w: right - left + 1, h: foot - top + 1 };
}

/** A copy of the pixels in the box. */
export function partOf({ data, width }: Pick<PhotoPixels, 'data' | 'width'>, { h, w, x, y }: PixelBox): Uint8Array<ArrayBuffer> {
  const part = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row += 1) part.set(data.subarray(((y + row) * width + x) * 4, ((y + row) * width + x + w) * 4), row * w * 4);
  return part;
}

/** The handles of a layer lie close round what is seen of it. */
function closelyCut(data: Uint8Array, place: PixelBox, least = SEEN): LiftedPart {
  const seen = boxOf(place.w, place.h, (i) => data[i * 4 + 3]! > 255 * least) ?? { x: 0, y: 0, w: place.w, h: place.h };
  return { data: partOf({ data, width: place.w }, seen), box: { ...seen, x: place.x + seen.x, y: place.y + seen.y } };
}

/** Why a thing cannot be taken off: the mark covers nothing, the photo is see-through there, nothing is left beside it to fill from, nothing was drawn, or a guess found only a part. */
export type LiftRefusal = 'nothing-marked' | 'see-through' | 'no-ground-left' | 'not-filled' | 'part-only';
export interface LiftRefused { readonly refused: LiftRefusal }

/** The part `place` of the photo with what stood behind `hole` (0 to 1 over `place`) drawn in, clear outside it, or why that cannot be told. */
function* groundBehind(photo: PhotoPixels, hole: Float32Array, place: PixelBox, onlyToLook = false): Generator<PlaceToFill, { readonly ground: Uint8Array; readonly other: Uint8Array | null } | LiftRefused, FilledPlace | null> {
  const { h, w } = place, holed = boxOf(w, h, (i) => hole[i]! > LEAST_COVERAGE);
  if (!holed) return { refused: 'nothing-marked' };
  const changed = { ...holed, x: holed.x + place.x, y: holed.y + place.y }, region = widened(changed, selectionFillMargin('texture', changed.w, changed.h), photo);
  const pixels = new Uint8ClampedArray(partOf(photo, region).buffer), state = new Uint8Array(region.w * region.h).fill(FILL_KNOWN);
  let known = 0;
  for (const least of [SOLID_ALPHA, 1]) {
    for (let i = 0; i < state.length; i += 1) state[i] = pixels[i * 4 + 3]! >= least ? FILL_KNOWN : FILL_IGNORED;
    for (let y = 0; y < changed.h; y += 1) for (let x = 0; x < changed.w; x += 1) if (hole[(y + holed.y) * w + x + holed.x]! > LEAST_COVERAGE) {
      const at = (y + changed.y - region.y) * region.w + x + changed.x - region.x;
      if (pixels[at * 4 + 3] !== 255) return { refused: 'see-through' };
      state[at] = FILL_HOLE;
    }
    known = state.reduce((sum, is) => sum + Number(is === FILL_KNOWN), 0);
    if (known > 0) break;
  }
  if (known === 0) return { refused: 'no-ground-left' };
  const answer = yield { fill: { w: region.w, h: region.h }, pixels, state, onlyToLook };
  if (!answer) return { refused: 'not-filled' };
  const laid = (filled: Uint8ClampedArray): Uint8Array => {
    const ground = partOf(photo, place);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const to = y * w + x, share = hole[to]!;
      if (!share) { ground[to * 4 + 3] = 0; continue; }
      if (share <= LEAST_COVERAGE) continue;
      const from = (y + place.y - region.y) * region.w + x + place.x - region.x;
      for (let c = 0; c < 3; c += 1) ground[to * 4 + c] = Math.round(ground[to * 4 + c]! * (1 - share) + filled[from * 4 + c]! * share);
    }
    return ground;
  };
  return { ground: laid(answer.pixels), other: answer.other ? laid(answer.other) : null };
}

/** `place` of the photo and what a fill looks at round it, each `factor` pixels both ways made one; a pixel there is as much hole as the most covered one it stands for. */
function shrunk(photo: PhotoPixels, hole: Float32Array, place: PixelBox, factor: number): { readonly photo: PhotoPixels; readonly hole: Float32Array; readonly place: PixelBox } {
  const room = Math.ceil(selectionFillMargin('texture', place.w, place.h) / factor) * factor, round = widened(place, room, photo);
  const left = place.x - Math.floor((place.x - round.x) / factor) * factor, top = place.y - Math.floor((place.y - round.y) / factor) * factor;
  const width = Math.ceil((round.x + round.w - left) / factor), height = Math.ceil((round.y + round.h - top) / factor), data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const sums = [0, 0, 0, 0], toX = Math.min(photo.width, left + (x + 1) * factor), toY = Math.min(photo.height, top + (y + 1) * factor);
    let count = 0;
    for (let py = top + y * factor; py < toY; py += 1) for (let px = left + x * factor; px < toX; px += 1, count += 1) for (let c = 0; c < 4; c += 1) sums[c]! += photo.data[(py * photo.width + px) * 4 + c]!;
    for (let c = 0; c < 4; c += 1) data[(y * width + x) * 4 + c] = Math.round(sums[c]! / count);
  }
  const small = { x: (place.x - left) / factor, y: (place.y - top) / factor, w: Math.ceil(place.w / factor), h: Math.ceil(place.h / factor) }, most = new Float32Array(small.w * small.h);
  for (let y = 0; y < place.h; y += 1) for (let x = 0, row = Math.floor(y / factor) * small.w; x < place.w; x += 1) {
    const to = row + Math.floor(x / factor);
    most[to] = Math.max(most[to]!, hole[y * place.w + x]!);
  }
  return { photo: { width, height, data }, hole: most, place: small };
}

/** 1 where `cut` lies in a small copy of the photo. */
function inSmall({ height, width }: PhotoPixels, cut: CutThing, zoom: number): Uint8Array {
  return new Uint8Array(width * height).map((_, i) => {
    const column = i % width, x = Math.floor((column + 0.5) * zoom) - cut.at.x, y = Math.floor(((i - column) / width + 0.5) * zoom) - cut.at.y;
    return Number(x >= 0 && y >= 0 && x < cut.width && y < cut.height && cut.mask[y * cut.width + x]! >= 0.5);
  });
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
 * step hands out a place to fill and goes on with the answer. `look` is a small copy of the photo, and `guessed` a mark made without the object finder.
 */
export function* liftFrom(photo: PhotoPixels, look: PhotoPixels, cut: CutThing, guessed = false): Generator<PlaceToFill, LiftedThing | LiftRefused, FilledPlace | null> {
  // On even ground nothing has to be drawn: the photo is taken apart.
  const split = splitPhoto(photo, look, cut, guessed);
  if (split && split !== 'part') return { ground: closelyCut(split.ground.data, split.ground.box, SEEN_APART), thing: closelyCut(split.thing.data, split.thing.box, SEEN_APART), otherGround: null, hardPlace: false };
  // On other ground nothing tells what a guess left out, and a piece torn off is worse than none.
  if (guessed && (split === 'part' || isTorn(inSmall(look, cut, photo.width / look.width), look))) return { refused: 'part-only' };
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
  /** The hole `share` leaves, and with it the place of `shade`. */
  const holeWith = (share: Float32Array, shade: Uint8Array | null, at: Cells) => {
    const around = shade && shadePlace(shade, at);
    return around ? share.map((most, i) => Math.max(most, around[i]!)) : share;
  };
  // The ground is drawn twice: without all that is dark there, which tells what of it is shadow, and then without only that.
  // A shadow is told in cells, so on a large photo the first one is drawn about as small as they are.
  const factor = Math.max(1, Math.floor(zoom)), small = dark && factor > 1 ? shrunk(photo, own, place, factor) : { photo, hole: own, place };
  const smallCells: Cells = { columns, rows, w: small.place.w, h: small.place.h };
  const bare = dark && (yield* groundBehind(small.photo, holeWith(small.hole, dark, smallCells), small.place, factor > 1));
  const shadow = bare && 'ground' in bare && dark ? shadowIn(dark, covered, partOf(small.photo, small.place), bare.ground, smallCells) : null;
  const behind = factor === 1 && shadow?.all && bare ? bare : yield* groundBehind(photo, holeWith(own, shadow && shadow.mask, cells), place);
  if ('refused' in behind) return behind;
  const seen = boxOf(cut.width, cut.height, (i) => cut.mask[i]! >= 0.5)!, x = seen.x + cut.at.x, y = seen.y + cut.at.y;
  const taken = own.reduce((sum, share) => sum + share, 0);
  return {
    ground: closelyCut(behind.ground, place), otherGround: behind.other && closelyCut(behind.other, place), thing: closelyCut(thingWithShadow(place, photo, cut, shadow?.whole ? enlargeMask(shadow.strength, columns, rows, w, h) : undefined), place),
    hardPlace: x === 0 || y === 0 || x + seen.w === width || y + seen.h === height || taken > width * height * LARGE_PLACE,
  };
}
