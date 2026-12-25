import { normalizeMaskProperties } from '@/lib/layer/maskProperties';
import { decodeEmbeddedSources, EMBEDDED_SOURCE_PREFIX, encodeEmbeddedSources, parseEmbeddedSourceManifests, validateEmbeddedSourceBindings, type EmbeddedSourceManifest } from './embeddedSourceArchive';
import { isEmbeddedSourceId } from '@/model/EmbeddedSource';
import { isRecord } from '@/lib/guards';
// The file-kind predicate and the name helpers live outside this module so a
// shell that only needs to *recognise* a `.gimpshop` file never pulls the archive
// reader/writer onto the boot path. Re-exported so every importer keeps its spelling.
export {
  isGimpshopProjectFile,
  projectDownloadName,
  projectFileNamePreview,
  sanitizeFileName,
  type ProjectFileNamePreview,
} from './projectFileKinds';
import { strFromU8, strToU8, zipSync, type Zippable } from 'fflate';

import { BLEND_MODES } from '@/engine/blendModes';
import { getOpDefinition, hasOp, isOpParamValue } from '@/engine/ops/registry';
import type { ReadbackPixels } from '@/engine/Compositor';
import { APP_NAME, A_SHORT_NAME } from '@/lib/brand';
import { createDocument, type Document } from '@/model/Document';
import type { SizeLink } from '@/model/SizeLink';
import { parseSizeLink } from '@/lib/document/sizeLinkFile';
import type { Guide } from '@/model/Guide';
import type { Annotation } from '@/model/Annotation';
import { adoptLegacySelectionAreas, adoptStoredAdjustmentAreas, documentHasAdjustmentAreas, hasWholeLayerNodesUnderSelection, parseAdjustmentArea, readStoredAdjustmentArea, switchOffLegacySelectionNodes } from '@/model/AdjustmentArea';
import { documentAdjustmentAreaRecords } from '@/model/adjustmentAreaRecords';
import type { AdjustmentNode, AdjustmentParamValue } from '@/model/AdjustmentNode';
import { DOCUMENT_LUT_MAX_ASSETS, DOCUMENT_LUT_MAX_BYTES, DOCUMENT_LUT_MAX_SIZE, documentLutAssetBytes, isLutAssetId, lutPayloadDigest, type LutAsset } from '@/model/LutAsset';
import { ADJUSTMENT_SCOPES, LAYER_COLOR_LABELS, createId, isDefaultBlendIf, normalizeBlendIf, normalizeSmartObject, normalizeTextParagraphs, normalizeTextRuns, parseTextAlign, parseTextTypographyDefaults, sanitizeCssColor, sanitizeCssFontFamily, textCarriesParagraphTypography, textCarriesRunDecoration, type AdjustmentScope, type BlendIf, type Layer, type LayerColorLabel, type LayerStyle, type LayerStyleType, type TextContent } from '@/model/Layer';
import { normalizeLayerClipping } from '@/model/LayerClipping';
import { validateVectorContent } from '@/model/VectorContent';
import type { Selection, SelectionBounds } from '@/model/Selection';
import {
  isSavedSelectionEncoding,
  validateSavedSelection,
  MAX_SAVED_SELECTIONS_PER_DOCUMENT,
  type SavedSelection,
  type SavedSelectionEncoding,
} from '@/model/SavedSelection';
import type { BlendMode, LayerType, Point, Size } from '@/model/types';
import type { SavedViewport } from '@/model/EditorValueTypes';
import { maskDataToPixels, uint8ArrayToArrayBuffer } from '@/lib/export/exportFormats';
import { ArchiveLimitError, assertArchiveCompressedSize, assertArchiveReadable, assertPlannedArchiveReadable, DEFAULT_ARCHIVE_LIMITS, limitedUnzipSync, plannedEntries, zippableBytes } from '@/lib/platform/archiveLimits';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import { normalizeGuides } from '@/lib/shell/guides';
import { normalizeAnnotationPoint } from '@/lib/shell/annotations';
import {
  MAX_EMBEDDED_ICC_PROFILE_BYTES,
  normalizeDocumentColorSettings,
  type DocumentColorSettings,
} from '@/lib/image/documentColorSettings';
import { parseRasterSourceProvenance } from '@/lib/image/sourceProvenance';
import { normalizeLayerQuad } from '@/lib/layer/layerQuad';
import { normalizeLayoutFrames, type LayoutFrame } from '@/model/LayoutFrame';
import { createDeepRasterCollector, parseDeepLayerFields, validateDeepLayerAsset, zipWithDeepRasterAssets, type DeepProjectRasterFormat, type DeepProjectRasterPixels } from './deepRasterArchive';
export { DEEP_RASTER_ASSET_VERSION, decodeDeepRasterAsset, encodeDeepRasterAsset, readProjectDeepRasterAsset, type DeepProjectRasterFormat, type DeepProjectRasterPixels } from './deepRasterArchive';

import { DocumentFileRefusal } from './documentFileRefusal';
import { documentFileRefusalCopy } from './documentFileRefusalCopy';
import { booleanValue, expectRecord, nullableString, numberValue, positiveInteger, positiveNumber, projectDimension, requiredString, stringValue } from './manifestValues';
import { ADJUSTMENT_AREA_ASSET_PREFIX, ARCHIVE_LABEL, LUT_ASSET_PREFIX, MANIFEST_PATH, MAX_LUT_ARCHIVE_ENTRY_BYTES, MAX_PROJECT_MANIFEST_BYTES, projectEntryLimit, SAVED_SELECTION_ASSET_PREFIX, UNEXPECTED_EMBEDDED_SOURCE_MESSAGE } from './projectArchiveLayout';
import { reissueRepeatedEntryIds } from './projectEntryIds';
const PROJECT_FORMAT = 'gimpshop-web';

/** Native-project refusal copy shared by admission and its callers' error presentation. */
export const projectEffectAdmissionCopy = {
  unsupportedOperation: 'This project contains an unsupported adjustment operation.',
  malformedParams: 'This project contains malformed adjustment parameters.',
} as const;

/** V2 makes Gradient Map's exact-ramp semantics explicit to old readers. */
const PROJECT_VERSION = 2;
const LEGACY_PROJECT_VERSION = 1;
/**
 * V3 marks an archive whose text layers carry per-character style runs.
 *
 * The bump is conditional, not unconditional: `parseTextContent` rebuilds
 * `TextContent` field by field and drops every key it does not name, so a
 * pre-CS3a build that opened a run-styled archive would paint the whole string
 * in the layer default and destroy the runs on its next save — silent, lossy,
 * and indistinguishable from a rendering bug. Writing V3 only when a run is
 * actually present puts the clean refusal exactly where it is needed and leaves
 * the entire existing corpus byte-identical at V2.
 * See `docs/adr/0039-rich-text-run-project-format.md`.
 *
 * The bump is a *writer* rule, not a reader invariant: "version 2 implies no
 * runs" is not true and must not be assumed. `sessionRecovery` and
 * `projectDocuments` structured-clone `Document` in and out of IndexedDB with no
 * manifest and no version, so a pre-CS3a build can carry a run-styled document
 * out of storage and spread it into a V2 archive. The reader therefore parses
 * `runs` at every accepted version rather than gating on the number — losing
 * runs because a file "should not" have had them would be exactly the silent
 * loss this bump exists to prevent.
 */
const RICH_TEXT_PROJECT_VERSION = 3;
/**
 * V4 marks an archive whose text layers carry DT6a typography — a paragraph
 * style, a justified alignment, paragraph spacing or indent, or one of the four
 * new character fields (baseline shift, underline, strikethrough, caps).
 *
 * Conditional for the same reason V3 is, stated in full above: the entire
 * existing corpus keeps writing V2/V3 byte-identically and every older build
 * keeps opening it.
 *
 * There is deliberately NO migration from V2/V3 to V4. Absent means pre-DT6a
 * semantics for every field this version adds, which is exactly what an old
 * document already means; a converter stamping defaults into old files would be
 * the silent rewrite this conditional bump exists to prevent.
 * See `docs/adr/0044-paragraph-typography-project-format.md`.
 */
const PARAGRAPH_TEXT_PROJECT_VERSION = 4;
/**
 * IMP48 Blend If. Claimed only by a document where some layer carries a non-default `blendIf`,
 * for the same reason V3 and V4 are conditional: a pre-IMP48 reader enumerates layer fields and
 * would drop the property silently, changing how the document composites with no warning.
 *
 * There is deliberately NO migration from V2/V3/V4 to V5. Absent means fully open, which is what
 * every older document already means.
 */
const BLEND_IF_PROJECT_VERSION = 5;
/** V6 preserves adjustment selection independence that older readers would silently discard. */
const ADJUSTMENT_SELECTION_PROJECT_VERSION = 6;
const EMBEDDED_SOURCE_PROJECT_VERSION = 7;
const DEEP_RASTER_PROJECT_VERSION = 8;
/**
 * V9 says each adjustment covers its own area, or its whole layer when it names none. An older reader would clip it by
 * the file's selection instead, and an older file means exactly that ({@link documentWithProjectSelection}). So it is
 * claimed by a file with an area, and by one saved with a selection beside a whole-layer adjustment.
 */
export const ADJUSTMENT_AREA_PROJECT_VERSION = 9;
const SUPPORTED_PROJECT_VERSIONS = new Set<number>([
  LEGACY_PROJECT_VERSION, PROJECT_VERSION, RICH_TEXT_PROJECT_VERSION, PARAGRAPH_TEXT_PROJECT_VERSION,
  BLEND_IF_PROJECT_VERSION, ADJUSTMENT_SELECTION_PROJECT_VERSION, EMBEDDED_SOURCE_PROJECT_VERSION, DEEP_RASTER_PROJECT_VERSION,
  ADJUSTMENT_AREA_PROJECT_VERSION,
]);
/** Save-time refusal for a document whose non-pixel description cannot fit a readable project file. */
export const PROJECT_MANIFEST_TOO_LARGE_MESSAGE = 'This document has too much text, path and note data to save as a project it could open again. Shorten or remove some notes, text or paths, then save again.';
const PROJECT_BLEND_MODE_IDS = new Set<BlendMode>(BLEND_MODES.map((mode) => mode.id));

export interface GimpshopLayerManifest extends Layer {
  rasterAsset: string | null;
  maskAsset: string | null;
  /** V8 opt-in deep raster asset (`layers/<id>.deep.bin`); omitted on 8-bit layers so V2–V7 archives stay byte-identical. */
  deepRasterAsset?: string;
  deepRasterFormat?: DeepProjectRasterFormat;
}

export interface GimpshopSelectionManifest {
  width: number;
  height: number;
  feather: number;
  bounds: SelectionBounds | null;
  asset: string;
}

/**
 * One stored (named) selection. The coverage bytes live in their own archive
 * entry rather than a PNG: they are already bounds-cropped 8-bit (or RLE), so
 * a PNG round trip would only re-encode what is deliberately compact, and
 * DEFLATE inside the ZIP compresses the raw form well.
 */
export interface GimpshopSavedSelectionManifest {
  id: string;
  name: string;
  width: number;
  height: number;
  feather: number;
  bounds: SelectionBounds;
  encoding: SavedSelectionEncoding;
  asset: string;
}

export interface GimpshopLutAssetManifest {
  id: string;
  digest: string;
  title: string | null;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  asset: string;
}

export interface GimpshopManifest {
  format: typeof PROJECT_FORMAT;
  version: typeof PROJECT_VERSION | typeof LEGACY_PROJECT_VERSION | typeof RICH_TEXT_PROJECT_VERSION | typeof PARAGRAPH_TEXT_PROJECT_VERSION | typeof BLEND_IF_PROJECT_VERSION | typeof ADJUSTMENT_SELECTION_PROJECT_VERSION | typeof EMBEDDED_SOURCE_PROJECT_VERSION | typeof DEEP_RASTER_PROJECT_VERSION | typeof ADJUSTMENT_AREA_PROJECT_VERSION;
  savedAt: string;
  document: {
    id: string;
    name: string;
    width: number;
    height: number;
    dpi: number;
    guides: Guide[];
    /** Additive non-rendering artboard/grid metadata. */
    layoutFrames?: LayoutFrame[];
    /**
     * Additive optional document metadata. Omit an empty list so annotation-
     * free archives retain the same manifest bytes as pre-IMP27 projects;
     * readers default an absent field to an empty list without a version bump.
     */
    annotations?: Annotation[];
    activeLayerId: string | null;
    revision: number;
    selection: GimpshopSelectionManifest | null;
    /**
     * Additive optional field (the `quad` / `vector` precedent), written as an
     * array and parsed with a default of `[]`, so archives saved before saved
     * selections existed load byte-identically with no version bump.
     */
    savedSelections: GimpshopSavedSelectionManifest[];
    /** Coverage of the areas adjustments name, in the stored-selection row format. Omitted when none does. */
    adjustmentAreas?: GimpshopSavedSelectionManifest[];
    lutAssets?: GimpshopLutAssetManifest[];
    originalEmbeddedSources?: EmbeddedSourceManifest[];
    /** Additive: ties this picture to its other sizes. A build from before it leaves it out and shows the same picture. */
    sizeLink?: SizeLink;
    colorSettings: DocumentColorSettings;
    embeddedColorProfileAsset: string | null;
    /**
     * Optional flattened-composite asset path (IMP7 cloud backup). Present only
     * when a sync caller passed `compositePixels`; the normal Save Project path
     * leaves it `null`, so legacy archives (which omit the field entirely) parse
     * unchanged.
     */
    compositeAsset: string | null;
  };
  viewport: SavedViewport;
  layers: GimpshopLayerManifest[];
}

export interface CreateProjectArchiveOptions {
  document: Document;
  viewport: SavedViewport;
  readLayerPixels: (layer: Layer) => ReadbackPixels | null;
  /** Opt-in V8 deep pixels, additive to `readLayerPixels`; omitted or null keeps V2–V7 archives byte-identical. */
  readLayerDeepPixels?: (layer: Layer) => DeepProjectRasterPixels | null;
  /** Layers whose deep pixels did not fit the reader's archive limits (saved 8-bit only, so the file still opens). */
  onDeepRasterSkipped?: (layerIds: readonly string[]) => void;
  readMaskPixels: (layer: Layer) => ReadbackPixels | null;
  /**
   * Optional flattened full-document composite (IMP7 cloud backup). When
   * supplied, a `composite.png` entry is written and `document.compositeAsset`
   * records its path. The normal Save Project flow omits it, keeping saved
   * archives byte-identical.
   */
  compositePixels?: ReadbackPixels;
  /**
   * Named selections stored for this document. Omitted by callers that have
   * none, which keeps their archives byte-identical to pre-IMP17 saves apart
   * from the empty `savedSelections` manifest array.
   */
  savedSelections?: readonly SavedSelection[];
  /** Test/host seam; browser saves use the production PNG encoder by default. */
  encodePixels?: (pixels: ReadbackPixels) => Promise<Uint8Array>;
}

export interface ParsedGimpshopProject {
  manifest: GimpshopManifest;
  document: Document;
  viewport: SavedViewport;
  files: Record<string, Uint8Array>;
  /**
   * Flattened-composite asset path, mirrored from `manifest.document.compositeAsset`
   * for convenience. `null` for archives saved without a composite (the norm).
   */
  compositeAsset: string | null;
  /**
   * Decoded stored selections, `[]` for an archive saved before they existed or
   * one whose rows failed validation. Malformed rows are dropped individually
   * (the `parseLayerStyles` rule) rather than failing the load:
   * losing one parked selection is strictly better than losing the document.
   */
  savedSelections: SavedSelection[];
}

export async function createGimpshopArchive({
  document,
  viewport,
  readLayerPixels,
  readLayerDeepPixels,
  onDeepRasterSkipped,
  readMaskPixels,
  compositePixels,
  savedSelections = [],
  encodePixels = encodeProjectPixels,
}: CreateProjectArchiveOptions): Promise<Uint8Array> {
  if (Object.keys(document.lutAssets).length > DOCUMENT_LUT_MAX_ASSETS || documentLutAssetBytes(document.lutAssets) > DOCUMENT_LUT_MAX_BYTES) {
    throw new Error('Document 3D LUT assets exceed the local archive safety limit.');
  }
  // `Zippable`, not `Record<string, Uint8Array>`, so a pixel entry can carry its
  // own `{ level: 0 }`: see the STORED_PNG_ENTRY note at the pixel-asset loop.
  const files: Zippable = {};
  const sources = document.originalEmbeddedSources ?? {};
  validateEmbeddedSourceBindings(document.layers, sources);
  const encodedSources = await encodeEmbeddedSources(sources);
  Object.assign(files, encodedSources.files);
  const layerManifests: GimpshopLayerManifest[] = [];
  const pixelAssets: Array<{ asset: string; pixels: ReadbackPixels }> = [];
  const deep = createDeepRasterCollector(readLayerDeepPixels, DEFAULT_ARCHIVE_LIMITS, onDeepRasterSkipped);

  for (const layer of document.layers) {
    if (layer.adjustmentSelection !== undefined && (layer.type !== 'adjustment' || layer.adjustmentSelection !== 'ignore')) {
      throw new Error('Invalid adjustment selection behavior in document.');
    }
    const rasterAsset = layer.type === 'raster' ? `layers/${layer.id}.png` : null;
    const maskAsset = layer.hasMask ? `masks/${layer.id}.png` : null;
    if (rasterAsset) {
      const pixels = readLayerPixels(layer);
      if (!pixels) throw new Error(`Unable to read pixels for layer "${layer.name}".`);
      pixelAssets.push({ asset: rasterAsset, pixels });
      deep.add(layer, layerManifests.length);
    }
    if (maskAsset) {
      const maskPixels = readMaskPixels(layer);
      if (!maskPixels) throw new Error(`Unable to read mask for layer "${layer.name}".`);
      pixelAssets.push({ asset: maskAsset, pixels: maskPixels });
    }
    layerManifests.push({ ...layer, rasterAsset, maskAsset });
  }

  const selection = document.selection
    ? {
        width: document.selection.width,
        height: document.selection.height,
        feather: document.selection.feather,
        bounds: document.selection.bounds,
        asset: 'selection.png',
      }
    : null;

  if (document.selection && selection) {
    pixelAssets.push({
      asset: selection.asset,
      pixels: maskDataToPixels(document.selection.width, document.selection.height, document.selection.data),
    });
  }

  const storeCoverage = (prefix: string) => (record: SavedSelection): GimpshopSavedSelectionManifest => {
    const asset = prefix + record.id + '.bin';
    files[asset] = record.data.slice();
    return {
      id: record.id,
      name: record.name,
      width: record.width,
      height: record.height,
      feather: record.feather,
      bounds: record.bounds,
      encoding: record.encoding,
      asset,
    };
  };
  const savedSelectionManifests = savedSelections.slice(0, MAX_SAVED_SELECTIONS_PER_DOCUMENT).map(storeCoverage(SAVED_SELECTION_ASSET_PREFIX));
  const adjustmentAreas = documentAdjustmentAreaRecords(document).map(storeCoverage(ADJUSTMENT_AREA_ASSET_PREFIX));

  const lutAssets: GimpshopLutAssetManifest[] = [];
  const lutDigests = new Set<string>();
  for (const asset of Object.values(document.lutAssets)) {
    if (!isLutAssetId(asset.id) || lutDigests.has(asset.digest)) {
      throw new Error('Document contains duplicate or invalid local 3D LUT assets.');
    }
    lutDigests.add(asset.digest);
    const lutPath = LUT_ASSET_PREFIX + asset.digest.slice('sha256:'.length) + '.f32';
    files[lutPath] = new Uint8Array(asset.data.buffer.slice(asset.data.byteOffset, asset.data.byteOffset + asset.data.byteLength));
    lutAssets.push({
      id: asset.id,
      digest: asset.digest,
      title: asset.title,
      size: asset.size,
      domainMin: [...asset.domainMin] as [number, number, number],
      domainMax: [...asset.domainMax] as [number, number, number],
      asset: lutPath,
    });
  }

  const compositeAsset = compositePixels ? 'composite.png' : null;

  if (compositePixels && compositeAsset) {
    pixelAssets.push({ asset: compositeAsset, pixels: compositePixels });
  }

  // All GPU/resource reads above are synchronous and complete before the first
  // encoder await. A caller can therefore release its canvas edit fence after
  // this capture phase without later edits changing the archive's pixels.
  //
  // STORED_PNG_ENTRY: every entry here is a finished PNG — a zlib stream inside
  // PNG framing — so the archive's own level-6 pass has nothing left to find and
  // spends main-thread time re-scanning high-entropy bytes for matches that do
  // not exist. Measured on three `encodeRgba8Png` entries from a 2048 × 1536
  // photo: 266 ms of archive DEFLATE against 43 ms of STORE, and the stored
  // archive came out 4.9 kB *smaller*, because deflate's stored-block framing
  // costs more than it recovers on an already-compressed stream. `openRaster.ts`
  // (lines 303-312) has always written its PNG entries this way, and
  // `pngWriter.ts`'s adaptive-filtering pass is justified by exactly this
  // property ("archives store these entries uncompressed") — before this, that
  // was true of only one of the two writers.
  //
  // STORE is ZIP compression method 0, in every reader since PKZIP 1.0; the
  // manifest, ICC profile, LUT and saved-selection entries below are *not*
  // pre-compressed and keep the archive-level DEFLATE that genuinely shrinks them.
  if (encodePixels === encodeProjectPixels) {
    const { encodeExactPngsInWorker } = await import('@/lib/export/encoderWorker');
    const encoded = await encodeExactPngsInWorker(pixelAssets.map((entry) => entry.pixels));
    pixelAssets.forEach(({ asset }, index) => { files[asset] = [encoded[index]!, { level: 0 }]; });
  } else {
    for (const { asset, pixels } of pixelAssets) {
      files[asset] = [await encodePixels(pixels), { level: 0 }];
    }
  }

  const embeddedColorProfile = document.embeddedColorProfile;
  assertEmbeddedProfileConsistency(document.colorSettings, embeddedColorProfile, 'Document');
  const embeddedColorProfileAsset = embeddedColorProfile ? 'profiles/source.icc' : null;

  if (embeddedColorProfile && embeddedColorProfileAsset) {
    files[embeddedColorProfileAsset] = embeddedColorProfile.slice();
  }
  const colorSettings = embeddedColorProfile
    ? colorSettingsWithEmbeddedByteLength(document.colorSettings, embeddedColorProfile.byteLength)
    : document.colorSettings;

  const annotations = document.annotations.length > 0 ? document.annotations : undefined;
  // Conditional bump: V2 for the entire pre-CS3a corpus (byte-identical
  // archives, old builds keep working), V3 the moment any text layer carries a
  // run that an old reader would silently discard, V4 the moment one carries
  // DT6a paragraph or character typography that a pre-DT6a reader would flatten.
  // Checked in descending order — a V4 document may also carry runs, and the
  // highest claim is the only honest one.
  const carriesTextRuns = document.layers.some((layer) => (layer.text?.runs?.length ?? 0) > 0);
  const carriesParagraphTypography = document.layers.some((layer) => Boolean(layer.text)
    && (textCarriesParagraphTypography(layer.text!) || textCarriesRunDecoration(layer.text!)));
  // A node kept for the whole layer is the same compositing claim as a selection-independent adjustment.
  const carriesAdjustmentSelection = document.layers.some(layer => layer.adjustmentSelection === 'ignore'
    || layer.effects.some(effect => effect.selection === 'ignore'));
  const carriesAreas = documentHasAdjustmentAreas(document) || hasWholeLayerNodesUnderSelection(document);
  const carriesBlendIf = document.layers.some((layer) => !isDefaultBlendIf(layer.blendIf));
  // Built on demand: the deep-asset step below re-encodes the final manifest each time it shrinks the save.
  const encodeManifest = (): Uint8Array => {
    const carriesDeepRaster = layerManifests.some((layer) => layer.deepRasterAsset !== undefined);
    const manifest: GimpshopManifest = {
      format: PROJECT_FORMAT,
      version: carriesAreas
        ? ADJUSTMENT_AREA_PROJECT_VERSION
        : carriesDeepRaster
        ? DEEP_RASTER_PROJECT_VERSION
        : encodedSources.manifests.length > 0
        ? EMBEDDED_SOURCE_PROJECT_VERSION
        : carriesAdjustmentSelection
        ? ADJUSTMENT_SELECTION_PROJECT_VERSION
        : carriesBlendIf
          ? BLEND_IF_PROJECT_VERSION
          : carriesParagraphTypography
            ? PARAGRAPH_TEXT_PROJECT_VERSION
            : carriesTextRuns ? RICH_TEXT_PROJECT_VERSION : PROJECT_VERSION,
      savedAt: new Date().toISOString(),
      document: {
        id: document.id,
        name: document.name,
        width: document.width,
        height: document.height,
        dpi: document.dpi,
        guides: document.guides,
        ...(document.layoutFrames.length > 0 ? { layoutFrames: document.layoutFrames } : {}),
        ...(annotations ? { annotations } : {}),
        activeLayerId: document.activeLayerId,
        revision: document.revision,
        selection,
        savedSelections: savedSelectionManifests,
        ...(adjustmentAreas.length > 0 ? { adjustmentAreas } : {}),
        ...(lutAssets.length > 0 ? { lutAssets } : {}),
        ...(encodedSources.manifests.length > 0 ? { originalEmbeddedSources: encodedSources.manifests } : {}),
        ...(document.sizeLink ? { sizeLink: document.sizeLink } : {}),
        colorSettings,
        embeddedColorProfileAsset,
        compositeAsset,
      },
      viewport,
      layers: layerManifests,
    };

    // The reader refuses a manifest over MAX_PROJECT_MANIFEST_BYTES, so the writer must never
    // produce one: that file would save without complaint and then not open. Indentation is most of
    // a large manifest, so one that only overflows when pretty-printed is written compact (the
    // reader does not care); one that overflows either way is refused here, while the document is
    // still open and can be saved another way.
    let manifestBytes = strToU8(JSON.stringify(manifest, null, 2));
    if (manifestBytes.byteLength > MAX_PROJECT_MANIFEST_BYTES) {
      manifestBytes = strToU8(JSON.stringify(manifest));
    }
    if (manifestBytes.byteLength > MAX_PROJECT_MANIFEST_BYTES) {
      throw new DocumentFileRefusal('content', PROJECT_MANIFEST_TOO_LARGE_MESSAGE);
    }
    return manifestBytes;
  };

  const zip = (entries: Zippable): Uint8Array => zipSync(entries, { level: 6 });
  // The reader's own limits and manifest admission decide what may be saved: a file it would refuse is refused here,
  // while the document is still open and nothing has been written.
  const manifestBytes = encodeManifest();
  assertManifestReopens(manifestBytes, files);
  const entryLimits = { maxEntryExpandedBytes: projectEntryLimit(embeddedColorProfileAsset, new Map(encodedSources.manifests.map((source) => [source.asset, source.size]))) };
  try {
    assertPlannedArchiveReadable(plannedEntries({ ...files, [MANIFEST_PATH]: manifestBytes }), ARCHIVE_LABEL, DEFAULT_ARCHIVE_LIMITS, entryLimits);
    // Deep assets are extra: `zipWithDeepRasterAssets` drops the ones that would take the file over the same limits.
    const archive = deep.candidates.length > 0
      ? zipWithDeepRasterAssets({ candidates: deep.candidates, layerManifests, files, manifestPath: MANIFEST_PATH, encodeManifest, zip, limits: DEFAULT_ARCHIVE_LIMITS, onSkipped: deep.skip })
      : zip({ ...files, [MANIFEST_PATH]: manifestBytes });
    assertArchiveReadable(archive, ARCHIVE_LABEL, DEFAULT_ARCHIVE_LIMITS, entryLimits);
    deep.report();
    return archive;
  } catch (error) {
    if (error instanceof ArchiveLimitError) throw new DocumentFileRefusal('size', documentFileRefusalCopy.projectTooLarge(error));
    throw error;
  }
}

/** Runs the reader's manifest admission on the manifest about to be written. */
function assertManifestReopens(manifestBytes: Uint8Array, files: Zippable): void {
  try {
    validateManifestAssets(parseManifest(JSON.parse(strFromU8(manifestBytes))), zippableBytes(files));
  } catch (error) {
    throw Object.assign(new DocumentFileRefusal('content', documentFileRefusalCopy.projectUnreadable), { cause: error });
  }
}

/**
 * Project pixels are written with the exact PNG writer, not the canvas encoder.
 * A 2D canvas stores premultiplied 8-bit, so encoding through one quantizes
 * straight-alpha RGB by alpha — up to sixteen code values at alpha 8, and total
 * colour destruction below that. A project file has to hand back the exact
 * layer the editor had, and soft brush edges, feathered masks and anti-aliased
 * text all live in that band. See `pngWriter.ts`.
 */
async function encodeProjectPixels(pixels: ReadbackPixels): Promise<Uint8Array> {
  // Loaded on demand so the encoder worker / pngWriter stay off the boot chunk.
  const { encodeExactPngInWorker } = await import('@/lib/export/encoderWorker');
  return encodeExactPngInWorker(pixels);
}

export async function parseGimpshopProject(file: File): Promise<ParsedGimpshopProject> {
  if (Number.isFinite(file.size) && file.size > 0) {
    assertArchiveCompressedSize(file.size, ARCHIVE_LABEL);
  }

  const archive = new Uint8Array(await file.arrayBuffer());
  const manifestFiles = limitedUnzipSync(archive, ARCHIVE_LABEL, {}, {
    include: (entryName) => entryName === MANIFEST_PATH,
    maxEntryExpandedBytes: (entryName) => entryName === MANIFEST_PATH ? MAX_PROJECT_MANIFEST_BYTES : undefined,
  });
  const manifest = readGimpshopManifest(manifestFiles[MANIFEST_PATH]);
  const profileAsset = manifest.document.embeddedColorProfileAsset;
  const sourceSizes = new Map((manifest.document.originalEmbeddedSources ?? []).map(source => [source.asset, source.size]));
  const seenSourceEntries = new Set<string>();
  const files = limitedUnzipSync(archive, ARCHIVE_LABEL, {}, {
    include: (entryName) => {
      if (entryName.startsWith(EMBEDDED_SOURCE_PREFIX)) {
        if (!sourceSizes.has(entryName) || seenSourceEntries.has(entryName)) throw new Error(UNEXPECTED_EMBEDDED_SOURCE_MESSAGE);
        seenSourceEntries.add(entryName);
      }
      return true;
    },
    maxEntryExpandedBytes: projectEntryLimit(profileAsset, sourceSizes),
  });
  return assembleGimpshopProject(manifest, files);
}

/** Parses and admits `manifest.json`. */
export function readGimpshopManifest(manifestBytes: Uint8Array | null | undefined): GimpshopManifest {
  if (!manifestBytes) {
    throw new Error('This .gimpshop file is missing manifest.json.');
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(strFromU8(manifestBytes));
  } catch {
    // Every other malformed-archive path in this module throws product prose,
    // and `errorMessage` puts an Error's own message straight into the open
    // toast — so an unguarded parse would surface a raw JSON SyntaxError.
    throw new Error('This .gimpshop file has a damaged manifest.json.');
  }

  return parseManifest(parsed);
}

/**
 * The reader after unzipping: checks every asset the manifest names, then builds the document. The oversized reader
 * passes only the first bytes of each picture, and `entrySize` with each entry's whole size.
 */
export async function assembleGimpshopProject(
  manifest: GimpshopManifest,
  files: Record<string, Uint8Array>,
  entrySize?: (entryName: string) => number,
): Promise<ParsedGimpshopProject> {
  validateManifestAssets(manifest, files, entrySize);
  const profileAsset = manifest.document.embeddedColorProfileAsset;
  const embeddedColorProfile = profileAsset ? files[profileAsset] ?? null : null;
  const colorSettings = embeddedColorProfile
    ? colorSettingsWithEmbeddedByteLength(manifest.document.colorSettings, embeddedColorProfile.byteLength)
    : manifest.document.colorSettings;
  let layers = manifest.layers.map(layerManifestToLayer);
  const originalEmbeddedSources = await decodeEmbeddedSources(manifest.document.originalEmbeddedSources ?? [], files);
  validateEmbeddedSourceBindings(layers, originalEmbeddedSources);
  const lutAssets = await decodeLutAssets(manifest.document.lutAssets ?? [], files);
  layers = layers.map((layer) => ({
    ...layer,
    effects: layer.effects.map((effect) => effect.type === '3d-lut' && (!lutAssets[String(effect.params.assetId)] || lutAssets[String(effect.params.assetId)]?.digest !== effect.params.digest)
      ? { ...effect, enabled: false, disabledReason: 'missing-lut-asset' as const }
      : effect),
  }));
  layers = adoptStoredAdjustmentAreas({ layers }, (manifest.document.adjustmentAreas ?? [])
    .map((entry) => readStoredAdjustmentArea({ ...entry, data: files[entry.asset] }))).layers;
  const document = createDocument({
    id: manifest.document.id,
    name: manifest.document.name,
    width: manifest.document.width,
    height: manifest.document.height,
    dpi: manifest.document.dpi,
    colorSettings, embeddedColorProfile,
    ...(manifest.layers.some((layer) => layer.deepRasterAsset !== undefined) ? { bitDepth: 16 as const } : {}),
    guides: manifest.document.guides,
    layoutFrames: manifest.document.layoutFrames ?? [],
    annotations: manifest.document.annotations ?? [],
    layers,
    activeLayerId: manifest.document.activeLayerId,
    lutAssets,
    originalEmbeddedSources,
    ...(manifest.document.sizeLink ? { sizeLink: manifest.document.sizeLink } : {}),
  });

  return {
    manifest,
    document: {
      ...document,
      revision: manifest.document.revision,
      selection: null,
    },
    viewport: manifest.viewport,
    files,
    compositeAsset: manifest.document.compositeAsset,
    savedSelections: decodeSavedSelections(manifest.document.savedSelections, files),
  };
}

/** Puts the file's own selection back, once its picture is decoded, reading an older file's clip as areas. */
export function documentWithProjectSelection(
  document: Document,
  manifest: { readonly version: number },
  selection: Selection | null,
  selectionLost = false,
): Document {
  const selected = { ...document, selection };
  if (manifest.version >= ADJUSTMENT_AREA_PROJECT_VERSION) return selected;
  return selectionLost ? switchOffLegacySelectionNodes(selected) : adoptLegacySelectionAreas(selected);
}

/** Invalid binary entries are intentionally dropped. Referencing nodes become
 * deterministic identity passes instead of corrupting the rest of a project. */
async function decodeLutAssets(manifests: readonly GimpshopLutAssetManifest[], files: Record<string, Uint8Array>): Promise<Record<string, LutAsset>> {
  const assets = Object.create(null) as Record<string, LutAsset>;
  const seenIds = new Set<string>();
  const seenDigests = new Set<string>();
  const seenPaths = new Set<string>();
  let aggregateBytes = 0;
  for (const entry of manifests) {
    if (!isLutAssetId(entry.id) || seenIds.has(entry.id) || seenDigests.has(entry.digest) || seenPaths.has(entry.asset)) continue;
    seenIds.add(entry.id);
    seenDigests.add(entry.digest);
    seenPaths.add(entry.asset);
    const bytes = files[entry.asset];
    const expectedBytes = entry.size ** 3 * 3 * Float32Array.BYTES_PER_ELEMENT;
    if (!bytes || bytes.byteLength !== expectedBytes || expectedBytes > MAX_LUT_ARCHIVE_ENTRY_BYTES || aggregateBytes + expectedBytes > DOCUMENT_LUT_MAX_BYTES || bytes.byteOffset % Float32Array.BYTES_PER_ELEMENT !== 0) continue;
    const raw = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const data = new Float32Array(raw);
    if (Array.from(data).some((value) => !Number.isFinite(value))) continue;
    try {
      if (await lutPayloadDigest(entry.size, entry.domainMin, entry.domainMax, data) !== entry.digest) continue;
    } catch {
      // Keep the document readable if secure digest support is unavailable;
      // the unresolved node is a safe identity pass.
      continue;
    }
    const admitted = createDocument({ id: 'lut-admission', name: 'LUT admission', width: 1, height: 1, layers: [], lutAssets: {
      [entry.id]: { ...entry, data },
    } }).lutAssets[entry.id];
    if (!admitted) continue;
    assets[entry.id] = admitted;
    aggregateBytes += expectedBytes;
  }
  return assets;
}

function decodeSavedSelections(
  manifests: readonly GimpshopSavedSelectionManifest[],
  files: Record<string, Uint8Array>,
): SavedSelection[] {
  const decoded: SavedSelection[] = [];
  const seen = new Set<string>();

  for (const entry of manifests) {
    const data = files[entry.asset];

    if (!data || seen.has(entry.id) || decoded.length >= MAX_SAVED_SELECTIONS_PER_DOCUMENT) {
      continue;
    }

    const record = validateSavedSelection({ ...entry, data });

    if (record) {
      seen.add(entry.id);
      decoded.push(record);
    }
  }

  return decoded;
}

export function projectAssetBlob(project: ParsedGimpshopProject, path: string, type = 'image/png'): Blob {
  const bytes = project.files[path];

  if (!bytes) {
    throw new Error(`Project asset "${path}" is missing.`);
  }

  return new Blob([uint8ArrayToArrayBuffer(bytes)], { type });
}


function parseManifest(value: unknown): GimpshopManifest {
  const manifest = expectRecord(value, 'manifest');
  const documentRecord = expectRecord(manifest.document, 'manifest.document');
  const layersValue = manifest.layers;

  if (manifest.format !== PROJECT_FORMAT || typeof manifest.version !== 'number' || !SUPPORTED_PROJECT_VERSIONS.has(manifest.version)) {
    // Two different failures, two different stories. A version *above* the
    // highest this build knows is the forward-compatibility refusal, and since
    // the app self-updates through a service worker "an old build" is usually a
    // stale cache rather than a distributed install — so name the remedy rather
    // than leaving the user at a dead end. A version of 0, a negative, a
    // non-number, or a foreign `format` is not that; telling that user to
    // reload sends them to fix the wrong thing.
    const forward = manifest.format === PROJECT_FORMAT
      && typeof manifest.version === 'number'
      && manifest.version > ADJUSTMENT_AREA_PROJECT_VERSION;

    throw new Error(forward
      ? `Unsupported .gimpshop project version. This project was written by a newer build of ${APP_NAME} — reload the page to update, then open it again.`
      : `Unsupported .gimpshop project version. This file does not declare a .gimpshop format version this build can read, so it may be corrupt or not ${A_SHORT_NAME} project.`);
  }

  if (!Array.isArray(layersValue)) {
    throw new Error('Project manifest layers must be an array.');
  }

  for (const rawLayer of layersValue) {
    if (!isRecord(rawLayer) || !isRecord(rawLayer.smartObject)) continue;
    if (rawLayer.smartObject.originalSourceId !== undefined && (rawLayer.type !== 'raster' || rawLayer.smartObject.version !== 1 || typeof rawLayer.smartObject.name !== 'string' || !rawLayer.smartObject.name.trim() || rawLayer.smartObject.name.length > 120 || !isEmbeddedSourceId(rawLayer.smartObject.originalSourceId))) {
      throw new Error('This .gimpshop file contains invalid embedded source binding.');
    }
  }

  const width = projectDimension(documentRecord.width, 'document.width');
  const height = projectDimension(documentRecord.height, 'document.height');
  const sizeLink = parseSizeLink(documentRecord.sizeLink);

  const parsedLayers = reissueRepeatedEntryIds(layersValue.map(parseLayerManifest));
  assertUniqueLayerIds(parsedLayers);
  const normalizedLayerMetadata = normalizeLayerClipping(parsedLayers);
  const layers = parsedLayers.map((layer, index) => ({
    ...layer,
    adjustmentScope: normalizedLayerMetadata[index]?.adjustmentScope ?? 'backdrop',
    clipToBelow: normalizedLayerMetadata[index]?.clipToBelow ?? false,
  }));

  return {
    format: PROJECT_FORMAT,
    // Report the version actually read, not a constant: a V3 archive must not
    // claim to be V2. V1 normalizes up to V2 because the V1→V2 difference is a
    // parse-time default the reader has already applied.
    version: manifest.version === ADJUSTMENT_AREA_PROJECT_VERSION
      ? ADJUSTMENT_AREA_PROJECT_VERSION
      : manifest.version === DEEP_RASTER_PROJECT_VERSION
      ? DEEP_RASTER_PROJECT_VERSION
      : manifest.version === EMBEDDED_SOURCE_PROJECT_VERSION
      ? EMBEDDED_SOURCE_PROJECT_VERSION
      : manifest.version === ADJUSTMENT_SELECTION_PROJECT_VERSION
      ? ADJUSTMENT_SELECTION_PROJECT_VERSION
      : manifest.version === BLEND_IF_PROJECT_VERSION
        ? BLEND_IF_PROJECT_VERSION
        : manifest.version === PARAGRAPH_TEXT_PROJECT_VERSION
          ? PARAGRAPH_TEXT_PROJECT_VERSION
          : manifest.version === RICH_TEXT_PROJECT_VERSION ? RICH_TEXT_PROJECT_VERSION : PROJECT_VERSION,
    savedAt: stringValue(manifest.savedAt, new Date().toISOString()),
    document: {
      id: requiredString(documentRecord.id, 'document.id'),
      name: documentRecord.name === '' ? 'Untitled' : requiredString(documentRecord.name, 'document.name'),
      width,
      height,
      dpi: positiveNumber(documentRecord.dpi, 'document.dpi'),
      guides: parseGuides(documentRecord.guides, width, height),
      layoutFrames: parseLayoutFrames(documentRecord.layoutFrames, width, height),
      annotations: parseAnnotations(documentRecord.annotations, width, height),
      activeLayerId: nullableString(documentRecord.activeLayerId),
      revision: positiveInteger(documentRecord.revision, 'document.revision'),
      selection: parseSelectionManifest(documentRecord.selection),
      savedSelections: parseSavedSelectionManifests(documentRecord.savedSelections, SAVED_SELECTION_ASSET_PREFIX),
      ...(documentRecord.adjustmentAreas === undefined ? {}
        : { adjustmentAreas: parseSavedSelectionManifests(documentRecord.adjustmentAreas, ADJUSTMENT_AREA_ASSET_PREFIX) }),
      lutAssets: parseLutAssetManifests(documentRecord.lutAssets),
      ...(documentRecord.originalEmbeddedSources !== undefined || manifest.version === EMBEDDED_SOURCE_PROJECT_VERSION
        ? { originalEmbeddedSources: parseEmbeddedSourceManifests(documentRecord.originalEmbeddedSources) } : {}),
      ...(sizeLink ? { sizeLink } : {}),
      colorSettings: normalizeDocumentColorSettings(documentRecord.colorSettings),
      embeddedColorProfileAsset: nullableString(documentRecord.embeddedColorProfileAsset),
      compositeAsset: nullableString(documentRecord.compositeAsset),
    },
    viewport: parseViewport(manifest.viewport),
    layers,
  };
}

function parseLutAssetManifests(value: unknown): GimpshopLutAssetManifest[] {
  if (!Array.isArray(value)) return [];
  const assets: GimpshopLutAssetManifest[] = [];
  // Identity rows are unique before they are admissible.  Otherwise a forged
  // first row can evade duplicate detection merely by failing a later shape
  // check, then make a second row look authoritative.
  const seen = new Set<string>();
  const seenDigests = new Set<string>();
  const seenPaths = new Set<string>();
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const id = typeof entry.id === 'string' ? entry.id : null;
    const digest = typeof entry.digest === 'string' ? entry.digest : null;
    const path = typeof entry.asset === 'string' ? entry.asset : null;
    if ((id !== null && seen.has(id)) || (digest !== null && seenDigests.has(digest)) || (path !== null && seenPaths.has(path))) {
      throw new Error('Project archive declares duplicate 3D LUT asset rows.');
    }
    if (id !== null) seen.add(id);
    if (digest !== null) seenDigests.add(digest);
    if (path !== null) seenPaths.add(path);
    if (!isLutAssetId(entry.id) || typeof entry.digest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(entry.digest)) continue;
    const size = entry.size;
    const asset = entry.asset;
    const min = numericTriple(entry.domainMin);
    const max = numericTriple(entry.domainMax);
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 2 || size > DOCUMENT_LUT_MAX_SIZE || typeof asset !== 'string' || !asset.startsWith(LUT_ASSET_PREFIX) || !min || !max || min.some((item, index) => item >= max[index]!)) continue;
    if (assets.length < DOCUMENT_LUT_MAX_ASSETS) {
      assets.push({ id: entry.id, digest: entry.digest, title: typeof entry.title === 'string' ? entry.title : null, size, domainMin: min, domainMax: max, asset });
    }
  }
  return assets;
}

function numericTriple(value: unknown): [number, number, number] | null {
  if (!Array.isArray(value) || value.length !== 3 || value.some((item) => typeof item !== 'number' || !Number.isFinite(item))) return null;
  return [value[0]!, value[1]!, value[2]!];
}

export function parseGuides(value: unknown, width: number, height: number): Guide[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const guides: Guide[] = [];

  for (const entry of value) {
    if (!isRecord(entry)) {
      continue;
    }

    const orientation = entry.orientation;

    if (
      typeof entry.id !== 'string' ||
      entry.id.trim().length === 0 ||
      (orientation !== 'horizontal' && orientation !== 'vertical') ||
      typeof entry.position !== 'number' ||
      !Number.isFinite(entry.position)
    ) {
      continue;
    }

    guides.push({
      id: entry.id,
      orientation,
      position: entry.position,
    });
  }

  return normalizeGuides(guides, { width, height });
}

export function parseLayoutFrames(value: unknown, width: number, height: number): LayoutFrame[] {
  if (!Array.isArray(value)) return [];
  const frames: LayoutFrame[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.name !== 'string') continue;
    const margin = isRecord(entry.margin) ? entry.margin : {};
    const safeArea = isRecord(entry.safeArea) ? entry.safeArea : {};
    frames.push({
      id: entry.id, name: entry.name,
      x: typeof entry.x === 'number' ? entry.x : 0, y: typeof entry.y === 'number' ? entry.y : 0,
      width: typeof entry.width === 'number' ? entry.width : width,
      height: typeof entry.height === 'number' ? entry.height : height,
      columns: typeof entry.columns === 'number' ? entry.columns : 1,
      gutter: typeof entry.gutter === 'number' ? entry.gutter : 0,
      margin: { top: typeof margin.top === 'number' ? margin.top : 0, right: typeof margin.right === 'number' ? margin.right : 0, bottom: typeof margin.bottom === 'number' ? margin.bottom : 0, left: typeof margin.left === 'number' ? margin.left : 0 },
      safeArea: { top: typeof safeArea.top === 'number' ? safeArea.top : 0, right: typeof safeArea.right === 'number' ? safeArea.right : 0, bottom: typeof safeArea.bottom === 'number' ? safeArea.bottom : 0, left: typeof safeArea.left === 'number' ? safeArea.left : 0 },
      visible: entry.visible !== false,
    });
  }
  return normalizeLayoutFrames(frames, { w: width, h: height });
}

/**
 * Annotations are optional, document-level review metadata. Invalid rows are
 * dropped independently: a malformed note must not make an otherwise valid
 * .gimpshop archive unreadable.
 */
export function parseAnnotations(value: unknown, width: number, height: number): Annotation[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const annotations: Annotation[] = [];
  const ids = new Set<string>();

  for (const entry of value) {
    if (!isRecord(entry)
      || typeof entry.id !== 'string'
      || entry.id.trim().length === 0
      || ids.has(entry.id)
      || typeof entry.x !== 'number'
      || typeof entry.y !== 'number'
      || typeof entry.text !== 'string'
      || typeof entry.createdAt !== 'number'
      || !Number.isFinite(entry.createdAt)
    ) {
      continue;
    }

    const point = normalizeAnnotationPoint(entry.x, entry.y, { width, height });

    if (!point) {
      continue;
    }

    ids.add(entry.id);
    annotations.push({ id: entry.id, ...point, text: entry.text, createdAt: entry.createdAt });
  }

  return annotations;
}

function parseLayerManifest(value: unknown): GimpshopLayerManifest {
  const record = expectRecord(value, 'layer');
  const type = parseLayerType(record.type);
  if (record.adjustmentSelection !== undefined && (type !== 'adjustment' || record.adjustmentSelection !== 'ignore')) {
    throw new Error('Invalid adjustment selection behavior in project.');
  }
  const blendIf = parseBlendIf(record.blendIf);
  const smartObject = normalizeSmartObject(record.smartObject);
  // A raster's `size` is its displayed geometry and is deliberately exact: scaling a layer to 50 %
  // of an odd width, or past the canvas limit, is an ordinary edit. Only `sourceSize` names an
  // allocation, so only it must be whole pixels within the limit. Demanding that of `size` too
  // refused projects this app had just saved. A layer without `sourceSize` (pre-source-geometry
  // archives, groups, adjustments) allocates from `size`, which therefore stays strict there.
  const hasSourceSize = record.sourceSize !== undefined && record.sourceSize !== null;
  const size = type === 'raster' && hasSourceSize ? parseDisplaySize(record.size) : parseSize(record.size);
  const sourceSize = hasSourceSize ? parseSize(record.sourceSize) : size;
  const sourceProvenance = type === 'raster'
    ? parseRasterSourceProvenance(record.sourceProvenance)
    : undefined;
  // Additive optional field (ADR 0012), parsed with a default of "absent". A
  // malformed or degenerate persisted quad is dropped, never repaired, so the
  // layer falls back to its retained offset/size/rotation instead of rendering NaN.
  const quad = normalizeLayerQuad(record.quad, type, size);

  const deepFields = parseDeepLayerFields(type, record.deepRasterAsset, record.deepRasterFormat);
  return {
    id: requiredString(record.id, 'layer.id'),
    // An empty name is a saved state (an imported stack may carry one), not damage.
    name: record.name === '' ? 'Layer' : requiredString(record.name, 'layer.name'),
    type,
    visible: booleanValue(record.visible, true),
    locked: booleanValue(record.locked, false), ...(type === 'raster' && record.transparencyLocked === true ? { transparencyLocked: true } : {}),
    opacity: Math.min(1, Math.max(0, numberValue(record.opacity, 1))),
    blendMode: parseProjectBlendMode(type, record.blendMode),
    offset: parsePoint(record.offset),
    rotation: numberValue(record.rotation, 0),
    sourceSize,
    size,
    ...(quad ? { quad } : {}),
    ...(sourceProvenance ? { sourceProvenance } : {}),
    hasMask: booleanValue(record.hasMask, false),
    maskEnabled: booleanValue(record.maskEnabled, true),
    maskLinked: booleanValue(record.maskLinked, true),
    ...(record.maskProperties ? { maskProperties: normalizeMaskProperties(record.maskProperties) } : {}),
    effects: parseEffects(record.effects),
    styles: parseLayerStyles(record.styles),
    text: parseTextContent(record.text),
    // Additive optional field, parsed with a default of "absent" and NO version
    // bump (the `quad` precedent above). Malformed vector content is dropped
    // whole rather than repaired, so the layer keeps its persisted pixels and
    // simply stops being live-editable.
    vector: validateVectorContent(record.vector) ?? undefined,
    // Additive with NO version bump, by the same discriminator: an older reader that drops the
    // marker renders the document identically — it only loses the guard that refuses destructive
    // paint. Unlike `blendIf`, nothing about the appearance depends on it.
    ...(smartObject ? { smartObject } : {}),
    parentId: nullableString(record.parentId),
    clipToBelow: booleanValue(record.clipToBelow, false),
    // Additive optional field with a conditional version bump (the `runs`/`paragraphs`
    // precedent, not `quad`'s silent-additive one) because a pre-IMP48 reader would drop it and
    // silently change compositing. Unlike `vector`, malformed stops are CANONICALIZED rather than
    // dropped: the shader treats ascending in-range stops as a precondition, and a hand-edited
    // archive or a foreign PSD is the expected source of disorder, not corruption.
    ...(blendIf ? { blendIf } : {}),
    adjustmentScope: parseAdjustmentScope(record.adjustmentScope),
    ...(record.adjustmentSelection === 'ignore' ? { adjustmentSelection: 'ignore' as const } : {}),
    collapsed: booleanValue(record.collapsed, false),
    colorLabel: parseLayerColorLabel(record.colorLabel),
    rasterAsset: nullableString(record.rasterAsset),
    maskAsset: nullableString(record.maskAsset),
    ...deepFields,
  };
}

/**
 * A persisted Blend If, canonicalized. Returns `undefined` for anything absent, malformed, or
 * fully open, so a layer that never carried the property and one that carried an open one are the
 * same object shape in memory.
 */
function parseBlendIf(value: unknown): BlendIf | undefined {
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  const normalized = normalizeBlendIf(value as Partial<BlendIf>);
  return isDefaultBlendIf(normalized) ? undefined : normalized;
}

export function parseProjectBlendMode(layerType: LayerType, value: unknown): BlendMode {
  // Adjustment layers are rendered as an opacity mix of the effected
  // backdrop. Normalize legacy/malformed project metadata instead of showing
  // a blend mode the compositor does not apply.
  if (layerType === 'adjustment') {
    return 'normal';
  }

  if (typeof value !== 'string' || !PROJECT_BLEND_MODE_IDS.has(value as BlendMode)) {
    return 'normal';
  }

  const blendMode = value as BlendMode;

  return blendMode === 'pass-through' && layerType !== 'group' ? 'normal' : blendMode;
}

function layerManifestToLayer(layer: GimpshopLayerManifest): Layer {
  const { rasterAsset: _rasterAsset, maskAsset: _maskAsset, deepRasterAsset: _deepRasterAsset, deepRasterFormat: _deepRasterFormat, ...modelLayer } = layer;
  return {
    ...modelLayer,
    rotation: typeof modelLayer.rotation === 'number' && Number.isFinite(modelLayer.rotation) ? modelLayer.rotation : 0,
  };
}

function parseSelectionManifest(value: unknown): GimpshopSelectionManifest | null {
  if (value === null || value === undefined) {
    return null;
  }

  const record = expectRecord(value, 'selection');
  return {
    width: projectDimension(record.width, 'selection.width'),
    height: projectDimension(record.height, 'selection.height'),
    feather: numberValue(record.feather, 0),
    bounds: parseBounds(record.bounds),
    asset: requiredString(record.asset, 'selection.asset'),
  };
}

/**
 * Reads the additive `savedSelections` array. Absent (legacy archive) and
 * malformed both degrade to "no stored selections" — the bytes themselves are
 * validated later against these rows by `validateSavedSelection`, so anything
 * that survives here still has to agree with its asset.
 */
function parseSavedSelectionManifests(value: unknown, assetPrefix: string): GimpshopSavedSelectionManifest[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const parsed: GimpshopSavedSelectionManifest[] = [];

  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id.length === 0) {
      continue;
    }

    const asset = entry.asset;
    const bounds = parseSavedSelectionBounds(entry.bounds);

    if (
      typeof asset !== 'string'
      || !asset.startsWith(assetPrefix)
      || typeof entry.name !== 'string'
      || typeof entry.width !== 'number'
      || typeof entry.height !== 'number'
      || !isSavedSelectionEncoding(entry.encoding)
      || !bounds
    ) {
      continue;
    }

    parsed.push({
      id: entry.id,
      name: entry.name,
      width: entry.width,
      height: entry.height,
      feather: numberValue(entry.feather, 0),
      bounds,
      encoding: entry.encoding,
      asset,
    });
  }

  return parsed;
}

/**
 * Non-throwing sibling of {@link parseBounds}. The document's own selection
 * bounds are load-bearing (a bad one is a corrupt archive), but a stored
 * selection's are not, so this reports "unusable row" instead of aborting the
 * project load. Range/integrality is re-checked by `validateSavedSelection`
 * against the actual asset bytes.
 */
function parseSavedSelectionBounds(value: unknown): SelectionBounds | null {
  if (!isRecord(value)) {
    return null;
  }

  const { x, y, w, h } = value;

  if (typeof x !== 'number' || typeof y !== 'number' || typeof w !== 'number' || typeof h !== 'number') {
    return null;
  }

  return { x, y, w, h };
}

function parseViewport(value: unknown): SavedViewport {
  const record = value === null || value === undefined ? {} : expectRecord(value, 'viewport');
  return {
    zoom: positiveNumber(record.zoom, 'viewport.zoom', 1),
    panX: numberValue(record.panX, 0),
    panY: numberValue(record.panY, 0),
    ...(record.fit === true ? { fit: true } : {}),
  };
}

function parsePoint(value: unknown): Point {
  const record = expectRecord(value, 'point');
  return {
    x: numberValue(record.x, 0),
    y: numberValue(record.y, 0),
  };
}

function parseSize(value: unknown): Size {
  const record = expectRecord(value, 'size');
  return {
    w: projectDimension(record.w, 'size.w'),
    h: projectDimension(record.h, 'size.h'),
  };
}

/** Display geometry may be fractional or past the canvas limit, but a file cannot ask for 1e300 px. */
function parseDisplaySize(value: unknown): Size {
  const record = expectRecord(value, 'size');
  const bounded = (side: unknown, label: string) => {
    const length = positiveNumber(side, label);
    if (length > MAX_PROJECT_DIMENSION * 16) throw new Error(`${label} exceeds 16 times the maximum supported size of ${String(MAX_PROJECT_DIMENSION)}px.`);
    return length;
  };
  return { w: bounded(record.w, 'size.w'), h: bounded(record.h, 'size.h') };
}

function parseBounds(value: unknown): SelectionBounds | null {
  if (value === null || value === undefined) {
    return null;
  }

  const record = expectRecord(value, 'bounds');
  return {
    x: numberValue(record.x, 0),
    y: numberValue(record.y, 0),
    w: projectDimension(record.w, 'bounds.w'),
    h: projectDimension(record.h, 'bounds.h'),
  };
}

function validateManifestAssets(manifest: GimpshopManifest, files: Record<string, Uint8Array>, entrySize?: (entryName: string) => number): void {
  for (const layer of manifest.layers) {
    if (layer.rasterAsset && !files[layer.rasterAsset]) {
      throw new Error('Project asset "' + layer.rasterAsset + '" is missing.');
    }
    validateDeepLayerAsset(layer, files, manifest.version, DEEP_RASTER_PROJECT_VERSION, entrySize);
    if (layer.type === 'raster' && !layer.rasterAsset) {
      throw new Error('Project layer "' + layer.name + '" is missing its raster asset.');
    }

    if (layer.hasMask && !layer.maskAsset) {
      throw new Error('Project layer "' + layer.name + '" is missing its mask asset.');
    }

    if (layer.maskAsset && !files[layer.maskAsset]) {
      throw new Error('Project asset "' + layer.maskAsset + '" is missing.');
    }
  }

  const selectionAsset = manifest.document.selection?.asset;

  if (selectionAsset && !files[selectionAsset]) {
    throw new Error('Project asset "' + selectionAsset + '" is missing.');
  }

  const compositeAsset = manifest.document.compositeAsset;

  if (compositeAsset && !files[compositeAsset]) {
    throw new Error('Project asset "' + compositeAsset + '" is missing.');
  }

  const colorProfileAsset = manifest.document.embeddedColorProfileAsset;
  const colorProfile = colorProfileAsset ? files[colorProfileAsset] ?? null : null;

  if (colorProfileAsset && !colorProfile) {
    throw new Error('Project asset "' + colorProfileAsset + '" is missing.');
  }

  assertEmbeddedProfileConsistency(manifest.document.colorSettings, colorProfile, 'Project');
}

function assertEmbeddedProfileConsistency(
  colorSettings: DocumentColorSettings,
  profile: Uint8Array | null,
  label: string,
): void {
  if (profile && profile.byteLength > MAX_EMBEDDED_ICC_PROFILE_BYTES) {
    throw new Error(`${label} embedded ICC profile exceeds the ${MAX_EMBEDDED_ICC_PROFILE_BYTES.toString()}-byte limit.`);
  }

  if (colorSettings.sourceProfile.source === 'embedded' && !profile) {
    throw new Error(`${label} declares an embedded source profile but does not retain its ICC bytes.`);
  }

  if (colorSettings.sourceProfile.source !== 'embedded' && profile) {
    throw new Error(`${label} retains ICC bytes without declaring an embedded source profile.`);
  }
}

function colorSettingsWithEmbeddedByteLength(
  colorSettings: DocumentColorSettings,
  byteLength: number,
): DocumentColorSettings {
  return {
    ...colorSettings,
    importConversion: 'browser-managed-srgb',
    sourceProfile: {
      ...colorSettings.sourceProfile,
      byteLength,
      source: 'embedded',
    },
  };
}

function assertUniqueLayerIds(layers: readonly GimpshopLayerManifest[]): void {
  const layerIds = new Set<string>();

  for (const layer of layers) {
    assertUniqueProjectId(layer.id, layerIds, 'layer');
  }
}

function assertUniqueProjectId(id: string, seen: Set<string>, kind: string): void {
  if (seen.has(id)) {
    throw new Error(`Project manifest contains duplicate ${kind} id "${id}".`);
  }

  seen.add(id);
}

const LAYER_STYLE_TYPES = new Set<LayerStyleType>([
  'drop-shadow',
  'inner-shadow',
  'outer-glow',
  'inner-glow',
  'bevel-emboss',
  'stroke',
  'color-overlay',
  'gradient-overlay',
]);

const LAYER_COLOR_LABEL_SET = new Set<LayerColorLabel>(LAYER_COLOR_LABELS);
const ADJUSTMENT_SCOPE_SET = new Set<AdjustmentScope>(ADJUSTMENT_SCOPES);

export function parseAdjustmentScope(value: unknown): AdjustmentScope {
  return typeof value === 'string' && ADJUSTMENT_SCOPE_SET.has(value as AdjustmentScope)
    ? value as AdjustmentScope
    : 'backdrop';
}

export function parseLayerColorLabel(value: unknown): LayerColorLabel {
  return typeof value === 'string' && LAYER_COLOR_LABEL_SET.has(value as LayerColorLabel)
    ? value as LayerColorLabel
    : 'none';
}

export function parseTextContent(value: unknown): TextContent | undefined {
  if (!isRecord(value) || typeof value.content !== 'string') {
    return undefined;
  }

  const align = parseTextAlign(value.align) ?? 'left';
  const runs = normalizeTextRuns(value.content, value.runs);
  const paragraphs = normalizeTextParagraphs(value.content, value.paragraphs);
  // The DT6a layer-level defaults go through the model's single admitter, so
  // this reader and the IndexedDB one cannot drift apart on bounds. Each key is
  // spread only when it survived; absent is the pre-DT6a meaning exactly.
  const typography = parseTextTypographyDefaults(value);
  return {
    content: value.content,
    fontFamily: sanitizeCssFontFamily(value.fontFamily) ?? 'Inter, system-ui, sans-serif',
    fontSize: typeof value.fontSize === 'number' && Number.isFinite(value.fontSize) && value.fontSize > 0 ? value.fontSize : 48,
    color: sanitizeCssColor(value.color) ?? '#ffffff',
    align,
    bold: typeof value.bold === 'boolean' ? value.bold : false,
    italic: typeof value.italic === 'boolean' ? value.italic : false,
    fontWeight: typeof value.fontWeight === 'number' && Number.isFinite(value.fontWeight)
      ? Math.min(1000, Math.max(1, value.fontWeight))
      : value.bold === true ? 700 : 400,
    fontStretch: typeof value.fontStretch === 'number' && Number.isFinite(value.fontStretch)
      ? Math.min(200, Math.max(50, value.fontStretch))
      : 100,
    letterSpacing: typeof value.letterSpacing === 'number' && Number.isFinite(value.letterSpacing) ? value.letterSpacing : 0,
    lineHeight: typeof value.lineHeight === 'number' && Number.isFinite(value.lineHeight) && value.lineHeight > 0 ? value.lineHeight : 1.25,
    x: typeof value.x === 'number' && Number.isFinite(value.x) ? value.x : 0,
    y: typeof value.y === 'number' && Number.isFinite(value.y) ? value.y : 0,
    ...(typeof value.boxWidth === 'number' && Number.isFinite(value.boxWidth) && value.boxWidth > 0 ? { boxWidth: value.boxWidth } : {}),
    ...(typeof value.boxHeight === 'number' && Number.isFinite(value.boxHeight) && value.boxHeight > 0 ? { boxHeight: value.boxHeight } : {}),
    overflow: value.overflow === 'clip' || value.overflow === 'auto-fit' ? value.overflow : 'visible',
    // Omitted when nothing survives normalization: an absent key is the
    // pre-CS3a document exactly, and an empty array is not. Malformed runs
    // normalize away here rather than dropping the whole text sidecar — a
    // dropped run is a hole in the glyph stream, which is worse than the
    // degraded-but-coherent rule the optional metadata parsers follow.
    ...(runs ? { runs } : {}),
    ...typography,
    // Same rule as `runs`: omitted when nothing survives, because an absent key
    // is the pre-DT6a document and an empty array is not.
    ...(paragraphs ? { paragraphs } : {}),
  };
}

export function parseLayerStyles(value: unknown): LayerStyle[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const styles: LayerStyle[] = [];

  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.type !== 'string' || !LAYER_STYLE_TYPES.has(entry.type as LayerStyleType)) {
      continue;
    }

    const params: Record<string, number | string | boolean> = {};

    if (isRecord(entry.params)) {
      for (const [key, paramValue] of Object.entries(entry.params)) {
        if (typeof paramValue === 'number' || typeof paramValue === 'string' || typeof paramValue === 'boolean') {
          params[key] = paramValue;
        }
      }
    }

    styles.push({
      id: typeof entry.id === 'string' ? entry.id : createId('style'),
      type: entry.type as LayerStyleType,
      enabled: typeof entry.enabled === 'boolean' ? entry.enabled : true,
      params,
    });
  }

  return styles;
}

export function parseEffects(value: unknown): AdjustmentNode[] {
  if (!Array.isArray(value)) {
    return [];
  }

  // Retain legacy tolerance for incomplete top-level rows. A supplied operation
  // or parameter payload must be understood: reject it before renderer/UI use,
  // with a load error rather than silently changing the project's appearance.
  const effects: AdjustmentNode[] = [];

  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.type !== 'string') {
      continue;
    }

    if (!hasOp(entry.type)) {
      throw new Error(projectEffectAdmissionCopy.unsupportedOperation);
    }
    if (entry.params !== undefined && !isRecord(entry.params)) {
      throw new Error(projectEffectAdmissionCopy.malformedParams);
    }
    if (entry.selection !== undefined && entry.selection !== 'ignore') {
      throw new Error(projectEffectAdmissionCopy.malformedParams);
    }
    const specs = getOpDefinition(entry.type).params;
    const entries: Array<[string, AdjustmentParamValue]> = [];
    for (const [key, value] of Object.entries(entry.params ?? {})) {
      const spec = specs.find((candidate) => candidate.name === key);
      if (!isOpParamValue(value, spec)) {
        throw new Error(projectEffectAdmissionCopy.malformedParams);
      }
      entries.push([key, value]);
    }
    // Preserve inert legacy fields and hidden seeds, but never cast their values.
    // fromEntries also retains a literal __proto__ key without changing prototypes.
    const rawParams = Object.fromEntries(entries);
    const params = entry.type === 'gradient-map'
      ? migrateLegacyGradientMapParams(rawParams, entry.id)
      : rawParams;
    // Migration constructs a ramp from legacy strings; validate that result too.
    if (entry.type === 'gradient-map' && params.gradient !== undefined
      && !isOpParamValue(params.gradient, specs.find((spec) => spec.name === 'gradient'))) {
      throw new Error(projectEffectAdmissionCopy.malformedParams);
    }
    const legacyMix = entry.type === 'gradient-map' && typeof rawParams.mix === 'number' && Number.isFinite(rawParams.mix)
      ? Math.min(1, Math.max(0, rawParams.mix)) : 1;
    const area = parseAdjustmentArea(entry.area);
    effects.push({
      id: entry.id,
      type: entry.type,
      params,
      enabled: booleanValue(entry.enabled, true),
      opacity: Math.min(1, Math.max(0, numberValue(entry.opacity, 1))) * legacyMix,
      ...(entry.selection === 'ignore' ? { selection: 'ignore' as const } : {}),
      ...(area ? { area } : {}),
      // Additive with no version bump: a reader that drops it draws the same photo, and Ask takes the look for the person's.
      ...(typeof entry.asLeft === 'string' && /^[0-9a-f]{16}$/u.test(entry.asLeft) ? { asLeft: entry.asLeft } : {}),
    });
  }

  return effects;
}

/**
 * Pre-ramp projects stored Gradient Map as two named colors. Preserve that
 * exact two-stop perceptual mapping when loading rather than silently falling
 * back to the new default ramp. The migration is local and id-derived, so
 * repeated loads are stable and untrusted manifest values gain no authority.
 */
function migrateLegacyGradientMapParams(params: Record<string, AdjustmentParamValue>, nodeId: string): Record<string, AdjustmentParamValue> {
  // A pre-ramp Gradient Map carries a source-RGB `mix` scalar the shipped op's
  // exact map semantics have no use for: discard that retired local field on
  // every load while retaining the durable authored ramp.
  const { mix: _retiredMix, ...withoutRetiredMix } = params;
  if (withoutRetiredMix.gradient && typeof withoutRetiredMix.gradient === 'object' && !Array.isArray(withoutRetiredMix.gradient)) return withoutRetiredMix;
  const shadow = typeof withoutRetiredMix.shadow === 'string' ? withoutRetiredMix.shadow : null;
  const highlight = typeof withoutRetiredMix.highlight === 'string' ? withoutRetiredMix.highlight : null;
  if (!shadow || !highlight) return withoutRetiredMix;
  const { shadow: _shadow, highlight: _highlight, ...rest } = withoutRetiredMix;
  return {
    ...rest,
    gradient: {
      stops: [
        { id: stableLegacyGradientStopId(nodeId, 'shadow'), offset: 0, color: shadow, opacity: 1 },
        { id: stableLegacyGradientStopId(nodeId, 'highlight'), offset: 1, color: highlight, opacity: 1 },
      ],
    },
  };
}

/** Keep V1-derived ramp identities bounded even when a legacy effect id is 128 characters. */
function stableLegacyGradientStopId(nodeId: string, role: 'shadow' | 'highlight'): string {
  const source = `${nodeId}:${role}:gradient-stop-v2`;
  let hash = 2166136261;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `gradient-v2-${(hash >>> 0).toString(16).padStart(8, '0')}-${role}`;
}

function parseLayerType(value: unknown): LayerType {
  if (value === 'raster' || value === 'group' || value === 'adjustment') {
    return value;
  }

  throw new Error('Unsupported layer type in project.');
}
