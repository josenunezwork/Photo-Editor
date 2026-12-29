import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname } from 'node:path';
import jpeg from 'jpeg-js';
import { concatenateBytes } from '@/lib/bytes';
import { readCameraData, withCameraData } from '@/lib/export/convertPhotos/cameraData';
import { bytesStartWith, embedPngIccProfile, webpSrgbProfileParts } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { srgbIccProfile } from '@/lib/export/srgbProfile';
import { encodeTiff } from '@/lib/export/tiff';
import { encodeWebpLossless } from '@/lib/export/webpLossless';
import { layPatch, type HandPatch } from '@/lib/hand/patch';
import type { HandPhoto } from '@/lib/hand/snapPath';
import { extractColorProfileFromBytes } from '@/lib/image/colorProfile';
import { isTiffSignature } from '@/lib/image/openableImageFile';
import { decodeTiff, readTiffDimensions } from '@/lib/image/tiffDecoder';
import { webpOrientation } from '@/lib/image/webpTurn';
import { parseCaptureMetadata } from '@/lib/library/captureMetadata';
import { loadColourWasm } from '../marketplaceBatch/colourWasm';
import { applyOrientation, COLOUR_WASM_SHA256, decodeSource, releaseReplacedRaster } from '../marketplaceBatch/decode';
import { inspectEmbeddedColorTransform } from '../marketplaceBatch/iccConvert';
import { jpegWasmMode, loadJpegWasmEncoder } from '../marketplaceBatch/jpegWasmEncoder';
import { MAX_SOURCE_PIXELS } from '../marketplaceBatch/sourceGuard';

export interface HandImageMeta {
  readonly colorProfile: Uint8Array | null;
  readonly cameraData: Uint8Array | null;
}

export interface LoadedHandImage {
  readonly photo: HandPhoto;
  readonly meta: HandImageMeta;
}

const require = createRequire(import.meta.url);
const ICC_SIG = new TextEncoder().encode('ICC_PROFILE\0');
const MAX_ICC_CHUNK = 65_519;

export function assertAllowedPath(filePath: string): void {
  if (/(?:holdout|heldout)/iu.test(filePath)) throw new Error(`Refused path: ${filePath}`);
}

function exifOrientation(bytes: Uint8Array, cameraData: Uint8Array | null): number {
  if (cameraData) return parseCaptureMetadata(cameraData)?.orientation ?? 1;
  return parseCaptureMetadata(bytes.subarray(0, Math.min(bytes.length, 256 * 1024)))?.orientation ?? 1;
}

function toHandPhoto(rgba: Uint8Array, width: number, height: number): HandPhoto {
  return { width, height, data: new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength) };
}

function decodeRefusalMessage(reason: string): string {
  if (reason.startsWith('unsupported-format:') || reason === 'heic-requires-decoder') {
    return 'Unsupported image format. Give a PNG, JPEG, WebP, or TIFF file.';
  }
  if (reason === 'too-large') return 'This photo is larger than the 64-megapixel limit.';
  if (reason.startsWith('cmyk-unsupported:')) return 'This CMYK JPEG has no color profile and cannot be converted safely; save it as sRGB first.';
  if (reason.startsWith('jpeg-precision-unsupported:')) return 'Only 8-bit JPEGs are supported on the command line; save it as an 8-bit JPEG or PNG first.';
  if (reason.startsWith('16-bit-unsupported:')) return '16-bit PNGs cannot be decoded without a browser; save it as an 8-bit PNG or TIFF first.';
  if (reason.startsWith('icc-lut-requires-browser:')) return 'This photo uses a color profile that cannot be converted without a browser; save it as sRGB first.';
  return reason.replace(/^[a-z0-9-]+:\s*/i, '');
}

/** Loads PNG, JPEG, WebP, or TIFF as upright sRGB RGBA8 without a browser, preserving ICC and EXIF camera data. */
export function loadHandImage(filePath: string): LoadedHandImage {
  assertAllowedPath(filePath);
  if (!existsSync(filePath)) throw new Error(`There is no file ${filePath}`);
  if (statSync(filePath).isDirectory()) throw new Error('Give one photo file, not a folder: a plan belongs to one photo.');
  const bytes = new Uint8Array(readFileSync(filePath));
  const rawCamera = readCameraData(bytes);
  const cameraData = rawCamera instanceof Uint8Array ? rawCamera : null;
  if (rawCamera === 'left-out') console.error('The camera data of this photo could not be carried over: the new file has no place, date or camera in it.');

  if (isTiffSignature(bytes)) {
    const dims = readTiffDimensions(bytes);
    if (dims.width * dims.height > MAX_SOURCE_PIXELS) throw new Error('This photo is larger than the 64-megapixel limit.');
    const decoded = decodeTiff(bytes);
    const extracted = extractColorProfileFromBytes(bytes).data;
    const colorProfile = decoded.colourProfile === 'applied'
      ? srgbIccProfile()
      : decoded.colourProfile === 'srgb'
        ? extracted ?? srgbIccProfile()
        : null;
    return { photo: toHandPhoto(decoded.data, decoded.width, decoded.height), meta: { colorProfile, cameraData } };
  }

  const direct = decodeSource(bytes);
  if (direct.ok) {
    let { rgba, width, height } = direct.source;
    if (direct.source.format === 'png') {
      const upright = applyOrientation(rgba, width, height, exifOrientation(bytes, cameraData));
      releaseReplacedRaster(rgba, upright);
      ({ rgba, width, height } = upright);
    }
    const colorProfile = direct.source.colorProfile ? srgbIccProfile() : extractColorProfileFromBytes(bytes).data;
    return { photo: toHandPhoto(rgba, width, height), meta: { colorProfile, cameraData } };
  }

  if (direct.reason === 'webp-requires-browser') {
    const wasm = loadColourWasm(COLOUR_WASM_SHA256);
    const icc = inspectEmbeddedColorTransform(bytes, { legacy: !wasm });
    if (icc.kind === 'browser-required') {
      throw new Error(`This WebP uses a color profile (${icc.profileName}) that cannot be converted without a browser; save it as sRGB first.`);
    }
    const decoded = wasm?.decodeWebp(bytes);
    if (!decoded) throw new Error('Could not decode this WebP file.');
    if (decoded.width * decoded.height > MAX_SOURCE_PIXELS) throw new Error('This photo is larger than the 64-megapixel limit.');
    if (icc.kind === 'rgb-matrix') icc.apply(decoded.rgba);
    else if (icc.kind === 'wasm-transform' && !wasm?.transformRgba8(icc.icc, decoded.rgba)) {
      throw new Error(`This WebP uses a color profile (${icc.profileName}) that cannot be converted without a browser; save it as sRGB first.`);
    }
    const upright = applyOrientation(decoded.rgba, decoded.width, decoded.height, webpOrientation(bytes));
    releaseReplacedRaster(decoded.rgba, upright);
    const colorProfile = icc.kind !== 'untagged-or-srgb' ? srgbIccProfile() : extractColorProfileFromBytes(bytes).data;
    return { photo: toHandPhoto(upright.rgba, upright.width, upright.height), meta: { colorProfile, cameraData } };
  }

  if (direct.reason.startsWith('cmyk-icc-requires-managed-decode: ')) {
    const wasm = loadColourWasm(COLOUR_WASM_SHA256);
    const extracted = extractColorProfileFromBytes(bytes).data;
    const decoded = wasm && extracted ? wasm.decodeCmykJpeg(bytes, extracted) : null;
    if (!decoded) throw new Error('Could not convert this CMYK JPEG without a browser; save it as sRGB first.');
    const upright = applyOrientation(decoded.rgba, decoded.width, decoded.height, exifOrientation(bytes, cameraData));
    releaseReplacedRaster(decoded.rgba, upright);
    return { photo: toHandPhoto(upright.rgba, upright.width, upright.height), meta: { colorProfile: srgbIccProfile(), cameraData } };
  }

  throw new Error(decodeRefusalMessage(direct.reason));
}

/** Splices an ICC profile into a freshly encoded JPEG (after JFIF APP0 if present, chunked if large). */
function embedJpegIcc(source: Uint8Array, profile: Uint8Array): Uint8Array {
  const total = Math.ceil(profile.length / MAX_ICC_CHUNK);
  if (total === 0 || total > 255) return source;
  const segments: Uint8Array[] = [];
  for (let i = 0; i < total; i += 1) {
    const chunk = profile.subarray(i * MAX_ICC_CHUNK, (i + 1) * MAX_ICC_CHUNK);
    const seg = new Uint8Array(chunk.length + 18);
    seg[0] = 0xff; seg[1] = 0xe2;
    new DataView(seg.buffer).setUint16(2, seg.length - 2, false);
    seg.set(ICC_SIG, 4);
    seg[16] = i + 1; seg[17] = total;
    seg.set(chunk, 18);
    segments.push(seg);
  }
  const at = source.length >= 6 && source[2] === 0xff && source[3] === 0xe0 && bytesStartWith(source, [0x4a, 0x46, 0x49, 0x46, 0], 6)
    ? 4 + ((source[4]! << 8) | source[5]!)
    : 2;
  return concatenateBytes([source.subarray(0, at), ...segments, source.subarray(at)]);
}

let webpEncPromise: Promise<((data: Uint8Array | Uint8ClampedArray, w: number, h: number, q: number) => Uint8Array | null) | null> | null = null;

async function encodeWebpNode(data: Uint8Array | Uint8ClampedArray, width: number, height: number, quality: number): Promise<Uint8Array> {
  webpEncPromise ??= (async () => {
    try {
      const factory = (require('@jsquash/webp/codec/enc/webp_enc_simd.js') as { default: (opt: object) => Promise<{ encode(d: Uint8Array | Uint8ClampedArray, w: number, h: number, cfg: object): Uint8Array | null }> }).default;
      const wasmBytes = readFileSync(require.resolve('@jsquash/webp/codec/enc/webp_enc_simd.wasm'));
      const mod = await factory({
        noInitialRun: true,
        printErr: () => undefined,
        instantiateWasm: (imports: WebAssembly.Imports, done: (inst: WebAssembly.Instance) => void) => {
          const inst = new WebAssembly.Instance(new WebAssembly.Module(wasmBytes), imports);
          done(inst);
          return inst.exports;
        },
      });
      return (d: Uint8Array | Uint8ClampedArray, w: number, h: number, q: number) => mod.encode(d, w, h, {
        quality: q, target_size: 0, target_PSNR: 0, method: 3, sns_strength: 50, filter_strength: 60, filter_sharpness: 0,
        filter_type: 1, partitions: 0, segments: 4, pass: 1, show_compressed: 0, preprocessing: 0, autofilter: 0,
        partition_limit: 0, alpha_compression: 1, alpha_filtering: 1, alpha_quality: 100, lossless: 0, exact: 0,
        image_hint: 0, emulate_jpeg_size: 0, thread_level: 0, low_memory: 0, near_lossless: 100, use_delta_palette: 0, use_sharp_yuv: 0,
      });
    } catch { return null; }
  })();
  const enc = await webpEncPromise;
  const encoded = enc?.(data, width, height, quality);
  return encoded ?? encodeWebpLossless({ width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });
}

/** Writes RGBA8 pixels as JPEG, PNG, WebP, or TIFF according to extension, keeping ICC profile and EXIF camera data. */
export async function saveHandImage(
  filePath: string,
  width: number,
  height: number,
  data: Uint8Array | Uint8ClampedArray,
  options: { readonly quality?: number; readonly meta?: HandImageMeta } = {},
): Promise<void> {
  assertAllowedPath(filePath);
  mkdirSync(dirname(filePath), { recursive: true });
  const ext = extname(filePath).toLowerCase();
  const quality = options.quality ?? 94;
  const meta = options.meta;
  const u8 = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

  if (ext === '.tif' || ext === '.tiff') {
    const out = encodeTiff({ width, height, data: u8 }, { compression: 'packbits', colorProfile: meta?.colorProfile ?? null });
    writeFileSync(filePath, out);
    return;
  }
  if (ext === '.png') {
    let out: Uint8Array = encodeRgba8Png({ width, height, data: u8 });
    if (meta?.colorProfile) out = await embedPngIccProfile(out, meta.colorProfile, 'Source ICC');
    if (meta?.cameraData) {
      const blob = await withCameraData(new Blob([out as BlobPart], { type: 'image/png' }), 'png', meta.cameraData, width, height);
      out = new Uint8Array(await blob.arrayBuffer());
    }
    writeFileSync(filePath, out);
    return;
  }
  if (ext === '.webp') {
    let out = await encodeWebpNode(u8, width, height, quality);
    const profile = meta?.colorProfile ?? (meta?.cameraData ? srgbIccProfile() : null);
    if (profile) out = concatenateBytes(webpSrgbProfileParts(out, profile));
    if (meta?.cameraData) {
      const blob = await withCameraData(new Blob([out as BlobPart], { type: 'image/webp' }), 'webp', meta.cameraData, width, height);
      out = new Uint8Array(await blob.arrayBuffer());
    }
    writeFileSync(filePath, out);
    return;
  }
  if (ext === '.jpg' || ext === '.jpeg' || ext === '') {
    let out: Uint8Array = loadJpegWasmEncoder()?.encodeRgba8(u8, width, height, jpegWasmMode(quality))
      ?? new Uint8Array(jpeg.encode({ width, height, data: Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength) }, quality).data);
    if (meta?.colorProfile) out = embedJpegIcc(out, meta.colorProfile);
    if (meta?.cameraData) {
      const blob = await withCameraData(new Blob([out as BlobPart], { type: 'image/jpeg' }), 'jpeg', meta.cameraData, width, height);
      out = new Uint8Array(await blob.arrayBuffer());
    }
    writeFileSync(filePath, out);
    return;
  }
  throw new Error(`Unsupported output format ${ext}. Use .jpg, .png, .webp, or .tif.`);
}

/** Straight-alpha Porter-Duff source-over onto a transparent RGBA buffer (for see-through `--paint` PNGs). */
export function compositeTransparentPatches(
  width: number,
  height: number,
  entries: readonly { readonly patch: HandPatch; readonly strength: number }[],
): Uint8ClampedArray {
  const out = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  for (const { patch, strength } of entries) {
    if (strength > 0) layPatch(out, patch, strength);
  }
  return out.data;
}

export const defaultSidecarPath = (outPath: string): string => `${outPath}.hand.json`;
export const defaultSheetPath = (outPath: string): string => outPath.replace(/\.(?:png|jpe?g|webp|tiff?)$/iu, '') + '.sheet.jpg';
export const defaultLookPath = (
  photoPath: string,
  suffix: string,
  box?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
): string => {
  const stem = photoPath.replace(/\.(?:png|jpe?g|webp|tiff?)$/iu, '');
  const boxTag = box ? `-${Math.round(box.x)}-${Math.round(box.y)}-${Math.round(box.w)}-${Math.round(box.h)}` : '';
  return `${stem}.${suffix}${boxTag}.jpg`;
};
