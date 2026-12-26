import { warningSummaryLine } from '@/lib/project/warningSummaryLine';
import { strFromU8, strToU8, zipSync, type Zippable } from 'fflate';

// The file-kind predicate, the MIME literal, and the download-name helper live
// outside this module so a shell that only needs to *recognise* an `.ora` file
// never pulls the ZIP reader/writer onto the boot path. Re-exported here so
// every existing `@/lib/project/openRaster` importer keeps its spelling.
import { OPEN_RASTER_MIME_TYPE } from './projectFileKinds';
export { OPEN_RASTER_MIME_TYPE, isOpenRasterFile, openRasterDownloadName } from './projectFileKinds';

import type { ReadbackPixels } from '@/engine/Compositor';
import { pngAiMark } from '@/lib/export/fileAiMark';
import { embedPngExportMetadata, fileMetadata } from '@/lib/export/metadata';
import { aiMadeIn } from '@/lib/layer/aiMade';
import { exportAiMark } from '@/lib/layer/aiMark';
import { effectivelyVisibleLayers } from '@/lib/stampVisible';
import {
  ArchiveLimitError, assertArchiveCompressedSize, assertArchiveReadable, assertPlannedArchiveReadable, limitedUnzipSync, plannedEntries, zippableBytes,
} from '@/lib/platform/archiveLimits';
import { checkedRgba8BufferByteLength, validateProjectDimension } from '@/lib/dimensions';
import { clamp01 } from '@/lib/mathUtils';
import { createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer, isDefaultBlendIf, layerSourceSize, type AiMade, type Layer } from '@/model/Layer';
import type { BlendMode } from '@/model/types';
import { DocumentFileRefusal } from './documentFileRefusal';
import type { ReadingLoss } from './layersLeftOut';
import { openRasterDocumentLossWarnings, openRasterLayerExtraLossWarnings } from './interchangeLossWarnings';
import type { SavedSelection } from '@/model/SavedSelection';
import { readOpenRasterPngInfo, type OpenRasterPngInfo } from './openRasterPngInfo';
import { assertGroupNestingReadable, documentFileRefusalCopy, MAX_FILE_GROUP_NESTING } from './documentFileRefusalCopy';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Format constants and public types — Format paths, limits, warning and node types, export/parse options, composite-op maps.
//   2. Archive writers — createOpenRasterArchive (layered) and createFlattenedOpenRasterArchive (one merged layer).
//   3. Archive readers and public helpers — parseOpenRasterArchive/File, warning summary, PNG header info, thumbnail pixels.
//   4. Export stack serialization — Layer hierarchy, stack.xml serialization, unsupported-semantic warnings, offsets.
//   5. Import tree and Document conversion — stack/layer element parsing, the editor Document, attribute parsers.
//   6. Archive, PNG and warning utilities — Archive path and ZIP entry checks, PNG encode/validate, warnings and fidelity, number/XML escaping, attribute lookup.
//   7. XML parser — Minimal XML 1.0 reader: tags, names, entities, code-point validation.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Format constants and public types ─────────────────────────────────
/**
 * OpenRaster 0.0.6 baseline archive core. Parsed trees retain OpenRaster's
 * topmost-first XML order; the companion editor Document is converted to this
 * app's bottom-to-top layer order. Every unsupported semantic is returned as a
 * structured warning, independently from whether the generated ZIP is itself
 * baseline-compatible.
 */

export const OPEN_RASTER_VERSION = '0.0.6';
export const OPEN_RASTER_THUMBNAIL_MAX_SIZE = 256;

export { MIMETYPE_PATH as OPEN_RASTER_MIMETYPE_PATH, STACK_PATH as OPEN_RASTER_STACK_PATH, ARCHIVE_LABEL as OPEN_RASTER_ARCHIVE_LABEL };
const MIMETYPE_PATH = 'mimetype';
const STACK_PATH = 'stack.xml';
const MERGED_IMAGE_PATH = 'mergedimage.png';
const THUMBNAIL_PATH = 'Thumbnails/thumbnail.png';
const ZIP_EPOCH = new Date('2000-01-01T00:00:00.000Z');
const MAX_ORA_STACK_DEPTH = MAX_FILE_GROUP_NESTING;
const ARCHIVE_LABEL = 'OpenRaster ZIP archive';
const MAX_ORA_XML_ELEMENTS = 16_384;

export type OpenRasterFidelity = 'full' | 'lossy';
export type OpenRasterWarningSeverity = 'compatibility' | 'lossy';

export interface OpenRasterWarning {
  baselineViolation: boolean;
  code: string;
  /** What a copy saved from this reading would lose. Only the reader says it. */
  loses?: ReadingLoss;
  message: string;
  path?: string;
  severity: OpenRasterWarningSeverity;
}

interface OpenRasterNodeBase {
  blendMode: BlendMode;
  compositeOp: string;
  name: string;
  opacity: number;
  visible: boolean;
}

export interface OpenRasterLayerNode extends OpenRasterNodeBase {
  aiMade?: AiMade;
  height: number | null;
  kind: 'layer';
  png: OpenRasterPngInfo | null;
  src: string;
  width: number | null;
  x: number;
  y: number;
}

export interface OpenRasterStackNode extends OpenRasterNodeBase {
  children: OpenRasterNode[];
  isolation: 'auto' | 'isolate';
  kind: 'stack';
}

export type OpenRasterNode = OpenRasterLayerNode | OpenRasterStackNode;

export interface OpenRasterExportOptions {
  document: Document;
  encodePng?: (pixels: ReadbackPixels) => Promise<Uint8Array>;
  readLayerPixels: (layer: Layer) => ReadbackPixels | null;
  readMergedPixels: () => ReadbackPixels | null;
  savedSelections?: readonly SavedSelection[];
}

export interface OpenRasterExportResult {
  archive: Uint8Array;
  baselineCompatible: boolean;
  fidelity: OpenRasterFidelity;
  stackXml: string;
  warnings: OpenRasterWarning[];
}

interface FlattenedOpenRasterExportBaseOptions {
  document: Document;
  encodePng?: (pixels: ReadbackPixels) => Promise<Uint8Array>;
  savedSelections?: readonly SavedSelection[];
}

export type FlattenedOpenRasterExportOptions = FlattenedOpenRasterExportBaseOptions & (
  | {
    mergedPixels: ReadbackPixels;
    readMergedPixels?: never;
  }
  | {
    mergedPixels?: never;
    readMergedPixels: () => ReadbackPixels | null;
  }
);

export interface FlattenedOpenRasterCapabilityReport {
  appearance: 'merged-document-pixels';
  editability: 'single-raster-layer';
  format: 'OpenRaster';
  mode: 'flattened';
  preserves: readonly string[];
  sacrifices: readonly string[];
  summary: string;
}

const FLATTENED_OPEN_RASTER_PRESERVES = Object.freeze([
  'Rendered canvas appearance and alpha',
  'Canvas dimensions',
  'Document resolution',
  'Baseline OpenRaster compatibility',
]);

const FLATTENED_OPEN_RASTER_SACRIFICES = Object.freeze([
  'Editable layer and group structure',
  'Editable text, adjustments, effects, styles, masks, and transforms',
  'Hidden layer content',
  'Selections, guides, and editor-only metadata',
]);

/**
 * Honest contract for the appearance-first OpenRaster path. The archive remains
 * a valid OpenRaster document, but its only editable content is one rasterized
 * canvas layer.
 */
export const FLATTENED_OPEN_RASTER_CAPABILITY_REPORT: FlattenedOpenRasterCapabilityReport = Object.freeze({
  appearance: 'merged-document-pixels',
  editability: 'single-raster-layer',
  format: 'OpenRaster',
  mode: 'flattened',
  preserves: FLATTENED_OPEN_RASTER_PRESERVES,
  sacrifices: FLATTENED_OPEN_RASTER_SACRIFICES,
  summary: 'Preserves the merged canvas appearance in one full-canvas raster layer while intentionally sacrificing source editability.',
});

export interface FlattenedOpenRasterExportResult extends OpenRasterExportResult {
  capabilities: FlattenedOpenRasterCapabilityReport;
  fileName: string;
  flattenedLayerName: string;
  mode: 'flattened';
}

export interface ParseOpenRasterOptions {
  documentName?: string;
}

export interface ParsedOpenRaster {
  baselineCompatible: boolean;
  document: Document;
  fidelity: OpenRasterFidelity;
  files: Record<string, Uint8Array>;
  layerAssets: Record<string, string>;
  mergedImage: OpenRasterPngInfo;
  root: OpenRasterStackNode;
  thumbnail: OpenRasterPngInfo;
  version: string;
  warnings: OpenRasterWarning[];
  xResolution: number;
  yResolution: number;
}

interface XmlElement {
  attributes: Record<string, string>;
  children: XmlElement[];
  name: string;
}

interface ExportContext {
  childrenByParent: Map<string | null, Layer[]>;
  nextAsset: number;
  pendingAssets: Array<{ aiMade?: AiMade; label: string; path: string; pixels: ReadbackPixels }>;
  readLayerPixels: (layer: Layer) => ReadbackPixels | null;
  visibleRasterIds: ReadonlySet<string>;
  warnings: OpenRasterWarning[];
}

interface ImportContext {
  files: Record<string, Uint8Array>;
  referencedAssets: Set<string>;
  warnings: OpenRasterWarning[];
}

const ORA_TO_BLEND_MODE = new Map<string, BlendMode>([
  ['svg:src-over', 'normal'],
  ['svg:multiply', 'multiply'],
  ['svg:screen', 'screen'],
  ['svg:overlay', 'overlay'],
  ['svg:darken', 'darken'],
  ['svg:lighten', 'lighten'],
  ['svg:color-dodge', 'color-dodge'],
  ['svg:color-burn', 'color-burn'],
  ['svg:hard-light', 'hard-light'],
  ['svg:soft-light', 'soft-light'],
  ['svg:difference', 'difference'],
  ['svg:color', 'color'],
  ['svg:luminosity', 'luminosity'],
  ['svg:hue', 'hue'],
  ['svg:saturation', 'saturation'],
  ['svg:plus', 'addition'],
  // Erase is the Porter-Duff destination-out operator: it keeps backdrop color and scales its alpha
  // by (1 - src.a). svg:dst-out is the exact SVG-compositing equivalent, so Erase round-trips faithfully.
  ['svg:dst-out', 'erase'],
  // Merge / Split / Anti-erase have no faithful Porter-Duff equivalent in the OpenRaster 0.0.6 baseline:
  // Merge's clamped src-over would collide with svg:src-over ('normal'), Split is a saturating alpha
  // subtraction, and Anti-erase unions alpha while keeping backdrop color. Like the LCh / Luminance /
  // Luma modes they are intentionally left out of the interchange maps and fall through to the existing
  // exportCompositeOp 'blend-mode-fallback' path (exported as svg:src-over with a lossy warning).
]);

const BLEND_MODE_TO_ORA = new Map<BlendMode, string>(
  [...ORA_TO_BLEND_MODE.entries()].map(([compositeOp, blendMode]) => [blendMode, compositeOp]),
);

// ── 2. Archive writers ───────────────────────────────────────────────────
export async function createOpenRasterArchive({
  document,
  encodePng = encodeOpenRasterPng,
  readLayerPixels,
  readMergedPixels,
  savedSelections,
}: OpenRasterExportOptions): Promise<OpenRasterExportResult> {
  const width = validateProjectDimension(document.width, 'OpenRaster document width');
  const height = validateProjectDimension(document.height, 'OpenRaster document height');
  const warnings: OpenRasterWarning[] = [];
  const childrenByParent = buildExportHierarchy(document.layers, warnings);
  assertGroupNestingReadable(childrenByParent, 'OpenRaster');
  // The reader counts one XML element per layer or group, plus the image and its root stack.
  if (document.layers.filter((layer) => layer.type !== 'adjustment').length > MAX_ORA_XML_ELEMENTS - 2) {
    throw new DocumentFileRefusal('content', documentFileRefusalCopy.openRasterTooManyLayers(MAX_ORA_XML_ELEMENTS - 2));
  }
  const visibleRasterIds = new Set(
    effectivelyVisibleLayers(document)
      .filter((layer) => layer.type === 'raster' && layer.opacity > 0)
      .map((layer) => layer.id),
  );
  const context: ExportContext = {
    childrenByParent,
    nextAsset: 1,
    pendingAssets: [],
    readLayerPixels,
    visibleRasterIds,
    warnings,
  };

  warnAboutWhatStaysOut(document, savedSelections, warnings);

  const dpi = Math.max(1, Math.round(document.dpi));

  if (dpi !== document.dpi) {
    addWarning(warnings, 'dpi-rounded', `Document resolution ${document.dpi.toString()} was rounded to ${dpi.toString()} ppi for OpenRaster.`, 'lossy');
  }

  const childrenXml = serializeExportChildren(null, context, 2);
  const stackXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<image version="${OPEN_RASTER_VERSION}" w="${width.toString()}" h="${height.toString()}" xres="${dpi.toString()}" yres="${dpi.toString()}">`,
    '  <stack>',
    ...childrenXml,
    '  </stack>',
    '</image>',
    '',
  ].join('\n');
  const mergedPixels = readMergedPixels();

  if (!mergedPixels) {
    throw new Error('OpenRaster export requires a merged document readback.');
  }

  validatePixels(mergedPixels, 'OpenRaster merged image');

  if (mergedPixels.width !== width || mergedPixels.height !== height) {
    throw new Error('OpenRaster merged image dimensions must match the document canvas.');
  }

  const thumbnailPixels = createOpenRasterThumbnailPixels(mergedPixels);
  const files: Zippable = {
    [MIMETYPE_PATH]: [strToU8(OPEN_RASTER_MIME_TYPE), { level: 0 }],
    [STACK_PATH]: strToU8(stackXml),
  };
  const docAiMade = exportAiMark(document);
  const tagPng = (png: Uint8Array, aiMade: AiMade | undefined): Uint8Array =>
    aiMade ? embedPngExportMetadata(png, fileMetadata(undefined, aiMade)) : png;
  let mergedPng: Uint8Array;
  let thumbnailPng: Uint8Array;
  if (encodePng === encodeOpenRasterPng) {
    const { encodeExactPngsInWorker } = await import('@/lib/export/encoderWorker');
    const encoded = await encodeExactPngsInWorker([...context.pendingAssets.map((e) => e.pixels), mergedPixels, thumbnailPixels]);
    context.pendingAssets.forEach((e, i) => {
      const validated = validateEncodedPng(encoded[i]!, e.pixels, e.label);
      files[e.path] = [tagPng(validated, docAiMade ? e.aiMade : undefined), { level: 0 }];
    });
    mergedPng = tagPng(validateEncodedPng(encoded[context.pendingAssets.length]!, mergedPixels, 'OpenRaster merged image'), docAiMade);
    thumbnailPng = validateEncodedPng(encoded[context.pendingAssets.length + 1]!, thumbnailPixels, 'OpenRaster thumbnail');
  } else {
    for (const e of context.pendingAssets) {
      const validated = await encodeAndValidatePng(e.pixels, encodePng, e.label);
      files[e.path] = [tagPng(validated, docAiMade ? e.aiMade : undefined), { level: 0 }];
    }
    mergedPng = tagPng(await encodeAndValidatePng(mergedPixels, encodePng, 'OpenRaster merged image'), docAiMade);
    thumbnailPng = await encodeAndValidatePng(thumbnailPixels, encodePng, 'OpenRaster thumbnail');
  }
  const mergedInfo = readOpenRasterPngInfo(mergedPng, 'OpenRaster merged image');
  const thumbnailInfo = readOpenRasterPngInfo(thumbnailPng, 'OpenRaster thumbnail');

  if (mergedInfo.bitDepth !== 8 && mergedInfo.bitDepth !== 16) {
    throw new Error('OpenRaster merged image must use 8 or 16 bits per PNG channel.');
  }

  if (
    thumbnailInfo.bitDepth !== 8
    || thumbnailInfo.interlace !== 0
    || thumbnailInfo.width > OPEN_RASTER_THUMBNAIL_MAX_SIZE
    || thumbnailInfo.height > OPEN_RASTER_THUMBNAIL_MAX_SIZE
  ) {
    throw new Error('OpenRaster thumbnail must be a non-interlaced 8-bit PNG within 256 × 256 pixels.');
  }

  files[MERGED_IMAGE_PATH] = [mergedPng, { level: 0 }];
  files[THUMBNAIL_PATH] = [thumbnailPng, { level: 0 }];

  return {
    archive: packReadableOpenRaster(files, documentFileRefusalCopy.openRasterTooLarge),
    baselineCompatible: true,
    fidelity: fidelityFromWarnings(warnings),
    stackXml,
    warnings,
  };
}

/**
 * Creates a visually faithful, deliberately flattened OpenRaster archive.
 * Unlike createOpenRasterArchive, this path never attempts to approximate the
 * source layer graph: the supplied merged readback is reused byte-for-byte for
 * both the sole editable layer asset and mergedimage.png.
 */
export async function createFlattenedOpenRasterArchive(
  options: FlattenedOpenRasterExportOptions,
): Promise<FlattenedOpenRasterExportResult> {
  const { document, encodePng = encodeOpenRasterPng } = options;
  const width = validateProjectDimension(document.width, 'Flattened OpenRaster document width');
  const height = validateProjectDimension(document.height, 'Flattened OpenRaster document height');
  const mergedPixels = 'mergedPixels' in options
    ? options.mergedPixels
    : options.readMergedPixels();

  if (!mergedPixels) {
    throw new Error('Flattened OpenRaster export requires a merged document readback.');
  }

  validatePixels(mergedPixels, 'Flattened OpenRaster merged image');

  if (mergedPixels.width !== width || mergedPixels.height !== height) {
    throw new Error('Flattened OpenRaster merged image dimensions must match the document canvas.');
  }

  const warnings: OpenRasterWarning[] = [];
  addWarning(
    warnings,
    'flattened-editability-sacrificed',
    'This appearance-first OpenRaster export intentionally replaces the editable document structure with one full-canvas raster layer.',
    'lossy',
    'data/flattened.png',
    false,
  );

  const dpi = Math.max(1, Math.round(document.dpi));

  warnAboutWhatStaysOut(document, options.savedSelections, warnings);

  if (dpi !== document.dpi) {
    addWarning(warnings, 'dpi-rounded', `Document resolution ${document.dpi.toString()} was rounded to ${dpi.toString()} ppi for OpenRaster.`, 'lossy');
  }

  const metadataBaseName = safeFlattenedMetadataBaseName(document.name);
  const flattenedLayerName = `${metadataBaseName} (Flattened appearance)`;
  const stackXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<image version="${OPEN_RASTER_VERSION}" w="${width.toString()}" h="${height.toString()}" xres="${dpi.toString()}" yres="${dpi.toString()}">`,
    '  <stack>',
    `    <layer name="${escapeXml(flattenedLayerName)}" src="data/flattened.png" x="0" y="0" opacity="1" visibility="visible" composite-op="svg:src-over" />`,
    '  </stack>',
    '</image>',
    '',
  ].join('\n');
  const docAiMade = exportAiMark(document);
  const rawMergedPng = await encodeAndValidatePng(
    mergedPixels,
    encodePng,
    'Flattened OpenRaster merged image',
  );
  const mergedPng = docAiMade ? embedPngExportMetadata(rawMergedPng, fileMetadata(undefined, docAiMade)) : rawMergedPng;
  const mergedInfo = readOpenRasterPngInfo(mergedPng, 'Flattened OpenRaster merged image');

  if (mergedInfo.bitDepth !== 8 && mergedInfo.bitDepth !== 16) {
    throw new Error('Flattened OpenRaster merged image must use 8 or 16 bits per PNG channel.');
  }

  const thumbnailPixels = createOpenRasterThumbnailPixels(mergedPixels);
  const thumbnailPng = await encodeAndValidatePng(
    thumbnailPixels,
    encodePng,
    'Flattened OpenRaster thumbnail',
  );
  const thumbnailInfo = readOpenRasterPngInfo(thumbnailPng, 'Flattened OpenRaster thumbnail');

  if (
    thumbnailInfo.bitDepth !== 8
    || thumbnailInfo.interlace !== 0
    || thumbnailInfo.width > OPEN_RASTER_THUMBNAIL_MAX_SIZE
    || thumbnailInfo.height > OPEN_RASTER_THUMBNAIL_MAX_SIZE
  ) {
    throw new Error('Flattened OpenRaster thumbnail must be a non-interlaced 8-bit PNG within 256 × 256 pixels.');
  }

  const files: Zippable = {
    [MIMETYPE_PATH]: [strToU8(OPEN_RASTER_MIME_TYPE), { level: 0 }],
    [STACK_PATH]: strToU8(stackXml),
    'data/flattened.png': [mergedPng, { level: 0 }],
    [MERGED_IMAGE_PATH]: [mergedPng, { level: 0 }],
    [THUMBNAIL_PATH]: [thumbnailPng, { level: 0 }],
  };

  return {
    archive: packReadableOpenRaster(files, documentFileRefusalCopy.flattenedOpenRasterTooLarge),
    baselineCompatible: true,
    capabilities: FLATTENED_OPEN_RASTER_CAPABILITY_REPORT,
    fidelity: 'lossy',
    fileName: `${metadataBaseName}.ora`,
    flattenedLayerName,
    mode: 'flattened',
    stackXml,
    warnings,
  };
}

/**
 * Packs the entries after running the reader on them and its size limits on their sizes, so a file that could not be
 * opened again is refused before anything is offered for download.
 */
function packReadableOpenRaster(files: Zippable, tooLarge: (error: ArchiveLimitError) => string): Uint8Array {
  try {
    assertPlannedArchiveReadable(plannedEntries(files), ARCHIVE_LABEL);
    readOpenRasterFiles(zippableBytes(files), {}, []);
    const archive = zipSync(files, { level: 6, mtime: ZIP_EPOCH });
    assertArchiveReadable(archive, ARCHIVE_LABEL);
    return archive;
  } catch (error) {
    if (error instanceof ArchiveLimitError) throw new DocumentFileRefusal('size', tooLarge(error));
    throw error;
  }
}

// ── 3. Archive readers and public helpers ────────────────────────────────
export function parseOpenRasterArchive(
  archiveInput: Uint8Array | ArrayBuffer,
  options: ParseOpenRasterOptions = {},
): ParsedOpenRaster {
  const archive = archiveInput instanceof Uint8Array ? archiveInput : new Uint8Array(archiveInput);
  const warnings = firstEntryWarnings(archive);

  let files: Record<string, Uint8Array>;

  try {
    files = limitedUnzipSync(archive, ARCHIVE_LABEL);
  } catch (error) {
    if (error instanceof ArchiveLimitError) {
      throw error;
    }

    const detail = error instanceof Error ? ` ${error.message}` : '';
    throw new Error(`Unable to read OpenRaster ZIP archive.${detail}`);
  }

  return readOpenRasterFiles(files, options, warnings);
}

/**
 * The reader for an archive that is never held whole. `head` is the start of the file. `files` holds the whole mimetype
 * and stack.xml, and at least the first 64 bytes of every other entry (a PNG is checked by its header alone).
 */
export function readOpenRasterStructure(
  head: Uint8Array,
  files: Record<string, Uint8Array>,
  options: ParseOpenRasterOptions = {},
): ParsedOpenRaster {
  return readOpenRasterFiles(files, options, firstEntryWarnings(head));
}

/** Checks the archive's first entry, which OpenRaster requires to be an uncompressed mimetype. */
function firstEntryWarnings(head: Uint8Array): OpenRasterWarning[] {
  const warnings: OpenRasterWarning[] = [];
  const firstEntry = readFirstZipEntry(head);

  if (firstEntry.name !== MIMETYPE_PATH) {
    addWarning(warnings, 'mimetype-not-first', 'The mimetype entry is not the first ZIP entry, which violates the OpenRaster baseline.', 'compatibility', firstEntry.name);
  } else if (firstEntry.compressionMethod !== 0) {
    addWarning(warnings, 'mimetype-compressed', 'The mimetype entry is compressed; OpenRaster requires it to be stored without compression.', 'compatibility', MIMETYPE_PATH);
  }

  return warnings;
}

/** The reader after unzipping. The writers run it on the entries they are about to pack. */
function readOpenRasterFiles(
  files: Record<string, Uint8Array>,
  options: ParseOpenRasterOptions,
  warnings: OpenRasterWarning[],
): ParsedOpenRaster {
  const mimetype = requireFile(files, MIMETYPE_PATH);

  if (strFromU8(mimetype) !== OPEN_RASTER_MIME_TYPE) {
    throw new Error('OpenRaster mimetype must be exactly "image/openraster".');
  }

  const stackBytes = requireFile(files, STACK_PATH);
  const mergedBytes = requireFile(files, MERGED_IMAGE_PATH);
  const thumbnailBytes = requireFile(files, THUMBNAIL_PATH);
  const mergedImage = readDecodableOpenRasterPngInfo(mergedBytes, MERGED_IMAGE_PATH);
  const thumbnail = readDecodableOpenRasterPngInfo(thumbnailBytes, THUMBNAIL_PATH);
  const xmlRoot = parseXmlDocument(strFromU8(stackBytes));

  if (localName(xmlRoot.name) !== 'image') {
    throw new Error('OpenRaster stack.xml must have an image root element.');
  }

  const version = requiredAttribute(xmlRoot, 'version', '/image');
  const width = validateProjectDimension(
    parsePositiveInteger(requiredAttribute(xmlRoot, 'w', '/image'), 'image w'),
    'OpenRaster image width',
  );
  const height = validateProjectDimension(
    parsePositiveInteger(requiredAttribute(xmlRoot, 'h', '/image'), 'image h'),
    'OpenRaster image height',
  );

  if (version !== OPEN_RASTER_VERSION) {
    addWarning(warnings, 'version-compatibility', `OpenRaster version ${version} is being interpreted using the ${OPEN_RASTER_VERSION} baseline.`, 'compatibility', STACK_PATH);
  }

  const resolution = parseResolution(xmlRoot, warnings);
  const rootStacks = xmlRoot.children.filter((child) => localName(child.name) === 'stack');

  if (rootStacks.length !== 1) {
    throw new Error('OpenRaster stack.xml must contain exactly one root stack.');
  }

  for (const child of xmlRoot.children) {
    if (localName(child.name) !== 'stack') {
      addWarning(warnings, 'unsupported-image-element', `Unsupported <${child.name}> element was omitted from the editable import.`, 'lossy', '/image', true, 'part');
    }
  }

  const context: ImportContext = { files, referencedAssets: new Set(), warnings };
  const root = parseStackElement(rootStacks[0], true, '/image/stack', context);

  if (mergedImage.width !== width || mergedImage.height !== height) {
    addWarning(warnings, 'merged-size-mismatch', `mergedimage.png is ${mergedImage.width.toString()} × ${mergedImage.height.toString()}, not the declared ${width.toString()} × ${height.toString()} canvas.`, 'compatibility', MERGED_IMAGE_PATH);
  }

  if (thumbnail.width > OPEN_RASTER_THUMBNAIL_MAX_SIZE || thumbnail.height > OPEN_RASTER_THUMBNAIL_MAX_SIZE) {
    addWarning(warnings, 'thumbnail-too-large', `OpenRaster thumbnails must fit within ${OPEN_RASTER_THUMBNAIL_MAX_SIZE.toString()} × ${OPEN_RASTER_THUMBNAIL_MAX_SIZE.toString()} pixels.`, 'compatibility', THUMBNAIL_PATH);
  }

  if (thumbnail.bitDepth !== 8 || thumbnail.interlace !== 0) {
    addWarning(warnings, 'thumbnail-png-profile', 'OpenRaster thumbnails must be non-interlaced 8-bit PNG files.', 'compatibility', THUMBNAIL_PATH);
  }

  if (mergedImage.bitDepth !== 8 && mergedImage.bitDepth !== 16) {
    addWarning(warnings, 'merged-png-profile', 'mergedimage.png must be an 8-bit or 16-bit PNG file.', 'compatibility', MERGED_IMAGE_PATH);
  }

  for (const path of Object.keys(files)) {
    if (path.startsWith('data/') && !context.referencedAssets.has(path)) {
      addWarning(warnings, 'unreferenced-data-asset', `Data asset "${path}" is not referenced by stack.xml.`, 'compatibility', path);
    }
  }

  const mergedAiMade = pngAiMark(mergedBytes);
  const converted = openRasterDocument(root, width, height, resolution.x, options.documentName ?? 'OpenRaster document', warnings, mergedAiMade);

  if (Object.values(converted.layerAssets).some((path) => readOpenRasterPngInfo(files[path]!).bitDepth > 8)) {
    addWarning(warnings, 'precision-converted', '16-bit OpenRaster layers were converted to 8 bits per channel.', 'lossy');
  }

  return {
    baselineCompatible: baselineCompatibleFromWarnings(warnings),
    document: converted.document,
    fidelity: fidelityFromWarnings(warnings),
    files,
    layerAssets: converted.layerAssets,
    mergedImage,
    root,
    thumbnail,
    version,
    warnings,
    xResolution: resolution.x,
    yResolution: resolution.y,
  };
}

export async function parseOpenRasterFile(file: File): Promise<ParsedOpenRaster> {
  if (Number.isFinite(file.size) && file.size > 0) {
    assertArchiveCompressedSize(file.size, ARCHIVE_LABEL);
  }

  return parseOpenRasterArchive(await file.arrayBuffer(), {
    documentName: file.name.replace(/\.ora$/i, '') || 'OpenRaster document',
  });
}

export function openRasterWarningSummary(warnings: readonly OpenRasterWarning[]): string | null {
  if (warnings.length === 0) {
    return null;
  }

  // A fidelity loss outranks a compatibility note. Unlike the PSD record,
  // `path` is never a name the user recognises — a layer id on export, an XML
  // coordinate like `stack/layer[1]` on import — and the export messages
  // already quote the layer by name, so the message leads on its own.
  const lead = warnings.find((warning) => warning.severity === 'lossy') ?? warnings[0];

  return warningSummaryLine(lead.message, warnings.length - 1);
}

/**
 * Reject hostile but syntactically valid IHDR dimensions before a caller hands
 * the PNG to createImageBitmap. Highly compressible transparent PNGs can be
 * tiny inside the ZIP while expanding beyond the editor's RGBA allocation
 * contract during browser decode.
 */
function readDecodableOpenRasterPngInfo(bytes: Uint8Array, label: string): OpenRasterPngInfo {
  const info = readOpenRasterPngInfo(bytes, label);
  checkedRgba8BufferByteLength(info.width, info.height, label);
  return info;
}

export function createOpenRasterThumbnailPixels(
  pixels: ReadbackPixels,
  maxSize = OPEN_RASTER_THUMBNAIL_MAX_SIZE,
): ReadbackPixels {
  validatePixels(pixels, 'OpenRaster thumbnail source');

  if (!Number.isInteger(maxSize) || maxSize < 1) {
    throw new Error('OpenRaster thumbnail maximum size must be a positive integer.');
  }

  const scale = Math.min(1, maxSize / pixels.width, maxSize / pixels.height);
  const width = Math.max(1, Math.min(maxSize, Math.round(pixels.width * scale)));
  const height = Math.max(1, Math.min(maxSize, Math.round(pixels.height * scale)));

  if (width === pixels.width && height === pixels.height) {
    return { width, height, data: new Uint8Array(pixels.data) };
  }

  const data = new Uint8Array(checkedRgba8BufferByteLength(width, height, 'OpenRaster thumbnail'));

  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(pixels.height - 1, Math.floor((y + 0.5) * pixels.height / height));

    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(pixels.width - 1, Math.floor((x + 0.5) * pixels.width / width));
      const sourceOffset = (sourceY * pixels.width + sourceX) * 4;
      const targetOffset = (y * width + x) * 4;
      data[targetOffset] = pixels.data[sourceOffset] ?? 0;
      data[targetOffset + 1] = pixels.data[sourceOffset + 1] ?? 0;
      data[targetOffset + 2] = pixels.data[sourceOffset + 2] ?? 0;
      data[targetOffset + 3] = pixels.data[sourceOffset + 3] ?? 0;
    }
  }

  return { width, height, data };
}

// ── 4. Export stack serialization ────────────────────────────────────────
function buildExportHierarchy(layers: Layer[], warnings: OpenRasterWarning[]): Map<string | null, Layer[]> {
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  const children = new Map<string | null, Layer[]>();

  for (const layer of layers) {
    let parentId = layer.parentId;

    if (parentId) {
      const parent = byId.get(parentId);
      const ancestry = new Set<string>([layer.id]);
      let candidate = parent;
      let cyclic = false;

      while (candidate) {
        if (ancestry.has(candidate.id)) {
          cyclic = true;
          break;
        }

        ancestry.add(candidate.id);
        candidate = candidate.parentId ? byId.get(candidate.parentId) : undefined;
      }

      if (!parent || parent.type !== 'group' || cyclic) {
        addWarning(warnings, 'invalid-layer-parent', `Layer "${layer.name}" has an invalid or cyclic group parent and was exported at the root.`, 'lossy', layer.id);
        parentId = null;
      }
    }

    const siblings = children.get(parentId) ?? [];
    siblings.push(layer);
    children.set(parentId, siblings);
  }

  return children;
}

function serializeExportChildren(
  parentId: string | null,
  context: ExportContext,
  depth: number,
): string[] {
  const siblings = [...(context.childrenByParent.get(parentId) ?? [])].reverse();
  const lines: string[] = [];

  for (const layer of siblings) {
    const layerLines = serializeExportLayer(layer, context, depth);

    if (layerLines) {
      lines.push(...layerLines);
    }
  }

  return lines;
}

function serializeExportLayer(
  layer: Layer,
  context: ExportContext,
  depth: number,
): string[] | null {
  warnUnsupportedLayerSemantics(layer, context.warnings);

  if (layer.type === 'adjustment') {
    addWarning(context.warnings, 'adjustment-layer-omitted', `Adjustment layer "${layer.name}" cannot be represented by the OpenRaster baseline and was omitted from the editable stack. mergedimage.png still preserves the rendered result.`, 'lossy', layer.id);
    return null;
  }

  const indent = '  '.repeat(depth);
  const opacity = clamp01(layer.opacity);
  const visibility = layer.visible ? 'visible' : 'hidden';

  if (layer.type === 'group') {
    const isolation = layer.blendMode === 'pass-through' ? 'auto' : 'isolate';
    const compositeOp = layer.blendMode === 'pass-through'
      ? 'svg:src-over'
      : exportCompositeOp(layer.blendMode, layer, context.warnings);
    const attributes = [
      `name="${escapeXml(layer.name)}"`,
      `opacity="${formatNumber(opacity)}"`,
      `visibility="${visibility}"`,
      `composite-op="${compositeOp}"`,
      `isolation="${isolation}"`,
    ].join(' ');
    const children = serializeExportChildren(layer.id, context, depth + 1);

    return [`${indent}<stack ${attributes}>`, ...children, `${indent}</stack>`];
  }

  const pixels = context.readLayerPixels(layer);

  if (!pixels) {
    throw new Error(`Unable to read pixels for OpenRaster layer "${layer.name}".`);
  }

  validatePixels(pixels, `OpenRaster layer "${layer.name}"`);
  const path = `data/layer${context.nextAsset.toString().padStart(4, '0')}.png`;
  context.nextAsset += 1;
  const layerAiMade = layer.aiMade && context.visibleRasterIds.has(layer.id) ? layer.aiMade : undefined;
  context.pendingAssets.push({ ...(layerAiMade ? { aiMade: layerAiMade } : {}), label: `OpenRaster layer "${layer.name}"`, path, pixels });
  const x = roundedOffset(layer.offset.x, layer, 'x', context.warnings);
  const y = roundedOffset(layer.offset.y, layer, 'y', context.warnings);
  const compositeOp = exportCompositeOp(layer.blendMode, layer, context.warnings);

  if (layer.text) {
    addWarning(context.warnings, 'editable-text-rasterized', `Editable text layer "${layer.name}" is exported as raster pixels.`, 'lossy', layer.id);
  }

  if (layer.vector) {
    addWarning(context.warnings, 'vector-rasterized-on-export', `Vector layer "${layer.name}" is exported as raster pixels; its editable paths are omitted.`, 'lossy', layer.id);
  }

  return [
    `${indent}<layer name="${escapeXml(layer.name)}" src="${path}" x="${x.toString()}" y="${y.toString()}" opacity="${formatNumber(opacity)}" visibility="${visibility}" composite-op="${compositeOp}" />`,
  ];
}

/** What a photo has beside its layers. Neither kind of OpenRaster file has a place for it. */
function warnAboutWhatStaysOut(document: Document, savedSelections: readonly SavedSelection[] | undefined, warnings: OpenRasterWarning[]): void {
  if (document.selection) {
    addWarning(warnings, 'selection-not-exported', 'OpenRaster baseline has no editable document selection; the selection is omitted.', 'lossy');
  }

  if (document.guides.length > 0) {
    addWarning(warnings, 'guides-not-exported', 'OpenRaster baseline has no guide metadata; document guides are omitted.', 'lossy');
  }

  if (document.annotations.length > 0) {
    addWarning(warnings, 'annotations-not-exported', `OpenRaster baseline has no annotation metadata; ${document.annotations.length.toString()} pinned note(s) are omitted.`, 'lossy');
  }

  if (document.layoutFrames.length > 0) {
    addWarning(warnings, 'layout-frames-not-exported', `OpenRaster baseline has no layout frame metadata; ${document.layoutFrames.length.toString()} layout frame(s) are omitted.`, 'lossy');
  }

  for (const extra of openRasterDocumentLossWarnings(document, savedSelections)) {
    addWarning(warnings, extra.code, extra.message, extra.severity);
  }
}

function warnUnsupportedLayerSemantics(layer: Layer, warnings: OpenRasterWarning[]): void {
  if (layer.type !== 'adjustment' && layer.effects.length > 0) {
    addWarning(warnings, 'effects-not-editable', `Layer "${layer.name}" has ${layer.effects.length.toString()} non-destructive effect(s) that OpenRaster baseline cannot preserve as editable effects.`, 'lossy', layer.id);
  }
  for (const extra of openRasterLayerExtraLossWarnings(layer)) {
    addWarning(warnings, extra.code, extra.message, extra.severity, layer.id);
  }

  if (layer.styles.length > 0) {
    addWarning(warnings, 'styles-not-editable', `Layer "${layer.name}" has ${layer.styles.length.toString()} layer style(s) that OpenRaster baseline cannot preserve.`, 'lossy', layer.id);
  }

  if (layer.hasMask) {
    addWarning(warnings, 'mask-not-editable', `Layer "${layer.name}" has a mask; OpenRaster baseline has no editable mask representation.`, 'lossy', layer.id);
  }

  if (Math.abs(layer.rotation) > 1e-9) {
    addWarning(warnings, 'rotation-not-exported', `Layer "${layer.name}" has a ${layer.rotation.toString()}° transform; OpenRaster baseline only preserves integer x/y offsets.`, 'lossy', layer.id);
  }

  if (layer.quad) {
    addWarning(warnings, 'perspective-not-exported', `Layer "${layer.name}" has a perspective transform; OpenRaster baseline only preserves integer x/y offsets, so mergedimage.png stays correct but the warp is no longer editable.`, 'lossy', layer.id);
  }

  const sourceSize = layerSourceSize(layer);

  if (layer.type === 'raster' && (sourceSize.w !== layer.size.w || sourceSize.h !== layer.size.h)) {
    addWarning(warnings, 'scale-not-exported', `Layer "${layer.name}" displays at ${layer.size.w.toString()} × ${layer.size.h.toString()} from a ${sourceSize.w.toString()} × ${sourceSize.h.toString()} pixel source; OpenRaster baseline cannot preserve that non-destructive scale.`, 'lossy', layer.id);
  }

  if (layer.clipToBelow) {
    addWarning(warnings, 'clipping-not-exported', `Layer "${layer.name}" is clipped to the layer below; OpenRaster baseline cannot preserve clipping semantics.`, 'lossy', layer.id);
  }

  if (!isDefaultBlendIf(layer.blendIf)) {
    addWarning(warnings, 'blend-if-not-exported', `Layer "${layer.name}" uses Blend If; OpenRaster baseline cannot preserve it, so the reopened layer renders differently from mergedimage.png.`, 'lossy', layer.id);
  }

  if (layer.smartObject) {
    addWarning(warnings, 'smart-object-rasterized-on-export', `Smart Object layer "${layer.name}" is exported as raster pixels; OpenRaster baseline cannot preserve the Smart Object marker, so it reopens as an ordinary paintable layer.`, 'lossy', layer.id);
  }

  if (layer.adjustmentScope !== 'backdrop') {
    addWarning(warnings, 'adjustment-scope-not-exported', `Layer "${layer.name}" uses adjustment scope "${layer.adjustmentScope}", which OpenRaster baseline cannot preserve.`, 'lossy', layer.id);
  }
}

function exportCompositeOp(blendMode: BlendMode, layer: Layer, warnings: OpenRasterWarning[]): string {
  const direct = BLEND_MODE_TO_ORA.get(blendMode);

  if (direct) {
    if (blendMode === 'addition') {
      addWarning(warnings, 'addition-blend-approximated', `Layer "${layer.name}" uses Addition blending; OpenRaster svg:plus uses a different lighter compositing operator and is only an approximation.`, 'lossy', layer.id);
    }

    return direct;
  }

  if (blendMode.startsWith('legacy-')) {
    const modern = blendMode.slice('legacy-'.length) as BlendMode;
    const mapped = BLEND_MODE_TO_ORA.get(modern);

    if (mapped) {
      addWarning(warnings, 'legacy-blend-approximated', `Layer "${layer.name}" uses ${blendMode}; it is approximated with ${mapped}.`, 'lossy', layer.id);
      return mapped;
    }
  }

  addWarning(warnings, 'blend-mode-fallback', `Layer "${layer.name}" uses blend mode "${blendMode}", which is not in the OpenRaster 0.0.6 baseline; it was exported as normal.`, 'lossy', layer.id);
  return 'svg:src-over';
}

function roundedOffset(value: number, layer: Layer, axis: 'x' | 'y', warnings: OpenRasterWarning[]): number {
  const rounded = Number.isFinite(value) ? Math.round(value) : 0;

  if (rounded !== value) {
    addWarning(warnings, 'offset-rounded', `Layer "${layer.name}" ${axis}-offset was rounded from ${value.toString()} to ${rounded.toString()} pixels.`, 'lossy', layer.id);
  }

  return rounded;
}

// ── 5. Import tree and Document conversion ───────────────────────────────
function parseStackElement(
  element: XmlElement,
  root: boolean,
  path: string,
  context: ImportContext,
  depth = 0,
): OpenRasterStackNode {
  if (depth > MAX_ORA_STACK_DEPTH) {
    throw new Error(`OpenRaster stack nesting exceeds the maximum depth of ${MAX_ORA_STACK_DEPTH.toString()}.`);
  }

  if (root) {
    for (const attribute of ['name', 'opacity', 'visibility', 'composite-op', 'isolation', 'x', 'y']) {
      if (attribute in element.attributes) {
        addWarning(context.warnings, 'root-stack-attribute', `Root stack attribute "${attribute}" is outside the OpenRaster baseline and was ignored.`, 'compatibility', path);
      }
    }
  } else if ('x' in element.attributes || 'y' in element.attributes) {
    addWarning(context.warnings, 'deprecated-stack-offset', 'OpenRaster 0.0.6 ignores x/y attributes on stack elements.', 'compatibility', path);
  }

  const isolation = root ? 'isolate' : parseIsolation(element.attributes.isolation, path, context.warnings);
  const compositeOp = root ? 'svg:src-over' : element.attributes['composite-op'] ?? 'svg:src-over';
  const blendMode = isolation === 'auto'
    ? 'pass-through'
    : importCompositeOp(compositeOp, path, context.warnings);
  const children: OpenRasterNode[] = [];

  for (let index = 0; index < element.children.length; index += 1) {
    const child = element.children[index];
    const childName = localName(child.name);
    const childPath = `${path}/${childName}[${(index + 1).toString()}]`;

    if (childName === 'stack') {
      children.push(parseStackElement(child, false, childPath, context, depth + 1));
    } else if (childName === 'layer') {
      children.push(parseLayerElement(child, childPath, context));
    } else {
      addWarning(context.warnings, 'unsupported-stack-element', `Unsupported <${child.name}> element was omitted from the editable import.`, 'lossy', childPath, true, 'part');
    }
  }

  return {
    blendMode,
    children,
    compositeOp,
    isolation,
    kind: 'stack',
    name: root ? 'Root' : element.attributes.name ?? 'Group',
    opacity: root ? 1 : parseOpacity(element.attributes.opacity, path, context.warnings),
    visible: root ? true : parseVisibility(element.attributes.visibility, path, context.warnings),
  };
}

function parseLayerElement(element: XmlElement, path: string, context: ImportContext): OpenRasterLayerNode {
  const src = requiredAttribute(element, 'src', path);
  validateArchivePath(src, path);
  const source = context.files[src];

  if (!source) {
    throw new Error(`OpenRaster layer source "${src}" is missing from the archive.`);
  }

  context.referencedAssets.add(src);
  let png: OpenRasterPngInfo | null = null;

  if (src.toLowerCase().endsWith('.png')) {
    png = readDecodableOpenRasterPngInfo(source, src);
  } else {
    addWarning(context.warnings, 'unsupported-layer-source', `Layer source "${src}" is not a PNG and cannot yet be reconstructed as an editable raster layer.`, 'lossy', src, true);
  }

  if (!src.startsWith('data/') || !src.endsWith('.png')) {
    addWarning(context.warnings, 'nonconventional-layer-path', `Layer source "${src}" does not use the conventional lowercase data/*.png path.`, 'compatibility', src);
  }

  const compositeOp = element.attributes['composite-op'] ?? 'svg:src-over';
  const aiMade = png ? pngAiMark(source) : undefined;

  return {
    ...(aiMade ? { aiMade } : {}),
    blendMode: importCompositeOp(compositeOp, path, context.warnings),
    compositeOp,
    height: png?.height ?? null,
    kind: 'layer',
    name: element.attributes.name ?? src.split('/').pop() ?? 'Layer',
    opacity: parseOpacity(element.attributes.opacity, path, context.warnings),
    png,
    src,
    visible: parseVisibility(element.attributes.visibility, path, context.warnings),
    width: png?.width ?? null,
    x: parseSignedInteger(element.attributes.x, 0, 'x', path, context.warnings),
    y: parseSignedInteger(element.attributes.y, 0, 'y', path, context.warnings),
  };
}

function openRasterDocument(
  root: OpenRasterStackNode,
  width: number,
  height: number,
  dpi: number,
  name: string,
  warnings: OpenRasterWarning[],
  mergedAiMade?: AiMade,
): { document: Document; layerAssets: Record<string, string> } {
  const layers: Layer[] = [];
  const layerAssets: Record<string, string> = {};
  let nextId = 1;

  const appendChildren = (children: OpenRasterNode[], parentId: string | null, depth = 0) => {
    if (depth > MAX_ORA_STACK_DEPTH) {
      throw new Error(`OpenRaster stack nesting exceeds the maximum depth of ${MAX_ORA_STACK_DEPTH.toString()}.`);
    }

    for (const node of [...children].reverse()) {
      const id = `ora-${node.kind}-${nextId.toString()}`;
      nextId += 1;

      if (node.kind === 'stack') {
        layers.push(createGroupLayer({
          id,
          name: node.name,
          width,
          height,
          opacity: node.opacity,
          visible: node.visible,
          blendMode: node.blendMode === 'pass-through' ? 'pass-through' : node.blendMode,
          parentId,
        }));
        appendChildren(node.children, id, depth + 1);
      } else if (node.png) {
        layers.push(createRasterLayer({
          id,
          name: node.name,
          width: node.png.width,
          height: node.png.height,
          offset: { x: node.x, y: node.y },
          opacity: node.opacity,
          visible: node.visible,
          blendMode: node.blendMode,
          parentId,
          aiMade: node.aiMade,
        }));
        layerAssets[id] = node.src;
      } else {
        addWarning(warnings, 'layer-omitted-from-document', `Layer "${node.name}" remains in the parsed OpenRaster tree but was omitted from the editor document because its source is unsupported.`, 'lossy', node.src, false, 'part');
      }
    }
  };

  appendChildren(root.children, null);
  const activeLayerId = [...layers].reverse().find((layer) => layer.type === 'raster')?.id
    ?? layers[layers.length - 1]?.id
    ?? null;

  let document = createDocument({ activeLayerId, dpi, height, layers, name, width });
  if (mergedAiMade && !aiMadeIn(document)) {
    const visibleRasters = effectivelyVisibleLayers(document).filter((layer) => layer.type === 'raster' && layer.opacity > 0);
    const targets = mergedAiMade === 'all' ? visibleRasters : visibleRasters.slice(-1);
    if (targets.length > 0) {
      const ids = new Set(targets.map((layer) => layer.id));
      document = { ...document, layers: document.layers.map((layer) => (ids.has(layer.id) ? { ...layer, aiMade: mergedAiMade } : layer)) };
    }
  }

  return {
    document,
    layerAssets,
  };
}

function parseResolution(
  image: XmlElement,
  warnings: OpenRasterWarning[],
): { x: number; y: number } {
  const xText = image.attributes.xres;
  const yText = image.attributes.yres;

  if (xText === undefined && yText === undefined) {
    return { x: 72, y: 72 };
  }

  if (xText === undefined || yText === undefined) {
    const existing = parsePositiveInteger(xText ?? yText ?? '72', 'image resolution');
    addWarning(warnings, 'incomplete-resolution', 'OpenRaster requires xres and yres together; the available axis was applied to both.', 'compatibility', STACK_PATH);
    return { x: existing, y: existing };
  }

  const x = parsePositiveInteger(xText, 'image xres');
  const y = parsePositiveInteger(yText, 'image yres');

  if (x !== y) {
    addWarning(warnings, 'non-square-resolution', `OpenRaster preserves ${x.toString()} × ${y.toString()} ppi, but the editor document model uses ${x.toString()} ppi for both axes.`, 'lossy', STACK_PATH);
  }

  return { x, y };
}

function importCompositeOp(value: string, path: string, warnings: OpenRasterWarning[]): BlendMode {
  const blendMode = ORA_TO_BLEND_MODE.get(value);

  if (blendMode) {
    if (value === 'svg:plus') {
      addWarning(warnings, 'plus-composite-approximated', 'OpenRaster svg:plus uses Porter-Duff lighter compositing and was approximated with the editor Addition blend mode.', 'lossy', path, false, 'look');
    }

    return blendMode;
  }

  addWarning(warnings, 'unsupported-composite-op', `OpenRaster composite operation "${value}" is unsupported and was imported as normal.`, 'lossy', path, true, 'look');
  return 'normal';
}

function parseIsolation(value: string | undefined, path: string, warnings: OpenRasterWarning[]): 'auto' | 'isolate' {
  if (value === undefined || value === 'isolate') {
    return 'isolate';
  }

  if (value === 'auto') {
    return 'auto';
  }

  addWarning(warnings, 'invalid-isolation', `Invalid stack isolation "${value}" was interpreted as isolate.`, 'compatibility', path);
  return 'isolate';
}

function parseOpacity(value: string | undefined, path: string, warnings: OpenRasterWarning[]): number {
  if (value === undefined) {
    return 1;
  }

  const parsed = Number(value);

  if (!Number.isFinite(parsed)) {
    addWarning(warnings, 'invalid-opacity', `Invalid opacity "${value}" was interpreted as 1.`, 'compatibility', path);
    return 1;
  }

  const clamped = clamp01(parsed);

  if (clamped !== parsed) {
    addWarning(warnings, 'opacity-clamped', `Opacity ${value} was clamped to ${formatNumber(clamped)}.`, 'compatibility', path);
  }

  return clamped;
}

function parseVisibility(value: string | undefined, path: string, warnings: OpenRasterWarning[]): boolean {
  if (value === undefined || value === 'visible') {
    return true;
  }

  if (value === 'hidden') {
    return false;
  }

  addWarning(warnings, 'invalid-visibility', `Invalid visibility "${value}" was interpreted as visible.`, 'compatibility', path);
  return true;
}

function parseSignedInteger(
  value: string | undefined,
  fallback: number,
  attribute: string,
  path: string,
  warnings: OpenRasterWarning[],
): number {
  if (value === undefined) {
    return fallback;
  }

  if (!/^-?\d+$/.test(value)) {
    addWarning(warnings, 'invalid-integer-attribute', `Invalid integer ${attribute}="${value}" was interpreted as ${fallback.toString()}.`, 'compatibility', path);
    return fallback;
  }

  const parsed = Number(value);

  if (!Number.isSafeInteger(parsed)) {
    addWarning(warnings, 'unsafe-integer-attribute', `${attribute}="${value}" exceeds safe integer range and was interpreted as ${fallback.toString()}.`, 'compatibility', path);
    return fallback;
  }

  return parsed;
}

function parsePositiveInteger(value: string, label: string): number {
  if (!/^\d+$/.test(value)) {
    throw new Error(`OpenRaster ${label} must be a positive integer.`);
  }

  const parsed = Number(value);

  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`OpenRaster ${label} must be a positive safe integer.`);
  }

  return parsed;
}

// ── 6. Archive, PNG and warning utilities ────────────────────────────────
function validateArchivePath(path: string, xmlPath: string): void {
  const segments = path.replace(/\\/g, '/').split('/');

  if (path.startsWith('/') || path.includes('\\') || segments.some((segment) => segment === '..' || segment === '')) {
    throw new Error(`Unsafe OpenRaster asset path "${path}" at ${xmlPath}.`);
  }
}

function readFirstZipEntry(archive: Uint8Array): { compressionMethod: number; name: string } {
  if (archive.byteLength < 30) {
    throw new Error('OpenRaster archive is too small to contain a ZIP entry.');
  }

  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);

  if (view.getUint32(0, true) !== 0x04034b50) {
    throw new Error('OpenRaster archive does not begin with a ZIP local file header.');
  }

  const nameLength = view.getUint16(26, true);
  const extraLength = view.getUint16(28, true);
  const nameEnd = 30 + nameLength;

  if (nameEnd + extraLength > archive.byteLength) {
    throw new Error('OpenRaster first ZIP entry is truncated.');
  }

  return {
    compressionMethod: view.getUint16(8, true),
    name: strFromU8(archive.subarray(30, nameEnd)),
  };
}

function requireFile(files: Record<string, Uint8Array>, path: string): Uint8Array {
  const file = files[path];

  if (!file) {
    throw new Error(`OpenRaster archive is missing required file "${path}".`);
  }

  return file;
}

function validateEncodedPng(png: Uint8Array, pixels: ReadbackPixels, label: string): Uint8Array {
  const info = readOpenRasterPngInfo(png, label);
  if (info.width !== pixels.width || info.height !== pixels.height) {
    throw new Error(`${label} encoder returned ${info.width.toString()} × ${info.height.toString()} instead of ${pixels.width.toString()} × ${pixels.height.toString()}.`);
  }
  return png;
}

async function encodeAndValidatePng(
  pixels: ReadbackPixels,
  encodePng: (pixels: ReadbackPixels) => Promise<Uint8Array>,
  label: string,
): Promise<Uint8Array> {
  return validateEncodedPng(await encodePng(pixels), pixels, label);
}

/** Exact straight-alpha PNG bytes, off the main thread when Workers are available. */
async function encodeOpenRasterPng(pixels: ReadbackPixels): Promise<Uint8Array> {
  const { encodeExactPngInWorker } = await import('@/lib/export/encoderWorker');
  return encodeExactPngInWorker(pixels);
}

function validatePixels(pixels: ReadbackPixels, label: string): void {
  const expected = checkedRgba8BufferByteLength(pixels.width, pixels.height, label);

  if (pixels.data.byteLength !== expected) {
    throw new Error(`${label} pixel buffer size does not match its dimensions.`);
  }
}

function addWarning(
  warnings: OpenRasterWarning[],
  code: string,
  message: string,
  severity: OpenRasterWarningSeverity,
  path?: string,
  baselineViolation = severity === 'compatibility',
  loses?: ReadingLoss,
): void {
  warnings.push({ baselineViolation, code, loses, message, path, severity });
}

function fidelityFromWarnings(warnings: OpenRasterWarning[]): OpenRasterFidelity {
  return warnings.some((warning) => warning.severity === 'lossy') ? 'lossy' : 'full';
}

function baselineCompatibleFromWarnings(warnings: OpenRasterWarning[]): boolean {
  return !warnings.some((warning) => warning.baselineViolation);
}

function formatNumber(value: number): string {
  return Number(value.toFixed(6)).toString();
}

/**
 * An attribute value for stack.xml. XML 1.0 cannot hold NUL, the other C0 controls, U+FFFE/U+FFFF or a lone
 * surrogate even as a character reference, so those are dropped; tab, line feed and carriage return are written as
 * references, because a parser turns the raw characters in an attribute into spaces.
 */
function escapeXml(value: string): string {
  let out = '';
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (!isValidXml10CodePoint(code)) continue;
    if (char === '&') out += '&amp;';
    else if (char === '<') out += '&lt;';
    else if (char === '>') out += '&gt;';
    else if (char === '"') out += '&quot;';
    else if (char === "'") out += '&apos;';
    else if (code === 0x09 || code === 0x0a || code === 0x0d) out += `&#${code.toString()};`;
    else out += char;
  }
  return out;
}

function safeFlattenedMetadataBaseName(value: string): string {
  const withoutExtension = value.trim().replace(/\.ora$/i, '');
  const leaf = withoutExtension.split(/[\\/]/).filter((part) => part.length > 0).pop() ?? '';
  const safe = leaf
    .replace(/[\u0000-\u001f\u007f-\u009f<>:"|?*]/g, '_')
    .replace(/^\.+/, '')
    .replace(/_+/g, '_')
    .replace(/^[_ .]+|[_ .]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

  return safe || 'Untitled';
}

function requiredAttribute(element: XmlElement, name: string, path: string): string {
  const value = element.attributes[name];

  if (value === undefined || value.length === 0) {
    throw new Error(`OpenRaster ${path} is missing required attribute "${name}".`);
  }

  return value;
}

function localName(name: string): string {
  return name.split(':').pop() ?? name;
}

// ── 7. XML parser ────────────────────────────────────────────────────────
function parseXmlDocument(xml: string): XmlElement {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
    throw new Error('OpenRaster stack.xml may not contain DTD or entity declarations.');
  }

  const roots: XmlElement[] = [];
  const stack: XmlElement[] = [];
  let elementCount = 0;
  let index = 0;

  while (index < xml.length) {
    const open = xml.indexOf('<', index);

    if (open < 0) {
      break;
    }

    if (xml.startsWith('<!--', open)) {
      const close = xml.indexOf('-->', open + 4);

      if (close < 0) {
        throw new Error('OpenRaster stack.xml contains an unterminated comment.');
      }

      index = close + 3;
      continue;
    }

    if (xml.startsWith('<?', open)) {
      const close = xml.indexOf('?>', open + 2);

      if (close < 0) {
        throw new Error('OpenRaster stack.xml contains an unterminated processing instruction.');
      }

      index = close + 2;
      continue;
    }

    if (xml.startsWith('<![CDATA[', open)) {
      const close = xml.indexOf(']]>', open + 9);

      if (close < 0) {
        throw new Error('OpenRaster stack.xml contains an unterminated CDATA section.');
      }

      index = close + 3;
      continue;
    }

    const close = findXmlTagEnd(xml, open + 1);
    const raw = xml.slice(open + 1, close).trim();

    if (raw.startsWith('/')) {
      const closingName = raw.slice(1).trim();
      const current = stack.pop();

      if (!current || current.name !== closingName) {
        throw new Error(`OpenRaster stack.xml has mismatched closing tag </${closingName}>.`);
      }
    } else if (raw.startsWith('!')) {
      throw new Error(`Unsupported OpenRaster XML declaration <${raw}>.`);
    } else {
      elementCount += 1;
      if (elementCount > MAX_ORA_XML_ELEMENTS) {
        throw new Error(`OpenRaster stack.xml exceeds the maximum of ${MAX_ORA_XML_ELEMENTS.toString()} XML elements.`);
      }
      const selfClosing = raw.endsWith('/');
      const element = parseXmlStartTag(selfClosing ? raw.slice(0, -1).trim() : raw);
      const parent = stack[stack.length - 1];

      if (parent) {
        parent.children.push(element);
      } else {
        roots.push(element);
      }

      if (!selfClosing) {
        if (stack.length >= MAX_ORA_STACK_DEPTH + 4) {
          throw new Error(`OpenRaster stack.xml nesting exceeds the maximum depth of ${MAX_ORA_STACK_DEPTH.toString()}.`);
        }
        stack.push(element);
      }
    }

    index = close + 1;
  }

  if (stack.length > 0) {
    throw new Error(`OpenRaster stack.xml has an unclosed <${stack[stack.length - 1]?.name ?? 'unknown'}> element.`);
  }

  if (roots.length !== 1) {
    throw new Error('OpenRaster stack.xml must contain exactly one XML root element.');
  }

  return roots[0];
}

function findXmlTagEnd(xml: string, start: number): number {
  let quote: '"' | "'" | null = null;

  for (let index = start; index < xml.length; index += 1) {
    const character = xml[index];

    if (quote) {
      if (character === quote) {
        quote = null;
      }
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === '>') {
      return index;
    }
  }

  throw new Error('OpenRaster stack.xml contains an unterminated tag.');
}

function parseXmlStartTag(raw: string): XmlElement {
  let index = 0;
  const name = readXmlName(raw, () => index, (next) => {
    index = next;
  });
  const attributes: Record<string, string> = {};

  while (index < raw.length) {
    while (/\s/.test(raw[index] ?? '')) {
      index += 1;
    }

    if (index >= raw.length) {
      break;
    }

    const attributeName = readXmlName(raw, () => index, (next) => {
      index = next;
    });

    while (/\s/.test(raw[index] ?? '')) {
      index += 1;
    }

    if (raw[index] !== '=') {
      throw new Error(`OpenRaster XML attribute "${attributeName}" is missing '='.`);
    }

    index += 1;

    while (/\s/.test(raw[index] ?? '')) {
      index += 1;
    }

    const quote = raw[index];

    if (quote !== '"' && quote !== "'") {
      throw new Error(`OpenRaster XML attribute "${attributeName}" must use quotes.`);
    }

    const valueStart = index + 1;
    const valueEnd = raw.indexOf(quote, valueStart);

    if (valueEnd < 0) {
      throw new Error(`OpenRaster XML attribute "${attributeName}" has an unterminated value.`);
    }

    if (attributeName in attributes) {
      throw new Error(`OpenRaster XML element <${name}> repeats attribute "${attributeName}".`);
    }

    attributes[attributeName] = decodeXmlEntities(raw.slice(valueStart, valueEnd));
    index = valueEnd + 1;
  }

  return { attributes, children: [], name };
}

function readXmlName(
  source: string,
  getIndex: () => number,
  setIndex: (index: number) => void,
): string {
  const start = getIndex();
  let index = start;

  while (index < source.length && /[A-Za-z0-9_.:-]/.test(source[index] ?? '')) {
    index += 1;
  }

  const name = source.slice(start, index);

  if (!/^[A-Za-z_:][A-Za-z0-9_.:-]*$/.test(name)) {
    throw new Error(`Invalid OpenRaster XML name near "${source.slice(start, start + 20)}".`);
  }

  setIndex(index);
  return name;
}

/** XML 1.0 `Char`: tab, line feed, carriage return and the non-surrogate code points except U+FFFE and U+FFFF. */
function isValidXml10CodePoint(c: number): boolean {
  return c === 0x09 || c === 0x0a || c === 0x0d || (c >= 0x20 && c <= 0xd7ff) || (c >= 0xe000 && c <= 0xfffd) || (c >= 0x10000 && c <= 0x10ffff);
}

function decodeXmlEntities(value: string): string {
  return value.replace(/&([^;]+);/g, (_match: string, entity: string) => {
    if (entity === 'amp') return '&';
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";

    const numeric = /^#x[0-9a-fA-F]+$/.test(entity)
      ? Number.parseInt(entity.slice(2), 16)
      : /^#[0-9]+$/.test(entity)
        ? Number.parseInt(entity.slice(1), 10)
        : Number.NaN;

    if (!Number.isSafeInteger(numeric) || !isValidXml10CodePoint(numeric)) {
      throw new Error(`Unsupported OpenRaster XML entity "&${entity};".`);
    }

    return String.fromCodePoint(numeric);
  });
}
