/** A picture that a program made, written anew by the app. Of the file only the size, the pixels and the print density count; whatever else stands in it stays behind. */
import { readFile, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { crc32, deflate, inflate } from 'node:zlib';

/** Its words are told to the person and to whoever wrote the program. */
export class NotForPerson extends Error {}
export const writeBytes = (path: string, bytes: Uint8Array): Promise<void> => writeFile(path, bytes, { mode: 0o644 });

const MOST_PIXELS = 64_000_000, unpack = promisify<Uint8Array, object, Buffer>(inflate), pack = promisify<Uint8Array, object, Buffer>(deflate), DAMAGED = 'it is a damaged picture';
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
  const { extractImageDensityFromBytes } = await import('@/lib/image/density'), { pngChunk, pngDensityChunk } = await import('@/lib/export/fileTags'), density = extractImageDensityFromBytes(bytes);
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

/** The quality that a JPEG was packed with, by how coarse its first table is: the usual tables are one table, scaled. */
function qualityOf(bytes: Buffer): number {
  for (let at = 2; at + 4 < bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda; at += 2 + bytes.readUInt16BE(at + 2)) {
    if (bytes[at + 1] !== 0xdb || bytes[at + 4]! >> 4) continue;
    // 3690 is the sum of the table for quality 50.
    const scale = bytes.subarray(at + 5, at + 69).reduce((sum, one) => sum + one, 0) / 3690;
    return Math.round(Math.min(95, Math.max(50, scale <= 1 ? 100 - scale * 50 : 50 / scale)));
  }
  return 90;
}
/** What of a file the app's decoder leaves out, for the person. */
async function plainerIn(bytes: Buffer, kind: 'jpeg' | 'png' | 'tiff' | 'webp'): Promise<string[]> {
  const gone: string[] = [], DEEP = '8 bits for each color in the place of more', INKS = 'RGB in the place of CMYK';
  if (kind === 'webp') { if (bytes.subarray(0, 64).includes('ANIM')) gone.push('only the first picture of an animation'); }
  else if (kind === 'jpeg') { for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda; at += 2 + bytes.readUInt16BE(at + 2)) if (bytes[at + 1]! >= 0xc0 && bytes[at + 1]! <= 0xc2 && bytes[at + 9] === 4) gone.push(INKS); }
  else if (kind === 'png') { if (bytes[24] === 16) gone.push(DEEP); if (bytes.subarray(0, 4096).includes('acTL')) gone.push('only the first picture of an animation'); }
  else {
    const { isDeepTiff } = await import('@/lib/image/tiffDecoder'), isLittle = bytes[0] === 0x49, short = (at: number): number => (isLittle ? bytes.readUInt16LE(at) : bytes.readUInt16BE(at)), long = (at: number): number => (isLittle ? bytes.readUInt32LE(at) : bytes.readUInt32BE(at));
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
  const [{ loadHandImage, saveHandImage }, { srgbIccProfile }, { extractImageDensityFromBytes }] = await Promise.all([import('../../../scripts/hand/io'), import('@/lib/export/srgbProfile'), import('@/lib/image/density')]);
  let photo: ReturnType<typeof loadHandImage>['photo'];
  try { ({ photo } = loadHandImage(path)); } catch (error) { throw new NotForPerson(`it cannot be read as a picture: ${error instanceof Error ? error.message : String(error)}`); }
  signal?.throwIfAborted();
  const { data, height, width } = photo, meta = { colorProfile: srgbIccProfile(), cameraData: null }, density = extractImageDensityFromBytes(bytes), changed = await plainerIn(bytes, kind), pixels = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (ending === '.tif' || ending === '.tiff') {
    const { encodeTiff } = await import('@/lib/export/tiff');
    await writeBytes(path, encodeTiff({ width, height, data: pixels }, { compression: 'packbits', colorProfile: meta.colorProfile, ...(density === null ? {} : { resolution: density }) }));
  } else if (ending === '.png') {
    const { pngExportBlobParts } = await import('@/lib/export/metadata'), { encodeRgba8PngFastBytes } = await import('@/lib/export/pngWriter'), made = encodeRgba8PngFastBytes({ width, height, data: pixels });
    await writeBytes(path, Buffer.concat(await pngExportBlobParts(made, { resolution: density ?? undefined, metadata: null, profile: true }) ?? [made]));
  } else if (ending === '.webp') {
    const isExact = bytes.subarray(0, 64).includes('VP8L');
    if (isExact) { const { encodeWebpLossless } = await import('@/lib/export/webpLossless'); await writeBytes(path, encodeWebpLossless({ width, height, data: pixels })); return changed; }
    // How finely it was packed cannot be read from it, so its size says it.
    await saveHandImage(path, width, height, data, { quality: 90, meta });
    if (kind === 'webp' && (await readFile(path)).length > bytes.length * 1.3) { signal?.throwIfAborted(); await saveHandImage(path, width, height, data, { quality: 75, meta }); }
  } else {
    const [{ jpegWasmMode, loadJpegWasmEncoder }, { embedJpegIccProfile, embedJpegPixelDensity }] = await Promise.all([import('../../../scripts/marketplaceBatch/jpegWasmEncoder'), import('@/lib/export/fileTags')]), quality = kind === 'jpeg' ? qualityOf(bytes) : 92;
    const packed = (fine: number): Uint8Array | null => loadJpegWasmEncoder()?.encodeRgba8(pixels, width, height, jpegWasmMode(fine, { optimizeHuffman: true, progressive: true })) ?? null;
    let made = packed(quality);
    // A file for the web has its colors at half the size, which our encoder does not do: a little less fine comes near the same size, and is taken only where that saves much.
    if (made && kind === 'jpeg' && made.length > bytes.length * 1.25) { signal?.throwIfAborted(); const coarser = packed(Math.max(50, quality - 12)); if (coarser && coarser.length < made.length * 0.85) made = coarser; }
    if (made) made = embedJpegIccProfile(made, meta.colorProfile); else { await saveHandImage(path, width, height, data, { quality, meta }); made = await readFile(path); }
    await writeBytes(path, density === null ? made : embedJpegPixelDensity(made, density));
  }
  return changed;
}
