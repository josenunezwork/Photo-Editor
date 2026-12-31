/**
 * Whether a thing stands on one kind of ground: then what lies behind it is more of the same, and a filling can tell it. A wall and a floor, a cloth, a
 * plate or a box beside it are several, and what is hidden there nobody knows.
 */
import { Mask, maskOf } from './maskOf';
import type { Picture } from './pictures';

/** So far around it, and in fields of that size, in shares of its long side; its own rim is left out. */
const AROUND = 0.25, FIELD = 1 / 16, RIM = 0.02;
/** Nine fields of ten are no farther from the middle one, as logarithms: in light, for stains and the shadow of the thing are of one ground, and in color. */
const MOST = 0.9, LIGHT = 0.45, TINT = 0.125;

const at = (all: readonly number[], share: number): number => [...all].sort((one, other) => one - other)[Math.min(all.length - 1, Math.floor(all.length * share))] ?? 0;

export function isOneGround(photo: Picture, thing: Mask | Picture): boolean {
  const mask = thing instanceof Mask ? thing : maskOf(photo, thing), { box } = mask, long = Math.max(box.right - box.left, box.bottom - box.top), field = Math.max(4, Math.round(long * FIELD)), step = Math.max(1, field >> 4), room = long * AROUND, own = mask.grow(Math.max(1, Math.round(long * RIM))).data, right = Math.min(photo.width, box.right + room), bottom = Math.min(photo.height, box.bottom + room), fields: (readonly [number, number, number])[] = [];
  for (let y = Math.max(0, Math.round(box.top - room)); y + field <= bottom; y += field) for (let x = Math.max(0, Math.round(box.left - room)); x + field <= right; x += field) {
    let r = 0, g = 0, b = 0, many = 0, all = 0;
    for (let v = 0; v < field; v += step) for (let u = 0; u < field; u += step) { const p = (y + v) * photo.width + x + u; all += 1; if (own[p]) continue; many += 1; r += Math.log(photo.data[p * 4]! + 4); g += Math.log(photo.data[p * 4 + 1]! + 4); b += Math.log(photo.data[p * 4 + 2]! + 4); }
    if (many > all / 2) fields.push([r / many, g / many, b / many]);
  }
  if (fields.length < 12) return false;
  const [r, g, b] = [0, 1, 2].map((c) => at(fields.map((one) => one[c]!), 0.5)) as [number, number, number];
  return at(fields.map((one) => Math.abs(one[0] + one[1] + one[2] - r - g - b) / 3), MOST) <= LIGHT && at(fields.map((one) => Math.hypot(one[0] - one[1] - r + g, one[2] - one[1] - b + g)), MOST) <= TINT;
}
