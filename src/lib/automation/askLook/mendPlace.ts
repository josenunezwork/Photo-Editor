/**
 * A named fault at one place goes to the tool that owns it, not to a new program: old ground at an edge is cleaned out there, a color
 * that ran over is taken back to the photo, a rest is cleared, a hard shadow is drawn anew. Each says by a number of its own whether
 * the place got better; what did not is not handed on. Outside of the place no pixel changes.
 */
import { cut, cutCover } from '@/lib/automation/askChain/picture';
import { stepsTo } from '@/lib/automation/askChain/stepsTo';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { cleaned } from '@/lib/automation/cutTool/cleanEdge';
import { clear } from '@/lib/automation/programBox/kit/clear';
import { shadow } from '@/lib/automation/programBox/kit/castShadow';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import { evenGround } from './faint';
import type { FaultKind } from './look';
import { changedIn, groundOf, isPartlyClear } from './signs';

export interface MendAsk { readonly now: Pixels; /** The photo it still is, in the same size; else null. */ readonly before: Pixels | null; /** All given photos. */ readonly given: readonly Pixels[]; readonly box: Box; readonly kind: FaultKind }
/** `was` and `is`: pixels of the fault at the place, before and after. */
export interface Mended { readonly tool: 'ground' | 'fringe' | 'photo' | 'rest' | 'shadow'; readonly pixels: Pixels; readonly was: number; readonly is: number }
type Rgb = readonly number[];

/** As near to the old ground as this, of 255, a pixel is ground; so far from it, its own shade at this place is searched. */
const LIKE = 14, NEAR = 36;
/** Fewer pixels than this are no fault that anybody sees. */
const LEAST = 12;
/** A mend that takes more than this share of the place would take a part of the thing. */
const MOST = 0.3;
/** Of the fault, so much may be left. */
const LEFT = 0.5;
/** So much of light and dark must lie as it lay; so far below an even ground a gray is its shadow; and so near to a thing in other colors lies old ground, while lettering and a panel stand alone. */
const SHAPE = 0.6, SHADE = 120, BESIDE = 5, PLAIN = 0.75;
/** Of the place, so much must be one ground beside a recolored thing; of a color that ran over, so much must be more than a line; and a crumb that is left beside old ground is no larger. */
const GROUND = 0.05, INNER = 0.4, CRUMB = 40;

const colorAt = ({ data }: Pixels, p: number): number[] => [data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!];
const off = (one: Rgb, other: Rgb): number => Math.max(...one.map((value, c) => Math.abs(value - other[c]!)));
const far = (one: Rgb, other: Rgb): number => Math.hypot(...one.map((value, c) => value - other[c]!));
function middleOf(of: Pixels, is: (p: number) => boolean): number[] | null {
  const by = [0, 1, 2].map(() => new Uint32Array(256));
  let all = 0;
  for (let p = 0; p < of.width * of.height; p += 1) if (is(p)) { all += 1; for (let c = 0; c < 3; c += 1) by[c]![of.data[p * 4 + c]!]! += 1; }
  return all < LEAST ? null : by.map((one) => { let sum = 0; return one.findIndex((many) => (sum += many) >= all / 2); });
}
/** The place laid back into the whole. */
function laidBack(whole: Pixels, place: Pixels, box: Box): Pixels {
  const data = whole.data.slice();
  for (let y = 0; y < place.height; y += 1) data.set(place.data.subarray(y * place.width * 4, (y + 1) * place.width * 4), ((y + box.top) * whole.width + box.left) * 4);
  return { width: whole.width, height: whole.height, data };
}
const lightOf = ({ data }: Pixels, p: number): number => data[p * 4]! * 0.3 + data[p * 4 + 1]! * 0.59 + data[p * 4 + 2]! * 0.11;
/** Light and dark lie where they lay: it is the same thing in another color. Where something went or came they do not, and the photo cannot say what belongs there. */
function isSameShape(was: Pixels, place: Pixels, changed: Uint8Array): boolean {
  let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
  for (let p = 0; p < changed.length; p += 1) if (changed[p]) { const x = lightOf(was, p), y = lightOf(place, p); n += 1; a += x; b += y; aa += x * x; bb += y * y; ab += x * y; }
  return n > LEAST && (n * ab - a * b) / Math.sqrt(Math.max(1, (n * aa - a * a) * (n * bb - b * b))) > SHAPE;
}
/** The color along the sides of a photo, where nearly all of them have it; a room or a table full of things is no ground to know again. */
function plainGround(of: Pixels): number[] | null {
  const { height, width } = of, ground = groundOf(of);
  let all = 0, same = 0;
  for (let p = 0; p < width * height; p += p % width === width - 1 || Math.floor(p / width) % (height - 1) === 0 ? 1 : width - 1) { all += 1; if (off(colorAt(of, p), ground) <= NEAR) same += 1; }
  return same >= all * PLAIN ? ground : null;
}
/** The shade of an even ground: darker by the same in all channels. */
const isShadeOf = (one: Rgb, ground: Rgb): boolean => { const by = ground.map((value, c) => value - one[c]!); return Math.max(...by) <= SHADE && Math.min(...by) >= -4 && Math.max(...by) - Math.min(...by) <= 14; };
const copied = (from: Pixels): Pixels => ({ width: from.width, height: from.height, data: from.data.slice() });

/** Old ground beside or in a thing that lies on a clear or an even new ground: `cleanEdge` first, and where it finds no color to go by, the patches of just that ground which open to the new one. */
function groundOut({ before, box, given, now }: MendAsk): Mended | null {
  const isClear = isPartlyClear(now), fresh = isClear ? null : evenGround(now);
  if (!isClear && !fresh) return null;
  const place = cut(now, box), { height, width } = place, cover = new Uint8Array(width * height), was = before ? cut(before, box) : null;
  for (let p = 0; p < cover.length; p += 1) cover[p] = isClear ? place.data[p * 4 + 3]! : isShadeOf(colorAt(place, p), fresh!) ? 0 : 255;
  // What the photo shows where the new ground lies now, or else along its sides.
  const known = was ? [middleOf(was, (p) => cover[p]! < 8)] : given.slice(0, 6).map(plainGround), grounds = known.flatMap((one) => (one && (!fresh || (far(one, fresh) > 40 && !isShadeOf(one, fresh))) ? [one] : []));
  /** The new ground as it lies nearest to here, with its shade. */
  const groundAt = (p: number): number[] => { const x = p % width, y = (p - x) / width; for (let by = 1; by <= 12; by += 1) for (const [u, v] of [[x - by, y], [x + by, y], [x, y - by], [x, y + by]] as const) if (u >= 0 && v >= 0 && u < width && v < height && !cover[v * width + u]) return colorAt(place, v * width + u); return fresh!; };
  let best: Mended | null = null;
  for (const wide of grounds) {
    const from = was ?? place, old = middleOf(from, (p) => cover[p]! > 200 && off(colorAt(from, p), wide) <= NEAR) ?? wide, isOld = Uint8Array.from(cover, (value, p) => Number(value > 8 && off(colorAt(place, p), old) <= LIKE)), other = Uint8Array.from(cover, (value, p) => Number(value > 200 && off(colorAt(place, p), old) > 45)), solid = stepsTo((p) => other[p] === 1 && [p - 1, p + 1, p - width, p + width].every((beside) => other[beside] === 1), width, height, BESIDE + 1);
    const { components, labels } = labelComponents(isOld, width, height, 4), touches = stepsTo((p) => cover[p]! < 8, width, height, 4), opens = new Uint8Array(components.length + 1), beside = new Uint32Array(components.length + 1);
    labels.forEach((id, p) => { if (!id) return; if (touches[p]! <= 2) opens[id] = 1; if (solid[p]! <= BESIDE) beside[id]! += 1; });
    const goes = new Set(components.filter(({ id, pixels }) => pixels >= 6 && opens[id] && beside[id]! >= pixels * 0.1).map(({ id }) => id)), seed = Uint8Array.from(labels, (id) => Number(goes.has(id))), many = seed.reduce((sum, one) => sum + one, 0);
    if (many < LEAST || many > cover.length * MOST) continue;
    const photo = copied(place);
    for (let p = 0; p < cover.length; p += 1) if (cover[p]! < 8) photo.data.set(was ? colorAt(was, p) : old, p * 4);
    const owned = cleaned(photo, cover, Math.max(width, height)), near = stepsTo((p) => seed[p] === 1, width, height, 4), out = copied(place);
    for (let p = 0; p < cover.length; p += 1) {
      let share = cover[p]! ? owned[p]! / cover[p]! : 1;
      if (seed[p]) share = 0;
      else if (near[p]! <= 3 && cover[p]!) {
        // Between the old ground and the plainest color near it: that much of the thing is there.
        const x = p % width, y = (p - x) / width;
        let most = 0;
        for (let v = Math.max(0, y - 3); v <= Math.min(height - 1, y + 3); v += 1) for (let u = Math.max(0, x - 3); u <= Math.min(width - 1, x + 3); u += 1) if (cover[v * width + u]! > 200) most = Math.max(most, off(colorAt(place, v * width + u), old));
        if (most > LIKE * 2) share = Math.min(share, Math.max(0, Math.min(1, (off(colorAt(place, p), old) - LIKE / 2) / (most * 0.85 - LIKE / 2))));
      }
      if (share >= 0.98) continue;
      const at = p * 4, under = isClear ? null : groundAt(p);
      for (let c = 0; c < 3; c += 1) { const own = place.data[at + c]! - (1 - share) * old[c]!; out.data[at + c] = isClear ? (share > 0.05 ? own / share : place.data[at + c]!) : own + (1 - share) * under![c]!; }
      if (isClear) out.data[at + 3] = Math.round(cover[p]! * share);
    }
    const stays = Uint8Array.from(cover, (_, p) => Number(isClear ? out.data[p * 4 + 3]! > 8 : off(colorAt(out, p), groundAt(p)) > LIKE)), bits = labelComponents(stays, width, height, 8), isNear = new Uint8Array(bits.components.length + 1);
    bits.labels.forEach((id, p) => { if (id && near[p]! <= 3) isNear[id] = 1; });
    const crumbs = new Set(bits.components.filter(({ id, pixels, touchesFrame }) => pixels <= CRUMB && isNear[id] && !touchesFrame).map(({ id }) => id));
    bits.labels.forEach((id, p) => { if (crumbs.has(id)) { if (isClear) out.data[p * 4 + 3] = 0; else out.data.set(groundAt(p).map(Math.round), p * 4); } });
    let left = 0;
    for (let p = 0; p < seed.length; p += 1) if (seed[p] && (isClear ? out.data[p * 4 + 3]! > 8 : off(colorAt(out, p), old) <= LIKE)) left += 1;
    if (left <= many * LEFT && (!best || many > best.was)) best = { tool: 'ground', pixels: laidBack(now, out, box), was: many, is: left };
  }
  return best;
}

/** A line of the old color along what was recolored: the part of it that each pixel beside the edge holds becomes the new color. */
function fringeOut({ before, box, now }: MendAsk): Mended | null {
  if (!before) return null;
  const was = cut(before, box), place = cut(now, box), { height, width } = place, changed = cutCover(changedIn(before, now), now.width, box), out = copied(place);
  if (!isSameShape(was, place, changed)) return null;
  // A label or a print that the new color goes round is a thing with colors of its own.
  const kept = labelComponents(changed.map((one) => 1 - one), width, height, 4), wide = new Set(kept.components.filter(({ pixels }) => pixels >= width * height * GROUND).map(({ id }) => id));
  const beyond = stepsTo((p) => changed[p] === 1, width, height, 14), deep = stepsTo((p) => changed[p] === 0, width, height, 14), tile = 24;
  let many = 0, left = 0;
  for (let top = 0; top < height; top += tile) for (let start = 0; start < width; start += tile) {
    const inTile = (p: number): boolean => { const x = p % width, y = (p - x) / width; return x >= start - tile && x < start + tile * 2 && y >= top - tile && y < top + tile * 2; };
    let isEdge = false;
    for (let y = top; !isEdge && y < Math.min(height, top + tile); y += 1) for (let x = start; !isEdge && x < Math.min(width, start + tile); x += 1) { const d = beyond[y * width + x]!; isEdge = d >= 1 && d <= 4; }
    if (!isEdge) continue;
    const ground = middleOf(place, (p) => beyond[p]! >= 8 && beyond[p]! <= 13 && wide.has(kept.labels[p]!) && inTile(p)), old = middleOf(was, (p) => deep[p]! >= 5 && deep[p]! <= 12 && inTile(p)), fresh = middleOf(place, (p) => deep[p]! >= 5 && deep[p]! <= 12 && inTile(p));
    if (!ground || !old || !fresh || far(old, ground) < 40 || far(old, fresh) < 40) continue;
    const to = old.map((one, c) => one - ground[c]!), long = to.reduce((sum, one) => sum + one * one, 0);
    for (let y = top; y < Math.min(height, top + tile); y += 1) for (let x = start; x < Math.min(width, start + tile); x += 1) {
      const p = y * width + x;
      if (beyond[p]! < 1 || beyond[p]! > 6 || !wide.has(kept.labels[p]!)) continue;
      const own = colorAt(place, p), part = own.reduce((sum, one, c) => sum + (one - ground[c]!) * to[c]!, 0) / long, rest = far(own, ground.map((one, c) => one + part * to[c]!));
      // Only what lies between the two, and not another thing.
      if (part < 0.1 || part > 1.1 || rest > Math.max(18, part * Math.sqrt(long) * 0.5)) continue;
      many += 1;
      const now3 = own.map((one, c) => one + part * (fresh[c]! - old[c]!));
      for (let c = 0; c < 3; c += 1) out.data[p * 4 + c] = now3[c]!;
      if (far(now3, own) < 6) left += 1;
    }
  }
  return many >= LEAST && left <= many * LEFT ? { tool: 'fringe', pixels: laidBack(now, out, box), was: many, is: left } : null;
}

/** The new color on a neighbor: where the photo shows the neighbor's color and not the one that was to change, it is the photo again. */
function photoBack({ before, box, now }: MendAsk): Mended | null {
  if (!before) return null;
  const whole = changedIn(before, now), meant = middleOf(before, (p) => whole[p] === 1), was = cut(before, box), place = cut(now, box), { height, width } = place, changed = cutCover(whole, now.width, box), beyond = stepsTo((p) => changed[p] === 1, width, height, 12), out = copied(place), beside = middleOf(was, (p) => beyond[p]! >= 2 && beyond[p]! <= 10);
  if (!meant || !beside || far(meant, beside) < 40 || !isSameShape(was, place, changed)) return null;
  const isRun = Uint8Array.from(changed, (one, p) => Number(one === 1 && far(colorAt(was, p), beside) < far(colorAt(was, p), meant) * 0.5)), { components, labels } = labelComponents(isRun, width, height, 8), inner = new Uint32Array(components.length + 1);
  // One line along the edge is where both colors mix, and the photo has the old one in it.
  labels.forEach((id, p) => { if (id && [p - 1, p + 1, p - width, p + width].every((beside) => labels[beside] === id)) inner[id]! += 1; });
  const goes = new Set(components.filter(({ id, pixels }) => pixels >= 8 && inner[id]! >= pixels * INNER).map(({ id }) => id));
  const seed = Uint8Array.from(labels, (id) => Number(goes.has(id))), near = stepsTo((p) => seed[p] === 1, width, height, 3), many = seed.reduce((sum, one) => sum + one, 0);
  if (many < LEAST || many > seed.length * MOST) return null;
  for (let p = 0; p < seed.length; p += 1) if (near[p]! <= 1) { const share = near[p] === 0 ? 1 : 0.5; for (let c = 0; c < 3; c += 1) out.data[p * 4 + c] = was.data[p * 4 + c]! * share + place.data[p * 4 + c]! * (1 - share); }
  return { tool: 'photo', pixels: laidBack(now, out, box), was: many, is: 0 };
}

/** Loose bits of what was to go, on even ground or on none. */
function restOut({ box, now }: MendAsk): Mended | null {
  if (isPartlyClear(now)) {
    const cover = Uint8Array.from({ length: now.width * now.height }, (_, p) => Number(now.data[p * 4 + 3]! > 8)), { components, labels } = labelComponents(cover, now.width, now.height, 8), largest = Math.max(0, ...components.map(({ pixels }) => pixels)), goes = new Set(components.filter(({ pixels }) => pixels < largest * 0.01).map(({ id }) => id)), out = copied(now);
    let many = 0;
    for (let y = box.top; y < box.bottom; y += 1) for (let x = box.left; x < box.right; x += 1) { const p = y * now.width + x; if (labels[p] && goes.has(labels[p])) { out.data[p * 4 + 3] = 0; many += 1; } }
    return many >= LEAST ? { tool: 'rest', pixels: out, was: many, is: 0 } : null;
  }
  try {
    const { data } = clear({ ...now, left: 0, top: 0 }, [box.left, box.top, box.right, box.bottom]), out = { width: now.width, height: now.height, data }, place = cut(now, box), after = cut(out, box);
    let many = 0;
    for (let p = 0; p < place.width * place.height; p += 1) if (off(colorAt(place, p), colorAt(after, p)) > 6) many += 1;
    return many >= LEAST && many <= place.width * place.height * MOST ? { tool: 'rest', pixels: laidBack(now, after, box), was: many, is: 0 } : null;
  } catch { return null; }
}

/** From here on, over two pixels, a shadow has an edge; and a pixel that is so far from an even ground is a thing. */
const EDGE = 9, THING = 70;
/** How many pixels of a shadow break off hard, away from the thing itself. */
function hardIn(of: Pixels, ground: Rgb, isThing: Uint8Array): number {
  const { data, height, width } = of, beside = stepsTo((p) => isThing[p] === 1, width, height, 4);
  let many = 0;
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
    const p = y * width + x;
    if (beside[p]! < 4) continue;
    const step = Math.max(Math.abs(data[(p - 1) * 4 + 1]! - data[(p + 1) * 4 + 1]!), Math.abs(data[(p - width) * 4 + 1]! - data[(p + width) * 4 + 1]!));
    if (step >= EDGE && ground[1]! - data[p * 4 + 1]! < THING) many += 1;
  }
  return many;
}
/** All shadow of the thing at the place goes from the even ground, and the kit draws it one. */
function shadowAnew({ box, now }: MendAsk): Mended | null {
  const ground = evenGround(now), { data, height, width } = now;
  if (!ground) return null;
  const isAny = Uint8Array.from({ length: width * height }, (_, p) => { const own = colorAt(now, p), by = own.map((one, c) => ground[c]! - one), most = Math.max(...by.map(Math.abs)); return Number(most > THING || (most > 10 && Math.max(...by) - Math.min(...by) > 24)); });
  const { components, labels } = labelComponents(isAny, width, height, 8), here = new Set<number>();
  for (let y = box.top; y < box.bottom; y += 1) for (let x = box.left; x < box.right; x += 1) { const id = labels[y * width + x]!; if (id) here.add(id); }
  const [thing] = components.filter(({ id, pixels }) => here.has(id) && pixels > width * height * 0.002).sort((a, b) => b.pixels - a.pixels);
  if (!thing) return null;
  const mine = Uint8Array.from(labels, (id) => Number(id === thing.id));
  let left = width, right = 0, top = height, bottom = 0;
  mine.forEach((one, p) => { if (one) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); } });
  const alone: Pixels = { width: right - left, height: bottom - top, data: new Uint8ClampedArray((right - left) * (bottom - top) * 4) };
  // What the thing closes in is thing, too: a highlight is as light as the ground.
  const open = labelComponents(mine.map((one) => 1 - one), width, height, 4), out = copied(now), inside = new Set(open.components.filter(({ touchesFrame }) => !touchesFrame).map(({ id }) => id)), isThing = Uint8Array.from(mine, (one, p) => Number(one === 1 || inside.has(open.labels[p]!)));
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) alone.data[((y - top) * alone.width + x - left) * 4 + 3] = isThing[y * width + x] ? 255 : 0;
  const drawn = shadow({ ...alone, left, top, name: 'it' }), others = stepsTo((p) => labels[p]! > 0 && labels[p] !== thing.id, width, height, 3), reach = Math.round(Math.max(alone.width, alone.height) * 0.3), outside = stepsTo((p) => isThing[p] === 0, width, height, 3);
  for (let y = Math.max(0, top - reach); y < Math.min(height, bottom + reach); y += 1) for (let x = Math.max(0, left - reach); x < Math.min(width, right + reach); x += 1) {
    const p = y * width + x;
    if (others[p]! < 3 || (isThing[p] && outside[p]! > 2)) continue;
    const u = x - drawn.left, v = y - drawn.top, dark = u >= 0 && v >= 0 && u < drawn.width && v < drawn.height ? drawn.data[(v * drawn.width + u) * 4 + 3]! / 255 : 0;
    // The rim of the thing has light ground in it, that would shine on the shadow.
    let own = 0;
    if (isThing[p]) { let most = 1; for (let v2 = Math.max(0, y - 3); v2 <= Math.min(height - 1, y + 3); v2 += 1) for (let u2 = Math.max(0, x - 3); u2 <= Math.min(width - 1, x + 3); u2 += 1) if (isThing[v2 * width + u2]) most = Math.max(most, off(colorAt(now, v2 * width + u2), ground)); own = Math.min(1, off(colorAt(now, p), ground) / (most * 0.85)); }
    for (let c = 0; c < 3; c += 1) out.data[p * 4 + c] = isThing[p] ? data[p * 4 + c]! - (1 - own) * ground[c]! * dark : ground[c]! * (1 - dark);
  }
  const was = hardIn({ width, height, data }, ground, isAny), is = hardIn(out, ground, isAny);
  return was >= LEAST && is <= was * LEFT ? { tool: 'shadow', pixels: out, was, is } : null;
}

const TOOLS: Readonly<Record<FaultKind, readonly ((ask: MendAsk) => Mended | null)[]>> = {
  rim: [groundOut, fringeOut, photoBack], rest: [groundOut, restOut], color: [photoBack, fringeOut], shadow: [shadowAnew, restOut], torn: [restOut, groundOut],
};
/** What the tools of this fault make of the place, the likeliest first; empty when none of them has anything to do there. */
export const mendsOf = (ask: MendAsk): Mended[] => TOOLS[ask.kind].flatMap((tool) => { const made = tool(ask); return made ? [made] : []; });
