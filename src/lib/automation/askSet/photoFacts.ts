/** What the device knows of one photo before anything is asked: the product alone, whether it is whole, the light on it, and whether the photo has a place in a set. */
import { regions } from '@/lib/automation/agent/creativePartner/regions/paperOfPhoto';
import { lifted } from '@/lib/automation/askChain/lifted';
import { boxOf, cut, cutCover, scaled, sized } from '@/lib/automation/askChain/picture';
import { stepsTo } from '@/lib/automation/askChain/stepsTo';
import { cutOff } from '@/lib/automation/askChain/wholeness';

import { BY_GROUND, PLAIN_DOUBT } from './byGround';
import { plainAside, type PlainCutter } from './plainAside';
import type { ProductCut } from './productCut';

import { isMostLost } from './mostLost';
import { fewer, luma, measureSetPhoto, offBy, tintOf } from './measure';
import type { Box, NotForSet, Own, PhotoFacts, Pixels, Rgb, SetFacts, Size } from './types';

const SOLID = 128;
/** Loose bits smaller than this share of the product, and further than this from its largest part, are none of it. */
const BIT = 0.004, FAR = 0.06;
/** A product that covers more of its photo than this has no ground around it: a poster, a page, a close view of cloth. */
const FILLS = 0.9;
/** More of its inside than this unsure, and nobody can tell what the product is. */
const UNSURE = 0.22;

/** The parts of a mask, the largest first, as lists of pixels. */
const partsOf = (cover: Uint8Array, width: number): number[][] => regions((p) => cover[p]! >= SOLID, cover.keys(), width, cover.length).sort((a, b) => b.length - a.length);

/** A part that reaches the edge of the photo. */
const isAtEdge = (part: number[], width: number, count: number): boolean => part.some((p) => p % width === 0 || p % width === width - 1 || p < width || p >= count - width);
/** Parts are found on a mask no larger than this: a speck that is not seen there is none. */
const LOOKED = 900;
/** Without specks. What is small but lies at the product, or is one of several like it, stays. */
export function withoutBits(cover: Uint8Array, width: number): { readonly cover: Uint8Array; readonly pieces: number } {
  const height = cover.length / width, step = Math.max(1, Math.ceil(Math.max(width, height) / LOOKED)), wide = Math.ceil(width / step), small = fewer(cover, width, wide, Math.ceil(height / step), 1 / step);
  const parts = partsOf(small, wide), [first] = parts;
  if (!first) return { cover, pieces: 0 };
  const box = { left: wide, top: wide * height, right: 0, bottom: 0 };
  for (const p of first) { const x = p % wide, y = (p - x) / wide; box.left = Math.min(box.left, x); box.right = Math.max(box.right, x); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y); }
  const near = Math.max(box.right - box.left, box.bottom - box.top) * FAR;
  const bits = parts.filter((part) => { if (part.length >= first.length * BIT) return false; const p = part[0]!, x = p % wide, y = (p - x) / wide; return x < box.left - near || x > box.right + near || y < box.top - near || y > box.bottom + near || part.length < first.length * BIT / 10; });
  if (!bits.length) return { cover, pieces: parts.length };
  const out = cover.slice(), stays = new Uint8Array(small.length), gone = new Set(bits);
  for (const part of parts) if (!gone.has(part)) for (const p of part) stays[p] = 1;
  // With the soft rim around each, but nothing of what stays.
  for (const part of bits) for (const p of part) { const x = p % wide, y = (p - x) / wide; for (let j = y - 2; j <= y + 2; j += 1) for (let i = x - 2; i <= x + 2; i += 1) { if (i < 0 || i >= wide || j < 0 || j * wide >= small.length || stays[j * wide + i]) continue; for (let v = j * step; v < Math.min(height, (j + 1) * step); v += 1) out.fill(0, v * width + i * step, v * width + Math.min(width, (i + 1) * step)); } }
  return { cover: out, pieces: parts.length - bits.length };
}

/** For each place of `mask` the share of what is set within `by` steps around it. */
function shareAround(mask: Uint8Array, wide: number, by: number): Float32Array {
  const high = mask.length / wide, sums = new Uint32Array((wide + 1) * (high + 1)), out = new Float32Array(mask.length);
  for (let y = 0; y < high; y += 1) for (let x = 0, row = 0; x < wide; x += 1) { row += mask[y * wide + x]!; sums[(y + 1) * (wide + 1) + x + 1] = sums[y * (wide + 1) + x + 1]! + row; }
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) {
    const l = Math.max(0, x - by), r = Math.min(wide, x + by + 1), t = Math.max(0, y - by), b = Math.min(high, y + by + 1);
    out[y * wide + x] = (sums[b * (wide + 1) + r]! - sums[t * (wide + 1) + r]! - sums[b * (wide + 1) + l]! + sums[t * (wide + 1) + l]!) / ((r - l) * (b - t));
  }
  return out;
}

/** A hole that shows another color than the ground does shows the product: a light part that the model took for ground. */
const OTHER = 14;
/** So far from the color of the ground, whatever its brightness, and it is no shadow. */
const HUE = 8;
/** Of these, this share is enough within so many steps of a place that has all of it. */
const WEAK = 0.5, REACH = 14, BLOCK = 7, GLOW = 0.6, SPOT = 0.012, BEGUN = 0.5, SHARP = 8;
/** No shadow is brighter than its ground, and no even ground so much brighter in one place. */
const BRIGHTER = 60;
/** Gaps up to this share of the photo are closed when nothing in the product is open. */
const GAP = 0.02;
/** Fills what is no opening. `ground`: the color around the product, when it is one color. `isClosed`: somebody has seen that nothing in the product is open. */
export function withoutFalseHoles(cover: Uint8Array, photo: Pixels, ground: Rgb | null, isClosed = false): Uint8Array {
  const { height, width } = photo, by = Math.min(1, LOOKED / Math.max(width, height)), wide = Math.max(1, Math.round(width * by)), high = Math.max(1, Math.round(height * by)), { data } = sized(photo, { width: wide, height: high }), small = fewer(cover, width, wide, high, by), isIn = new Uint8Array(wide * high);
  const fill = (p: number): void => { isIn[p] = 1; small[p] = 255; }, open = (): Uint8Array => small.map((v) => 255 - v);
  if (isClosed) {
    const gap = Math.round(LOOKED * GAP), near = stepsTo((p) => small[p]! >= SOLID, wide, high, gap + 1), shut = Uint8Array.from(near, (steps) => (steps > gap ? 255 : 0));
    for (const part of partsOf(shut, wide)) if (!isAtEdge(part, wide, shut.length)) for (const p of part) shut[p] = 0;
    const inside = stepsTo((p) => shut[p]! > 0, wide, high, gap + 1);
    for (let p = 0; p < small.length; p += 1) if (inside[p]! > gap && small[p]! < 255) fill(p);
  }
  const box = boxOf(small, wide, SOLID);
  if (!box) return cover;
  const isBeside = (p: number): boolean => { const x = p % wide, y = (p - x) / wide; return x < box.left || x >= box.right || y < box.top || y >= box.bottom; };
  if (ground) {
    // What has another hue than the ground is no ground and no shadow on it, also where the hole is open to the side. It has to be thick by itself somewhere, or it is the fringe that a photo has along its edges; around such a place less of a difference is enough, so that it ends where the thing ends.
    const light = Math.max(1, luma(ground)), otherBy = new Float32Array(small.length);
    for (let p = 0; p < small.length; p += 1) {
      if (small[p]! >= SOLID) continue;
      const rgb = [data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!] as const, k = luma(rgb) / light;
      otherBy[p] = Math.max((luma(rgb) - light) / BRIGHTER, ...rgb.map((v, c) => Math.abs(v - k * ground[c]!) / (HUE * Math.max(1, k))));
    }
    /** What is left of the places where `by` is passed when all that is thinner than `thick` steps to each side goes. */
    const thicker = (by: number, thick: number): ((p: number) => boolean) => { const deep = stepsTo((p) => otherBy[p]! <= by, wide, high, thick + 1), whole = stepsTo((p) => deep[p]! > thick, wide, high, thick + 1); return (p) => whole[p]! <= thick && otherBy[p]! > by; };
    const isSeed = thicker(1, 3), isWeak = thicker(WEAK, 1), reach = stepsTo(isSeed, wide, high, REACH + 1), apart = (p: number): number => offBy(data, p, ground);
    // A glow or a soft shadow beside the thing has a hint of its hue, and far less of its color.
    const seeds = Array.from(small.keys()).filter(isSeed).map(apart).sort((l, r) => l - r), least = (seeds[Math.floor(seeds.length / 4)] ?? 0) * GLOW;
    const found = Uint8Array.from(small, (v, p) => (v < SOLID && reach[p]! <= REACH && isWeak(p) && apart(p) > least ? 255 : 0)), whole = Uint8Array.from(small, (v) => (v >= SOLID ? 1 : 0)), size = whole.reduce((sum, v) => sum + v, 0);
    /** By how much the color jumps where a part ends at the ground, in the middle of all such places. A thing has an edge; a shadow that took on some of a thing's color fades out. */
    const sharpness = (part: number[]): number => {
      const isPart = new Set(part), jumps: number[] = [];
      for (const p of part) for (const step of [1, -1, wide, -wide]) {
        const q = p + step * 3;
        if (isPart.has(p + step) || q < 0 || q >= small.length || isPart.has(q) || small[p + step]! >= 25 || small[q]! >= 25) continue;
        jumps.push(offBy(data, p, data.subarray(q * 4)));
      }
      return jumps.length ? jumps.sort((l, r) => l - r)[jumps.length >> 1]! : 255;
    };
    // A tiny place is a spot of the shadow with a hue of its own.
    for (const part of partsOf(found, wide)) {
      const inside = part.filter((p) => !isBeside(p));
      // A part that begins within the bounds of what was found goes on to its own end; what mostly lies beside them is a reflection or another thing.
      const kept = inside.length > part.length * BEGUN ? part : inside;
      if (kept.length > size * SPOT && sharpness(kept) >= SHARP) for (const p of kept) whole[p] = 1;
    }
    const around = shareAround(whole, wide, BLOCK);
    // A photo keeps its colors in blocks, so a thing's hue ends in steps: its edge goes through the middle of them.
    for (let p = 0; p < small.length; p += 1) if (small[p]! < SOLID && reach[p]! <= REACH && around[p]! > 0.5 && (whole[p] || !isBeside(p))) fill(p);
    // Parts of what is not covered: those that reach the edge of the photo are the ground itself.
    for (const part of partsOf(open(), wide)) {
      if (isAtEdge(part, wide, small.length)) continue;
      let off = 0;
      for (const p of part) off += offBy(data, p, ground);
      if (off > part.length * OTHER) for (const p of part) fill(p);
    }
  }
  // Half clear and deep inside is no edge, and hardly ever glass: the model was not sure there.
  const edge = Math.max(3, Math.round(LOOKED / 150)), far = stepsTo((p) => small[p]! < 25, wide, high, edge + 1);
  for (let p = 0; p < small.length; p += 1) if (far[p]! > edge && small[p]! < 250 && !isBeside(p)) fill(p);
  if (!isIn.includes(1)) return cover;
  // The soft rim of a hole that is none goes with it.
  const beside = stepsTo((p) => isIn[p] === 1, wide, high, 4), filled = new Uint8ClampedArray(small.length * 4).fill(255);
  for (let p = 0; p < small.length; p += 1) filled.fill(isIn[p] || (beside[p]! <= 3 && far[p]! > 2) ? 255 : 0, p * 4, p * 4 + 3);
  const large = sized({ width: wide, height: high, data: filled }, { width, height }).data;
  return cover.map((v, p) => Math.max(v, large[p * 4]!));
}

/** The lightest a light or white paper gets in the set, and how far one photo may be moved for it. */
const PAPER = 238, MOST = 1.35, LEAST = 0.8;
/** More tint than this and the paper itself is colored: its photo may be right as it is. */
const COLORED = 0.17;
/** A ground as dark as this is dark on purpose; a little above it only a little light is added, so that two photos of one ground stay alike. */
const DARK = 95;
/** Less tint than this is taken away without asking where it comes from. */
const FAINT = 0.03;
/** Light tints the product too. When the lightest of the product has not half of the tint around it, the paper itself has that color, and the product is right as it is. */
function isColoredPaper(backdrop: Rgb, lights: Rgb): boolean {
  const { green, warm } = tintOf(backdrop), own = tintOf(lights), size = Math.hypot(warm, green * 2);
  return size > FAINT && own.warm * warm + own.green * green * 4 < size * size / 2;
}
/** What each channel is multiplied by so that the light is neutral, and a light paper as light as the others'; nothing of the product gets lost in white. */
export function evenLightOf(backdrop: Rgb, isPlain: boolean, lights: Rgb): Rgb {
  if (!isPlain || Math.min(...backdrop) < DARK) return [1, 1, 1];
  const { green, warm } = tintOf(backdrop);
  if (Math.hypot(warm, green * 2) > COLORED) return [1, 1, 1];
  const level = luma(backdrop), least = Math.min(...backdrop), most = 1 + (MOST - 1) * Math.min(1, (least - DARK) / (PAPER / MOST - DARK)), wanted = Math.min(Math.max(level, Math.min(PAPER, least * most)), least * MOST), isPaper = isColoredPaper(backdrop, lights);
  const by = backdrop.map((v) => Math.min(MOST, Math.max(LEAST, wanted / (isPaper ? level : v)))), room = Math.min(1, ...by.map((k, c) => 252 / Math.max(1, lights[c]! * k)));
  // All three by the same share less, so that the tint stays gone.
  const out = by.map((k) => Math.round(Math.max(k * Math.max(room, 1 / Math.max(...by)), LEAST) * 1000) / 1000) as unknown as Rgb;
  return out.every((k) => Math.abs(k - 1) < 0.012) ? [1, 1, 1] : out;
}

/** For each channel the level that no more than 0.3 % of the product passes. */
function lightestOf({ data }: Pixels, cover: Uint8Array): Rgb {
  const levels = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let seen = 0;
  for (let p = 0; p < cover.length; p += 3) if (cover[p]! >= 250) { seen += 1; for (let c = 0; c < 3; c += 1) levels[c]![data[p * 4 + c]!]! += 1; }
  return levels.map((counts) => { let level = 255; for (let past = counts[255]!; level > 0 && past <= seen * 0.003; past += counts[level]!) level -= 1; return level; }) as unknown as Rgb;
}

const RIM = 0.025;
/** A box read off a small picture is a little too tight as often as not, and would cut a rim off: so much more on every side, of its longer one. */
export function roomAround(box: Box, { height, width }: Size, near = false): Box {
  const more = Math.round(Math.max(box.right - box.left, box.bottom - box.top) * (near ? 0.015 : 0.06)), left = box.left - more, top = box.top - more, right = box.right + more, bottom = box.bottom + more;
  // Nearly at the edge of the photo is at the edge: or nobody would see that the product goes on beyond it.
  return { left: left < width * RIM ? 0 : left, top: top < height * RIM ? 0 : top, right: right > width * (1 - RIM) ? width : right, bottom: bottom > height * (1 - RIM) ? height : bottom };
}
const inBox = (cover: Uint8Array, size: Size, given: Pick<Own, 'box' | 'near'>): Uint8Array => { if (!given.box) return cover; const box = roomAround(given.box, size, given.near), { width } = size; return cover.map((v, p) => { const x = p % width, y = (p - x) / width; return x >= box.left && x < box.right && y >= box.top && y < box.bottom ? v : 0; }); };

export interface KnownPhoto { readonly facts: PhotoFacts; readonly cover: Uint8Array; readonly product: (Pixels & { readonly left: number; readonly top: number }) | null; readonly light: Rgb; /** The tint that is left when `light` is applied; null when the photo does not show the color of its light. */ readonly left: SetFacts['tint'] }

/** The mask that a photo brings along: somebody has cut the product out already, better than a model would. Null when it has none worth the name. */
function ownMask({ data }: Pixels): Uint8Array | null {
  let clear = 0;
  for (let p = 3; p < data.length; p += 4) if (data[p]! < 10) clear += 1;
  return clear * 4 > data.length * 0.05 ? Uint8Array.from({ length: data.length / 4 }, (_, p) => data[p * 4 + 3]!) : null;
}
export const bringsItsCut = (photo: Pixels): boolean => ownMask(photo) !== null;
/** As a page would show it. */
function onWhite({ data, height, width }: Pixels): Pixels {
  const out = new Uint8ClampedArray(data.length).fill(255);
  for (let p = 0; p < data.length; p += 4) { const a = data[p + 3]! / 255; for (let c = 0; c < 3; c += 1) out[p + c] = data[p + c]! * a + 255 * (1 - a); }
  return { width, height, data: out };
}

/** The cut as it is, without what was taken out of its cover since. */
function onlyCovered({ left, pixels: { data, height, width }, top }: NonNullable<ProductCut['made']>, cover: Uint8Array, wide: number): Pixels & { readonly left: number; readonly top: number } {
  const out = data.slice();
  for (let p = 0; p < width * height; p += 1) out[p * 4 + 3] = Math.min(out[p * 4 + 3]!, cover[(Math.floor(p / width) + top) * wide + p % width + left]!);
  return { width, height, data: out, left, top };
}

/** `isExact`: the picture came cut out; it is measured as a page would show it, and its product is taken as it is. `from`: the cut that the mask is of; its holes are told from its print already, and its rim is clean. */
async function knowOne(name: string, print: string, given: Pixels, raw: Uint8Array, looked: Pick<Own, 'box' | 'near' | 'solid'>, isExact = false, from?: Pick<ProductCut, 'made' | 'doubt'>): Promise<KnownPhoto> {
  // Not above: each of these brings a large part of the app along, and nobody needs it before a set is made.
  const { isTextPhoto } = await import('@/lib/automation/agent/creativePartner/photoSet/consistencyMeasurement');
  const photo = isExact ? onWhite(given) : given, { height, width } = photo, bytes = ({ data, height: h, width: w }: Pixels): { width: number; height: number; data: Uint8Array } => ({ width: w, height: h, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });
  const small = scaled(photo, 640), { cover: clean, pieces } = withoutBits(inBox(raw, photo, looked), width), facts = measureSetPhoto(photo, clean, null, small), asCut = looked.solid ? undefined : from?.made, cover = isExact || asCut ? clean : withoutFalseHoles(clean, photo, facts?.isEven ? facts.ground : null, looked.solid), box = boxOf(cover, width, isExact ? 1 : SOLID);
  const none = (not: NotForSet): KnownPhoto => ({ facts: { name, print, width, height, facts: null, product: null, not, sides: [] }, cover, product: null, light: [1, 1, 1], left: null });
  if (!box) return none('nothing');
  const wide = box.right - box.left, tall = box.bottom - box.top, part = cutCover(cover, width, box);
  let solid = 0, unsure = 0, sum = 0;
  for (let p = 0; p < part.length; p += 1) {
    if (part[p]! >= SOLID) { solid += 1; const at = ((box.top + Math.floor(p / wide)) * width + box.left + p % wide) * 4; sum += luma(photo.data.subarray(at) as unknown as Rgb); }
    if (part[p]! > 25 && part[p]! < 230) unsure += 1;
  }
  if (solid < width * height * 0.002) return none('nothing');
  const sides = cutOff(cover, photo), rim = Math.min(1, 6 * (wide + tall) / solid);
  const not: NotForSet | null = isTextPhoto(bytes(scaled(small, 320))) ? 'text' : solid > width * height * FILLS ? 'fills' : sides.length ? 'cut' : !isExact && unsure / solid > UNSURE + rim * 0.5 ? 'unsure' : null;
  const lights = lightestOf(photo, cover), light = facts ? evenLightOf(facts.ground, facts.isEven || facts.tint !== null, lights) : [1, 1, 1] as const, own = facts?.tint && !isColoredPaper(facts.ground, lights) ? facts.tint : null, wider = { left: Math.max(0, box.left - 3), top: Math.max(0, box.top - 3), right: Math.min(width, box.right + 3), bottom: Math.min(height, box.bottom + 3) };
  const product = asCut ? onlyCovered(asCut, cover, width) : { ...(isExact ? cut(given, wider) : lifted(photo, wider, cover)), left: wider.left, top: wider.top };
  return { cover, light, left: own && facts ? tintOf(facts.ground.map((v, c) => v * light[c]!) as unknown as Rgb) : null, product, facts: { name, print, width, height, sides, not, ...(asCut && from?.doubt ? { doubt: from.doubt } : {}), ...(!isExact && not === null && isMostLost(photo, cover) ? { isMostLost: true as const } : {}), facts: facts && { ...facts, tint: own }, product: { width: wide, height: tall, brightness: sum / solid / 255, stands: solid / (wide * tall), pieces } } };
}

/** What stands out from one plain ground, found by the color of the ground and not by a model: thin parts, light things and flat ones that a model misses. Null on any other ground. */
async function onEvenGround({ data, height, width }: Pixels): Promise<Uint8Array | null> {
  const { deriveClassicalSubject } = await import('@/lib/automation/generalImage/methodLocalSubject');
  const { busy, evidence } = deriveClassicalSubject({ width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });
  return busy ? null : evidence.alpha;
}

/** `raw`: the mask of the product, and `cut` where it comes from. `box`: a box around the product; `even`: go by the color of the ground. The ground is also tried when the model is not sure, when the cut was found by its colors alone, when most of the thing is missing in it, or when what lies around its cut is not even though the ground is: then it cut into the product. */
export async function knowPhoto(name: string, print: string, photo: Pixels, raw: Uint8Array, { even, ...how }: Pick<Own, 'box' | 'near' | 'even' | 'solid'> = {}, cut?: Pick<ProductCut, 'made' | 'doubt' | 'isByColors'>, plain: PlainCutter = plainAside): Promise<KnownPhoto> {
  const own = ownMask(photo);
  if (own) return knowOne(name, print, photo, own, how, true);
  if (even) {
    // The finder knows what is open; only where it saw next to nothing the ground alone has to do.
    const first = await knowOne(name, print, photo, raw, how, false, cut), one = first.facts.not === 'nothing' || first.facts.isMostLost ? null : await atPlainGround(name, print, photo, first.cover, how, plain);
    if (one) return one;
  }
  const byModel = even ? null : await knowOne(name, print, photo, raw, how, false, cut), isSure = byModel !== null && byModel.facts.not !== 'unsure' && byModel.facts.not !== 'nothing' && !byModel.facts.isMostLost;
  if (isSure && !cut?.isByColors && byModel.facts.facts?.isEven !== false) return byModel;
  const cover = await onEvenGround(photo), found = cover && await knowOne(name, print, photo, cover, how), byGround = found && { ...found, facts: { ...found.facts, doubt: BY_GROUND } }, isWhole = byGround !== null && byGround.facts.not === null;
  const mine = isSure ? (isWhole && byGround.facts.facts?.isEven ? byGround : byModel) : byGround && (isWhole || !byModel) ? byGround : byModel ?? await knowOne(name, print, photo, raw, how);
  // What was found along the color of its ground gets a rim that is worked out from that ground: nothing of it stays there.
  return mine === byGround && isWhole ? await atPlainGround(name, print, photo, mine.cover, how, plain) ?? mine : mine;
}

/** From this share of its line on where the thing is as light as its ground, its cut is not surer than one by color. */
const FAINT_LINE = 0.3;
/** With more than this share of shadow in what came back, the old shadow may lie in the cut. */
const MOST_SHADE = 0.2;
/** With less than this share of it changed it is the same cut again: another look at that would be right by luck alone. */
const CHANGED = 0.0005;
/** `seen`: the cut to start from. Null where the ground is not plain, where nothing changes, or no whole thing comes of it. */
async function atPlainGround(name: string, print: string, photo: Pixels, seen: Uint8Array, how: Pick<Own, 'box' | 'near'>, plain: PlainCutter): Promise<KnownPhoto | null> {
  const one = await plain(photo, seen);
  if (!one) return null;
  let all = 0, other = 0;
  for (let p = 0; p < seen.length; p += 1) { const was = seen[p]! >= SOLID, is = one.cover[p]! >= SOLID; if (was) all += 1; if (was !== is) other += 1; }
  if (!all || other < all * CHANGED) return null;
  const known = await knowOne(name, print, photo, one.cover, how, false, { made: one.made, doubt: one.faint > FAINT_LINE || one.shade > MOST_SHADE ? BY_GROUND : PLAIN_DOUBT });
  return known.facts.not === null ? known : null;
}
