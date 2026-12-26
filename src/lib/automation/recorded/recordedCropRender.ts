/**
 * One photo under a recording's crops and its size rule. Each crop leaves a frame, and a step is bound on the frame it
 * was recorded on, so a place or "the product" means what it meant then. It is drawn where the editor draws it: a look on
 * the photo's own layer over the whole photo, which goes on past a crop, and an adjustment layer over what the last crop
 * leaves. A size rule comes after the crops.
 */

import type { Rgb } from '@/lib/document/canvasFrame';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { resampleFramingRgba } from '@/lib/marketplace/resample';
import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import type { RecordedCompiledPlanV1, RecordedFramedPhotoV1, RecordedPhotoBindingV1 } from './recordedCompile';
import { recordedCropOnV1, type RecordedCropPlaceV1 } from './recordedCrop';
import { flattenOnto, isRecordedEffectStepV1, type RecordedRasterV1 } from './recordedDocumentRender';
import { recordedHoldsOfV1, type RecordedReplayPlanV1 } from './recordedReplay';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import { recordedBytesOfV1, type RecordedRoleSampleV1 } from './recordedRoleAtlas';

type Size = Readonly<{ width: number; height: number }>;

/** The photo, or what a crop left of it. */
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
  /** The photo first, then what each crop leaves. */
  readonly frames: readonly RecordedFrameV1[];
  /** In drawing order. */
  readonly parts: readonly RecordedPartV1[];
  /** The parts' bindings as one photo's: held when any of them is. */
  readonly joined: (replays: readonly RecordedReplayPlanV1[]) => RecordedReplayPlanV1;
  readonly cut: (picture: RecordedRasterV1, from: number, to: number) => RecordedRasterV1;
  /** A mask made on one frame as it lies on another. */
  readonly carry: (mask: Uint8Array, from: number, to: number) => Uint8Array;
  /** Lays what was drawn on a clear copy of an earlier frame over the finished picture. */
  readonly lay: (layer: RecordedRasterV1, from: number, over: RecordedRasterV1) => RecordedRasterV1;
}

const onPhotoLayer = (step: RecordedStepV1): boolean => !step.from.producer.endsWith('-adjustment')
  && (step.kind === 'role-layer' || (step.kind === 'document' && isRecordedEffectStepV1(step.literal)));

function partsOf(automation: RecordedAutomationV1, cropIds: readonly string[]): RecordedPartV1[] {
  const last = cropIds.length;
  const groups = [0, last].flatMap((on) => [...cropIds, ''].map((_, frame) => ({ frame, on, steps: [] as RecordedStepV1[] })));
  let frame = 0, isFramed = false;
  for (const step of automation.steps) {
    // A frame step leaves a new photo, so a look after it lies over that one.
    isFramed ||= step.kind === 'reframe';
    if (step.id === cropIds[frame]) frame += 1;
    else groups[(onPhotoLayer(step) && !isFramed ? 0 : last + 1) + frame]!.steps.push(step);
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
  const out = new Uint8Array(to.width * to.height * 4), row = to.width * 4;
  if (a === 1 && b === 0 && c === 0 && d === 1 && Number.isInteger(e) && Number.isInteger(f)) {
    for (let y = 0; y < to.height; y += 1) {
      const from = ((y + f) * width + e) * 4;
      out.set(data.subarray(from, from + row), y * row);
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

/** What an automatic fill shows past the photo: the middle colour of its edges. */
async function edgeFill({ width, height, data }: RecordedRasterV1): Promise<Rgb> {
  const { edgeColor } = await import('@/lib/document/canvasFrame');
  const column = (x: number): Uint8Array => {
    const band = new Uint8Array(height * 4);
    for (let y = 0; y < height; y += 1) band.set(data.subarray((y * width + x) * 4, (y * width + x + 1) * 4), y * 4);
    return band;
  };
  return edgeColor([data.subarray(0, width * 4), data.subarray((height - 1) * width * 4), column(0), column(width - 1)]) ?? [255, 255, 255];
}

/**
 * The photo on the output of a size rule or a frame step, and `carry` for a mask made on the photo. `of` is the photo's
 * own size when `picture` is a small copy of it; the output is then no larger than that copy.
 */
export async function recordedFramedPictureV1(picture: RecordedRasterV1, { width, height, photo, padding }: RecordedFramedPhotoV1,
  of: Size | null): Promise<Readonly<{ raster: RecordedRasterV1; carry: (mask: Uint8Array) => Uint8Array }>> {
  const share = of ? Math.min(1, Math.max(picture.width, picture.height) / Math.max(width, height)) : 1;
  const canvas: Size = { width: Math.max(1, Math.round(width * share)), height: Math.max(1, Math.round(height * share)) };
  const scale = (photo.scale * share * (of ?? picture).width) / picture.width, left = photo.x * share, top = photo.y * share;
  const fill = padding === 'auto' ? await edgeFill(picture) : padding === 'transparent' ? undefined : padding;
  const data = resampleFramingRgba(picture, { scale, translateX: left, translateY: top, canvas, mode: 'centre',
    placedBox: { left, top, right: left + picture.width * scale, bottom: top + picture.height * scale } }, fill);
  return {
    raster: { ...canvas, data },
    carry: (mask) => (mask.every((value) => value === 255) ? new Uint8Array(canvas.width * canvas.height).fill(255)
      : maskOnto(mask, picture, canvas, { a: 1 / scale, b: 0, c: 0, d: 1 / scale, e: -left / scale, f: -top / scale })),
  };
}

/** A crop on a photo of size `of`, as maps between that photo and what the crop leaves; each may be a small copy. */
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

export function recordedCroppedPhotoV1(automation: RecordedAutomationV1, crops: NonNullable<RecordedCompiledPlanV1['crops']>,
  photo: RecordedFrameV1): RecordedCroppedPhotoV1 {
  let of: Size = photo.photoSize ?? photo.pixels;
  const cuts = crops.map(({ crop }) => {
    const maps = cropMaps(of, recordedCropOnV1(crop, of));
    of = maps.size;
    return maps;
  });
  const cut: RecordedCroppedPhotoV1['cut'] = (picture, from, to) => {
    let left = picture;
    for (let at = from; at < to; at += 1) {
      const size = cuts[at]!.sizeOn(left);
      left = { ...size, data: pictureOnto(left, size, cuts[at]!.toPhoto(left, size)) };
    }
    return left;
  };
  /** Cut when its pixels are first read: a step on the whole picture asks for no more than its size. */
  const cutLater = (sample: RecordedRoleSampleV1, at: number): RecordedRoleSampleV1 => {
    let data = null as Uint8Array | null;
    return { ...cuts[at]!.sizeOn(sample), get data() {
      return data ??= cut({ width: sample.width, height: sample.height, data: recordedBytesOfV1(sample.data) }, at, at + 1).data;
    } };
  };
  const frames: RecordedFrameV1[] = [photo];
  for (const [at, { size }] of cuts.entries()) {
    const before = frames[at]!;
    const pixels = cutLater(before.pixels, at);
    frames.push({ pixels, judgeOn: before.judgeOn === before.pixels ? pixels : cutLater(before.judgeOn, at), photoSize: photo.photoSize && size });
  }
  return {
    frames,
    parts: partsOf(automation, crops.map(({ stepId }) => stepId)),
    joined: (replays) => {
      const preconditions = [...replays.flatMap(({ binding }) => binding.preconditions), ...crops.map(({ stepId }) => ({ stepId, ok: true, reason: null }))];
      const binding: RecordedPhotoBindingV1 = { layerProgram: null, recipe: null, placements: replays.flatMap((replay) => replay.binding.placements),
        preconditions, held: preconditions.some((entry) => !entry.ok) };
      return binding.held ? { status: 'held', holds: recordedHoldsOfV1(binding), binding } : { status: 'blocked', blocker: 'crop', binding };
    },
    cut,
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
    lay: (layer, from, over) => {
      const { width, height } = over, data = over.data.slice();
      flattenOnto(data, cut(layer, from, cuts.length).data);
      return { width, height, data };
    },
  };
}
