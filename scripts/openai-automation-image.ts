import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';

import type { OpenAiAutomationImageContext, OpenAiAutomationImageRole } from '../src/lib/automation/provider/responsesProtocol';
import { openAiAutomationProviderImageLabel } from '../src/lib/automation/provider/responsesProtocol';

export const MAX_PROVIDER_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_PROVIDER_IMAGE_DIMENSION = 16_384;
export const MAX_PROVIDER_IMAGE_PIXELS = 64_000_000;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export type ProviderImageMediaType = 'image/jpeg' | 'image/png' | 'image/webp';
interface ImageDimensions { height: number; width: number; }
interface StableStat { dev: number; ino: number; mtimeMs: number; size: number; isFile(): boolean; }
interface StableReadFs { closeSync(fd: number): void; fstatSync(fd: number): StableStat; openSync(path: string, flags: string): number; readSync(fd: number, buffer: Buffer, offset: number, length: number, position: number): number; }
const nodeFs: StableReadFs = { closeSync, fstatSync, openSync, readSync };

function fail(message: string): never { throw new Error('Image input was rejected before provider upload: ' + message); }
function imageMimeType(filePath: string): ProviderImageMediaType { const extension = extname(filePath).toLowerCase(); if (extension === '.png') return 'image/png'; if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg'; if (extension === '.webp') return 'image/webp'; throw new Error('--image supports PNG, JPEG, or WebP files.'); }
function boundedDimensions(width: number, height: number): ImageDimensions { if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_PROVIDER_IMAGE_DIMENSION || height > MAX_PROVIDER_IMAGE_DIMENSION || width * height > MAX_PROVIDER_IMAGE_PIXELS) fail('image dimensions exceed the 16,384 px / 64 MP decode limit.'); return { height, width }; }
function readU32(bytes: Buffer, offset: number): number { return bytes.readUInt32BE(offset); }
function crc32(bytes: Buffer): number { let crc = 0xffffffff; for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); } return (crc ^ 0xffffffff) >>> 0; }

/** Reads exactly one stable regular file, never allocating or reading more than limit + 1 bytes. */
export interface StableBoundedSnapshot { byteLength: number; bytes: Buffer; dev: number; ino: number; lastModified: number; }
/** Snapshot bytes and identity are verified from the same descriptor after EOF. */
export function readStableBoundedSnapshot(path: string, limit = MAX_PROVIDER_IMAGE_BYTES, fs: StableReadFs = nodeFs): StableBoundedSnapshot {
  let fd: number | null = null;
  try {
    fd = fs.openSync(path, 'r'); const before = fs.fstatSync(fd);
    if (!before.isFile() || !Number.isSafeInteger(before.size) || before.size < 0 || before.size > limit) fail('input is not a regular file within the 25 MiB limit.');
    const storage = Buffer.allocUnsafe(Math.min(limit + 1, before.size + 1)); let total = 0;
    while (total < storage.length) { const count = fs.readSync(fd, storage, total, storage.length - total, total); if (count === 0) break; total += count; }
    if (total > limit || total === storage.length) fail('input grew beyond the bounded read limit.');
    const after = fs.fstatSync(fd);
    if (!after.isFile() || after.size !== before.size || after.dev !== before.dev || after.ino !== before.ino || after.mtimeMs !== before.mtimeMs || total !== before.size) fail('input changed while it was read.');
    return { byteLength: total, bytes: storage.subarray(0, total), dev: after.dev, ino: after.ino, lastModified: Math.trunc(after.mtimeMs) };
  } finally { if (fd !== null) fs.closeSync(fd); }
}
/** Backward-compatible byte-only view of the descriptor-stable snapshot. */
export function readStableBoundedFile(path: string, limit = MAX_PROVIDER_IMAGE_BYTES, fs: StableReadFs = nodeFs): Buffer { return readStableBoundedSnapshot(path, limit, fs).bytes; }

/** Strictly checks a PNG container and returns declared pixel dimensions; decoding verifies compressed pixels later. */
function validatePng(bytes: Buffer): ImageDimensions {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) fail('invalid PNG signature.');
  let offset = 8; let header: ImageDimensions | null = null; let sawData = false; let sawEnd = false; let sawPalette = false; let sawTransparency = false;
  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) fail('truncated PNG chunk.'); const length = readU32(bytes, offset); const end = offset + 12 + length;
    if (end > bytes.length) fail('PNG chunk length exceeds input.'); const type = bytes.toString('ascii', offset + 4, offset + 8); const payload = bytes.subarray(offset + 8, offset + 8 + length);
    if (!/^[A-Za-z]{4}$/.test(type) || readU32(bytes, offset + 8 + length) !== crc32(bytes.subarray(offset + 4, offset + 8 + length))) fail('invalid PNG chunk CRC or type.');
    if (type === 'acTL' || type === 'fcTL' || type === 'fdAT') fail('animated PNG is not supported.');
    if (type[0] !== type[0]?.toLowerCase() && !['IHDR', 'PLTE', 'IDAT', 'IEND'].includes(type)) fail('unknown critical PNG chunk.');
    if (type === 'IHDR') { if (header || offset !== 8 || length !== 13) fail('invalid PNG header.'); header = boundedDimensions(readU32(payload, 0), readU32(payload, 4)); }
    if (type === 'PLTE') { if (!header || sawData || sawPalette || length === 0 || length % 3 !== 0) fail('invalid PNG palette ordering.'); sawPalette = true; }
    if (type === 'tRNS') { if (!header || sawData || sawTransparency) fail('invalid PNG transparency ordering.'); sawTransparency = true; }
    if (type === 'IDAT') { if (!header || sawEnd) fail('invalid PNG data ordering.'); sawData = true; }
    if (type === 'IEND') { if (!header || !sawData || sawEnd || length !== 0 || end !== bytes.length) fail('invalid PNG end or trailing bytes.'); sawEnd = true; }
    offset = end;
  }
  if (!header || !sawData || !sawEnd) fail('incomplete PNG container.'); return header;
}
/** Canvas output is a new provider artifact: retain no ancillary metadata at all. */
function validateFreshPixelPng(bytes: Buffer): ImageDimensions {
  const dimensions = validatePng(bytes); let offset = 8;
  while (offset < bytes.length) { const length = readU32(bytes, offset); const type = bytes.toString('ascii', offset + 4, offset + 8); if (!['IHDR', 'IDAT', 'IEND'].includes(type)) fail('canonical PNG contains non-pixel metadata.'); offset += 12 + length; }
  return dimensions;
}

function jpegMarker(bytes: Buffer, offset: number): { marker: number; offset: number } { if (bytes[offset] !== 0xff) fail('invalid JPEG marker boundary.'); while (bytes[offset] === 0xff) offset += 1; const marker = bytes[offset]; if (marker === undefined || marker === 0x00) fail('invalid JPEG marker.'); return { marker, offset: offset + 1 }; }
function validateJpeg(bytes: Buffer): ImageDimensions {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) fail('invalid JPEG signature.'); let offset = 2; let dimensions: ImageDimensions | null = null; let sawScan = false;
  while (offset < bytes.length) {
    const markerInfo = jpegMarker(bytes, offset); const marker = markerInfo.marker; offset = markerInfo.offset;
    if (marker === 0xd9) { if (!sawScan || !dimensions || offset !== bytes.length) fail('invalid JPEG end or trailing bytes.'); return dimensions; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) fail('truncated JPEG segment.'); const length = bytes.readUInt16BE(offset); const end = offset + length;
    if (length < 2 || end > bytes.length) fail('invalid JPEG segment length.');
    if ((marker >= 0xc0 && marker <= 0xcf) && ![0xc4, 0xc8, 0xcc].includes(marker)) { if (length < 8 || dimensions) fail('invalid JPEG frame.'); dimensions = boundedDimensions(bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3)); }
    offset = end;
    if (marker !== 0xda) continue;
    if (!dimensions) fail('JPEG scan appeared before a frame.'); sawScan = true;
    for (;;) {
      if (offset + 1 >= bytes.length) fail('JPEG scan has no terminal marker.'); if (bytes[offset] !== 0xff) { offset += 1; continue; }
      const next = bytes[offset + 1]; if (next === 0x00 || (next !== undefined && next >= 0xd0 && next <= 0xd7)) { offset += 2; continue; }
      break;
    }
  }
  fail('JPEG has no terminal marker.');
}

function validateWebp(bytes: Buffer): ImageDimensions {
  if (bytes.length < 20 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP' || bytes.readUInt32LE(4) + 8 !== bytes.length) fail('invalid WebP RIFF container.');
  let offset = 12; let dimensions: ImageDimensions | null = null; let imageChunks = 0; let sawVp8x = false; let sawAlpha = false; let sawIccp = false; let sawExif = false; let sawXmp = false; let position = 0; let flags = 0;
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) fail('truncated WebP chunk.'); const type = bytes.toString('ascii', offset, offset + 4); const length = bytes.readUInt32LE(offset + 4); const payloadStart = offset + 8; const end = payloadStart + length + (length % 2);
    if (end > bytes.length || (length % 2 === 1 && bytes[payloadStart + length] !== 0)) fail('invalid WebP chunk length or padding.'); const payload = bytes.subarray(payloadStart, payloadStart + length);
    if (type === 'ANIM' || type === 'ANMF') fail('animated WebP is not supported.');
    if (type === 'VP8X') { if (sawVp8x || position !== 0 || length !== 10 || payload[1] !== 0 || payload[2] !== 0 || payload[3] !== 0 || (payload[0]! & ~0x3e) !== 0 || (payload[0]! & 0x02) !== 0) fail('invalid or animated WebP extended header.'); sawVp8x = true; flags = payload[0]!; dimensions = boundedDimensions(1 + payload.readUIntLE(4, 3), 1 + payload.readUIntLE(7, 3)); }
    else if (type === 'ICCP') { if (!sawVp8x || sawIccp || sawAlpha || imageChunks > 0 || sawExif || sawXmp) fail('invalid WebP ICCP ordering.'); sawIccp = true; }
    else if (type === 'ALPH') { if (!sawVp8x || sawAlpha || imageChunks > 0 || sawExif || sawXmp) fail('invalid WebP alpha ordering.'); sawAlpha = true; }
    else if (type === 'VP8 ') { if (imageChunks > 0 || length < 10 || !payload.subarray(3, 6).equals(Buffer.from([0x9d, 0x01, 0x2a]))) fail('invalid WebP lossy frame.'); imageChunks += 1; const frameDimensions = boundedDimensions(payload.readUInt16LE(6) & 0x3fff, payload.readUInt16LE(8) & 0x3fff); if (dimensions && (dimensions.width !== frameDimensions.width || dimensions.height !== frameDimensions.height)) fail('inconsistent WebP dimensions.'); dimensions = frameDimensions; }
    else if (type === 'VP8L') { if (imageChunks > 0 || sawAlpha || length < 5 || payload[0] !== 0x2f) fail('invalid WebP lossless frame.'); imageChunks += 1; const bits = payload.readUInt32LE(1); const frameDimensions = boundedDimensions((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1); if (dimensions && (dimensions.width !== frameDimensions.width || dimensions.height !== frameDimensions.height)) fail('inconsistent WebP dimensions.'); dimensions = frameDimensions; }
    else if (type === 'EXIF') { if (!sawVp8x || sawExif || imageChunks !== 1 || sawXmp) fail('invalid WebP EXIF ordering.'); sawExif = true; }
    else if (type === 'XMP ') { if (!sawVp8x || sawXmp || imageChunks !== 1) fail('invalid WebP XMP ordering.'); sawXmp = true; }
    else fail('unknown or ambiguous WebP chunk.');
    position += 1; offset = end;
  }
  if (offset !== bytes.length || imageChunks !== 1 || !dimensions || (!sawVp8x && (sawAlpha || sawIccp || sawExif || sawXmp)) || (sawVp8x && (((flags & 0x20) !== 0) !== sawIccp || ((flags & 0x10) !== 0) !== sawAlpha || ((flags & 0x08) !== 0) !== sawExif || ((flags & 0x04) !== 0) !== sawXmp))) fail('incomplete or inconsistent WebP image.'); return dimensions;
}

export function validateProviderImage(bytes: Buffer, mimeType: ProviderImageMediaType): ImageDimensions { if (bytes.length === 0 || bytes.length > MAX_PROVIDER_IMAGE_BYTES) fail('image exceeds the 25 MiB input limit.'); return mimeType === 'image/png' ? validatePng(bytes) : mimeType === 'image/jpeg' ? validateJpeg(bytes) : validateWebp(bytes); }

export interface CanonicalProviderImage { dataUrl: string; dimensions: ImageDimensions; sourceByteLength: number; }
export interface ProviderImageDecoder { canonicalImageFromBytes(bytes: Buffer, mediaType: ProviderImageMediaType): Promise<CanonicalProviderImage>; canonicalImageFromPath(path: string): Promise<CanonicalProviderImage>; close(): Promise<void>; imageContextFromPath(path: string, role?: OpenAiAutomationImageRole, ordinal?: number): Promise<OpenAiAutomationImageContext>; }
export interface ProviderImageDecoderOptions { launch?: () => Promise<Pick<Browser, 'close' | 'newPage'>>; }
export async function createProviderImageDecoder(options: ProviderImageDecoderOptions = {}): Promise<ProviderImageDecoder> {
  const browser = await (options.launch?.() ?? chromium.launch({ headless: true })); let page: Page;
  try { page = await browser.newPage(); } catch (error) { await browser.close().catch(() => undefined); throw error; }
  let closed = false;
  return {
    async close(): Promise<void> { if (!closed) { closed = true; await browser.close(); } },
    async canonicalImageFromBytes(source: Buffer, mimeType: ProviderImageMediaType): Promise<CanonicalProviderImage> {
      if (closed) fail('decoder is closed.'); const declared = validateProviderImage(source, mimeType); const sourceDataUrl = 'data:' + mimeType + ';base64,' + source.toString('base64');
      const output = await page.evaluate(async ({ dataUrl }) => new Promise<{ dataUrl: string; height: number; width: number }>((resolveResult, reject) => { const image = new Image(); image.onload = () => { try { const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight; const context = canvas.getContext('2d'); if (!context) throw new Error('Canvas2D is unavailable.'); context.drawImage(image, 0, 0); resolveResult({ dataUrl: canvas.toDataURL('image/png'), height: image.naturalHeight, width: image.naturalWidth }); } catch (error) { reject(error); } }; image.onerror = () => reject(new Error('Browser decoder rejected image bytes.')); image.src = dataUrl; }), { dataUrl: sourceDataUrl });
      const match = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(output.dataUrl); if (!match) fail('browser did not return a PNG data URL.'); const png = Buffer.from(match[1]!, 'base64'); const decoded = validateFreshPixelPng(png);
      const directMatch = decoded.width === declared.width && decoded.height === declared.height && output.width === declared.width && output.height === declared.height;
      const orientedJpegMatch = mimeType === 'image/jpeg' && decoded.width === declared.height && decoded.height === declared.width && output.width === declared.height && output.height === declared.width;
      if (png.length > MAX_PROVIDER_IMAGE_BYTES || (!directMatch && !orientedJpegMatch)) fail('decoded image dimensions or canonical PNG output are invalid (' + declared.width + 'x' + declared.height + ' -> ' + output.width + 'x' + output.height + ' -> ' + decoded.width + 'x' + decoded.height + ').');
      return { dataUrl: 'data:image/png;base64,' + png.toString('base64'), dimensions: decoded, sourceByteLength: source.length };
    },
    async canonicalImageFromPath(this: ProviderImageDecoder, filePath: string): Promise<CanonicalProviderImage> { const path = resolve(process.cwd(), filePath); const snapshot = readStableBoundedSnapshot(path); const image = await this.canonicalImageFromBytes(snapshot.bytes, imageMimeType(path)); return { ...image, sourceByteLength: snapshot.byteLength }; },
    async imageContextFromPath(this: ProviderImageDecoder, filePath: string, role: OpenAiAutomationImageRole = 'reference', ordinal = 1): Promise<OpenAiAutomationImageContext> { const image = await this.canonicalImageFromPath(filePath); return { detail: 'low', imageUrl: image.dataUrl, label: openAiAutomationProviderImageLabel(role, ordinal), role }; },
  };
}
/** One-off convenience API. Batch callers should create and reuse a decoder. */
export async function imageContextFromPath(filePath: string, role: OpenAiAutomationImageRole = 'reference', ordinal = 1): Promise<OpenAiAutomationImageContext> { const decoder = await createProviderImageDecoder(); try { return await decoder.imageContextFromPath(filePath, role, ordinal); } finally { await decoder.close(); } }
