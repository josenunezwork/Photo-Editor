/**
 * What the photo's own colors say about a mark. Dust is gray and ends sharply. A lamp or a star fades out round a small
 * bright core, a petal or a printed dot has a color of its own, and a freckle takes the blue out of the skin first.
 */
import type { SpeckImage } from './findSpecks';
import { LEVEL, type Mark } from './mark';

export interface MarkLook {
  /** 0 for a mark that ends sharply, 1 for a point of light that fades out round its core, 0.5 where it is too faint to tell. */
  readonly glow: number;
  /** Width of the core, the pixels at least half as strong as the strongest, in working pixels. */
  readonly across: number;
  /** A clean round core: a rivet, a lens, a printed dot. */
  readonly disc: boolean;
  /** It has a color of its own. */
  readonly colored: boolean;
  /** Skin, darkened the way skin darkens. */
  readonly freckle: boolean;
}

/** Blue and red against green: what is left of a color without its brightness. */
const hue = ([r, g, b]: readonly number[]) => [b! - g!, r! - g!] as const;

/** How far `own` lies from every mix of `on` with gray. Gray dust can wash a color out, not turn it or add to it. */
function ownColor(own: readonly number[], on: readonly number[]): number {
  const [u, v] = hue(own), [s, t] = hue(on), along = Math.max(0, Math.min(1.1, (u * s + v * t) / Math.max(1, s * s + t * t)));
  return Math.hypot(u - along * s, v - along * t);
}

export function lookAt(mark: Mark, image: SpeckImage, shrink: number, diff: Int16Array, w: number, h: number): MarkLook {
  const half = (mark.peak * LEVEL) / 2, step = Math.ceil(Math.min(2 * mark.halfWidth, 2 * mark.thickness)) + 3;
  const core = [0, 0, 0], ring = [0, 0, 0];
  let n = 0, around = 0, sx = 0, sy = 0, xx = 0, xy = 0, yy = 0;
  const add = (sum: number[], x: number, y: number) => {
    const at = (y * shrink * image.width + x * shrink) * 4;
    for (let c = 0; c < 3; c += 1) sum[c] = sum[c]! + image.data[at + c]!;
  };
  for (const p of mark.pixels) {
    if (Math.abs(diff[p]!) < half) continue;
    const x = p % w, y = (p - x) / w;
    n += 1; sx += x; sy += y; xx += x * x; xy += x * y; yy += y * y;
    add(core, x, y);
    for (const [u, v] of [[x - step, y], [x + step, y], [x, y - step], [x, y + step]] as const) {
      if (u < 0 || v < 0 || u >= w || v >= h || Math.abs(diff[v * w + u]!) > half / 2) continue;
      around += 1;
      add(ring, u, v);
    }
  }
  const own = core.map((sum) => sum / n), on = ring.map((sum) => sum / Math.max(1, around));
  xx = xx / n - (sx / n) ** 2 + 1 / 12; yy = yy / n - (sy / n) ** 2 + 1 / 12; xy = xy / n - (sx / n) * (sy / n);
  const area = Math.sqrt(Math.max(1e-6, xx * yy - xy * xy)), middle = (xx + yy) / 2, lean = Math.hypot((xx - yy) / 2, xy);
  const across = 2 * Math.sqrt(n / Math.PI);
  // A point of light fades evenly in all directions, so the pixels above any height grow with the logarithm of that height.
  const steps = Math.log2(Math.max(2, mark.peak / mark.floor)) - 1;
  const lost = on.map((value, c) => Math.log(Math.max(1, value) / Math.max(1, own[c]!)));
  // Wood and leather are more colorful than skin.
  const skin = on[0]! > on[1]! && on[1]! > on[2]! && on[2]! < 0.84 * on[0]! && on[2]! > 0.5 * on[0]!;
  return {
    glow: steps < 1.5 ? 0.5 : Math.min(1, (mark.pixels.length / n - 1) / steps),
    across,
    disc: across >= 5 && n / (4 * Math.PI * area) > 0.975 && Math.sqrt(Math.max(0, middle - lean) / (middle + lean)) > 0.88,
    colored: around > 0 && ownColor(own, on) > 21,
    freckle: around > 0 && mark.dark && skin && lost[0]! < 0.55 * lost[2]!,
  };
}
