/** A picture that a program made, written anew by the app. Of the file only the size, the pixels and the print density count; whatever else stands in it stays behind. */
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import { crc32, deflate, inflate } from 'node:zlib';

import { MOST_PIXELS } from './deskLimits';
import { deskCode } from './lockedPython';

/** Its words are told to the person and to whoever wrote the program. */
export class NotForPerson extends Error {}
export const writeBytes = (path: string, bytes: Uint8Array): Promise<void> => writeFile(path, bytes, { mode: 0o644 });
/** What it takes to write a file anew, loaded when it is first needed. */
export const WRITERS = {
  density: () => import('@/lib/image/density'), hand: () => import('../../../scripts/hand/io'), layered: () => import('ag-psd'), metadata: () => import('@/lib/export/metadata'), png: () => import('@/lib/export/pngWriter'), srgb: () => import('@/lib/export/srgbProfile'),
  tags: () => import('@/lib/export/fileTags'), tiff: () => import('@/lib/export/tiff'), tiffDecoder: () => import('@/lib/image/tiffDecoder'), webp: () => import('@/lib/export/webpLossless'),
};
/** All of it at once. In a terminal Ctrl-C ends the compiler of this command, too, and what is not there by then can no longer come: so it is called while a run still works. */
export const loadWriters = (): Promise<unknown> => Promise.all(Object.values(WRITERS).map((load) => load()));

const unpack = promisify<Uint8Array, object, Buffer>(inflate), pack = promisify<Uint8Array, object, Buffer>(deflate), DAMAGED = 'it is a damaged picture';
/** In pieces this large; zlib's own are 16 KB, and a large picture would come as ten thousand of them. */
const PIECE = 8 * 1024 ** 2;
/** Numbers for one pixel, by the color type of a PNG, and the bits that each of them may have. */
const PNG_KINDS: Readonly<Record<number, readonly [many: number, bits: readonly number[]]>> = { 0: [1, [1, 2, 4, 8, 16]], 2: [3, [8, 16]], 3: [1, [1, 2, 4, 8]], 4: [2, [8, 16]], 6: [4, [8, 16]] };

/**
 * A PNG without its pixels being packed for a screen and back: the rows are unpacked, held against the size and packed again. That takes a fourth of the time, keeps 16 bits and greys, and can be stopped, for zlib works beside us.
 * Null for one whose colors or place have to be worked out first: with a profile, turned, or sent in passes.
 */
async function anewPng(bytes: Buffer): Promise<{ readonly bytes: Uint8Array; readonly changed: readonly string[] } | null> {
  const rows: Buffer[] = [];
  let colors: Buffer | null = null, clear: Buffer | null = null, isMoving = false, isOver = false;
  for (let at = 8; !isOver;) {
    const size = at + 12 <= bytes.length ? bytes.readUInt32BE(at) : Infinity, name = bytes.toString('latin1', at + 4, at + 8), body = bytes.subarray(at + 8, at + 8 + size);
    if (at + 12 + size > bytes.length || (name === 'IHDR') !== (at === 8)) throw new NotForPerson(DAMAGED);
    if (['iCCP', 'cICP', 'gAMA', 'cHRM', 'eXIf'].includes(name)) return null;
    if (name === 'IDAT') rows.push(body); else if (name === 'PLTE') colors = body; else if (name === 'tRNS') clear = body; else if (name === 'acTL') isMoving = true;
    isOver = name === 'IEND'; at += 12 + size;
  }
  const head = Buffer.from(bytes.subarray(16, 29)), width = head.readUInt32BE(0), height = head.readUInt32BE(4), bits = head[8]!, type = head[9]!, [many, mayBe] = PNG_KINDS[type] ?? [0, []];
  if (!width || !height || !mayBe.includes(bits) || (type === 3) !== (colors !== null && type === 3)) throw new NotForPerson(DAMAGED);
  if (width * height > MOST_PIXELS) throw new NotForPerson(`it has ${Math.round(width * height / 1e6)} megapixels, and ${MOST_PIXELS / 1e6} is the most`);
  if (head[12]) return null;
  const row = Math.ceil(width * many * bits / 8) + 1, all = await unpack(Buffer.concat(rows), { maxOutputLength: row * height, chunkSize: Math.min(PIECE, Math.max(1024, row * height)) }).catch(() => null);
  if (all?.length !== row * height) throw new NotForPerson(DAMAGED);
  for (let at = 0; at < all.length; at += row) if (all[at]! > 4) throw new NotForPerson(DAMAGED);
  const hasColors = type === 3 && colors && colors.length % 3 === 0 && colors.length <= 768, hasClear = clear && clear.length === { 0: 2, 2: 6, 3: Math.min(clear.length, (colors?.length ?? 0) / 3) }[type];
  const { extractImageDensityFromBytes } = await WRITERS.density(), { pngChunk, pngDensityChunk } = await WRITERS.tags(), density = extractImageDensityFromBytes(bytes);
  head[10] = 0; head[11] = 0;
  const packed = await pack(all, { level: 1, chunkSize: Math.min(PIECE, Math.max(1024, all.length)) }), name = Buffer.from('....IDAT', 'latin1'), sum = Buffer.alloc(4);
  name.writeUInt32BE(packed.length); sum.writeUInt32BE(crc32(packed, crc32(name.subarray(4))));
  return {
    bytes: Buffer.concat([
      bytes.subarray(0, 8), pngChunk('IHDR', head), pngChunk('sRGB', Uint8Array.of(0)), ...(density === null ? [] : [pngDensityChunk(density)]), ...(hasColors ? [pngChunk('PLTE', colors!)] : []), ...(hasClear ? [pngChunk('tRNS', clear!)] : []),
      name, packed, sum, pngChunk('IEND', new Uint8Array(0)),
    ]),
    changed: isMoving ? ['only the first picture of an animation'] : [],
  };
}

interface Packing { readonly quality: number; /** 2: colors at half the width and height, as most files for the web have them. */ readonly chroma: 1 | 2 }
/** How a JPEG was packed. The usual tables are one table, scaled, so how coarse its first one is says the quality. */
function jpegPacking(bytes: Buffer): Packing {
  let quality = 90, chroma: Packing['chroma'] = 1;
  for (let at = 2; at + 4 < bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda; at += 2 + bytes.readUInt16BE(at + 2)) {
    const marker = bytes[at + 1]!;
    if (marker === 0xdb && bytes[at + 4] === 0) {
      // 3690 is the sum of the table for quality 50.
      const scale = bytes.subarray(at + 5, at + 69).reduce((sum, one) => sum + one, 0) / 3690;
      quality = Math.round(Math.min(95, Math.max(25, scale <= 1 ? 100 - scale * 50 : 50 / scale)));
    }
    if (marker >= 0xc0 && marker <= 0xc2 && bytes[at + 9] === 3 && bytes[at + 11] === 0x22) chroma = 2;
  }
  return { quality, chroma };
}
/** The quality that a WebP was packed with, out of the head of its picture, which is written bit by bit for an arithmetic decoder (RFC 6386, 9.2 to 9.6). */
function webpQuality(bytes: Buffer): number {
  let at = 12;
  while (at + 8 < bytes.length && bytes.toString('latin1', at, at + 4) !== 'VP8 ') at += 8 + bytes.readUInt32LE(at + 4) + bytes.readUInt32LE(at + 4) % 2;
  at += 18;
  if (at + 64 > bytes.length) return 90;
  let value = bytes.readUInt16BE(at), range = 255, shifts = 0;
  at += 2;
  const bit = (): number => {
    const split = 1 + (range - 1 >> 1), is = value >= split << 8;
    if (is) { range -= split; value -= split << 8; } else range = split;
    while (range < 128) { value <<= 1; range <<= 1; shifts += 1; if (shifts === 8) { shifts = 0; value |= bytes[at]!; at += 1; } }
    return Number(is);
  }, number = (bits: number): number => { let all = 0; for (let n = 0; n < bits; n += 1) all = all * 2 + bit(); return all; }, skip = (many: number, bits: number): void => { for (let n = 0; n < many; n += 1) if (bit()) number(bits); };
  let parts: number[] = [];
  number(2);
  if (bit()) {
    const hasMap = bit();
    if (bit()) { const isWhole = bit(), steps = [1, 2, 3, 4].map(() => { const value = bit() ? number(7) : 0; return value && bit() ? -value : value; }); if (isWhole) parts = steps; skip(4, 7); }
    if (hasMap) skip(3, 8);
  }
  number(10);
  if (bit() && bit()) skip(8, 7);
  number(2);
  // Of a picture in four parts each has a step of its own, and the quality lies in their middle.
  const first = number(7), step = parts.length ? parts.reduce((sum, one) => sum + one, 0) / parts.length : first, fine = (1 - step / 127) ** 3;
  // A little finer than it was: a picture that is packed for the second time has less left to keep.
  return Math.round(Math.min(95, Math.max(25, (fine < 0.5 ? fine * 1.5 : (fine + 1) / 2) * 100 + 5)));
}
/** Beside the code of the desk in the packaged app, else in this folder of the working copy. */
const packerFile = (): string => [join(deskCode(), 'lossyPacker.mjs'), join(deskCode(), '../scripts/pydesk/lossyPacker.mjs')].find(existsSync) ?? join(deskCode(), 'lossyPacker.mjs');
/** In a thread of its own. Null where that gave nothing. */
async function packedBeside(kind: 'jpeg' | 'webp', data: Uint8ClampedArray | Uint8Array, width: number, height: number, how: Packing, signal?: AbortSignal): Promise<Buffer | null> {
  const thread = new Worker(packerFile(), { workerData: { kind, data, width, height, ...how } }), halt = (): void => { void thread.terminate(); };
  signal?.addEventListener('abort', halt, { once: true });
  const made = await new Promise<Uint8Array | null>((done) => { thread.once('message', done); thread.once('error', () => { done(null); }); thread.once('exit', () => { done(null); }); });
  signal?.removeEventListener('abort', halt);
  signal?.throwIfAborted();
  return made && Buffer.from(made.buffer, made.byteOffset, made.byteLength);
}
/** What of a file the app's decoder leaves out, for the person. */
async function plainerIn(bytes: Buffer, kind: 'jpeg' | 'png' | 'tiff' | 'webp'): Promise<string[]> {
  const gone: string[] = [], DEEP = '8 bits for each color in the place of more', INKS = 'RGB in the place of CMYK';
  if (kind === 'webp') { if (bytes.subarray(0, 64).includes('ANIM')) gone.push('only the first picture of an animation'); }
  else if (kind === 'jpeg') { for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda; at += 2 + bytes.readUInt16BE(at + 2)) if (bytes[at + 1]! >= 0xc0 && bytes[at + 1]! <= 0xc2 && bytes[at + 9] === 4) gone.push(INKS); }
  else if (kind === 'png') { if (bytes[24] === 16) gone.push(DEEP); if (bytes.subarray(0, 4096).includes('acTL')) gone.push('only the first picture of an animation'); }
  else {
    const { isDeepTiff } = await WRITERS.tiffDecoder(), isLittle = bytes[0] === 0x49, short = (at: number): number => (isLittle ? bytes.readUInt16LE(at) : bytes.readUInt16BE(at)), long = (at: number): number => (isLittle ? bytes.readUInt32LE(at) : bytes.readUInt32BE(at));
    if (isDeepTiff(bytes)) gone.push(DEEP);
    const first = long(4), entries = short(first);
    for (let n = 0; n < entries; n += 1) if (short(first + 2 + n * 12) === 262 && short(first + 10 + n * 12) === 5) gone.push(INKS);
    if (long(first + 2 + entries * 12)) gone.push('only the first of its pages');
  }
  return gone;
}

/** Writes the picture at `path` anew, in the kind that its name says, and says what of it became plainer. */
export async function writePictureAnew(path: string, ending: string, signal?: AbortSignal): Promise<readonly string[]> {
  const bytes = await readFile(path), kind = bytes.toString('latin1', 1, 4) === 'PNG' ? 'png' : bytes.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : bytes[0] === 0xff ? 'jpeg' : 'tiff';
  if (kind === 'png' && ending === '.png') { const made = await anewPng(bytes); signal?.throwIfAborted(); if (made) { await writeBytes(path, made.bytes); return made.changed; } }
  const [{ loadHandImage, saveHandImage }, { srgbIccProfile }, { extractImageDensityFromBytes }] = await Promise.all([WRITERS.hand(), WRITERS.srgb(), WRITERS.density()]);
  let photo: ReturnType<typeof loadHandImage>['photo'];
  try { ({ photo } = loadHandImage(path)); } catch (error) { throw new NotForPerson(`it cannot be read as a picture: ${error instanceof Error ? error.message : String(error)}`); }
  signal?.throwIfAborted();
  const { data, height, width } = photo, meta = { colorProfile: srgbIccProfile(), cameraData: null }, density = extractImageDensityFromBytes(bytes), changed = await plainerIn(bytes, kind), pixels = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (ending === '.tif' || ending === '.tiff') {
    const { encodeTiff } = await WRITERS.tiff();
    await writeBytes(path, encodeTiff({ width, height, data: pixels }, { compression: 'packbits', colorProfile: meta.colorProfile, ...(density === null ? {} : { resolution: density }) }));
  } else if (ending === '.png') {
    const { pngExportBlobParts } = await WRITERS.metadata(), { encodeRgba8PngFastBytes } = await WRITERS.png(), made = encodeRgba8PngFastBytes({ width, height, data: pixels });
    await writeBytes(path, Buffer.concat(await pngExportBlobParts(made, { resolution: density ?? undefined, metadata: null, profile: true }) ?? [made]));
  } else if (ending === '.webp') {
    const isExact = bytes.subarray(0, 64).includes('VP8L');
    if (isExact) { const { encodeWebpLossless } = await WRITERS.webp(); await writeBytes(path, encodeWebpLossless({ width, height, data: pixels })); return changed; }
    const made = await packedBeside('webp', data, width, height, { quality: kind === 'webp' ? webpQuality(bytes) : 90, chroma: 2 }, signal);
    if (made) { const { webpSrgbProfileParts } = await WRITERS.metadata(); await writeBytes(path, Buffer.concat(webpSrgbProfileParts(made, meta.colorProfile))); } else await saveHandImage(path, width, height, data, { quality: 90, meta });
  } else {
    const { embedJpegIccProfile, embedJpegPixelDensity } = await WRITERS.tags(), how: Packing = kind === 'jpeg' ? jpegPacking(bytes) : { quality: 92, chroma: 1 }, packed = await packedBeside('jpeg', data, width, height, how, signal);
    if (!packed) await saveHandImage(path, width, height, data, { quality: how.quality, meta });
    const made = packed ? embedJpegIccProfile(packed, meta.colorProfile) : await readFile(path);
    await writeBytes(path, density === null ? made : embedJpegPixelDensity(made, density));
  }
  return changed;
}
