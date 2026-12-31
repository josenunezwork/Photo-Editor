/**
 * Another picture inside a smart object: its contents and the picture of the layer are new, its place, turn, warp, mask and effects stay the
 * bytes they were. Whether we lay contents as Photoshop does is measured on the old ones; where that cannot be shown, nothing is changed.
 */
import { zlibSync } from 'fflate';
import jpeg from 'jpeg-js';
import type { PlacedLayer } from 'ag-psd';

import { applyHomography, homographyFromUnitSquare, invertHomography, type Homography, type QuadCorners } from '@/lib/homography';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { embedJpegIccProfile, embedJpegPixelDensity, embedPackedPngProfile, embedPngPixelDensity } from '@/lib/export/fileTags';
import { srgbIccProfile } from '@/lib/export/srgbProfile';
import { openPng } from '@/lib/image/pngPixels';

import { splitPsd, type Block } from './container';
import { storedPicture } from './finished';
import { isFrame, isLaidBack, laidInPlace, type Caution } from './intoPlace';
import type { Layer } from './kit';
import { back, type Way } from './lineWays';
import { inkBox, resize, type Box, type Picture } from './pictures';

const latin = new TextDecoder('latin1');
export const LINKED = ['lnk2', 'lnkD', 'lnk3'];
/** Larger contents than this take too much memory to be made anew. */
const MOST_PIXELS = 60_000_000;

// ── The files inside ──

interface Entry { readonly bytes: Uint8Array; readonly id: string }
/** Each file with its eight bytes of length and what fills it up to four. */
export function entriesOf({ data }: Block): Entry[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength), all: Entry[] = [];
  for (let at = 0; at + 17 < data.length;) {
    const size = Number(view.getBigUint64(at)), end = Math.min(data.length, at + 8 + Math.ceil(size / 4) * 4), count = data[at + 16]!;
    if (size < 9 || at + 8 + size > data.length) throw new Error('the files inside it are stored in a way this kit does not know');
    all.push({ bytes: data.subarray(at, end), id: latin.decode(data.subarray(at + 17, at + 17 + count)) });
    at = end;
  }
  return all;
}
/** The entry of the old file with another name, number and content. What this kit does not know at its end stays. */
function entryWith({ bytes }: Entry, old: Uint8Array, id: string, name: string, type: string, content: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), size = Number(view.getBigUint64(0)), nameAt = 17 + bytes[16]!, afterName = nameAt + 4 + view.getUint32(nameAt) * 2, creator = bytes.subarray(afterName + 4, afterName + 8);
  // Before the content may come a description of how it was opened, as long as it likes.
  let start = afterName + 17;
  while (start + old.length <= 8 + size && !old.every((byte, n) => bytes[start + n] === byte)) start += 1;
  if (latin.decode(bytes.subarray(8, 12)) !== 'liFD' || start + old.length > 8 + size) throw new Error('its old file is stored in a way this kit does not know');
  const rest = bytes.subarray(start + old.length, 8 + size), letters = `${name}\0`, long = 8 + 4 + 4 + 1 + id.length + 4 + letters.length * 2 + 4 + 4 + 8 + 1 + content.length + rest.length, out = new Uint8Array(Math.ceil((long - 8) / 4) * 4 + 8), to = new DataView(out.buffer);
  let at = 0;
  const put = (part: Uint8Array): void => { out.set(part, at); at += part.length; }, text = (words: string): void => { put(Uint8Array.from(words, (letter) => letter.charCodeAt(0))); };
  to.setBigUint64(0, BigInt(long - 8)); at = 8;
  put(bytes.subarray(8, 16)); out[at] = id.length; at += 1; text(id);
  to.setUint32(at, letters.length); at += 4;
  for (let n = 0; n < letters.length; n += 1, at += 2) to.setUint16(at, letters.charCodeAt(n));
  text(type); put(creator); to.setBigUint64(at, BigInt(content.length)); at += 8;
  // How to open the old file says nothing of the new one.
  out[at] = 0; at += 1; put(content); put(rest);
  return out;
}

/** As long as the old one, so that nothing around it moves. */
function freshId(old: string, content: Uint8Array): string {
  let a = 0x811c9dc5, b = 0x1b873593;
  for (const one of [content, new TextEncoder().encode(old)]) for (const byte of one) { a = Math.imul(a ^ byte, 0x01000193) >>> 0; b = (Math.imul(b ^ byte, 0x85ebca6b) + 0x9e3779b9) >>> 0; }
  const digits = [a, b, Math.imul(a ^ b, 0xc2b2ae35) >>> 0, (a + b) >>> 0].map((part) => part.toString(16).padStart(8, '0')).join('');
  let n = 0;
  return old.replaceAll(/[0-9a-z]/giu, () => { n += 1; return digits[(n - 1) % 32]!; });
}

// ── Where the contents lie ──

/** Four corners on the canvas, in order: top left, top right, bottom right, bottom left. */
export function cornersOf({ nonAffineTransform, transform }: PlacedLayer): QuadCorners {
  const at = nonAffineTransform?.length === 8 ? nonAffineTransform : transform;
  return [0, 2, 4, 6].map((n) => ({ x: at[n]!, y: at[n + 1]! })) as unknown as QuadCorners;
}
const boundsOf = (corners: QuadCorners): Box => ({ left: Math.min(...corners.map(({ x }) => x)), right: Math.max(...corners.map(({ x }) => x)), top: Math.min(...corners.map(({ y }) => y)), bottom: Math.max(...corners.map(({ y }) => y)) });
/** Four by four points of a bent sheet, as shares of the contents; null when it is not bent. */
function sheetOf({ height, warp, width }: PlacedLayer): { x: number; y: number }[] | null {
  if (!warp?.style || warp.style === 'none') return null;
  const points = warp.customEnvelopeWarp?.meshPoints, { bounds } = warp, wide = bounds ? bounds.right.value - bounds.left.value : width ?? 0, high = bounds ? bounds.bottom.value - bounds.top.value : height ?? 0;
  if (warp.style !== 'custom' || points?.length !== 16 || !(wide > 0 && high > 0)) throw new Error('it is bent in a way this kit cannot follow');
  const all = points.map(({ x, y }) => ({ x: (x - (bounds?.left.value ?? 0)) / wide, y: (y - (bounds?.top.value ?? 0)) / high }));
  return all.every(({ x, y }, n) => Math.abs(x - (n % 4) / 3) < 1e-4 && Math.abs(y - Math.floor(n / 4) / 3) < 1e-4) ? null : all;
}

/** For each pixel of `box` the place in the contents, 0 to 1 and a little beyond; NaN where there is none. */
function placesIn(placed: PlacedLayer, box: Box): Float32Array {
  const to = homographyFromUnitSquare(cornersOf(placed)), sheet = sheetOf(placed), wide = box.right - box.left, high = box.bottom - box.top, places = new Float32Array(wide * high * 2).fill(NaN);
  if (!to) throw new Error('its corners lie on one line');
  if (!sheet) {
    const back = invertHomography(to);
    if (!back) throw new Error('its corners lie on one line');
    for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) { const from = applyHomography(back, { x: x + box.left + 0.5, y: y + box.top + 0.5 }); if (from) { places[(y * wide + x) * 2] = from.x; places[(y * wide + x) * 2 + 1] = from.y; } }
    return places;
  }
  const share = (t: number): number[] => [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3], steps = Math.max(24, Math.min(160, Math.round(Math.max(wide, high) / 12))), over = 2 / Math.max(wide, high);
  const line = Array.from({ length: steps + 1 }, (_, n) => (n === 0 ? -over : n === steps ? 1 + over : n / steps)), point = (u: number, v: number, matrix: Homography): { x: number; y: number } => {
    const across = share(u), down = share(v); let x = 0, y = 0;
    for (let n = 0; n < 16; n += 1) { const by = across[n % 4]! * down[Math.floor(n / 4)]!; x += sheet[n]!.x * by; y += sheet[n]!.y * by; }
    return applyHomography(matrix, { x, y }) ?? { x: NaN, y: NaN };
  };
  const grid = line.map((v) => line.map((u) => point(u, v, to)));
  for (let row = 0; row < steps; row += 1) for (let column = 0; column < steps; column += 1) {
    const [u0, u1, v0, v1] = [line[column]!, line[column + 1]!, line[row]!, line[row + 1]!], a = { ...grid[row]![column]!, u: u0, v: v0 }, b = { ...grid[row]![column + 1]!, u: u1, v: v0 }, c = { ...grid[row + 1]![column + 1]!, u: u1, v: v1 }, d = { ...grid[row + 1]![column]!, u: u0, v: v1 };
    for (const [p, q, r] of [[a, b, c], [a, c, d]] as const) {
      const whole = (q.x - p.x) * (r.y - p.y) - (r.x - p.x) * (q.y - p.y);
      if (!(Math.abs(whole) > 1e-9)) continue;
      for (let y = Math.max(0, Math.floor(Math.min(p.y, q.y, r.y) - box.top - 0.5)); y < Math.min(high, Math.ceil(Math.max(p.y, q.y, r.y) - box.top + 0.5)); y += 1) for (let x = Math.max(0, Math.floor(Math.min(p.x, q.x, r.x) - box.left - 0.5)); x < Math.min(wide, Math.ceil(Math.max(p.x, q.x, r.x) - box.left + 0.5)); x += 1) {
        const px = x + box.left + 0.5, py = y + box.top + 0.5, s = ((px - p.x) * (r.y - p.y) - (r.x - p.x) * (py - p.y)) / whole, t = ((q.x - p.x) * (py - p.y) - (px - p.x) * (q.y - p.y)) / whole;
        if (s < -1e-6 || t < -1e-6 || s + t > 1 + 1e-6) continue;
        places[(y * wide + x) * 2] = p.u + (q.u - p.u) * s + (r.u - p.u) * t; places[(y * wide + x) * 2 + 1] = p.v + (q.v - p.v) * s + (r.v - p.v) * t;
      }
    }
  }
  return places;
}

/** The contents as the layer shows them, cut to what is painted. */
export function shownIn(contents: Picture, placed: PlacedLayer): Picture {
  const corners = cornersOf(placed), sheet = sheetOf(placed), to = homographyFromUnitSquare(corners), reach = sheet && to ? sheet.map((one) => applyHomography(to, one) ?? corners[0]) : [];
  // A bent sheet lies inside of its points.
  const wide = boundsOf([...corners, ...reach] as unknown as QuadCorners), box = { left: Math.floor(wide.left) - 1, top: Math.floor(wide.top) - 1, right: Math.ceil(wide.right) + 1, bottom: Math.ceil(wide.bottom) + 1 }, width = box.right - box.left, height = box.bottom - box.top;
  if (!(width * height <= MOST_PIXELS)) throw new Error('it is too large');
  const far = (a: number, b: number): number => Math.hypot(corners[a]!.x - corners[b]!.x, corners[a]!.y - corners[b]!.y), across = Math.max(1, Math.round(Math.max(far(0, 1), far(3, 2)))), down = Math.max(1, Math.round(Math.max(far(0, 3), far(1, 2))));
  const small = across === contents.width && down === contents.height ? contents : resize({ ...contents, left: 0, top: 0 }, { width: across, height: down, fit: 'stretch' }), places = placesIn(placed, box), data = new Uint8ClampedArray(width * height * 4), { data: from } = small;
  const weigh = (t: number): number[] => [((-0.5 * t + 1) * t - 0.5) * t, (1.5 * t - 2.5) * t * t + 1, ((-1.5 * t + 2) * t + 0.5) * t, (0.5 * t - 0.5) * t * t], held = (value: number, most: number): number => Math.min(most, Math.max(0, value)), soft = (value: number): number => Math.min(1, Math.max(0, value + 0.5));
  for (let at = 0; at < width * height; at += 1) {
    const u = places[at * 2]! * across, v = places[at * 2 + 1]! * down;
    if (!(u > -0.5 && v > -0.5 && u < across + 0.5 && v < down + 0.5)) continue;
    const x = Math.floor(u - 0.5), y = Math.floor(v - 0.5), h = weigh(u - 0.5 - x), w = weigh(v - 0.5 - y), sum = [0, 0, 0, 0];
    for (let row = 0; row < 4; row += 1) for (let column = 0; column < 4; column += 1) {
      const by = h[column]! * w[row]!, pixel = (held(y + row - 1, down - 1) * across + held(x + column - 1, across - 1)) * 4, a = from[pixel + 3]! * by;
      for (let channel = 0; channel < 3; channel += 1) sum[channel]! += from[pixel + channel]! * a;
      sum[3]! += a;
    }
    const alpha = sum[3]!;
    if (alpha < 0.5) continue;
    for (let channel = 0; channel < 3; channel += 1) data[at * 4 + channel] = sum[channel]! / alpha;
    data[at * 4 + 3] = Math.min(255, alpha) * soft(u) * soft(across - u) * soft(v) * soft(down - v);
  }
  const made = { width, height, left: box.left, top: box.top, data }, ink = inkBox(made);
  if (!ink) throw new Error('nothing of it would be seen');
  // `inkBox` counts on the canvas.
  const out = { width: ink.right - ink.left, height: ink.bottom - ink.top, left: ink.left, top: ink.top, data: new Uint8ClampedArray((ink.right - ink.left) * (ink.bottom - ink.top) * 4) };
  for (let y = 0; y < out.height; y += 1) { const start = ((y + ink.top - box.top) * width + ink.left - box.left) * 4; out.data.set(data.subarray(start, start + out.width * 4), y * out.width * 4); }
  return out;
}

/** Whether two pictures show the same to the eye: means of six by six pixels, so that another way of making them smaller does not count. */
function looksAlike(one: Picture, other: Picture): boolean {
  const left = Math.min(one.left, other.left), top = Math.min(one.top, other.top), wide = Math.max(one.left + one.width, other.left + other.width) - left, high = Math.max(one.top + one.height, other.top + other.height) - top, cell = 6, across = Math.ceil(wide / cell), cells = [one, other].map((picture) => {
    const sums = new Float64Array(across * Math.ceil(high / cell) * 4);
    for (let y = 0; y < picture.height; y += 1) for (let x = 0; x < picture.width; x += 1) {
      const at = (y * picture.width + x) * 4, to = (Math.floor((y + picture.top - top) / cell) * across + Math.floor((x + picture.left - left) / cell)) * 4, a = picture.data[at + 3]!;
      for (let channel = 0; channel < 3; channel += 1) sums[to + channel]! += picture.data[at + channel]! * a / 255;
      sums[to + 3]! += a;
    }
    return sums;
  });
  let off = 0, strong = 0, count = 0;
  for (let at = 0; at < cells[0]!.length; at += 4) {
    if (cells[0]![at + 3]! + cells[1]![at + 3]! === 0) continue;
    const far = Math.max(...[0, 1, 2, 3].map((channel) => Math.abs(cells[0]![at + channel]! - cells[1]![at + channel]!) / cell / cell));
    off += far; count += 1; if (far > 40) strong += 1;
  }
  return count > 0 && off / count < 7 && strong / count < 0.03;
}

/** The old contents as a picture; null when this kit cannot open such a file. */
function openedFile(bytes: Uint8Array): Picture | null {
  const plain = ({ data, height, width }: { data: Uint8Array | Uint8ClampedArray; height: number; width: number }): Picture => ({ width, height, left: 0, top: 0, data: new Uint8ClampedArray(data) });
  try {
    if (bytes[0] === 0x89) return plain(openPng(bytes)());
    if (bytes[0] === 0xff) return plain(jpeg.decode(bytes, { useTArray: true, maxMemoryUsageInMB: 1024, maxResolutionInMP: 120 }));
    if (latin.decode(bytes.subarray(0, 4)) === '8BPS') return storedPicture(splitPsd(bytes));
  } catch { /* Damaged, or of a kind that is not read here. */ }
  return null;
}
/** Its number of pixels, also of a file this kit cannot draw. */
const sizeOf = (placed: PlacedLayer, opened: Picture | null): { width: number; height: number } => ({ width: opened?.width ?? Math.round(placed.width ?? 0), height: opened?.height ?? Math.round(placed.height ?? 0) });

const isSolid = ({ data }: Picture): boolean => { for (let at = 3; at < data.length; at += 4) if (data[at]! < 255) return false; return true; };

/** What one photo became inside: layers that shared their old contents share the new ones. */
const sharedIn = new WeakMap<Picture, Map<string, { readonly id: string; readonly contents: Picture }>>();

/** `change` gets the old contents and gives the new ones, just as large. Throws one sentence that says why it cannot be, and has changed nothing then. */
export async function withContents(layer: Layer, name: string, change: (old: Picture | null, size: { width: number; height: number }) => Picture | Promise<Picture>, photo?: Picture): Promise<void> {
  const { doc, placed } = layer;
  if (!placed) throw new Error(`“${layer.name}” is no smart object`);
  const cannot = (why: string): Error => new Error(`it is a smart object, and ${why}. Do this one in Photoshop with Replace Contents; or, as a plain picture, with setPicture(picture, { turnIntoPicture: true })`);
  if (placed.filter) throw cannot('its smart filters can only be drawn by Photoshop');
  const block = doc.file.blocks.find((one) => LINKED.includes(one.key) && entriesOf(one).some(({ id }) => id === placed.id)), entry = block && entriesOf(block).find(({ id }) => id === placed.id), stored = layer.embedded;
  if (!block || !entry || !stored) throw cannot('its picture is a file outside of this one');
  const old = openedFile(stored.data), size = sizeOf(placed, old), shown = layer.picture();
  if (!(size.width >= 1 && size.height >= 1 && size.width * size.height <= MOST_PIXELS)) throw cannot('its contents are too large, or their size is not said');
  try {
    if (old) { if (shown.data.length && !looksAlike(shownIn(old, placed), shown)) throw new Error('drawn here, its old contents look unlike what the file shows'); }
    else {
      // The old contents cannot be opened: then only a flat sheet is sure, and its corners must be where its picture is.
      const box = boundsOf(cornersOf(placed));
      if (sheetOf(placed)) throw new Error('it is bent, and its old contents cannot be opened here to see how');
      if (shown.data.length && (shown.left < box.left - 2 || shown.top < box.top - 2 || shown.left + shown.width > box.right + 2 || shown.top + shown.height > box.bottom + 2)) throw new Error('its picture does not lie where its corners are');
    }
  } catch (error) { throw cannot(error instanceof Error ? error.message : String(error)); }
  const shares = photo && (sharedIn.get(photo) ?? sharedIn.set(photo, new Map()).get(photo)!), known = shares?.get(placed.id), isThere = known && doc.file.blocks.some((one) => LINKED.includes(one.key) && entriesOf(one).some(({ id }) => id === known.id));
  const contents = isThere ? known.contents : await change(old, size);
  if (contents.width !== size.width || contents.height !== size.height) throw new Error('the new contents must be as large as the old ones');
  const picture = shownIn(contents, placed);
  if (isThere) { layer.takeContents(known.id, picture, doc.file.blocks); return; }
  const dpi = placed.resolution?.units === 'Density' ? placed.resolution.value : 72, data = new Uint8Array(contents.data.buffer, contents.data.byteOffset, contents.data.byteLength), isJpeg = size.width * size.height > 2_000_000 && isSolid(contents);
  const profile = srgbIccProfile(), bytes = isJpeg ? embedJpegIccProfile(embedJpegPixelDensity(new Uint8Array(jpeg.encode({ width: size.width, height: size.height, data }, 95).data), dpi), profile) : embedPackedPngProfile(embedPngPixelDensity(encodeRgba8Png({ ...size, data }), dpi), zlibSync(profile), 'sRGB');
  const id = freshId(placed.id, bytes), made = entryWith(entry, stored.data, id, `${name.replace(/^.*\//u, '').replace(/\.[^.]+$/u, '')}.${isJpeg ? 'jpg' : 'png'}`, isJpeg ? 'JPEG' : 'png ', bytes);
  const others = doc.all().some((one) => one.record !== layer.record && one.placed?.id === placed.id), stay = entriesOf(block).filter((one) => others || one.id !== placed.id).map((one) => one.bytes), parts = [...stay, made], whole = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) { whole.set(part, at); at += part.length; }
  layer.takeContents(id, picture, doc.file.blocks.map((one) => (one === block ? { ...one, data: whole, pad: (4 - whole.length % 4) % 4 } : one)));
  shares?.set(placed.id, { id, contents });
}
/** What a smart object holds, and how places of the file lie in it; that is null where it is bent or seen from the side. */
export function contentsOf(layer: Layer): { readonly picture: Picture; readonly way: Way | null } | null {
  const { embedded, placed } = layer, picture = embedded && placed ? openedFile(embedded.data) : null;
  if (!picture || !placed) return null;
  const [a, b, c, d] = cornersOf(placed), isBent = (placed.warp?.style ?? 'none') !== 'none' || Math.hypot(a.x + c.x - b.x - d.x, a.y + c.y - b.y - d.y) > 1, { height, width } = picture;
  return { picture, way: isBent ? null : back([(b.x - a.x) / width, (d.x - a.x) / height, a.x, (b.y - a.y) / width, (d.y - a.y) / height, a.y]) };
}
/** A photo into a smart object, as it goes into any other place: a frame is filled, a thing stands where the old one stood. */
export async function photoInto(layer: Layer, photo: Picture, name: string, tell: (caution: Caution) => void): Promise<void> {
  await withContents(layer, name, (old, { height, width }) => {
    if (isLaidBack(photo, width, height)) return photo;
    const frame = old ?? { width, height, left: 0, top: 0, data: new Uint8ClampedArray(width * height * 4).fill(255) }, ink = old && !isFrame(old) ? inkBox(old) : null;
    if (!ink) { const { data } = laidInPlace({ picture: frame, isHeld: false }, photo, tell); return { width, height, left: 0, top: 0, data }; }
    // The thing alone, without the clear room around it.
    const wide = ink.right - ink.left, high = ink.bottom - ink.top, seen = { width: wide, height: high, left: ink.left, top: ink.top, data: new Uint8ClampedArray(wide * high * 4) };
    for (let y = 0; y < high; y += 1) seen.data.set(frame.data.subarray(((y + ink.top) * width + ink.left) * 4, ((y + ink.top) * width + ink.right) * 4), y * wide * 4);
    const made = laidInPlace({ picture: seen, isHeld: false }, photo, tell, { left: 0, right: width }), out = new Uint8ClampedArray(width * height * 4);
    for (let y = Math.max(0, -made.top); y < Math.min(made.height, height - made.top); y += 1) for (let x = Math.max(0, -made.left); x < Math.min(made.width, width - made.left); x += 1) out.set(made.data.subarray((y * made.width + x) * 4, (y * made.width + x) * 4 + 4), ((y + made.top) * width + x + made.left) * 4);
    return { width, height, left: 0, top: 0, data: out };
  }, photo);
}
