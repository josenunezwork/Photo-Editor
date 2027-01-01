/** Code holds every result against its photo and against the others of its group, for nothing: what stands out is looked at large, everything else once on a sheet. */
import { cut, scaled, sized } from '@/lib/automation/askChain/picture';
import { luma } from '@/lib/automation/askSet/measure';
import { stepsTo } from '@/lib/automation/askChain/stepsTo';
import { oldGroundIn } from '@/lib/automation/askSet/oldGround';
import { rimColor } from '@/lib/automation/askSet/unlike';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { asSeen } from '@/lib/pixelOps/asSeen';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { squaresAlike } from '@/lib/pixelOps/squaresAlike';

const EDGE = 640, SOLID = 230;
/** So far off, of 255, the middle of a thing has another color or light than in its photo. */
const TURNED = 14;
/** The share of the picture, within the thing, that is something else now: a bite, or a part that was painted over. */
const LOST = 0.0009;
/** Less than this of the fine detail that its photo has inside the thing: it was made soft. */
const SOFTER = 0.62;
/** Where the color was to change, a darker one has fainter detail and is as sharp. It is soft when its detail is less fine than this share of the photo's, and when of the photo's own finest less is left than that share of what is left of the larger: a JPEG takes some of the finest as well. Of fewer cells nothing is said. */
const WIPED = 0.3, LEFT_OF = 0.5, TELLS = 100, /** With less in common than this nothing is left at all. */ TRACED = 0.05, /** And with more, square by square, the photo still shows there. */ SHOWS = 0.2;
/** A change that is seen, of 255. */
const VISIBLE = 8;
/** No more than this from the ground, of 255, is near it; and so much of what lies beside a bite may be: the shades of a new color run on into the ground's. */
const LIKE_GROUND = 24, RUNS_ON = 0.6;
/** Squares with more light and dark than this have folds or grain to lose, and where one piece of a thing as large as this share of it lost them it was painted over, or is gone. */
const WORTH = 150, WIPED_PART = 0.03;
/** Darker than the ground by this, right under and beside the thing: a shadow that is seen. */
const SHADE = 0.035;
/** So far off, of 255, a place that the wish does not name was changed. */
const BESIDE = 26;
/** So much of a rim around the thing, a few pixels wide, that is still like the photo and not like the new ground. */
const LEFT = 0.1;
/** The new ground of one is off from the usual one by so much. */
const OFF = 4;

export interface Held {
  readonly name: string;
  /** In plain words, the worst first; empty where nothing stands out. */
  readonly faults: readonly { readonly why: string; /** Where, in shares of the picture; null when it is all of it. */ readonly at: Box | null }[];
  readonly ground: readonly number[] | null;
  /** How dark its shadow is, 0 to 1; null where there is no new ground. */
  readonly shade: number | null;
}
/** Where most of what is marked lies, with some room, in shares of the picture. */
function placeOf(marked: Uint8Array, { height, width }: Size): Box | null {
  // The fullest square of a grid, so that a few far crumbs do not make the place as large as the picture.
  const SIDE = 12, counts = new Uint32Array(SIDE * SIDE);
  for (let p = 0; p < marked.length; p += 1) if (marked[p]) counts[Math.floor(Math.floor(p / width) * SIDE / height) * SIDE + Math.floor((p % width) * SIDE / width)]! += 1;
  const best = counts.indexOf(Math.max(...counts));
  if (!counts[best]) return null;
  const x = best % SIDE, y = Math.floor(best / SIDE);
  return { left: Math.max(0, (x - 1) / SIDE), top: Math.max(0, (y - 1) / SIDE), right: Math.min(1, (x + 2) / SIDE), bottom: Math.min(1, (y + 2) / SIDE) };
}

/** So many cells from the edge inward, and at least so many of them free. */
const BORDER = 24, FREE = 200;
/** The color around the edge of a picture where the thing does not reach it; null where it is not the same nearly everywhere. */
function groundBeside({ data, height, width }: Pixels, cover: Uint8Array): readonly number[] | null {
  const free = [...cover.keys()].filter((p) => { const x = p % width, y = (p - x) / width; return cover[p] === 0 && (x < BORDER || y < BORDER || x >= width - BORDER || y >= height - BORDER); });
  if (free.length < FREE) return null;
  const color = [0, 1, 2].map((c) => free.map((p) => data[p * 4 + c]!).sort((x, y) => x - y)[free.length >> 1]!);
  return free.filter((p) => color.every((v, c) => Math.abs(data[p * 4 + c]! - v) <= 12)).length >= free.length * 0.85 ? color : null;
}

/** `coverOf`: the mask that the result was made with, in the size it is asked for: one found ahead may still hold a stand. `isMoved`: the wish moves or sizes the thing, so that places are not the same. `keepsColor`: the wish changes nothing on the thing itself. `keepsRest`: it changes nothing beside the thing. */
export function heldAgainst(name: string, given: Pixels, made: Pixels, coverOf: ((size: Size) => Uint8Array) | null, { hasNewGround = true, isMoved = false, keepsColor = true, keepsRest = false } = {}): Held {
  const photo = asSeen(given), result = asSeen(made), faults: { why: string; at: Box | null }[] = [], ground = rimColor(scaled(result, EDGE));
  if (!isMoved && Math.abs(Math.log((photo.width * result.height) / (photo.height * result.width))) > 0.01) faults.push({ why: 'another shape than its photo', at: null });
  else if (!isMoved && Math.max(result.width, result.height) < Math.max(photo.width, photo.height) * 0.98) faults.push({ why: 'smaller than its photo', at: null });
  if (hasNewGround && !ground) faults.push({ why: 'its ground is not one even color', at: null });
  if (isMoved || !coverOf) return { name, faults, ground, shade: null };
  const before = scaled(photo, EDGE), after = sized(result, before), cover = coverOf(before), { height, width } = before, { data: a } = before, { data: b } = after, off = (p: number): number => Math.max(...[0, 1, 2].map((c) => Math.abs(a[p * 4 + c]! - b[p * 4 + c]!)));
  const deep = (p: number): boolean => { const x = p % width, y = (p - x) / width; return x > 2 && y > 2 && x < width - 3 && y < height - 3 && cover[p]! >= SOLID && cover[p - 3]! >= SOLID && cover[p + 3]! >= SOLID && cover[p - 3 * width]! >= SOLID && cover[p + 3 * width]! >= SOLID; };
  const inside: number[] = [], lost = new Uint8Array(cover.length);
  const isSoftInNewColor = (): boolean => {
    /** Of steps from one pixel to the next, of bends, and of steps over six: what the photo has, what the result has, and both together. */
    const size = [0, 1, 2].map(() => ({ was: 0, now: 0, ofWas: 0, ofNow: 0, both: 0 })), light = (of: Pixels['data'], p: number): number => of[p * 4]! + of[p * 4 + 1]! + of[p * 4 + 2]!;
    const at = (of: Pixels['data'], p: number, by: number): readonly number[] => [light(of, p) - light(of, p + by), 2 * light(of, p) - light(of, p - by) - light(of, p + by), light(of, p + 3 * by) - light(of, p - 3 * by)];
    for (let p = 0; p < cover.length; p += 1) if (deep(p)) for (const by of [1, width]) { const one = at(a, p, by), other = at(b, p, by); size.forEach((sum, n) => { const x = one[n]!, y = other[n]!; sum.was += Math.abs(x); sum.now += Math.abs(y); sum.ofWas += x * x; sum.ofNow += y * y; sum.both += x * y; }); }
    const [steps, bends, wide] = size as [typeof size[number], typeof size[number], typeof size[number]], fineness = (of: 'was' | 'now'): number => (steps[of] && wide[of] ? bends[of] * bends[of] / (steps[of] * wide[of]) : 0);
    const left = ({ both, ofNow, ofWas }: typeof steps): number => (both > TRACED * Math.sqrt(ofWas) * Math.sqrt(ofNow) ? both / ofWas : 0), large = left(wide);
    return fineness('now') < fineness('was') * WIPED && (!large || left(bends) < large * LEFT_OF);
  };
  const beside = ground ?? groundBeside(after, cover), fromGround = (p: number): number => (beside ? Math.max(...[0, 1, 2].map((c) => Math.abs(b[p * 4 + c]! - beside[c]!))) : Infinity);
  let count = 0, gone = 0, fineBefore = 0, fineAfter = 0;
  for (let p = 0; p < cover.length; p += 1) {
    if (!deep(p)) continue;
    count += 1; const by = off(p);
    fineBefore += Math.abs(a[p * 4 + 1]! - a[p * 4 + 5]!) + Math.abs(a[p * 4 + 1]! - a[(p + width) * 4 + 1]!); fineAfter += Math.abs(b[p * 4 + 1]! - b[p * 4 + 5]!) + Math.abs(b[p * 4 + 1]! - b[(p + width) * 4 + 1]!);
    if (count % 5 === 0) inside.push(by);
    if (fromGround(p) < 10 && by > (keepsColor ? 24 : VISIBLE)) { lost[p] = 1; gone += 1; }
  }
  const bare = new Uint8Array(cover.length);
  if (!keepsColor && count) {
    // Where the folds and the grain of the photo are still to be seen, the new color itself came near to that of the ground. In a bite there is nothing of them.
    const lightOf = (of: Pixels['data']): number[] => Array.from(lost, (_, p) => of[p * 4]! + of[p * 4 + 1]! + of[p * 4 + 2]!), { alike, much } = squaresAlike(lightOf(a), lightOf(b), Uint8Array.from(lost, (_, p) => Number(deep(p))), width, height, SHOWS);
    // Of a new color that is far from the ground's what has that color is a bite, for it ends at an edge. A narrow one at the rim lies in the same squares as the rest of the thing.
    const offs: number[] = [];
    let runsOn = 0, ends = 0;
    for (let p = 0; p < lost.length; p += 1) {
      if (!deep(p)) continue;
      const from = fromGround(p);
      offs.push(from);
      if (from >= 10 && (lost[p - 3] || lost[p + 3] || lost[p - 3 * width] || lost[p + 3 * width])) { if (from < LIKE_GROUND) runsOn += 1; else ends += 1; }
    }
    const isFar = offs.sort((x, y) => x - y)[count >> 1]! >= LIKE_GROUND && runsOn <= ends * RUNS_ON;
    for (let p = 0; p < lost.length; p += 1) if (!alike[p] && !lost[p] && deep(p) && much[p]! > WORTH) bare[p] = 1;
    if (!isFar) for (let p = 0; p < lost.length; p += 1) if (lost[p] && alike[p]) { lost[p] = 0; gone -= 1; }
  }
  if (gone > cover.length * LOST) faults.push({ why: 'a part of the thing is gone, the new ground shows there', at: placeOf(lost, before) });
  const middle = inside.sort((x, y) => x - y)[inside.length >> 1] ?? 0;
  if (keepsColor && middle > TURNED) faults.push({ why: 'the thing has another color or light than in its photo', at: null });
  if (keepsColor ? count && fineAfter < fineBefore * SOFTER : count >= TELLS && isSoftInNewColor()) faults.push({ why: 'the thing is softer than in its photo', at: null });
  else {
    const { components, labels } = labelComponents(bare, width, height, 4), largest = components.reduce<(typeof components)[number] | null>((best, one) => (best && best.pixels >= one.pixels ? best : one), null);
    if (largest && largest.pixels > count * WIPED_PART) faults.push({ why: 'a part of the thing has lost its folds and its grain', at: placeOf(Uint8Array.from(labels, (id) => Number(id === largest.id)), before) });
  }
  if (keepsRest) {
    const beside = new Uint8Array(cover.length), far = stepsTo((p) => cover[p]! > 25, width, height, 9);
    let all = 0;
    for (let p = 0; p < cover.length; p += 1) if (far[p]! >= 8 && off(p) > BESIDE) { beside[p] = 1; all += 1; }
    if (all > cover.length * LOST * 2) faults.push({ why: 'something beside the thing has changed', at: placeOf(beside, before) });
  }
  let shade: number | null = null;
  if (hasNewGround && ground) {
    // Around the thing what still looks like the photo, and is not the new ground nor its shadow, is a rest of what had to go.
    const rest = new Uint8Array(cover.length), dark = luma(ground as [number, number, number]);
    let near = 0, left = 0;
    for (let y = 8; y < height - 8; y += 1) for (let x = 8; x < width - 8; x += 1) {
      const p = y * width + x;
      if (cover[p]! > 12 || !(cover[p - 7]! > 128 || cover[p + 7]! > 128 || cover[p - 7 * width]! > 128 || cover[p + 7 * width]! > 128)) continue;
      near += 1;
      const own = [b[p * 4]!, b[p * 4 + 1]!, b[p * 4 + 2]!] as const, k = luma(own) / Math.max(1, dark), isShade = k <= 1.02 && own.every((v, c) => Math.abs(v - ground[c]! * k) < 9);
      if (!isShade && off(p) < 10) { rest[p] = 1; left += 1; }
    }
    if (near && left > near * LEFT) faults.push({ why: 'something of the old picture is left at its edge', at: placeOf(rest, before) });
    const darker: number[] = [], lit = (p: number): number => luma([b[p * 4]!, b[p * 4 + 1]!, b[p * 4 + 2]!]);
    const beside = stepsTo((p) => cover[p]! > 25, width, height, 27);
    for (let y = 3; y < height - 3; y += 1) for (let x = 3; x < width - 3; x += 1) {
      const p = y * width + x, by = beside[p]!;
      if (by >= 6 && by < 26) darker.push(Math.max(0, 1 - lit(p) / Math.max(1, dark)));
    }
    shade = darker.sort((l, r) => r - l)[Math.floor(darker.length * 0.06)] ?? 0;
    const old = oldGroundIn(before, after);
    // Gray metal on a gray ground is the thing itself, and no rest of the ground.
    if (old && cover[Math.min(height - 1, Math.round(old.y * height / 100)) * width + Math.min(width - 1, Math.round(old.x * width / 100))]! < 200) faults.push({ why: 'a flat patch still has the color of the old ground', at: { left: Math.max(0, old.x / 100 - 0.1), top: Math.max(0, old.y / 100 - 0.1), right: Math.min(1, old.x / 100 + 0.1), bottom: Math.min(1, old.y / 100 + 0.1) } });
  }
  return { name, faults, ground, shade };
}

/** What only the whole group shows: a ground that is not the one of the others, and no shadow where they have one. */
export function amongOthers(all: readonly Held[]): Held[] {
  const grounds = all.flatMap(({ ground }) => (ground ? [ground] : []));
  if (grounds.length < 3) return [...all];
  const usual = [0, 1, 2].map((c) => grounds.map((one) => one[c]!).sort((a, b) => a - b)[grounds.length >> 1]!);
  const shades = all.flatMap(({ shade }) => shade ?? []), isShaded = shades.filter((one) => one > SHADE).length * 3 >= shades.length * 2;
  return all.map((one) => {
    const more = [
      ...(one.ground && Math.max(...one.ground.map((v, c) => Math.abs(v - usual[c]!))) > OFF ? ['its ground is not the one of the others'] : []),
      ...(isShaded && one.shade !== null && one.shade < SHADE / 3 ? ['it has no shadow, and the others have one'] : []),
    ];
    return more.length ? { ...one, faults: [...one.faults, ...more.map((why) => ({ why, at: null }))] } : one;
  });
}

/** The place of a fault out of photo and result, as large as they have it: for the one look that is worth its price. */
export const largeOf = (photo: Pixels, result: Pixels, at: Box, edge = 480): readonly [Pixels, Pixels] => [photo, result].map((one) => scaled(cut(one, { left: Math.floor(at.left * one.width), top: Math.floor(at.top * one.height), right: Math.ceil(at.right * one.width), bottom: Math.ceil(at.bottom * one.height) }), edge)) as unknown as readonly [Pixels, Pixels];
