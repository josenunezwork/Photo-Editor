import { photoshopEmbeddedSourceProofs, type PhotoshopEmbeddedSourceProof } from './photoshopEmbeddedSourceEnvelope';
import { photoshopSourceRegistry } from './photoshopEmbeddedSources';
import { importPhotoshopLevels, photoshopAdjustmentImportCopy } from './photoshopAdjustmentImport';
import { beginPsdInflate } from './psdCompressionAdapter';
import { photoshopExportCopy, photoshopImportCopy } from './photoshopCopy';
import { paintFill, plainFillColor } from './photoshopFillLayer';
import { photoshopDocumentLossWarnings, photoshopLayerExtraLossWarnings } from './interchangeLossWarnings';
import { photoshopTextImportLosses } from './photoshopTextImportFidelity';
import type { SavedSelection } from '@/model/SavedSelection';
import type { ReadingLoss } from './layersLeftOut';
import { EDITOR_TO_PSD_BLEND, hidesBelow, isPaintedPlainly, isPhotoshopMixing, PhotoshopBackdrop, photoshopMixing, placedPixels, PSD_TO_EDITOR_BLEND, type MixingLoss } from './photoshopMixing';
import { effectsLoss, maskLoss, maskSettingsLoss } from './photoshopReadingLoss';
import { drawShownPhotoshopLayer, hasNonDefaultMaskProperties, photoshopLayerFrame, type DrawPhotoshopLayer } from './photoshopShownLayers';
import { exportPhotoshopPointText, importPhotoshopPointTextAnchor, photoshopPointTextFontFamily } from './photoshopTextExport';
import { warningSummaryLine } from '@/lib/project/warningSummaryLine';
import {
  getLayerImageData,
  getLayerMaskImageData,
  getLayerRealMaskImageData,
  readPsd,
  writePsdUint8Array,
  type BlendMode as PsdBlendMode,
  type Color as PsdColor,
  type Layer as PsdLayer,
  type LayerMaskData as PsdLayerMask,
  type TextStyle as PsdTextStyle,
  type PixelData as PsdPixelData,
  type Psd,
  type UnitsValue,
} from 'ag-psd';

import type { ReadbackPixels } from '@/engine/Compositor';
import { APP_NAME } from '@/lib/brand';
import {
  MAX_RGBA8_BUFFER_BYTES,
  checkedRgba8BufferByteLength,
  validateProjectDimension,
} from '@/lib/dimensions';
import { exportMetadataXmp, fileMetadata } from '@/lib/export/metadata';
import { exportAiMark } from '@/lib/layer/aiMark';
import { errorMessage } from '@/lib/platform/errors';
import {
  MAX_EMBEDDED_ICC_PROFILE_BYTES,
  createDocumentColorSettings,
  type ColorProfileSummary,
} from '@/lib/image/documentColorSettings';
import {
  createSrgbConverter,
  resolveTiffProfile,
  srgbEncode,
  type ParsedIccProfile,
  type SrgbConverter,
  type TiffColourProfile,
} from '@/lib/image/tiffIcc';
import { clampNumber } from '@/lib/mathUtils';
import { createDocument, type Document } from '@/model/Document';
import type { Guide } from '@/model/Guide';
import {
  createAdjustmentLayer,
  createGroupLayer,
  createRasterLayer,
  createSmartObjectContent,
  isDefaultBlendIf,
  isOpenBlendIfRange,
  escapeCssString,
  isSmartObjectLayer,
  layerSourceSize,
  normalizeBlendIf,
  normalizeBlendIfRange,
  normalizeTextRuns,
  OPEN_BLEND_IF_RANGE,
  type BlendIf,
  type BlendIfChannel,
  type BlendIfRange,
  type Layer,
  type LayerStyle,
  type LayerStyleType,
  type LayerColorLabel,
  type TextContent,
  type TextRun,
  type TextRunStyle,
} from '@/model/Layer';
import type { BlendMode } from '@/model/types';
import { byteSizeAndLimit, byteSizeText } from '@/lib/shell/byteFormat';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { assertGroupNestingReadable, MAX_FILE_GROUP_NESTING } from './documentFileRefusalCopy';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Format Contracts and Capability  — Limits, warnings, assets, contexts, and blend mappings define one PSD interchange surface.
//   2. PSD Import Pipeline              — Header admission, decode budgets, layer import, and document assembly preserve ordered validation.
//   3. PSD Export Assembly              — Working-set admission, hierarchy encoding, composite pixels, and writer options share one transaction.
//   4. Layer Import and Pixel Normalization — Recursive siblings, raster bytes, and masks consume the same import budget and identity map.
//   5. Text and Blend If Translation    — Text runs and tonal range metadata round-trip through one warning-aware translation layer.
//   6. Layer Style Translation          — Effect units, colors, angles, loss reporting, and export encoding share style semantics.
//   7. Layer Metadata and Hierarchy     — Unsupported metadata, blend modes, and parent ordering stay coupled to recursive export.
//   8. Pixel and Document Metadata      — Pixel output, active-layer identity, resolution, guides, and coordinates share PSD bounds.
//   9. Value Sanitizers and Warnings    — Color, mask, name, limit, formatting, and warning helpers close the untrusted-format boundary.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Format Contracts and Capability ────────────────────────────────────────

export const PHOTOSHOP_MIME_TYPE = 'image/vnd.adobe.photoshop';
export const MAX_PHOTOSHOP_FILE_BYTES = 512 * 1024 * 1024;
export const MAX_PHOTOSHOP_DECODED_BYTES = MAX_RGBA8_BUFFER_BYTES;
/** All layers of a file together may unpack to this many times the limit above, as in `psdCompressionAdapter.ts`. */
const MAX_UNPACKED_SHARE = 4;
export const MAX_PHOTOSHOP_EXPORT_WORKING_SET_BYTES = 1024 * 1024 * 1024;

/** Typed error for PSD/PSB file-size and decoded-memory limits so callers can classify it without parsing copy. */
export class PhotoshopLimitError extends Error {
  readonly code: 'file-size' | 'decoded-memory';

  constructor(message: string, code: 'file-size' | 'decoded-memory' = 'decoded-memory') {
    super(message);
    this.name = 'PhotoshopLimitError';
    this.code = code;
  }
}

export interface PhotoshopHandleSummary {
  composite: PhotoshopPixelAsset | null;
  height: number;
  layerCount: number;
  width: number;
}

const PSD_SIGNATURE = '8BPS';
const PSD_VERSION = 1;
/** Large Document Format: same layout with 64-bit section lengths; ag-psd reads it, so it is admitted under the PSD guards. */
const PSB_VERSION = 2;
const MAX_LAYER_COORDINATE = 1_000_000;
const MAX_GROUP_NESTING_DEPTH = MAX_FILE_GROUP_NESTING;
const PHOTOSHOP_EXPORT_METADATA_RESERVE_BYTES = 16 * 1024 * 1024;
const SUPPORTED_COLOR_MODES = new Set([0, 1, 3, 4]);

export type PhotoshopFidelity = 'full' | 'lossy';
export type PhotoshopWarningSeverity = 'compatibility' | 'lossy';

export interface PhotoshopWarning {
  code: string;
  layerId?: string;
  layerName?: string;
  /** What a copy saved from this reading would lose. Only the reader says it. */
  loses?: ReadingLoss;
  message: string;
  severity: PhotoshopWarningSeverity;
}

export interface PhotoshopHeader {
  bitsPerChannel: number;
  channels: number;
  colorMode: number;
  height: number;
  version: number;
  width: number;
}

/** Straight-alpha, top-to-bottom, perceptual-sRGB RGBA bytes ready for the editor source texture. */
export interface PhotoshopPixelAsset {
  data: Uint8Array;
  height: number;
  width: number;
}

/** Layer-local mask coverage. The importer rebases offset PSD masks into the layer source rectangle. */
export interface PhotoshopMaskAsset {
  data: Float32Array;
  height: number;
  width: number;
}

export interface ParsePhotoshopOptions {
  documentName?: string;
  maxDecodedBytes?: number;
  maxFileBytes?: number;
  sourceName?: string;
}

export interface ParsedPhotoshopDocument {
  compositeAsset: PhotoshopPixelAsset | null;
  document: Document;
  fidelity: PhotoshopFidelity;
  header: PhotoshopHeader;
  /** Reading `data` of one of these, or of `compositeAsset`, can unpack it from the file each time: read it once, and let it go before the next. */
  layerAssets: Record<string, PhotoshopPixelAsset>;
  maskAssets: Record<string, PhotoshopMaskAsset>;
  warnings: PhotoshopWarning[];
}

export interface PhotoshopExportOptions {
  compress?: boolean;
  document: Document;
  /** Draws one layer as it stands in the picture. Without it, a scaled, turned or adjusted layer is written as its stored pixels. */
  drawLayer?: DrawPhotoshopLayer;
  maxOutputBytes?: number;
  maxWorkingSetBytes?: number;
  readLayerPixels: (layer: Layer) => ReadbackPixels | null;
  readMaskPixels?: (layer: Layer) => ReadbackPixels | null;
  readMergedPixels?: () => ReadbackPixels | null;
  /** Document's saved selections, used only to report when PSD cannot carry them. */
  savedSelections?: readonly SavedSelection[];
}

export interface PhotoshopExportResult {
  data: Uint8Array;
  fidelity: PhotoshopFidelity;
  warnings: PhotoshopWarning[];
}

export type PhotoshopCapabilityLevel = 'full' | 'partial' | 'none';

export interface PhotoshopCapabilityEntry {
  area: string;
  export: PhotoshopCapabilityLevel;
  import: PhotoshopCapabilityLevel;
  note: string;
}

export interface PhotoshopCapabilityReport {
  entries: readonly PhotoshopCapabilityEntry[];
  format: 'PSD';
  library: 'ag-psd';
  psb: true;
}

/**
 * Deliberately explicit product contract. This adapter is layered interchange,
 * not a claim that every Photoshop feature round-trips.
 */
const PHOTOSHOP_CAPABILITY_ENTRIES = [
  { area: 'Raster layers', import: 'full', export: 'full', note: 'Straight-alpha RGB pixels, bounds, opacity, visibility, and common blend modes.' },
  { area: 'Groups', import: 'full', export: 'full', note: 'Nested order, visibility, opacity, collapse state, and pass-through/isolation blend mode.' },
  { area: 'Clipping', import: 'full', export: 'full', note: 'Same-parent clipping runs are preserved and invalid runs are normalized by the document model.' },
  { area: 'Bitmap masks', import: 'partial', export: 'partial', note: 'Mask pixels and enabled state are preserved; feather, density, vector editability, and independent mask transforms are not.' },
  { area: 'Text', import: 'partial', export: 'partial', note: 'Character style runs import as editable runs over one layer-level default, but only for family, size, color, weight, italic, stretch, and tracking. Original unsupported character styling, text geometry, paragraph layout, or per-run leading keeps the supplied raster preview without editable text; unsupported text without a preview is rejected. Mapped mixed character runs remain editable. Plain single-line point text in supported standard font faces exports editable metadata with its raster preview. Rich, boxed, transformed, or unsupported text stays raster-only; external font substitution and redraw can change layout.' },
  { area: 'Adjustment, vector, and smart layers', import: 'partial', export: 'none', note: 'Non-clipped RGB 8-bit composite Levels with identity color channels, Normal blending, full Fill and no unsupported masks or special features import as editable perceptual adjustments. A color fill layer is painted in its color. Other special layers use available raster previews; their source semantics are not reconstructed.' },
  { area: 'Layer effects', import: 'partial', export: 'partial', note: 'Drop shadow, inner shadow, outer/inner glow, bevel, stroke, color overlay, and gradient overlay import onto raster layers as editable layer styles, in Photoshop\'s paint order, with each effect\'s angle converted to this renderer\'s own convention. Effects on a GROUP are refused rather than attached, because layer styles render on raster layers only. Satin and Pattern Overlay have no counterpart. Per-effect blend modes, contours, spread/choke, noise, technique, gradients beyond two stops, and non-color stroke fills are reported, not approximated. On export the same eight styles are written back as real Photoshop effects, reproducing what this renderer drew rather than Photoshop\'s authoring conventions: styles composite src-over here, so they are written Normal where Photoshop would customarily use Multiply or Screen, and that divergence is reported. Photoshop keeps one slot each for outer glow, inner glow, and bevel, so a second instance of those is dropped with a warning; disabled styles are omitted.' },
  { area: 'Blend If', import: 'partial', export: 'partial', note: 'The four-stop This Layer / Underlying Layer bands round-trip. Photoshop keeps a composite-gray band AND an independent band per channel and multiplies all of them; this model carries one selector, so exactly one non-default band is reconstructed and any additional band is reported lossy. Gray is Rec.709 luma on encoded values, matching the in-app histogram rather than Photoshop\'s composite gray, so stops round-trip exactly while a saturated-color result can differ.' },
  { area: 'Color profiles and precision', import: 'partial', export: 'partial', note: 'Bitmap/Grayscale/RGB PSDs import into sRGB, applying embedded matrix/TRC ICC profiles (such as Display P3, Adobe RGB, and ProPhoto RGB) and converting 16/32-bit data to 8-bit sRGB; unsupported profiles fall back to sRGB with a warning, and embedded ICC profiles are omitted on PSD export.' },
  { area: 'PSB (Large Document Format)', import: 'partial', export: 'none', note: 'Version 2 files import under the same file-size, decoded-memory and dimension limits as PSD (ag-psd reads 64-bit section lengths). Export always writes PSD.' },
  { area: 'CMYK and unsupported color modes', import: 'partial', export: 'none', note: '8-bit CMYK imports as one flattened composite (layers, masks and effects are not read) with a naive, profile-less conversion, R = (255-C)(255-K)/255, so colors are approximate; 16-bit CMYK, Indexed, Multichannel, Duotone, and Lab are rejected with a clear error.' },
] satisfies readonly PhotoshopCapabilityEntry[];

export const PHOTOSHOP_CAPABILITY_REPORT: PhotoshopCapabilityReport = Object.freeze({
  format: 'PSD',
  library: 'ag-psd',
  psb: true,
  entries: Object.freeze(PHOTOSHOP_CAPABILITY_ENTRIES),
});

interface ImportContext {
  colorProfile: ParsedIccProfile | null;
  converter8?: SrgbConverter;
  converter16?: SrgbConverter;
  converterFloat?: SrgbConverter;
  /** Resolved once up front so layer-effect `UnitsValue` measurements in physical units can convert. */
  dpi: number;
  header: PhotoshopHeader;
  idByPsdId: Map<number, string>;
  /**
   * Style ids come from their own counter. `nextLayerId` doubles as the fallback name index in
   * `safeLayerName`, so spending it on styles would rename unnamed layers and shift every layer id.
   */
  nextStyleId: number;
  layerAssets: Record<string, PhotoshopPixelAsset>;
  maskAssets: Record<string, PhotoshopMaskAsset>;
  maxDecodedBytes: number;
  nextLayerId: number;
  /** What stays in memory: masks and embedded sources. */
  outputBytes: number;
  /** The largest layer or flattened picture. They are unpacked one at a time, so only one counts beside `outputBytes`. */
  largestPixelBytes: number;
  /** All that was unpacked so far, held or not. */
  unpackedBytes: number;
  warnings: PhotoshopWarning[];
  /** Group and one-colour masks, built by `importPendingMasks` once every pixel buffer is admitted. */
  pendingMasks: Array<{ layer: Layer; read: () => PsdLayerMask }>;
  pendingSources: Array<{ layer: Layer; id: string | undefined }>;
}

interface ExportContext {
  childrenByParent: Map<string | null, Layer[]>;
  document: Document;
  drawLayer?: DrawPhotoshopLayer;
  exportedLayerIds: Set<string>;
  numericIdByLayerId: Map<string, number>;
  readLayerPixels: (layer: Layer) => ReadbackPixels | null;
  readMaskPixels?: (layer: Layer) => ReadbackPixels | null;
  warnings: PhotoshopWarning[];
}

export function photoshopCapabilityReport(): PhotoshopCapabilityReport {
  return PHOTOSHOP_CAPABILITY_REPORT;
}

export function photoshopDownloadName(document: Pick<Document, 'name'>): string {
  // Only a trailing .psd/.psb (and the spaces after it) is removed, so every other name downloads as before.
  const withoutExtension = (document.name || '').replace(/(?:\.(?:psd|psb))+\s*$/i, '');
  return sanitizeBaseName(withoutExtension || 'Untitled') + '.psd';
}

export function photoshopWarningSummary(warnings: readonly PhotoshopWarning[]): string | null {
  if (warnings.length === 0) {
    return null;
  }

  // A fidelity loss outranks a compatibility note: it is the one the user may
  // want to undo the export over.
  const lead = warnings.find((warning) => warning.severity === 'lossy') ?? warnings[0];
  // PSD warning messages carry no layer name of their own — `layerName` is the
  // discarded half of the record, and it is the thing being acted on.
  const message = lead.layerName ? `“${lead.layerName}”: ${lead.message}` : lead.message;

  return warningSummaryLine(message, warnings.length - 1);
}

// ── 2. PSD Import Pipeline ────────────────────────────────────────────────────

export function readPhotoshopHeader(bytes: Uint8Array): PhotoshopHeader {
  if (bytes.byteLength < 26) {
    throw new Error('PSD file is too small to contain a complete header.');
  }

  const signature = String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0, bytes[2] ?? 0, bytes[3] ?? 0);

  if (signature !== PSD_SIGNATURE) {
    throw new Error('File does not have a valid Photoshop PSD signature.');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(4, false);

  if (version !== PSD_VERSION && version !== PSB_VERSION) {
    throw new Error(`Unsupported Photoshop file version ${version.toString()}.`);
  }

  for (let index = 6; index < 12; index += 1) {
    if (bytes[index] !== 0) {
      throw new Error('PSD header contains invalid reserved bytes.');
    }
  }

  const header: PhotoshopHeader = {
    bitsPerChannel: view.getUint16(22, false),
    channels: view.getUint16(12, false),
    colorMode: view.getUint16(24, false),
    height: view.getUint32(14, false),
    version,
    width: view.getUint32(18, false),
  };

  if (header.channels < 1 || header.channels > 56) {
    throw new Error(`PSD channel count ${header.channels.toString()} is invalid.`);
  }

  if (![1, 8, 16, 32].includes(header.bitsPerChannel)) {
    throw new Error(`PSD bit depth ${header.bitsPerChannel.toString()} is not supported.`);
  }

  if (header.colorMode === 4 && header.bitsPerChannel !== 8) {
    throw new Error(`PSD color mode CMYK is only supported at 8 bits per channel, not ${header.bitsPerChannel.toString()}.`);
  }

  if (!SUPPORTED_COLOR_MODES.has(header.colorMode)) {
    throw new Error(`PSD color mode ${photoshopColorModeName(header.colorMode)} is not supported by the browser interchange library.`);
  }

  validateProjectDimension(header.width, 'PSD document width');
  validateProjectDimension(header.height, 'PSD document height');
  return header;
}

const PSD_ICC_PROFILE_RESOURCE_ID = 0x040f;
const PSD_RESOURCE_SIGNATURES = new Set(['8BIM', 'MeSa', 'AgHg', 'PHUT', 'DCSR']);
const MAX_ICC_PROFILE_NAME_CHARS = 120;

/**
 * Bounded, zero-copy reader for PSD/PSB Image Resource 1039 (embedded ICC profile).
 * Skips Color Mode Data and walks 8BIM resource blocks bounded by the section length,
 * returning a subarray view into `bytes` capped at `MAX_EMBEDDED_ICC_PROFILE_BYTES`.
 */
export function extractPsdIccProfile(bytes: Uint8Array, header: PhotoshopHeader): Uint8Array | null {
  return readPsdIccResource(bytes, header).bytes;
}

function readPsdIccResource(
  bytes: Uint8Array,
  _header: PhotoshopHeader,
): { bytes: Uint8Array | null; oversized: boolean } {
  if (bytes.byteLength < 34) {
    return { bytes: null, oversized: false };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const colorModeLength = view.getUint32(26, false);
  const resourcesLengthAt = 30 + colorModeLength;

  if (!Number.isSafeInteger(resourcesLengthAt) || resourcesLengthAt + 4 > bytes.byteLength) {
    return { bytes: null, oversized: false };
  }

  const resourcesLength = view.getUint32(resourcesLengthAt, false);
  const resourcesStart = resourcesLengthAt + 4;
  const resourcesEnd = Math.min(bytes.byteLength, resourcesStart + resourcesLength);
  let at = resourcesStart;

  while (at + 12 <= resourcesEnd) {
    const signature = asciiSlice(bytes, at, 4);

    if (!PSD_RESOURCE_SIGNATURES.has(signature)) {
      break;
    }

    const resourceId = view.getUint16(at + 4, false);
    const nameLength = bytes[at + 6] ?? 0;
    const nameFieldBytes = nameLength + 1 + ((nameLength + 1) % 2);
    const sizeAt = at + 6 + nameFieldBytes;

    if (sizeAt + 4 > resourcesEnd) {
      break;
    }

    const dataSize = view.getUint32(sizeAt, false);
    const dataAt = sizeAt + 4;

    if (dataAt + dataSize > resourcesEnd) {
      break;
    }

    if (signature === '8BIM' && resourceId === PSD_ICC_PROFILE_RESOURCE_ID) {
      if (dataSize === 0) {
        return { bytes: null, oversized: false };
      }

      if (dataSize > MAX_EMBEDDED_ICC_PROFILE_BYTES) {
        return { bytes: null, oversized: true };
      }

      return { bytes: bytes.subarray(dataAt, dataAt + dataSize), oversized: false };
    }

    at = dataAt + dataSize + (dataSize % 2);
  }

  return { bytes: null, oversized: false };
}

function psdProfileChannels(colorMode: number): 'rgb' | 'grey' | 'other' {
  if (colorMode === 3) {
    return 'rgb';
  }

  if (colorMode === 1) {
    return 'grey';
  }

  return 'other';
}

function resolvePsdIccProfile(
  bytes: Uint8Array,
  header: PhotoshopHeader,
): { embeddedBytes: Uint8Array | null; profile: ParsedIccProfile | null; status: TiffColourProfile } {
  const resource = readPsdIccResource(bytes, header);

  if (resource.oversized) {
    return { embeddedBytes: null, profile: null, status: 'ignored' };
  }

  const resolved = resolveTiffProfile(resource.bytes, psdProfileChannels(header.colorMode));
  const embeddedBytes = resource.bytes && (resolved.status === 'applied' || resolved.status === 'srgb')
    ? resource.bytes
    : null;

  return { embeddedBytes, profile: resolved.profile, status: resolved.status };
}

const linearCurve = (value: number): number => value;

function srgbConverterFor(context: ImportContext, kind: 'u8' | 'u16' | 'f32'): SrgbConverter | null {
  const profile = context.colorProfile;

  if (!profile) {
    return null;
  }

  if (kind === 'u8') {
    context.converter8 ??= createSrgbConverter(profile, 255, false);
    return context.converter8;
  }

  if (kind === 'u16') {
    context.converter16 ??= createSrgbConverter(profile, 65535, false);
    return context.converter16;
  }

  // Photoshop stores 32-bit channels as linear light whatever the tagged profile's tone curve, and the
  // untagged and sRGB-tagged paths read them as linear too, so only the profile's primaries apply here.
  context.converterFloat ??= createSrgbConverter({ ...profile, curves: profile.curves.map(() => linearCurve) }, 1, true);
  return context.converterFloat;
}

function summarizePsdIccProfile(bytes: Uint8Array): ColorProfileSummary {
  const validHeader = bytes.length >= 128 && asciiSlice(bytes, 36, 4) === 'acsp';
  const major = validHeader ? bytes[8] ?? 0 : 0;
  const minorBugfix = validHeader ? bytes[9] ?? 0 : 0;
  const minor = minorBugfix >> 4;
  const bugfix = minorBugfix & 0x0f;
  const embeddedName = validHeader ? readIccProfileDescription(bytes) : null;

  return {
    byteLength: bytes.length,
    colorSpace: validHeader ? asciiSlice(bytes, 16, 4).trim() || null : null,
    fingerprint: fnv1aHex(bytes),
    name: embeddedName || 'Embedded ICC profile',
    pcs: validHeader ? asciiSlice(bytes, 20, 4).trim() || null : null,
    source: 'embedded',
    version: validHeader ? `${major.toString()}.${minor.toString()}.${bugfix.toString()}` : null,
  };
}

function readIccProfileDescription(bytes: Uint8Array): string | null {
  if (bytes.length < 132) {
    return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const declaredTagCount = view.getUint32(128, false);
  const availableTagCount = Math.max(0, Math.floor((bytes.length - 132) / 12));
  const tagCount = Math.min(declaredTagCount, availableTagCount);

  for (let index = 0; index < tagCount; index += 1) {
    const entry = 132 + index * 12;

    if (asciiSlice(bytes, entry, 4) !== 'desc') {
      continue;
    }

    const offset = view.getUint32(entry + 4, false);
    const size = view.getUint32(entry + 8, false);

    if (offset + size > bytes.length || size < 12) {
      continue;
    }

    const tagType = asciiSlice(bytes, offset, 4);

    if (tagType === 'mluc') {
      const localized = readIccLocalizedDescription(bytes.subarray(offset, offset + size));

      if (localized) {
        return localized;
      }

      continue;
    }

    if (tagType !== 'desc') {
      continue;
    }

    const length = view.getUint32(offset + 8, false);

    if (length > 1 && offset + 12 + length <= bytes.length) {
      return asciiSlice(bytes, offset + 12, Math.min(length - 1, MAX_ICC_PROFILE_NAME_CHARS)).trim() || null;
    }
  }

  return null;
}

function readIccLocalizedDescription(tag: Uint8Array): string | null {
  if (tag.length < 16) {
    return null;
  }

  const view = new DataView(tag.buffer, tag.byteOffset, tag.byteLength);
  const recordSize = view.getUint32(12, false);

  if (recordSize < 12) {
    return null;
  }

  const records = Math.min(view.getUint32(8, false), Math.floor((tag.length - 16) / recordSize), 64);
  let chosen = -1;

  for (let index = 0; index < records; index += 1) {
    if (chosen < 0) {
      chosen = index;
    }

    if (asciiSlice(tag, 16 + index * recordSize, 2) === 'en') {
      chosen = index;
      break;
    }
  }

  if (chosen < 0) {
    return null;
  }

  const record = 16 + chosen * recordSize;
  const length = view.getUint32(record + 4, false);
  const start = view.getUint32(record + 8, false);

  if (start + length > tag.length) {
    return null;
  }

  let text = '';

  for (let at = start; at + 1 < start + length && text.length < MAX_ICC_PROFILE_NAME_CHARS; at += 2) {
    const unit = ((tag[at] ?? 0) << 8) | (tag[at + 1] ?? 0);

    if (unit === 0) {
      break;
    }

    text += String.fromCharCode(unit);
  }

  return text.trim() || null;
}

function asciiSlice(bytes: Uint8Array, offset: number, length: number): string {
  let result = '';

  for (let index = 0; index < length && offset + index < bytes.length; index += 1) {
    result += String.fromCharCode(bytes[offset + index] ?? 0);
  }

  return result;
}

function fnv1aHex(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;

  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(16).padStart(8, '0');
}

export async function parsePhotoshopFile(
  file: File,
  options: Omit<ParsePhotoshopOptions, 'sourceName'> = {},
): Promise<ParsedPhotoshopDocument> {
  const maxFileBytes = positiveLimit(options.maxFileBytes, MAX_PHOTOSHOP_FILE_BYTES, 'PSD file byte limit');

  if (file.size > maxFileBytes) {
    throw new PhotoshopLimitError(psdFileTooLarge(file.size, maxFileBytes), 'file-size');
  }

  return parsePhotoshopBuffer(new Uint8Array(await file.arrayBuffer()), {
    ...options,
    maxFileBytes,
    sourceName: file.name,
  });
}

/**
 * Lightweight linked-handle summary: enforces the file-size cap before reading bytes,
 * skips decoding every layer's pixel buffers, and returns dimensions, exact layer count,
 * and normalized composite preview.
 */
export async function readPhotoshopHandleSummary(
  file: File,
  options: Pick<ParsePhotoshopOptions, 'maxDecodedBytes' | 'maxFileBytes'> = {},
): Promise<PhotoshopHandleSummary> {
  const maxFileBytes = positiveLimit(options.maxFileBytes, MAX_PHOTOSHOP_FILE_BYTES, 'PSD file byte limit');
  const maxDecodedBytes = positiveLimit(options.maxDecodedBytes, MAX_PHOTOSHOP_DECODED_BYTES, 'PSD decoded-memory limit');
  beginPsdInflate();

  if (file.size > maxFileBytes) {
    throw new PhotoshopLimitError(psdFileTooLarge(file.size, maxFileBytes), 'file-size');
  }

  const bytes = new Uint8Array(await file.arrayBuffer());

  if (bytes.byteLength > maxFileBytes) {
    throw new PhotoshopLimitError(psdFileTooLarge(bytes.byteLength, maxFileBytes), 'file-size');
  }

  const header = readPhotoshopHeader(bytes);
  const iccResolution = resolvePsdIccProfile(bytes, header);
  const cmykComposite = header.colorMode === 4 ? decodeCmykComposite(bytes, header, maxDecodedBytes) : null;
  let psd: Psd;

  try {
    psd = cmykComposite
      ? ({ width: header.width, height: header.height, imageData: cmykComposite } as unknown as Psd)
      : readPsd(bytes, {
        logMissingFeatures: false,
        skipLayerImageData: true,
        skipLinkedFilesData: true,
        skipThumbnail: true,
        totalMemoryLimit: maxDecodedBytes,
        useImageData: true,
      });
  } catch (error) {
    throw readPsdFailure(error);
  }

  const context: ImportContext = {
    colorProfile: iccResolution.profile,
    dpi: 72,
    header,
    idByPsdId: new Map(),
    nextStyleId: 1,
    layerAssets: {},
    maskAssets: {},
    maxDecodedBytes,
    nextLayerId: 1,
    outputBytes: 0,
    largestPixelBytes: 0,
    unpackedBytes: 0,
    warnings: [],
    pendingMasks: [],
    pendingSources: [],
  };
  const composite = psd.imageData
    ? normalizePixelData(psd.imageData, 'PSD composite', header.bitsPerChannel, context)
    : null;
  const counts = countSummaryLayers(psd.children ?? [], header);
  let layerCount = counts.total;

  if (counts.raster === 0) {
    if (!composite) {
      throw new Error('PSD contains no importable raster layer or composite image.');
    }
    // Mirrors parsePhotoshopBuffer's composite fallback: editable adjustments are omitted,
    // groups remain, and one flattened composite raster layer is added.
    layerCount = counts.groups + 1;
  }

  return {
    composite,
    height: header.height,
    layerCount,
    width: header.width,
  };
}

function readPsdFailure(error: unknown): Error {
  const detail = errorMessage(error, String(error));
  return detail.includes('Exceeded memory limit')
    ? new PhotoshopLimitError(`Unable to read PSD: ${detail}`)
    : new Error(`Unable to read PSD: ${detail}`);
}

function countSummaryLayers(
  siblings: readonly PsdLayer[],
  header: PhotoshopHeader,
  depth = 0,
): { adjustment: number; groups: number; raster: number; total: number } {
  if (depth > MAX_GROUP_NESTING_DEPTH) {
    throw new Error(`PSD group nesting exceeds the maximum depth of ${MAX_GROUP_NESTING_DEPTH.toString()}.`);
  }

  let groups = 0;
  let raster = 0;
  let adjustment = 0;

  for (const source of siblings) {
    if (!source) {
      continue;
    }

    if (Array.isArray(source.children)) {
      groups += 1;
      const nested = countSummaryLayers(source.children, header, depth + 1);
      groups += nested.groups;
      raster += nested.raster;
      adjustment += nested.adjustment;
      continue;
    }

    if (source.adjustment?.type === 'levels' && importPhotoshopLevels(source, header.colorMode, header.bitsPerChannel).node) {
      adjustment += 1;
      continue;
    }

    const specialKind = photoshopSpecialLayerKind(source);
    const hasLayerBounds = (source.right ?? 0) > (source.left ?? 0) && (source.bottom ?? 0) > (source.top ?? 0);

    if (specialKind !== null && !source.text && !hasLayerBounds && !plainFillColor(source)) {
      continue;
    }

    raster += 1;
  }

  return { adjustment, groups, raster, total: groups + raster + adjustment };
}

export function parsePhotoshopBuffer(
  bytes: Uint8Array,
  options: ParsePhotoshopOptions = {},
): ParsedPhotoshopDocument {
  const maxFileBytes = positiveLimit(options.maxFileBytes, MAX_PHOTOSHOP_FILE_BYTES, 'PSD file byte limit');
  const maxDecodedBytes = positiveLimit(options.maxDecodedBytes, MAX_PHOTOSHOP_DECODED_BYTES, 'PSD decoded-memory limit');
  beginPsdInflate();

  if (bytes.byteLength > maxFileBytes) {
    throw new PhotoshopLimitError(psdFileTooLarge(bytes.byteLength, maxFileBytes), 'file-size');
  }

  const header = readPhotoshopHeader(bytes);
  const iccResolution = resolvePsdIccProfile(bytes, header);
  let psd: Psd;
  // ag-psd's reader refuses CMYK documents outright (its admitted-mode list omits CMYK and the list is
  // not reachable from the package index), so CMYK is imported composite-only: the flattened image is
  // decoded here and the layers are not read. A warning says so.
  const cmykComposite = header.colorMode === 4 ? decodeCmykComposite(bytes, header, maxDecodedBytes) : null;

  try {
    psd = cmykComposite
      ? ({ width: header.width, height: header.height, imageData: cmykComposite } as unknown as Psd)
      : readPsd(bytes, {
        logMissingFeatures: false,
        skipLinkedFilesData: true,
        skipThumbnail: true,
        totalMemoryLimit: maxDecodedBytes,
        useImageData: true,
        useRawData: true,
      });
  } catch (error) {
    throw readPsdFailure(error);
  }

  const warnings: PhotoshopWarning[] = [];
  // Hoisted above the layer walk: layer effects can carry sizes in inches or millimetres, and
  // resolving those needs the document resolution before the first layer is built.
  const dpi = readResolution(psd, warnings);
  const context: ImportContext = {
    colorProfile: iccResolution.profile,
    dpi,
    header,
    idByPsdId: new Map(),
    nextStyleId: 1,
    layerAssets: {},
    maskAssets: {},
    maxDecodedBytes,
    nextLayerId: 1,
    outputBytes: 0,
    largestPixelBytes: 0,
    unpackedBytes: 0,
    warnings,
    pendingMasks: [],
    pendingSources: [],
  };
  const layers: Layer[] = [];
  const sourceName = options.documentName ?? options.sourceName ?? 'Imported PSD';
  const documentName = sanitizeBaseName(sourceName.replace(/\.(?:psd|psb)$/i, ''));
  const children = psd.children ?? [];

  appendImportedSiblings(children, null, header.width, header.height, context, layers, 'children', new PhotoshopBackdrop(header));

  // Unpacked once here although nobody may look at it: a file that was cut off has no whole picture at its end, and its
  // layers would come out empty without a word.
  const compositeData = psd.imageData ?? readPackedComposite(bytes, maxDecodedBytes);
  const composite = compositeData ? normalizePixelData(compositeData, 'PSD composite', header.bitsPerChannel, context) : null;
  const compositeAsset = composite && !psd.imageData
    ? unpackedOnDemand(composite, 'PSD composite', context, () => readPackedComposite(bytes, maxDecodedBytes)!)
    : composite;
  importPendingMasks(context);

  if (psd.artboards?.count) {
    addWarning(warnings, 'artboards-flattened-to-canvas', 'PSD artboard metadata is not represented; layer positions remain in the shared document canvas.', 'lossy');
  }

  if (cmykComposite) {
    addWarning(warnings, 'cmyk-composite-only', 'CMYK PSDs import as one flattened image: layers, masks and effects were not read, and CMYK was converted to RGB without an ICC profile (R = (255-C)(255-K)/255), so colors are approximate.', 'lossy', undefined, 'part');
  }

  if (header.colorMode !== 3) {
    addWarning(warnings, 'color-mode-converted', `${photoshopColorModeName(header.colorMode)} pixels were converted to RGB.`, 'lossy');
  }

  if (header.bitsPerChannel !== 8) {
    addWarning(warnings, 'precision-converted', `${header.bitsPerChannel.toString()}-bit PSD pixels were converted to 8-bit perceptual sRGB for the editor source textures.`, 'lossy');
  }

  if (iccResolution.status === 'ignored') {
    addWarning(warnings, 'color-profile-assumed', 'This PSD uses an embedded color profile that could not be converted; RGB values were treated as sRGB.', 'lossy', undefined, 'look');
  }

  if (!layers.some((layer) => layer.type === 'raster')) {
    if (!compositeAsset) {
      throw new Error('PSD contains no importable raster layer or composite image.');
    }

    let retainedCount = 0;
    for (const layer of layers) {
      if (layer.type === 'adjustment') {
        // Each imported layer has a unique ID, and this omission is emitted once here.
        warnings.push({
          code: 'adjustment-omitted-composite-fallback',
          layerId: layer.id,
          layerName: layer.name,
          loses: 'part',
          message: 'The editable adjustment was omitted when the PSD composite was imported as a flattened layer.',
          severity: 'lossy',
        });
      } else {
        layers[retainedCount] = layer;
        retainedCount += 1;
      }
    }
    layers.length = retainedCount;

    const flattened = createRasterLayer({
      id: nextImportedId(context, 'flattened'),
      name: 'Flattened composite',
      width: compositeAsset.width,
      height: compositeAsset.height,
    });
    layers.push(flattened);
    context.layerAssets[flattened.id] = compositeAsset;
    addWarning(warnings, 'composite-fallback', 'No editable raster layers were available; imported the PSD composite as one flattened layer.', 'lossy', flattened);
  }

  // Optional source retention runs only after every cached preview and mask is admitted.
  const needsSourceInputCopy = bytes.byteOffset !== 0 || bytes.byteLength !== bytes.buffer.byteLength;
  const sourceInputCopyBytes = needsSourceInputCopy ? bytes.byteLength : 0;
  let input: Uint8Array | undefined;
  let sourceFiles: NonNullable<Psd['linkedFiles']> = [];
  let sourceProofs: ReadonlyMap<string, PhotoshopEmbeddedSourceProof | null> | undefined;
  let extractionLoss: string | undefined;
  if ((psd.linkedFiles?.length ?? 0) > 0 && context.pendingSources.length > 0) {
    try {
      if (sourceInputCopyBytes > freeDecodedBytes(context)) {
        extractionLoss = 'an exact source input copy would exceed the remaining memory limit';
        throw new Error('Source input copy exceeds remaining memory.');
      }
      input = needsSourceInputCopy ? new Uint8Array(bytes) : bytes;
      context.outputBytes += sourceInputCopyBytes;
      sourceProofs = photoshopEmbeddedSourceProofs(input);
      sourceFiles = readPsd(input, {
        strict: true,
        skipLayerImageData: true,
        skipCompositeImageData: true,
        skipThumbnail: true,
        useImageData: true,
        totalMemoryLimit: freeDecodedBytes(context),
      }).linkedFiles ?? [];
    } catch {
      extractionLoss ??= 'its source record could not be safely read';
      addWarning(warnings, 'smart-object-sources-unavailable', 'Embedded sources could not be safely distinguished or read; rendered previews were retained.', 'lossy', undefined, 'editing');
    }
  }
  const sources = photoshopSourceRegistry(sourceFiles, (size) => {
    if (size > freeDecodedBytes(context)) return false;
    context.outputBytes += size;
    return true;
  }, input, sourceProofs);
  for (const pending of context.pendingSources) {
    const binding = sources.bind(pending.id);
    if (binding.originalSourceId && pending.layer.smartObject) {
      pending.layer.smartObject = { ...pending.layer.smartObject, originalSourceId: binding.originalSourceId };
    }
    const loss = extractionLoss ?? binding.loss;
    addWarning(
      warnings,
      'smart-object-preview-only',
      binding.originalSourceId
        ? `Smart object "${pending.layer.name}" imported with its rendered preview and retained embedded source. Layer → Smart Object → Edit Contents or File → Replace Contents… updates the preview; Layer → Smart Object → Rasterize Smart Object unlocks painting.`
        : `Smart object "${pending.layer.name}" imported with Photoshop's rendered preview. Layer → Smart Object → Edit Contents or File → Replace Contents… updates the preview; Layer → Smart Object → Rasterize Smart Object unlocks painting.`,
      'lossy',
      pending.layer,
    );
    if (loss) {
      addWarning(warnings, 'smart-object-source-not-retained', `Smart object source was not retained because ${loss}.`, 'lossy', pending.layer, 'editing');
    }
  }

  const activeLayerId = activeImportedLayerId(psd, layers, context.idByPsdId);
  const guides = readGuides(psd, header.width, header.height, warnings);
  const embeddedColorProfile = iccResolution.embeddedBytes ? iccResolution.embeddedBytes.slice() : null;
  const profile: ColorProfileSummary = embeddedColorProfile
    ? summarizePsdIccProfile(embeddedColorProfile)
    : {
        byteLength: 0,
        colorSpace: 'RGB',
        fingerprint: null,
        name: iccResolution.status === 'ignored'
          ? 'Embedded profile not applied (treated as sRGB)'
          : 'PSD RGB (treated as sRGB)',
        pcs: null,
        source: 'unmanaged',
        version: null,
      };
  const document = createDocument({
    activeLayerId,
    colorSettings: createDocumentColorSettings(profile),
    dpi,
    embeddedColorProfile,
    guides,
    height: header.height,
    layers,
    originalEmbeddedSources: sources.assets,
    name: documentName,
    width: header.width,
  });

  return {
    compositeAsset,
    document,
    fidelity: fidelityFromWarnings(warnings),
    header,
    layerAssets: context.layerAssets,
    maskAssets: context.maskAssets,
    warnings,
  };
}

// ── 3. PSD Export Assembly ────────────────────────────────────────────────────

export function createPhotoshopDocument({
  compress = false,
  document,
  drawLayer,
  maxOutputBytes = MAX_PHOTOSHOP_FILE_BYTES,
  maxWorkingSetBytes = MAX_PHOTOSHOP_EXPORT_WORKING_SET_BYTES,
  readLayerPixels,
  readMaskPixels,
  readMergedPixels,
  savedSelections,
}: PhotoshopExportOptions): PhotoshopExportResult {
  const width = validateProjectDimension(document.width, 'PSD export document width');
  const height = validateProjectDimension(document.height, 'PSD export document height');
  const outputLimit = positiveLimit(maxOutputBytes, MAX_PHOTOSHOP_FILE_BYTES, 'PSD output byte limit');
  const workingSetLimit = positiveLimit(
    maxWorkingSetBytes,
    MAX_PHOTOSHOP_EXPORT_WORKING_SET_BYTES,
    'PSD export working-set limit',
  );
  assertPhotoshopExportWorkingSet(
    document,
    Boolean(readMaskPixels),
    Boolean(readMergedPixels),
    workingSetLimit,
    Boolean(drawLayer),
  );
  const warnings: PhotoshopWarning[] = [];
  const numericIdByLayerId = new Map(document.layers.map((layer, index) => [layer.id, index + 1]));
  const childrenByParent = buildExportHierarchy(document.layers, warnings);
  assertGroupNestingReadable(childrenByParent, 'PSD');
  const context: ExportContext = {
    childrenByParent,
    document,
    drawLayer,
    exportedLayerIds: new Set(),
    numericIdByLayerId,
    readLayerPixels,
    readMaskPixels,
    warnings,
  };
  const children = exportSiblings(null, context);
  const mergedPixels = readMergedPixels?.() ?? null;
  const composite = mergedPixels ? exportPixelData(mergedPixels, width, height, 'PSD composite') : undefined;

  if (!mergedPixels) {
    addWarning(warnings, 'composite-preview-omitted', 'The PSD has editable layers but no rendered composite preview; some file browsers may show no thumbnail.', 'compatibility');
  }

  if (document.selection) {
    addWarning(warnings, 'selection-not-exported', 'The active document selection is not represented in the PSD export.', 'lossy');
  }

  if (document.annotations?.length) {
    addWarning(warnings, 'annotations-not-exported', 'Document annotations are not represented in the PSD export.', 'lossy');
  }

  if (document.layoutFrames?.length) {
    addWarning(warnings, 'layout-frames-not-exported', 'Layout frames are not represented in the PSD export.', 'lossy');
  }

  if (document.embeddedColorProfile || document.colorSettings.sourceProfile.source === 'embedded') {
    addWarning(warnings, 'icc-profile-not-exported', 'The source ICC profile cannot be written in PSD exports and was omitted.', 'lossy');
  }

  for (const extra of photoshopDocumentLossWarnings(document, savedSelections)) {
    addWarning(warnings, extra.code, extra.message, extra.severity);
  }

  const activeNumericId = document.activeLayerId && context.exportedLayerIds.has(document.activeLayerId)
    ? numericIdByLayerId.get(document.activeLayerId)
    : undefined;
  const aiMark = fileMetadata(undefined, exportAiMark(document));
  const psd: Psd = {
    bitsPerChannel: 8,
    channels: 3,
    children,
    colorMode: 3,
    height,
    imageData: composite,
    imageResources: {
      gridAndGuidesInformation: document.guides.length > 0
        ? {
            guides: document.guides.map((guide) => ({
              direction: guide.orientation,
              location: guide.position,
            })),
          }
        : undefined,
      layerSelectionIds: activeNumericId ? [activeNumericId] : undefined,
      resolutionInfo: {
        heightUnit: 'Inches',
        horizontalResolution: finiteDpi(document.dpi),
        horizontalResolutionUnit: 'PPI',
        verticalResolution: finiteDpi(document.dpi),
        verticalResolutionUnit: 'PPI',
        widthUnit: 'Inches',
      },
      versionInfo: {
        fileVersion: 1,
        hasRealMergedData: Boolean(composite),
        readerName: APP_NAME,
        writerName: APP_NAME,
      },
      xmpMetadata: aiMark ? exportMetadataXmp(aiMark) : undefined,
    },
    width,
  };

  let data: Uint8Array;

  try {
    data = writePsdUint8Array(psd, {
      compress,
      generateThumbnail: false,
      logMissingFeatures: false,
      noBackground: true,
    });
  } catch (error) {
    throw new Error(`Unable to write PSD: ${errorMessage(error, String(error))}`);
  }

  if (data.byteLength > outputLimit) {
    const [size, sizeLimit] = byteSizeAndLimit(data.byteLength, outputLimit);
    throw exportSizeRefusal(`The finished PSD would be ${size}, above the ${sizeLimit} output limit.`);
  }

  return { data, fidelity: fidelityFromWarnings(warnings), warnings };
}

/**
 * ag-psd writes synchronously and retains caller readbacks while allocating a
 * composite staging buffer, a worst-case RLE scratch buffer, and the encoded
 * file. Estimate that peak from metadata before invoking any readback callback:
 *
 *   retained RGBA readbacks + composite staging + writer scratch
 *   + uncompressed channel/output reserve + 16 MiB structural reserve.
 *
 * Masks are deliberately counted as RGBA even though PSD stores one coverage
 * channel because the compositor readback bridge returns RGBA bytes. The 1 GiB
 * default keeps ordinary layered documents available while refusing exports
 * whose synchronous browser working set is likely to exhaust the renderer.
 */
function assertPhotoshopExportWorkingSet(
  document: Document,
  includeMaskReadbacks: boolean,
  includeCompositeReadback: boolean,
  limit: number,
  drawsLayers: boolean,
): void {
  const documentBytes = checkedRgba8BufferByteLength(
    document.width,
    document.height,
    'PSD export document',
  );
  let retainedReadbackBytes = includeCompositeReadback ? documentBytes : 0;
  let encodedChannelReserveBytes = documentBytes;
  let writerScratchBytes = checkedByteSum(
    documentBytes * 2,
    document.height * 2,
    'PSD export writer scratch estimate',
  );

  for (const layer of document.layers) {
    if (layer.type !== 'raster') {
      continue;
    }

    const sourceSize = (drawsLayers ? photoshopLayerFrame(document, layer) : null) ?? layerSourceSize(layer);
    const sourceBytes = checkedRgba8BufferByteLength(
      sourceSize.w,
      sourceSize.h,
      `PSD layer "${layer.name}"`,
    );
    retainedReadbackBytes = checkedByteSum(
      retainedReadbackBytes,
      sourceBytes,
      'PSD export retained-readback estimate',
    );
    encodedChannelReserveBytes = checkedByteSum(
      encodedChannelReserveBytes,
      sourceBytes,
      'PSD export encoded-output estimate',
    );
    writerScratchBytes = Math.max(
      writerScratchBytes,
      checkedByteSum(
        Math.ceil(sourceBytes / 2),
        sourceSize.h * 2,
        'PSD export layer scratch estimate',
      ),
    );

    if (includeMaskReadbacks && layer.hasMask) {
      retainedReadbackBytes = checkedByteSum(
        retainedReadbackBytes,
        sourceBytes,
        'PSD export retained-mask estimate',
      );
      encodedChannelReserveBytes = checkedByteSum(
        encodedChannelReserveBytes,
        sourceBytes,
        'PSD export encoded-mask estimate',
      );
    }
  }

  const outputAndMetadataReserve = checkedByteSum(
    encodedChannelReserveBytes,
    PHOTOSHOP_EXPORT_METADATA_RESERVE_BYTES,
    'PSD export output reserve',
  );
  const estimatedBytes = [
    retainedReadbackBytes,
    documentBytes,
    writerScratchBytes,
    outputAndMetadataReserve,
  ].reduce(
    (total, bytes) => checkedByteSum(total, bytes, 'PSD export working-set estimate'),
    0,
  );

  if (estimatedBytes > limit) {
    const [size, sizeLimit] = byteSizeAndLimit(estimatedBytes, limit);
    throw exportSizeRefusal(`This document is too large to export as PSD. It needs about ${size} of memory, above the ${sizeLimit} limit.`);
  }
}

function checkedByteSum(left: number, right: number, label: string): number {
  const sum = left + right;

  if (!Number.isSafeInteger(sum) || sum < 0) {
    throw new Error(`${label} exceeds JavaScript's safe byte-count range.`);
  }

  return sum;
}

// ── 4. Layer Import and Pixel Normalization ───────────────────────────────────

function appendImportedSiblings(
  siblings: readonly PsdLayer[],
  parentId: string | null,
  documentWidth: number,
  documentHeight: number,
  context: ImportContext,
  output: Layer[],
  path: string,
  backdrop: PhotoshopBackdrop,
  depth = 0,
): void {
  if (depth > MAX_GROUP_NESTING_DEPTH) {
    throw new Error(`PSD group nesting exceeds the maximum depth of ${MAX_GROUP_NESTING_DEPTH.toString()}.`);
  }

  for (let sourceIndex = 0; sourceIndex < siblings.length; sourceIndex += 1) {
    const stored = siblings[sourceIndex];

    if (!stored) {
      continue;
    }

    const layerPath = `${path}[${sourceIndex.toString()}]`;
    const name = safeLayerName(stored.name, context.nextLayerId);
    const id = nextImportedId(context, Array.isArray(stored.children) ? 'group' : 'layer');

    if (typeof stored.id === 'number' && Number.isSafeInteger(stored.id)) {
      context.idByPsdId.set(stored.id, id);
    }

    if (Array.isArray(stored.children)) {
      const group = createGroupLayer({
        blendIf: importBlendIf(stored, context.warnings, { id, name }),
        blendMode: importBlendMode(stored.blendMode, true, context.warnings, { id, name }),
        clipToBelow: stored.clipping === true,
        collapsed: stored.opened === false,
        colorLabel: importLayerColor(stored.layerColor),
        height: documentHeight,
        id,
        locked: importLocked(stored, context.warnings, { id, name }),
        name,
        opacity: clampOpacity(stored.opacity, context.warnings, { id, name }),
        parentId,
        visible: stored.hidden !== true,
        width: documentWidth,
      });

      // Group masks composite on the document grid (`maskCompositeGeometry`), so they import at canvas size.
      const groupMask = usedMask(stored);
      group.maskEnabled = groupMask?.disabled !== true;
      if (maskHasPixels(stored, groupMask) || isUniformMask(groupMask)) {
        context.pendingMasks.push({ layer: group, read: groupMaskReader(stored, name, context) });
      }
      noteMaskLosses(stored, context.warnings, group);

      noteUnsupportedLayerMetadata(stored, context.warnings, group, true);
      mixAsPhotoshop(group, photoshopMixing(group.blendMode, group.opacity, null, null), context.warnings);
      const isPassThrough = group.blendMode === 'pass-through';
      output.push(group);
      const firstChild = output.length;
      appendImportedSiblings(stored.children, group.id, documentWidth, documentHeight, context, output, `${layerPath}.children`,
        isPassThrough && group.visible ? backdrop : new PhotoshopBackdrop({ width: documentWidth, height: documentHeight }), depth + 1);
      if (!isPassThrough) {
        const shown = output.slice(firstChild).filter((layer) => layer.visible && context.layerAssets[layer.id]);
        const place = (layers: readonly Layer[]) => layers.map((layer) => placedPixels(layer, context.layerAssets[layer.id]!));
        mixAsPhotoshop(group, backdrop.add(group, place(shown), hidesBelow(group) && !groupMask ? place(shown.filter((layer) => hidesBelow(layer) && isPaintedPlainly(layer))) : []), context.warnings);
      }
      continue;
    }

    const source = unpackLayer(stored, name, context);

    if (source.adjustment?.type === 'levels') {
      const result = importPhotoshopLevels(source, context.header.colorMode, context.header.bitsPerChannel);
      if (result.node) {
        const adjustment = createAdjustmentLayer({
          id, name, width: documentWidth, height: documentHeight,
          effects: [result.node], parentId,
          clipToBelow: false,
          adjustmentScope: 'backdrop',
          adjustmentSelection: 'ignore',
          colorLabel: importLayerColor(source.layerColor),
          locked: importLocked(source, context.warnings, { id, name }),
          opacity: clampOpacity(source.opacity, context.warnings, { id, name }),
          visible: source.hidden !== true,
        });
        output.push(adjustment);
        continue;
      }
      addWarning(context.warnings, 'levels-editable-import-refused', photoshopAdjustmentImportCopy.rejected(result.reason), 'lossy', { id, name });
    }

    const specialKind = photoshopSpecialLayerKind(source);
    const fill = plainFillColor(source);
    // A fill that does not fit in memory is left out below, instead of refusing the file.
    const fillHex = fill && canUnpack(context, documentWidth * documentHeight * 4) ? psdColorToHex(fill, context.warnings, { id, name }) : null;
    if (fillHex) context.unpackedBytes += documentWidth * documentHeight * 4;
    const pixelData = source.imageData ?? (fillHex ? paintFill(documentWidth, documentHeight, fillHex) : undefined);

    if (!pixelData && specialKind !== null && !source.text) {
      addWarning(context.warnings, `${specialKind}-without-preview-omitted`, `${capitalize(specialKind)} layer "${name}" has no raster preview and was omitted.`, 'lossy', { id, name }, 'part');
      continue;
    }

    const fallbackBounds = importedLayerBounds(source, context.warnings, { id, name });
    const pixels = pixelData
      ? normalizePixelData(pixelData, `PSD layer "${name}"`, pixelBitDepth(pixelData, source), context)
      : transparentPixelAsset(fallbackBounds.width, fallbackBounds.height, `PSD layer "${name}"`, context);
    const offset = {
      x: importedCoordinate(source.left, 0, 'left', context.warnings, { id, name }),
      y: importedCoordinate(source.top, 0, 'top', context.warnings, { id, name }),
    };
    const layerAsset = pixelData && !fillHex && !stored.rawData ? pixels
      : unpackedOnDemand(pixels, `PSD layer "${name}"`, context, !pixelData ? clearReader(pixels.width, pixels.height)
        : fillHex ? fillReader(documentWidth, documentHeight, fillHex) : layerReader(stored));
    const maskSource = usedMask(source);
    const mask = maskSource?.imageData
      ? importMask(maskSource, pixels.width, pixels.height, offset.x, offset.y, context, { id, name })
      : null;
    const raster = createRasterLayer({
      blendIf: importBlendIf(source, context.warnings, { id, name }),
      blendMode: importBlendMode(source.blendMode, false, context.warnings, { id, name }),
      clipToBelow: source.clipping === true,
      colorLabel: importLayerColor(source.layerColor),
      hasMask: Boolean(mask),
      height: pixels.height,
      id,
      locked: importLocked(source, context.warnings, { id, name }),
      maskEnabled: maskSource?.disabled !== true,
      name,
      offset,
      opacity: clampOpacity(source.opacity, context.warnings, { id, name }),
      parentId,
      visible: source.hidden !== true,
      width: pixels.width,
    });

    if (source.text) {
      const textLosses = photoshopTextImportLosses(source.text);
      if (textLosses.length > 0) {
        if (!pixelData) {
          throw new Error(`PSD text layer “${name}” uses unsupported ${textLosses.join(', ')} and has no raster preview. Re-save the PSD with a rendered preview before opening it.`);
        }
        addWarning(context.warnings, 'text-retained-as-raster', `Photoshop text uses unsupported ${textLosses.join(', ')}. Its rendered pixels were retained as a raster layer; editable text metadata was not imported.`, 'lossy', raster, 'editing');
      } else {
        raster.text = importTextContent(source, raster, context.warnings);
      }
    }

    const importedStyles = importLayerEffects(source, context, raster);

    if (importedStyles.length > 0) {
      raster.styles = importedStyles;
    }

    if (locksOnlyTransparency(source)) raster.transparencyLocked = true;

    if (!pixelData) {
      addWarning(
        context.warnings,
        'layer-pixels-missing-transparent-placeholder',
        `Layer "${name}" has no decoded image data and was retained as a ${pixels.width.toString()} × ${pixels.height.toString()} transparent placeholder.`,
        'lossy',
        raster,
      );
    }

    if (specialKind) {
      if (specialKind === 'smart-object') {
        // The layer really IS a smart object in the source file, so it carries the marker and the
        // destructive-edit guard that goes with it. Its preview/source warning is emitted after
        // embedded source binding finishes so the copy reflects actual retention.
        raster.smartObject = createSmartObjectContent(name);
        context.pendingSources.push({ layer: raster, id: source.placedLayer?.id });
      } else {
        addWarning(context.warnings, `${specialKind}-preview-only`, fill && !source.imageData ? photoshopImportCopy.fillPainted : `${capitalize(specialKind)} layer "${name}" was imported as an ordinary raster preview; its source semantics are not editable.`, 'lossy', raster,
          specialKind === 'adjustment' ? 'look' : 'editing');
      }
    }

    if (isUniformMask(maskSource)) {
      context.pendingMasks.push({ layer: raster, read: valueReader(maskSource) });
    }
    noteMaskLosses(source, context.warnings, raster);

    noteUnsupportedLayerMetadata(source, context.warnings, raster, false);
    mixAsPhotoshop(raster, photoshopMixing(raster.blendMode, raster.opacity, pixels, raster.maskEnabled ? mask?.data ?? null : null), context.warnings);
    mixAsPhotoshop(raster, backdrop.add(raster, [placedPixels(raster, pixels)], hidesBelow(raster) && !maskSource ? [placedPixels(raster, layerAsset)] : []), context.warnings);
    output.push(raster);
    context.layerAssets[raster.id] = layerAsset;

    if (mask) {
      context.maskAssets[raster.id] = mask;
    }
  }
}

/**
 * Decodes the flattened 8-bit CMYK composite (raw or PackBits RLE, PSD or PSB) to straight RGBA.
 * Twin of the TIFF decoder's CMYK path (src/lib/image/tiffDecoder.ts where present): the naive device
 * conversion R = (255 - C)(255 - K) / 255, rounded. PSD stores CMYK inverted (255 = no ink), so the stored
 * planes already are (255 - C) etc. and the product is taken directly.
 */
function decodeCmykComposite(bytes: Uint8Array, header: PhotoshopHeader, maxDecodedBytes: number): PsdPixelData {
  const width = validateProjectDimension(header.width, 'PSD composite width');
  const height = validateProjectDimension(header.height, 'PSD composite height');
  const large = header.version === PSB_VERSION;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const truncated = (): Error => new Error('PSD CMYK composite is truncated.');
  let offset = 26;
  for (const wide of [false, false, large]) { // colour mode data, image resources, layer and mask information
    const size = wide ? 8 : 4;
    if (offset + size > bytes.byteLength) throw truncated();
    offset += size + (wide ? view.getUint32(offset, false) * 2 ** 32 + view.getUint32(offset + 4, false) : view.getUint32(offset, false));
  }
  if (offset + 2 > bytes.byteLength) throw truncated();
  const compression = view.getUint16(offset, false);
  offset += 2;
  const plane = width * height;
  const channels = Math.min(header.channels, 5);
  if (channels < 4) throw new Error('PSD CMYK composite has fewer than four channels.');
  if (compression !== 0 && compression !== 1) {
    throw new Error(`PSD CMYK composite compression ${compression.toString()} is not supported.`);
  }
  // Planes are decoded straight into the RGBA output (C, M, Y into R, G, B; K multiplied in place; the fifth plane
  // into alpha), so the only full-frame allocation is the output itself plus one row buffer.
  const requiredBytes = 4 * plane + width;
  if (!Number.isSafeInteger(requiredBytes) || requiredBytes > maxDecodedBytes) {
    throw new PhotoshopLimitError(`PSD CMYK composite would exceed the ${byteSizeText(maxDecodedBytes)} decoded-memory limit.`);
  }
  try {
    checkedRgba8BufferByteLength(width, height, 'PSD CMYK composite');
  } catch (error) {
    throw new PhotoshopLimitError(errorMessage(error, 'PSD CMYK composite exceeds the decoded-memory limit.'));
  }

  const data = new Uint8ClampedArray(plane * 4);
  const applyRow = (channel: number, row: number, source: Uint8Array): void => {
    const base = row * width * 4;
    if (channel < 3) {
      for (let x = 0; x < width; x += 1) data[base + x * 4 + channel] = source[x]!;
    } else if (channel === 3) {
      for (let x = 0; x < width; x += 1) {
        const k = source[x]!;
        const at = base + x * 4;
        data[at] = Math.round((data[at]! * k) / 255);
        data[at + 1] = Math.round((data[at + 1]! * k) / 255);
        data[at + 2] = Math.round((data[at + 2]! * k) / 255);
      }
    } else {
      for (let x = 0; x < width; x += 1) data[base + x * 4 + 3] = source[x]!;
    }
  };

  if (compression === 0) {
    if (offset + plane * channels > bytes.byteLength) throw truncated();
    for (let channel = 0; channel < channels; channel += 1) {
      for (let row = 0; row < height; row += 1) {
        const at = offset + plane * channel + row * width;
        applyRow(channel, row, bytes.subarray(at, at + width));
      }
    }
  } else {
    const countSize = large ? 4 : 2;
    const tableBytes = header.channels * height * countSize;
    if (offset + tableBytes > bytes.byteLength) throw truncated();
    let rowStart = offset + tableBytes;
    const out = new Uint8Array(width);
    for (let channel = 0; channel < channels; channel += 1) {
      for (let row = 0; row < height; row += 1) {
        const at = offset + (channel * height + row) * countSize;
        const count = large ? view.getUint32(at, false) : view.getUint16(at, false);
        const end = rowStart + count;
        if (end > bytes.byteLength) throw truncated();
        // Bytes a short row never writes stay 0, as a zero-filled plane would leave them.
        out.fill(0);
        let src = rowStart;
        let dst = 0;
        const rowEnd = width;
        while (src < end && dst < rowEnd) {
          const control = (bytes[src] ?? 0) << 24 >> 24;
          src += 1;
          if (control >= 0) {
            const run = Math.min(control + 1, rowEnd - dst);
            out.set(bytes.subarray(src, Math.min(src + run, end)), dst);
            src += control + 1;
            dst += control + 1;
          } else if (control !== -128) {
            if (src >= end) throw truncated();
            const run = Math.min(1 - control, rowEnd - dst);
            out.fill(bytes[src]!, dst, dst + run);
            src += 1;
            dst += 1 - control;
          }
        }
        rowStart = end;
        applyRow(channel, row, out);
      }
    }
    // Channels beyond the five read above are skipped; their row bytes are never visited.
  }

  // Without a fifth plane the composite is opaque.
  if (channels < 5) for (let index = 3; index < data.length; index += 4) data[index] = 255;
  return { width, height, data } as PsdPixelData;
}

function normalizePixelData(
  source: PsdPixelData,
  label: string,
  bitDepth: number,
  context: ImportContext,
): PhotoshopPixelAsset {
  const width = validateProjectDimension(source.width, `${label} width`);
  const height = validateProjectDimension(source.height, `${label} height`);
  const expectedBytes = checkedRgba8BufferByteLength(width, height, label);
  const expectedValues = expectedBytes;

  if (source.data.length !== expectedValues) {
    throw new Error(`${label} pixel buffer has ${source.data.length.toString()} values; expected ${expectedValues.toString()}.`);
  }

  reservePixelBytes(context, expectedBytes, label);
  const pixelCount = width * height;
  let data: Uint8Array;

  if (source.data instanceof Uint16Array) {
    data = new Uint8Array(expectedBytes);
    const converter = srgbConverterFor(context, 'u16');

    if (converter) {
      converter.convertRgba16(source.data, 0, 4, pixelCount, data, 0);
      for (let index = 3; index < data.length; index += 4) {
        data[index] = Math.round((source.data[index] ?? 0) / 257);
      }
    } else {
      for (let index = 0; index < data.length; index += 1) {
        data[index] = Math.round((source.data[index] ?? 0) / 257);
      }
    }
  } else if (source.data instanceof Float32Array) {
    data = new Uint8Array(expectedBytes);
    const converter = srgbConverterFor(context, 'f32');

    if (converter) {
      for (let index = 0; index < data.length; index += 4) {
        converter.convert(
          source.data[index] ?? 0,
          source.data[index + 1] ?? 0,
          source.data[index + 2] ?? 0,
          data,
          index,
        );
        data[index + 3] = Math.round(clamp01(source.data[index + 3] ?? 0) * 255);
      }
    } else {
      for (let index = 0; index < data.length; index += 4) {
        data[index] = Math.round(srgbEncode(clamp01(source.data[index] ?? 0)) * 255);
        data[index + 1] = Math.round(srgbEncode(clamp01(source.data[index + 1] ?? 0)) * 255);
        data[index + 2] = Math.round(srgbEncode(clamp01(source.data[index + 2] ?? 0)) * 255);
        data[index + 3] = Math.round(clamp01(source.data[index + 3] ?? 0) * 255);
      }
    }
  } else {
    const raw = new Uint8Array(source.data.buffer, source.data.byteOffset, source.data.byteLength);
    const converter = srgbConverterFor(context, 'u8');

    if (converter) {
      data = new Uint8Array(expectedBytes);
      converter.convertRgba8(raw, 0, 4, pixelCount, data, 0);
      for (let index = 3; index < data.length; index += 4) {
        data[index] = raw[index] ?? 0;
      }
    } else {
      data = raw;
    }
  }

  if (bitDepth === 1 && data.length === expectedBytes) {
    // ag-psd has already expanded Bitmap mode into RGBA bytes.
    return { data, height, width };
  }

  return { data, height, width };
}

/** The way to the pixels instead of the pixels, which are unpacked again each time `data` is read. */
function unpackedOnDemand({ height, width }: PhotoshopPixelAsset, label: string, context: ImportContext, read: () => PsdPixelData): PhotoshopPixelAsset {
  return { get data() { return normalizePixelData(read(), label, context.header.bitsPerChannel, context).data; }, height, width };
}

// Each of these stands alone on purpose: a closure written beside unpacked pixels would keep them in memory.
const valueReader = <T>(value: T) => () => value;
const clearReader = (width: number, height: number) => () => ({ data: new Uint8ClampedArray(width * height * 4), height, width });
const fillReader = (width: number, height: number, hex: string) => () => paintFill(width, height, hex);
const groupMaskReader = (stored: PsdLayer, name: string, context: ImportContext) => () => usedMask(unpackLayer(stored, name, context))!;
const layerReader = (stored: PsdLayer) => () => {
  // What the whole file unpacks to was counted while it was read, so each later layer counts on its own.
  beginPsdInflate();
  return getLayerImageData(stored)!;
};

const usedMask = (layer: PsdLayer): PsdLayerMask | undefined => layer.mask ?? layer.realMask;

const boxArea = ({ bottom = 0, left = 0, right = 0, top = 0 }: { bottom?: number; left?: number; right?: number; top?: number }): number =>
  Math.max(0, right - left) * Math.max(0, bottom - top);

/** Whether `mask`, of `layer`, has a bitmap, unpacked or not. */
function maskHasPixels({ mask: userMask, rawData }: PsdLayer, mask: PsdLayerMask | undefined): boolean {
  if (!mask) return false;
  const channel = mask === userMask ? -2 : -3;
  return Boolean(mask.imageData) || (boxArea(mask) > 0 && rawData?.channels.some(({ data, id }) => id === channel && data) === true);
}

/** `stored` with its pixels and those of the mask in use. ag-psd checks no size here, so this does it first. */
function unpackLayer(stored: PsdLayer, name: string, context: ImportContext): PsdLayer {
  if (!stored.rawData) return stored;
  const { mask, rawData, realMask, ...layer } = stored;
  const used = usedMask(stored);
  countUnpackedBytes(context, (boxArea(stored) + (maskHasPixels(stored, used) ? boxArea(used!) : 0)) * 4 * Math.max(1, rawData.bitsPerChannel / 8), `PSD layer "${name}"`);
  try {
    return {
      ...layer,
      imageData: getLayerImageData(stored),
      mask: mask && { ...mask, imageData: getLayerMaskImageData(stored) },
      realMask: realMask && (mask ? realMask : { ...realMask, imageData: getLayerRealMaskImageData(stored) }),
    };
  } catch (error) {
    throw readPsdFailure(error);
  }
}

/** ag-psd's own `getCompositeImageData` forgets that a file is a PSB or has see-through parts, and checks no size. */
function readPackedComposite(bytes: Uint8Array, maxDecodedBytes: number): PsdPixelData | undefined {
  try {
    return readPsd(bytes, {
      logMissingFeatures: false,
      skipLayerImageData: true,
      skipLinkedFilesData: true,
      skipThumbnail: true,
      totalMemoryLimit: maxDecodedBytes,
      useImageData: true,
    }).imageData;
  } catch (error) {
    throw readPsdFailure(error);
  }
}

function transparentPixelAsset(width: number, height: number, label: string, context: ImportContext): PhotoshopPixelAsset {
  const checkedWidth = validateProjectDimension(width, `${label} width`);
  const checkedHeight = validateProjectDimension(height, `${label} height`);
  const bytes = checkedRgba8BufferByteLength(checkedWidth, checkedHeight, label);
  countUnpackedBytes(context, bytes, label);
  reservePixelBytes(context, bytes, label);
  return { data: new Uint8Array(bytes), height: checkedHeight, width: checkedWidth };
}

/**
 * A mask painted one colour throughout ("Hide All", "Reveal All"): Photoshop stores empty bounds and only the
 * colour. An empty record rendered from a vector mask is not one; reading it as black would hide the shape.
 */
function isUniformMask(source: PsdLayerMask | undefined): source is PsdLayerMask {
  return source !== undefined && !source.imageData && source.fromVectorData !== true
    && source.left !== undefined && source.right !== undefined && source.top !== undefined && source.bottom !== undefined
    && (source.right <= source.left || source.bottom <= source.top);
}

function noteMaskLosses(source: PsdLayer, warnings: PhotoshopWarning[], layer: Pick<Layer, 'id' | 'name'>): void {
  const mask = source.mask ?? source.realMask;

  if (source.realMask && source.mask) {
    addWarning(warnings, 'secondary-mask-omitted', 'The PSD contains both user and real masks; only the user mask was imported.', 'lossy', layer, 'look');
  }

  if (source.vectorMask) {
    addWarning(warnings, 'vector-mask-not-editable', 'Vector mask geometry was not imported as editable paths; an available raster user mask was preserved.', 'lossy', layer, maskLoss(source));
  }

  if (mask && !maskHasPixels(source, mask) && !isUniformMask(mask)) {
    addWarning(warnings, 'mask-without-pixels-omitted', 'The layer mask has no decoded bitmap and was omitted.', 'lossy', layer, maskLoss(source));
  }
}

/**
 * Builds the group and one-colour masks. Call it only after every layer and the composite are admitted: these
 * masks can each be canvas-sized, and one that does not fit is left out rather than refusing the file.
 */
function importPendingMasks(context: ImportContext): void {
  for (const { layer, read } of context.pendingMasks) {
    const { w, h } = layer.sourceSize;

    if (w * h * Float32Array.BYTES_PER_ELEMENT > freeDecodedBytes(context)) {
      addWarning(context.warnings, 'mask-memory-limit-omitted', 'The mask was left out because this file is too large to hold it in memory.', 'lossy', layer, 'part');
      continue;
    }

    context.maskAssets[layer.id] = importMask(read(), w, h, layer.offset.x, layer.offset.y, context, layer);
    layer.hasMask = true;
  }
}

function importMask(
  source: PsdLayerMask,
  layerWidth: number,
  layerHeight: number,
  layerLeft: number,
  layerTop: number,
  context: ImportContext,
  layer: Pick<Layer, 'id' | 'name'>,
): PhotoshopMaskAsset {
  const imageData = source.imageData;

  if (!imageData && !isUniformMask(source)) {
    throw new Error('Internal PSD mask import invariant failed.');
  }

  // A one-colour mask has no bitmap: the default colour below is all of it.
  const maskWidth = imageData ? validateProjectDimension(imageData.width, `PSD mask "${layer.name}" width`) : 0;
  const maskHeight = imageData ? validateProjectDimension(imageData.height, `PSD mask "${layer.name}" height`) : 0;

  if (imageData && imageData.data.length !== checkedRgba8BufferByteLength(maskWidth, maskHeight, `PSD mask "${layer.name}"`)) {
    throw new Error(`PSD mask "${layer.name}" pixel buffer size does not match its dimensions.`);
  }

  const outputBytes = layerWidth * layerHeight * Float32Array.BYTES_PER_ELEMENT;
  reserveDecodedBytes(context, outputBytes, `PSD mask "${layer.name}"`);
  const defaultColor = finiteByte(source.defaultColor, 0) / 255;
  const coverage = new Float32Array(layerWidth * layerHeight);
  coverage.fill(defaultColor);
  const maskLeft = importedCoordinate(source.left, 0, 'mask left', context.warnings, layer);
  const maskTop = importedCoordinate(source.top, 0, 'mask top', context.warnings, layer);
  const localLeft = Math.round((source.positionRelativeToLayer ? maskLeft : maskLeft - layerLeft));
  const localTop = Math.round((source.positionRelativeToLayer ? maskTop : maskTop - layerTop));

  for (let y = 0; y < maskHeight; y += 1) {
    const targetY = localTop + y;

    if (targetY < 0 || targetY >= layerHeight) {
      continue;
    }

    for (let x = 0; x < maskWidth; x += 1) {
      const targetX = localLeft + x;

      if (targetX < 0 || targetX >= layerWidth) {
        continue;
      }

      const sourceOffset = (y * maskWidth + x) * 4;
      coverage[targetY * layerWidth + targetX] = maskChannelValue(imageData!.data, sourceOffset);
    }
  }

  if (
    source.userMaskDensity !== undefined
    || source.userMaskFeather !== undefined
    || source.vectorMaskDensity !== undefined
    || source.vectorMaskFeather !== undefined
  ) {
    addWarning(context.warnings, 'mask-properties-not-editable', 'Mask density and feather metadata are not represented by the editor mask model.', 'lossy', layer, maskSettingsLoss(source));
  }

  if (source.fromVectorData) {
    addWarning(context.warnings, 'vector-mask-rasterized', 'A vector-derived PSD mask was imported as raster coverage.', 'lossy', layer, 'editing');
  }

  return { data: coverage, height: layerHeight, width: layerWidth };
}

/**
 * The eight run-scoped fields a PSD character style maps onto. Shared by the
 * layer default and by every style run so the two derivations cannot drift —
 * a run only earns an override where it genuinely differs from the default.
 */
// ── 5. Text and Blend If Translation ──────────────────────────────────────────

interface PsdCharacterStyleFields {
  bold: boolean;
  color: string;
  fontFamily: string;
  fontSize: number;
  fontStretch: number;
  fontWeight: number;
  italic: boolean;
  letterSpacing: number;
}

function psdCharacterStyleFields(
  style: PsdTextStyle,
  fallbackFontSize: number,
  warnings: PhotoshopWarning[],
  layer: Pick<Layer, 'id' | 'name'>,
): PsdCharacterStyleFields {
  const fontSize = finitePositive(style.fontSize, fallbackFontSize);
  const fontName = safeFontName(style.font?.name);
  const bold = style.fauxBold === true || /(?:bold|black|heavy|semibold|demibold)/i.test(fontName);
  const italic = style.fauxItalic === true || /(?:italic|oblique)/i.test(fontName);

  return {
    bold,
    color: psdColorToHex(style.fillColor, warnings, layer),
    fontFamily: quoteFontFamily(photoshopPointTextFontFamily(fontName)),
    fontSize,
    // PSD character scale is a factor; the editor stores CSS percentages.
    fontStretch: clampNumber(finiteNumber(style.horizontalScale, 1) * 100, 50, 200),
    fontWeight: bold ? 700 : 400,
    italic,
    letterSpacing: finiteNumber(style.tracking, 0) / 1000 * fontSize,
  };
}

/**
 * The `TextStyle` keys `psdCharacterStyleFields` actually maps. ag-psd's
 * `TextStyle` has far more than these; everything absent here is dropped, which
 * is what `reportUnmappedRunStyles` exists to say out loud.
 */
const MAPPED_PSD_STYLE_KEYS: ReadonlySet<string> = new Set([
  'font', 'fontSize', 'fauxBold', 'fauxItalic', 'fillColor', 'horizontalScale', 'tracking',
]);

/**
 * ag-psd's reader hoists every attribute identical across all runs onto
 * `text.style` and `delete`s it from each run (`deduplicateValues`, its
 * `dist/text.js`). A three-run Inter headline therefore reports
 * `text.style.font = Inter` and **no** `font` on any run. Reading `run.style`
 * alone silently loses the family, the colour, and anything else the runs agree
 * on — the importer would report Arial for a PSD that says Inter.
 *
 * So the effective style of a run is `{ ...text.style, ...run.style }`, and this
 * is the only place that composition is spelled.
 */
function mergePsdRunStyle(base: PsdTextStyle | undefined, style: PsdTextStyle | undefined): PsdTextStyle {
  return { ...(base ?? {}), ...(style ?? {}) };
}

/**
 * Warns when character runs differ in an attribute the importer cannot carry.
 *
 * Only eight PSD character attributes map onto `TextRunStyle`; `underline`,
 * `strikethrough`, `baselineShift`, `fontCaps`, `verticalScale`, `kerning`,
 * `leading` and `strokeColor` among others are dropped. Runs that agree on such
 * an attribute lose nothing the layer default did not already lose, so the
 * signal is *divergence*: two runs that differ in an unmapped attribute import
 * looking identical, and the user is entitled to know.
 */
function reportUnmappedRunStyles(
  styleRuns: readonly { length: number; style: PsdTextStyle }[],
  base: PsdTextStyle | undefined,
  warnings: PhotoshopWarning[],
  layer: Pick<Layer, 'id' | 'name'>,
): void {
  const merged = styleRuns.map((run) => mergePsdRunStyle(base, run.style) as Record<string, unknown>);
  const keys = new Set<string>();

  for (const style of merged) {
    for (const key of Object.keys(style)) {
      if (!MAPPED_PSD_STYLE_KEYS.has(key)) {
        keys.add(key);
      }
    }
  }

  for (const key of keys) {
    const first = JSON.stringify(merged[0]![key] ?? null);

    if (merged.some((style) => JSON.stringify(style[key] ?? null) !== first)) {
      addWarning(warnings, 'mixed-text-styles-approximated', 'Photoshop character runs differ in attributes this editor cannot represent (such as underline, baseline shift, or per-run leading); those differences were dropped and the imported bitmap remains the visual reference.', 'lossy', layer, 'editing');
      return;
    }
  }
}

/**
 * Walks ag-psd's sequential character style runs into `TextRun[]`, storing only
 * the fields that differ from the layer default. A PSD whose runs all resolve
 * to the default therefore imports with no `runs` key at all — byte-identical
 * to the pre-CS3a importer, which kept `styleRuns[0]` and discarded the rest.
 */
function importTextStyleRuns(
  styleRuns: readonly { length: number; style: PsdTextStyle }[] | undefined,
  hoisted: PsdTextStyle | undefined,
  content: string,
  base: PsdCharacterStyleFields,
  warnings: PhotoshopWarning[],
  layer: Pick<Layer, 'id' | 'name'>,
): readonly TextRun[] | undefined {
  if (!styleRuns || styleRuns.length < 2 || content.length === 0) {
    return undefined;
  }

  const runs: TextRun[] = [];
  let offset = 0;

  for (const run of styleRuns) {
    const length = typeof run.length === 'number' && Number.isFinite(run.length)
      ? Math.max(0, Math.floor(run.length))
      : 0;
    const start = offset;
    offset += length;

    if (length === 0 || start >= content.length) {
      continue;
    }

    const fields = psdCharacterStyleFields(mergePsdRunStyle(hoisted, run.style), base.fontSize, warnings, layer);
    const style: { -readonly [K in keyof TextRunStyle]: TextRunStyle[K] } = {};

    if (fields.fontFamily !== base.fontFamily) style.fontFamily = fields.fontFamily;
    if (fields.fontSize !== base.fontSize) style.fontSize = fields.fontSize;
    if (fields.color !== base.color) style.color = fields.color;
    if (fields.bold !== base.bold) style.bold = fields.bold;
    if (fields.italic !== base.italic) style.italic = fields.italic;
    if (fields.fontWeight !== base.fontWeight) style.fontWeight = fields.fontWeight;
    if (fields.fontStretch !== base.fontStretch) style.fontStretch = fields.fontStretch;
    if (fields.letterSpacing !== base.letterSpacing) style.letterSpacing = fields.letterSpacing;

    if (Object.keys(style).length === 0) {
      continue;
    }

    runs.push({ start, end: Math.min(offset, content.length), style });
  }

  return normalizeTextRuns(content, runs);
}

function importTextContent(source: PsdLayer, layer: Layer, warnings: PhotoshopWarning[]): TextContent {
  const text = source.text;

  if (!text) {
    throw new Error('Internal PSD text import invariant failed.');
  }

  // The layer default is the first run resolved over the hoisted base, not the
  // first run alone: ag-psd deletes from every run whatever all runs agree on.
  const style = mergePsdRunStyle(text.style, text.styleRuns?.[0]?.style);
  const paragraph = text.paragraphStyleRuns?.[0]?.style ?? text.paragraphStyle;
  const base = psdCharacterStyleFields(style, Math.max(12, Math.round(layer.size.h / 3)), warnings, layer);
  const fontSize = base.fontSize;
  const transformX = finiteNumber(text.transform?.[4], source.left ?? 0);
  const transformY = finiteNumber(text.transform?.[5], source.top ?? 0);
  const align = importTextAlignment(paragraph?.justification);
  const content = text.text || '';
  const pointAnchor = importPhotoshopPointTextAnchor(text, { ...base, align, content }, base.fontWeight);
  const x = (pointAnchor?.x ?? finiteNumber(text.left, transformX)) - layer.offset.x;
  const y = (pointAnchor?.y ?? finiteNumber(text.top, transformY)) - layer.offset.y;
  const lineHeight = style.leading && style.leading > 0 ? style.leading / fontSize : 1.25;
  const runs = importTextStyleRuns(text.styleRuns, text.style, content, base, warnings, layer);

  if ((text.styleRuns?.length ?? 0) > 1) {
    reportUnmappedRunStyles(text.styleRuns!, text.style, warnings, layer);
  }

  if ((text.paragraphStyleRuns?.length ?? 0) > 1) {
    addWarning(warnings, 'mixed-text-styles-approximated', 'Mixed Photoshop paragraph runs were reduced to the first editable alignment; the imported bitmap remains the visual reference.', 'lossy', layer, 'editing');
  }

  if (text.orientation === 'vertical') {
    addWarning(warnings, 'vertical-text-approximated', 'Vertical Photoshop text is editable as horizontal text; the imported bitmap remains the visual reference.', 'lossy', layer, 'editing');
  }

  if (text.warp?.style && text.warp.style !== 'none') {
    addWarning(warnings, 'warped-text-not-editable', 'Photoshop text warp metadata is not editable; the imported bitmap remains the visual reference.', 'lossy', layer, 'editing');
  }

  addWarning(warnings, 'text-layout-approximated', 'Editable text uses one CSS font/style and approximate positioning; the PSD raster preview is preserved until the text is changed.', 'lossy', layer);

  return {
    align,
    bold: base.bold,
    color: base.color,
    content,
    fontFamily: base.fontFamily,
    fontSize,
    fontStretch: base.fontStretch,
    fontWeight: base.fontWeight,
    italic: base.italic,
    letterSpacing: base.letterSpacing,
    lineHeight: clampNumber(lineHeight, 0.5, 4),
    x: clampNumber(x, -MAX_LAYER_COORDINATE, MAX_LAYER_COORDINATE),
    y: clampNumber(y, -MAX_LAYER_COORDINATE, MAX_LAYER_COORDINATE),
    // Omitted when every run resolves to the layer default, so a single-style
    // PSD imports byte-identically to the pre-CS3a importer.
    ...(runs ? { runs } : {}),
  };
}


/**
 * Photoshop's four-stop band is packed into a `number[4]` as two 16-bit pairs — `[a, b, c, d]` in
 * 0-255 for an 8-bit document. Anything shorter, longer, or out of range is canonicalized by
 * `normalizeBlendIfRange` rather than refused: a foreign PSD is the expected source of disorder.
 */
function importBlendIfRange(range: readonly number[] | undefined): BlendIfRange | null {
  if (!Array.isArray(range) || range.length < 4) {
    return null;
  }

  return normalizeBlendIfRange({
    blackFull: range[0],
    blackFade: range[1],
    whiteFade: range[2],
    whiteFull: range[3],
  });
}

function blendIfRangeIsOpen(range: BlendIfRange | null): boolean {
  return !range || isOpenBlendIfRange(range);
}

/**
 * PSD carries a composite-gray band AND an independent band per channel, and Photoshop applies all
 * of them multiplied together. This model exposes one selector, so exactly one non-default band can
 * be reconstructed: gray wins, and any additional non-default channel band is reported lossy rather
 * than silently ignored.
 */
function importBlendIf(
  source: PsdLayer,
  warnings: PhotoshopWarning[],
  layer: Pick<Layer, 'id' | 'name'>,
): BlendIf | undefined {
  const ranges = source.blendingRanges;

  if (!ranges) {
    return undefined;
  }

  const grayThis = importBlendIfRange(ranges.compositeGrayBlendSource);
  // ag-psd's own field name carries an upstream typo ("Graph", not "Gray"). Spelled verbatim.
  const grayUnder = importBlendIfRange(ranges.compositeGraphBlendDestinationRange);
  const channelBands = Array.isArray(ranges.ranges) ? ranges.ranges : [];
  const nonDefaultChannels = channelBands.filter((band) => (
    !blendIfRangeIsOpen(importBlendIfRange(band.sourceRange))
    || !blendIfRangeIsOpen(importBlendIfRange(band.destRange))
  ));
  const grayIsDefault = blendIfRangeIsOpen(grayThis) && blendIfRangeIsOpen(grayUnder);

  if (grayIsDefault && nonDefaultChannels.length === 0) {
    return undefined;
  }

  if (!grayIsDefault && nonDefaultChannels.length > 0) {
    addWarning(
      warnings,
      'blend-if-channel-ranges-not-imported',
      `Blend If on "${layer.name}" also carries ${nonDefaultChannels.length.toString()} per-channel range(s). `
      + 'Photoshop multiplies every range together; only the composite-gray range was imported.',
      'lossy',
      layer,
      'look',
    );
  }

  if (grayIsDefault) {
    const first = nonDefaultChannels[0];

    if (!first) {
      return undefined;
    }

    if (nonDefaultChannels.length > 1) {
      addWarning(
        warnings,
        'blend-if-channel-ranges-not-imported',
        `Blend If on "${layer.name}" carries ${nonDefaultChannels.length.toString()} per-channel ranges. `
        + 'Photoshop multiplies them together; only the first was imported.',
        'lossy',
        layer,
        'look',
      );
    }

    // Channel order in a PSD's blending ranges follows the document's channel order, so the first
    // non-default band is red for an RGB file. A per-channel band cannot be attributed more
    // precisely than that without the channel table, which ag-psd does not expose here.
    const index = channelBands.indexOf(first);
    const channel: BlendIfChannel = index === 1 ? 'green' : index === 2 ? 'blue' : 'red';

    return normalizeBlendIf({
      channel,
      thisLayer: importBlendIfRange(first.sourceRange) ?? OPEN_BLEND_IF_RANGE,
      underlying: importBlendIfRange(first.destRange) ?? OPEN_BLEND_IF_RANGE,
    });
  }

  return normalizeBlendIf({
    channel: 'gray',
    thisLayer: grayThis ?? OPEN_BLEND_IF_RANGE,
    underlying: grayUnder ?? OPEN_BLEND_IF_RANGE,
  });
}

/**
 * Always writes all four stops. ag-psd's writer coerces `undefined` to 0 with no validation, so a
 * short array would silently become a fully-closed band that hides the layer in Photoshop.
 */
function exportBlendIfRange(range: BlendIfRange): number[] {
  return [range.blackFull, range.blackFade, range.whiteFade, range.whiteFull];
}

function exportBlendingRanges(layer: Layer): PsdLayer['blendingRanges'] | undefined {
  if (isDefaultBlendIf(layer.blendIf) || !layer.blendIf) {
    return undefined;
  }

  const open = exportBlendIfRange(OPEN_BLEND_IF_RANGE);
  const thisLayer = exportBlendIfRange(layer.blendIf.thisLayer);
  const underlying = exportBlendIfRange(layer.blendIf.underlying);
  const gray = layer.blendIf.channel === 'gray';
  const channelIndex = layer.blendIf.channel === 'red' ? 0 : layer.blendIf.channel === 'green' ? 1 : 2;

  return {
    compositeGrayBlendSource: gray ? thisLayer : open,
    compositeGraphBlendDestinationRange: gray ? underlying : open,
    // Photoshop expects a band per channel; writing the open band for the others keeps the
    // multiplied result equal to the single band this model carries.
    ranges: gray
      ? []
      : [0, 1, 2].map((index) => ({
        sourceRange: index === channelIndex ? thisLayer : open,
        destRange: index === channelIndex ? underlying : open,
      })),
  };
}


/**
 * ---------------------------------------------------------------------------
 * IMP49 — Photoshop layer effects → this app's eight LayerStyle types.
 *
 * The renderer already draws all eight, so this is a translation problem, and the whole risk is in
 * the units. Three separate conventions collide here and getting any of them wrong produces a
 * plausible render rather than an error:
 *
 *   • ANGLE is not one conversion. `LayerStyleRenderer` uses the same `angle` param three different
 *     ways, so each effect family needs its own mapping. See the three functions below.
 *   • SIZE is not one quantity. For drop-shadow/outer-glow the renderer treats it as a blur where
 *     sigma = size × 0.5; for inner-shadow, inner-glow, and stroke it is a ring-sample radius; for
 *     bevel it is the half-width of the normal probe. Photoshop's `size` is a blur radius in all
 *     cases, so only the first family is a true match and the rest are documented approximations.
 *   • MEASUREMENTS are `UnitsValue`, not numbers, and colours are a seven-way union.
 * ---------------------------------------------------------------------------
 */

/** The model's colour params accept `#rrggbb` and NOTHING else — a miss renders as pure black. */
// ── 6. Layer Style Translation ────────────────────────────────────────────────

const STYLE_COLOR_PATTERN = /^#[0-9a-f]{6}$/;

/** Generous next to Photoshop's own limits, and a hard stop on a hostile file. */
const MAX_IMPORTED_STYLES_PER_LAYER = 32;

/** Inches per unit, for the physical `UnitsValue` units. 'None' and 'Density' are not lengths. */
const PSD_UNIT_INCHES: Partial<Record<string, number>> = {
  Inches: 1,
  Centimeters: 1 / 2.54,
  Millimeters: 1 / 25.4,
  Points: 1 / 72,
  Picas: 1 / 6,
};

/** The Properties inspector's slider bounds. A value outside them cannot be edited back. */
const STYLE_PARAM_BOUNDS = {
  angle: [-180, 180],
  bevelSize: [1, 60],
  depth: [0, 3],
  distance: [0, 100],
  opacity: [0, 1],
  size: [0, 100],
  strokeWidth: [1, 50],
} as const satisfies Record<string, readonly [number, number]>;

function normalizeStyleDegrees(angle: number): number {
  const wrapped = ((angle % 360) + 360) % 360;
  // The angle sliders are -180..180, so express the upper half as a negative rather than leaving a
  // value the control cannot represent.
  return wrapped > 180 ? wrapped - 360 : wrapped;
}

/**
 * Photoshop's shadow angle is the direction the LIGHT COMES FROM, counter-clockwise from east.
 * This app's is the direction the shadow FALLS, clockwise from east — the renderer offsets by
 * `(cos a, -sin a)` in a texture space whose v axis points up, which nets out to `(cos a, +sin a)`
 * on screen with y down.
 *
 * Verified on screen, not just derived: the app's own 135° default renders the shadow to the lower
 * LEFT, where Photoshop's 135° renders it lower RIGHT. Photoshop's 120° default maps to 60°.
 */
export function psdShadowAngleToEditor(angle: number): number {
  return normalizeStyleDegrees(180 - angle);
}

/**
 * Bevel is NOT the shadow rule. `uLight` is a light vector rather than an offset, and the shader
 * highlights edges whose outward normal is `(cos a, sin a)` on screen with y down — the same
 * quantity Photoshop measures, but clockwise instead of counter-clockwise.
 *
 * Verified on screen: at 135° the app highlights left+bottom, while Photoshop highlights top+left.
 * 135 → 225 puts the highlight top-left.
 */
export function psdBevelAngleToEditor(angle: number): number {
  return normalizeStyleDegrees(-angle);
}

/**
 * The gradient shader builds its direction as `(cos a, +sin a)` in the same y-up texture space,
 * which is already Photoshop's counter-clockwise-from-east convention. This one passes through.
 */
export function psdGradientAngleToEditor(angle: number): number {
  return normalizeStyleDegrees(angle);
}

function clampStyleParam(value: number, bound: readonly [number, number]): number {
  return Math.min(bound[1], Math.max(bound[0], value));
}

/**
 * Resolves a `UnitsValue` to document pixels, applying the style-stack scale. Returns null when the
 * unit is not a length, so the caller can warn instead of treating a density as a pixel count.
 */
function psdEffectPixels(
  measurement: UnitsValue | undefined,
  context: ImportContext,
  scale: number,
): number | null {
  if (!measurement || typeof measurement.value !== 'number' || !Number.isFinite(measurement.value)) {
    return null;
  }

  if (measurement.units === 'Pixels') {
    return measurement.value * scale;
  }

  const inches = PSD_UNIT_INCHES[measurement.units];

  if (inches === undefined) {
    return null;
  }

  return measurement.value * inches * context.dpi * scale;
}

/**
 * A Photoshop effect colour as `#rrggbb`.
 *
 * Only RGB and float-RGB convert exactly. CMYK, HSB, Lab, and Grayscale are refused rather than
 * approximated, because ag-psd's legacy `lrFX` and modern `lfx2` readers produce DIFFERENT numeric
 * ranges behind the same TypeScript types (legacy HSB is 0..1 across all three components while the
 * descriptor path is 0..100 for two of them), and nothing in the parsed value says which path
 * produced it. A wrong colour is worse than the style's own default plus a warning.
 *
 * Note the ordering: CMYK carries a `k` field too, so it must be tested before Grayscale.
 */
function psdEffectColor(
  color: PsdColor | undefined,
  fallback: string,
  onUnsupported: () => void,
): string {
  if (!color) {
    return fallback;
  }

  if ('r' in color) {
    return rgbHex(color.r, color.g, color.b);
  }

  if ('fr' in color) {
    return rgbHex(color.fr * 255, color.fg * 255, color.fb * 255);
  }

  onUnsupported();
  return fallback;
}

interface EffectImportState {
  clamped: boolean;
  unitsRefused: boolean;
  colorRefused: boolean;
  blendModeDropped: boolean;
  unsupportedParams: Set<string>;
}

/** `present: false` is a descriptor Photoshop leaves behind for a REMOVED effect. */
function psdEffectIsPresent(effect: { present?: boolean } | undefined): boolean {
  return Boolean(effect) && effect?.present !== false;
}

/**
 * Reconstructs a layer's Photoshop effects as editor layer styles.
 *
 * Emission order is Photoshop's PAINT order, not ag-psd's key order: `LayerStyleRenderer` splits
 * the list into a below-layer pass (drop-shadow, outer-glow) and an above-layer pass (the rest) and
 * composites each in array order, so a wrong order is a wrong render on any multi-effect layer.
 */
function importLayerEffects(
  source: PsdLayer,
  context: ImportContext,
  layer: Pick<Layer, 'id' | 'name'>,
): LayerStyle[] {
  const effects = source.effects;

  if (!effects) {
    return [];
  }

  const scale = typeof effects.scale === 'number' && Number.isFinite(effects.scale) && effects.scale > 0
    ? effects.scale
    : 1;
  // Photoshop's master "Effects" switch. The effects still exist, so import them as DISABLED styles
  // rather than dropping them — that is what the layer actually contains.
  const stackEnabled = effects.disabled !== true;
  const styles: LayerStyle[] = [];
  const state: EffectImportState = {
    clamped: false,
    unitsRefused: false,
    colorRefused: false,
    blendModeDropped: false,
    unsupportedParams: new Set<string>(),
  };

  const nextId = (): string => {
    const id = `style-psd-${context.nextStyleId.toString()}`;
    context.nextStyleId += 1;
    return id;
  };

  const px = (measurement: UnitsValue | undefined, fallback: number, bound: readonly [number, number]): number => {
    const resolved = psdEffectPixels(measurement, context, scale);

    if (resolved === null) {
      if (measurement) {
        state.unitsRefused = true;
      }

      return fallback;
    }

    const clamped = clampStyleParam(resolved, bound);

    if (Math.abs(clamped - resolved) > 1e-6) {
      state.clamped = true;
    }

    return clamped;
  };

  const color = (value: PsdColor | undefined, fallback: string): string => {
    const hex = psdEffectColor(value, fallback, () => { state.colorRefused = true; });
    // Belt and braces: the renderer's parser silently yields pure black on any non-#rrggbb string.
    return STYLE_COLOR_PATTERN.test(hex) ? hex : fallback;
  };

  const opacityOf = (value: number | undefined): number => (
    // ag-psd has already divided by 100, and an absent Opct parses as 1 (fully opaque).
    typeof value === 'number' && Number.isFinite(value)
      ? clampStyleParam(value, STYLE_PARAM_BOUNDS.opacity)
      : 1
  );

  const noteBlendMode = (mode: string | undefined, normal: string): void => {
    if (mode && mode !== normal) {
      state.blendModeDropped = true;
    }
  };

  const push = (type: LayerStyleType, enabled: boolean, params: LayerStyle['params']): void => {
    if (styles.length >= MAX_IMPORTED_STYLES_PER_LAYER) {
      return;
    }

    styles.push({ id: nextId(), type, enabled: stackEnabled && enabled, params });
  };

  // The `flag && 'name'` idiom yields `false`/`0`/`undefined` for absent params; all are falsy.
  const noteUnsupported = (...names: readonly (string | false | 0 | undefined)[]): void => {
    for (const name of names) {
      if (name) {
        state.unsupportedParams.add(name);
      }
    }
  };

  const nonStraightContour = (contour: { curve?: readonly { x: number; y: number }[] } | undefined): boolean => (
    Boolean(contour && (!contour.curve || contour.curve.some(({ x, y }) => x !== y)))
  );

  // --- below the layer, in paint order ------------------------------------------------------
  for (const shadow of effects.dropShadow ?? []) {
    if (!psdEffectIsPresent(shadow)) continue;
    noteBlendMode(shadow.blendMode, 'multiply');
    noteUnsupported(nonStraightContour(shadow.contour) && 'contour', shadow.choke && 'spread', shadow.layerConceals && 'knockout');
    push('drop-shadow', shadow.enabled !== false, {
      color: color(shadow.color, '#000000'),
      opacity: opacityOf(shadow.opacity),
      distance: px(shadow.distance, 8, STYLE_PARAM_BOUNDS.distance),
      angle: psdShadowAngleToEditor(typeof shadow.angle === 'number' ? shadow.angle : 120),
      size: px(shadow.size, 8, STYLE_PARAM_BOUNDS.size),
    });
  }

  if (psdEffectIsPresent(effects.outerGlow)) {
    const glow = effects.outerGlow!;
    noteBlendMode(glow.blendMode, 'screen');
    noteUnsupported(nonStraightContour(glow.contour) && 'contour', glow.noise && 'noise', glow.jitter && 'jitter', glow.choke && 'spread', glow.range !== undefined && 'range');
    push('outer-glow', glow.enabled !== false, {
      color: color(glow.color, '#ffd24d'),
      opacity: opacityOf(glow.opacity),
      size: px(glow.size, 16, STYLE_PARAM_BOUNDS.size),
    });
  }

  // --- above the layer, in paint order ------------------------------------------------------
  for (const gradient of effects.gradientOverlay ?? []) {
    if (!psdEffectIsPresent(gradient)) continue;
    noteBlendMode(gradient.blendMode, 'normal');
    const solid = gradient.gradient && gradient.gradient.type === 'solid' ? gradient.gradient : null;
    const stops = solid?.colorStops ?? [];
    noteUnsupported(
      !solid && 'noise gradient',
      stops.length > 2 && 'gradient stops beyond the first and last',
      gradient.type && gradient.type !== 'linear' && 'non-linear gradient style',
      gradient.reverse && 'gradient reverse',
      gradient.scale !== undefined && 'gradient scale',
      gradient.dither && 'gradient dither',
    );
    push('gradient-overlay', gradient.enabled !== false, {
      color1: color(stops[0]?.color, '#ff5e7a'),
      color2: color(stops[stops.length - 1]?.color, '#5b8cff'),
      angle: psdGradientAngleToEditor(typeof gradient.angle === 'number' ? gradient.angle : 90),
      opacity: opacityOf(gradient.opacity),
    });
  }

  for (const fill of effects.solidFill ?? []) {
    if (!psdEffectIsPresent(fill)) continue;
    noteBlendMode(fill.blendMode, 'normal');
    push('color-overlay', fill.enabled !== false, {
      color: color(fill.color, '#3b82f6'),
      opacity: opacityOf(fill.opacity),
    });
  }

  if (psdEffectIsPresent(effects.innerGlow)) {
    const glow = effects.innerGlow!;
    noteBlendMode(glow.blendMode, 'screen');
    noteUnsupported(nonStraightContour(glow.contour) && 'contour', glow.noise && 'noise', glow.technique && 'technique', glow.source && 'glow source');
    push('inner-glow', glow.enabled !== false, {
      color: color(glow.color, '#ffe7a0'),
      opacity: opacityOf(glow.opacity),
      size: px(glow.size, 14, STYLE_PARAM_BOUNDS.size),
    });
  }

  for (const shadow of effects.innerShadow ?? []) {
    if (!psdEffectIsPresent(shadow)) continue;
    noteBlendMode(shadow.blendMode, 'multiply');
    noteUnsupported(nonStraightContour(shadow.contour) && 'contour', shadow.choke && 'choke');
    push('inner-shadow', shadow.enabled !== false, {
      color: color(shadow.color, '#000000'),
      opacity: opacityOf(shadow.opacity),
      distance: px(shadow.distance, 8, STYLE_PARAM_BOUNDS.distance),
      angle: psdShadowAngleToEditor(typeof shadow.angle === 'number' ? shadow.angle : 120),
      size: px(shadow.size, 6, STYLE_PARAM_BOUNDS.size),
    });
  }

  for (const stroke of effects.stroke ?? []) {
    if (!psdEffectIsPresent(stroke)) continue;
    noteBlendMode(stroke.blendMode, 'normal');
    noteUnsupported(stroke.fillType && stroke.fillType !== 'color' && `${stroke.fillType} stroke fill`);
    push('stroke', stroke.enabled !== false, {
      color: color(stroke.color, '#ffffff'),
      opacity: opacityOf(stroke.opacity),
      width: px(stroke.size, 3, STYLE_PARAM_BOUNDS.strokeWidth),
      placement: stroke.position === 'inside' || stroke.position === 'center' ? stroke.position : 'outside',
    });
  }

  if (psdEffectIsPresent(effects.bevel)) {
    const bevel = effects.bevel!;
    noteBlendMode(bevel.highlightBlendMode, 'screen');
    noteBlendMode(bevel.shadowBlendMode, 'multiply');
    noteUnsupported(
      nonStraightContour(bevel.contour) && 'contour',
      bevel.soften && 'soften',
      bevel.altitude !== undefined && 'altitude',
      bevel.technique && 'technique',
      bevel.direction && 'bevel direction',
      bevel.style && bevel.style !== 'inner bevel' && 'bevel style',
      bevel.useTexture && 'texture',
    );
    // Photoshop's `strength` is a 0..1 fraction after ag-psd's percent parse, where 100% is the
    // neutral amount; the app's `depth` is a unitless gain that saturates past ~1.
    const strength = typeof bevel.strength === 'number' && Number.isFinite(bevel.strength) ? bevel.strength : 1;
    push('bevel-emboss', bevel.enabled !== false, {
      highlightColor: color(bevel.highlightColor, '#ffffff'),
      shadowColor: color(bevel.shadowColor, '#000000'),
      angle: psdBevelAngleToEditor(typeof bevel.angle === 'number' ? bevel.angle : 120),
      size: px(bevel.size, 8, STYLE_PARAM_BOUNDS.bevelSize),
      depth: clampStyleParam(strength, STYLE_PARAM_BOUNDS.depth),
      opacity: opacityOf(bevel.highlightOpacity),
    });
  }

  reportEffectImportLosses(effects, state, styles.length, context.warnings, layer);
  return styles;
}

/** One warning per distinct loss. `addWarning` dedupes on (code, layer), so counts go in the text. */
function reportEffectImportLosses(
  effects: NonNullable<PsdLayer['effects']>,
  state: EffectImportState,
  imported: number,
  warnings: PhotoshopWarning[],
  layer: Pick<Layer, 'id' | 'name'>,
): void {
  const loses = effectsLoss(effects, state.clamped || state.colorRefused || state.unitsRefused || imported >= MAX_IMPORTED_STYLES_PER_LAYER);
  const warned = warnings.length;

  if (psdEffectIsPresent(effects.satin)) {
    addWarning(warnings, 'effect-satin-not-imported', `Satin on "${layer.name}" has no counterpart and was dropped.`, 'lossy', layer, loses);
  }

  if (psdEffectIsPresent(effects.patternOverlay)) {
    addWarning(warnings, 'effect-pattern-overlay-not-imported', `Pattern Overlay on "${layer.name}" has no counterpart and was dropped; PSD pattern data is not decodable here.`, 'lossy', layer, loses);
  }

  if (state.blendModeDropped) {
    addWarning(warnings, 'effect-blend-mode-not-imported', `One or more effects on "${layer.name}" use a non-default blend mode. Layer styles composite with their fixed operator, so the result can differ.`, 'lossy', layer, loses);
  }

  if (state.colorRefused) {
    addWarning(warnings, 'effect-color-space-not-imported', `An effect color on "${layer.name}" is CMYK, HSB, Lab, or Grayscale. Those carry ambiguous ranges in the PSD, so the style's default color was kept rather than guessing.`, 'lossy', layer, loses);
  }

  if (state.unitsRefused) {
    addWarning(warnings, 'effect-units-not-imported', `An effect measurement on "${layer.name}" is not a length this importer can resolve, so the style default was used.`, 'lossy', layer, loses);
  }

  if (state.clamped) {
    addWarning(warnings, 'effect-measurement-clamped', `An effect measurement on "${layer.name}" exceeded the editable range for that control and was clamped.`, 'lossy', layer, loses);
  }

  if (state.unsupportedParams.size > 0) {
    const names = [...state.unsupportedParams].sort().join(', ');
    addWarning(warnings, 'effect-parameters-not-imported', `Effects on "${layer.name}" use parameters with no counterpart (${names}); the rest of each effect was imported.`, 'lossy', layer, loses);
  }

  if (imported >= MAX_IMPORTED_STYLES_PER_LAYER) {
    addWarning(warnings, 'effect-count-truncated', `"${layer.name}" carries more than ${countNoun(MAX_IMPORTED_STYLES_PER_LAYER, 'effect')}; the rest were dropped.`, 'lossy', layer, loses);
  }

  // Nothing above says it for a color in Multiply or Screen, a glow made of a gradient, or a gradient's ends.
  if (loses && warnings.length === warned) {
    addWarning(warnings, 'effect-parameters-not-imported', `Effects on "${layer.name}" look different here than in Photoshop.`, 'lossy', layer, loses);
  }
}

/**
 * ---------------------------------------------------------------------------
 * IMP50 — this app's layer styles → Photoshop layer effects.
 *
 * The inverse of IMP49. Two of the three angle conversions are self-inverse (`180 - a` and `-a`)
 * and the third is the identity, so the same functions serve both directions; they are re-exported
 * under export-side names purely so a reader at the call site is not left wondering.
 *
 * What this export reproduces is **what this renderer drew**, not what Photoshop would customarily
 * author. The clearest case is blend mode: Photoshop's convention is Multiply for a drop shadow,
 * but `LayerStyleRenderer` composites shadows, glows, and overlays with plain src-over. Writing
 * Multiply would make the file look different in Photoshop than it looked here, so Normal is
 * written and the divergence from Photoshop's convention is reported instead.
 * ---------------------------------------------------------------------------
 */

/** `180 - a` is its own inverse. */
export function editorShadowAngleToPsd(angle: number): number {
  return psdShadowAngleToEditor(angle);
}

/** `-a` is its own inverse. */
export function editorBevelAngleToPsd(angle: number): number {
  return psdBevelAngleToEditor(angle);
}

/** The gradient convention already matches Photoshop's, so this is the identity both ways. */
export function editorGradientAngleToPsd(angle: number): number {
  return psdGradientAngleToEditor(angle);
}

function styleNumber(params: LayerStyle['params'], key: string, fallback: number): number {
  const value = params[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function styleHexToPsdColor(params: LayerStyle['params'], key: string, fallback: string): PsdColor {
  const raw = typeof params[key] === 'string' ? String(params[key]).trim() : fallback;
  const match = /^#?([0-9a-f]{6})$/i.exec(raw);
  const value = parseInt(match ? match[1] : fallback.slice(1), 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

/** `unitsValue` THROWS on a bare number, so every measurement must be built as an object. */
function pixelsValue(value: number): UnitsValue {
  return { units: 'Pixels', value };
}

function styleOpacity(params: LayerStyle['params']): number {
  // ag-psd's `unitsPercent` multiplies by 100 on the way out, exactly as its parse divides on the
  // way in, so this stays the 0..1 fraction the model already holds.
  return clampNumber(styleNumber(params, 'opacity', 1), 0, 1);
}

/**
 * Builds the `effects` payload for one layer, or undefined when it carries no enabled styles.
 *
 * Photoshop keeps outer glow, inner glow, and bevel as single slots while allowing several drop
 * shadows, inner shadows, colour overlays, gradient overlays, and strokes. This model allows
 * several of everything, so the single-slot kinds keep their first instance and report the rest.
 */
function exportLayerEffects(
  layer: Layer,
  warnings: PhotoshopWarning[],
): PsdLayer['effects'] | undefined {
  const styles = (layer.styles ?? []).filter((style) => style.enabled);

  if (styles.length === 0) {
    return undefined;
  }

  const effects: NonNullable<PsdLayer['effects']> = { disabled: false, scale: 1 };
  const dropShadow: NonNullable<PsdLayer['effects']>['dropShadow'] = [];
  const innerShadow: NonNullable<PsdLayer['effects']>['innerShadow'] = [];
  const solidFill: NonNullable<PsdLayer['effects']>['solidFill'] = [];
  const gradientOverlay: NonNullable<PsdLayer['effects']>['gradientOverlay'] = [];
  const stroke: NonNullable<PsdLayer['effects']>['stroke'] = [];
  const droppedSingletons = new Set<string>();
  let nonDefaultBlendMode = false;

  for (const style of styles) {
    const params = style.params;

    switch (style.type) {
      case 'drop-shadow':
        dropShadow.push({
          angle: editorShadowAngleToPsd(styleNumber(params, 'angle', 135)),
          blendMode: 'normal',
          color: styleHexToPsdColor(params, 'color', '#000000'),
          distance: pixelsValue(styleNumber(params, 'distance', 8)),
          enabled: true,
          opacity: styleOpacity(params),
          present: true,
          size: pixelsValue(styleNumber(params, 'size', 8)),
          useGlobalLight: false,
        });
        // Photoshop's own default for a drop shadow is Multiply; this renderer composites src-over.
        nonDefaultBlendMode = true;
        break;

      case 'inner-shadow':
        innerShadow.push({
          angle: editorShadowAngleToPsd(styleNumber(params, 'angle', 135)),
          blendMode: 'normal',
          color: styleHexToPsdColor(params, 'color', '#000000'),
          distance: pixelsValue(styleNumber(params, 'distance', 8)),
          enabled: true,
          opacity: styleOpacity(params),
          present: true,
          size: pixelsValue(styleNumber(params, 'size', 6)),
          useGlobalLight: false,
        });
        nonDefaultBlendMode = true;
        break;

      case 'outer-glow':
        if (effects.outerGlow) {
          droppedSingletons.add('Outer Glow');
          break;
        }

        effects.outerGlow = {
          blendMode: 'normal',
          color: styleHexToPsdColor(params, 'color', '#ffd24d'),
          enabled: true,
          opacity: styleOpacity(params),
          present: true,
          size: pixelsValue(styleNumber(params, 'size', 16)),
        };
        nonDefaultBlendMode = true;
        break;

      case 'inner-glow':
        if (effects.innerGlow) {
          droppedSingletons.add('Inner Glow');
          break;
        }

        effects.innerGlow = {
          blendMode: 'normal',
          color: styleHexToPsdColor(params, 'color', '#ffe7a0'),
          enabled: true,
          opacity: styleOpacity(params),
          present: true,
          size: pixelsValue(styleNumber(params, 'size', 14)),
        };
        nonDefaultBlendMode = true;
        break;

      case 'bevel-emboss':
        if (effects.bevel) {
          droppedSingletons.add('Bevel & Emboss');
          break;
        }

        effects.bevel = {
          angle: editorBevelAngleToPsd(styleNumber(params, 'angle', 135)),
          enabled: true,
          // These two DO match what the renderer does, so they are written as-is.
          highlightBlendMode: 'screen',
          highlightColor: styleHexToPsdColor(params, 'highlightColor', '#ffffff'),
          highlightOpacity: styleOpacity(params),
          present: true,
          shadowBlendMode: 'multiply',
          shadowColor: styleHexToPsdColor(params, 'shadowColor', '#000000'),
          shadowOpacity: styleOpacity(params),
          size: pixelsValue(styleNumber(params, 'size', 8)),
          strength: clampNumber(styleNumber(params, 'depth', 1), 0, 10),
          style: 'inner bevel',
          useGlobalLight: false,
        };
        break;

      case 'stroke': {
        const placement = params.placement;
        stroke.push({
          blendMode: 'normal',
          color: styleHexToPsdColor(params, 'color', '#ffffff'),
          enabled: true,
          fillType: 'color',
          opacity: styleOpacity(params),
          position: placement === 'inside' || placement === 'center' ? placement : 'outside',
          present: true,
          size: pixelsValue(styleNumber(params, 'width', 3)),
        });
        break;
      }

      case 'color-overlay':
        solidFill.push({
          blendMode: 'normal',
          color: styleHexToPsdColor(params, 'color', '#3b82f6'),
          enabled: true,
          opacity: styleOpacity(params),
          present: true,
        });
        break;

      case 'gradient-overlay':
        gradientOverlay.push({
          angle: editorGradientAngleToPsd(styleNumber(params, 'angle', 90)),
          blendMode: 'normal',
          enabled: true,
          gradient: {
            // Stop positions are 0..1 FRACTIONS and midpoints are 0..1, not the 0..4096 and 0..100
            // that appear in the PSD bytes: ag-psd scales them on the way out
            // (`Lctn: round(location * 4096)`, `Mdpn: round(midpoint * 100)`) and divides by the
            // same factors on the way back in. Passing the already-scaled numbers writes a stop
            // 4096x past the end of the ramp, which Photoshop renders as a flat first colour — and
            // a write/read round trip cannot see it, because the two scalings cancel.
            colorStops: [
              { color: styleHexToPsdColor(params, 'color1', '#ff5e7a'), location: 0, midpoint: 0.5 },
              { color: styleHexToPsdColor(params, 'color2', '#5b8cff'), location: 1, midpoint: 0.5 },
            ],
            name: 'Gradient',
            opacityStops: [
              { location: 0, midpoint: 0.5, opacity: 1 },
              { location: 1, midpoint: 0.5, opacity: 1 },
            ],
            type: 'solid',
          },
          opacity: styleOpacity(params),
          present: true,
          type: 'linear',
        });
        break;

      default:
        break;
    }
  }

  if (dropShadow.length > 0) effects.dropShadow = dropShadow;
  if (innerShadow.length > 0) effects.innerShadow = innerShadow;
  if (solidFill.length > 0) effects.solidFill = solidFill;
  if (gradientOverlay.length > 0) effects.gradientOverlay = gradientOverlay;
  if (stroke.length > 0) effects.stroke = stroke;

  if (droppedSingletons.size > 0) {
    const names = [...droppedSingletons].sort().join(', ');
    addWarning(
      warnings,
      'layer-style-singleton-dropped',
      `"${layer.name}" carries more than one ${names}. Photoshop keeps a single slot for those, so only the first was written.`,
      'lossy',
      layer,
    );
  }

  if (nonDefaultBlendMode) {
    addWarning(
      warnings,
      'layer-style-blend-mode-normalized',
      `Layer styles on "${layer.name}" were written with a Normal blend mode, which is how this editor composites them. Photoshop's own defaults are Multiply for shadows and Screen for glows, so the effect can look different there.`,
      'lossy',
      layer,
    );
  }

  // A disabled style is not written at all: Photoshop would show an unchecked effect, but this
  // model's disabled styles are frequently just scratch state rather than intent.
  if (styles.length !== (layer.styles ?? []).length) {
    addWarning(
      warnings,
      'disabled-layer-styles-not-exported',
      `Disabled layer styles on "${layer.name}" were omitted.`,
      'lossy',
      layer,
    );
  }

  return effects;
}

// ── 7. Layer Metadata and Hierarchy ───────────────────────────────────────────

function mixAsPhotoshop(layer: Layer, { loss, mode }: { mode: BlendMode; loss?: MixingLoss }, warnings: PhotoshopWarning[]): void {
  layer.blendMode = mode;
  if (loss) addWarning(warnings, loss.code, loss.message, 'lossy', layer, loss.loses);
}

function noteUnsupportedLayerMetadata(
  source: PsdLayer,
  warnings: PhotoshopWarning[],
  layer: Pick<Layer, 'id' | 'name'>,
  group: boolean,
): void {
  if (source.fillOpacity !== undefined && source.fillOpacity !== 1) {
    addWarning(warnings, 'fill-opacity-not-imported', photoshopAdjustmentImportCopy.fillDiscarded(source.fillOpacity), 'lossy', layer, 'look');
  }

  if (source.effects && group) {
    // `Compositor.hasActiveStyles` requires `layer.type === 'raster'`, so styles attached to a group
    // would inspect and save correctly while rendering nothing at all. Refusing them loudly beats
    // producing a document that silently disagrees with the PSD composite.
    addWarning(warnings, 'group-layer-effects-not-imported', `Photoshop effects on the group "${layer.name}" were not imported; layer styles render on raster layers only.`, 'lossy', layer, effectsLoss(source.effects, true));
  }

  if (source.knockout) {
    addWarning(warnings, 'knockout-not-imported', 'Photoshop knockout blending is not represented.', 'lossy', layer, 'look');
  }

  if (source.blendInteriorElements || source.blendClippendElements === false) {
    addWarning(warnings, 'advanced-blending-not-imported', 'Photoshop advanced blending options are not represented.', 'lossy', layer, 'look');
  }

  if (group && source.artboard) {
    addWarning(warnings, 'artboard-group-imported', 'A Photoshop artboard was imported as a regular group.', 'lossy', layer, 'look');
  }
}

function importBlendMode(
  value: PsdBlendMode | undefined,
  group: boolean,
  warnings: PhotoshopWarning[],
  layer: Pick<Layer, 'id' | 'name'>,
): BlendMode {
  const source = value ?? (group ? 'pass through' : 'normal');
  const mapped = PSD_TO_EDITOR_BLEND.get(source);

  if (mapped) {
    if (!group && mapped === 'pass-through') {
      addWarning(warnings, 'invalid-pass-through-layer', 'Pass-through is only supported on groups; the raster layer was imported as Normal.', 'lossy', layer);
      return 'normal';
    }

    return mapped;
  }

  if (source === 'darker color') {
    addWarning(warnings, 'darker-color-approximated', 'Photoshop Darker Color was approximated with Darken.', 'lossy', layer, 'look');
    return 'darken';
  }

  if (source === 'lighter color') {
    addWarning(warnings, 'lighter-color-approximated', 'Photoshop Lighter Color was approximated with Lighten.', 'lossy', layer, 'look');
    return 'lighten';
  }

  addWarning(warnings, 'unsupported-blend-mode', `Photoshop blend mode "${source}" was imported as Normal.`, 'lossy', layer, 'look');
  return 'normal';
}

function exportBlendMode(layer: Layer, warnings: PhotoshopWarning[]): PsdBlendMode {
  const direct = EDITOR_TO_PSD_BLEND.get(layer.blendMode);

  if (direct) {
    return direct;
  }

  if (layer.blendMode.startsWith('legacy-')) {
    const modern = layer.blendMode.slice('legacy-'.length) as BlendMode;
    const mapped = EDITOR_TO_PSD_BLEND.get(modern);

    if (mapped && isPhotoshopMixing(layer.blendMode)) return mapped;
    if (mapped) {
      addWarning(warnings, 'legacy-blend-family-approximated', `Legacy blend mode "${layer.blendMode}" was exported as Photoshop ${mapped}.`, 'lossy', layer);
      return mapped;
    }
  }

  if (layer.blendMode === 'luminance') {
    addWarning(warnings, 'luminance-blend-approximated', 'Linear Luminance was exported as Photoshop Luminosity.', 'lossy', layer);
    return 'luminosity';
  }

  addWarning(warnings, 'unsupported-blend-mode-exported-normal', `Blend mode "${layer.blendMode}" has no faithful PSD equivalent and was exported as Normal.`, 'lossy', layer);
  return 'normal';
}

function buildExportHierarchy(layers: readonly Layer[], warnings: PhotoshopWarning[]): Map<string | null, Layer[]> {
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  const children = new Map<string | null, Layer[]>([[null, []]]);

  for (const layer of layers) {
    let parentId = layer.parentId;

    if (parentId) {
      const parent = byId.get(parentId);
      const seen = new Set<string>([layer.id]);
      let cursor: Layer | undefined = parent;
      let valid = Boolean(parent && parent.type === 'group');

      while (valid && cursor?.parentId) {
        if (seen.has(cursor.id)) {
          valid = false;
          break;
        }

        seen.add(cursor.id);
        cursor = byId.get(cursor.parentId);
        valid = Boolean(cursor && cursor.type === 'group');
      }

      if (!valid) {
        addWarning(warnings, 'invalid-parent-exported-at-root', `Layer "${layer.name}" has a missing, non-group, or cyclic parent and was exported at the root.`, 'lossy', layer);
        parentId = null;
      }
    }

    const siblings = children.get(parentId) ?? [];
    siblings.push(layer);
    children.set(parentId, siblings);
  }

  return children;
}

function exportSiblings(parentId: string | null, context: ExportContext): PsdLayer[] {
  const siblings = context.childrenByParent.get(parentId) ?? [];
  const output: PsdLayer[] = [];

  for (let index = 0; index < siblings.length; index += 1) {
    const layer = siblings[index];

    if (!layer) {
      continue;
    }

    if (layer.type === 'adjustment') {
      addWarning(context.warnings, 'adjustment-layer-not-exported', `Adjustment layer "${layer.name}" is not representable in the common PSD subset and was omitted.`, 'lossy', layer);
      continue;
    }

    const blendingRanges = exportBlendingRanges(layer);
    // Groups never render styles here (`Compositor.hasActiveStyles` requires a raster layer), so
    // exporting them would invent an appearance the document never had.
    const layerEffects = layer.type === 'raster' ? exportLayerEffects(layer, context.warnings) : undefined;
    const common: PsdLayer = {
      blendMode: exportBlendMode(layer, context.warnings),
      ...(blendingRanges ? { blendingRanges } : {}),
      ...(layerEffects ? { effects: layerEffects } : {}),
      clipping: layer.clipToBelow,
      hidden: !layer.visible,
      id: context.numericIdByLayerId.get(layer.id),
      layerColor: exportLayerColor(layer.colorLabel),
      name: safeLayerName(layer.name, index + 1),
      opacity: clamp01(layer.opacity),
      // The editor lock is all-or-nothing, so every Photoshop lock bit is set; a partial set would
      // reopen as a lossy "partial lock".
      protected: layer.locked ? { composite: true, position: true, transparency: true } : layer.transparencyLocked ? { transparency: true } : undefined,
      transparencyProtected: layer.locked || layer.transparencyLocked === true,
    };

    if (layer.type === 'group') {
      // Only the raster path below writes `mask`; group masks and group effects never reach the file.
      if (layer.hasMask) {
        addWarning(context.warnings, 'group-mask-not-exported', 'Group masks are not written to the PSD; the group exports unmasked.', 'lossy', layer);
      }

      if (layer.effects.some((effect) => effect.enabled)) {
        addWarning(context.warnings, 'adjustments-not-exported', 'Non-destructive editor effects are not written as Photoshop adjustments.', 'lossy', layer);
      }

      output.push({
        ...common,
        children: exportSiblings(layer.id, context),
        opened: !layer.collapsed,
      });
      context.exportedLayerIds.add(layer.id);
      continue;
    }

    const shown = context.drawLayer ? drawShownPhotoshopLayer(context.document, layer, context.drawLayer) : null;
    // What is written: the layer as drawn, or as it is stored.
    const written = shown?.layer ?? layer;
    const sourceSize = layerSourceSize(written);
    const pixels = shown ? shown.pixels : context.readLayerPixels(layer);

    if (!pixels) {
      throw new Error(`Unable to read pixels for PSD layer "${layer.name}".`);
    }

    const imageData = exportPixelData(pixels, sourceSize.w, sourceSize.h, `PSD layer "${layer.name}"`);
    const left = exportedCoordinate(written.offset.x, 'left', context.warnings, layer);
    const top = exportedCoordinate(written.offset.y, 'top', context.warnings, layer);
    const exported: PsdLayer = { ...common, imageData, left, top };

    const mixing = isPhotoshopMixing(layer.blendMode) ? null : photoshopMixing(layer.blendMode, layer.opacity, pixels, null);
    if (mixing && (mixing.loss || mixing.mode !== layer.blendMode)) {
      addWarning(context.warnings, 'layer-mixed-otherwise', photoshopExportCopy.mixedOtherwise, 'lossy', layer);
    }

    if (shown) {
      addWarning(context.warnings, 'layer-drawn-as-shown', photoshopExportCopy.drawnAsShown, 'lossy', layer);
    }

    if (isSmartObjectLayer(layer)) {
      addWarning(context.warnings, 'smart-object-rasterized-on-export', photoshopExportCopy.smartObjectRasterized, 'lossy', layer);
    }

    if (layer.hasMask) {
      const maskPixels = (shown ? shown.mask : context.readMaskPixels?.(layer)) ?? null;

      if (maskPixels) {
        const maskData = exportPixelData(maskPixels, maskPixels.width, maskPixels.height, `PSD mask "${layer.name}"`);
        exported.mask = {
          defaultColor: 255,
          disabled: !layer.maskEnabled,
          fromVectorData: false,
          imageData: maskData,
          left,
          positionRelativeToLayer: false,
          top,
        };
        if (hasNonDefaultMaskProperties(written.maskProperties)) {
          addWarning(
            context.warnings,
            'mask-properties-not-exported',
            'Mask invert, feather, density, and offset settings are not saved to PSD; the mask was exported with its raw pixels at the layer position.',
            'lossy',
            layer,
          );
        }
      } else {
        addWarning(context.warnings, 'mask-pixels-not-exported', 'The layer declares a mask, but no readable mask pixels were supplied; the mask was omitted.', 'lossy', layer);
      }
    }

    if (layer.text) {
      const editableText = shown ? null : exportPhotoshopPointText(layer);
      if (editableText) {
        exported.text = editableText;
        addWarning(context.warnings, 'text-layout-approximated-on-export', 'Plain point text is editable in the PSD and retains its raster preview; font substitution or text redraw in another application may change its layout.', 'lossy', layer);
      } else {
        addWarning(context.warnings, 'text-rasterized-on-export', 'This text uses unsupported typography, layout, or transforms, or its ink is clipped or too close to its source edge; only its raster source is exported and editable PSD text metadata is omitted.', 'lossy', layer);
      }
    }

    if (layer.vector) {
      addWarning(context.warnings, 'vector-rasterized-on-export', 'Editable editor vector shapes are exported only through their raster source; PSD path metadata is intentionally omitted.', 'lossy', layer);
    }

    if (written.effects.some((effect) => effect.enabled)) {
      addWarning(context.warnings, 'adjustments-not-exported', 'Non-destructive editor effects are not written as Photoshop adjustments.', 'lossy', layer);
    }


    if (
      Math.abs(written.rotation) > 1e-6
      || Math.abs(written.size.w - sourceSize.w) > 1e-6
      || Math.abs(written.size.h - sourceSize.h) > 1e-6
    ) {
      addWarning(context.warnings, 'display-transform-not-exported', 'Non-destructive scale or rotation has no common raster-layer PSD representation; source pixels and position were exported without that transform.', 'lossy', layer);
    }

    if (written.quad) {
      addWarning(context.warnings, 'perspective-not-exported', 'A non-destructive perspective transform has no raster-layer PSD representation; the flattened composite stays correct but the warp is no longer editable.', 'lossy', layer);
    }

    for (const extra of photoshopLayerExtraLossWarnings(layer)) {
      addWarning(context.warnings, extra.code, extra.message, extra.severity, layer);
    }

    output.push(exported);
    context.exportedLayerIds.add(layer.id);
  }

  return output;
}

// ── 8. Pixel and Document Metadata ────────────────────────────────────────────

function exportPixelData(
  pixels: ReadbackPixels,
  expectedWidth: number,
  expectedHeight: number,
  label: string,
): PsdPixelData {
  const width = validateProjectDimension(pixels.width, `${label} width`);
  const height = validateProjectDimension(pixels.height, `${label} height`);

  if (width !== expectedWidth || height !== expectedHeight) {
    throw new Error(`${label} is ${dimensionText(width, height, '')}, expected ${dimensionText(expectedWidth, expectedHeight, '')}.`);
  }

  const expectedBytes = checkedRgba8BufferByteLength(width, height, label);

  if (pixels.data.byteLength !== expectedBytes) {
    throw new Error(`${label} pixel buffer size does not match its dimensions.`);
  }

  return { data: pixels.data, height, width };
}

function activeImportedLayerId(psd: Psd, layers: readonly Layer[], idMap: Map<number, string>): string | null {
  const survivingLayerIds = new Set(layers.map((layer) => layer.id));
  for (const id of psd.imageResources?.layerSelectionIds ?? []) {
    const mapped = idMap.get(id);

    if (mapped && survivingLayerIds.has(mapped)) {
      return mapped;
    }
  }

  return [...layers].reverse().find((layer) => layer.type === 'raster')?.id
    ?? layers[layers.length - 1]?.id
    ?? null;
}

function readResolution(psd: Psd, warnings: PhotoshopWarning[]): number {
  const info = psd.imageResources?.resolutionInfo;

  if (!info) {
    return 72;
  }

  const horizontal = resolutionToPpi(info.horizontalResolution, info.horizontalResolutionUnit);
  const vertical = resolutionToPpi(info.verticalResolution, info.verticalResolutionUnit);

  if (!Number.isFinite(horizontal) || horizontal <= 0 || !Number.isFinite(vertical) || vertical <= 0) {
    addWarning(warnings, 'invalid-resolution', 'Invalid PSD resolution metadata was replaced with 72 ppi.', 'compatibility');
    return 72;
  }

  if (Math.abs(horizontal - vertical) > 0.01) {
    addWarning(warnings, 'non-square-resolution', `PSD uses ${dimensionText(formatNumber(horizontal), formatNumber(vertical), '')} ppi; the editor uses ${formatNumber(horizontal)} ppi for both axes.`, 'lossy');
  }

  return clampNumber(horizontal, 1, 12000);
}

function readGuides(psd: Psd, width: number, height: number, warnings: PhotoshopWarning[]): Guide[] {
  const info = psd.imageResources?.gridAndGuidesInformation;
  const output: Guide[] = [];

  for (const [index, guide] of (info?.guides ?? []).entries()) {
    const max = guide.direction === 'vertical' ? width : height;

    if (!Number.isFinite(guide.location) || guide.location < 0 || guide.location > max) {
      addWarning(warnings, 'guide-outside-canvas', `PSD guide ${index.toString()} is outside the canvas and was omitted.`, 'compatibility');
      continue;
    }

    output.push({ id: `psd-guide-${(index + 1).toString()}`, orientation: guide.direction, position: guide.location });
  }

  if (info?.grid) {
    addWarning(warnings, 'grid-settings-not-imported', 'Photoshop grid spacing is not represented by the document model.', 'lossy');
  }

  return output;
}

function importedLayerBounds(
  source: PsdLayer,
  warnings: PhotoshopWarning[],
  layer: Pick<Layer, 'id' | 'name'>,
): { height: number; width: number } {
  const left = importedCoordinate(source.left, 0, 'left', warnings, layer);
  const top = importedCoordinate(source.top, 0, 'top', warnings, layer);
  const right = importedCoordinate(source.right, left, 'right', warnings, layer);
  const bottom = importedCoordinate(source.bottom, top, 'bottom', warnings, layer);
  const width = right > left ? right - left : 1;
  const height = bottom > top ? bottom - top : 1;
  return { height: Math.max(1, Math.round(height)), width: Math.max(1, Math.round(width)) };
}

/** Photoshop's Lock Transparent Pixels alone, which a pixel layer here has too. */
const locksOnlyTransparency = (source: PsdLayer): boolean => !source.children
  && (source.transparencyProtected === true || source.protected?.transparency === true)
  && source.protected?.composite !== true && source.protected?.position !== true;

function importLocked(
  source: PsdLayer,
  warnings: PhotoshopWarning[],
  layer: Pick<Layer, 'id' | 'name'>,
): boolean {
  const states = [
    source.transparencyProtected === true,
    source.protected?.transparency === true,
    source.protected?.composite === true,
    source.protected?.position === true,
  ];
  if (locksOnlyTransparency(source)) return false;
  const locked = states.some(Boolean);

  if (locked && !states.every(Boolean)) {
    addWarning(warnings, 'partial-lock-collapsed', 'Granular Photoshop lock states were collapsed into the editor all-or-nothing layer lock.', 'lossy', layer);
  }

  return locked;
}

function clampOpacity(
  value: number | undefined,
  warnings: PhotoshopWarning[],
  layer: Pick<Layer, 'id' | 'name'>,
): number {
  if (value === undefined) {
    return 1;
  }

  if (!Number.isFinite(value)) {
    addWarning(warnings, 'invalid-opacity', 'Invalid PSD opacity was replaced with 100%.', 'compatibility', layer);
    return 1;
  }

  const clamped = clamp01(value);

  if (clamped !== value) {
    addWarning(warnings, 'opacity-clamped', 'Out-of-range PSD opacity was clamped to 0-100%.', 'compatibility', layer);
  }

  return clamped;
}

function importedCoordinate(
  value: number | undefined,
  fallback: number,
  label: string,
  warnings: PhotoshopWarning[],
  layer: Pick<Layer, 'id' | 'name'>,
): number {
  if (value === undefined) {
    return fallback;
  }

  if (!Number.isFinite(value)) {
    addWarning(warnings, 'invalid-layer-coordinate', `Invalid PSD ${label} coordinate was replaced with ${fallback.toString()}.`, 'compatibility', layer);
    return fallback;
  }

  const rounded = Math.round(value);
  const bounded = clampNumber(rounded, -MAX_LAYER_COORDINATE, MAX_LAYER_COORDINATE);

  if (bounded !== rounded) {
    addWarning(warnings, 'layer-coordinate-clamped', `PSD ${label} coordinate was clamped to the safe layer range.`, 'compatibility', layer);
  }

  return bounded;
}

function exportedCoordinate(
  value: number,
  label: string,
  warnings: PhotoshopWarning[],
  layer: Pick<Layer, 'id' | 'name'>,
): number {
  if (!Number.isFinite(value)) {
    addWarning(warnings, 'invalid-layer-coordinate-exported-zero', `Invalid ${label} coordinate was exported as 0.`, 'lossy', layer);
    return 0;
  }

  const rounded = Math.round(value);

  if (rounded !== value) {
    addWarning(warnings, 'fractional-position-rounded', `Fractional ${label} position was rounded to ${rounded.toString()}px for PSD.`, 'lossy', layer);
  }

  return clampNumber(rounded, -MAX_LAYER_COORDINATE, MAX_LAYER_COORDINATE);
}

// ── 9. Value Sanitizers and Warnings ──────────────────────────────────────────

function importLayerColor(value: PsdLayer['layerColor']): LayerColorLabel {
  return value === 'violet' ? 'purple' : value ?? 'none';
}

function exportLayerColor(value: LayerColorLabel): PsdLayer['layerColor'] {
  return value === 'purple' ? 'violet' : value;
}

function photoshopSpecialLayerKind(layer: PsdLayer): 'adjustment' | 'smart-object' | 'vector' | null {
  if (layer.adjustment) {
    return 'adjustment';
  }

  if (layer.placedLayer) {
    return 'smart-object';
  }

  if (layer.vectorMask || layer.vectorFill) {
    return 'vector';
  }

  return null;
}

function importTextAlignment(value: string | undefined): TextContent['align'] {
  if (value === 'right' || value === 'justify-right') {
    return 'right';
  }

  if (value === 'center' || value === 'justify-center') {
    return 'center';
  }

  return 'left';
}

function psdColorToHex(
  color: PsdColor | undefined,
  warnings: PhotoshopWarning[],
  layer: Pick<Layer, 'id' | 'name'>,
): string {
  if (!color) {
    return '#ffffff';
  }

  if ('r' in color) {
    return rgbHex(color.r, color.g, color.b);
  }

  if ('fr' in color) {
    return rgbHex(color.fr * 255, color.fg * 255, color.fb * 255);
  }

  // CMYK BEFORE grayscale: a CMYK colour also carries a `k`, so testing `'k' in color` first read
  // every CMYK text colour as a grey — silently, with no warning. And the two `k` axes are
  // INVERTED: grayscale `k` is a luminance (255 = white) while CMYK `k` is ink coverage
  // (255 = black), so plain black CMYK text imported as pure WHITE.
  //
  // The ranges are not guesswork here. ag-psd's text `decodeColor` produces exactly three shapes and
  // scales all of them to 0..255: grayscale `{k}`, RGB(A) `{r,g,b[,a]}`, and CMYK `{c,m,y,k}`. So the
  // ink fractions are known, and a naive profile-free conversion is a real answer rather than a
  // guess — it is still an approximation, because a faithful one needs an ICC transform and
  // `docs/adr/0017-color-managed-output.md` puts those out of scope.
  if ('c' in color) {
    const ink = (value: number) => 1 - clampNumber(value, 0, 255) / 255;
    const black = ink(color.k);
    addWarning(
      warnings,
      'text-color-approximated',
      'A CMYK text color was converted without an ICC profile, so it is approximate.',
      'lossy',
      layer,
    );
    return rgbHex(255 * ink(color.c) * black, 255 * ink(color.m) * black, 255 * ink(color.y) * black);
  }

  if ('k' in color) {
    return rgbHex(color.k, color.k, color.k);
  }

  // Unreachable from a real PSD — `decodeColor` throws on anything else — but a hand-built or
  // hostile parsed object can still land here, and white beats a wrong colour with no warning.
  addWarning(warnings, 'text-color-approximated', 'The Photoshop text color space is not directly representable and was replaced with white.', 'lossy', layer);
  return '#ffffff';
}

function rgbHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b]
    .map((value) => Math.round(clampNumber(value, 0, 255)).toString(16).padStart(2, '0'))
    .join('');
}

function maskChannelValue(data: PsdPixelData['data'], offset: number): number {
  const value = data[offset] ?? 0;

  if (data instanceof Uint16Array) {
    return value / 65535;
  }

  if (data instanceof Float32Array) {
    return clamp01(value);
  }

  return value / 255;
}

const freeDecodedBytes = (context: ImportContext): number => context.maxDecodedBytes - context.outputBytes - context.largestPixelBytes;

function reserveDecodedBytes(context: ImportContext, bytes: number, label: string): void {
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > freeDecodedBytes(context)) {
    throw decodedLimitError(context, label);
  }

  context.outputBytes += bytes;
}

/** For pixels that are let go before the next are unpacked. */
function reservePixelBytes(context: ImportContext, bytes: number, label: string): void {
  if (!Number.isSafeInteger(bytes) || bytes < 0 || context.outputBytes + bytes > context.maxDecodedBytes) {
    throw decodedLimitError(context, label);
  }

  context.largestPixelBytes = Math.max(context.largestPixelBytes, bytes);
}

/** Also bounds the work and the graphics memory a small file can ask for, now that its layers are not held side by side. */
const canUnpack = (context: ImportContext, bytes: number): boolean =>
  bytes <= context.maxDecodedBytes - context.outputBytes && context.unpackedBytes + bytes <= context.maxDecodedBytes * MAX_UNPACKED_SHARE;

function countUnpackedBytes(context: ImportContext, bytes: number, label: string): void {
  if (bytes > context.maxDecodedBytes) throw decodedLimitError(context, label);
  context.unpackedBytes += bytes;
  const most = context.maxDecodedBytes * MAX_UNPACKED_SHARE;
  if (context.unpackedBytes > most) throw new PhotoshopLimitError(`The layers of this PSD would exceed the ${byteSizeText(most)} limit for all of them together.`);
}

const decodedLimitError = (context: ImportContext, label: string): PhotoshopLimitError =>
  new PhotoshopLimitError(`${label} would exceed the ${byteSizeText(context.maxDecodedBytes)} decoded-memory limit.`);

function nextImportedId(context: ImportContext, kind: string): string {
  const id = `psd-${kind}-${context.nextLayerId.toString()}`;
  context.nextLayerId += 1;
  return id;
}

function safeLayerName(value: string | undefined, fallbackIndex: number): string {
  const cleaned = (value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 255);
  return cleaned || `Layer ${fallbackIndex.toString()}`;
}

function sanitizeBaseName(value: string): string {
  const lastSegment = value.replace(/\\/g, '/').split('/').pop() ?? '';
  const cleaned = lastSegment
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[^\p{L}\p{N}._ -]/gu, '_')
    .trim()
    .slice(0, 160);
  return cleaned || 'Untitled';
}

function safeFontName(value: string | undefined): string {
  const cleaned = (value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 160);
  return cleaned || 'Arial';
}

// A PSD states its family name verbatim, and the stored value is written
// straight into copied CSS, `<style>` rawtext, and inline `style=""` attributes
// by `textLayerCss`, `textLayerHtmlCss`, and `textLayerHtml` in `@/lib/text/textCss`.
// Only a strict CSS custom-ident may stay unquoted; everything else is quoted and
// escaped via `escapeCssString` (`\`, `"`, `<` -> `\3c `) so
// neither the CSS string nor an enclosing `<style>` tag can be closed early.
const CSS_CUSTOM_IDENT = /^[A-Za-z][A-Za-z0-9-]*$/;

function quoteFontFamily(value: string): string {
  if (CSS_CUSTOM_IDENT.test(value)) {
    return `${value}, sans-serif`;
  }

  return `"${escapeCssString(value)}", sans-serif`;
}

function readPsdBitDepth(source: PsdPixelData): number {
  return source.data instanceof Uint16Array ? 16 : source.data instanceof Float32Array ? 32 : 8;
}

function pixelBitDepth(source: PsdPixelData, _layer: PsdLayer): number {
  return readPsdBitDepth(source);
}

function finiteByte(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? clampNumber(Math.round(value), 0, 255) : fallback;
}

function finiteNumber(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function finitePositive(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function finiteDpi(value: number): number {
  return Number.isFinite(value) && value > 0 ? clampNumber(value, 1, 12000) : 72;
}

// Adobe ResolutionInfo (0x03ED) stores hRes/vRes in pixels per inch; the unit field is only a display preference.
function resolutionToPpi(value: number, _unit: 'PPI' | 'PPCM'): number {
  return value;
}

function positiveLimit(value: number | undefined, fallback: number, label: string): number {
  const limit = value ?? fallback;

  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new Error(`${label} must be a positive safe integer.`);
  }

  return limit;
}

function photoshopColorModeName(value: number): string {
  const names: Record<number, string> = {
    0: 'Bitmap',
    1: 'Grayscale',
    2: 'Indexed',
    3: 'RGB',
    4: 'CMYK',
    7: 'Multichannel',
    8: 'Duotone',
    9: 'Lab',
  };
  return names[value] ?? value.toString();
}

function addWarning(
  warnings: PhotoshopWarning[],
  code: string,
  message: string,
  severity: PhotoshopWarningSeverity,
  layer?: Pick<Layer, 'id' | 'name'>,
  loses?: ReadingLoss,
): void {
  if (warnings.some((warning) => warning.code === code && warning.layerId === layer?.id)) {
    return;
  }

  warnings.push({ code, layerId: layer?.id, layerName: layer?.name, loses, message, severity });
}

const exportSizeRefusals = new WeakSet<object>();

function exportSizeRefusal(what: string): Error {
  const refusal = new Error(`${what} No download was requested. Use a smaller canvas or fewer layers, then try again.`);
  exportSizeRefusals.add(refusal);
  return refusal;
}

/** True when `createPhotoshopDocument` refused a document for its size, with a message written for the person. */
export const isPhotoshopExportSizeRefusal = (error: unknown): error is Error => error instanceof Error && exportSizeRefusals.has(error);

function fidelityFromWarnings(warnings: readonly PhotoshopWarning[]): PhotoshopFidelity {
  return warnings.some((warning) => warning.severity === 'lossy') ? 'lossy' : 'full';
}

function psdFileTooLarge(bytes: number, limit: number): string {
  const [size, sizeLimit] = byteSizeAndLimit(bytes, limit);
  return `PSD file is ${size}, above the ${sizeLimit} import limit.`;
}

function clamp01(value: number): number {
  return clampNumber(value, 0, 1);
}

function formatNumber(value: number): string {
  return Number(value.toFixed(2)).toString();
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
