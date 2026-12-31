/**
 * A thing larger, smaller or elsewhere in its own photo. The ground behind it is filled as when it goes, and its shadow is taken along: not a drawn one
 * but its own, read as how much less light the ground has beside the thing than without it.
 */
import { SRGB8_TO_LINEAR as LINEAR } from '@/lib/marketplace/color';
import { stepsTo } from '@/lib/pixelOps/stepsTo';

import type { BareGround } from './bareGroundOf';
import { enlargeWithDetail } from './enlarge';
import { patchesIn } from './clearTold';
import type { CutThing } from './photoTools';
import { inRange, resize, type Picture } from './pictures';
import { MOST_ENLARGED, PLAIN_ENLARGED } from './setting';
import { shownOf } from './shownLight';

export interface MoveHow { /** So many times as large, about its foot. */ readonly scale?: number; /** To the right and down, in pixels of the photo; below 0 to the left and up. */ readonly by?: readonly [right: number, down: number] }
export interface Moved { /** What does not hold, in words; empty when all does. */ readonly misfits: readonly string[]; readonly parts: { readonly ground: Picture; readonly thing: CutThing }; }

/** So far around the thing its shadow is looked for, in shares of its long side; in cells, so many along that room. */
const ROOM = 0.7, CELLS = 1000;
/** A filling runs out softly around the thing: so many pixels for each thousand of the photo's long side. */
const RIM = 3;
/** Less than this share of the light missing is grain; more is no shadow but another thing. */
const FAINT = 0.012, DEEPEST = 0.998;
/** From this share on the missing light tells the tint of a shadow. */
const SHADE = 0.1;
/** On a filled ground a shadow takes at most so much more of one color than of all, as a power. */
const MOST_TINT = 1.12;
/** The line where the thing touches the ground is the photo's own, pixel by pixel: so many of them for each thousand of its long side. */
const TOUCH = 4;
/** From this alpha on a pixel is a part of the thing that may not leave the picture without a word. */
const PART = 64;
/** A shadow the photo's edge cut off runs out over this part of its way, where that edge comes into the picture. */
const RUNS_OUT = 1;
/** Darker by that much than so many cells above and below it right at the photo's edge: a cord or a strap and no shadow. */
const CORD = 0.05, THIN = 6;
/** Of a filled ground a shadow is told as far as this part of that room. */
const NEAR = 0.45;
/** A softly filled place is seen from this share of the thing on, on a ground whose fields, so many along the photo, differ by this from those beside them. */
const SHOWS = 0.05, FIELDS = 200, ROUGH = 2;

interface Shade { readonly left: number; readonly top: number; readonly cell: number; readonly width: number; readonly height: number; /** 0 to 1: the light that is missing, of red, green and blue each, or a warm shadow turned gray. */ readonly less: readonly Float32Array[]; /** Cells from the thing to the end of that room: left, top, right, bottom. */ readonly beside: readonly [number, number, number, number] }
/** How much of the photo's own ground goes along right beside the thing, 0 to 1. */
interface Touch { readonly left: number; readonly top: number; readonly width: number; readonly height: number; readonly much: Float32Array }
/** What a photo made here was made of: a second step begins at the first photo again, so nothing is filled or enlarged twice. */
interface Lift { readonly isCovered: boolean; readonly photo: Picture; readonly ground: BareGround; readonly touch: Touch; readonly was: CutThing; readonly shade: Shade; readonly scale: number; readonly right: number; readonly down: number; readonly now: CutThing }
const lifts = new WeakMap<Uint8ClampedArray, Lift>();
export const isLifted = (photo: Picture, thing: unknown): boolean => lifts.get(photo.data)?.now === thing;

/** A mean over cells beside each other, the unknown ones left out; and once more over what became known. */
function spread(value: Float32Array, known: Float32Array, width: number, height: number): void {
  for (let far = 1; far < Math.max(width, height); far *= 2) {
    const next: number[] = [], to: number[] = [];
    for (let p = 0; p < known.length; p += 1) {
      if (known[p]) continue;
      const x = p % width, y = (p - x) / width;
      let sum = 0, many = 0;
      for (const [u, v] of [[-far, 0], [far, 0], [0, -far], [0, far], [-far, -far], [far, -far], [-far, far], [far, far]] as const) { const q = (y + v) * width + x + u; if (x + u >= 0 && x + u < width && y + v >= 0 && y + v < height && known[q]) { sum += value[q]!; many += 1; } }
      if (many) { to.push(p); next.push(sum / many); }
    }
    to.forEach((p, n) => { value[p] = next[n]!; known[p] = 1; });
    if (far > 1 && !to.length) far = 1e9;
  }
}

/** Of a filled ground: 0 above, 1 from about the lowest fifth of the thing on. */
const atFoot = (y: number, foot: number, high: number): number => Math.min(1, Math.max(0, (y - foot + high * 0.45) / (high * 0.25)));
/** What was never hidden stays the photo's own: a filling takes some of it along with the thing. Only at the foot, where its shadow lies, the filling counts. */
function filledOnly(photo: Picture, ground: BareGround, thing: CutThing): BareGround {
  if (ground.isEven) return ground;
  const l = Math.round(thing.left - (photo.left || 0)), t = Math.round(thing.top - (photo.top || 0)), rim = Math.ceil(RIM * Math.max(photo.width, photo.height) / 1000), fades = rim * 2, left = l - fades, width = thing.width + 2 * fades, top = t - fades, height = thing.height + 2 * fades;
  const steps = stepsTo((p) => { const u = p % width - fades, v = Math.floor(p / width) - fades; return u >= 0 && v >= 0 && u < thing.width && v < thing.height && thing.data[(v * thing.width + u) * 4 + 3]! > 8; }, width, height, fades), data = new Uint8ClampedArray(ground.data);
  for (let y = 0; y < photo.height; y += 1) {
    const low = atFoot(y, t + thing.height, thing.height);
    if (low === 1) break;
    for (let x = 0, p = y * photo.width * 4; x < photo.width; x += 1, p += 4) {
      const u = x - left, v = y - top, far = u < 0 || v < 0 || u >= width || v >= height ? 1 : Math.max(0, steps[v * width + u]! - rim) / (fades - rim), own = far * (1 - low);
      if (own > 0) for (let c = 0; c < 3; c += 1) data[p + c] = data[p + c]! + (photo.data[p + c]! - data[p + c]!) * own;
    }
  }
  return { ...ground, data };
}

/** Means over a square around each place, `by` cells to every side; 0 leaves it as it is. */
function meansBy(of: Float32Array, width: number, height: number, by: (p: number) => number): Float32Array {
  const sums = new Float64Array((width + 1) * (height + 1)), out = new Float32Array(of.length), across = width + 1;
  for (let y = 0; y < height; y += 1) { let row = 0; for (let x = 0; x < width; x += 1) { row += of[y * width + x]!; sums[(y + 1) * across + x + 1] = sums[y * across + x + 1]! + row; } }
  for (let p = 0; p < of.length; p += 1) {
    const far = by(p), x = p % width, y = (p - x) / width;
    if (!far) { out[p] = of[p]!; continue; }
    const l = Math.max(0, x - far), r = Math.min(width, x + far + 1), t = Math.max(0, y - far), b = Math.min(height, y + far + 1);
    out[p] = (sums[b * across + r]! - sums[t * across + r]! - sums[b * across + l]! + sums[t * across + l]!) / ((r - l) * (b - t));
  }
  return out;
}

/** How much less light there is on the ground beside the thing than on the same ground without it. */
function shadeOf(photo: Picture, ground: BareGround, thing: CutThing): Shade {
  const l = Math.round(thing.left - (photo.left || 0)), t = Math.round(thing.top - (photo.top || 0)), room = Math.round(Math.max(thing.width, thing.height) * ROOM), left = Math.max(0, l - room), top = Math.max(0, t - room), right = Math.min(photo.width, l + thing.width + room), bottom = Math.min(photo.height, t + thing.height + room), cell = Math.max(1, Math.ceil(Math.max(right - left, bottom - top) / CELLS)), width = Math.ceil((right - left) / cell), height = Math.ceil((bottom - top) / cell);
  const light = LINEAR, was = [0, 1, 2].map(() => new Float32Array(width * height)), now = [0, 1, 2].map(() => new Float32Array(width * height)), known = new Float32Array(width * height), isThing = new Uint8Array(width * height);
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) {
    const p = Math.floor((y - top) / cell) * width + Math.floor((x - left) / cell), at = (y * photo.width + x) * 4, u = x - l, v = y - t;
    if (u >= 0 && v >= 0 && u < thing.width && v < thing.height && thing.data[(v * thing.width + u) * 4 + 3]! > 8) { isThing[p] = 1; continue; }
    // Right up to the rim: the dark line where it touches the ground is what makes it stand there.
    for (let c = 0; c < 3; c += 1) { was[c]![p]! += light[photo.data[at + c]!]!; now[c]![p]! += light[ground.data[at + c]!]!; }
    known[p] = 1;
  }
  // It runs out toward the edge of that room, or its end would show as a line.
  const steps = stepsTo((p) => isThing[p] === 1, width, height, CELLS), reach = Math.max(1, room * (ground.isEven ? 1 : NEAR) / cell);
  // Of a filled ground only what lies about the foot is told as shadow: farther up it is that something else was filled in there.
  const foot = (t - top + thing.height) / cell, high = thing.height / cell, low = (y: number): number => (ground.isEven ? 1 : atFoot(y, foot, high));
  const lumaAt = (of: readonly Float32Array[], p: number): number => 0.2126 * of[0]![p]! + 0.7152 * of[1]![p]! + 0.0722 * of[2]![p]!;
  const share = Float32Array.from(known, (is, p) => { const there = lumaAt(now, p), by = is && there > 1e-6 ? 1 - lumaAt(was, p) / there : 0; return Math.min(DEEPEST, Math.max(0, by - FAINT) / (1 - FAINT)) * Math.min(1, Math.max(0, 1 - steps[p]! / reach) * 3) * low(Math.floor(p / width)); });
  // Its tint: place by place on an even ground; of a filled one, whose boards and threads are others, one for all of it. A color may miss half as much again as the light does, not more.
  const sums = [0, 0, 0], tints = [1, 1, 1];
  if (!ground.isEven) { share.forEach((all, p) => { if (all > SHADE) for (let c = 0; c < 3; c += 1) sums[c]! -= Math.log(Math.max(1e-3, was[c]![p]! / Math.max(1e-6, now[c]![p]!))); }); const all = 0.2126 * sums[0]! + 0.7152 * sums[1]! + 0.0722 * sums[2]!; if (all > 0) sums.forEach((one, c) => { tints[c] = Math.min(MOST_TINT, Math.max(1 / MOST_TINT, one / all)); }); }
  const less = [0, 1, 2].map((c) => Float32Array.from(share, (all, p) => (all <= 0 || now[c]![p]! < 1e-6 ? all : ground.isEven ? Math.min(DEEPEST, Math.max(all * 0.5, Math.min(all * 1.5, 1 - was[c]![p]! / now[c]![p]!))) : 1 - (1 - all) ** tints[c]!)));
  // Under the thing it goes on as it is at the rim; a cell that has only some of the thing in it is known.
  for (const one of less) spread(one, Float32Array.from(known), width, height);
  // Grain and the threads of the ground are no shade: the farther from the thing, the wider the mean. At the foot it is as sharp as it was.
  const out = less.map((one) => meansBy(one, width, height, (p) => Math.min(ground.isEven ? 2 : 6, Math.floor(steps[p]! / 3))));
  return { left, top, cell, width, height, less: out, beside: [(l - left) / cell, (t - top) / cell, (right - l - thing.width) / cell, (bottom - t - thing.height) / cell] };
}

/** What there is to see where the thing was. `shows`: the share of it that is bare now; `rough`: how much the ground around it changes from one small field to the next, so that grain does not count. */
export function placeLeft(photo: Picture, was: CutThing, isBare: (p: number) => boolean): { readonly shows: number; readonly rough: number } {
  const field = Math.max(2, Math.round(Math.max(photo.width, photo.height) / FIELDS)), room = Math.max(was.width, was.height) * 0.15, l = was.left - (photo.left || 0), t = was.top - (photo.top || 0), left = Math.max(0, Math.floor((l - room) / field)), top = Math.max(0, Math.floor((t - room) / field)), width = Math.floor(Math.min(photo.width, l + was.width + room) / field) - left, height = Math.floor(Math.min(photo.height, t + was.height + room) / field) - top, means = new Float32Array(width * height), own = new Uint8Array(width * height);
  let shows = 0, all = 0, rough = 0, many = 0;
  for (let j = 0; j < height; j += 1) for (let i = 0; i < width; i += 1) {
    let sum = 0;
    for (let y = 0; y < field; y += 1) for (let x = 0; x < field; x += 1) sum += photo.data[(((top + j) * field + y) * photo.width + (left + i) * field + x) * 4 + 1]!;
    means[j * width + i] = sum / field ** 2;
    const px = (left + i) * field + (field >> 1), py = (top + j) * field + (field >> 1), u = Math.round(px - l), v = Math.round(py - t);
    if (u < 0 || v < 0 || u >= was.width || v >= was.height || was.data[(v * was.width + u) * 4 + 3]! < 128) continue;
    own[j * width + i] = 1; all += 1;
    if (isBare(py * photo.width + px)) shows += 1;
  }
  for (let j = 1; j < height - 1; j += 1) for (let i = 1; i < width - 1; i += 1) { const p = j * width + i; if ([p, p - 1, p + 1, p - width, p + width].some((q) => own[q])) continue; rough += Math.min(24, Math.abs(4 * means[p]! - means[p - 1]! - means[p + 1]! - means[p - width]! - means[p + width]!)); many += 1; }
  return { shows: all ? shows / all : 0, rough: many ? rough / many : 0 };
}

/** The sides at which something thin and dark leaves the photo. */
function cordsOf({ cell, height, left, less: [, less], width }: Shade, photo: Picture): (readonly ['left' | 'right'])[] {
  const ends = (x: number): boolean => { let most = 0; for (let y = THIN; y < height - THIN; y += 1) { const p = y * width + x; most = Math.max(most, Math.min(less![p]! - less![p - THIN * width]!, less![p]! - less![p + THIN * width]!)); } return most > CORD; };
  return [...(left === 0 && ends(1) ? [['left'] as const] : []), ...(left + width * cell >= photo.width && ends(width - 2) ? [['right'] as const] : [])];
}

/** The dark line at the foot, and what is dark right beside the thing: from the rim on it runs out into the shadow that is laid on. */
function touchOf(photo: Picture, ground: BareGround, thing: CutThing): Touch {
  const far = Math.max(3, Math.round(TOUCH * Math.max(photo.width, photo.height) / 1000)), l = Math.round(thing.left - (photo.left || 0)), t = Math.round(thing.top - (photo.top || 0)), left = l - far, top = t - far, width = thing.width + far * 2, height = thing.height + far * 2, light = LINEAR, much = new Float32Array(width * height);
  const steps = stepsTo((p) => { const u = p % width - far, v = Math.floor(p / width) - far; return u >= 0 && v >= 0 && u < thing.width && v < thing.height && thing.data[(v * thing.width + u) * 4 + 3]! > 8; }, width, height, far + 1);
  for (let p = 0; p < much.length; p += 1) {
    const x = p % width + left, y = Math.floor(p / width) + top, at = (y * photo.width + x) * 4, d = steps[p]!, low = atFoot(y, t + thing.height, thing.height);
    if (d > far || low <= 0 || x < 0 || y < 0 || x >= photo.width || y >= photo.height) continue;
    const there = 0.2126 * light[ground.data[at]!]! + 0.7152 * light[ground.data[at + 1]!]! + 0.0722 * light[ground.data[at + 2]!]!, own = 0.2126 * light[photo.data[at]!]! + 0.7152 * light[photo.data[at + 1]!]! + 0.0722 * light[photo.data[at + 2]!]!, dark = d ? Math.min(1, Math.max(0, 1 - own / Math.max(1e-4, there) - 0.05) / 0.2) : 1, by = Math.max(0, d - 1) / far;
    much[p] = low * dark * (1 - by * by * (3 - 2 * by));
  }
  return { left, top, width, height, much };
}

/** What of it lies beyond an edge of the picture that did not cut it off before, in words; null when nothing does. */
export function leavesAt(beyond: Readonly<Record<'left' | 'top' | 'right' | 'bottom', number>>, { height, width }: Picture, cutOff: readonly string[]): string | null {
  const out = (['left', 'top', 'right', 'bottom'] as const).filter((side) => beyond[side] > 0 && !cutOff.includes(side));
  return out.length ? out.map((side, n) => { const isAcross = side === 'left' || side === 'right', share = Math.round(100 * Math.min(1, beyond[side] / (isAcross ? width : height))); return `${n ? '' : 'It leaves the picture: '}${share < 1 ? 'less than 1' : share.toString()} % of its ${isAcross ? 'width' : 'height'} lies beyond the ${side} edge`; }).join(' and ') : null;
}

const sides = (thing: CutThing, one: string, other: string): boolean => thing.cutOff?.includes(one) === true && thing.cutOff.includes(other);
/** Where it stays when it gets larger or smaller: at its foot, and at the edge of the photo that cuts it off. */
function anchorOf(thing: CutThing, photo: Picture): readonly [number, number] {
  const l = thing.left - (photo.left || 0), t = thing.top - (photo.top || 0), ends = (side: string): boolean => thing.cutOff?.includes(side) === true;
  return [ends('left') === ends('right') ? l + thing.width / 2 : ends('left') ? 0 : photo.width, ends('top') && !ends('bottom') ? 0 : ends('bottom') ? photo.height : t + ((thing.foot ?? thing.top + thing.height) - thing.top)];
}

/** `ground`: the photo without the thing, asked for only when it is needed; `isCovered`: the thing covers its old place, so hardly any of it is seen. */
export async function moved<T extends Picture>(photo: T, thing: CutThing, how: MoveHow, ground: (photo: Picture, thing: CutThing, isCovered: boolean) => Promise<BareGround> | BareGround): Promise<T & Moved> {
  const { by: [right, down] = [0, 0], scale = 1 } = how, before = isLifted(photo, thing) ? lifts.get(photo.data)! : null;
  inRange(scale, 0.05, 20, 'scale', '1.2 is a fifth larger, 0.8 a fifth smaller.'); inRange(right, -30_000, 30_000, 'move(right, down)'); inRange(down, -30_000, 30_000, 'move(right, down)');
  if (scale === 1 && !right && !down) throw new Error('scale(1) and move(0, 0) change nothing: scale(1.2) is a fifth larger, move(-40, 0) goes 40 pixels to the left.');
  const was = before?.was ?? thing, first = before?.photo ?? photo, wanted = (before?.scale ?? 1) * scale, whole = Math.min(MOST_ENLARGED, wanted), x = (before?.right ?? 0) + right, y = (before?.down ?? 0) + down, isCovered = whole >= 1 && !x && !y, cutOff = was.cutOff ?? [], misfits: string[] = [];
  // Where the photo ends it, there is no more of it to show.
  const shows = [...(sides(was, 'left', 'right') && whole < 1 ? ['left', 'right'] : []), ...(sides(was, 'top', 'bottom') && whole < 1 ? ['top', 'bottom'] : []), ...cutOff.filter((side) => (side === 'left' && x > 0) || (side === 'right' && x < 0) || (side === 'top' && y > 0) || (side === 'bottom' && y < 0))];
  if (shows.length) throw new Error(`“${was.name ?? 'It'}” is cut off by the photo at the ${[...new Set(shows)].join(' and the ')}, and that cut would come into the picture. ${whole < 1 && !x && !y ? 'It cannot get smaller here' : 'It can only go the other way, or along that edge'}; or put it on a ground of its own: .ground('#f2f2f0').`);
  // A ground that was only made to be covered is no ground to look at.
  const known = before && (isCovered || !before.isCovered) ? before : null, bare = known?.ground ?? filledOnly(first, await ground(first, was, isCovered), was), shade = known?.shade ?? shadeOf(first, bare, was), touch = known?.touch ?? touchOf(first, bare, was);
  if (wanted > MOST_ENLARGED + 1e-9) misfits.push(`It cannot be ${(Math.round(wanted * 100) / 100).toString()} times as large and stay sharp: ${MOST_ENLARGED.toString()} times is the most, .scale(${MOST_ENLARGED.toString()})`);
  const [ax, ay] = anchorOf(was, photo), size = { width: Math.max(1, Math.round(was.width * whole)), height: Math.max(1, Math.round(was.height * whole)) }, drawn = whole === 1 ? was : whole > PLAIN_ENLARGED ? enlargeWithDetail(was, size) : resize(was, { ...size, fit: 'stretch' });
  const ox = photo.left || 0, oy = photo.top || 0, left = Math.round(ax + (was.left - ox - ax) * whole + x), top = Math.round(ay + (was.top - oy - ay) * whole + y), foot = Math.round(ay + ((was.foot ?? was.top + was.height) - oy - ay) * whole + y);
  const data = new Uint8ClampedArray(bare.data), { width, height } = photo, light = LINEAR, shown = shownOf;
  // The shadow, larger or smaller by as much and set off by as much.
  const from = { left: ax + (shade.left - ax) * whole + x, top: ay + (shade.top - ay) * whole + y }, cell = shade.cell * whole, at = (of: Float32Array, u: number, v: number): number => (u < 0 || v < 0 || u >= shade.width || v >= shade.height ? 0 : of[v * shade.width + u]!);
  const cords = cordsOf(shade, photo).filter(([side]) => (side === 'left' ? from.left > 1 : from.left + shade.width * cell < width - 1));
  if (cords.length) misfits.push(`Something that hangs on it, a cord or a strap, runs out of the photo at the ${cords.map(([side]) => side).join(' and the ')}, and its end would come into the picture. Larger, or moved toward that side, it does not`);
  const [l, t, r, b] = shade.beside, isInside = [from.left > 1, from.top > 1, from.left + shade.width * cell < width - 1, from.top + shade.height * cell < height - 1], out = (one: number, many: number, before: number, after: number, isBefore: boolean, isAfter: boolean): number => Math.min(1, isBefore && before > 1 ? Math.max(0, one / (before * RUNS_OUT)) : 1, isAfter && after > 1 ? Math.max(0, (many - 1 - one) / (after * RUNS_OUT)) : 1);
  for (let py = Math.max(0, Math.floor(from.top)); py < Math.min(height, from.top + shade.height * cell); py += 1) for (let px = Math.max(0, Math.floor(from.left)); px < Math.min(width, from.left + shade.width * cell); px += 1) {
    const u = (px + 0.5 - from.left) / cell - 0.5, v = (py + 0.5 - from.top) / cell - 0.5, i = Math.floor(u), j = Math.floor(v), s = u - i, d = v - j, ends = out(u, shade.width, l, r, isInside[0]!, isInside[2]!) * out(v, shade.height, t, b, isInside[1]!, isInside[3]!);
    if (ends <= 0) continue;
    const p = (py * width + px) * 4;
    for (let c = 0; c < 3; c += 1) { const of = shade.less[c]!, less = ((at(of, i, j) * (1 - s) + at(of, i + 1, j) * s) * (1 - d) + (at(of, i, j + 1) * (1 - s) + at(of, i + 1, j + 1) * s) * d) * ends; if (less > 0) data[p + c] = shown(light[data[p + c]!]! * (1 - less)); }
  }
  // The photo's own pixels where the thing touches the ground, set off as the thing itself is.
  const setX = left - (ax + (was.left - ox - ax) * whole), setY = top - (ay + (was.top - oy - ay) * whole), tl = ax + (touch.left - ax) * whole + setX, tt = ay + (touch.top - ay) * whole + setY;
  for (let py = Math.max(0, Math.floor(tt)); py < Math.min(height, tt + touch.height * whole); py += 1) for (let px = Math.max(0, Math.floor(tl)); px < Math.min(width, tl + touch.width * whole); px += 1) {
    const u = (px + 0.5 - tl) / whole - 0.5, v = (py + 0.5 - tt) / whole - 0.5, i = Math.floor(u), j = Math.floor(v), s = u - i, d = v - j;
    let sum = 0, r = 0, g = 0, b = 0;
    for (let n = 0; n < 4; n += 1) {
      const m = i + (n & 1), o = j + (n >> 1), part = m < 0 || o < 0 || m >= touch.width || o >= touch.height ? 0 : touch.much[o * touch.width + m]! * (n & 1 ? s : 1 - s) * (n >> 1 ? d : 1 - d);
      if (!part) continue;
      const at = ((o + touch.top) * width + m + touch.left) * 4;
      sum += part; r += light[first.data[at]!]! * part; g += light[first.data[at + 1]!]! * part; b += light[first.data[at + 2]!]! * part;
    }
    if (sum <= 0) continue;
    const p = (py * width + px) * 4;
    data[p] = shown(light[data[p]!]! * (1 - sum) + r); data[p + 1] = shown(light[data[p + 1]!]! * (1 - sum) + g); data[p + 2] = shown(light[data[p + 2]!]! * (1 - sum) + b);
  }
  const beyond = { left: 0, top: 0, right: 0, bottom: 0 };
  for (let v = 0; v < drawn.height; v += 1) for (let u = 0; u < drawn.width; u += 1) {
    const f = (v * drawn.width + u) * 4, a = drawn.data[f + 3]!;
    if (!a) continue;
    const px = u + left, py = v + top;
    if (a >= PART) { beyond.left = Math.max(beyond.left, -px); beyond.top = Math.max(beyond.top, -py); beyond.right = Math.max(beyond.right, px - width + 1); beyond.bottom = Math.max(beyond.bottom, py - height + 1); }
    if (px < 0 || py < 0 || px >= width || py >= height) continue;
    const p = (py * width + px) * 4;
    for (let c = 0; c < 3; c += 1) data[p + c] = data[p + c]! + (drawn.data[f + c]! - data[p + c]!) * a / 255;
    data[p + 3] = Math.max(data[p + 3]!, a);
  }
  const leaves = leavesAt(beyond, drawn, cutOff);
  if (leaves) {
    const l = was.left - ox, t = was.top - oy, ends = ([['left', l, ax, x, 0], ['right', l + was.width, ax, x, width], ['top', t, ay, y, 0], ['bottom', t + was.height, ay, y, height]] as const).filter(([side, edge, about]) => !cutOff.includes(side) && Math.abs(edge - about) >= 1);
    const most = Math.floor(Math.min(...ends.map(([, edge, about, by, end]) => (end - by - about) / (edge - about))) / (before?.scale ?? 1) * 100) / 100, isTold = scale > 1 && most > 1 && most < scale;
    misfits.push(`${leaves}, and is cut off there: ${isTold ? `.scale(${most.toString()}) is the most that fits, or ` : ''}move it ${right || down ? 'less far' : 'the other way first'}`);
  }
  if (!bare.isEven) {
    const { rough, shows } = placeLeft(first, was, (p) => data[p * 4] === bare.data[p * 4] && data[p * 4 + 1] === bare.data[p * 4 + 1]), told = shows > SHOWS ? bare.isSoft ? rough > ROUGH ? 'is only filled softly and does not go with the rest' : null : patchesIn(first, bare).map(({ grain, share }) => (share !== null ? `came out ${share < 0 ? 'darker' : 'lighter'} than the rest` : grain !== null ? 'came out without its grain' : 'has an edge where a shadow or a thing breaks off'))[0] ?? null : null;
    if (told) misfits.push(`The ground that was behind it ${told}. \`imagine\` fills it anew; or make it larger, so that it covers that place`);
  }
  const now: CutThing = { ...drawn, left: left + ox, top: top + oy, foot: foot + oy, name: was.name, cutOff };
  lifts.set(data, { isCovered: known ? known.isCovered : isCovered, photo: first, touch, ground: bare, was, shade, scale: whole, right: x, down: y, now });
  return { ...photo, data, misfits, parts: { ground: bare, thing: now } };
}
