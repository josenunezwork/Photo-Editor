/** Whether a cut lost most of its thing: on a plain ground, what differs from the ground right around the cut is the thing, and a cut that covers little of it is the print on a cover or one part of the product. */
import { regions } from '@/lib/automation/agent/creativePartner/regions/paperOfPhoto';
import { scaled } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';

import { fewer } from './measure';

const EDGE = 200, FRAME = 0.04;
/** So far off the ground, in any channel or in hue alone, and it is no ground and no shadow. */
const OTHER = 34, HUE = 24;
/** A ground of which more than so much of the frame is off is not plain, and tells nothing. */
const UNEVEN = 0.12;
/** Less of its thing than this, and most of it is lost. */
const LEAST = 0.5;

/** The share of its thing that `cover` has, 0 to 1; null where the ground is not plain enough to say. */
export function shareOfThing(photo: Pixels, cover: Uint8Array): number | null {
  const { data, height, width } = scaled(photo, EDGE), count = width * height, rim = Math.max(2, Math.round(Math.max(width, height) * FRAME)), mask = fewer(cover, photo.width, width, height, width / photo.width), isCut = (p: number): boolean => mask[p]! >= 128, all = Array.from(mask.keys()), cut = all.filter(isCut);
  const frame = all.filter((p) => { const x = p % width, y = (p - x) / width; return !isCut(p) && Math.min(x, y, width - 1 - x, height - 1 - y) < rim; });
  if (frame.length < 60) return null;
  // The middle of the frame: light that falls on from one side changes how bright the ground is, and hardly its hue.
  const ground = [0, 1, 2].map((c) => Math.max(8, frame.map((p) => data[p * 4 + c]!).sort((a, b) => a - b)[frame.length >> 1]!));
  const isOff = (p: number): boolean => {
    const by = ground.map((v, c) => data[p * 4 + c]! - v), light = ground.reduce((sum, v, c) => sum + data[p * 4 + c]! / v, 0) / 3, most = Math.max(...by);
    // Darker in the same hue is a shadow.
    return Math.max(...ground.map((v, c) => Math.abs(data[p * 4 + c]! - v * light))) > HUE || most > OTHER || (most < -OTHER && light < 0.45);
  };
  if (frame.filter(isOff).length > frame.length * UNEVEN) return null;
  // Only what hangs together with the cut: another thing beside it is none of it.
  return cut.length ? cut.length / regions((p) => isCut(p) || isOff(p), cut, width, count).reduce((sum, { length }) => sum + length, 0) : null;
}
export const isMostLost = (photo: Pixels, cover: Uint8Array): boolean => (shareOfThing(photo, cover) ?? 1) < LEAST;
