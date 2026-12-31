/** Two faults too faint for an eye at first sight: the old color along the edge of a recolored thing is measured, and a shadow that breaks off on an even ground is shown strengthened. */
import { places } from '@/lib/automation/askChain/places';
import { stepsTo } from '@/lib/automation/askChain/stepsTo';
import type { Box, Pixels } from '@/lib/automation/askChain/types';

import { changedIn, groundOf, isPartlyClear } from './signs';

/** `share` of the edge, and in how many small tiles of it. */
export interface OldAlong { readonly box: Box; readonly share: number; readonly count: number }

/** Beside what was recolored: the part of its edge where the ground still leans to the old color. */
export function oldAlong(before: Pixels, now: Pixels): OldAlong | null {
  const { height, width } = now, changed = changedIn(before, now), out = stepsTo((p) => changed[p] === 1, width, height, 14), deep = stepsTo((p) => changed[p] === 0, width, height, 14), tile = Math.max(24, Math.round(Math.max(width, height) / 50)), w = Math.ceil(width / tile), h = Math.ceil(height / tile), sums = new Float64Array(w * h * 16);
  for (let p = 0; p < out.length; p += 1) {
    const x = p % width, at = (Math.floor((p - x) / width / tile) * w + Math.floor(x / tile)) * 16, part = out[p]! >= 1 && out[p]! <= 3 ? 0 : out[p]! >= 9 && out[p]! <= 13 ? 4 : deep[p]! >= 6 && deep[p]! <= 10 ? 8 : -1;
    if (part < 0) continue;
    for (let c = 0; c < 3; c += 1) { sums[at + part + c]! += now.data[p * 4 + c]!; if (part === 8) sums[at + 12 + c]! += before.data[p * 4 + c]!; }
    sums[at + part + 3]! += 1;
  }
  let all = 0, bad = 0;
  const is = new Uint8Array(width * height);
  for (let t = 0; t < w * h; t += 1) {
    const at = t * 16, n = [sums[at + 3]!, sums[at + 7]!, sums[at + 11]!];
    if (Math.min(...n) < 12) continue;
    const mean = (part: number, by: number): number[] => { const m = [0, 1, 2].map((c) => sums[at + part + c]! / by), light = (m[0]! + m[1]! + m[2]!) / 3; return m.map((one) => one - light); };
    const rim = mean(0, n[0]!), ground = mean(4, n[1]!), fresh = mean(8, n[2]!), old = mean(12, n[2]!), to = old.map((one, c) => one - ground[c]!), long = to.reduce((s, one) => s + one * one, 0), moved = Math.hypot(...old.map((one, c) => one - fresh[c]!));
    if (long < 900 || moved < 30) continue;
    all += 1;
    if (rim.reduce((s, one, c) => s + (one - ground[c]!) * to[c]!, 0) / long < 0.12) continue;
    bad += 1;
    is[Math.min(height - 1, Math.floor(t / w) * tile + (tile >> 1)) * width + Math.min(width - 1, t % w * tile + (tile >> 1))] = 1;
  }
  return bad ? { box: places(is, width, 1)[0]!, share: bad / all, count: bad } : null;
}

/** So far from the ground a shade is drawn black. */
const STRONG = 9;
/** The even ground white, and what lies on it the darker the farther from it: a faint shadow is seen with its edge. */
export function strengthened(of: Pixels, ground: readonly number[]): Pixels {
  const data = new Uint8ClampedArray(of.data.length);
  for (let at = 0; at < data.length; at += 4) { data.fill(255 - Math.min(255, Math.max(...ground.map((one, c) => Math.abs(of.data[at + c]! - one))) * STRONG), at, at + 3); data[at + 3] = 255; }
  return { width: of.width, height: of.height, data };
}
/** The color of a ground that fills a quarter of the picture evenly; null where there is none. */
export function evenGround(of: Pixels): number[] | null {
  if (isPartlyClear(of)) return null;
  const ground = groundOf(of), [red, green, blue] = ground as [number, number, number], { data } = of;
  let even = 0;
  for (let at = 0; at < data.length; at += 4) if (Math.abs(data[at]! - red) <= 1 && Math.abs(data[at + 1]! - green) <= 1 && Math.abs(data[at + 2]! - blue) <= 1) even += 1;
  return even > of.data.length / 16 ? ground : null;
}
