import type { DirectPictureMarkPlace } from '@/lib/automation/generalImage/directPicture';
import type { DirectPictureRequest } from '@/lib/automation/generalImage/directPictureProtocol';
import type { LaidInMark } from '@/lib/automation/generalImage/laidInReply';
import { geminiMaskBox } from '@/lib/automation/generalImage/paidImagePlan';
import { geminiFrameLocation } from './geminiEditInput';

const MARKED = 128;

export interface DirectPictureMark {
  /** How strongly each pixel is marked, 0 to 255. What a stroke encircles is marked too. */
  readonly area: Uint8Array;
  readonly place: DirectPictureMarkPlace;
}

/** Marks what a closed stroke goes around: whoever circles a thing means the thing, not the line. */
function withEncircled(area: Uint8Array, width: number, height: number): void {
  const outside = new Uint8Array(area.length), queue = new Int32Array(area.length);
  let last = 0;
  const reach = (at: number) => {
    if (outside[at] || area[at]! >= MARKED) return;
    outside[at] = 1;
    queue[last] = at;
    last += 1;
  };
  for (let x = 0; x < width; x += 1) { reach(x); reach((height - 1) * width + x); }
  for (let y = 0; y < height; y += 1) { reach(y * width); reach(y * width + width - 1); }
  for (let next = 0; next < last; next += 1) {
    const at = queue[next]!, x = at % width;
    if (x > 0) reach(at - 1);
    if (x < width - 1) reach(at + 1);
    if (at >= width) reach(at - width);
    if (at < area.length - width) reach(at + width);
  }
  for (let at = 0; at < area.length; at += 1) if (!outside[at] && area[at]! < MARKED) area[at] = 255;
}

/**
 * How a mark limits the picture when it is laid in. In a part of a larger photo the thing is marked fully and, more
 * faintly, the place around it where its change may run (`markInPart`).
 */
export function laidInMark({ area }: DirectPictureMark, { share, markPoints }: Pick<DirectPictureRequest, 'share' | 'markPoints'>): LaidInMark {
  if (share === 'whole-photo' || !markPoints) return { area, points: markPoints };
  const strongest = area.reduce((most, value) => Math.max(most, value), 0);
  return { area: area.map(value => (value * 2 < strongest ? 0 : value)), points: true, within: area };
}

/** Reads a mark (its alpha on the photo's grid): what it covers, and where that lies in words Google reads. Null for an empty one. */
export function readDirectPictureMark(rgba: Uint8Array, width: number, height: number): DirectPictureMark | null {
  const box = geminiMaskBox(rgba, width, height);
  if (!box) return null;
  const area = Uint8Array.from({ length: width * height }, (_, at) => rgba[at * 4 + 3]!);
  withEncircled(area, width, height);
  const right = box.x + box.width, bottom = box.y + box.height;
  let strongest = 0, sum = 0, sumX = 0, sumY = 0;
  for (let y = box.y; y < bottom; y += 1) for (let x = box.x; x < right; x += 1) {
    const share = area[y * width + x]!;
    strongest = Math.max(strongest, share); sum += share; sumX += share * x; sumY += share * y;
  }
  // The middle of a curved stroke can lie beside it, so the marked pixel nearest to that middle is named.
  const middleX = sumX / sum, middleY = sumY / sum;
  let pointX = box.x, pointY = box.y, nearest = Infinity;
  for (let y = box.y; y < bottom; y += 1) for (let x = box.x; x < right; x += 1) {
    if (area[y * width + x]! * 2 < strongest) continue;
    const away = (x - middleX) ** 2 + (y - middleY) ** 2;
    if (away < nearest) { nearest = away; pointX = x; pointY = y; }
  }
  const share = (at: number, size: number) => Math.round((at + 0.5) / size * 1000);
  return { area, place: { part: geminiFrameLocation(box, width, height), y: share(pointY, height), x: share(pointX, width) } };
}
