/** The engine's own tools as steps of a chain, without the app window. Each reads pictures of a state and gives back new ones; what was read stays. */
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { fillContentAware } from '@/lib/fill/contentAwareFill';
import { cutoutEdgeTiles } from '@/lib/selection/cutoutEdgeColor';

import { turnPhoto } from '../../../../scripts/catalogue/photoStraighten';
import { loadHandImage, saveHandImage } from '../../../../scripts/hand/io';
import { openLocalObjectModel } from '../../../../scripts/marketplaceBatch/localObjectModel';
import { blankPicture, cut, resize, type Box, type Picture } from '../../../src/codeBox/kit/pictures';
import { asPicture } from '../wishFolder';

export interface Made { readonly pictures: ReadonlyMap<string, Picture>; readonly words: string }
/** What a model of images is asked: the part of the photo, the same part with the place marked, further pictures, and words. */
export type ImageMaker = (ask: { readonly words: string; readonly pictures: readonly Picture[] }) => Promise<Picture>;

const HERE = dirname(fileURLToPath(import.meta.url)), SOLID = 128;
/** No model is fetched: what is not on this Mac is not there. */
const model = openLocalObjectModel({ fetch: () => Promise.reject(new Error('The cut-out model is not on this Mac.')) });

/** How light a mask is at each pixel; what is clear counts as dark. */
export function coverOf({ data }: Picture): Uint8Array {
  const cover = new Uint8Array(data.length / 4);
  for (let p = 0; p < cover.length; p += 1) cover[p] = Math.round((data[p * 4]! + data[p * 4 + 1]! + data[p * 4 + 2]!) / 3 * data[p * 4 + 3]! / 255);
  return cover;
}
export function maskOf(width: number, height: number, cover: ArrayLike<number>): Picture {
  const mask = blankPicture(width, height);
  for (let p = 0; p < width * height; p += 1) { mask.data[p * 4] = mask.data[p * 4 + 1] = mask.data[p * 4 + 2] = cover[p]!; mask.data[p * 4 + 3] = 255; }
  return mask;
}
export function boxOf(cover: Uint8Array, width: number, least = SOLID): Box | null {
  let left = width, top = -1, right = 0, bottom = 0;
  cover.forEach((value, p) => { if (value < least) return; const x = p % width, y = (p - x) / width; if (top < 0) top = y; left = Math.min(left, x); right = Math.max(right, x + 1); bottom = y + 1; });
  return top < 0 ? null : { left, top, right, bottom };
}
const inside = (box: Box, { height, width }: Picture): Box => ({ left: Math.max(0, Math.round(box.left)), top: Math.max(0, Math.round(box.top)), right: Math.min(width, Math.round(box.right)), bottom: Math.min(height, Math.round(box.bottom)) });
const say = ({ bottom, left, right, top }: Box): string => `left ${left.toString()}, top ${top.toString()}, right ${right.toString()}, bottom ${bottom.toString()}`;

/** A mask, made larger on every side by `by` pixels, in two passes. */
function grown(cover: Uint8Array, width: number, by: number): Uint8Array {
  const height = cover.length / width, across = new Uint8Array(cover.length), out = new Uint8Array(cover.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (cover[y * width + x]! > 0) for (let k = Math.max(0, x - by); k <= Math.min(width - 1, x + by); k += 1) across[y * width + k] = Math.max(across[y * width + k]!, cover[y * width + x]!);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (across[y * width + x]! > 0) for (let k = Math.max(0, y - by); k <= Math.min(height - 1, y + by); k += 1) out[k * width + x] = Math.max(out[k * width + x]!, across[y * width + x]!);
  return out;
}

export async function cutout(photo: Picture, as: string, box: Box | null): Promise<Made> {
  const part = box ? inside(box, photo) : { left: 0, top: 0, right: photo.width, bottom: photo.height }, seen = cut(photo, part);
  const found = await model.segmentObject({ width: seen.width, height: seen.height, rgba: new Uint8Array(seen.data) });
  const small = coverOf(resize(maskOf(found.width, found.height, found.alpha), { width: seen.width, height: seen.height, fit: 'stretch' })), cover = new Uint8Array(photo.width * photo.height);
  for (let y = 0; y < seen.height; y += 1) cover.set(small.subarray(y * seen.width, (y + 1) * seen.width), (part.top + y) * photo.width + part.left);
  const at = boxOf(cover, photo.width);
  if (!at) throw new Error('Nothing stands out there. Give a box around the thing, with a little room on every side.');
  const thing: Picture = { ...blankPicture(photo.width, photo.height), data: new Uint8ClampedArray(photo.data) };
  for (const { pixels, rect } of cutoutEdgeTiles({ width: photo.width, height: photo.height, rgba: photo.data, kept: cover })) for (let y = 0; y < rect.h; y += 1) thing.data.set(pixels.subarray(y * rect.w * 4, (y + 1) * rect.w * 4), ((rect.y + y) * photo.width + rect.x) * 4);
  cover.forEach((value, p) => { thing.data[p * 4 + 3] = value; });
  const cutAt = [at.left <= part.left && 'left', at.top <= part.top && 'top', at.right >= part.right && 'right', at.bottom >= part.bottom && 'bottom'].filter(Boolean), soft = cover.filter((value) => value > 25 && value < 230).length, solid = cover.filter((value) => value >= SOLID).length;
  return {
    pictures: new Map([[`${as}-mask.png`, maskOf(photo.width, photo.height, cover)], [`${as}.png`, thing]]),
    words: `The thing lies inside ${say(at)}, ${(solid / cover.length * 100).toFixed(1)} % of the photo${cutAt.length ? `; it touches the ${box ? 'box' : 'photo'} at the ${cutAt.join(', ')}, so it may be cut off there` : ''}${soft > solid * 0.25 ? '; much of its edge is unsure, look closely' : ''}.`,
  };
}

export function fill(photo: Picture, mask: Picture, as: string, grow: number): Made {
  if (mask.width !== photo.width || mask.height !== photo.height) throw new Error('The mask must have the size of the photo.');
  const hole = grown(coverOf(mask).map((value) => (value >= 40 ? 255 : 0)), photo.width, grow), size = hole.filter(Boolean).length;
  if (!size) throw new Error('The mask is dark everywhere: nothing to fill. Light is what goes.');
  if (size > hole.length * 0.6) throw new Error('The mask takes more than 60 % of the photo: too little is left to fill from. Is it the wrong way round? Light is what goes.');
  const filled = fillContentAware(photo, hole.map((value) => (value ? 1 : 0)));
  if (!filled) throw new Error('There is too little around it to fill from.');
  return { pictures: new Map([[`${as}.png`, asPicture(photo.width, photo.height, new Uint8Array(filled.buffer, filled.byteOffset, filled.byteLength))]]), words: `${(size / hole.length * 100).toFixed(1)} % filled from what lies around it, all inside ${say(boxOf(hole, photo.width)!)}; every other pixel is as it was.` };
}

export async function shadow(photo: Picture, mask: Picture, as: string, { from, strength }: { readonly from: number | null; readonly strength: number }): Promise<Made> {
  if (mask.width !== photo.width || mask.height !== photo.height) throw new Error('The mask must have the size of the photo.');
  const desk = mkdtempSync(join(tmpdir(), 'chain-shadow-')), [photoAt, maskAt, outAt] = ['photo.png', 'mask.png', 'out.png'].map((name) => join(desk, name)) as [string, string, string];
  try {
    await Promise.all([saveHandImage(photoAt, photo.width, photo.height, photo.data), saveHandImage(maskAt, mask.width, mask.height, mask.data)]);
    const { stdout } = await promisify(execFile)('python3', [join(HERE, 'shadow.py'), photoAt, maskAt, outAt, JSON.stringify({ contact_strength: strength, ...(from === null ? {} : { light_dir_deg: from }) })]).catch((error: unknown) => { throw new Error(`No shadow: ${String((error as { stderr?: string }).stderr).trim().split('\n').at(-1) ?? ''}`); });
    const { grounded, notGrounded } = JSON.parse(stdout) as { grounded: number; notGrounded: number }, { data, height, width } = loadHandImage(outAt).photo;
    return { pictures: new Map([[`${as}.png`, asPicture(width, height, new Uint8Array(data.buffer, data.byteOffset, data.byteLength))]]), words: `Shadow under ${grounded.toString()} ${grounded === 1 ? 'thing' : 'things'}${notGrounded ? `, none under ${notGrounded.toString()}, which stand on no ground` : ''}.` };
  } finally { rmSync(desk, { recursive: true, force: true }); }
}

export function turn(photo: Picture, as: string, degrees: number): Made {
  if (!(Math.abs(degrees) <= 20)) throw new Error('`degrees` goes from -20 to 20; for 90, 180 or 270 write a program with `turn`.');
  const { data, height, width } = turnPhoto({ width: photo.width, height: photo.height, data: new Uint8Array(photo.data) }, degrees);
  return { pictures: new Map([[`${as}.png`, asPicture(width, height, new Uint8Array(data.buffer, data.byteOffset, data.byteLength))]]), words: `Turned by ${degrees.toString()} degrees and cut to ${width.toString()}x${height.toString()}, so that no corner is empty.` };
}

const RING = 14, SOFT = 4, FITS = 14;
/**
 * A part of a photo painted anew by a model of images, taken only inside the mask. Around the mask the model's picture and
 * the photo show the same thing, so there its color and light are measured and matched; how far they are still apart says
 * whether it moved something. Outside the mask no pixel changes.
 */
export async function generate(photo: Picture, mask: Picture, more: readonly Picture[], words: string, as: string, make: ImageMaker | null): Promise<Made> {
  if (!make) throw new Error('No model of images is connected in this run. Find another way, or stop and say so.');
  if (mask.width !== photo.width || mask.height !== photo.height) throw new Error('The mask must have the size of the photo.');
  const { height, width } = photo, cover = coverOf(mask), at = boxOf(cover, width);
  if (!at) throw new Error('The mask is dark everywhere. Light is what is painted anew.');
  const room = Math.max(96, Math.max(at.right - at.left, at.bottom - at.top) * 0.35), part = inside({ left: at.left - room, top: at.top - room, right: at.right + room, bottom: at.bottom + room }, photo), seen = cut(photo, part), marked: Picture = { ...seen, data: new Uint8ClampedArray(seen.data) };
  const place = (p: number): number => (part.top + Math.floor(p / seen.width)) * width + part.left + p % seen.width;
  for (let p = 0; p < seen.width * seen.height; p += 1) if (cover[place(p)]! >= SOLID) marked.data.set([255, 0, 255, 255], p * 4);
  const made = resize(await make({ pictures: [seen, marked, ...more], words }), { width: seen.width, height: seen.height, fit: 'stretch' });
  // The ring just outside the mask: gain and offset for each channel, so that light and color go on across the edge.
  const wide = grown(cover, width, RING), ring: number[] = [];
  for (let p = 0; p < seen.width * seen.height; p += 1) if (cover[place(p)] === 0 && wide[place(p)]! > 0) ring.push(p);
  const fit = [0, 1, 2].map((channel) => {
    let a = 0, b = 0, aa = 0, bb = 0;
    for (const p of ring) { const x = made.data[p * 4 + channel]!, y = seen.data[p * 4 + channel]!; a += x; b += y; aa += x * x; bb += y * y; }
    const n = Math.max(1, ring.length), spread = (sum: number, squares: number): number => Math.sqrt(Math.max(0, squares / n - (sum / n) ** 2)), gain = ring.length ? Math.min(1.25, Math.max(0.8, (spread(b, bb) + 4) / (spread(a, aa) + 4))) : 1;
    return { gain, plus: ring.length ? b / n - a / n * gain : 0 };
  });
  let apart = 0;
  for (const p of ring) for (let channel = 0; channel < 3; channel += 1) apart += Math.abs(made.data[p * 4 + channel]! * fit[channel]!.gain + fit[channel]!.plus - seen.data[p * 4 + channel]!) / 3 / ring.length;
  const out: Picture = { ...blankPicture(width, height), data: new Uint8ClampedArray(photo.data) }, outside = cover.map((value) => 255 - value), steps = Array.from({ length: SOFT }, (_, k) => grown(outside, width, k + 1));
  for (let p = 0; p < seen.width * seen.height; p += 1) {
    const to = place(p), share = cover[to]! / 255 * (1 - steps.filter((near) => near[to]! > 127).length / (SOFT + 1));
    if (share > 0) for (let channel = 0; channel < 3; channel += 1) out.data[to * 4 + channel] = out.data[to * 4 + channel]! * (1 - share) + (made.data[p * 4 + channel]! * fit[channel]!.gain + fit[channel]!.plus) * share;
  }
  return { pictures: new Map([[`${as}.png`, out]]), words: `Painted anew inside ${say(at)}, color and light matched to what lies around it; every pixel outside the mask is as it was. Along the edge it differs by ${apart.toFixed(1)} of 255${apart > FITS ? ': it does not fit, probably something moved. Look at the edge, try other words or a mask that ends on plain ground' : ''}.` };
}

export const closeTools = (): void => { model.close(); };
