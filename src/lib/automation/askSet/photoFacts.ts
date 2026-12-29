/** What the device knows of one photo before anything is asked: the product alone, whether it is whole, the light on it, and whether the photo has a place in a set. */
import { boxOf, cutCover, scaled } from '@/lib/automation/askChain/picture';
import { lifted } from '@/lib/automation/askChain/programPort';
import { cutOff } from '@/lib/automation/askChain/wholeness';
import { isTextPhoto } from '@/lib/automation/agent/creativePartner/photoSet/consistencyMeasurement';

import { measureSetPhoto, tintOf } from './measure';
import type { Box, NotForSet, PhotoFacts, Pixels, Rgb } from './types';

const SOLID = 128;
/** Loose bits smaller than this share of the product, and further than this from its largest part, are none of it. */
const BIT = 0.004, FAR = 0.06;
/** A product that covers more of its photo than this has no ground around it: a poster, a page, a close view of cloth. */
const FILLS = 0.9;
/** More of its inside than this unsure, and nobody can tell what the product is. */
const UNSURE = 0.22;

/** The parts of a mask, the largest first, as lists of pixels. */
function partsOf(cover: Uint8Array, width: number): Uint32Array[] {
  const seen = new Uint8Array(cover.length), front = new Uint32Array(cover.length), out: Uint32Array[] = [];
  for (let start = 0; start < cover.length; start += 1) {
    if (seen[start] || cover[start]! < SOLID) continue;
    let end = 1;
    front[0] = start; seen[start] = 1;
    for (let at = 0; at < end; at += 1) {
      const p = front[at]!, x = p % width;
      for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < cover.length && !seen[q] && cover[q]! >= SOLID) { seen[q] = 1; front[end++] = q; }
    }
    out.push(front.slice(0, end));
  }
  return out.sort((a, b) => b.length - a.length);
}

/** Parts are found on a mask no larger than this: a speck that is not seen there is none. */
const LOOKED = 900;
/** Without specks. What is small but lies at the product, or is one of several like it, stays. */
export function withoutBits(cover: Uint8Array, width: number): { readonly cover: Uint8Array; readonly pieces: number } {
  const height = cover.length / width, step = Math.max(1, Math.ceil(Math.max(width, height) / LOOKED)), wide = Math.ceil(width / step), small = new Uint8Array(wide * Math.ceil(height / step));
  for (let p = 0; p < small.length; p += 1) small[p] = cover[Math.min(height - 1, Math.floor(p / wide) * step + (step >> 1)) * width + Math.min(width - 1, p % wide * step + (step >> 1))]!;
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

/** The lightest a light or white paper gets in the set, and how far one photo may be moved for it. */
const PAPER = 238, MOST = 1.35, LEAST = 0.8;
/** More tint than this and the paper itself is colored: its photo may be right as it is. */
const COLORED = 0.17, DARK = 95;
/** What each channel is multiplied by so that the light is neutral, and a light paper as light as the others'; nothing of the product gets lost in white. */
export function evenLightOf(backdrop: Rgb, isPlain: boolean, lights: Rgb): Rgb {
  if (!isPlain || Math.min(...backdrop) < DARK) return [1, 1, 1];
  const { green, warm } = tintOf(backdrop);
  if (Math.hypot(warm, green * 2) > COLORED) return [1, 1, 1];
  const level = (0.2126 * backdrop[0] + 0.7152 * backdrop[1] + 0.0722 * backdrop[2]), wanted = Math.max(level, Math.min(PAPER, level * MOST));
  const by = backdrop.map((v) => Math.min(MOST, Math.max(LEAST, wanted / v))), room = Math.min(1, ...by.map((k, c) => 252 / Math.max(1, lights[c]! * k)));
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

const inBox = (cover: Uint8Array, width: number, box: Box | undefined): Uint8Array => (box ? cover.map((v, p) => { const x = p % width, y = (p - x) / width; return x >= box.left && x < box.right && y >= box.top && y < box.bottom ? v : 0; }) : cover);

export interface KnownPhoto { readonly facts: PhotoFacts; readonly cover: Uint8Array; readonly product: (Pixels & { readonly left: number; readonly top: number }) | null; readonly light: Rgb }

/** `raw`: the mask of the model. `looked`: the person's or the model's own box around the product. */
export function knowPhoto(name: string, print: string, photo: Pixels, raw: Uint8Array, looked?: Box): KnownPhoto {
  const { height, width } = photo, bytes = ({ data, height: h, width: w }: Pixels): { width: number; height: number; data: Uint8Array } => ({ width: w, height: h, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });
  const small = scaled(photo, 640), { cover, pieces } = withoutBits(inBox(raw, width, looked), width), box = boxOf(cover, width, SOLID), facts = measureSetPhoto(photo, cover, null, small);
  const none = (not: NotForSet): KnownPhoto => ({ facts: { name, print, width, height, facts: null, product: null, not, sides: [] }, cover, product: null, light: [1, 1, 1] });
  if (!box) return none('nothing');
  const wide = box.right - box.left, tall = box.bottom - box.top, part = cutCover(cover, width, box);
  let solid = 0, unsure = 0, sum = 0;
  for (let p = 0; p < part.length; p += 1) {
    if (part[p]! >= SOLID) { solid += 1; const at = ((box.top + Math.floor(p / wide)) * width + box.left + p % wide) * 4; sum += 0.2126 * photo.data[at]! + 0.7152 * photo.data[at + 1]! + 0.0722 * photo.data[at + 2]!; }
    if (part[p]! > 25 && part[p]! < 230) unsure += 1;
  }
  if (solid < width * height * 0.002) return none('nothing');
  const sides = cutOff(cover, photo), rim = Math.min(1, 6 * (wide + tall) / solid);
  const not: NotForSet | null = isTextPhoto(bytes(scaled(small, 320))) ? 'text' : solid > width * height * FILLS ? 'fills' : sides.length ? 'cut' : unsure / solid > UNSURE + rim * 0.5 ? 'unsure' : null;
  const light = facts ? evenLightOf(facts.ground, facts.isEven || facts.tint !== null, lightestOf(photo, cover)) : [1, 1, 1] as const, wider = { left: Math.max(0, box.left - 3), top: Math.max(0, box.top - 3), right: Math.min(width, box.right + 3), bottom: Math.min(height, box.bottom + 3) };
  const product = lifted({ name, box: wider, cover, from: () => photo });
  return { cover, light, product: { ...product, left: wider.left, top: wider.top }, facts: { name, print, width, height, sides, not, facts, product: { width: wide, height: tall, brightness: sum / solid / 255, stands: solid / (wide * tall), pieces } } };
}
