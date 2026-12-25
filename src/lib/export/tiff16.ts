import type { AiMade } from '@/lib/aiMadeType';
import { checkedRgba16BufferByteLength } from '@/lib/dimensions';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

import type { PixelBuffer16 } from './exportFormats';
import type { ExportMetadata } from './metadata';
import {
  assembleTiff,
  colorProfileTags,
  COMPRESSION_NONE,
  COMPRESSION_PACKBITS,
  EXTRA_SAMPLE_UNASSOCIATED_ALPHA,
  metadataTags,
  packBitsEncodeRows,
  PHOTOMETRIC_RGB,
  resolutionTags,
  TYPE_LONG,
  TYPE_SHORT,
  type EncodeTiffOptions,
  type TiffCompression,
  type TiffExportMetadata,
  type TiffTag,
} from './tiff';

/**
 * 16-bit deep-color variant of the baseline TIFF writer (ADR 0017). Same
 * little-endian single-strip layout and shared IFD machinery as `tiff.ts`,
 * with BitsPerSample = [16, 16, 16, 16], an explicit SampleFormat (339) of
 * unsigned integer, and unassociated alpha. Sample bytes are written
 * little-endian to match the `II` header.
 *
 * This module is LAZY by contract: it is reached only through `await import()`
 * (the deep dispatch in `encode.ts`) and is fenced out of the entry chunk by
 * an `ENTRY_FORBIDDEN_SOURCE_PREFIXES` entry in
 * `scripts/check-bundle-budget.ts`.
 *
 * PackBits over 16-bit little-endian photographic data rarely finds byte runs
 * (high/low bytes interleave), so compressed output may exceed the raw strip
 * by up to 1/128 ≈ 0.8 %. That worst case is accepted for parity with the
 * 8-bit writer's default; callers can pass `compression: 'none'`.
 */

const SAMPLES_PER_PIXEL = 4;
const BITS_PER_SAMPLE_16 = 16;
/** SampleFormat (339): unsigned integer samples, spelled explicitly per channel. */
const SAMPLE_FORMAT_UINT = 1;
const U16_MAX = 65_535;

/** Little-endian SHORT-array tag payload (BitsPerSample / SampleFormat). */
function shortArrayData(values: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(values.length * 2);
  const view = new DataView(bytes.buffer);
  values.forEach((value, index) => view.setUint16(index * 2, value, true));
  return bytes;
}

/** Serialize one row of u16 samples into little-endian bytes, reusing `out`. */
function writeRowLittleEndian(
  data: Uint16Array,
  rowStartValue: number,
  rowValues: number,
  out: Uint8Array,
): void {
  for (let index = 0; index < rowValues; index += 1) {
    const value = data[rowStartValue + index] ?? 0;
    out[index * 2] = value & 0xff;
    out[index * 2 + 1] = (value >> 8) & 0xff;
  }
}

/** All target browsers are little-endian, so u16 data already is the TIFF byte order. */
const HOST_IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

interface Strip16 {
  bytes: Uint8Array;
  compression: number;
}

function buildStrip16(pixels: PixelBuffer16, compression: TiffCompression): Strip16 {
  const rowValues = pixels.width * SAMPLES_PER_PIXEL;
  const rowBytes = rowValues * 2;
  const rowScratch = new Uint8Array(rowBytes);

  if (compression === 'none') {
    const bytes = new Uint8Array(pixels.height * rowBytes);

    for (let y = 0; y < pixels.height; y += 1) {
      writeRowLittleEndian(pixels.data, y * rowValues, rowValues, rowScratch);
      bytes.set(rowScratch, y * rowBytes);
    }

    return { bytes, compression: COMPRESSION_NONE };
  }

  // PackBits packing restarts at each row, matching the 8-bit writer.
  if (HOST_IS_LITTLE_ENDIAN) {
    const raw = new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength);
    return {
      bytes: packBitsEncodeRows(pixels.height, rowBytes, (y) => raw.subarray(y * rowBytes, (y + 1) * rowBytes)),
      compression: COMPRESSION_PACKBITS,
    };
  }

  const bytes = packBitsEncodeRows(pixels.height, rowBytes, (y) => {
    writeRowLittleEndian(pixels.data, y * rowValues, rowValues, rowScratch);
    return rowScratch;
  });

  return { bytes, compression: COMPRESSION_PACKBITS };
}

/**
 * Encode a 16-bit RGBA pixel buffer as a baseline little-endian TIFF file.
 * The returned bytes form a complete, standalone `.tif` document.
 */
export function encodeTiff16(pixels: PixelBuffer16, options: EncodeTiffOptions = {}): Uint8Array {
  const expectedByteLength = checkedRgba16BufferByteLength(pixels.width, pixels.height, 'TIFF image');

  if (pixels.data.byteLength !== expectedByteLength) {
    throw new Error('Pixel buffer size does not match TIFF dimensions.');
  }

  const strip = buildStrip16(pixels, options.compression ?? 'packbits');

  const tags: TiffTag[] = [
    { count: 1, scalar: pixels.width, tag: 256, type: TYPE_LONG },
    { count: 1, scalar: pixels.height, tag: 257, type: TYPE_LONG },
    { count: SAMPLES_PER_PIXEL, data: shortArrayData([BITS_PER_SAMPLE_16, BITS_PER_SAMPLE_16, BITS_PER_SAMPLE_16, BITS_PER_SAMPLE_16]), tag: 258, type: TYPE_SHORT },
    { count: 1, scalar: strip.compression, tag: 259, type: TYPE_SHORT },
    { count: 1, scalar: PHOTOMETRIC_RGB, tag: 262, type: TYPE_SHORT },
    { count: 1, scalar: 0, tag: 273, type: TYPE_LONG },
    { count: 1, scalar: SAMPLES_PER_PIXEL, tag: 277, type: TYPE_SHORT },
    { count: 1, scalar: pixels.height, tag: 278, type: TYPE_LONG },
    { count: 1, scalar: strip.bytes.length, tag: 279, type: TYPE_LONG },
    { count: 1, scalar: EXTRA_SAMPLE_UNASSOCIATED_ALPHA, tag: 338, type: TYPE_SHORT },
    { count: SAMPLES_PER_PIXEL, data: shortArrayData([SAMPLE_FORMAT_UINT, SAMPLE_FORMAT_UINT, SAMPLE_FORMAT_UINT, SAMPLE_FORMAT_UINT]), tag: 339, type: TYPE_SHORT },
    ...resolutionTags(options.resolution),
    ...colorProfileTags(options.colorProfile),
    ...metadataTags(options.metadata),
  ].sort((left, right) => left.tag - right.tag);

  return assembleTiff(tags, strip.bytes);
}

/**
 * Match the linear-light 8-bit export matte while keeping a full 16-bit output.
 * A fully opaque buffer is returned as is; otherwise the input is copied on the
 * first translucent pixel and never written (a 60 MP copy is ~480 MB).
 */
export function flattenU16AlphaForOpaqueMatte(
  source: Uint16Array,
  matte: readonly [number, number, number],
): Uint16Array {
  let flattened: Uint16Array | undefined;
  const matteLinear = matte.map(code => srgbToLinearChannel(code / U16_MAX));

  for (let index = 0; index < source.length; index += 4) {
    const coverage = source[index + 3]!;
    if (coverage === U16_MAX) continue;
    flattened ??= source.slice();
    const alpha = coverage / U16_MAX;
    for (let channel = 0; channel < 3; channel += 1) {
      flattened[index + channel] = coverage === 0 ? matte[channel]! : Math.round(U16_MAX * linearToSrgbChannel(
        srgbToLinearChannel(source[index + channel]! / U16_MAX) * alpha + matteLinear[channel]! * (1 - alpha),
      ));
    }
    flattened[index + 3] = U16_MAX;
  }

  return flattened ?? source;
}

export interface DeepTiffBlobOptions {
  /** Explicit authoring metadata. Empty fields emit no metadata container. */
  metadata?: ExportMetadata;
  aiMade?: AiMade;
  /** Authoring density in dots per inch (`Document.dpi`). */
  resolution?: number;
}

/**
 * Encode a 16-bit TIFF blob with the same profile/metadata behavior as the
 * 8-bit path (`encode.ts`'s `encodeTiffExport`): the generated sRGB profile is
 * always embedded (ADR 0017 — sRGB is the only truthful output tag), and
 * authoring metadata becomes the same baseline ASCII tags plus XMP packet.
 */
export async function encodeDeepTiffToBlob(
  pixels: PixelBuffer16,
  options: DeepTiffBlobOptions = {},
): Promise<Blob> {
  const { srgbIccProfile } = await import('./srgbProfile');
  const colorProfile = srgbIccProfile();

  let metadata: TiffExportMetadata | null = null;

  if (options.metadata !== undefined || options.aiMade !== undefined) {
    const metadataModule = await import('./metadata');
    const normalized = metadataModule.fileMetadata(options.metadata, options.aiMade);

    if (normalized) {
      metadata = {
        values: normalized,
        xmp: new TextEncoder().encode(metadataModule.exportMetadataXmp(normalized)),
      };
    }
  }

  const bytes = encodeTiff16(pixels, { colorProfile, metadata, resolution: options.resolution });
  // The encoder's own array goes straight in: no second full-file copy (as exportEncoders.ts does for 8-bit).
  return new Blob([bytes as BlobPart], { type: 'image/tiff' });
}
