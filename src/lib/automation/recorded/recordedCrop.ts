/**
 * A crop that repeats: the box a person kept on one photo, and where it goes on the next. A photo of the recorded size
 * gives the same pixels. Any other gets a box of the same proportions around the same point of the photo, as large a
 * share of what would fit there as before, and moved in where it would cross an edge.
 * A canvas size repeats as it was asked for: so many pixels, a share, a margin or a shape, from the same anchor.
 */

import type { CanvasSideAsk, canvasSizeAsked } from '@/lib/document/canvasFrame';
import { rotatePointAround } from '@/lib/layer/layerTransform';
import { cropOutputRect } from '@/tools/cropOutput';
import { CROP_PRESETS } from '@/tools/cropPresets';
import type { RecordedHoldReasonKeyV1 } from './recordedAutomationCopy';
import { RECORDED_AUTOMATION_LIMITS, type RecordedCanvasV1, type RecordedCropV1 } from './recordedAutomationTypes';
import { recordedResizeOffsetV1 } from './recordedGeneralize';

type Size = Readonly<{ width: number; height: number }>;
/** `x` and `y` are its middle, on the photo as it lay before it was turned by `angle` (radians) about its own middle. */
export type RecordedCropPlaceV1 = Readonly<{ x: number; y: number; width: number; height: number; angle: number }>;
/** `reason`: why this photo is held instead. */
export type RecordedCanvasPlaceV1 = RecordedCropPlaceV1 & Readonly<{ reason: RecordedHoldReasonKeyV1 | null }>;

/** The Crop tool's own name for these proportions, either way up; null for a free box. */
function ratioName({ width, height }: Size): string | null {
  for (const { value } of CROP_PRESETS) {
    const [long, short] = value.split(':').map(Number);
    if (!long || !short) continue;
    // Each side was rounded to whole pixels.
    const near = (p: number, q: number) => Math.abs(width * q - height * p) <= p + q;
    if (near(long, short)) return long === short ? 'a square' : value;
    if (near(short, long)) return `${short}:${long}`;
  }
  return null;
}

export function sayRecordedCropV1(crop: RecordedCropV1): string {
  const ratio = ratioName(crop);
  return (crop.angle ? 'Straighten and crop ' : 'Crop ') + (ratio ? 'to ' + ratio : 'the photo');
}

/** The part of a photo that a recorded crop keeps, always inside it: corners the recording left empty are cut away. */
export function recordedCropOnV1(crop: RecordedCropV1, photo: Size): RecordedCropPlaceV1 {
  const { of, angle = 0 } = crop;
  const made = cropOutputRect({ x: crop.x, y: crop.y, w: crop.width, h: crop.height }, of, angle);
  const ratio = made.w / made.h, c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
  const tallest = (size: Size) => Math.min(size.width / (c * ratio + s), size.height / (s * ratio + c));
  const tall = Math.min(1, made.h / tallest(of)) * tallest(photo);
  const width = Math.max(1, Math.round(tall * ratio)), height = Math.max(1, Math.round(tall));
  const point = rotatePointAround({ x: made.x + made.w / 2, y: made.y + made.h / 2 }, { x: of.width / 2, y: of.height / 2 }, -angle);
  const inside = (at: number, half: number, room: number) => (half * 2 >= room ? room / 2 : Math.min(Math.max(at, half), room - half));
  const x = inside((point.x / of.width) * photo.width, (c * width + s * height) / 2, photo.width);
  const y = inside((point.y / of.height) * photo.height, (s * width + c * height) / 2, photo.height);
  // Without a turn it falls on whole pixels, which are copied as they are.
  const whole = (at: number, size: number) => Math.round(at - size / 2) + size / 2;
  return angle ? { x, y, width, height, angle } : { x: whole(x, width), y: whole(y, height), width, height, angle };
}

const isWhole = (ask: CanvasSideAsk): boolean => ('share' in ask && ask.share === 1) || ('add' in ask && ask.add === 0) || ('addShare' in ask && ask.addShare === 0);

/** What was asked of the two sides, in one figure where they agree. */
function saySides(width: CanvasSideAsk, height: CanvasSideAsk): string {
  if ('follows' in width || 'follows' in height) {
    const ask = 'follows' in width ? height : width;
    return 'px' in ask ? `${ask.px.toString()} px ${ask === width ? 'wide' : 'high'}` : saySides(ask, ask);
  }
  const one = (ask: CanvasSideAsk): readonly [figure: string, unit: string] => {
    if ('px' in ask) return [ask.px.toString(), ' px'];
    if ('add' in ask) return [ask.add.toString(), ' px'];
    return [(Math.round(('share' in ask ? ask.share : 'addShare' in ask ? ask.addShare : 1) * 1000) / 10).toString(), '%'];
  };
  const [across, unit] = one(width), [down, unitDown] = one(height);
  // A size in pixels always names both sides.
  if (across === down && unit === unitDown && !('px' in width)) return across + unit;
  return (unit === ' px' && unitDown === unit ? across : across + unit) + ' × ' + down + unitDown;
}

export function sayRecordedCanvasV1({ asked: { height, shape, width } }: RecordedCanvasV1): string {
  const to = shape ? (shape[0] === shape[1] ? 'a square' : shape.join(':')) : '';
  if (to && isWhole(width) && isWhole(height)) return 'Extend the canvas to ' + to;
  const isMargin = 'add' in width || 'addShare' in width;
  const sides = !isMargin || isWhole(width) === isWhole(height) ? saySides(width, height)
    : isWhole(height) ? saySides(width, width) + ' left and right' : saySides(height, height) + ' top and bottom';
  return (isMargin ? 'Add a margin of ' : 'Set the canvas to ') + sides + (to && ', then to ' + to);
}

/**
 * The canvas that the same request gives another photo, as a box that may reach past its edges. A photo that it would
 * cut, or leave with empty room, when the recording did not, is held: nobody saw that happen.
 */
export function recordedCanvasOnV1({ anchor, asked, height, of, width }: RecordedCanvasV1, photo: Size, sizeAsked: typeof canvasSizeAsked): RecordedCanvasPlaceV1 {
  const made = { width, height };
  const size = photo.width === of.width && photo.height === of.height ? made : sizeAsked(photo, asked, anchor);
  const cuts = (canvas: Size, on: Size) => canvas.width < on.width || canvas.height < on.height;
  const opens = (canvas: Size, on: Size) => canvas.width > on.width || canvas.height > on.height;
  const isTooLarge = Math.max(size.width, size.height) > RECORDED_AUTOMATION_LIMITS.maxCanvasPx;
  const reason = isTooLarge ? 'canvas-too-large' : cuts(size, photo) && !cuts(made, of) ? 'canvas-cuts' : opens(size, photo) && !opens(made, of) ? 'canvas-larger' : null;
  const canvas = isTooLarge ? photo : size, offset = recordedResizeOffsetV1({ width: canvas.width, height: canvas.height, anchor }, photo);
  return { x: canvas.width / 2 - offset.x, y: canvas.height / 2 - offset.y, width: canvas.width, height: canvas.height, angle: 0, reason };
}
