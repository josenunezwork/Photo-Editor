import { useEffect, useMemo, useState } from 'react';

import { OP_DEFINITIONS, opDisplayLabel } from '@/engine/ops/registry';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import type { SmallPhotoPicture, SmallPhotoVariant } from '@/lib/shell/smallPhotoPictures';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { WHOLE_LAYER_FILTER_CATALOG } from '@/ui/canvas/pixelOps/wholeLayerFilterCatalog';
import type { WholeLayerFilterCoverage } from '@/ui/canvas/pixelOps/wholeLayerFilterSelection';
import { pictureFrame, type AdjustmentPictureFrame } from '@/ui/panels/adjust/useAdjustmentPictures';
import { SmallPictureShelf, useSmallPhotoPictures, useSmallPicture } from '@/ui/panels/adjust/useSmallPhotoPictures';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

import { previewWorkerMethod, scaleFilterPreviewParams } from './filterDialogPreviewParams';

/** A picture's box in CSS pixels; `aspect-[5/3]` on the tile. */
const TILE = { width: 140, height: 84 } as const;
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
/** Image menu groups that hold filters too. */
const IMAGE_GROUPS = new Set(['Repair & Detail', 'Artistic']);

/** The filter rows of the menus, in the menus' own groups and order; a row that is no filter has no tile. */
export function filterGalleryGroups(menus: readonly { readonly label: string; readonly items: readonly DropdownItem[] }[]): FilterGalleryGroup[] {
  const itemsOf = (menu: string) => menus.find(({ label }) => label === menu)?.items ?? [];
  const rows = [...itemsOf('Filter'), ...itemsOf('Image').filter(({ label }) => IMAGE_GROUPS.has(label))];
  return rows.flatMap((row) => {
    const tiles = (row.children ?? [row]).flatMap((item): FilterGalleryTile[] => {
      const name = item.label.replace(/…$/u, '');
      const method = METHOD_BY_NAME.get(nameKey(name));
      // The Filter menu's names are the live filters', the Image groups' the worker's.
      const type = IMAGE_GROUPS.has(row.label) ? undefined : TYPE_BY_NAME.get(nameKey(name));
      if (!item.onSelect || item.commandId === 'editor.filter.repeat-last-filter' || !(type ?? method)) return [];
      const base = { disabled: Boolean(item.disabled || row.disabled), item, name, reason: item.disabledReason ?? row.disabledReason };
      return [type ? { ...base, key: type, type } : { ...base, key: method!, method }];
    });
    return tiles.length > 0 ? [{ label: row.label, tiles }] : [];
  });
}

/** Settings in the small picture's own pixels, for filters whose usual marks would be too small or too many to see there. */
const PICTURE_PARAMS: Readonly<Record<string, EditorCommandParameters>> = {
  anisotropicSmooth: { iterations: 20, kappa: 60 },
  cannyEdges: { sigma: 0.8 },
  crosshatchImage: { lineWidth: 0.8, spacing: 4 },
  denoiseImage: { h: 100 },
  ditherImage: { colors: 4 },
  generateNormalMap: { strength: 1 },
  halftoneImage: { cellSize: 4 },
  inkSketch: { sigma: 0.7 },
  lowPolyImage: { cellSize: 10 },
  medianDenoise: { radius: 2 },
  oilPaintImage: { radius: 5, tensorRadius: 2 },
  pixelArtImage: { targetSize: 48 },
  quantizeColors: { colors: 6 },
  stippleImage: { density: 0.12, dotRadius: 0.7 },
  superpixelMosaic: { regionSize: 16 },
  surfaceBlur: { radius: 6, rangeSigma: 60 },
  tvDenoise: { iterations: 40, lambda: 40 },
};

function pictureParams(method: string, sourceEdge: number, edge: number): EditorCommandParameters {
  const own = PICTURE_PARAMS[method];
  return scaleFilterPreviewParams(method, { ...WHOLE_LAYER_FILTER_PARAMS[method]?.defaults, ...own }, own ? edge : sourceEdge, edge);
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
function useLiveVariants(groups: readonly FilterGalleryGroup[], span: number, blendMode: ReturnType<typeof blendModeOf>): readonly SmallPhotoVariant[] {
  const [examples, setExamples] = useState<typeof import('@/ui/panels/adjust/adjustmentExamples') | null>(null);
  useEffect(() => {
    let mounted = true;
    import('@/ui/panels/adjust/adjustmentExamples').then((module) => { if (mounted) setExamples(module); }, () => undefined);
    return () => { mounted = false; };
  }, []);
  const types = groups.flatMap(({ tiles }) => tiles.flatMap(({ type }) => type ?? [])).join(' ');
  return useMemo(() => {
    if (!examples || !blendMode || span <= 0) return NO_VARIANTS;
    const made = new Map(examples.adjustmentPictureVariants(span).map((variant) => [variant.key, variant]));
    // In the order they stand, so the ones in view come first.
    return [{ key: PLAIN, kind: 'blend', mode: blendMode }, ...types.split(' ').flatMap((type) => made.get(type) ?? [])];
  }, [blendMode, examples, span, types]);
}

const blendModeOf = (document: Document | null) => activeLayerOf(document)?.blendMode;

/** The gallery's pictures by tile, with the part of the photo they show. Nothing is stored: closing lets them go. */
export function useFilterGalleryPictures(actions: CanvasActions | null, document: Document | null, groups: readonly FilterGalleryGroup[]): {
  readonly frame: AdjustmentPictureFrame | null; readonly live: SmallPictureShelf; readonly worked: SmallPictureShelf;
} {
  const frame = useMemo(() => document && pictureFrame(document), [document]);
  const span = frame?.w ?? 0;
  const variants = useLiveVariants(groups, span, blendModeOf(document));
  const tile = document && span > 0 ? { height: document.height * TILE.width / span, width: document.width * TILE.width / span } : TILE;
  const live = useSmallPhotoPictures({
    document, enabled: variants.length > 0, layerId: document?.activeLayerId, readSource: actions?.smallPhotoSource, tile, variants,
  });
  const plain = useSmallPicture(live, PLAIN);
  const methods = groups.flatMap(({ tiles }) => tiles.flatMap(({ method }) => method ?? [])).join(' ');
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
      for (const method of [...waiting]) {
        const params = pictureParams(method, Math.max(document.width, document.height), Math.max(width, height));
        const outcome = await host.run({
          coverage, height, identity: host.nextIdentity('filter-gallery', method, 0), method: previewWorkerMethod(method, params), params,
          pixels: new Uint8ClampedArray(plain.data), width,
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
