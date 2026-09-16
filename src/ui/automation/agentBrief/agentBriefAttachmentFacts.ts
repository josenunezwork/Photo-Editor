/**
 * AX13's deliberately narrow, Agent-owned image inspection path.
 *
 * It duplicates only the header bounds this lane needs so importing it from the
 * Agent Run family cannot hoist the install-precached image probe into a shared
 * chunk. No decoder runs until this module has proved MIME magic, dimensions,
 * pixel count, and bounded header traversal.
 */

import { dimensionText } from '@/lib/shell/copyFormat';

export const AGENT_BRIEF_ATTACHMENT_MIME_TYPES_V1 = Object.freeze([
  'image/png',
  'image/jpeg',
  'image/webp',
] as const);
export type AgentBriefAttachmentMimeV1 =
  (typeof AGENT_BRIEF_ATTACHMENT_MIME_TYPES_V1)[number];

export const MAX_AGENT_BRIEF_ATTACHMENT_ENCODED_EDGE_V1 = 16_384;
export const MAX_AGENT_BRIEF_ATTACHMENT_ENCODED_PIXELS_V1 = 64_000_000;
export const MAX_AGENT_BRIEF_ATTACHMENT_HEADER_BYTES_V1 = 512 * 1024;
export const MAX_AGENT_BRIEF_ATTACHMENT_HEADER_SEGMENTS_V1 = 1_024;
export const MAX_AGENT_BRIEF_ATTACHMENT_FACT_SAMPLES_V1 = 16_384;
export const MAX_AGENT_BRIEF_ATTACHMENT_SAMPLE_EDGE_V1 = 256;

export type AgentBriefAttachmentProbeFailureCodeV1 =
  | 'edge-limit'
  | 'header-scan-limit'
  | 'header-segment-limit'
  | 'invalid-blob'
  | 'malformed-header'
  | 'mime-unsupported'
  | 'pixel-limit'
  | 'read-failed'
  | 'signature-mismatch';

export type AgentBriefAttachmentProbeV1 =
  | Readonly<{
      ok: true;
      mime: AgentBriefAttachmentMimeV1;
      width: number;
      height: number;
    }>
  | Readonly<{
      ok: false;
      code: AgentBriefAttachmentProbeFailureCodeV1;
      reason: string;
    }>;

export interface AgentBriefAttachmentPaletteEntryV1 {
  readonly rank: number;
  readonly hex: string;
  readonly coverageBp: number;
}

export interface AgentBriefAttachmentFactsV1 {
  readonly width: number;
  readonly height: number;
  readonly aspectBp: number;
  readonly palette: readonly AgentBriefAttachmentPaletteEntryV1[];
  readonly luminance: Readonly<{
    meanBp: number;
    p05Bp: number;
    p50Bp: number;
    p95Bp: number;
  }>;
  readonly contrastClass: 'high' | 'low' | 'medium';
  readonly warmthBp: number;
  readonly saturation: Readonly<{
    trimmedMeanChromaBp: number;
    p95ChromaBp: number;
  }>;
}

export interface AgentBriefAttachmentRgbaSampleV1 {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
  /** Oriented browser-display dimensions; omitted by narrow test seams. */
  readonly displayWidth?: number;
  readonly displayHeight?: number;
  readonly previewDataUrl?: string | null;
}

export interface AgentBriefAttachmentInspectionBudgetV1 {
  readonly sourceByteLength: number;
  readonly decodedByteLength: number;
  readonly width: number;
  readonly height: number;
}

export interface AgentBriefAttachmentInspectionDependenciesV1 {
  readonly decode?: (
    blob: Blob,
    dimensions: Readonly<{ width: number; height: number }>,
  ) => Promise<AgentBriefAttachmentRgbaSampleV1>;
  readonly digest?: (blob: Blob) => Promise<string>;
}

export type AgentBriefAttachmentInspectionV1 =
  | Readonly<{
      status: 'ready';
      mime: AgentBriefAttachmentMimeV1;
      width: number;
      height: number;
      sourceByteLength: number;
      decodedByteLength: number;
      digest: string;
      facts: AgentBriefAttachmentFactsV1;
      factsText: string;
      previewDataUrl: string | null;
    }>
  | Readonly<{
      status: 'refused';
      code:
        | AgentBriefAttachmentProbeFailureCodeV1
        | 'decode-failed'
        | 'facts-unavailable'
        | 'local-budget';
      reason: string;
    }>;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

function probeFailure(
  code: AgentBriefAttachmentProbeFailureCodeV1,
  reason: string,
): AgentBriefAttachmentProbeV1 {
  return Object.freeze({ ok: false as const, code, reason });
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let value = '';
  for (let index = 0; index < length; index += 1) {
    value += String.fromCharCode(bytes[offset + index] ?? 0);
  }
  return value;
}

function matches(
  bytes: Uint8Array,
  offset: number,
  expected: readonly number[],
): boolean {
  for (let index = 0; index < expected.length; index += 1) {
    if (bytes[offset + index] !== expected[index]) return false;
  }
  return true;
}

function headerUnavailable(
  bytes: Uint8Array,
  blobSize: number,
  offset: number,
  length: number,
): AgentBriefAttachmentProbeV1 | null {
  if (
    Number.isSafeInteger(offset) &&
    Number.isSafeInteger(length) &&
    offset >= 0 &&
    length >= 0 &&
    offset + length <= bytes.length
  ) {
    return null;
  }
  return bytes.length === MAX_AGENT_BRIEF_ATTACHMENT_HEADER_BYTES_V1 &&
    blobSize > bytes.length
    ? probeFailure(
        'header-scan-limit',
        'The image dimensions were not found within the 512 KiB local header scan limit.',
      )
    : probeFailure(
        'malformed-header',
        'The image header is truncated or malformed.',
      );
}

function dimensions(
  mime: AgentBriefAttachmentMimeV1,
  width: number,
  height: number,
): AgentBriefAttachmentProbeV1 {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1
  ) {
    return probeFailure(
      'malformed-header',
      'The image header does not contain valid positive dimensions.',
    );
  }
  if (
    width > MAX_AGENT_BRIEF_ATTACHMENT_ENCODED_EDGE_V1 ||
    height > MAX_AGENT_BRIEF_ATTACHMENT_ENCODED_EDGE_V1
  ) {
    return probeFailure(
      'edge-limit',
      'The image was not added because each encoded edge must be 16,384 pixels or smaller.',
    );
  }
  if (width * height > MAX_AGENT_BRIEF_ATTACHMENT_ENCODED_PIXELS_V1) {
    return probeFailure(
      'pixel-limit',
      'The image was not added because encoded dimensions may contain at most 64,000,000 pixels.',
    );
  }
  return Object.freeze({ ok: true as const, mime, width, height });
}

function parsePng(
  bytes: Uint8Array,
  blobSize: number,
): AgentBriefAttachmentProbeV1 {
  const unavailable = headerUnavailable(bytes, blobSize, 0, 24);
  if (unavailable) return unavailable;
  if (!matches(bytes, 0, PNG_SIGNATURE)) {
    return probeFailure(
      'signature-mismatch',
      'The PNG signature does not match its declared image type.',
    );
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8, false) !== 13 || ascii(bytes, 12, 4) !== 'IHDR') {
    return probeFailure(
      'malformed-header',
      'The PNG is missing its required IHDR dimensions.',
    );
  }
  return dimensions(
    'image/png',
    view.getUint32(16, false),
    view.getUint32(20, false),
  );
}

function isJpegStartOfFrame(marker: number): boolean {
  return (
    (marker >= 0xc0 && marker <= 0xc3) ||
    (marker >= 0xc5 && marker <= 0xc7) ||
    (marker >= 0xc9 && marker <= 0xcb) ||
    (marker >= 0xcd && marker <= 0xcf)
  );
}

function parseJpeg(
  bytes: Uint8Array,
  blobSize: number,
): AgentBriefAttachmentProbeV1 {
  const startUnavailable = headerUnavailable(bytes, blobSize, 0, 2);
  if (startUnavailable) return startUnavailable;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return probeFailure(
      'signature-mismatch',
      'The JPEG signature does not match its declared image type.',
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  let segmentCount = 0;
  while (offset < bytes.length) {
    if (segmentCount >= MAX_AGENT_BRIEF_ATTACHMENT_HEADER_SEGMENTS_V1) {
      return probeFailure(
        'header-segment-limit',
        'The JPEG dimensions were not found within the 1,024-segment local header limit.',
      );
    }
    const markerUnavailable = headerUnavailable(bytes, blobSize, offset, 2);
    if (markerUnavailable) return markerUnavailable;
    if (bytes[offset] !== 0xff) {
      return probeFailure('malformed-header', 'The JPEG segment marker is malformed.');
    }
    while (bytes[offset] === 0xff) {
      offset += 1;
      const fillUnavailable = headerUnavailable(bytes, blobSize, offset, 1);
      if (fillUnavailable) return fillUnavailable;
    }
    const marker = bytes[offset]!;
    offset += 1;
    segmentCount += 1;
    if (marker === 0x00 || marker === 0xd9 || marker === 0xda) {
      return probeFailure(
        'malformed-header',
        'The JPEG reached image data before a valid frame header.',
      );
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

    const lengthUnavailable = headerUnavailable(bytes, blobSize, offset, 2);
    if (lengthUnavailable) return lengthUnavailable;
    const segmentLength = view.getUint16(offset, false);
    if (segmentLength < 2) {
      return probeFailure('malformed-header', 'The JPEG segment length is malformed.');
    }
    const payloadOffset = offset + 2;
    const payloadUnavailable = headerUnavailable(
      bytes,
      blobSize,
      payloadOffset,
      segmentLength - 2,
    );
    if (payloadUnavailable) return payloadUnavailable;
    if (isJpegStartOfFrame(marker)) {
      if (segmentLength < 8) {
        return probeFailure('malformed-header', 'The JPEG frame header is truncated.');
      }
      return dimensions(
        'image/jpeg',
        view.getUint16(payloadOffset + 3, false),
        view.getUint16(payloadOffset + 1, false),
      );
    }
    offset += segmentLength;
  }
  return blobSize > bytes.length
    ? probeFailure(
        'header-scan-limit',
        'The JPEG dimensions were not found within the 512 KiB local header scan limit.',
      )
    : probeFailure(
        'malformed-header',
        'The JPEG is missing a frame header with encoded dimensions.',
      );
}

function readUint24LittleEndian(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] ?? 0) |
    ((bytes[offset + 1] ?? 0) << 8) |
    ((bytes[offset + 2] ?? 0) << 16)
  );
}

function parseWebp(
  bytes: Uint8Array,
  blobSize: number,
): AgentBriefAttachmentProbeV1 {
  const startUnavailable = headerUnavailable(bytes, blobSize, 0, 12);
  if (startUnavailable) return startUnavailable;
  if (ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') {
    return probeFailure(
      'signature-mismatch',
      'The WebP signature does not match its declared image type.',
    );
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) + 8 !== blobSize) {
    return probeFailure(
      'malformed-header',
      'The WebP RIFF length does not match the local source bytes.',
    );
  }

  let offset = 12;
  let chunkCount = 0;
  while (offset < bytes.length) {
    if (chunkCount >= MAX_AGENT_BRIEF_ATTACHMENT_HEADER_SEGMENTS_V1) {
      return probeFailure(
        'header-segment-limit',
        'The WebP dimensions were not found within the 1,024-chunk local header limit.',
      );
    }
    const chunkUnavailable = headerUnavailable(bytes, blobSize, offset, 8);
    if (chunkUnavailable) return chunkUnavailable;
    const type = ascii(bytes, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const payloadOffset = offset + 8;
    const paddedSize = chunkSize + (chunkSize % 2);
    const chunkEnd = payloadOffset + paddedSize;
    if (!Number.isSafeInteger(chunkEnd) || chunkEnd > blobSize) {
      return probeFailure(
        'malformed-header',
        'The WebP chunk length is malformed or exceeds the local source bytes.',
      );
    }
    chunkCount += 1;

    if (type === 'VP8X') {
      const unavailable = headerUnavailable(bytes, blobSize, payloadOffset, 10);
      if (chunkSize < 10 || unavailable) {
        return unavailable ??
          probeFailure('malformed-header', 'The WebP VP8X frame header is truncated.');
      }
      return dimensions(
        'image/webp',
        1 + readUint24LittleEndian(bytes, payloadOffset + 4),
        1 + readUint24LittleEndian(bytes, payloadOffset + 7),
      );
    }
    if (type === 'VP8 ') {
      const unavailable = headerUnavailable(bytes, blobSize, payloadOffset, 10);
      if (chunkSize < 10 || unavailable) {
        return unavailable ??
          probeFailure('malformed-header', 'The WebP VP8 frame header is truncated.');
      }
      if (
        bytes[payloadOffset + 3] !== 0x9d ||
        bytes[payloadOffset + 4] !== 0x01 ||
        bytes[payloadOffset + 5] !== 0x2a
      ) {
        return probeFailure('malformed-header', 'The WebP VP8 frame header is malformed.');
      }
      const width =
        ((bytes[payloadOffset + 6] ?? 0) |
          ((bytes[payloadOffset + 7] ?? 0) << 8)) &
        0x3fff;
      const height =
        ((bytes[payloadOffset + 8] ?? 0) |
          ((bytes[payloadOffset + 9] ?? 0) << 8)) &
        0x3fff;
      return dimensions('image/webp', width, height);
    }
    if (type === 'VP8L') {
      const unavailable = headerUnavailable(bytes, blobSize, payloadOffset, 5);
      if (chunkSize < 5 || unavailable) {
        return unavailable ??
          probeFailure('malformed-header', 'The WebP VP8L frame header is truncated.');
      }
      if (bytes[payloadOffset] !== 0x2f) {
        return probeFailure('malformed-header', 'The WebP VP8L frame header is malformed.');
      }
      const byte1 = bytes[payloadOffset + 1] ?? 0;
      const byte2 = bytes[payloadOffset + 2] ?? 0;
      const byte3 = bytes[payloadOffset + 3] ?? 0;
      const byte4 = bytes[payloadOffset + 4] ?? 0;
      return dimensions(
        'image/webp',
        1 + byte1 + ((byte2 & 0x3f) << 8),
        1 + (byte2 >> 6) + (byte3 << 2) + ((byte4 & 0x0f) << 10),
      );
    }

    const payloadUnavailable = headerUnavailable(
      bytes,
      blobSize,
      payloadOffset,
      paddedSize,
    );
    if (payloadUnavailable) return payloadUnavailable;
    offset = chunkEnd;
  }
  return blobSize > bytes.length
    ? probeFailure(
        'header-scan-limit',
        'The WebP dimensions were not found within the 512 KiB local header scan limit.',
      )
    : probeFailure(
        'malformed-header',
        'The WebP is missing an encoded frame header.',
      );
}

function supportedMime(value: string): value is AgentBriefAttachmentMimeV1 {
  return AGENT_BRIEF_ATTACHMENT_MIME_TYPES_V1.some((mime) => mime === value);
}

/** Header-only validation. At most 512 KiB are read; no image decoder is called. */
export async function probeAgentBriefAttachmentHeaderV1(
  blob: Blob,
  declaredMime: string,
): Promise<AgentBriefAttachmentProbeV1> {
  if (typeof Blob === 'undefined' || !(blob instanceof Blob) || blob.size < 1) {
    return probeFailure(
      'invalid-blob',
      'The attachment must be a non-empty local Blob or File.',
    );
  }
  if (!supportedMime(declaredMime)) {
    return probeFailure(
      'mime-unsupported',
      'Only PNG, JPEG, and WebP attachments are supported.',
    );
  }
  let bytes: Uint8Array;
  try {
    const prefixSize = Math.min(
      blob.size,
      MAX_AGENT_BRIEF_ATTACHMENT_HEADER_BYTES_V1,
    );
    bytes = new Uint8Array(await blob.slice(0, prefixSize).arrayBuffer());
  } catch {
    return probeFailure(
      'read-failed',
      'The attachment header could not be read locally.',
    );
  }
  if (declaredMime === 'image/png') return parsePng(bytes, blob.size);
  if (declaredMime === 'image/jpeg') return parseJpeg(bytes, blob.size);
  return parseWebp(bytes, blob.size);
}

const LINEAR_SRGB = Float64Array.from({ length: 256 }, (_, value) => {
  const channel = value / 255;
  return channel <= 0.04045
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4;
});

function hexChannel(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0');
}

function percentile(values: Uint16Array, length: number, fraction: number): number {
  const index = Math.min(
    length - 1,
    Math.max(0, Math.ceil(fraction * length) - 1),
  );
  return values[index]!;
}

/**
 * Deterministic 5-bit histogram facts over at most 16,384 sampled pixels.
 * This is intentionally narrower than ADR 0042's Studio median-cut artifact.
 */
export function computeAgentBriefAttachmentFactsV1(
  encoded: Readonly<{ width: number; height: number }>,
  sample: AgentBriefAttachmentRgbaSampleV1,
): AgentBriefAttachmentFactsV1 | null {
  if (
    !Number.isSafeInteger(encoded.width) ||
    !Number.isSafeInteger(encoded.height) ||
    encoded.width < 1 ||
    encoded.height < 1 ||
    !Number.isSafeInteger(sample.width) ||
    !Number.isSafeInteger(sample.height) ||
    sample.width < 1 ||
    sample.height < 1 ||
    !(sample.rgba instanceof Uint8ClampedArray) ||
    sample.rgba.length !== sample.width * sample.height * 4
  ) {
    return null;
  }
  const aspectBp = Math.round((encoded.width * 10_000) / encoded.height);
  if (!Number.isSafeInteger(aspectBp) || aspectBp < 1) {
    return null;
  }

  const stride = Math.max(
    1,
    Math.ceil(
      Math.sqrt(
        (sample.width * sample.height) /
          MAX_AGENT_BRIEF_ATTACHMENT_FACT_SAMPLES_V1,
      ),
    ),
  );
  const sampleRows = Math.ceil(sample.height / stride);
  const sampleColumns = Math.ceil(sample.width / stride);
  const maximumSamples = sampleRows * sampleColumns;
  const histogramCounts = new Uint32Array(32 * 32 * 32);
  const histogramRed = new Uint32Array(histogramCounts.length);
  const histogramGreen = new Uint32Array(histogramCounts.length);
  const histogramBlue = new Uint32Array(histogramCounts.length);
  const luminances = new Uint16Array(maximumSamples);
  const chromas = new Uint16Array(maximumSamples);
  let sampled = 0;
  let visible = 0;
  let luminanceSum = 0;
  let warmthSum = 0;

  for (let y = 0; y < sample.height; y += stride) {
    for (let x = 0; x < sample.width; x += stride) {
      sampled += 1;
      const offset = (y * sample.width + x) * 4;
      if (sample.rgba[offset + 3] === 0) continue;
      const red = sample.rgba[offset]!;
      const green = sample.rgba[offset + 1]!;
      const blue = sample.rgba[offset + 2]!;
      const key = ((red >> 3) << 10) | ((green >> 3) << 5) | (blue >> 3);
      histogramCounts[key] += 1;
      histogramRed[key] += red;
      histogramGreen[key] += green;
      histogramBlue[key] += blue;
      const luminance =
        0.2126 * LINEAR_SRGB[red]! +
        0.7152 * LINEAR_SRGB[green]! +
        0.0722 * LINEAR_SRGB[blue]!;
      const luminanceBp = Math.floor(luminance * 10_000);
      const chromaBp = Math.floor(
        ((Math.max(red, green, blue) - Math.min(red, green, blue)) * 10_000) /
          255,
      );
      luminances[visible] = luminanceBp;
      chromas[visible] = chromaBp;
      visible += 1;
      luminanceSum += luminanceBp;
      warmthSum += LINEAR_SRGB[red]! - LINEAR_SRGB[blue]!;
    }
  }
  if (sampled < 1 || visible < 1) return null;

  const topKeys = new Int32Array(5);
  topKeys.fill(-1);
  for (let key = 0; key < histogramCounts.length; key += 1) {
    const count = histogramCounts[key]!;
    if (count === 0) continue;
    for (let rank = 0; rank < topKeys.length; rank += 1) {
      const rankedKey = topKeys[rank]!;
      const rankedCount = rankedKey < 0 ? -1 : histogramCounts[rankedKey]!;
      if (count > rankedCount || (count === rankedCount && key < rankedKey)) {
        for (let shift = topKeys.length - 1; shift > rank; shift -= 1) {
          topKeys[shift] = topKeys[shift - 1]!;
        }
        topKeys[rank] = key;
        break;
      }
    }
  }
  const palette: AgentBriefAttachmentPaletteEntryV1[] = [];
  for (let rank = 0; rank < topKeys.length; rank += 1) {
    const key = topKeys[rank]!;
    if (key < 0) continue;
    const count = histogramCounts[key]!;
    palette.push(
      Object.freeze({
        rank,
        hex:
          '#' +
          hexChannel(histogramRed[key]! / count) +
          hexChannel(histogramGreen[key]! / count) +
          hexChannel(histogramBlue[key]! / count),
        coverageBp: Math.floor((count * 10_000) / sampled),
      }),
    );
  }

  const sortedLuminances = luminances.subarray(0, visible);
  const sortedChromas = chromas.subarray(0, visible);
  sortedLuminances.sort();
  sortedChromas.sort();
  const p05Bp = percentile(sortedLuminances, visible, 0.05);
  const p50Bp = percentile(sortedLuminances, visible, 0.5);
  const p95Bp = percentile(sortedLuminances, visible, 0.95);
  const p95ChromaBp = percentile(sortedChromas, visible, 0.95);
  let trimmedChromaSum = 0;
  let trimmedChromaCount = 0;
  for (let index = 0; index < visible; index += 1) {
    const value = sortedChromas[index]!;
    if (value > p95ChromaBp) break;
    trimmedChromaSum += value;
    trimmedChromaCount += 1;
  }
  const spreadBp = p95Bp - p05Bp;
  const contrastClass =
    spreadBp <= 3_000 ? 'low' : spreadBp <= 6_000 ? 'medium' : 'high';
  const warmthBp = Math.max(
    -10_000,
    Math.min(10_000, Math.floor((warmthSum * 10_000) / visible)),
  );

  return Object.freeze({
    width: encoded.width,
    height: encoded.height,
    aspectBp,
    palette: Object.freeze(palette),
    luminance: Object.freeze({
      meanBp: Math.floor(luminanceSum / visible),
      p05Bp,
      p50Bp,
      p95Bp,
    }),
    contrastClass,
    warmthBp,
    saturation: Object.freeze({
      trimmedMeanChromaBp:
        trimmedChromaCount > 0
          ? Math.floor(trimmedChromaSum / trimmedChromaCount)
          : 0,
      p95ChromaBp,
    }),
  });
}

/** Every model-facing number keeps its unit or a unit legend in the same line. */
export function describeAgentBriefAttachmentFactsV1(
  facts: AgentBriefAttachmentFactsV1,
): string {
  const palette = facts.palette
    .map(
      (entry) =>
        `#${entry.rank.toString()} ${entry.hex} coverageBp=${entry.coverageBp.toString()}`,
    )
    .join(', ');
  return (
    `size=${dimensionText(facts.width, facts.height, '')}` +
    ` aspectBp=${facts.aspectBp.toString()}` +
    ` | palette=[${palette}]` +
    ` | luminanceBp mean=${facts.luminance.meanBp.toString()}` +
    ` p05=${facts.luminance.p05Bp.toString()}` +
    ` p50=${facts.luminance.p50Bp.toString()}` +
    ` p95=${facts.luminance.p95Bp.toString()}` +
    ` | contrast=${facts.contrastClass}` +
    ` warmthBp=${facts.warmthBp.toString()}` +
    ` chromaBp trimmedMean=${facts.saturation.trimmedMeanChromaBp.toString()}` +
    ` p95=${facts.saturation.p95ChromaBp.toString()}` +
    ' | units: Bp values use 10000 as one full unit; aspectBp is width/height × 10000; coverageBp is sampled share'
  );
}

/** Human review copy paired with, but deliberately not substituted for, the exact grammar. */
export function summarizeAgentBriefAttachmentFactsV1(
  facts: AgentBriefAttachmentFactsV1,
): string {
  const orientation =
    facts.aspectBp >= 12_500
      ? 'landscape'
      : facts.aspectBp <= 8_000
        ? 'portrait'
        : 'near-square';
  const warmth =
    facts.warmthBp >= 500
      ? 'warm-leaning'
      : facts.warmthBp <= -500
        ? 'cool-leaning'
        : 'balanced warmth';
  const colour =
    facts.saturation.trimmedMeanChromaBp <= 1_500
      ? 'muted colour'
      : facts.saturation.trimmedMeanChromaBp <= 4_000
        ? 'moderate colour'
        : 'vivid colour';
  const palette = facts.palette
    .map(
      (entry) =>
        `${entry.hex} ${Math.round(entry.coverageBp / 100).toString()}%`,
    )
    .join(', ');
  return (
    `${orientation}; ${facts.contrastClass} contrast; ${warmth}; ${colour}` +
    (palette.length > 0 ? `; leading sampled colours ${palette}` : '')
  );
}

export async function decodeAgentBriefAttachmentSampleV1(
  blob: Blob,
  dimensionsValue: Readonly<{ width: number; height: number }>,
): Promise<AgentBriefAttachmentRgbaSampleV1> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    throw new Error('Browser image decoding is unavailable.');
  }
  const bitmap = await createImageBitmap(blob, {
    imageOrientation: 'from-image',
  });
  try {
    const displayWidth = bitmap.width || dimensionsValue.width;
    const displayHeight = bitmap.height || dimensionsValue.height;
    const scale = Math.min(
      1,
      MAX_AGENT_BRIEF_ATTACHMENT_SAMPLE_EDGE_V1 /
        Math.max(displayWidth, displayHeight),
    );
    const width = Math.max(1, Math.round(displayWidth * scale));
    const height = Math.max(1, Math.round(displayHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Browser image sampling is unavailable.');
    context.drawImage(bitmap, 0, 0, width, height);
    const image = context.getImageData(0, 0, width, height);
    let previewDataUrl: string | null = null;
    try {
      previewDataUrl = canvas.toDataURL('image/png');
    } catch {
      // Facts remain useful if this browser refuses a local thumbnail export.
    }
    return Object.freeze({
      width,
      height,
      rgba: image.data.slice(),
      displayWidth,
      displayHeight,
      previewDataUrl,
    });
  } finally {
    bitmap.close();
  }
}

async function digestBlob(blob: Blob): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Local digest support is unavailable.');
  }
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()),
  );
  let value = '';
  for (const byte of digest) value += byte.toString(16).padStart(2, '0');
  return value;
}

/**
 * Probe → local budget callback → digest/decode/facts. The ordering is the
 * security contract: every refusal before the callback completes is pre-decode.
 */
export async function inspectAgentBriefAttachmentImageV1(
  blob: Blob,
  declaredMime: string,
  admitBeforeDecode: (
    candidate: AgentBriefAttachmentInspectionBudgetV1,
  ) => string | null,
  dependencies: AgentBriefAttachmentInspectionDependenciesV1 = {},
): Promise<AgentBriefAttachmentInspectionV1> {
  const probe = await probeAgentBriefAttachmentHeaderV1(blob, declaredMime);
  if (!probe.ok) {
    return Object.freeze({
      status: 'refused' as const,
      code: probe.code,
      reason: probe.reason,
    });
  }
  const decodedByteLength = probe.width * probe.height * 4;
  const budget = Object.freeze({
    sourceByteLength: blob.size,
    decodedByteLength,
    width: probe.width,
    height: probe.height,
  });
  const budgetRefusal = admitBeforeDecode(budget);
  if (budgetRefusal) {
    return Object.freeze({
      status: 'refused' as const,
      code: 'local-budget' as const,
      reason: budgetRefusal,
    });
  }

  try {
    const digest = await (dependencies.digest ?? digestBlob)(blob);
    const sample = await (
      dependencies.decode ?? decodeAgentBriefAttachmentSampleV1
    )(blob, probe);
    const displayDimensions = Object.freeze({
      width: sample.displayWidth ?? probe.width,
      height: sample.displayHeight ?? probe.height,
    });
    const facts = computeAgentBriefAttachmentFactsV1(displayDimensions, sample);
    if (!facts) {
      return Object.freeze({
        status: 'refused' as const,
        code: 'facts-unavailable' as const,
        reason:
          'The image was decoded locally but did not contain a bounded visible sample to describe.',
      });
    }
    return Object.freeze({
      status: 'ready' as const,
      mime: probe.mime,
      width: displayDimensions.width,
      height: displayDimensions.height,
      sourceByteLength: blob.size,
      decodedByteLength,
      digest,
      facts,
      factsText: describeAgentBriefAttachmentFactsV1(facts),
      previewDataUrl: sample.previewDataUrl ?? null,
    });
  } catch {
    return Object.freeze({
      status: 'refused' as const,
      code: 'decode-failed' as const,
      reason: 'The browser could not decode and describe this image locally.',
    });
  }
}

/** Strict base64 image data URL reader for active previews and Library thumbnails. */
export function agentBriefAttachmentBlobFromDataUrlV1(dataUrl: string): Blob | null {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/u.exec(
    dataUrl,
  );
  if (!match) return null;
  try {
    const binary = atob(match[2]!);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new Blob([bytes], { type: match[1]! });
  } catch {
    return null;
  }
}
