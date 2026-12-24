import type { PointerEvent } from 'react';
import { operationNotificationPolicy, type ShowNotification } from '@/lib/platform/notifications';
import type { CanvasDraft } from '@/lib/shell/canvasDraftUndo';
import {
  documentToSourcePoint,
  layerHasLockedAncestry,
  layerHasVisibleAncestry,
  tryDocumentToSourcePoint,
  type RasterLayerGeometry,
} from '@/lib/layer/layerTransform';
import { toolsInFamily } from '@/model/toolRegistry';
import type { Document as EditorDocument } from '@/model/Document';
import type { Guide, GuideOrientation } from '@/model/Guide';
import { activeLayerOf, findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import {
  largestFittingHealDiameter,
  spotHealAutomaticSearchPlan,
  spotHealDabRect,
  spotHealSearchHasRoom,
  spotHealSearchRect,
} from '@/tools/paint/spotHeal';
import type { ToastAction } from '@/ui/canvas/CanvasActionsContext';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import type { DrawableTarget } from '@/ui/canvas/pixelOps/coverage';
import { healLayerIsPlain, turnedHealDabGeometry, type HealSourcePlace } from '@/ui/canvas/pixelOps/healTurnedLayer';
import { paintStrokeCopy } from '@/ui/layout/paintStrokeCopy';
import { cropFrameAtRest } from './useCropPreviewEntry';
import type { CanvasInteraction, TransformInteraction } from './interactionTypes';

export type EditorState = ReturnType<typeof useEditorStore.getState>;
export const RULER_TOP_HEIGHT = 24;
export const RULER_LEFT_WIDTH = 28;
/** Screen px a press must travel before a guide follows it. */
export const GUIDE_DRAG_SLOP_PX = 2;
/** Screen px a drawn crop box must reach; a smaller one is a click. */
export const CROP_CLICK_SLOP = 6;
/** Sideways travel of a Zoom tool Alt-drag that doubles or halves the zoom. */
export const ZOOM_SCRUB_DOUBLE_PX = 120;

export function pointIsOnRulers(point: LocalPoint): boolean {
  return (point.y >= 0 && point.y < RULER_TOP_HEIGHT) || (point.x >= 0 && point.x < RULER_LEFT_WIDTH);
}

/** The guide a drag from here would give; the corner box where the rulers meet gives none. */
export function rulerOrientationAt(point: LocalPoint): GuideOrientation | null {
  if (point.y >= 0 && point.y < RULER_TOP_HEIGHT && point.x >= RULER_LEFT_WIDTH) return 'horizontal';
  return point.x >= 0 && point.x < RULER_LEFT_WIDTH && point.y >= RULER_TOP_HEIGHT ? 'vertical' : null;
}

/** Tools whose drag may start beside the photo and work from where it enters. */
export const OFF_PHOTO_DRAG_TOOLS: ReadonlySet<EditorState['activeTool']> = new Set([
  'brush', 'pencil', 'eraser', 'dodgeBurn', 'sponge', 'blurSharpen', 'smudge', 'gradient', 'quickSelect',
]);

/**
 * Where a stroke starts on its drawable, which may be beside it. A perspective
 * layer must be pressed on: past its vanishing line a point maps to nowhere useful.
 */
export function strokeStartPoint(target: DrawableTarget, docPoint: LocalPoint): LocalPoint | null {
  const point = tryDocumentToSourcePoint(target.layer, docPoint);
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  if (target.layer.quad
    && (point.x < 0 || point.y < 0 || point.x >= target.width || point.y >= target.height)) return null;
  return point;
}

/**
 * Pointer Events reports 0.5 for an active pointer whose device cannot measure
 * pressure. A mouse therefore always paints at the configured size/flow, while
 * touch keeps a non-sentinel reading from pressure-capable hardware. Pen 0.5 is
 * genuine pressure and passes through. A pen reporting 0 is barely touching (the
 * start or tip of a taper), so it paints at the lightest dab the stamper has.
 */
export function pointerPressure(
  event: Pick<PointerEvent<HTMLElement>, 'pointerType' | 'pressure'>,
): number {
  if (event.pointerType === 'mouse') return 1;
  if (event.pointerType === 'pen') return event.pressure > 0 ? event.pressure : 0.05;
  return event.pressure === 0 || event.pressure === 0.5 ? 1 : event.pressure;
}

/**
 * Why a Clone drag painted nothing. The source point is set on the CANVAS, not
 * from the tool button in the rail, and it has two routes there: the Alt-click
 * gesture and the Tool Options “Set source” toggle, which is the only one a
 * tablet can produce. Both are named from one fragment in the copy module, so
 * this refusal cannot drift from the Tool Options recipe that teaches it.
 */
export const cloneSourceRefusalCopy = paintStrokeCopy.cloneSourceRefusal;

/** The Color Picker in Layer mode with no pixel layer selected. */
export const PICKER_NO_PIXEL_LAYER = 'Select a pixel layer to sample';

/** The loupe's readout over fully see-through pixels, where a click picks nothing. */
export const TRANSPARENT_PICK = 'Transparent';

/** Magic Wand in Layer mode when the active layer has no raster pixels. */
export const BUCKET_OUTSIDE_LAYER_HINT = 'That spot is outside the layer. Click on the layer, or switch Sample to All layers.';
export const QUICK_SELECT_FAILED = 'Could not read the photo to select from it. Paint again.';
export const WAND_NO_PIXEL_LAYER_HINT = 'Select a pixel layer, or switch Sample to All layers.';

/** The layer a Layer-mode pick reads: the active pixel layer, locked or not. */
export function pickerSampleLayer(document: EditorDocument | null): Layer | null {
  const layer = activeLayerOf(document);
  return layer?.type === 'raster' ? layer : null;
}

export function showCloneSourceToast(showToast: ShowNotification, documentId: string, message: string, action?: ToastAction) {
  showToast(message, 'info', action, undefined, {
    ...operationNotificationPolicy(documentId, 'info'),
    replaceKey: 'clone-source',
  });
}

/** Offers All layers where This layer has nothing to copy, as on a new empty layer over the photo. */
export function sampleAllLayersAction(document: EditorDocument): ToastAction | undefined {
  if (document.layers.length < 2) return undefined;
  return {
    label: paintStrokeCopy.sampleAllLayers,
    run: () => {
      const live = useEditorStore.getState();
      if (live.document?.id === document.id) live.updateToolOptions({ cloneSampleMerged: true });
    },
  };
}

export function healDabGeometry(
  target: DrawableTarget,
  document: EditorDocument,
  docPoint: LocalPoint,
  sourcePoint: LocalPoint | null,
  sampleMerged: boolean,
  diameter: number,
) {
  if (!healLayerIsPlain(target.layer)) return turnedHealDabGeometry(target, document, docPoint, sourcePoint, sampleMerged, diameter);
  const targetCenter = documentToSourcePoint(target.layer, docPoint);
  const targetRect = spotHealDabRect({ center: targetCenter, width: target.width, height: target.height }, diameter);
  if (!targetRect) return null;

  const center = sampleMerged ? sourcePoint ?? docPoint
    : sourcePoint ? documentToSourcePoint(target.layer, sourcePoint) : targetCenter;
  const { width, height } = sampleMerged ? document : target;
  if (sourcePoint) {
    const sourceRect = spotHealDabRect({ center, width, height }, diameter);
    return sourceRect ? { targetCenter, targetRect, kind: 'sampled' as const, sourceRect, documentShift: undefined } : null;
  }
  const plan = spotHealAutomaticSearchPlan(diameter / 2);
  const searchRect = plan && spotHealSearchRect({ center, width, height }, plan);
  return plan && searchRect ? {
    targetCenter,
    targetRect,
    kind: 'automatic' as const,
    searchRect,
    plan,
    searchTarget: { x: center.x - searchRect.x, y: center.y - searchRect.y },
    reduction: 1,
    sourceFrom: (found: LocalPoint): HealSourcePlace | null => {
      const rect = spotHealDabRect({ center: { x: searchRect.x + found.x, y: searchRect.y + found.y }, width, height }, diameter);
      return rect && { rect };
    },
  } : null;
}

export function healGeometryHasSourceRoom(geometry: ReturnType<typeof healDabGeometry>) {
  if (!geometry) return false;
  if (geometry.kind === 'sampled') return true;
  const { searchRect, searchTarget, plan, reduction } = geometry;
  return spotHealSearchHasRoom({ center: searchTarget, width: searchRect.w / reduction, height: searchRect.h / reduction }, plan);
}

export function healCapacity(diameter: number, geometryAt: (size: number) => ReturnType<typeof healDabGeometry>) {
  return largestFittingHealDiameter(diameter, (size) => geometryAt(size) !== null,
    (size) => healGeometryHasSourceRoom(geometryAt(size)));
}

/** The one step that makes healing possible; text, shape, mask and hidden layers are refused before a stroke starts. */
export function healLayerRefusal(document: EditorDocument, layer: Layer | null): string {
  if (!layer || !layerHasLockedAncestry(document, layer)) return paintStrokeCopy.healSelectLayer;
  return layer.locked ? paintStrokeCopy.healUnlockLayer : paintStrokeCopy.healUnlockGroup;
}

/** What Undo needs to know of the live draft: its steps, and the words after "Undo" in the menu. */
export function canvasDraftOf(live: CanvasInteraction): CanvasDraft | null {
  if (!live) return null;
  switch (live.type) {
    case 'pen': return { kind: live.type, label: 'Pen anchor', points: live.anchors };
    case 'magneticLasso': return { kind: live.type, label: 'Lasso point', points: live.anchors };
    case 'lasso': return live.mode === 'polygon'
      ? { kind: live.mode, label: 'Lasso point', points: live.points }
      : { kind: live.mode, label: 'Selection', points: [live.points] };
    case 'crop': return live.applying || cropFrameAtRest(live) ? null : {
      kind: live.type,
      label: 'Crop box',
      mark: JSON.stringify([live.rect, live.angle ?? 0, live.constrain, live.drawHorizon, live.horizon?.current, live.turn && live.current]),
    };
    case 'marquee': return { kind: live.type, label: 'Selection', points: [live] };
    case 'transform': return { kind: live.type, label: 'Transform', points: [live] };
    case 'gradient': return { kind: live.type, label: 'Gradient', points: [live] };
    case 'shape': return { kind: live.type, label: 'Shape', points: [live] };
    case 'text-placement': return { kind: live.type, label: 'Text box', points: [live] };
    case 'vectorEdit': return { kind: live.type, label: 'Anchor move', points: [live] };
  }
}

/**
 * Raster-mutating gestures that refuse (before any backup/copy side effect)
 * while quick mask is active — the registry's `quick-mask-paused` family.
 *
 * Only brush/pencil/eraser can paint a grayscale mask today — gradient, clone/heal,
 * smudge-family, liquify, and bucket all hard-require a layer target, and
 * dodge/burn/sponge refuse masks — so quick mask routes exactly those three and
 * pauses the rest. Selection tools, move, crop, text, pen, shape, picker, zoom and
 * hand are untouched. The membership is declared once in `src/model/toolRegistry.ts`
 * and read here and by the hint copy, so the refusal and its sentence cannot drift.
 */
export const QUICK_MASK_REFUSED_TOOLS: ReadonlySet<EditorState['activeTool']> = new Set(
  toolsInFamily('quick-mask-paused'),
);

/** Tools whose dabs the GPU evaluates once `Compositor.loadGpuPaint` has fetched the evaluator. */
export const GPU_DAB_TOOLS: ReadonlySet<EditorState['activeTool']> = new Set(['brush', 'pencil', 'eraser', 'clone', 'dodgeBurn', 'sponge', 'blurSharpen']);

/** Tools whose first stroke is pre-warmed on hover: the GPU dab tools plus the stroke tools that stage a backup. */
export const STROKE_BACKUP_WARM_TOOLS: ReadonlySet<EditorState['activeTool']> = new Set([
  ...GPU_DAB_TOOLS,
  'smudge',
  'heal',
]);

/**
 * Every tool that writes a layer's pixels. A Smart Object refuses all of them, which is the entire
 * contract the marker buys — transforms, adjustments, masks, styles, opacity, and blend mode are
 * untouched, because those are already non-destructive here.
 *
 * Gesture admission reports the refusal and keeps drawable geometry available
 * to restore an in-progress stroke after its layer is hidden.
 */
export const LAYER_RASTER_MUTATION_TOOLS: ReadonlySet<EditorState['activeTool']> = new Set([
  ...QUICK_MASK_REFUSED_TOOLS,
  'brush',
  'pencil',
  'eraser',
]);

/**
 * The Color Picker's loupe reads the GPU when the pointer settles on a new
 * pixel (PICKER_LOUPE_SETTLE_MS after the last move) and at most every
 * PICKER_LOUPE_MOVING_MS while it keeps leaving the pixels already read, one
 * fenced read in flight at a time. The read never waits on the GPU (see
 * readPickerPatch), so these bound how fresh the loupe is, not what hovering costs.
 */
export const PICKER_LOUPE_SETTLE_MS = 60;
export const PICKER_LOUPE_MOVING_MS = 250;

export function isProtectedLayerRasterMutationTool(
  activeTool: EditorState['activeTool'],
): boolean {
  return LAYER_RASTER_MUTATION_TOOLS.has(activeTool);
}

export function documentDrawableIsHidden(source: EditorDocument | null, layerId = source?.activeLayerId): boolean {
  if (!source || !layerId) return false;
  const layer = findLayerById(source.layers, layerId);
  return Boolean(layer && !layerHasVisibleAncestry(source, layer));
}

/**
 * A press first settles the stroke save still pending from the last release
 * (`flushPendingRasterCommit`; large drawables read their tiles back
 * asynchronously). That save publishes the same document one revision on,
 * every other field the very object this render planned the press against,
 * so the press is still valid and must not be refused: refusing it dropped a
 * stroke made within a few frames of the last one, but only on photos large
 * enough to save asynchronously. Any other change still refuses the press.
 */
export function documentOnlyAdvancedByStrokeSave(planned: EditorDocument | null, live: EditorDocument | null): boolean {
  if (live === planned) return true;
  if (!planned || !live || live.revision !== planned.revision + 1) return false;
  const liveKeys = Object.keys(live) as (keyof EditorDocument)[];
  if (liveKeys.length !== Object.keys(planned).length) return false;
  return liveKeys.every((key) => key === 'revision' || live[key] === planned[key]);
}

export function drawableBecameHidden(startedIn: EditorDocument | null, layerId: string): boolean {
  const live = useEditorStore.getState().document;
  return live !== startedIn && documentDrawableIsHidden(live, layerId);
}

export function bucketTargetIsBlocked(live: EditorState, candidate: DrawableTarget | null): boolean {
  if (live.quickMaskActive || live.activeTool !== 'bucket' || !live.document || !candidate) {
    return true;
  }
  const liveLayer = activeLayerOf(live.document);
  if (!liveLayer || liveLayer.id !== candidate.layer.id || liveLayer.locked) {
    return true;
  }
  if (documentDrawableIsHidden(live.document, liveLayer.id)) {
    return true;
  }
  if (candidate.kind === 'layer' && (liveLayer.smartObject || liveLayer.text || liveLayer.vector)) {
    return true;
  }
  if (candidate.kind === 'mask' && !liveLayer.hasMask) {
    return true;
  }
  return false;
}

export function quickMaskSelectionChangedInRect(
  base: Selection | null,
  composed: Selection | null,
  width: number,
  height: number,
  dirtyRect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null,
): boolean {
  if (base === composed) return false;
  if (!base || !composed) return true;
  if (base.width !== composed.width || base.height !== composed.height) return true;
  const rect = dirtyRect ?? { x: 0, y: 0, w: width, h: height };
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(width, rect.x + rect.w);
  const y1 = Math.min(height, rect.y + rect.h);
  for (let y = y0; y < y1; y += 1) {
    const row = y * width;
    for (let x = x0; x < x1; x += 1) {
      if (base.data[row + x] !== composed.data[row + x]) return true;
    }
  }
  return false;
}

export const WAND_WORKER_PIXEL_THRESHOLD = 1_000_000;
export const WAND_PROGRESS_HINT_DELAY_MS = 200;
export const GRADIENT_MIN_DRAG_CSS_PIXELS = 4;
/** Screen distance filters click jitter even when zoomed far out. */
export function gradientPressIsDrag(press: LocalPoint, event: { readonly clientX: number; readonly clientY: number }): boolean {
  return Math.hypot(event.clientX - press.x, event.clientY - press.y) >= GRADIENT_MIN_DRAG_CSS_PIXELS;
}
/** Screen travel before a Free Transform press becomes a drag, as for Move: a click on a handle or beside the box changes nothing. */
export const TRANSFORM_MIN_DRAG_CSS_PIXELS = 3;

export function transformPressIsDrag(draft: TransformInteraction, clientX: number, clientY: number): boolean {
  const press = draft.pendingPressClient;
  return !press || Math.hypot(clientX - press.x, clientY - press.y) >= TRANSFORM_MIN_DRAG_CSS_PIXELS;
}

export function snapshotRasterLayerGeometry(layer: Layer): RasterLayerGeometry {
  return {
    offset: { x: layer.offset.x, y: layer.offset.y },
    rotation: layer.rotation,
    size: { w: layer.size.w, h: layer.size.h },
    sourceSize: layerSourceSize(layer),
    quad: layer.quad ?? null,
  };
}

/**
 * How long a move or transform drag must rest before its preview is published
 * to the store (panels then show the live position). While the pointer keeps
 * moving only the canvas draws the preview.
 */
export const DRAG_PREVIEW_REST_PUBLISH_MS = 120;

/** The guides a Crop or Marquee edge snaps to now. Alt bypasses them, as it does for Move. */
export function edgeSnapGuides({ altKey }: { readonly altKey: boolean }): readonly Guide[] {
  const { document, showGuides, snapToGuides } = useEditorStore.getState();
  return document && showGuides && snapToGuides && !altKey ? document.guides : [];
}
