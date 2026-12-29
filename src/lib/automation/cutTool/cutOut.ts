/**
 * The tool `cutOut`: a thing out of a photo with the photo's own pixels, whole, with a clean rim, and with what code can say
 * about the cut. The finder is whoever calls's own (the free model of the app); an exact cut by an image model is asked for
 * only when the free one is refused.
 */
import { boxOf, cut, cutCover, isEmpty, scaled, sized, whole, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { cutOff, type Side } from '@/lib/automation/askChain/wholeness';
import { partOf, type Picture } from '@/lib/layer/fitToPlace';
import { outlineAtFullSize } from '@/lib/marketplace/outlineAtFullSize';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { BOX_EDGE, cutOutInBox, OUTLINE_EDGE, sharpenCut } from '@/lib/selection/boxCutout';
import { cutoutEdgeTiles } from '@/lib/selection/cutoutEdgeColor';

import { readCut, type CutReport } from './cutReport';

export type FindThing = (part: Pixels, signal: AbortSignal) => Promise<Uint8Array>;
export interface CutAsk {
  readonly photo: Pixels;
  /** In the words of the wish: for what is said about it, and for the exact cut. */
  readonly thing: string;
  /** Where to look, in pixels of the photo. */
  readonly box?: Box | null;
  readonly find: FindThing;
  /** A mask as large as the part it gets, or null when it cannot be had. Paid. */
  readonly exact?: (part: Pixels, thing: string, signal: AbortSignal) => Promise<Uint8Array | null>;
}
/** The thing alone, cut to its own box; `left` and `top` say where it lay in the photo. */
export interface CutThing { readonly thing: string; readonly left: number; readonly top: number; readonly pixels: Pixels; readonly report: CutReport; /** Small, with some of the old ground around it: what light it stood in. Alpha is what it covers. */ readonly seen: Picture }
export type Cut = (CutThing & {
  readonly ok: true;
  /** `yes`: no eyes are needed. `look`: somebody should look once. `no`: it cannot be used as it is. `say` tells why. */
  readonly use: 'yes' | 'look' | 'no';
  readonly say: readonly string[];
}) | { readonly ok: false; readonly say: string };

/** Around the box, as a share of its size: the finder needs some ground, and a box is rarely exact. */
const ROOM = 0.08, MORE_ROOM = 0.3, WIDENED = 2;
/** The finder's own grid: steps of the outline are as large as one of its cells. */
const GRID = 1024;
/** A part this small beside the largest is a crumb; and so much of a part must lie in the box to be meant. */
const CRUMB = 0.004, MEANT = 0.5;
/** An opening of this share of the thing is no doubt; and so near to the ground's color, in levels, it is ground. */
const OPENING = 0.02, LIKE_GROUND = 26;
/** The long side of the small picture that tells its light. */
const SEEN = 512;
/** Openings smaller than this share of the thing are doubts of the finder, not holes. */
const PINHOLE = 0.0004;

const SIDES: readonly Side[] = ['left', 'top', 'right', 'bottom'];
const roomy = (box: Box, by: number, photo: Size): Box => { const x = (box.right - box.left) * by, y = (box.bottom - box.top) * by; return within({ left: box.left - x, top: box.top - y, right: box.right + x, bottom: box.bottom + y }, photo); };

export async function cutOut({ box, exact, find, photo, thing }: CutAsk, signal: AbortSignal): Promise<Cut> {
  const asked = within(box ?? whole(photo), photo);
  if (isEmpty(asked) || Math.min(asked.right - asked.left, asked.bottom - asked.top) < 8) return { ok: false, say: `The box for “${thing}” lies outside the photo, which is ${photo.width.toString()}x${photo.height.toString()}.` };
  const tried: Kept[] = [], tryOut = (one: Found | null): boolean => { const made = one && finished(photo, thing, asked, one); if (made) tried.push(made); return made?.use === 'yes'; };
  const byModel = await found(photo, asked, find, signal);
  if (!tryOut(byModel) && !tryOut(await byGround(photo, asked, byModel, signal)) && exact) { const made = await cutByMask({ box, photo, thing }, exact, signal); if (made.ok) tried.push(made); }
  return tried.length ? tried.reduce((best, one) => (one.report.doubt < best.report.doubt ? one : best)) : { ok: false, say: `Nothing that stands out was found in the box for “${thing}”. Give a box around all of it.` };
}
type Kept = Cut & { readonly ok: true };

/** The same with a mask that whoever calls gets elsewhere: from an image model that cleared the ground. */
export async function cutByMask({ box, photo, thing }: Pick<CutAsk, 'box' | 'photo' | 'thing'>, exact: NonNullable<CutAsk['exact']>, signal: AbortSignal): Promise<Cut> {
  const asked = within(box ?? whole(photo), photo), area = roomy(asked, 0.25, photo), clear = await exact(cut(photo, area), thing, signal), mine = clear && meant(clear, area, asked);
  signal.throwIfAborted();
  return (mine && finished(photo, thing, asked, { ...mine, area, grid: GRID, agrees: null })) ?? { ok: false, say: `The image model did not show “${thing}” where it lies in the photo.` };
}

interface Found { readonly area: Box; readonly cover: Uint8Array; /** The long side of the grid it was found on. */ readonly grid: number; readonly loose: number; /** How far two looks at different parts of the photo say the same, 0 to 1. */ readonly agrees: number | null }

/** Looked for twice, near and with more room: what both see is sure, and where they part somebody has to look. */
async function found(photo: Pixels, asked: Box, find: FindThing, signal: AbortSignal): Promise<Found | null> {
  let area = roomy(asked, ROOM, photo), best: { readonly cover: Uint8Array; readonly loose: number } | null = null;
  for (let again = 0; ; again += 1) {
    const raw = await find(cut(photo, area), signal);
    signal.throwIfAborted();
    best = meant(raw, area, asked);
    const at = best && boxOf(best.cover, area.right - area.left), size = { width: area.right - area.left, height: area.bottom - area.top };
    if (!at || again >= WIDENED) break;
    // It runs into a side that is not the end of the photo: the box was too small there.
    const hits = SIDES.filter((side) => (side === 'left' ? area.left > 0 && at.left <= 1 : side === 'top' ? area.top > 0 && at.top <= 1 : side === 'right' ? area.right < photo.width && at.right >= size.width - 1 : area.bottom < photo.height && at.bottom >= size.height - 1));
    if (!hits.length) break;
    const x = Math.round(size.width * MORE_ROOM), y = Math.round(size.height * MORE_ROOM);
    area = within({ left: area.left - (hits.includes('left') ? x : 0), top: area.top - (hits.includes('top') ? y : 0), right: area.right + (hits.includes('right') ? x : 0), bottom: area.bottom + (hits.includes('bottom') ? y : 0) }, photo);
  }
  if (!best) return null;
  const wide = roomy(asked, MORE_ROOM, photo), again = meant(await find(cut(photo, wide), signal), wide, asked);
  signal.throwIfAborted();
  return { area, ...best, grid: GRID, agrees: again ? sameAs(best.cover, area, again.cover, wide) : 0 };
}

/** By color and edges against the ground around the box: finds what the model takes for a ground with a print on it, a book or a shirt. */
async function byGround(photo: Pixels, asked: Box, byModel: Found | null, signal: AbortSignal): Promise<Found | null> {
  const area = roomy(asked, 0.25, photo), part = cut(photo, area), copy = (edge: number): Small => { const { data, height, width } = scaled(part, edge); return { width, height, data: new Uint8Array(data.buffer) }; }, small = copy(BOX_EDGE), larger = copy(OUTLINE_EDGE), by = small.width / part.width;
  const look = async (box: Box): Promise<Uint8Array | null> => {
    const x = Math.round((box.left - area.left) * by), y = Math.round((box.top - area.top) * by), thing = await cutOutInBox(small, { x, y, width: Math.round((box.right - area.left) * by) - x, height: Math.round((box.bottom - area.top) * by) - y });
    signal.throwIfAborted();
    return thing && sharpenCut(larger, thing, small.width, small.height).map((value) => value * 255);
  };
  const first = await look(asked), second = first && await look(roomy(asked, 0.05, photo));
  if (!first) return null;
  const gray: Pixels = { width: larger.width, height: larger.height, data: new Uint8ClampedArray(first.length * 4) };
  first.forEach((value, p) => { gray.data[p * 4 + 3] = value; });
  const full = sized(gray, part).data, found = meant(Uint8Array.from({ length: part.width * part.height }, (_, p) => full[p * 4 + 3]!), area, asked), at: Box = { left: 0, top: 0, right: larger.width, bottom: larger.height };
  if (found && byModel) openAsIn(byModel, part, area, asked, found.cover);
  return found && { ...found, area, grid: OUTLINE_EDGE, agrees: second ? sameAs(first, at, second, at) : 0 };
}
/** What lies in a ring or a handle is all around it thing, and colors alone take it for one: where the model saw an opening and the ground's own color shows, it is open. */
function openAsIn({ area: at, cover: seen }: Found, part: Pixels, area: Box, asked: Box, cover: Uint8Array): void {
  const width = at.right - at.left, open = labelComponents(seen.map((value) => Number(value < 128)), width, at.bottom - at.top, 4), most = seen.reduce((n, value) => n + Number(value >= 128), 0);
  const large = open.components.filter(({ pixels, touchesFrame }) => !touchesFrame && pixels > most * OPENING), sums = new Map(large.map(({ id }) => [id, [0, 0, 0, 0]])), around = [0, 0, 0, 0];
  const add = (sum: number[], p: number): void => { for (let c = 0; c < 3; c += 1) sum[c]! += part.data[p * 4 + c]!; sum[3]! += 1; };
  const each = (visit: (p: number, id: number, isOutside: boolean) => void): void => { for (let y = area.top; y < area.bottom; y += 1) for (let x = area.left; x < area.right; x += 1) visit((y - area.top) * part.width + x - area.left, x >= at.left && x < at.right && y >= at.top && y < at.bottom ? open.labels[(y - at.top) * width + x - at.left]! : 0, x < asked.left || x >= asked.right || y < asked.top || y >= asked.bottom); };
  each((p, id, isOutside) => { const sum = sums.get(id); if (sum) add(sum, p); else if (isOutside) add(around, p); });
  const same = new Set([...sums].filter(([, sum]) => around[3]! > 0 && Math.max(...[0, 1, 2].map((c) => Math.abs(sum[c]! / sum[3]! - around[c]! / around[3]!))) < LIKE_GROUND).map(([id]) => id));
  if (same.size) each((p, id) => { if (same.has(id)) cover[p] = 0; });
}
type Small = Parameters<typeof cutOutInBox>[0];

/** Of what was found only what lies in the box; crumbs go, and pinholes are closed. */
function meant(raw: Uint8Array, area: Box, asked: Box): { readonly cover: Uint8Array; readonly loose: number } | null {
  const width = area.right - area.left, height = area.bottom - area.top;
  if (raw.length !== width * height) return null;
  const { components, labels } = labelComponents(raw.map((value) => Number(value >= 128)), width, height), inBox = new Uint32Array(components.length + 1);
  for (let p = 0; p < raw.length; p += 1) if (labels[p]) { const x = p % width + area.left, y = Math.floor(p / width) + area.top; if (x >= asked.left && x < asked.right && y >= asked.top && y < asked.bottom) inBox[labels[p]!]! += 1; }
  const mine = components.filter(({ id, pixels }) => inBox[id]! >= pixels * MEANT), largest = Math.max(0, ...mine.map(({ pixels }) => pixels));
  if (largest < 24) return null;
  const kept = new Set(mine.filter(({ pixels }) => pixels >= largest * CRUMB).map(({ id }) => id)), cover = raw.slice(), near = nearTo(labels, kept, width, height);
  for (let p = 0; p < cover.length; p += 1) if (labels[p] ? !kept.has(labels[p]!) : !near[p]) cover[p] = 0;
  const open = labelComponents(cover.map((value) => Number(value < 128)), width, height, 4), small = new Set(open.components.filter(({ pixels, touchesFrame }) => !touchesFrame && pixels < largest * PINHOLE).map(({ id }) => id));
  if (small.size) for (let p = 0; p < cover.length; p += 1) if (small.has(open.labels[p]!)) cover[p] = 255;
  return { cover, loose: components.length - kept.size };
}
/** What fades out beside a part that stays belongs to it; a haze farther away does not. */
function nearTo(labels: Int32Array, kept: ReadonlySet<number>, width: number, height: number): Uint8Array {
  const by = Math.max(3, Math.round(Math.max(width, height) * 0.02)), one = Uint8Array.from(labels, (id) => Number(kept.has(id)));
  const spread = (from: Uint8Array, long: number, many: number, step: number, next: number): Uint8Array => {
    const out = new Uint8Array(from.length);
    for (let l = 0; l < many; l += 1) {
      for (let i = 0, p = l * next, left = 0; i < long; i += 1, p += step) { left = from[p] ? by + 1 : left - 1; if (left > 0) out[p] = 1; }
      for (let i = long - 1, p = l * next + i * step, left = 0; i >= 0; i -= 1, p -= step) { left = from[p] ? by + 1 : left - 1; if (left > 0) out[p] = 1; }
    }
    return out;
  };
  return spread(spread(one, width, height, 1, width), height, width, width, 1);
}
/** What both have, of what either has. */
function sameAs(one: Uint8Array, at: Box, other: Uint8Array, there: Box): number {
  let both = 0, either = 0;
  const wide = there.right - there.left, width = at.right - at.left;
  for (let y = Math.min(at.top, there.top); y < Math.max(at.bottom, there.bottom); y += 1) for (let x = Math.min(at.left, there.left); x < Math.max(at.right, there.right); x += 1) {
    const a = x >= at.left && x < at.right && y >= at.top && y < at.bottom && one[(y - at.top) * width + x - at.left]! >= 128, b = x >= there.left && x < there.right && y >= there.top && y < there.bottom && other[(y - there.top) * wide + x - there.left]! >= 128;
    if (a || b) either += 1;
    if (a && b) both += 1;
  }
  return either ? both / either : 0;
}

/** The outline on the photo's own edge, the old ground out of the rim, and the report. */
function finished(photo: Pixels, thing: string, asked: Box, { agrees, area, cover: rough, grid, loose }: Found): Kept | null {
  const part = cut(photo, area), size: Size = part, rgba = new Uint8Array(part.data.buffer), cover = outlineAtFullSize({ ...size, rgba }, rough, grid) ?? rough, box = boxOf(cover, size.width, 1);
  if (!box) return null;
  const clean: Pixels = { ...size, data: part.data.slice() };
  for (const { pixels, rect } of cutoutEdgeTiles({ ...size, rgba, kept: cover })) for (let y = 0; y < rect.h; y += 1) clean.data.set(pixels.subarray(y * rect.w * 4, (y + 1) * rect.w * 4), ((rect.y + y) * size.width + rect.x) * 4);
  const pixels = cut(clean, box), alpha = cutCover(cover, size.width, box);
  for (let p = 0; p < alpha.length; p += 1) pixels.data[p * 4 + 3] = Math.round(pixels.data[p * 4 + 3]! * alpha[p]! / 255);
  const full = new Uint8Array(photo.width * photo.height);
  for (let y = 0; y < size.height; y += 1) full.set(cover.subarray(y * size.width, (y + 1) * size.width), (y + area.top) * photo.width + area.left);
  const { report, say, use } = readCut({ byModel: grid === GRID, photo: part, clean, cover, area, asked, thing, agrees, loose, ends: cutOff(full, photo), touches: SIDES.filter((side) => (side === 'left' ? area.left > 0 && box.left <= 1 : side === 'top' ? area.top > 0 && box.top <= 1 : side === 'right' ? area.right < photo.width && box.right >= size.width - 1 : area.bottom < photo.height && box.bottom >= size.height - 1)) });
  const seen = partOf({ ...size, data: rgba }, { x: 0, y: 0, w: size.width, h: size.height }, Math.min(1, SEEN / Math.max(size.width, size.height)), Float32Array.from(cover, (value) => value / 255));
  return { ok: true, seen, thing, left: area.left + box.left, top: area.top + box.top, pixels, report, use, say };
}
