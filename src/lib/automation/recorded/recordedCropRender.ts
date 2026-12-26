/**
 * One photo under a recording's crops, canvas sizes and size rule. Each crop or canvas size leaves a frame, and a step is
 * bound on the frame it was recorded on, so a place or "the product" means what it meant then. It is drawn where the
 * editor draws it: a look on the photo's own layer over the whole photo, which goes on past a crop, and an adjustment
 * layer over the last frame, with the color that fills its room. A size rule comes after them.
 */

import type { FrameSide, Rgb } from '@/lib/document/canvasFrame';
import type { PhotoBox } from '@/lib/marketplace/backdropSampler';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { LayoutTransform } from '@/lib/marketplace/layout';
import { resampleFramingRgba } from '@/lib/marketplace/resample';
import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import type { RecordedCompiledPlanV1, RecordedFramedPhotoV1, RecordedFrameStepV1, RecordedPhotoBindingV1 } from './recordedCompile';
import { recordedCanvasOnV1, recordedCropOnV1, type RecordedCropPlaceV1 } from './recordedCrop';
import { flattenOnto, isRecordedEffectStepV1, type RecordedFrameOnPhotoV1, type RecordedRasterV1 } from './recordedDocumentRender';
import { recordedHoldsOfV1, type RecordedReplayPlanV1 } from './recordedReplay';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import { recordedBytesOfV1, type RecordedRoleSampleV1 } from './recordedRoleAtlas';

type Size = Readonly<{ width: number; height: number }>;

/** The photo, or what a crop or a canvas size left. */
export interface RecordedFrameV1 {
  /** Drawn on. */
  readonly pixels: RecordedRoleSampleV1;
  /** Its parts are found, counted, bound and admitted on this one. */
  readonly judgeOn: RecordedRoleSampleV1;
  /** Its own size when `pixels` is a small copy of it. */
  readonly photoSize: Size | null;
}

/** Steps that share a frame: the one they were recorded on, and the one they are drawn on. */
export interface RecordedPartV1 {
  readonly compiled: RecordedCompiledPlanV1;
  readonly frame: number;
  readonly on: number;
}

export interface RecordedCroppedPhotoV1 {
  /** The photo first, then what each crop or canvas size leaves. */
  readonly frames: readonly RecordedFrameV1[];
  /** In drawing order. */
  readonly parts: readonly RecordedPartV1[];
  /** The parts' bindings as one photo's: held when any of them is, or when a canvas size does not suit it. */
  readonly joined: (replays: readonly RecordedReplayPlanV1[]) => RecordedReplayPlanV1;
  /** The picture on a later frame. What a crop left out comes back where a canvas size after it makes room, as in the editor. */
  readonly cut: (picture: RecordedRasterV1, from: number, to: number) => RecordedRasterV1;
  /** A mask made on one frame as it lies on another. */
  readonly carry: (mask: Uint8Array, from: number, to: number) => Uint8Array;
  /** Where an earlier frame lies on the last one. */
  readonly onLast: (from: number) => RecordedFrameOnPhotoV1;
  /** Lays what was drawn on a clear copy of an earlier frame over the finished picture. */
  readonly lay: (layer: RecordedRasterV1, from: number, over: RecordedRasterV1) => RecordedRasterV1;
}

const onPhotoLayer = (step: RecordedStepV1): boolean => !step.from.producer.endsWith('-adjustment')
  && (step.kind === 'role-layer' || (step.kind === 'document' && isRecordedEffectStepV1(step.literal)));

/** Whether none of these cut into the photo they were recorded on. */
const areAllLarger = (crops: readonly RecordedFrameStepV1[]): boolean => crops.every((step) => 'canvas' in step
  && step.canvas.width >= step.canvas.of.width && step.canvas.height >= step.canvas.of.height);

function partsOf(automation: RecordedAutomationV1, crops: readonly RecordedFrameStepV1[]): RecordedPartV1[] {
  const last = crops.length, isSized = [...automation.constraints, ...automation.steps].some(({ kind }) => kind === 'frame' || kind === 'reframe');
  const groups = [0, last].flatMap((on) => [...crops, null].map((_, frame) => ({ frame, on, steps: [] as RecordedStepV1[] })));
  let frame = 0, isFramed = false;
  for (const step of automation.steps) {
    // A frame step leaves a new photo, so a look after it lies over that one.
    isFramed ||= step.kind === 'reframe';
    if (step.id === crops[frame]?.stepId) { frame += 1; continue; }
    // The size asked for makes another picture around the product: words and logos lie on that one, where it cannot cut them.
    const isOnLast = isSized && step.kind === 'document' && step.placed !== undefined && areAllLarger(crops.slice(frame));
    groups[(onPhotoLayer(step) && !isFramed ? 0 : last + 1) + (isOnLast ? last : frame)]!.steps.push(step);
  }
  return groups.flatMap(({ steps, ...at }, index) => {
    // People and products are counted on the photo itself, once.
    const constraints = automation.constraints.filter(({ kind }) => (kind === 'hold-if' ? index === 0 : kind !== 'frame' || index === groups.length - 1));
    return steps.length > 0 || constraints.some(({ kind }) => kind === 'hold-if' || kind === 'frame')
      ? [{ ...at, compiled: compileRecordedForReplayV1({ ...automation, steps, constraints }) }] : [];
  });
}

/** Where a place on one grid lies on another: `u = a·x + b·y + e`, `v = c·x + d·y + f`. */
type PlaceMap = Readonly<{ a: number; b: number; c: number; d: number; e: number; f: number }>;
const SAME_PLACE: PlaceMap = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

/** One map after another. */
const mapAfter = (first: PlaceMap, { a, b, c, d, e, f }: PlaceMap): PlaceMap => ({
  a: a * first.a + b * first.c, b: a * first.b + b * first.d, e: a * first.e + b * first.f + e,
  c: c * first.a + d * first.c, d: c * first.b + d * first.d, f: c * first.e + d * first.f + f,
});

/** The mask's value at every pixel of `to`, clear where it has none. */
function maskOnto(mask: Uint8Array, { width, height }: Size, to: Size, { a, b, c, d, e, f }: PlaceMap): Uint8Array {
  const out = new Uint8Array(to.width * to.height);
  for (let y = 0.5, at = 0; y < to.height; y += 1) for (let x = 0.5; x < to.width; x += 1, at += 1) {
    const u = Math.floor(a * x + b * y + e), v = Math.floor(c * x + d * y + f);
    if (u >= 0 && v >= 0 && u < width && v < height) out[at] = mask[v * width + u]!;
  }
  return out;
}

/** The picture at every pixel of `to`: copied where the grids agree, else mixed in linear light; clear past its edges. */
function pictureOnto({ width, height, data }: RecordedRasterV1, to: Size, { a, b, c, d, e, f }: PlaceMap): Uint8Array {
  const out = new Uint8Array(to.width * to.height * 4);
  if (a === 1 && b === 0 && c === 0 && d === 1 && Number.isInteger(e) && Number.isInteger(f)) {
    const left = Math.max(0, 0 - e), right = Math.min(to.width, width - e);
    for (let y = Math.max(0, 0 - f); left < right && y < Math.min(to.height, height - f); y += 1) {
      const row = (y + f) * width + e;
      out.set(data.subarray((row + left) * 4, (row + right) * 4), (y * to.width + left) * 4);
    }
    return out;
  }
  for (let y = 0.5, at = 0; y < to.height; y += 1) for (let x = 0.5; x < to.width; x += 1, at += 4) {
    const u = a * x + b * y + e, v = c * x + d * y + f;
    if (u < 0 || v < 0 || u >= width || v >= height) continue;
    const px = Math.min(Math.max(u - 0.5, 0), width - 1), py = Math.min(Math.max(v - 0.5, 0), height - 1);
    const left = Math.floor(px), top = Math.floor(py);
    let red = 0, green = 0, blue = 0, alpha = 0;
    for (let corner = 0; corner < 4; corner += 1) {
      const right = corner & 1, below = corner >> 1;
      const weight = (right ? px - left : 1 - px + left) * (below ? py - top : 1 - py + top);
      if (weight === 0) continue;
      const from = ((top + below) * width + left + right) * 4, cover = (weight * data[from + 3]!) / 255;
      red += cover * SRGB8_TO_LINEAR[data[from]!]!;
      green += cover * SRGB8_TO_LINEAR[data[from + 1]!]!;
      blue += cover * SRGB8_TO_LINEAR[data[from + 2]!]!;
      alpha += cover;
    }
    if (alpha === 0) continue;
    out[at] = encodeLinear(red / alpha);
    out[at + 1] = encodeLinear(green / alpha);
    out[at + 2] = encodeLinear(blue / alpha);
    out[at + 3] = Math.round(alpha * 255);
  }
  return out;
}

/** One color over a canvas of this size, and where the pixels of the picture lie on it. */
type CanvasFill = Readonly<{ color: Rgb; canvas: Size; map: PlaceMap }>;

/** Lays a color under the picture, mixed in linear light where the picture is see-through. */
function fillUnder(data: Uint8Array, { width, height }: Size, { color, canvas, map: { a, b, c, d, e, f } }: CanvasFill): void {
  for (let y = 0.5, at = 0; y < height; y += 1) for (let x = 0.5; x < width; x += 1, at += 4) {
    const cover = data[at + 3]! / 255;
    if (cover === 1) continue;
    const u = a * x + b * y + e, v = c * x + d * y + f;
    if (u < 0 || v < 0 || u >= canvas.width || v >= canvas.height) continue;
    for (let channel = 0; channel < 3; channel += 1) {
      const own = color[channel]!;
      data[at + channel] = cover === 0 ? own : encodeLinear(SRGB8_TO_LINEAR[data[at + channel]!]! * cover + SRGB8_TO_LINEAR[own]! * (1 - cover));
    }
    data[at + 3] = 255;
  }
}

/** The middle colour of the photo's edges: what an automatic fill shows past a photo on one even color. */
async function edgeFill({ width, height, data }: RecordedRasterV1): Promise<Rgb> {
  const { edgeColor } = await import('@/lib/document/canvasFrame');
  const column = (x: number): Uint8Array => {
    const band = new Uint8Array(height * 4);
    for (let y = 0; y < height; y += 1) band.set(data.subarray((y * width + x) * 4, (y * width + x + 1) * 4), y * 4);
    return band;
  };
  return edgeColor([data.subarray(0, width * 4), data.subarray((height - 1) * width * 4), column(0), column(width - 1)]) ?? [255, 255, 255];
}

/** The pixels a mask covers, as one box. */
function boxOf(mask: Uint8Array, { width, height }: Size): PhotoBox {
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0, at = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 1) {
    if (mask[at]! < 128) continue;
    left = Math.min(left, x);
    right = Math.max(right, x + 1);
    top = Math.min(top, y);
    bottom = y + 1;
  }
  return { left, top, right, bottom };
}

/**
 * The photo with its own background carried on into the room around it; `color`, the middle one, where that background is
 * even. It is measured on `bare`, the photo without the words and pictures put on it.
 */
async function onItsBackdrop(picture: RecordedRasterV1, bare: RecordedRasterV1, layout: LayoutTransform, color: Rgb, product: Uint8Array): Promise<Uint8Array> {
  const { scale, translateX, translateY, canvas } = layout;
  const { createWideBackdropSampler, fitBackdropEdges, isEvenBackdrop } = await import('@/lib/marketplace/backdropSampler');
  const edges = fitBackdropEdges(bare, [boxOf(product, bare)], color, { left: -translateX / scale, top: -translateY / scale,
    right: (canvas.width - translateX) / scale, bottom: (canvas.height - translateY) / scale });
  if (isEvenBackdrop(edges, color)) return resampleFramingRgba(picture, layout, color);
  const data = resampleFramingRgba(picture, layout), backdrop = createWideBackdropSampler(picture, edges, color), rgb = new Float64Array(3);
  for (let y = 0, at = 0; y < canvas.height; y += 1) for (let x = 0; x < canvas.width; x += 1, at += 4) {
    const cover = data[at + 3]! / 255;
    if (cover === 1) continue;
    const u = (x + 0.5 - translateX) / scale, v = (y + 0.5 - translateY) / scale;
    // Where the photo itself is see-through there is nothing to carry on.
    if (cover > 0 || (u >= 0 && v >= 0 && u < picture.width && v < picture.height)) rgb.set(color);
    else backdrop(u, v, rgb);
    for (let channel = 0; channel < 3; channel += 1) {
      const own = rgb[channel]!;
      data[at + channel] = cover === 0 ? own : encodeLinear(SRGB8_TO_LINEAR[data[at + channel]!]! * cover + SRGB8_TO_LINEAR[own]! * (1 - cover));
    }
    data[at + 3] = 255;
  }
  return data;
}

/**
 * The photo on the output of a size rule or a frame step, and `carry` for a mask made on the photo. `of` is the photo's
 * own size when `picture` is a small copy of it; the output is then no larger than that copy. `bare` is the picture
 * without the words and pictures put on it, `product` the product's mask there; null when it stands on no plain
 * background, and a street or a table is not carried on.
 */
export async function recordedFramedPictureV1(picture: RecordedRasterV1, { width, height, photo, padding }: RecordedFramedPhotoV1, of: Size | null,
  bare: RecordedRasterV1, product: Uint8Array | null): Promise<Readonly<{ raster: RecordedRasterV1; carry: (mask: Uint8Array) => Uint8Array }>> {
  const share = of ? Math.min(1, Math.max(picture.width, picture.height) / Math.max(width, height)) : 1;
  const canvas: Size = { width: Math.max(1, Math.round(width * share)), height: Math.max(1, Math.round(height * share)) };
  const scale = (photo.scale * share * (of ?? picture).width) / picture.width, left = photo.x * share, top = photo.y * share;
  const layout: LayoutTransform = { scale, translateX: left, translateY: top, canvas, mode: 'centre',
    placedBox: { left, top, right: left + picture.width * scale, bottom: top + picture.height * scale } };
  const fill = padding === 'auto' ? await edgeFill(bare) : padding === 'transparent' ? undefined : padding;
  const data = padding === 'auto' && product && fill ? await onItsBackdrop(picture, bare, layout, fill, product) : resampleFramingRgba(picture, layout, fill);
  return {
    raster: { ...canvas, data },
    carry: (mask) => (mask.every((value) => value === 255) ? new Uint8Array(canvas.width * canvas.height).fill(255)
      : maskOnto(mask, picture, canvas, { a: 1 / scale, b: 0, c: 0, d: 1 / scale, e: -left / scale, f: -top / scale })),
  };
}

/** A crop or a canvas on a photo of size `of`, as maps between that photo and what it leaves; each may be a small copy. */
function cropMaps(of: Size, { x, y, width, height, angle }: RecordedCropPlaceV1) {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const toPhoto = (photo: Size, left: Size): PlaceMap => {
    const across = photo.width / of.width, down = photo.height / of.height;
    const a = (across * cos * width) / left.width, b = (across * sin * height) / left.height;
    const c = (-down * sin * width) / left.width, d = (down * cos * height) / left.height;
    return { a, b, c, d, e: across * x - (a * left.width + b * left.height) / 2, f: down * y - (c * left.width + d * left.height) / 2 };
  };
  const toLeft = (photo: Size, left: Size): PlaceMap => {
    const { a, b, c, d, e, f } = toPhoto(photo, left), room = a * d - b * c;
    return { a: d / room, b: -b / room, c: -c / room, d: a / room, e: (b * f - d * e) / room, f: (c * e - a * f) / room };
  };
  return { size: { width, height }, toPhoto, toLeft, sizeOn: (photo: Size): Size => ({
    width: Math.max(1, Math.round((photo.width * width) / of.width)), height: Math.max(1, Math.round((photo.height * height) / of.height)) }) };
}

export async function recordedCroppedPhotoV1(automation: RecordedAutomationV1, crops: NonNullable<RecordedCompiledPlanV1['crops']>,
  photo: RecordedFrameV1): Promise<RecordedCroppedPhotoV1> {
  const { canvasSizeAsked, edgeBand, edgeColor } = await import('@/lib/document/canvasFrame');
  let of: Size = photo.photoSize ?? photo.pixels;
  const cuts = crops.map((step) => {
    const place = 'crop' in step ? { ...recordedCropOnV1(step.crop, of), reason: null } : recordedCanvasOnV1(step.canvas, of, canvasSizeAsked);
    const { x, y, width, height, reason } = place, maps = cropMaps(of, place);
    const opens: FrameSide[] = [...(x < width / 2 ? ['left' as const] : []), ...(x + width / 2 > of.width ? ['right' as const] : []),
      ...(y < height / 2 ? ['top' as const] : []), ...(y + height / 2 > of.height ? ['bottom' as const] : [])];
    of = maps.size;
    return { ...maps, reason, opens, fill: 'canvas' in step && opens.length > 0 ? step.canvas.asked.fill : undefined };
  });
  /** A picture drawn on frame `from`, or `part` of it, on frame `to`. Each fill lies under everything before it. */
  const drawOn = (picture: RecordedRasterV1, from: number, to: number, isFilled: boolean, part?: ReturnType<typeof edgeBand>): RecordedRasterV1 => {
    let size: Size = picture, map = SAME_PLACE, fills: CanvasFill[] = [];
    for (let at = from; at < to; at += 1) {
      const { fill, opens, sizeOn, toPhoto } = cuts[at]!, canvas = sizeOn(size), step = toPhoto(size, canvas);
      const before = size;
      const color = !isFilled || !fill ? null : fill !== 'edge' ? fill : edgeColor(opens.map((side) => drawOn(picture, from, at, true, edgeBand(before, side)).data));
      map = mapAfter(step, map);
      fills = fills.map((entry) => ({ ...entry, map: mapAfter(step, entry.map) }));
      if (color) fills.push({ color, canvas, map: SAME_PLACE });
      size = canvas;
    }
    if (from === to && !part) return picture;
    const drawn: Size = part ? { width: part.w, height: part.h } : size, own: PlaceMap = { ...SAME_PLACE, e: part?.x ?? 0, f: part?.y ?? 0 };
    const data = pictureOnto(picture, drawn, mapAfter(own, map));
    for (const entry of fills) fillUnder(data, drawn, { ...entry, map: mapAfter(own, entry.map) });
    return { width: drawn.width, height: drawn.height, data };
  };
  /** Drawn when its pixels are first read: a step on the whole picture asks for no more than its size. */
  const drawnLater = (sample: RecordedRoleSampleV1, to: number): RecordedRoleSampleV1 => {
    const { width, height } = cuts.slice(0, to).reduce<Size>((size, { sizeOn }) => sizeOn(size), sample);
    let data = null as Uint8Array | null;
    return { width, height, get data() {
      return data ??= drawOn({ width: sample.width, height: sample.height, data: recordedBytesOfV1(sample.data) }, 0, to, true).data;
    } };
  };
  const frames = [photo, ...cuts.map(({ size }, at): RecordedFrameV1 => {
    const pixels = drawnLater(photo.pixels, at + 1);
    return { pixels, judgeOn: photo.judgeOn === photo.pixels ? pixels : drawnLater(photo.judgeOn, at + 1), photoSize: photo.photoSize && size };
  })];
  return {
    frames,
    parts: partsOf(automation, crops),
    joined: (replays) => {
      const preconditions = [...replays.flatMap(({ binding }) => binding.preconditions),
        ...crops.map(({ stepId }, at) => ({ stepId, ok: cuts[at]!.reason === null, reason: cuts[at]!.reason }))];
      const binding: RecordedPhotoBindingV1 = { layerProgram: null, recipe: null, placements: replays.flatMap((replay) => replay.binding.placements),
        preconditions, held: preconditions.some((entry) => !entry.ok) };
      return binding.held ? { status: 'held', holds: recordedHoldsOfV1(binding), binding } : { status: 'blocked', blocker: 'crop', binding };
    },
    cut: (picture, from, to) => drawOn(picture, from, to, true),
    carry: (mask, from, to) => {
      const { width, height } = frames[to]!.pixels;
      // What covers the whole frame covers the photo past its edges too.
      if (mask.every((value) => value === 255)) return new Uint8Array(width * height).fill(255);
      let left = mask;
      for (let at = from; at < to; at += 1) {
        const [before, after] = [frames[at]!.pixels, frames[at + 1]!.pixels];
        left = maskOnto(left, before, after, cuts[at]!.toPhoto(before, after));
      }
      for (let at = from; at > to; at -= 1) {
        const [before, after] = [frames[at - 1]!.pixels, frames[at]!.pixels];
        left = maskOnto(left, after, before, cuts[at - 1]!.toLeft(before, after));
      }
      return left;
    },
    onLast: (from) => {
      const sizes = [photo.photoSize ?? photo.pixels, ...cuts.map(({ size }) => size)], { width, height } = sizes[from]!;
      const { a, b, c, d, e, f } = cuts.slice(from).reduce((map, { toLeft }, at) => mapAfter(map, toLeft(sizes[from + at]!, sizes[from + at + 1]!)), SAME_PLACE);
      return { width, height, turn: Math.atan2(c, a), onPhoto: ({ x, y }) => ({ x: a * x + b * y + e, y: c * x + d * y + f }) };
    },
    lay: (layer, from, over) => {
      const { width, height } = over, data = over.data.slice();
      flattenOnto(data, drawOn(layer, from, cuts.length, false).data);
      return { width, height, data };
    },
  };
}
