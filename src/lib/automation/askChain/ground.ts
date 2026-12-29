/** Which pixels of a photo a hole may be filled from: the ground it lies on, not the things beside it. */
import { stepsTo } from './maskReport';
import type { Pixels } from './types';

const SOLID = 128, NEAR = 4, FAR = 14;
/** 1: to fill. 2: neither filled nor copied from. 0: ground. */
export type Roles = Uint8Array;

/** Which separate patch of `cover` each pixel belongs to, from 1; 0 for none. */
export function patches(cover: Uint8Array, width: number): { readonly at: Uint32Array; readonly count: number } {
  const at = new Uint32Array(cover.length);
  let count = 0;
  for (let start = 0; start < cover.length; start += 1) {
    if (at[start] || cover[start]! < SOLID) continue;
    const front = [start];
    count += 1;
    at[start] = count;
    while (front.length) { const p = front.pop()!, x = p % width; for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < cover.length && !at[q] && cover[q]! >= SOLID) { at[q] = count; front.push(q); } }
  }
  return { at, count };
}

/** How much the ground next to a hole changes from pixel to pixel: a wall or a studio ground under 2, wood and cloth 4 and more. */
export function roughness({ data, height, width }: Pixels, roles: Roles): number {
  const far = stepsTo((p) => roles[p] === 1, width, height, 40), light = (p: number): number => data[p * 4]! * 0.3 + data[p * 4 + 1]! * 0.59 + data[p * 4 + 2]! * 0.11;
  let sum = 0, count = 0;
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) { const p = y * width + x; if (roles[p] || far[p]! < 5 || far[p]! >= 40) continue; sum += Math.abs(4 * light(p) - light(p - 1) - light(p + 1) - light(p - width) - light(p + width)); count += 1; }
  return count ? sum / count : 0;
}

/** Whether a thing that is not itself what goes reaches to the edge of a hole or into it. */
export function touchesOther(hole: Uint8Array, stands: Uint8Array, width: number): boolean {
  const { at, count } = patches(stands, width), all = new Uint32Array(count + 1), inside = new Uint32Array(count + 1), near = new Uint32Array(count + 1), far = stepsTo((p) => hole[p] === 1, width, hole.length / width, NEAR + 1);
  at.forEach((n, p) => { if (!n) return; all[n]! += 1; if (hole[p]) inside[n]! += 1; if (far[p]! <= NEAR) near[n]! += 1; });
  return all.some((size, n) => n > 0 && inside[n]! < size / 2 && near[n]! > 40);
}

/**
 * `stands`: what stands out around the hole. A patch of it that lies mostly outside of the hole is another thing: nothing is
 * copied from it, and the hole does not eat into it, except where `own` says that this is the thing to go. When most of the
 * ground around the hole is such a thing, the hole lies ON it (a crumb on a plate): then only that thing is copied from.
 */
export function rolesFor(hole: Uint8Array, own: Uint8Array, stands: Uint8Array, width: number): Roles {
  const height = hole.length / width, { at, count } = patches(stands, width), all = new Uint32Array(count + 1), inside = new Uint32Array(count + 1), roles = new Uint8Array(hole.length);
  at.forEach((n, p) => { if (n) { all[n]! += 1; if (hole[p]) inside[n]! += 1; } });
  const isOther = (p: number): boolean => at[p]! > 0 && inside[at[p]!]! < all[at[p]!]! / 2, far = stepsTo((p) => hole[p] === 1, width, height, FAR + 1);
  let ring = 0, on = 0;
  for (let p = 0; p < hole.length; p += 1) if (far[p]! >= NEAR && far[p]! <= FAR) { ring += 1; if (isOther(p)) on += 1; }
  const liesOn = on > ring * 0.6, other = stepsTo(isOther, width, height, 4);
  for (let p = 0; p < hole.length; p += 1) {
    if (liesOn) roles[p] = hole[p] ? 1 : isOther(p) ? 0 : 2;
    // Three pixels more: the edge of a thing is mixed with it.
    else roles[p] = hole[p] && (own[p] || !isOther(p)) ? 1 : other[p]! <= 3 ? 2 : 0;
  }
  return roles;
}
