import { useEffect, useMemo, useRef, useState } from 'react';

import { opDisplayLabel } from '@/engine/ops/registry';
import { canvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import type { useMenuEffectPreviewBindings } from '@/lib/shell/menuEffectPreview';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { activeLayerOf, createAdjustmentLayer } from '@/model/Layer';
import { insertLayer, insertionIndexAboveActive, parentForNewLayer } from '@/state/layerStateHelpers';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useSmallPhotoPictures, type SmallPictureShelf } from './useSmallPhotoPictures';

type Examples = typeof import('./adjustmentExamples');

/** The box a picture covers, in CSS pixels. */
const TILE = { width: 120, height: 72 } as const;
/** Room round a small layer, so its edge and what lies beneath it both show. */
const MARGIN = 1.3;
/** The part of the photo the pictures show, in document pixels. */
export interface AdjustmentPictureFrame { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
const REST_MS = 120;
const NO_VARIANTS: readonly never[] = [];

/** Loaded with the open list, never at start-up. */
function useExamples(): Examples | null {
  const [examples, setExamples] = useState<Examples | null>(null);
  useEffect(() => {
    let mounted = true;
    // Without them the list still has its drawings and still adds.
    import('./adjustmentExamples').then((module) => { if (mounted) setExamples(module); }, () => undefined);
    return () => { mounted = false; };
  }, []);
  return examples;
}

/** Closes in on a layer that covers only part of the photo, but no nearer than half of it: past that the small copy blurs. */
function pictureFrame(document: Document): AdjustmentPictureFrame {
  const layer = activeLayerOf(document);
  const ratio = TILE.width / TILE.height;
  const widest = Math.min(document.width, document.height * ratio);
  const whole = { x: 0, y: 0, w: document.width, h: document.height };
  const seen = layer && layer.type !== 'group' && layer.type !== 'adjustment' ? layerContentBounds(layer) : whole;
  const w = Math.min(widest, Math.max(widest / 2, seen.w * MARGIN, seen.h * MARGIN * ratio));
  const h = w / ratio;
  const within = (centre: number, size: number, limit: number) => Math.min(limit - size, Math.max(0, centre - size / 2));
  return { x: within(seen.x + seen.w / 2, w, document.width), y: within(seen.y + seen.h / 2, h, document.height), w, h };
}

/** The photo with an empty adjustment layer where adding one would put it, for a layer that takes none itself. */
function withAdjustmentLayer(document: Document): Document {
  const parentId = parentForNewLayer(document);
  // A fixed id: the cache knows a photo by its layers, and a new one each time would draw every picture again.
  const layer = createAdjustmentLayer({ id: 'adjustment-picture:' + document.id, name: '', width: document.width, height: document.height, effects: [], parentId });
  return insertLayer(document, layer, insertionIndexAboveActive(document, parentId));
}

export interface AdjustmentPicturesInput {
  readonly actions: CanvasActions | null;
  readonly binding: ReturnType<typeof useMenuEffectPreviewBindings>;
  readonly canAddToLayer: boolean;
  readonly document: Document | null;
  /** The adjustment the pointer or the arrow keys rest on. */
  readonly tried: AdjustmentOpType | null;
  /** The plain add, for a click that came before the photo tried it. */
  readonly add: (type: AdjustmentOpType) => unknown;
}

/**
 * The Add list's pictures, and the resting one on the photo itself. Lives inside the open list: closing it stops the
 * drawing and lets the pictures go, and the shared cache gives them back while the photo is unchanged.
 */
export function useAdjustmentPictures({ actions, add, binding, canAddToLayer, document, tried }: AdjustmentPicturesInput): { shelf: SmallPictureShelf; frame: AdjustmentPictureFrame | null } {
  const examples = useExamples();
  const frame = useMemo(() => document && pictureFrame(document), [document]);
  const span = frame?.w ?? 0;
  const variants = useMemo(() => examples && span > 0 ? examples.adjustmentPictureVariants(span) : NO_VARIANTS, [examples, span]);
  const pictured = useMemo(() => document && !canAddToLayer ? withAdjustmentLayer(document) : document, [canAddToLayer, document]);
  // The size the whole photo is drawn at so that the frame fills one tile.
  const tile = document && span > 0 ? { width: document.width * TILE.width / span, height: document.height * TILE.width / span } : TILE;
  const shelf = useSmallPhotoPictures({
    enabled: variants.length > 0, document: pictured, layerId: pictured?.activeLayerId,
    readSource: actions?.smallPhotoSource, tile, variants,
  });

  const latest = useRef({ actions, add, binding });
  latest.current = { actions, add, binding };
  const layerId = document?.activeLayerId;
  const revision = document?.revision;
  useEffect(() => {
    // The photo can only try what the layer itself takes; a new adjustment layer has no preview there.
    if (!tried || !examples || !layerId || !canAddToLayer) return undefined;
    let hide: () => void = () => undefined;
    const show = () => {
      const { actions: now, add: addPlain, binding: bind } = latest.current;
      if (!now || canvasDraftPresent()) return;
      const preset = examples.neutralStartPreview(tried);
      if (preset) {
        if (now.previewLookPreset({ kind: 'show', layerId, preset })) hide = () => { latest.current.actions?.previewLookPreset({ kind: 'hide', layerId, presetId: preset.id }); };
        return;
      }
      const { preview } = bind({ type: tried }, opDisplayLabel(tried), () => addPlain(tried));
      if (preview.show()) hide = preview.hide;
    };
    const timer = window.setTimeout(show, REST_MS);
    const leave = () => { window.clearTimeout(timer); hide(); };
    window.addEventListener('blur', leave);
    return () => { window.removeEventListener('blur', leave); leave(); };
  }, [canAddToLayer, examples, layerId, revision, tried]);

  return { shelf, frame };
}
