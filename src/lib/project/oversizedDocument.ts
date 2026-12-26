import { ArchiveLimitError, MAX_ARCHIVE_COMPRESSED_BYTES, MAX_ARCHIVE_ENTRY_EXPANDED_BYTES, MAX_ARCHIVE_TOTAL_EXPANDED_BYTES } from '@/lib/platform/archiveLimits';
import { EMBEDDED_SOURCE_PREFIX } from './embeddedSourceArchive';
import { DEEP_RASTER_HEADER_BYTES } from './deepRasterArchive';
import { scaleAdjustmentEffectsForPreview } from '@/engine/askDraftPreview';
import type { Document } from '@/model/Document';
import type { SavedViewport } from '@/model/EditorValueTypes';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { SavedSelection } from '@/model/SavedSelection';
import type { Size } from '@/model/types';
import { assembleGimpshopProject, readGimpshopManifest } from './gimpshop';
import {
  OPEN_RASTER_ARCHIVE_LABEL, OPEN_RASTER_MIMETYPE_PATH, OPEN_RASTER_STACK_PATH, openRasterWarningSummary, readOpenRasterStructure,
} from './openRaster';
import { openOversizedArchive, type OversizedArchive } from './oversizedArchive';
import {
  ARCHIVE_LABEL, MANIFEST_PATH, MAX_PROJECT_MANIFEST_BYTES, projectEntryLimit, UNEXPECTED_EMBEDDED_SOURCE_MESSAGE,
} from './projectArchiveLayout';
import { probePng, reducedSize, type PngProbe } from './oversizedPng';

/**
 * Plans how a file the normal open refused for its size opens as a copy. The plan is settled from the file's
 * directory, its description and the first bytes of each picture, before any picture is read, so what the person is
 * shown is what opens; a picture that turns out damaged refuses the whole copy, as it does in a normal open.
 */

export type OversizedKind = 'project' | 'openraster';

/** The normal open's limits. They are the budget here: no picture, and no set of pictures, may exceed them. */
export interface OversizedBudget {
  readonly pictureBytes: number;
  readonly totalBytes: number;
  readonly fileBytes: number;
}

const DEFAULT_BUDGET: OversizedBudget = {
  pictureBytes: MAX_ARCHIVE_ENTRY_EXPANDED_BYTES,
  totalBytes: MAX_ARCHIVE_TOTAL_EXPANDED_BYTES,
  fileBytes: MAX_ARCHIVE_COMPRESSED_BYTES,
};

/** Smaller than this and a layer is no longer worth having, so it is left empty instead. */
export const MAX_REDUCTION = 8;
const PNG_HEAD_BYTES = 64 * 1024;
const MAX_STACK_XML_BYTES = 16 * 1024 * 1024;
const RGBA_BYTES = 4;

export interface OversizedPicture {
  readonly layerId: string;
  readonly name: string;
  /** `mask-left-out`: a group or adjustment that opens without its mask. */
  readonly outcome: 'full' | 'reduced' | 'empty' | 'mask-left-out';
  /** Pixel size in the file, and in the copy. */
  readonly from: Size;
  readonly to: Size;
  readonly factor: number;
  readonly raster: string | null;
  readonly mask: string | null;
}

export interface OversizedDocumentPlan {
  readonly kind: OversizedKind;
  readonly archive: OversizedArchive;
  /** The document as the copy will hold it, under its new name. Its layer ids match `pictures`. */
  readonly document: Document;
  readonly viewport: SavedViewport | null;
  readonly savedSelections: readonly SavedSelection[];
  /** The `.gimpshop` version, which says how its selection and its adjustments belong together; null for other files. */
  readonly projectVersion: number | null;
  readonly pictures: readonly OversizedPicture[];
  readonly selection: { readonly asset: string; readonly width: number; readonly height: number; readonly feather: number } | null;
  readonly selectionLeftOut: boolean;
  /** What the copy holds may pass the limit for one saved file. An estimate: saving packs the pictures again. */
  readonly mayBeTooLargeToSave: boolean;
  /** A reduced layer holds live text or shapes, whose sizes count in the layer's own pixels. */
  readonly editingChangesSize: boolean;
  /** What the format could not carry over, as a normal open says it. */
  readonly warning: string | null;
}

/** A name no file of the original's name can have. */
export function oversizedCopyName(fileName: string): string {
  return `${fileName.replace(/(?:\.(?:gates|gimpshop|ora))+$/i, '').trim() || 'Untitled'} copy`;
}

export interface PictureNeed {
  readonly size: Size;
  /** Unpacked bytes of the layer's picture and mask. */
  readonly bytes: number;
  /** The largest single one, packed or as pixels. */
  readonly largestBytes: number;
  readonly pictureCount: number;
  readonly reducible: boolean;
}

const pixels = (need: PictureNeed, factor: number): number => {
  const { w, h } = reducedSize(need.size, factor);
  return w * h * RGBA_BYTES;
};

/** Unpacked bytes of a layer's pictures at `factor`, at most. */
const cost = (need: PictureNeed, factor: number | null): number =>
  factor === null ? 0 : factor === 1 ? need.bytes : Math.min(need.bytes, pixels(need, factor) * need.pictureCount);

/**
 * How many times smaller each layer opens: 1 is full size, `null` is left out. A layer shrinks only when it breaks the
 * per-picture limit itself, or, while the total is over, when it is the largest one left that can shrink.
 */
export function planReductions(needs: readonly PictureNeed[], budget: OversizedBudget, fixedBytes: number): (number | null)[] {
  const factors = needs.map((need): number | null => {
    if (need.largestBytes <= budget.pictureBytes) return 1;
    if (!need.reducible) return null;
    for (let factor = 2; factor <= MAX_REDUCTION; factor += 1) if (pixels(need, factor) <= budget.pictureBytes) return factor;
    return null;
  });
  let total = fixedBytes + needs.reduce((sum, need, index) => sum + cost(need, factors[index]!), 0);
  while (total > budget.totalBytes) {
    const largest = (canShrink: boolean): number => needs.reduce((best, need, index) => {
      const factor = factors[index]!;
      if (factor === null || (canShrink && (!need.reducible || factor === MAX_REDUCTION))) return best;
      return best < 0 || cost(need, factor) > cost(needs[best]!, factors[best]!) ? index : best;
    }, -1);
    const shrink = largest(true);
    const index = shrink >= 0 ? shrink : largest(false);
    if (index < 0) break;
    const before = cost(needs[index]!, factors[index]!);
    factors[index] = shrink >= 0 ? factors[index]! + 1 : null;
    total += cost(needs[index]!, factors[index]!) - before;
  }
  return factors;
}

export async function planOversizedDocument(file: File, kind: OversizedKind, budget: OversizedBudget = DEFAULT_BUDGET): Promise<OversizedDocumentPlan> {
  const source = kind === 'project' ? await readProject(file) : await readOpenRaster(file);
  const { archive, assets } = source;
  const entryBytes = (asset: string | null): number => asset ? archive.entries.get(asset)!.size : 0;

  const probes = new Map<string, PngProbe>();
  const probe = async (asset: string, expected: Size): Promise<PngProbe> => {
    let found = probes.get(asset);
    if (!found) probes.set(asset, found = probePng(await archive.readHead(asset, PNG_HEAD_BYTES)));
    // The declared size decides what is allocated, so a picture that disagrees with it is refused before it is decoded.
    if (found.width !== expected.w || found.height !== expected.h) throw new Error('A picture in this file does not match its layer’s size.');
    return found;
  };

  const layers = source.document.layers.filter((layer) => assets.has(layer.id));
  const needs: PictureNeed[] = [];
  for (const layer of layers) {
    const { raster, mask } = assets.get(layer.id)!;
    const size = layerSourceSize(layer);
    const found: PngProbe[] = [];
    for (const asset of [raster, mask]) if (asset) found.push(await probe(asset, size));
    needs.push({
      size,
      bytes: entryBytes(raster) + entryBytes(mask),
      largestBytes: Math.max(entryBytes(raster), entryBytes(mask), size.w * size.h * RGBA_BYTES),
      pictureCount: found.length,
      // A group's or adjustment's mask is stored at the layer's own size, so only a picture layer can shrink.
      reducible: layer.type === 'raster' && found.every((picture) => picture.reducible),
    });
  }

  const { selection } = source;
  let selectionBytes = 0;
  if (selection) {
    await probe(selection.asset, { w: selection.width, h: selection.height });
    selectionBytes = Math.max(entryBytes(selection.asset), selection.width * selection.height * RGBA_BYTES);
  }
  const selectionLeftOut = selectionBytes > budget.pictureBytes;
  const fixedBytes = source.fixedBytes + (selection && !selectionLeftOut ? entryBytes(selection.asset) : 0);

  const factors = planReductions(needs, budget, fixedBytes);
  const pictures = layers.map((layer, index): OversizedPicture => {
    const { raster, mask } = assets.get(layer.id)!;
    const factor = factors[index]!;
    const from = needs[index]!.size;
    if (factor === null && layer.type !== 'raster') {
      return { layerId: layer.id, name: layer.name, outcome: 'mask-left-out', from, to: from, factor: 1, raster: null, mask: null };
    }
    return factor === null
      ? { layerId: layer.id, name: layer.name, outcome: 'empty', from, to: reducedSize(from, MAX_REDUCTION), factor: MAX_REDUCTION, raster: null, mask: null }
      : { layerId: layer.id, name: layer.name, outcome: factor === 1 ? 'full' : 'reduced', from, to: reducedSize(from, factor), factor, raster, mask };
  });
  const copyBytes = needs.reduce((sum, need, index) => sum + cost(need, factors[index]!), fixedBytes);
  const byLayer = new Map(pictures.map((picture) => [picture.layerId, picture]));

  return {
    kind,
    archive,
    document: {
      ...source.document,
      name: oversizedCopyName(file.name),
      layers: source.document.layers.map((layer) => copyLayer(layer, byLayer.get(layer.id))),
    },
    viewport: source.viewport,
    savedSelections: source.savedSelections,
    projectVersion: source.projectVersion,
    pictures,
    selection: selectionLeftOut ? null : selection,
    selectionLeftOut,
    mayBeTooLargeToSave: copyBytes > budget.fileBytes,
    editingChangesSize: layers.some((layer) => byLayer.get(layer.id)?.outcome === 'reduced' && Boolean(layer.text ?? layer.vector)),
    warning: source.warning,
  };
}

/**
 * `size` is where a layer shows; `sourceSize` is only how many pixels fill it, so a reduced layer stays in place. Its
 * effects and mask feather count in those pixels, so they shrink with it to look as they did.
 */
function copyLayer(layer: Layer, picture: OversizedPicture | undefined): Layer {
  if (!picture || picture.outcome === 'full') return layer;
  if (picture.outcome === 'mask-left-out') return { ...layer, hasMask: false };
  if (picture.outcome === 'reduced') {
    const { from, to } = picture;
    const { maskProperties } = layer;
    return {
      ...layer,
      sourceSize: to,
      effects: scaleAdjustmentEffectsForPreview(layer.effects, { x: to.w / from.w, y: to.h / from.h }),
      ...(maskProperties?.feather ? { maskProperties: { ...maskProperties, feather: maskProperties.feather / picture.factor } } : {}),
    };
  }
  return { ...layer, name: `${layer.name} (left empty)`, sourceSize: picture.to, hasMask: false };
}

interface OversizedSource {
  readonly archive: OversizedArchive;
  readonly document: Document;
  readonly viewport: SavedViewport | null;
  readonly savedSelections: readonly SavedSelection[];
  /** The `.gimpshop` version, which says how its selection and its adjustments belong together; null for other files. */
  readonly projectVersion: number | null;
  readonly selection: OversizedDocumentPlan['selection'];
  readonly assets: ReadonlyMap<string, { readonly raster: string | null; readonly mask: string | null }>;
  readonly fixedBytes: number;
  readonly warning: string | null;
}

async function readProject(file: File): Promise<OversizedSource> {
  const archive = await openOversizedArchive(file, ARCHIVE_LABEL);
  const manifest = readGimpshopManifest(await archive.read(MANIFEST_PATH, MAX_PROJECT_MANIFEST_BYTES));
  const sourceSizes = new Map((manifest.document.originalEmbeddedSources ?? []).map((source) => [source.asset, source.size]));
  const entryLimit = projectEntryLimit(manifest.document.embeddedColorProfileAsset, sourceSizes);
  const files = Object.create(null) as Record<string, Uint8Array>;
  let fixedBytes = 0;
  for (const { name, size } of archive.entries.values()) {
    if (name.startsWith(EMBEDDED_SOURCE_PREFIX) && !sourceSizes.has(name)) throw new Error(UNEXPECTED_EMBEDDED_SOURCE_MESSAGE);
    // Every entry the normal reader holds to its own smaller limit is held to it here, and is small enough to read whole.
    const limit = entryLimit(name);
    if (limit === undefined) continue;
    if (size > limit) throw new ArchiveLimitError({ actual: size, code: 'entry-expanded-limit', entryName: name, label: ARCHIVE_LABEL, limit });
    fixedBytes += size;
    if (fixedBytes > MAX_ARCHIVE_ENTRY_EXPANDED_BYTES) {
      throw new ArchiveLimitError({ actual: fixedBytes, code: 'total-expanded-limit', entryName: name, label: ARCHIVE_LABEL, limit: MAX_ARCHIVE_ENTRY_EXPANDED_BYTES });
    }
    files[name] = (await archive.read(name, limit))!;
  }

  const { compositeAsset, selection } = manifest.document;
  const pictures = manifest.layers.flatMap((layer) => [layer.rasterAsset, layer.maskAsset, layer.deepRasterAsset]);
  for (const asset of [...pictures, selection?.asset, compositeAsset]) {
    // A missing entry stays missing, for the reader's own check to name.
    if (asset && !files[asset] && archive.entries.has(asset)) files[asset] = await archive.readHead(asset, DEEP_RASTER_HEADER_BYTES);
  }
  const project = await assembleGimpshopProject(manifest, files, (name) => archive.entries.get(name)?.size ?? 0);

  return {
    archive,
    document: project.document,
    viewport: project.viewport,
    savedSelections: project.savedSelections,
    projectVersion: manifest.version,
    selection,
    assets: new Map(manifest.layers.flatMap((layer) => {
      const raster = layer.type === 'raster' ? layer.rasterAsset : null;
      const mask = layer.hasMask ? layer.maskAsset : null;
      return raster || mask ? [[layer.id, { raster, mask }] as const] : [];
    })),
    fixedBytes,
    warning: null,
  };
}

async function readOpenRaster(file: File): Promise<OversizedSource> {
  const archive = await openOversizedArchive(file, OPEN_RASTER_ARCHIVE_LABEL);
  const files = Object.create(null) as Record<string, Uint8Array>;
  for (const name of archive.entries.keys()) {
    const whole = name === OPEN_RASTER_STACK_PATH ? MAX_STACK_XML_BYTES : name === OPEN_RASTER_MIMETYPE_PATH ? 64 : null;
    files[name] = whole === null ? await archive.readHead(name, PNG_HEAD_BYTES) : (await archive.read(name, whole))!;
  }
  // The first entry's header and name, whose lengths are 16-bit.
  const head = new Uint8Array(await file.slice(0, 30 + 2 * 0xffff).arrayBuffer());
  const project = readOpenRasterStructure(head, files);
  return {
    archive,
    document: project.document,
    viewport: null,
    savedSelections: [],
    projectVersion: null,
    selection: null,
    assets: new Map(Object.entries(project.layerAssets).map(([id, raster]) => [id, { raster, mask: null }])),
    fixedBytes: archive.entries.get(OPEN_RASTER_STACK_PATH)!.size,
    warning: openRasterWarningSummary(project.warnings),
  };
}
