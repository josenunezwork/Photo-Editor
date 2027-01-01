/**
 * What shows in a closed opening of a cut: the ground behind the thing, or a pale face of the thing itself that was taken for it, as the middle of a plate with a dark rim,
 * the floor of a tray, a mirror. Right across the rim the ground's own light goes on, and the shadow of the rim falls on it on the one side inside and on the other side outside:
 * the inside is as often lighter as it is darker. On a face the rim throws none, so its inside is lighter only; or its light or its hue is another one.
 * Where rim and shadow hide that, as at a tray in the ground's own color or a frame that lies flat, the photo does not tell.
 */
import type { Pixels, Size } from '@/lib/automation/askChain/types';
import { depthOf, lookAt, middle, smoothGround, type Box as Cells } from '@/lib/selection/groundAround';

import { boxIn, eachRun, outsideOf, partsOf, pixelsIn, runsOf, type RunParts, type Runs } from './runs';

export interface Opening {
  /** `either`: the photo does not tell. `unread`: too little of its rim has the ground right behind it. */
  readonly shows: 'ground' | 'face' | 'either' | 'unread';
  /** Its pixels in the copy. */
  readonly cells: readonly number[];
}

/** A smaller opening, as a share of the thing with all that it holds, is not asked about; from the second share on it may be a middle that lies deep in its rim or has a hue of its own, which the many small openings of a bicycle or a stool seem to have, too; and from the third on it is told where nobody can tell. */
const LEAST = 0.02, MIDDLE = 0.25, MOST_OF_IT = 0.5;
/** So much of its line must have the ground right behind a rim: a handle has the mug on one side. */
const ROUND = 0.7;
/** How far from the rim the light is read on both sides, from and to, and the least of both in pixels: close to it, and beyond most of its shadow. All but the last in shares of the thing's long side. */
const NEAR = { from: 0.012, to: 0.024, least: 4, wide: 4 }, FAR = { from: 0.09, to: 0.12, least: 12, wide: 8 };
/** The widest rim; how far off the rim the ground is read; and the room round the thing in which it is. */
const RIM = 0.3, OFF = 0.02, ROOM = 0.5;
/** So many places of its line are read, and of its inside; and on so much of the line there has to be room to read both sides, or nothing is said by it. */
const PLACES = 240, INNER = 4000, READ = 0.4;
/** Of 255: no more than this is covered where the ground is read. */
const CLEAR = 6;
/** From this difference in light on two places are not alike, in Lab, and from so many times what the ground itself differs by; up to the last a ground is plain. */
const OTHER = 0.7, TIMES = 1.2, PLAIN = 0.7;
/** A face: by so much of its line it is more often lighter than the ground beside the rim than darker, close to it or beyond the shadow; a small one nearly all round. Or it lies so deep in its rim that this takes light from it: then it is lighter beyond the shadow on so much of its line, in its middle and in its lighter quarter. */
const ONE_SIDED = 0.4, ONE_SIDED_SMALL = 0.8, LIGHTER_FAR = 0.38, IN_THE_MIDDLE = 0.25, IN_ITS_LIGHT = 1.1;
/** Or its hue is another one than the ground's, so far off in Lab. That counts only where the ground's light goes on: a rim that shades the ground throws its own color on it, too. */
const HUE = 1.2;
/** The ground: on so much of the line its light goes on right behind the rim, or beyond the shadow. */
const GOES_ON = 0.5, GOES_ON_FAR = 0.7;

/** The shares of its line with the ground right behind a rim, and there with more light inside, with less, and with the same. */
interface Shares { readonly up: number; readonly down: number; readonly same: number }
export interface Light { readonly round: number; /** What the ground differs by in itself, in Lab. */ readonly spread: number; readonly near: Shares | null; readonly far: Shares | null; /** How much lighter than the ground that is drawn on into it, in the middle and in its lighter quarter. */ readonly middle: number; readonly upper: number; readonly hue: number; /** Of the thing with all that it holds. */ readonly share: number }

/** `cover` is as large as `photo`, a copy of at most about a thousand pixels. */
export const openingsOf = (photo: Pixels, cover: Uint8Array): readonly Opening[] => lightIn(photo, cover).map(({ cells, light }) => ({ cells, shows: shownBy(light) }));

function shownBy(light: Light): Opening['shows'] {
  const { far, hue, middle: inside, near, round, share, spread, upper } = light, by = Math.max(1, spread / PLAIN);
  if (round < ROUND || !near) return 'unread';
  if (near.up - near.down >= (share < MIDDLE ? ONE_SIDED_SMALL : ONE_SIDED)) return 'face';
  if (share < MIDDLE) return 'ground';
  if (near.same >= GOES_ON || (far && far.same >= GOES_ON_FAR)) return hue >= HUE * by ? 'face' : 'ground';
  if (far && (far.up - far.down >= ONE_SIDED || (far.up >= LIGHTER_FAR && inside >= IN_THE_MIDDLE * by && upper >= IN_ITS_LIGHT * by))) return 'face';
  return share < MOST_OF_IT ? 'ground' : 'either';
}

type Beside = readonly [light: number, a: number, b: number];
/** Whether a cut has an opening that is large enough to be asked about. */
export const hasOpening = (cover: Uint8Array, { height, width }: Size): boolean => largeIn(runsOf(cover, width, height, 128)).large.length > 0;
/** All that is open in a cut and shut in by it, however small. */
export function shutIn(cover: Uint8Array, { height, width }: Size): Uint8Array {
  const { ids, parts, under } = largeIn(runsOf(cover, width, height, 128)), out = new Uint8Array(cover.length);
  eachRun(under, (from, end, run) => { if (!parts[ids[run]! - 1]!.touchesFrame) out.fill(1, from, end); });
  return out;
}
function largeIn(thing: Runs): { readonly under: Runs; readonly ids: Int32Array; readonly parts: RunParts['parts']; readonly large: RunParts['parts']; /** The thing with all that it holds, in pixels. */ readonly whole: number } {
  const under = outsideOf(thing), { ids, parts } = partsOf(under, 0), whole = thing.width * thing.height - parts.reduce((sum, { pixels, touchesFrame }) => sum + (touchesFrame ? pixels : 0), 0);
  return { under, ids, parts, whole, large: parts.filter(({ pixels, touchesFrame }) => !touchesFrame && pixels >= whole * LEAST) };
}

/** The light in each larger closed opening beside that of the ground across its rim. */
export function lightIn(photo: Pixels, cover: Uint8Array): readonly { readonly cells: readonly number[]; readonly light: Light }[] {
  const { height: h, width: w } = photo, thing = runsOf(cover, w, h, 128), box = boxIn(thing), { ids, large, parts, under, whole } = largeIn(thing);
  if (!box || !large.length || pixelsIn(thing) < 400) return [];
  // 0 is the thing, 1 the ground all round it, and from 2 on its openings.
  const label = new Uint16Array(w * h), nth = new Map(large.map(({ id }, n) => [id, n + 2] as const));
  eachRun(under, (from, end, run) => { const id = ids[run]!; label.fill(parts[id - 1]!.touchesFrame ? 1 : nth.get(id) ?? 0xffff, from, end); });
  const long = Math.max(box.right - box.left, box.bottom - box.top), room = long * ROOM, wide: Cells = { x0: Math.max(0, Math.floor(box.left - room)), y0: Math.max(0, Math.floor(box.top - room)), x1: Math.min(w, Math.ceil(box.right + room)), y1: Math.min(h, Math.ceil(box.bottom + room)) };
  const look = lookAt(photo, new Uint8Array(w * h), 1, w, h, wide), off = depthOf(Uint8Array.from(label, (one) => Number(one === 1)), w, h), ground = smoothGround(look, (p) => label[p] === 1 && off[p]! > long * OFF && cover[p]! < CLEAR, wide);
  if (!ground) return [];
  const lightAt = (p: number): number => look.lab[p * 3]! - ground.at(p, 0), other = Math.max(OTHER, ground.spread * TIMES);
  return large.map(({ id, pixels }) => {
    const n = nth.get(id)!, cells: number[] = [], line: number[] = [], near: Beside[] = [], far: Beside[] = [];
    eachRun(under, (from, end, run) => { if (ids[run] === id) for (let p = from; p < end; p += 1) { cells.push(p); if (label[p - 1] !== n || label[p + 1] !== n || label[p - w] !== n || label[p + w] !== n) line.push(p); } });
    const every = Math.max(1, line.length / PLACES);
    let asked = 0, rimmed = 0;
    for (let k = 0; k < line.length; k += every) {
      const p = line[Math.floor(k)]!, x = p % w, y = (p - x) / w, out = outward(x, y, n);
      const across = out && acrossRim(x, y, out, n);
      // What is open again behind it is no rim but a piece that lies in the opening, as the hand of a clock.
      if (!out || across === 'again') continue;
      asked += 1;
      if (across === null) continue;
      rimmed += 1;
      const close = beside(x, y, out, across, n, NEAR), beyond = beside(x, y, out, across, n, FAR);
      if (close) near.push(close);
      if (beyond) far.push(beyond);
    }
    const deep = depthOf(Uint8Array.from(label, (one) => Number(one === n)), w, h), least = Math.min(long * 0.03, cells.reduce((most, p) => Math.max(most, deep[p]!), 0) * 0.4), all = cells.filter((p) => deep[p]! > least), inner = all.filter((_, k) => k % Math.ceil(all.length / INNER) === 0), lights = Float32Array.from(inner, lightAt).sort(), at = (share: number): number => lights[Math.floor(lights.length * share)] ?? 0;
    return { cells, light: { round: asked ? rimmed / asked : 0, spread: ground.spread, near: sharesOf(near, other, asked * READ), far: sharesOf(far, other, asked * READ), middle: at(0.5), upper: at(0.75), hue: Math.hypot(...([1, 2] as const).map((c) => middle(Float32Array.from(far, (one) => one[c])))), share: pixels / whole } };
  });

  /** The way out of the opening: away from the middle of what of it lies round this place of its line. */
  function outward(x: number, y: number, n: number): readonly [number, number] | null {
    const by = Math.max(4, Math.round(long * 0.02));
    let dx = 0, dy = 0;
    for (let v = Math.max(0, y - by); v <= Math.min(h - 1, y + by); v += 1) for (let u = Math.max(0, x - by); u <= Math.min(w - 1, x + by); u += 1) if (label[v * w + u] === n) { dx -= u - x; dy -= v - y; }
    const far = Math.hypot(dx, dy);
    return far > 0 ? [dx / far, dy / far] : null;
  }
  /** How many steps it takes to come out of the rim on its other side; null where the photo ends or the thing goes on. */
  function acrossRim(x: number, y: number, [dx, dy]: readonly [number, number], n: number): number | 'again' | null {
    for (let t = 1, isIn = false; t < long * RIM; t += 1) {
      const u = Math.round(x + dx * t), v = Math.round(y + dy * t);
      if (u < 0 || v < 0 || u >= w || v >= h) return null;
      const is = label[v * w + u]!;
      isIn ||= is === 0;
      if (isIn && is === 1) return t;
      if (isIn && is === n) return 'again';
    }
    return null;
  }
  /** How much lighter it is inside than right across the rim, and how far its two colors lie off those of the ground there in the same shade; null where there is no room to read it. */
  function beside(x: number, y: number, [dx, dy]: readonly [number, number], across: number, n: number, { from, least, to, wide: band }: typeof NEAR): Beside | null {
    const begin = Math.max(least, long * from), end = Math.max(least + band, long * to);
    const mine = [0, 0, 0], its = [0, 0, 0];
    let light = 0, many = 0;
    for (let d = begin; d < end; d += 1) {
      const inside = placeAt(x - dx * d, y - dy * d), outside = placeAt(x + dx * (across + d), y + dy * (across + d));
      if (label[inside] !== n || label[outside] !== 1 || cover[outside]! >= CLEAR) return null;
      light += lightAt(inside) - lightAt(outside); many += 1;
      for (let c = 0; c < 3; c += 1) { mine[c]! += look.lab[inside * 3 + c]!; its[c]! += look.lab[outside * 3 + c]!; }
    }
    // In a shade the two colors shrink with the light.
    const shade = (mine[0]! / many + 16) / (its[0]! / many + 16);
    return [light / many, (mine[1]! - its[1]! * shade) / many, (mine[2]! - its[2]! * shade) / many];
  }
  function placeAt(x: number, y: number): number { const u = Math.round(x), v = Math.round(y); return u < 0 || v < 0 || u >= w || v >= h ? -1 : v * w + u; }
}
const sharesOf = (all: readonly Beside[], other: number, least: number): Shares | null => { const of = (holds: (light: number) => boolean): number => all.filter(([light]) => holds(light)).length / all.length; return all.length && all.length >= least ? { up: of((one) => one > other), down: of((one) => one < -other), same: of((one) => Math.abs(one) <= other) } : null; };
