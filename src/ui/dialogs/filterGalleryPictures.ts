import { useEffect, useMemo } from 'react';

import { getOpDefinition, OP_DEFINITIONS, opDisplayLabel } from '@/engine/ops/registry';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import type { SmallPhotoPicture, SmallPhotoVariant } from '@/lib/shell/smallPhotoPictures';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { activeLayerOf, findLayerById } from '@/model/Layer';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { WHOLE_LAYER_FILTER_CATALOG } from '@/ui/canvas/pixelOps/wholeLayerFilterCatalog';
import type { WholeLayerFilterCoverage } from '@/ui/canvas/pixelOps/wholeLayerFilterSelection';
import { adjustmentPictureVariants, neutralStartPreview } from '@/ui/panels/adjust/adjustmentExamples';
import { pictureFrame, type AdjustmentPictureFrame } from '@/ui/panels/adjust/useAdjustmentPictures';
import { SmallPictureShelf, useSmallPhotoPictures, useSmallPicture } from '@/ui/panels/adjust/useSmallPhotoPictures';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

import { scaleFilterPreviewParams } from './filterDialogPreviewParams';
import { filterStartValues, markGrowth } from './filterPatternSize';

/** A picture's box in CSS pixels; `aspect-[5/3]` on the tile. */
const TILE = { width: 140, height: 84 } as const;
/** The tiles a tall window shows before it is scrolled. */
const IN_VIEW = 30;
const PLAIN = 'plain photo';
const NO_VARIANTS: readonly SmallPhotoVariant[] = [];

export interface FilterGalleryTile {
  readonly key: string;
  readonly name: string;
  readonly item: DropdownItem;
  readonly disabled: boolean;
  readonly reason: string | undefined;
  /** A filter that stays live on the layer, by its type; or one the worker works into the pixels, by its method. */
  readonly type?: AdjustmentOpType;
  readonly method?: string;
}
export interface FilterGalleryGroup { readonly label: string; readonly tiles: readonly FilterGalleryTile[] }

const nameKey = (label: string) => label.replace(/…$/u, '').toLowerCase();
const TYPE_BY_NAME = new Map(OP_DEFINITIONS.flatMap(({ label, type }) => [[nameKey(label), type], [nameKey(opDisplayLabel(type)), type]] as const));
const METHOD_BY_NAME = new Map(Object.entries(WHOLE_LAYER_FILTER_CATALOG).map(([method, { label }]) => [nameKey(label), method]));
/** The first two rows: filters that look unlike each other and work on any photo. */
const LEAD = ['glow', 'halftoneImage', 'light-leak', 'lowPolyImage', 'glitch', 'inkSketch', 'pixelSortImage', 'emboss', 'kaleidoscope', 'pixelArtImage'];
/** Then group by group, the ones that change a photo most first. */
const GROUP_ORDER = ['Make It Art', 'Texture & Pixels', 'Distort', 'Sharp and Soft', 'Clean Up', 'Light', 'Color'];

/** Neutral-default tone/color adjustments belong to the Adjust panel, not the one-click filter gallery. */
function isNeutralToneOrColorAdjustment(type: AdjustmentOpType): boolean {
  const { category } = getOpDefinition(type);
  return (category === 'Tone' || category === 'Color') && neutralStartPreview(type) !== null;
}

/** The filter rows of the Filter menu, in its own wish groups and order; neutral tone/color adjustments and non-filters stay out. */
export function filterGalleryGroups(menus: readonly { readonly label: string; readonly items: readonly DropdownItem[] }[]): FilterGalleryGroup[] {
  const rows = menus.find(({ label }) => label === 'Filter')?.items ?? [];
  return rows.flatMap((row) => {
    const tiles = (row.children ?? [row]).flatMap((item): FilterGalleryTile[] => {
      const name = item.label.replace(/…$/u, '');
      const method = METHOD_BY_NAME.get(nameKey(name));
      const original = item.originalLabel ? nameKey(item.originalLabel) : undefined;
      const type = method ? undefined : (TYPE_BY_NAME.get(nameKey(name)) ?? (original ? TYPE_BY_NAME.get(original) : undefined));
      if (!item.onSelect || item.commandId === 'editor.filter.repeat-last-filter' || !(type ?? method)) return [];
      if (type && isNeutralToneOrColorAdjustment(type)) return [];
      const base = { disabled: Boolean(item.disabled || row.disabled), item, name, reason: item.disabledReason ?? row.disabledReason };
      return [type ? { ...base, key: type, type } : { ...base, key: method!, method }];
    });
    return tiles.length > 0 ? [{ label: row.label, tiles }] : [];
  });
}

/** Every filter once, in the order the wall shows them. */
export function filterWallOrder(groups: readonly FilterGalleryGroup[]): readonly FilterGalleryTile[] {
  const place = (label: string) => (GROUP_ORDER.indexOf(label) + GROUP_ORDER.length + 1) % (GROUP_ORDER.length + 1);
  const all = [...groups].sort((a, b) => place(a.label) - place(b.label)).flatMap(({ tiles }) => tiles);
  const lead = LEAD.flatMap((key) => all.find((tile) => tile.key === key) ?? []);
  return [...lead, ...all.filter((tile) => !lead.includes(tile))];
}

/** Settings in the small picture's own pixels, for filters whose usual marks would be too small or too many to see there. */
const PICTURE_PARAMS: Readonly<Record<string, EditorCommandParameters>> = {
  anisotropicSmooth: { iterations: 15, kappa: 30 },
  cannyEdges: { sigma: 0.8 },
  generateNormalMap: { strength: 1 },
  crosshatchImage: { lineWidth: 0.8, spacing: 4 },
  denoiseImage: { h: 100 },
  ditherImage: { colors: 4 },
  halftoneImage: { cellSize: 4 },
  inkSketch: { sigma: 0.7 },
  lowPolyImage: { cellSize: 24 },
  medianDenoise: { radius: 2 },
  oilPaintImage: { radius: 5, tensorRadius: 2 },
  pixelArtImage: { targetSize: 48 },
  quantizeColors: { colors: 6 },
  stippleImage: { density: 0.002, dotRadius: 1.8 },
  superpixelMosaic: { regionSize: 12 },
  surfaceBlur: { radius: 6, rangeSigma: 60 },
  tvDenoise: { iterations: 40, lambda: 40 },
};
/** Facets and dots this large are for a picture on a sharp screen, by its longest edge. On a plain one they shrink with it. */
const DRAWN_FOR: Readonly<Record<string, number>> = { lowPolyImage: 256, stippleImage: 256 };

function pictureParams(method: string, growth: number, sourceEdge: number, edge: number): EditorCommandParameters {
  const own = PICTURE_PARAMS[method];
  return scaleFilterPreviewParams(method, { ...filterStartValues(method, growth), ...own }, own ? DRAWN_FOR[method] ?? edge : sourceEdge, edge);
}

/** The part of the picture the active layer covers: a worker filter changes that layer alone. */
function layerCoverage(document: Document, picture: SmallPhotoPicture): WholeLayerFilterCoverage {
  const layer = activeLayerOf(document);
  if (!layer) return 'none';
  const box = layerContentBounds(layer);
  const scaleX = picture.width / document.width, scaleY = picture.height / document.height;
  const x = Math.max(0, Math.round(box.x * scaleX)), y = Math.max(0, Math.round(box.y * scaleY));
  const w = Math.min(picture.width, Math.round((box.x + box.w) * scaleX)) - x;
  const h = Math.min(picture.height, Math.round((box.y + box.h) * scaleY)) - y;
  if (w <= 0 || h <= 0) return 'none';
  return w === picture.width && h === picture.height ? 'whole' : { rect: { h, w, x, y }, bytes: null };
}

/** The photo wearing each live filter, straight from the canvas's renderer; and the plain photo the worker starts from. */
function useLiveVariants(tiles: readonly FilterGalleryTile[], span: number, blendMode: ReturnType<typeof blendModeOf>): readonly SmallPhotoVariant[] {
  const types = tiles.flatMap(({ type }) => type ?? []).join(' ');
  return useMemo(() => {
    if (!blendMode || span <= 0) return NO_VARIANTS;
    const made = new Map(adjustmentPictureVariants(span).map((variant) => [variant.key, variant]));
    // In the order they stand, so the ones in view come first.
    return [{ key: PLAIN, kind: 'blend', mode: blendMode }, ...types.split(' ').flatMap((type) => made.get(type) ?? [])];
  }, [blendMode, span, types]);
}

const blendModeOf = (document: Document | null) => activeLayerOf(document)?.blendMode;

/** Preview every tile over the whole photo and reveal a hidden active layer (and its hidden groups) so tiles are never blank. */
function galleryPreviewDocument(document: Document | null): Document | null {
  if (!document) return null;
  const hiddenIds = new Set<string>();
  for (let current = activeLayerOf(document); current; current = current.parentId ? findLayerById(document.layers, current.parentId) ?? null : null) {
    if (!current.visible) hiddenIds.add(current.id);
  }
  if (!document.selection && hiddenIds.size === 0) return document;
  return {
    ...document,
    selection: null,
    ...(hiddenIds.size > 0 ? { layers: document.layers.map((layer) => (hiddenIds.has(layer.id) ? { ...layer, visible: true } : layer)) } : {}),
  };
}

/** The gallery's pictures by tile, with the part of the photo they show. Nothing is stored: closing lets them go. */
export function useFilterGalleryPictures(actions: CanvasActions | null, document: Document | null, tiles: readonly FilterGalleryTile[]): {
  readonly frame: AdjustmentPictureFrame | null; readonly live: SmallPictureShelf; readonly worked: SmallPictureShelf;
} {
  const frame = useMemo(() => document && pictureFrame(document), [document]);
  const span = frame?.w ?? 0;
  const variants = useLiveVariants(tiles, span, blendModeOf(document));
  const tile = document && span > 0 ? { height: document.height * TILE.width / span, width: document.width * TILE.width / span } : TILE;
  const wholePhoto = useMemo(() => galleryPreviewDocument(document), [document]);
  const live = useSmallPhotoPictures({
    document: wholePhoto, enabled: variants.length > 0, inView: 1 + tiles.slice(0, IN_VIEW).filter(({ type }) => type).length, layerId: document?.activeLayerId, readSource: actions?.smallPhotoSource, tile, variants,
  });
  const plain = useSmallPicture(live, PLAIN);
  const methods = tiles.flatMap(({ method }) => method ?? []).join(' ');
  const worked = useMemo(() => new SmallPictureShelf(), []);

  useEffect(() => {
    if (plain === undefined || !document || !methods) return undefined;
    const waiting = new Set(methods.split(' '));
    const stop = new AbortController();
    const giveUp = () => { if (!stop.signal.aborted) for (const method of waiting) worked.put(method, null); };
    const draw = async () => {
      const coverage = plain && layerCoverage(document, plain);
      if (!plain || !coverage || coverage === 'none') { giveUp(); return; }
      const { createWholeLayerFilterWorkerHost } = await import('@/ui/canvas/pixelOps/wholeLayerFilterWorkerFactory');
      if (stop.signal.aborted) return;
      const host = createWholeLayerFilterWorkerHost();
      stop.signal.addEventListener('abort', () => host.dispose());
      const { height, width } = plain;
      const preserveAlpha = activeLayerOf(document)?.transparencyLocked === true;
      for (const method of [...waiting]) {
        const params = pictureParams(method, markGrowth(document), Math.max(document.width, document.height), Math.max(width, height));
        const outcome = await host.run({
          coverage, height, identity: host.nextIdentity('filter-gallery', method, 0), method, params,
          pixels: new Uint8ClampedArray(plain.data), preserveAlpha, width,
        });
        if (stop.signal.aborted) return;
        waiting.delete(method);
        worked.put(method, outcome.kind === 'ok' ? { data: new Uint8Array(outcome.data.buffer, outcome.data.byteOffset, outcome.data.byteLength), height, width } : null);
      }
      host.dispose();
    };
    void draw().catch(giveUp);
    return () => { stop.abort(); };
  }, [document, methods, plain, worked]);

  return { frame, live, worked };
}
