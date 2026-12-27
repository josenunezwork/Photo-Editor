/**
 * Noise and sharpness for `tune.ts`: a piece of a good photo gets a camera's grain, a wrong focus or a shaken hand
 * (`detailDamage.ts`), the app's own kernels mend it at full size, and `detailMeasure.ts` compares with the piece as it was.
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { isGrainyPhoto, measurePhotoNoise } from '@/lib/photoNoise';
import type { PhotoBlur } from '@/lib/photoBlurShape';
import { photoDeblur } from '@/lib/pixelOps/photoDeblur';
import { photoDenoise } from '@/lib/pixelOps/photoDenoise';
import { complaint } from './detailBar';
import type { Damage, Kind } from './detailCases';
import { damagePixels, type Pixels } from './detailDamage';
import { compare, know, type Known, type Reading } from './detailMeasure';
import type { Area, Knob, Part } from './tuneKnobs';
import { chance } from './tuneSearch';

declare const KEPT: Map<string, unknown>;
const FILM = process.env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');
/** The last part is the counted half of `detail.ts`; the first two share its work half. */
const PHOTOS: Readonly<Record<Part, readonly string[]>> = {
  search: ['alpine-lake', 'bath-bottle', 'cat-bowl', 'cat-cushion', 'clay-mug', 'green-sofa', 'cat-sneaker', 'portrait-curls', 'linen-lamp', 'skin/woman-dark-skin', 'desk-lamp2', 'dark-headphones'],
  choose: ['brunch', 'coral-shoe', 'desk-lamp', 'mug-spoon', 'ribbed-vase', 'cat-vase', 'green-mug', 'portrait-day'],
  closed: ['beach-dog', 'box-sneakers', 'candle-fur', 'cat-basket', 'cat-candle', 'cat-lamp', 'cat-mug', 'city-rain', 'floor-backpack', 'skin/freckles-fair-skin', 'knit-sneaker', 'skin/man-dark-skin', 'navy-backpack', 'seaside-1960s', 'steel-bottle'],
};
const EDGE = 224;

function photo(name: string): Pixels {
  const had = KEPT.get(name) as Pixels | undefined;
  if (had) return had;
  const file = join(FILM, `${name}.jpg`);
  if (!existsSync(file)) throw new Error(`The photo ${name} is missing.`);
  const { width, height, data } = jpeg.decode(readFileSync(file), { useTArray: true, maxMemoryUsageInMB: 2048 }), kept = { width, height, data: new Uint8ClampedArray(data) };
  KEPT.set(name, kept);
  return kept;
}
function piece({ width, data }: Pixels, left: number, top: number): Pixels {
  const out = new Uint8ClampedArray(EDGE * EDGE * 4);
  for (let y = 0; y < EDGE; y += 1) out.set(data.subarray(((top + y) * width + left) * 4, ((top + y) * width + left + EDGE) * 4), y * EDGE * 4);
  return { width: EDGE, height: EDGE, data: out };
}

type Fault = readonly [kind: Kind, damage: (next: () => number) => Damage];
const between = (next: () => number, from: number, to: number) => from + (to - from) * next();
const smear = (next: () => number, from: number, to: number): Damage => ({ smear: { length: between(next, from, to), degrees: Math.floor(between(next, 0, 180)) } });
const FAULTS: readonly Fault[] = [
  ['grain', next => ({ grain: between(next, 0.3, 0.6) })], ['soft, a little', next => ({ disk: between(next, 1, 2) })], ['grain, a lot', next => ({ grain: between(next, 0.75, 1.1) })],
  ['grain', next => ({ grain: between(next, 0.2, 0.7) })], ['moved, a little', next => smear(next, 3, 7)], ['nothing wrong, less noise', () => ({})],
  ['grain, a lot', next => ({ grain: between(next, 0.75, 1.1) })], ['soft, a little', next => ({ disk: between(next, 1, 2) })],
];

interface Ready { readonly kind: Kind; readonly damaged: Pixels; readonly known: Known; readonly before: Reading; readonly blur: PhotoBlur | null }
function prepare(part: Part, index: number): Ready {
  const next = chance(index * 6361 + { search: 11, choose: 700_001, closed: 990_001 }[part]);
  next();
  const names = PHOTOS[part], [kind, damageOf] = FAULTS[index % FAULTS.length]!, whole = photo(names[Math.floor(next() * names.length)]!), damage = damageOf(next);
  // Of a few places the liveliest: a bare wall says little about cloth.
  let best: { known: Known; worth: number; was: Pixels } | null = null;
  for (let i = 0; i < 4; i += 1) {
    const was = piece(whole, Math.floor(next() * (whole.width - EDGE)), Math.floor(next() * (whole.height - EDGE))), known = know(was), counts = [0, 0, 0, 0, 0];
    for (const at of known.place) counts[at]! += 1;
    const worth = Math.min(counts[1]!, 12_000) + Math.min(counts[2]!, 17_000) + 4 * Math.min(counts[3]!, 4000);
    if (!best || worth > best.worth) best = { known, worth, was };
  }
  const damaged = damagePixels(best!.was, damage, index * 31 + 7), wrong = between(next, 0.92, 1.12);
  const blur: PhotoBlur | null = damage.disk ? { kind: 'disk', radius: damage.disk * wrong } : damage.smear ? { kind: 'smear', length: damage.smear.length * wrong, degrees: damage.smear.degrees } : null;
  return { kind, damaged, known: best!.known, before: compare(best!.known, damaged), blur };
}

/** What Ask does about noise, and about a blur it has read (`creativePartnerGeometryAndDenoise.ts`). */
function mend({ damaged, blur }: Ready): Pixels {
  if (blur) return photoDeblur(damaged, { blur, amount: 1 });
  return photoDenoise(damaged, { ...(isGrainyPhoto(measurePhotoNoise(damaged)) ? { patchRadius: 4, searchRadius: 7 } : { patchRadius: 2, searchRadius: 5 }), strength: 1 });
}
/** How near each complaint of `detailBar.ts` is, as shares of its bar, and how far the result is from the piece as it was. */
function strain(kind: Kind, before: Reading, now: Reading): number {
  const least = Math.min(kind.startsWith('nothing') ? 0.9 : 0.6, before.texture * 0.85), over = (value: number, from: number, bar: number) => Math.max(0, value - from) / (bar - from);
  const shares = [over(now.edges, 1, 1.3), over(now.texture, 1, 1.4), now.halo / 5, over(1 - now.texture, 0, 1 - least), now.color / (before.color + 1.5), now.apart / (kind.startsWith('nothing') ? 5 : before.apart * 1.03),
    ...(/grain/u.test(kind) ? [now.specks / 20, now.grain / 1.8, now.blotches / 1.9] : []), ...(/soft|moved/u.test(kind) ? [over(1 - now.edges, 0, 0.55), now.grain / 3] : [])];
  return shares.reduce((sum, share) => sum + share ** 6, 0) ** (1 / 6);
}

const knobsIn = (file: string, rows: readonly (readonly [name: string, at: string, from: number, to: number, tens?: 'tens'])[]): Knob[] =>
  rows.map(([name, at, from, to, tens]) => ({ name, file, at, from, to, tens: !!tens }));
const KNOBS: readonly Knob[] = [
  ...knobsIn('src/lib/pixelOps/photoDenoise.ts', [
    ['tone.reach', 'const LUMA_REACH = #', 0.1, 4, 'tens'], ['color.reach', 'const CHROMA_REACH = #', 1, 40, 'tens'], ['color.reachAgain', 'const CHROMA_AGAIN_REACH = #', 0.3, 20, 'tens'],
    ['tone.heedsColor', 'const LUMA_CROSS = #', 0, 1.5], ['color.heedsTone', 'const CHROMA_CROSS = #', 0, 1.5], ['color.heedsToneAgain', 'const CHROMA_AGAIN_CROSS = #', 0, 1.5],
  ]),
  ...knobsIn('src/lib/photoNoise.ts', [
    ['noise.flattest', 'const FLAT_QUANTILE = #', 0.01, 0.3, 'tens'], ['noise.share', 'const FLAT_QUANTILE_SHARE = #', 0.4, 1.2], ['noise.headroom', 'const KNOT_HEADROOM = #', 1, 5],
    ['noise.dark', 'NOISE_KNOTS - 1) + 0.05) ** #;', -1.4, 0], ['noise.grainy', 'const GRAINY = # ** 2', 5, 25],
  ]),
  ...knobsIn('src/lib/pixelOps/photoDeblur.ts', [
    ['blur.black', 'const BLACK = #', 0.0005, 0.03, 'tens'], ['blur.leastNoise', 'const LEAST_NOISE = #', 0.2, 2, 'tens'], ['blur.sure', 'const SURE = #', 0.5, 6, 'tens'],
    ['blur.rounds', 'Math.min(32, # + 2.9', 1, 14], ['blur.roundsByRadius', 'Math.min(32, 4 + # * blur.radius', 0.5, 8], ['blur.roundsSmear', 'Math.min(24, # + 1.4', 1, 14], ['blur.roundsByLength', 'Math.min(24, 4 + # * blur.length', 0.2, 4],
  ]),
];

const area: Area<Ready> = {
  name: 'noise and sharpness', knobs: KNOBS, counts: { search: 96, choose: 64, closed: 160 }, prepare,
  score(ready) {
    const now = compare(ready.known, mend(ready)), near = strain(ready.kind, ready.before, now);
    return { kind: ready.kind, why: complaint(ready.kind, ready.before, now), score: 0.5 / (1 + Math.exp((near - 1) / 0.15)) + 0.5 / (1 + near * near) };
  },
};
export default area;
