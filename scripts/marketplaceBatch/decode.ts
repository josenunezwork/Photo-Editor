// Source decoding for the marketplace batch CLI. Pure JS (jpeg-js, pngjs) handles standard sRGB
// and matrix/shaper wide-gamut ICC profiles (Adobe RGB, Display P3, ProPhoto RGB) directly, and PNGs
// described only by cICP or gAMA/cHRM, and JPEGs that say Adobe RGB only in EXIF, through a synthesised matrix profile. The colour WASM
// (native/colour-wasm: moxcms, image-webp, zune-jpeg) converts LUT and grey ICC profiles, decodes WebP and
// profiled CMYK JPEGs, so none of those needs Chromium or Python. The old routes (Chromium's skcms pipeline,
// local Pillow/LittleCMS over pipes) remain only when the WASM does not load or GIMPSHOP_COLOUR_DECODER=legacy,
// and for 16-bit PNGs and non-RGB/grey/CMYK profiles. HEIC/HEIF goes through the editor's own libheif
// decoder (`decodeHeic`), loaded only when a HEIC file arrives.
import { execFile, spawnSync } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';

import { extractColorProfileFromBytes } from '@/lib/image/colorProfile';
import { readCameraData } from '@/lib/export/convertPhotos/cameraData';
import { parseImageMetadataDimensionsFromPrefix } from '@/lib/image/fastHeaderProbe';
import { readExifOrientation } from '@/lib/image/jpegXmpOrientation';
import { parseCaptureMetadata } from '@/lib/library/captureMetadata';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { loopbackOnlyProxy, startEgressSink, type EgressSink } from '../cli/loopbackEgress';
import { loadColourWasm, type ColourWasm } from './colourWasm';
import { inspectEmbeddedColorTransform, PNG_PRIMARIES_ONLY, type IccInspectOutcome } from './iccConvert';
import { decodeJpegRgbaFast } from './jpegWasmDecode';
import { declaredContainer, MAX_SOURCE_PIXELS, refusal, unreadColour } from './sourceGuard';

export interface DecodedSource {
  readonly format: 'jpeg' | 'png' | 'webp' | 'heic';
  readonly width: number;
  readonly height: number;
  /** Straight-alpha sRGB RGBA8 after orientation and embedded-profile conversion. */
  readonly rgba: Uint8Array;
  /** EXIF orientation 1–8 as read from the file (1 when absent); already applied to `rgba`. */
  readonly orientation: number;
  /** True when the PNG carries a non-opaque alpha channel; the alpha is then the coarse mask. */
  readonly alphaInput: boolean;
  /** Embedded ICC profile name when colour conversion to sRGB was applied. */
  readonly colorProfile?: string;
}

export type DecodeResult = Readonly<{ ok: true; source: DecodedSource }> | Readonly<{ ok: false; reason: string }>;

export interface BrowserColorDecoder {
  decodeToSrgb(bytes: Uint8Array, format: 'jpeg' | 'png' | 'webp'): Promise<DecodeResult>;
  close(): Promise<void>;
}

const MAX_PIXELS = MAX_SOURCE_PIXELS;
const PIXEL_TRANSFER_CHUNK_BYTES = 1024 * 1024;
const CMYK_ICC_NEEDS_MANAGED_DECODE = 'cmyk-icc-requires-managed-decode: ';
const exec = promisify(execFile);

/**
 * The JPEG decoders behind `decodeJpegRgbaFast` (mozjpeg WASM, then the vendored jpeg-js),
 * by exact package version. The decode cache identity (`colourDecoderIdentity`) hashes this file, so a decoder upgrade
 * edits this line and retires cached pixels; jpegWasmDecode.test.ts fails when it disagrees with what is installed.
 */
export const JPEG_DECODER_IDENTITY = '@jsquash/jpeg@1.6.0 > jpeg-js(vendored)';

/**
 * sha256 of native/colour-wasm/colour.wasm as built by native/colour-wasm/build.sh. Pinned here because the decode
 * cache identity (`colourDecoderIdentity`, scripts/catalogue/localMethod.ts) hashes this file: a rebuilt binary
 * changes this line and so retires every cached pixel. A binary that does not match is never run.
 */
export const COLOUR_WASM_SHA256 = '7c786658a8d3a2ad6fc6edc2f3f1350c8b574117c8930b27b3aca8be2090ff8e';

/** How many decodes each colour route converted in this process (receipts and tests read it; never reset). */
export const colourDecodeRoutes = {
  'js-untagged': 0, 'js-matrix': 0, 'wasm-transform': 0, 'wasm-webp': 0, 'wasm-cmyk': 0, chromium: 0, pillow: 0,
};

/** The colour WASM, or null with GIMPSHOP_COLOUR_DECODER=legacy or when it does not load (the legacy routes then run). */
function colourWasm(): ColourWasm | null {
  if (process.env.GIMPSHOP_COLOUR_DECODER === 'legacy') return null;
  return loadColourWasm(COLOUR_WASM_SHA256);
}

/**
 * Applies a non-browser colour outcome to straight-alpha RGBA in place and counts the route; false when the WASM
 * refused the profile (the caller then hands the photo to the legacy route).
 */
function applyColour(icc: IccInspectOutcome, rgba: Uint8Array, wasm: ColourWasm | null, count = true): boolean {
  if (icc.kind === 'rgb-matrix') icc.apply(rgba);
  else if (icc.kind === 'wasm-transform' && !wasm?.transformRgba8(icc.icc, rgba)) return false;
  if (count) colourDecodeRoutes[icc.kind === 'rgb-matrix' ? 'js-matrix' : icc.kind === 'wasm-transform' ? 'wasm-transform' : 'js-untagged'] += 1;
  return true;
}

function greyProfileName(bytes: Uint8Array, hasProfile: boolean): string | null {
  if (!hasProfile) return null;
  const { summary } = extractColorProfileFromBytes(bytes);
  return summary.colorSpace === 'GRAY' ? summary.name : null;
}

export function sniffFormat(bytes: Uint8Array): 'jpeg' | 'png' | 'webp' | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (bytes.length >= 12 && Buffer.from(bytes.subarray(0, 4)).toString() === 'RIFF' && Buffer.from(bytes.subarray(8, 12)).toString() === 'WEBP') return 'webp';
  return null;
}

const HEIC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs', 'mif1', 'msf1']);
const ascii = (bytes: Uint8Array, start: number) => String.fromCharCode(bytes[start]!, bytes[start + 1]!, bytes[start + 2]!, bytes[start + 3]!);
const u32 = (bytes: Uint8Array, at: number) => ((bytes[at]! << 24) >>> 0) + (bytes[at + 1]! << 16) + (bytes[at + 2]! << 8) + bytes[at + 3]!;

/** True for an ISO-BMFF HEIF still image (HEIC); AVIF, which shares the container, is not one. */
export function sniffHeic(bytes: Uint8Array): boolean {
  if (bytes.length < 16 || ascii(bytes, 4) !== 'ftyp') return false;
  const end = Math.min(bytes.length, Math.max(16, u32(bytes, 0)));
  const brands = [ascii(bytes, 8)];
  for (let at = 16; at + 4 <= end; at += 4) brands.push(ascii(bytes, at));
  if (brands.some(brand => brand === 'avif' || brand === 'avis')) return false;
  return brands.some(brand => HEIC_BRANDS.has(brand));
}

/**
 * Size of a HEIC from its header prefix: the largest `ispe` (image spatial extent) property, which is the full
 * picture (tiles and thumbnails are smaller). Rotation is not applied, so only the long edge is meaningful, and a
 * single coded image reports its coded size, which a clean-aperture crop can trim by less than one 64 px coding block.
 */
export function heicHeaderSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (!sniffHeic(bytes)) return null;
  let best: { width: number; height: number } | null = null;
  for (let at = 4; at + 16 <= bytes.length; at += 1) {
    if (bytes[at] !== 0x69 || ascii(bytes, at) !== 'ispe' || u32(bytes, at - 4) !== 20) continue;
    const width = u32(bytes, at + 8);
    const height = u32(bytes, at + 12);
    if (width > 0 && height > 0 && (!best || width * height > best.width * best.height)) best = { width, height };
  }
  return best;
}

function jpegHeader(bytes: Uint8Array): { precision: number; components: number; width: number; height: number } | null {
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) { offset += 1; continue; }
    const marker = bytes[offset + 1]!;
    if (marker === 0xff) { offset += 1; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
    const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof && offset + 9 < bytes.length) {
      return {
        precision: bytes[offset + 4]!,
        height: (bytes[offset + 5]! << 8) | bytes[offset + 6]!,
        width: (bytes[offset + 7]! << 8) | bytes[offset + 8]!,
        components: bytes[offset + 9]!,
      };
    }
    if (marker === 0xda || marker === 0xd9) return null;
    offset += 2 + length;
  }
  return null;
}

/** Reads the first SOF segment's precision and component count without decoding the scan. */
export function jpegFrameInfo(bytes: Uint8Array): { precision: number; components: number } | null {
  const header = jpegHeader(bytes);
  return header ? { precision: header.precision, components: header.components } : null;
}

function pngHeader(bytes: Uint8Array): { bitDepth: number; colorType: number; width: number; height: number } | null {
  if (bytes.length < 26 || String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!) !== 'IHDR') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16, false), height: view.getUint32(20, false), bitDepth: bytes[24]!, colorType: bytes[25]! };
}

/** Applies EXIF orientation 1–8 to RGBA8 pixels, returning the upright raster. */
export function applyOrientation(rgba: Uint8Array, width: number, height: number, orientation: number): { rgba: Uint8Array; width: number; height: number } {
  if (orientation <= 1 || orientation > 8) return { rgba, width, height };
  const swap = orientation >= 5;
  const outWidth = swap ? height : width;
  const outHeight = swap ? width : height;
  const out = new Uint8Array(outWidth * outHeight * 4);
  for (let y = 0; y < outHeight; y++) {
    for (let x = 0; x < outWidth; x++) {
      let sx: number; let sy: number;
      switch (orientation) {
        case 2: sx = width - 1 - x; sy = y; break;
        case 3: sx = width - 1 - x; sy = height - 1 - y; break;
        case 4: sx = x; sy = height - 1 - y; break;
        case 5: sx = y; sy = x; break;
        case 6: sx = y; sy = height - 1 - x; break;
        case 7: sx = width - 1 - y; sy = height - 1 - x; break;
        default: sx = width - 1 - y; sy = x; break; // 8
      }
      const from = (sy * width + sx) * 4; const to = (y * outWidth + x) * 4;
      out[to] = rgba[from]!; out[to + 1] = rgba[from + 1]!; out[to + 2] = rgba[from + 2]!; out[to + 3] = rgba[from + 3]!;
    }
  }
  return { rgba: out, width: outWidth, height: outHeight };
}

/**
 * Frees a full-size source raster the moment an orientation copy replaced it. `applyOrientation`
 * returns the same buffer for orientation 1, which stays live. Otherwise the pre-orientation buffer
 * is dead, and detaching its backing store releases 36-48 MB at 12 MP now instead of at whenever
 * the next collection runs (it would otherwise sit beside the oriented copy through the render).
 * Only whole, private ArrayBuffers are detached; a view into a larger or shared buffer is left alone.
 */
export function releaseReplacedRaster(source: Uint8Array, upright: { rgba: Uint8Array }, owner: Uint8Array = source): void {
  if (upright.rgba === source) return;
  const buffer = owner.buffer;
  if (!(buffer instanceof ArrayBuffer) || owner.byteOffset !== 0 || owner.byteLength !== buffer.byteLength) return;
  (buffer as ArrayBuffer & { transfer?: (length?: number) => ArrayBuffer }).transfer?.(0);
}

/** Every command that decodes a photo from disk comes through here, so `refusal` is asked before any decoder, Chromium and Pillow included. */
export function decodeSource(bytes: Uint8Array): DecodeResult {
  const format = sniffFormat(bytes);
  if (format === null && sniffHeic(bytes)) return { ok: false, reason: HEIC_NEEDS_DECODER };
  if (format === null) return { ok: false, reason: 'unsupported-format: not a JPEG, PNG or WebP signature' };
  if (format === 'webp') {
    const size = parseImageMetadataDimensionsFromPrefix(bytes.subarray(0, 512 * 1024), bytes.length);
    return { ok: false, reason: size && size.width * size.height > MAX_PIXELS ? 'too-large' : 'webp-requires-browser' };
  }
  if (format === 'jpeg') {
    const frame = jpegHeader(bytes);
    if (frame === null) return { ok: false, reason: 'jpeg-no-frame-header' };
    if (frame.width * frame.height > MAX_PIXELS) return { ok: false, reason: 'too-large' };
    const declared = declaredContainer(bytes, format), refused = refusal(bytes, format, declared);
    if (refused) return { ok: false, reason: refused };
    if (frame.precision !== 8) return { ok: false, reason: 'jpeg-precision-unsupported: ' + frame.precision + '-bit samples' };
    if (frame.components === 4) {
      const extracted = extractColorProfileFromBytes(bytes);
      if (!extracted.data) {
        return { ok: false, reason: 'cmyk-unsupported: 4-component JPEG (CMYK/YCCK) has no embedded ICC profile' };
      }
      return { ok: false, reason: CMYK_ICC_NEEDS_MANAGED_DECODE + extracted.summary.name };
    }
    const wasm = colourWasm();
    const icc = inspectEmbeddedColorTransform(bytes, { legacy: !wasm, greySource: frame.components === 1 });
    if (icc.kind === 'browser-required') {
      return { ok: false, reason: 'icc-lut-requires-browser: ' + icc.profileName };
    }
    const unread = icc.kind === 'untagged-or-srgb' ? unreadColour(declared, frame.components === 1 ? null : greyProfileName(bytes, declared.profile)) : null;
    if (unread) return { ok: false, reason: unread };
    let decoded;
    try { decoded = decodeJpegRgbaFast(bytes, { maxResolutionInMP: MAX_PIXELS / 1e6, maxMemoryUsageInMB: 2048 }); }
    catch { return { ok: false, reason: 'decode-failed: invalid JPEG data' }; }
    const orientation = parseCaptureMetadata(bytes.subarray(0, Math.min(bytes.length, 256 * 1024)))?.orientation ?? 1;
    const upright = applyOrientation(decoded.data, decoded.width, decoded.height, orientation);
    releaseReplacedRaster(decoded.data, upright);
    if (!applyColour(icc, upright.rgba, wasm)) return { ok: false, reason: 'icc-lut-requires-browser: ' + icc.profileName };
    return {
      ok: true,
      source: {
        format,
        width: upright.width,
        height: upright.height,
        rgba: upright.rgba,
        orientation,
        alphaInput: false,
        ...(icc.kind !== 'untagged-or-srgb' ? { colorProfile: icc.profileName } : {}),
      },
    };
  }
  const header = pngHeader(bytes);
  if (header === null) return { ok: false, reason: 'png-no-ihdr' };
  if (header.width * header.height > MAX_PIXELS) return { ok: false, reason: 'too-large' };
  const declared = declaredContainer(bytes, format), refused = refusal(bytes, format, declared);
  if (refused) return { ok: false, reason: refused };
  const wasm = colourWasm(), greySource = header.colorType === 0 || header.colorType === 4;
  const icc = inspectEmbeddedColorTransform(bytes, { legacy: !wasm, greySource });
  if (header.bitDepth === 16) {
    // The Chromium route is not relied on for primaries without a curve or profile: it may read them as sRGB unsaid.
    if (icc.profileName === PNG_PRIMARIES_ONLY) {
      return { ok: false, reason: 'colour-space-unsupported: This 16-bit PNG names wide-gamut primaries (cHRM) without a profile. Save it as an 8-bit sRGB PNG or a JPEG.' };
    }
    return { ok: false, reason: '16-bit-unsupported: 16-bit PNG requires colour-managed sRGB decode' };
  }
  if (icc.kind === 'browser-required') {
    return { ok: false, reason: 'icc-lut-requires-browser: ' + icc.profileName };
  }
  const unread = icc.kind === 'untagged-or-srgb' ? unreadColour(declared, greySource ? null : greyProfileName(bytes, declared.profile)) : null;
  if (unread) return { ok: false, reason: unread };
  const input = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let png;
  try { png = PNG.sync.read(input); }
  catch { return { ok: false, reason: 'decode-failed: invalid PNG data' }; }
  if (png.width * png.height > MAX_PIXELS) return { ok: false, reason: 'too-large' };
  const rgba = new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength).slice();
  if (!applyColour(icc, rgba, wasm)) return { ok: false, reason: 'icc-lut-requires-browser: ' + icc.profileName };
  let alphaInput = false;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) { alphaInput = true; break; }
  return {
    ok: true,
    source: {
      format,
      width: png.width,
      height: png.height,
      rgba,
      orientation: 1,
      alphaInput,
      ...(icc.kind !== 'untagged-or-srgb' ? { colorProfile: icc.profileName } : {}),
    },
  };
}

/** The Exif orientation of a WebP. Chromium ignores it, the editor turns the photo (`turnedWebp.ts`), so both routes here do too. */
function webpOrientation(bytes: Uint8Array): number {
  const camera = readCameraData(bytes);
  return camera instanceof Uint8Array ? readExifOrientation(camera, 0, camera.length) ?? 1 : 1;
}

/** A WebP through the colour WASM (decode, then its ICC profile like any other container); null hands it to Chromium. */
function decodeWebpWithWasm(bytes: Uint8Array, wasm: ColourWasm): DecodeResult | null {
  const icc = inspectEmbeddedColorTransform(bytes);
  if (icc.kind === 'browser-required') return null;
  const decoded = wasm.decodeWebp(bytes);
  if (!decoded) return null;
  if (decoded.width * decoded.height > MAX_PIXELS) return { ok: false, reason: 'too-large' };
  if (!applyColour(icc, decoded.rgba, wasm, false)) return null;
  let alphaInput = false;
  if (decoded.hasAlpha) for (let i = 3; i < decoded.rgba.length; i += 4) if (decoded.rgba[i] !== 255) { alphaInput = true; break; }
  colourDecodeRoutes['wasm-webp'] += 1;
  const orientation = webpOrientation(bytes);
  const upright = applyOrientation(decoded.rgba, decoded.width, decoded.height, orientation);
  releaseReplacedRaster(decoded.rgba, upright);
  return {
    ok: true,
    source: {
      format: 'webp', ...upright, orientation, alphaInput,
      ...(icc.profileName ? { colorProfile: icc.profileName } : {}),
    },
  };
}

/** A profiled CMYK/YCCK JPEG through the colour WASM; null hands it to the Pillow route. */
function decodeCmykWithWasm(bytes: Uint8Array, profileName: string, wasm: ColourWasm): DecodeResult | null {
  const extracted = extractColorProfileFromBytes(bytes);
  if (!extracted.data) return null;
  const decoded = wasm.decodeCmykJpeg(bytes, extracted.data);
  if (!decoded) return null;
  const orientation = parseCaptureMetadata(bytes.subarray(0, Math.min(bytes.length, 256 * 1024)))?.orientation ?? 1;
  const upright = applyOrientation(decoded.rgba, decoded.width, decoded.height, orientation);
  releaseReplacedRaster(decoded.rgba, upright);
  colourDecodeRoutes['wasm-cmyk'] += 1;
  return { ok: true, source: { format: 'jpeg', ...upright, orientation, alphaInput: false, colorProfile: profileName } };
}

export class BrowserColorDecoderUnavailableError extends Error {}

const HEIC_NEEDS_DECODER = 'heic-requires-decoder';

/**
 * HEIC through the editor's own decoder (`decodeHeic`: libheif, upright, primary image). Pixels without a colour
 * profile are sRGB as decoded; a profile (or a wide-gamut `nclx` box, which the decoder turns into one) is carried
 * into a tagged PNG that takes the PNG route here, exactly as the editor's open path does.
 */
async function decodeHeicSource(bytes: Uint8Array, getBrowserDecoder?: () => Promise<BrowserColorDecoder>): Promise<DecodeResult> {
  const header = heicHeaderSize(bytes);
  if (header && header.width * header.height > MAX_PIXELS) return { ok: false, reason: 'too-large' };
  const { decodeHeic, ForeignImageDecodeError } = await import('@/lib/image/foreignImageDecode');
  let image;
  try { image = await decodeHeic(bytes); }
  catch (error) {
    if (error instanceof ForeignImageDecodeError) return { ok: false, reason: 'decode-failed: ' + error.message };
    // Only loading the decoder fails any other way: the optional package is missing from node_modules.
    return { ok: false, reason: 'heic-decoder-unavailable: the libheif-js package is not installed (run npm install)' };
  }
  if (image.width * image.height > MAX_PIXELS) return { ok: false, reason: 'too-large' };
  if (!image.iccProfile) {
    let alphaInput = false;
    for (let i = 3; i < image.data.length; i += 4) if (image.data[i] !== 255) { alphaInput = true; break; }
    return { ok: true, source: { format: 'heic', width: image.width, height: image.height, rgba: image.data, orientation: 1, alphaInput } };
  }
  const [{ encodeRgba8Png }, { embedPngIccProfile }] = await Promise.all([import('@/lib/export/pngWriter'), import('@/lib/export/metadata')]);
  const png = encodeRgba8Png({ width: image.width, height: image.height, data: image.data }, { level: 1 });
  const tagged = await decodeSourceSrgb(await embedPngIccProfile(png, image.iccProfile, 'Source ICC'), getBrowserDecoder);
  return tagged.ok ? { ok: true, source: { ...tagged.source, format: 'heic', orientation: 1 } } : tagged;
}

const CMYK_CONVERSION = `
import io, struct, sys
from PIL import Image, ImageCms

limit = int(sys.argv[1])
Image.MAX_IMAGE_PIXELS = limit
with Image.open(io.BytesIO(sys.stdin.buffer.read()), formats=['JPEG']) as image:
    width, height = image.size
    profile = image.info.get('icc_profile')
    if image.mode != 'CMYK' or not profile or width * height > limit:
        raise ValueError('Expected a profiled CMYK JPEG within the pixel limit')
    transform = ImageCms.buildTransform(
        ImageCms.ImageCmsProfile(io.BytesIO(profile)), ImageCms.createProfile('sRGB'), 'CMYK', 'RGB'
    )
    output = sys.stdout.buffer
    output.write(struct.pack('>II', width, height))
    for top in range(0, height, 64):
        strip = image.crop((0, top, width, min(top + 64, height)))
        output.write(ImageCms.applyTransform(strip, transform).convert('RGBA').tobytes())
`;

let cmykPython: string | undefined;

async function decodeProfiledCmykJpeg(bytes: Uint8Array, profileName: string): Promise<DecodeResult> {
  const env = { PATH: process.env.PATH ?? '' };
  try {
    cmykPython ??= resolveIsolatedPython({
      useCache: false,
      probe(candidate) {
        const probe = spawnSync(candidate, ['-I', '-B', '-c', 'from PIL import ImageCms; import sys; print(sys.executable)'], {
          env, encoding: 'utf8', timeout: 5_000,
        });
        return probe.status === 0 ? probe.stdout.trim() || null : null;
      },
    });
  } catch {
    return { ok: false, reason: 'cmyk-decoder-unavailable: requires local Python 3 with Pillow and LittleCMS' };
  }

  // Isolated Python ignores user configuration and -B prevents codec imports from writing bytecode.
  // Pipes keep both the original JPEG and its converted pixels out of transient files.
  let output: Buffer;
  try {
    const child = exec(cmykPython, ['-I', '-B', '-c', CMYK_CONVERSION, String(MAX_PIXELS)], {
      env, encoding: 'buffer', maxBuffer: 8 + MAX_PIXELS * 4, timeout: 120_000,
    });
    const [{ stdout }] = await Promise.all([child, pipeline([bytes], child.child.stdin!)]);
    output = stdout;
  } catch {
    return { ok: false, reason: 'decode-failed: CMYK JPEG or ICC conversion failed' };
  }
  const frame = jpegHeader(bytes);
  if (!frame || output.length !== 8 + frame.width * frame.height * 4
    || output.readUInt32BE(0) !== frame.width || output.readUInt32BE(4) !== frame.height) {
    return { ok: false, reason: 'decode-failed: invalid CMYK pixel buffer' };
  }
  const rgba = new Uint8Array(output.buffer, output.byteOffset + 8, output.length - 8);
  const orientation = parseCaptureMetadata(bytes.subarray(0, Math.min(bytes.length, 256 * 1024)))?.orientation ?? 1;
  const upright = applyOrientation(rgba, frame.width, frame.height, orientation);
  releaseReplacedRaster(rgba, upright, output);
  colourDecodeRoutes.pillow += 1;
  return {
    ok: true,
    source: { format: 'jpeg', ...upright, orientation, alphaInput: false, colorProfile: profileName },
  };
}

/**
 * Starts a reusable offline Chromium colour-managed decoder (`skcms`) for WebP,
 * LUT-based ICC profiles and 16-bit PNGs, transferring binary pixel buffers over loopback HTTP.
 */
export async function startBrowserColorDecoder(): Promise<BrowserColorDecoder> {
  const { chromium } = await import('@playwright/test');
  const inputs = new Map<string, { mime: string; bytes: Uint8Array }>();
  const outputs = new Map<string, { rgba: Uint8Array; received: number }>();

  const server = createHttpServer((req, res) => {
    const url = req.url ?? '/';
    if (req.method === 'GET' && url === '/decode.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><title>sRGB decoder</title>');
      return;
    }
    if (req.method === 'GET' && url.startsWith('/in/')) {
      const entry = inputs.get(url.slice(4));
      if (!entry) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': entry.mime, 'Content-Length': entry.bytes.byteLength });
      res.end(entry.bytes);
      return;
    }
    if (req.method === 'POST' && url.startsWith('/out/')) {
      const request = new URL(url, 'http://localhost');
      const id = request.pathname.slice(5);
      const offset = Number(request.searchParams.get('offset'));
      const length = Number(request.searchParams.get('length'));
      if (!inputs.has(id)) { res.writeHead(404); res.end(); return; }
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1 || length > MAX_PIXELS * 4) {
        res.writeHead(400); res.end(); return;
      }
      let output = outputs.get(id);
      if (!output && offset === 0) {
        output = { rgba: new Uint8Array(length), received: 0 };
        outputs.set(id, output);
      }
      if (!output || output.rgba.length !== length || offset !== output.received) { res.writeHead(400); res.end(); return; }
      const target = output;
      const chunks: Buffer[] = [];
      let total = 0;
      req.on('data', (chunk: Buffer) => {
        total += chunk.byteLength;
        if (total <= PIXEL_TRANSFER_CHUNK_BYTES) chunks.push(chunk);
      });
      req.on('end', () => {
        if (!total || total > PIXEL_TRANSFER_CHUNK_BYTES || offset + total > length || target.received !== offset) {
          res.writeHead(413); res.end(); return;
        }
        for (const chunk of chunks) { target.rgba.set(chunk, target.received); target.received += chunk.length; }
        res.writeHead(200);
        res.end('ok');
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => resolveListen());
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const origin = `http://127.0.0.1:${port}`;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let sink = undefined as EgressSink | undefined;
  try {
    // Other origins go to a proxy that drops them; request interception would carry every pixel upload through
    // the DevTools pipe as base64 JSON.
    sink = await startEgressSink();
    browser = await chromium.launch({
      headless: true,
      channel: 'chromium',
      proxy: loopbackOnlyProxy(origin, sink.port),
      args: ['--force-color-profile=srgb', '--disable-background-networking', '--disable-component-update'],
    }).catch((error: unknown) => {
      throw new BrowserColorDecoderUnavailableError('The local colour-managed decoder could not start.', { cause: error });
    });
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.goto(`${origin}/decode.html`);

    return {
      async decodeToSrgb(bytes: Uint8Array, format: 'jpeg' | 'png' | 'webp'): Promise<DecodeResult> {
        const id = randomUUID();
        const mime = `image/${format}`;
        const extracted = extractColorProfileFromBytes(bytes);
        const orientation = format === 'jpeg'
          ? (parseCaptureMetadata(bytes.subarray(0, Math.min(bytes.length, 256 * 1024)))?.orientation ?? 1)
          : format === 'webp' ? webpOrientation(bytes) : 1;
        inputs.set(id, { mime, bytes });
        try {
          const meta = await page.evaluate(async ({ token, maxPixels, chunkBytes }) => {
            const response = await fetch(`/in/${token}`);
            const blob = await response.blob();
            let bitmap: ImageBitmap;
            try {
              bitmap = await createImageBitmap(blob, {
                colorSpaceConversion: 'default',
                imageOrientation: 'from-image',
                premultiplyAlpha: 'none',
              });
            } catch (error) {
              if (error instanceof DOMException && error.name === 'InvalidStateError') {
                return { ok: false as const, reason: 'decode-failed: invalid image data' };
              }
              throw error;
            }
            try {
              const width = bitmap.width, height = bitmap.height;
              if (width * height > maxPixels) return { ok: false as const, reason: 'too-large' };
              const canvas = new OffscreenCanvas(width, height);
              const ctx = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true, willReadFrequently: true });
              if (!ctx) throw new Error('srgb-surface-unavailable');
              ctx.drawImage(bitmap, 0, 0, width, height);
              const imageData = ctx.getImageData(0, 0, width, height, { colorSpace: 'srgb' });
              const raw = new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength);
              let alphaInput = false;
              for (let i = 3; i < raw.length; i += 4) if (raw[i] !== 255) { alphaInput = true; break; }
              // Bound each upload so an ordinary full-resolution photo cannot exhaust the renderer. Each chunk goes as a
              // Blob: Chromium sends an ArrayBuffer body to the loopback origin about 7x slower (12 MP: ~1.2 s vs ~0.16 s).
              for (let offset = 0; offset < raw.byteLength; offset += chunkBytes) {
                const post = await fetch(`/out/${token}?offset=${offset}&length=${raw.byteLength}`,
                  { method: 'POST', body: new Blob([raw.subarray(offset, offset + chunkBytes)]) });
                if (!post.ok) throw new Error('pixel-transfer-failed');
              }
              return { ok: true as const, width, height, alphaInput };
            } finally {
              bitmap.close();
            }
          }, { token: id, maxPixels: MAX_PIXELS, chunkBytes: PIXEL_TRANSFER_CHUNK_BYTES });
          if (!meta.ok) return meta;
          const output = outputs.get(id);
          const rgba = output?.rgba;
          if (!rgba || output?.received !== rgba.byteLength || rgba.byteLength !== meta.width * meta.height * 4) {
            throw new Error('sRGB pixel buffer size mismatch');
          }
          const upright = format === 'webp' ? applyOrientation(rgba, meta.width, meta.height, orientation) : { rgba, width: meta.width, height: meta.height };
          return {
            ok: true,
            source: {
              format,
              ...upright,
              orientation,
              alphaInput: format !== 'jpeg' && meta.alphaInput,
              ...(extracted.data ? { colorProfile: extracted.summary.name } : {}),
            },
          };
        } finally {
          inputs.delete(id);
          outputs.delete(id);
        }
      },
      async close(): Promise<void> {
        try { await browser?.close(); } finally {
          try { await sink?.close(); } finally {
            await new Promise<void>(done => server.close(() => done()));
          }
        }
      },
    };
  } catch (error) {
    try { await browser?.close(); } finally {
      try { await sink?.close(); } finally {
        await new Promise<void>(done => server.close(() => done()));
      }
    }
    throw error;
  }
}

/**
 * Colour-managed source admission: converts RGB matrix ICC profiles in process, LUT and grey profiles, WebP and
 * profiled CMYK JPEGs through the colour WASM, and HEIC through the editor's libheif decoder. Chromium (16-bit PNGs,
 * other profile colour spaces) and Pillow (CMYK) run only when the WASM cannot, or with GIMPSHOP_COLOUR_DECODER=legacy.
 */
export async function decodeSourceSrgb(
  bytes: Uint8Array,
  getBrowserDecoder?: () => Promise<BrowserColorDecoder>,
): Promise<DecodeResult> {
  const direct = decodeSource(bytes);
  if (direct.ok) return direct;
  if (direct.reason === HEIC_NEEDS_DECODER) return decodeHeicSource(bytes, getBrowserDecoder);
  const wasm = colourWasm();
  if (direct.reason.startsWith(CMYK_ICC_NEEDS_MANAGED_DECODE)) {
    const profileName = direct.reason.slice(CMYK_ICC_NEEDS_MANAGED_DECODE.length);
    return (wasm && decodeCmykWithWasm(bytes, profileName, wasm)) || decodeProfiledCmykJpeg(bytes, profileName);
  }
  if (wasm && direct.reason === 'webp-requires-browser') {
    const webp = decodeWebpWithWasm(bytes, wasm);
    if (webp) return webp;
  }
  const format = sniffFormat(bytes);
  const needsBrowser = format !== null && (
    direct.reason === 'webp-requires-browser' || direct.reason.startsWith('icc-lut-requires-browser:')
    || direct.reason.startsWith('16-bit-unsupported:')
  );
  if (!needsBrowser || !format) return direct;
  colourDecodeRoutes.chromium += 1;
  if (getBrowserDecoder) {
    const decoder = await getBrowserDecoder();
    return decoder.decodeToSrgb(bytes, format);
  }
  const owned = await startBrowserColorDecoder();
  try {
    return await owned.decodeToSrgb(bytes, format);
  } finally {
    await owned.close();
  }
}
