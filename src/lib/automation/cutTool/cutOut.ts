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
import { dimensionText } from '@/lib/shell/copyFormat';

import { readCut, SURE, type CutReport } from './cutReport';
import { grown } from './grown';

export type FindThing = (part: Pixels, signal: AbortSignal) => Promise<Uint8Array>;
export interface CutAsk {
  readonly photo: Pixels;
  /** In the words of the wish: for what is said about it, and for the exact cut. */
  readonly thing: string;
  /** Where to look, in pixels of the photo. */
  readonly box?: Box | null;
  readonly find: FindThing;
  /** A mask as large as the part it gets, or null when it cannot be had. Paid: only asked when each free cut is a `no`. Whoever looked at a `look` and saw that it is wrong gives this one as `find`. */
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
/** So many steps of the finder's grid from its outline a thing's inside begins; there what is less than solid is pale, unless it is quite clear, and pale spots are small below this share of it. An opening smaller than this share of the thing is a doubt of the finder; so near to the ground's color, in levels, it is ground, and a single pixel must be nearer; and gaps of so many steps of the grid in what is around it are the finder's. */
const RIM = 4, SOLID = 230, QUITE_CLEAR = 20, SPOTS = 0.05, OPENING = 0.001, LIKE_GROUND = 26, JUST_GROUND = 8, GAP = 2;
/** The long side of the small picture that tells its light. */
const SEEN = 512;
/** Openings smaller than this share of the thing are doubts of the finder, not holes. */
const PINHOLE = 0.0004;

const SIDES: readonly Side[] = ['left', 'top', 'right', 'bottom'];
const roomy = (box: Box, by: number, photo: Size): Box => { const x = (box.right - box.left) * by, y = (box.bottom - box.top) * by; return within({ left: box.left - x, top: box.top - y, right: box.right + x, bottom: box.bottom + y }, photo); };

export async function cutOut({ box, exact, find, photo, thing }: CutAsk, signal: AbortSignal): Promise<Cut> {
  const asked = within(box ?? whole(photo), photo);
  if (isEmpty(asked) || Math.min(asked.right - asked.left, asked.bottom - asked.top) < 8) return { ok: false, say: `The box for “${thing}” lies outside the photo, which is ${dimensionText(photo.width, photo.height)}.` };
  const tried: Kept[] = [], isClean = (one: Found, agrees: number | null): boolean => { const made = finished(photo, thing, asked, one, agrees); if (made) tried.push(made); return made?.use === 'yes'; };
  // Looked for twice, near and with more room. What two looks see alike is sure; where they part, the colors are the third opinion.
  const byModel = await looks(photo, asked, find, signal), same = byModel.length > 1 ? sameAs(byModel[0]!, byModel[1]!) : 0, sure = same >= SURE && byModel.some((one) => isClean(one, same));
  if (!sure) {
    const colors = await byGround(photo, asked, byModel, signal), third = byModel.map((one) => (colors ? sameAs(one, colors) : 0)), most = Math.max(0, ...third);
    // The finder sees the outline best, and the colors what is inside of it.
    const [near, wide] = byModel, vote = near && wide && colors && voted([near, wide, colors], photo, asked);
    if (vote) isClean(filledBy(vote, colors), Math.max(same, most));
    if (same < SURE) byModel.forEach((one, n) => { isClean(colors ? filledBy(one, colors) : one, Math.max(same, third[n]!)); });
    if (colors) {
      // The model may see only the print of a book or a shirt: then the colors have to agree with themselves.
      const wider = most < SURE ? await byGround(photo, roomy(asked, 0.05, photo), byModel, signal) : null;
      isClean(colors, wider ? Math.max(most, sameAs(colors, wider)) : most);
    }
    if (exact && tried.every(({ use }) => use === 'no')) { const made = await cutByMask({ box, photo, thing }, exact, signal); if (made.ok) tried.push(made); }
  }
  return tried.length ? tried.reduce((best, one) => (one.report.doubt < best.report.doubt ? one : best)) : { ok: false, say: `Nothing that stands out was found in the box for “${thing}”. Give a box around all of it.` };
}
type Kept = Cut & { readonly ok: true };

/** The same with a mask that whoever calls gets elsewhere: from an image model that cleared the ground. */
export async function cutByMask({ box, photo, thing }: Pick<CutAsk, 'box' | 'photo' | 'thing'>, exact: NonNullable<CutAsk['exact']>, signal: AbortSignal): Promise<Cut> {
  const asked = within(box ?? whole(photo), photo), area = roomy(asked, 0.25, photo), clear = await exact(cut(photo, area), thing, signal), mine = clear && meant(clear, area, asked);
  signal.throwIfAborted();
  return (mine && finished(photo, thing, asked, { ...mine, area, grid: GRID }, null)) ?? { ok: false, say: `The image model did not show “${thing}” where it lies in the photo.` };
}

interface Found { readonly area: Box; readonly cover: Uint8Array; /** The long side of the grid it was found on. */ readonly grid: number; readonly loose: number; /** The share of it that the finder saw through and its colors filled. */ readonly filled?: number }

/** The finder's looks at it, near and with more room; print on a thing is ground to the one and not to the other. */
async function looks(photo: Pixels, asked: Box, find: FindThing, signal: AbortSignal): Promise<readonly Found[]> {
  let area = roomy(asked, ROOM, photo), best: ReturnType<typeof meant> = null;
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
  const wide = roomy(asked, MORE_ROOM, photo), again = meant(await find(cut(photo, wide), signal), wide, asked);
  signal.throwIfAborted();
  return [...(best ? [{ ...best, area, grid: GRID }] : []), ...(again ? [{ ...again, area: wide, grid: GRID }] : [])];
}

/** By color and edges against the ground around the box: finds what the model takes for a ground with a print on it, a book or a shirt. */
async function byGround(photo: Pixels, asked: Box, byModel: readonly Found[], signal: AbortSignal): Promise<Found | null> {
  const area = roomy(asked, 0.25, photo), part = cut(photo, area), copy = (edge: number): Small => { const { data, height, width } = scaled(part, edge); return { width, height, data: new Uint8Array(data.buffer) }; }, small = copy(BOX_EDGE), larger = copy(OUTLINE_EDGE), by = small.width / part.width;
  const x = Math.round((asked.left - area.left) * by), y = Math.round((asked.top - area.top) * by), thing = await cutOutInBox(small, { x, y, width: Math.round((asked.right - area.left) * by) - x, height: Math.round((asked.bottom - area.top) * by) - y });
  signal.throwIfAborted();
  if (!thing) return null;
  const gray: Pixels = { width: larger.width, height: larger.height, data: new Uint8ClampedArray(larger.width * larger.height * 4) };
  sharpenCut(larger, thing, small.width, small.height).forEach((value, p) => { gray.data[p * 4 + 3] = value * 255; });
  const full = sized(gray, part).data, found = meant(Uint8Array.from({ length: part.width * part.height }, (_, p) => full[p * 4 + 3]!), area, asked);
  if (found && byModel.length) {
    const open = byModel.map((one) => openIn(one, part, area, asked));
    for (let p = 0; p < found.cover.length; p += 1) if (open.every((one) => one[p])) found.cover[p] = 0;
  }
  return found && { ...found, area, grid: OUTLINE_EDGE };
}
/** What lies in a ring or a handle is all around it thing, and colors alone take it for one: where each look of the model saw an opening and the ground's own color shows, it is open. White print on white paper is ground to one look, not to both. */
function openIn({ area: at, cover: seen, grid }: Found, part: Pixels, area: Box, asked: Box): Uint8Array {
  // A thin chain has gaps in the model's eyes: they are closed before one asks what it encloses.
  const width = at.right - at.left, height = at.bottom - at.top, gap = Math.ceil(GAP * Math.max(width, height) / grid), open = labelComponents(grown(seen.map((value) => Number(value >= 128)), width, height, gap).map((value) => 1 - value), width, height, 4);
  const most = seen.reduce((n, value) => n + Number(value >= 128), 0), sums = new Map(open.components.filter(({ pixels, touchesFrame }) => !touchesFrame && pixels > most * OPENING).map(({ id }) => [id, [0, 0, 0, 0]])), around = [0, 0, 0, 0];
  const each = (visit: (p: number, there: number, isOutside: boolean) => void): void => { for (let y = area.top; y < area.bottom; y += 1) for (let x = area.left; x < area.right; x += 1) visit((y - area.top) * part.width + x - area.left, x >= at.left && x < at.right && y >= at.top && y < at.bottom ? (y - at.top) * width + x - at.left : -1, x < asked.left || x >= asked.right || y < asked.top || y >= asked.bottom); };
  each((p, there, isOutside) => { const sum = sums.get(there < 0 ? 0 : open.labels[there]!) ?? (isOutside ? around : null); if (sum) { for (let c = 0; c < 3; c += 1) sum[c]! += part.data[p * 4 + c]!; sum[3]! += 1; } });
  const isGround = (p: number): boolean => around[3]! > 0 && [0, 1, 2].every((c) => Math.abs(part.data[p * 4 + c]! - around[c]! / around[3]!) < JUST_GROUND), same = new Set([...sums].filter(([, sum]) => around[3]! > 0 && Math.max(...[0, 1, 2].map((c) => Math.abs(sum[c]! / sum[3]! - around[c]! / around[3]!))) < LIKE_GROUND).map(([id]) => id));
  const inside = grown(Uint8Array.from(open.labels, (id) => Number(same.has(id))), width, height, gap + 1), beside = grown(seen.map((value) => Number(value >= 128)), width, height, gap * 2);
  const out = new Uint8Array(part.width * part.height);
  // The links of a chain are too small for an opening of their own: close to it, what has just the ground's color is ground.
  each((p, there) => { if (there >= 0 && (inside[there] ? seen[there]! < 128 : beside[there] && seen[there]! < 64 && isGround(p))) out[p] = 1; });
  return out;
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
  return grown(Uint8Array.from(labels, (id) => Number(kept.has(id))), width, height, Math.max(3, Math.round(Math.max(width, height) * 0.02)));
}
/** What at least two of three say of each pixel: the one sees print as ground, another loses a handle, the third takes a cord along. */
function voted(all: readonly [Found, Found, Found], photo: Size, asked: Box): Found | null {
  const area = within({ left: Math.min(...all.map((one) => one.area.left)), top: Math.min(...all.map((one) => one.area.top)), right: Math.max(...all.map((one) => one.area.right)), bottom: Math.max(...all.map((one) => one.area.bottom)) }, photo), width = area.right - area.left, raw = new Uint8Array(width * (area.bottom - area.top));
  const says = ({ area: at, cover }: Found, x: number, y: number): number => (x >= at.left && x < at.right && y >= at.top && y < at.bottom ? cover[(y - at.top) * (at.right - at.left) + x - at.left]! : 0);
  for (let p = 0; p < raw.length; p += 1) { const x = p % width + area.left, y = Math.floor(p / width) + area.top, a = says(all[0], x, y), b = says(all[1], x, y), c = says(all[2], x, y); raw[p] = Math.max(Math.min(a, b), Math.min(Math.max(a, b), c)); }
  const mine = meant(raw, area, asked);
  return mine && { ...mine, area, grid: GRID };
}
/** Pale parts of a thing are see-through to the finder: away from its outer rim it is as solid as its colors say, and small pale spots are solid in any case. An opening is quite clear, not pale. */
function filledBy(one: Found, colors: Found): Found {
  const { area, cover, grid } = one, width = area.right - area.left, height = area.bottom - area.top, { components, labels } = labelComponents(cover.map((value) => Number(value < 128)), width, height, 4), outside = new Set(components.filter(({ touchesFrame }) => touchesFrame).map(({ id }) => id));
  const rim = grown(Uint8Array.from(labels, (id) => Number(outside.has(id))), width, height, Math.ceil(RIM * Math.max(width, height) / grid)), out = cover.slice(), wide = colors.area.right - colors.area.left, seen = new Float64Array(components.length + 1), sizes = new Float64Array(components.length + 1);
  for (let p = 0; p < cover.length; p += 1) { seen[labels[p]!]! += cover[p]!; sizes[labels[p]!]! += 1; }
  const isPale = (p: number): boolean => !rim[p] && cover[p]! < SOLID && (!labels[p] || seen[labels[p]!]! / sizes[labels[p]!]! > QUITE_CLEAR);
  let all = 0, filled = 0, pale = 0;
  for (let p = 0; p < cover.length; p += 1) { if (cover[p]! >= 128) all += 1; if (isPale(p)) pale += 1; }
  const areSpots = pale < all * SPOTS;
  for (let p = 0; p < out.length; p += 1) {
    if (rim[p]) continue;
    const x = p % width + area.left, y = Math.floor(p / width) + area.top, isIn = x >= colors.area.left && x < colors.area.right && y >= colors.area.top && y < colors.area.bottom, says = areSpots && isPale(p) ? 255 : isIn ? colors.cover[(y - colors.area.top) * wide + x - colors.area.left]! : 0;
    if (says > out[p]!) { if (says - out[p]! > 64) filled += 1; out[p] = says; }
  }
  return { ...one, cover: out, filled: all ? filled / all : 0 };
}
/** The share of what either has that both have. What is thinner than a step of the grids they were found on is no difference: a chain is a few pixels wide. */
function sameAs(one: Found, other: Found): number {
  const all: Box = { left: Math.min(one.area.left, other.area.left), top: Math.min(one.area.top, other.area.top), right: Math.max(one.area.right, other.area.right), bottom: Math.max(one.area.bottom, other.area.bottom) }, width = all.right - all.left, height = all.bottom - all.top;
  const solid = ({ area, cover }: Found): Uint8Array => { const out = new Uint8Array(width * height), wide = area.right - area.left; for (let p = 0; p < cover.length; p += 1) if (cover[p]! >= 128) out[(Math.floor(p / wide) + area.top - all.top) * width + p % wide + area.left - all.left] = 1; return out; };
  const step = Math.ceil(1.5 * Math.max(...[one, other].map(({ area, grid }) => Math.max(area.right - area.left, area.bottom - area.top) / grid))), a = solid(one), b = solid(other), nearA = grown(a, width, height, step), nearB = grown(b, width, height, step);
  let apart = 0, either = 0;
  for (let p = 0; p < a.length; p += 1) { if (a[p] || b[p]) either += 1; if ((a[p] && !nearB[p]) || (b[p] && !nearA[p])) apart += 1; }
  return either ? 1 - apart / either : 0;
}

/** The outline on the photo's own edge, the old ground out of the rim, and the report. */
function finished(photo: Pixels, thing: string, asked: Box, { area, cover: rough, filled = 0, grid, loose }: Found, agrees: number | null): Kept | null {
  const part = cut(photo, area), size: Size = part, rgba = new Uint8Array(part.data.buffer), cover = outlineAtFullSize({ ...size, rgba }, rough, grid) ?? rough, box = boxOf(cover, size.width, 1);
  if (!box) return null;
  const clean: Pixels = { ...size, data: part.data.slice() };
  for (const { pixels, rect } of cutoutEdgeTiles({ ...size, rgba, kept: cover })) for (let y = 0; y < rect.h; y += 1) clean.data.set(pixels.subarray(y * rect.w * 4, (y + 1) * rect.w * 4), ((rect.y + y) * size.width + rect.x) * 4);
  const pixels = cut(clean, box), alpha = cutCover(cover, size.width, box);
  for (let p = 0; p < alpha.length; p += 1) pixels.data[p * 4 + 3] = Math.round(pixels.data[p * 4 + 3]! * alpha[p]! / 255);
  const full = new Uint8Array(photo.width * photo.height);
  for (let y = 0; y < size.height; y += 1) full.set(cover.subarray(y * size.width, (y + 1) * size.width), (y + area.top) * photo.width + area.left);
  const { report, say, use } = readCut({ byModel: grid === GRID, photo: part, cover, area, asked, thing, agrees, filled, loose, ends: cutOff(full, photo), touches: SIDES.filter((side) => (side === 'left' ? area.left > 0 && box.left <= 1 : side === 'top' ? area.top > 0 && box.top <= 1 : side === 'right' ? area.right < photo.width && box.right >= size.width - 1 : area.bottom < photo.height && box.bottom >= size.height - 1)) });
  const seen = partOf({ ...size, data: rgba }, { x: 0, y: 0, w: size.width, h: size.height }, Math.min(1, SEEN / Math.max(size.width, size.height)), Float32Array.from(cover, (value) => value / 255));
  return { ok: true, seen, thing, left: area.left + box.left, top: area.top + box.top, pixels, report, use, say };
}
