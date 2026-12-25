/**
 * A crop that repeats: the box a person kept on one photo, and where it goes on the next. A photo of the recorded size
 * gives the same pixels. Any other gets a box of the same proportions around the same point of the photo, as large a
 * share of what would fit there as before, and moved in where it would cross an edge.
 */

import { rotatePointAround } from '@/lib/layer/layerTransform';
import { cropOutputRect } from '@/tools/cropOutput';
import { CROP_PRESETS } from '@/tools/cropPresets';
import type { RecordedCropV1 } from './recordedAutomationTypes';

type Size = Readonly<{ width: number; height: number }>;
/** `x` and `y` are its middle, on the photo as it lay before it was turned by `angle` (radians) about its own middle. */
export type RecordedCropPlaceV1 = Readonly<{ x: number; y: number; width: number; height: number; angle: number }>;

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
