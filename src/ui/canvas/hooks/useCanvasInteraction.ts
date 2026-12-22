import { announceAskArea } from '@/ui/canvas/canvasContextMenu';
import { CLIPBOARD_COPY } from '@/lib/clipboard/clipboardCopy';
import { selectionLoadFailure } from '@/ui/canvas/busyOverlayCopy';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import type { Command } from '@/state/history';
import { paintBackgroundColor, paintForegroundColor } from '@/state/slices/workspaceSlice';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
  type PointerEvent,
} from 'react';
import { useNativeWheelRef } from '@/ui/hooks/useNativeWheelRef';
import { publishHeldCombineMode } from '@/lib/selection/heldCombineMode';
import { preloadSelectionOutline } from '@/ui/canvas/overlay/useSelectionOutline';
import type { SelectionCombineMode } from '@/model/Selection';
import {
  beginLassoSelectionGesture,
  beginMarqueeSelectionGesture,
  combineModeWithSelection,
  effectiveLassoCombineMode,
  isSelectionTool,
  quickSelectCombineMode,
  resolveMarqueeDragConstraints,
  resolveModifierCombineMode,
  resolvePolygonAngleLock,
  snapPointToAngle,
  selectionCursorClass,
  selectionGestureCombineMode,
  stepMarqueeDrag,
  type LassoGestureState,
  type MarqueeGestureState,
  type SelectionModifierKeys,
} from '@/lib/selection/selectionInteraction';

import type { Compositor, PaintImageEncoding } from '@/engine/Compositor';
import {
  filterTileRectsByCoverage,
  GPU_COVERAGE_BLEED_PX,
  mergeContiguousTileRects,
  pruneIdenticalRawTextureTilePairs,
  RASTER_HISTORY_TILE_SIZE,
  rawTextureTilesByteLength,
  STROKE_HISTORY_SUBTILE_SIZE,
  tightenTileRectsByCoverage,
  tileRectsForDirtyRect,
} from '@/engine/gl/rasterTileRects';
import { EDITOR_ACTION_ERROR_COPY as EDITOR_ERROR } from '@/ui/canvas/editorActionErrorCopy';
import { liveContentRefusal, maskSelectedRefusal, showLayerAction } from './paintRefusal';
import { operationNotificationPolicy, type ShowNotification } from '@/lib/platform/notifications';
import type { DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import {
  DEFAULT_GUIDE_SNAP_THRESHOLD_PX,
  guidePositionInBounds,
  nudgeGuide,
  snapPointToGuides,
  snapRectToGuides,
  snapResizeDeltaToGuides,
  type RectGuideSnap,
} from '@/lib/shell/guides';
import { noteCanvasDraft, registerCanvasDraftUndo, takeBackCanvasDraft, type CanvasDraft, type RestoreCanvasDraft } from '@/lib/shell/canvasDraftUndo';
import { createOncePerFrame, type OncePerFrame } from '@/lib/platform/oncePerFrame';
import { layerSnapMarks, nearestGuideTarget, nextGuideSnapMarks } from '@/lib/shell/guideSnap';
import { editorSurfaceKeysSuspended, isAutomationWorkspaceTarget, isEditableTarget } from '@/lib/shell/keymap';
import { isRenderableQuad } from '@/lib/homography';
import {
  documentToSourcePoint,
  layerHasLockedAncestry,
  layerHasVisibleAncestry,
  prepareSourceToDocumentPoint,
  sourceSelectionToDocumentOwned,
  sourceToDocumentPoint,
  tryDocumentToSourcePoint,
  type RasterLayerGeometry,
} from '@/lib/layer/layerTransform';
import { hexToRgba, lumaSrgb, rgbaToHex, rgbaToLinearTuple, type RgbaColor } from '@/lib/color/color';
import { penAnchorWithSymmetricHandles, penDraftCanClose, penDraftRetakesLast, penDraftToVectorPath, penPathFillShows } from '@/lib/shell/penDraft';
import {
  anchorAt,
  isReasonablePoint,
  moveVectorAnchor,
  moveVectorHandle,
  reconcileAnchorRef,
} from '@/lib/vector/vectorPathEdit';
import { hitTestProjectedVectorAnchors, projectVectorAnchors } from '@/lib/vector/vectorPathProjection';
import { DELETE_VECTOR_ANCHOR_BLOCKED, deleteVectorAnchor } from '@/lib/vector/vectorPathEdit';
import { nudgeVectorAnchorInDocument } from '@/lib/vector/vectorAnchorNudge';
import { toolHasFamily, toolsInFamily, type ToolId } from '@/model/toolRegistry';
import { shortcutPlatform } from '@/lib/shell/shortcutLabels';
import { GRADIENT_TARGET_REQUIRED_TOAST, QUICK_MASK_LAYER_EDIT_REFUSAL, QUICK_MASK_REFUSAL_HINT } from '@/lib/shell/toolHints';
import { HIDDEN_DRAWABLE_EDIT_NOTICE } from '@/ui/canvas/pixelOps/drawableEditCopy';
import { viewportForPinch } from '@/lib/shell/touchGesture';
import { glideViewportChange } from '@/lib/shell/viewportGlide';
import { nextZoomPercent, snapZoomStep, type ZoomStepDirection } from '@/lib/shell/viewportZoom';
import { fitToWindowViewport, hasMeasuredCanvas } from '@/state/slices/viewportSlice';
import { clampSizedRectWithinBounds, fixedSizeRect, moveRectWithinBounds, snapRectToPixels } from '@/lib/rect';
import type { PixelBuffer as ExportPixelBuffer } from '@/lib/export/encode';
import type { PaintCoverageEffect, Viewport } from '@/model/EditorValueTypes';
import { bumpRevision, updateLayer, type Document as EditorDocument } from '@/model/Document';
import type { Guide, GuideOrientation } from '@/model/Guide';
import { activeLayerOf, createId, findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import {
  applyFeatherRadius,
  combineSelectionsOwned,
  rasterizeEllipse,
  rasterizePolygon,
  rasterizeRectangle,
  selectionValueAt,
  type PointShape,
  type Selection,
  type RectShape,
} from '@/model/Selection';
import {
  attachCombinedSelectionBlockSummary,
  attachSelectionBlockSummary,
  buildSelectionBlockSummary,
} from '@/model/selectionBlockSummary';
import type { BlendMode } from '@/model/types';
import { createVectorFill, createVectorStroke, type VectorFill, type VectorStroke } from '@/model/VectorContent';
import { normalizeVectorHexColor } from '@/lib/vector/vectorLayer';
import { flushPendingRasterCommit, hasPendingRasterCommit, registerLiveRasterGesture, registerPendingRasterCommit, useEditorStore, type CompletedResourceCommandOptions, type LayerResourceBridge } from '@/state/editorStore';
import {
  allStrokeDabs,
  beginBrushStroke,
  clearPendingStrokeBounds,
  combinedStrokeCoveredGridTileRects,
  combinedStrokeDirtyRect,
  combinedPendingStrokeDirtyRect,
  combinedStrokeTightTileRects,
  consumePendingStrokeDabs,
  coverageToTextureBytes,
  coverageToTextureBytesRegion,
  extendBrushStroke,
  forkBrushStroke,
  joinBrushStroke,
  settleJoinedStroke,
  strokeCoverageSource,
  strokeCoverageStore,
  strokeDirtyRect,
  selectionClipTexelShift,
  strokeHasCoverage,
  strokeSelectionClip,
  strokePendingDirtyRect,
  type BrushOptions,
  type BrushSample,
  type BrushStroke,
  type StrokeCoverageStore,
} from '@/tools/paint/brush';
import { cloneSampleOffset } from '@/tools/paint/clone';
import { convolveCenterWeight } from '@/tools/paint/convolve';
import { healStrokeTileRects, HealStrokeDabs, HealStrokeSpacing, HealStrokeTiles } from '@/ui/canvas/pixelOps/healStroke';
import { HealStrokePixels } from '@/ui/canvas/pixelOps/healStrokePixels';
import { brushCursorMetrics } from '@/lib/shell/brushCursor';
import { healEffectiveDiameter } from '@/lib/shell/healReadout';
import { cloneSourceBufferPoint, cloneSourcePoint } from '@/lib/shell/cloneSource';
import { blendHealChannel, blendHealPixelOver, healRegion, preloadHealWasm } from '@/tools/paint/heal';
import { useCanvasDragUndo } from './useCanvasDragUndo';
import { useHealWasmPreload } from './useHealWasmPreload';
import { findSpotHealSource, largestFittingHealDiameter, spotHealAutomaticSearchPlan, spotHealDabRect, spotHealSearchHasRoom, spotHealSearchRect, spotHealSourceRegionIsOpaque } from '@/tools/paint/spotHeal';
import { applyLiquifyPath as applyLiquifyFieldPath, createLiquifyField, liquifyFieldPixelBounds, liquifyGridSize, type LiquifyDirtyRegion } from '@/tools/paint/liquify';
import { createSmoother, flushSmoother, smoothPath, type StrokeSmoother } from '@/tools/paint/strokeSmoothing';
import {
  beginSmudgeStroke,
  consumeSmudgePendingRegion,
  extendSmudgeStroke,
  materializeSmudgePixels,
  smudgeStrokeDirtyRect,
  smudgeStrokeTouchedTileRects,
  type SmudgeOptions,
} from '@/tools/paint/smudge';
import { mirrorBrushOptions, mirrorSourceSamples, normalizeRadialSymmetrySegments } from '@/tools/paint/symmetry';
import {
  type WandSelectOptions,
} from '@/tools/select/fuzzy';
import { SelectionSourceCache } from '@/tools/select/selectionSourceCache';
import { clipFillPreview } from '@/tools/select/fillPreview';
import { createWandPreviewScheduler, wandSamplePoint, type WandPreviewRequest, type WandPreviewScheduler } from '@/tools/select/wandPreviewScheduler';
import { loadWandSelectionMath, wandSelectionMathIfLoaded } from '@/tools/select/wandSelectionMathLoader';
import type { WandSelectWorkerHost } from '@/tools/select/wandSelectWorkerHost';
import {
  DEFAULT_DECIMATION_TOLERANCE,
  LivewireWorkerHost,
  buildCostMap,
  computeLivewireLinkField,
  decimatePath,
  livewireRegion,
  regionContainsPoint,
  regionExceedsBudget,
  traceLivewirePath,
  type LivewireLinkField,
  type LivewireRegion,
} from '@/tools/select/livewire';
import { composeQuickMaskSelection, type QuickMaskStrokeSession } from '@/tools/paint/quickMaskStroke';
import { BoundedRegionPixelOpIntegrityError, commitBoundedRegionPixelOpTransaction } from '@/ui/canvas/pixelOps/boundedRegionPixelOpTransaction';

import { layerContentCorners, layerContentSourceBox } from '@/lib/layer/layerContentBounds';
import { layerContentRotatedTo, layerWithContentCorners, layerWithContentFrame } from '@/lib/layer/layerContentGeometry';
import { frameAngle, frameSize, layerSetFrame, layerSetTarget, mapBetweenFrames, mappedLayerSet } from '@/lib/layer/layerSetTransform';
import { commitLayerSetMap } from '@/state/layerSetTransform';
import { detectUniformTextCornerScale } from '@/state/textStateHelpers';
import type { OpenImageFileOptions, ToastAction } from '@/ui/canvas/CanvasActionsContext';
import { sessionCropRatio, useCropSession } from '@/tools/cropSession';
import { cropOutputRect, cropTurnAngle, drawnCropRect, horizonAngle, moveConstrainedRotatedCrop, resizedCropRect, slideRotatedCrop } from '@/tools/cropGeometry';
import type { CropPreviewCompletion } from '@/ui/canvas/overlay/CropActionStrip';
import { draggedCornerRadius, hitCornerGrip, rectCornerGrips, roundedRectOf, withCornerRadius } from '@/lib/vector/rectCorners';
import { VECTOR_GRAB_RADIUS_SCREEN_PX } from '@/ui/canvas/overlay/hoveredHandle';
import {
  clampRectToDocument,
  cornersRotated,
  cornersTranslated,
  cornersWithMovedCorner,
  cornersScaledFromHandle,
  cropCursorClass,
  cropPressTurns,
  cropTurnCursor,
  cursorClassForTransformHandle,
  turningCursorClass,
  hitCropTarget,
  hitTransformHandle,
  layerRect,
  normalizedRect,
  quadCentroid,
  rectCenter,
  rectHasArea,
  shapeDragHasExtent,
  shapeDragRect,
  snappedRotation,
  stepPlacementDrag,
  transformCorners,
  type LocalPoint,
  type TransformCorners,
} from '@/ui/canvas/geometry/rectTransform';
import { applyBucketFillToDrawable, bucketFillCoverage, bucketFillCoverageToFullBytes, bucketFillCoverageToRectBytes } from '@/ui/canvas/pixelOps/bucketFillCoverage';
import { computeBucketFillRegion } from '@/ui/canvas/pixelOps/bucketFillRegion';
import {
  eraseCoverageForTarget,
  hasVisibleAlpha,
  samplePixels,
  selectionValue,
  type DrawableTarget,
} from '@/ui/canvas/pixelOps/coverage';
import { pickableColor, pickerSampleWindow } from '@/ui/canvas/pixelOps/pickerSample';
import { applySelectionEdit } from '@/ui/canvas/pixelOps/selectionEdit';
import { lockedTextLayerEditRefusalMessage } from '@/ui/canvas/textEditCopy';
// The clone/heal source sentences are shared with the Tool Options control that
// arms the gesture, so they live in that surface's copy module — a leaf with no
// runtime of its own — rather than being written twice.
import { paintStrokeCopy } from '@/ui/layout/paintStrokeCopy';
import {
  createCompatibleRegionTileDiffCommandParts,
  fullLayerHistoryBytes,
  drawableMatchesBackup,
  imagePixelsRegion,
  planRegionTileHistoryFromRects,
  regionTileRects,
  regionTilesAreCheaper,
  tileRectsArea,
  type PixelRegionRect,
  type RegionTileDiff,
  type RegionTileHistoryPlan,
  type TileCaptureRect,
} from '@/ui/canvas/pixelOps/regionTileHistory';
import {
  brushStampOptions,
  cloneFramePixels,
  clonePixelsFromStroke,
  coverageEffectForTool,
  convolveFramePixels,
  convolveWholeDrawablePixels,
  coverageFlushFingerprint,
  healPixelsFromStroke,
  spotHealLayerIsEligible,
} from '@/ui/canvas/pixelOps/strokeSamples';
import {
  aspectRatioPresetValue,
  cancelledCropDragRect,
  isZoomClick,
  lassoPressIsClick,
  pressMovesSelection,
  selectionMoveDelta,
  translateSelectionMask,
  documentGuideSnapTargets,
  guideCoordinate,
  joinMagneticSegments,
  layersAtDocumentPoint,
  moveDragStarted,
  moveOutlines,
  lockedTextLayerAtDocumentPoint,
  lassoStartVertexClose,
  magneticSegmentEndsClose,
  snapAngleEndpoint,
  strokeAxisPoint,
  type StrokeAxisLock,
  moveTargetLayer,
  moveHistoryLabel,
  moveSelectionIds,
  moveTargetOffsets,
  moveTargetVisibleBounds,
  nearestGuideAtPoint,
  textLayerAtDocumentPoint,
  updateMovedLayerOffsets,
} from './gestureGeometry';
import { placementSnapLines, snapPlacementPoint } from './placementSnap';
import { nextWheelRun, panWithinReach, queueWheelStep, wheelStep, type WheelRun, type WheelStep } from './canvasNavigation';
import { useCanvasInteractionState, type CanvasInteractionState } from './useCanvasInteractionState';
import { clipboardPasteErrorMessage, useCanvasKeyboardInteraction } from './useCanvasKeyboardInteraction';
import { isCanvasToolTarget } from './useCanvasPointerBoundary';
import { useCropPutAway } from './useCropPutAway';
import { TINY_BRUSH_RADIUS } from '@/ui/canvas/overlay/brushRing';
import { requestGuideEdit } from '@/ui/canvas/overlay/guideEditRequest';
import { useCanvasPointerCoordinates } from './useCanvasPointerCoordinates';
import type { ZoomRegionGesturePort } from './useZoomRegionGesture';
import { trackLineStart, CANVAS_PRESS_FOCUS, type StraightPaintGesturePort } from './useStraightPaintGesture';
import { copyDrawableTarget, restoreDrawableTarget, useDrawableTarget } from './useDrawableTarget';
import type { GradientLine } from '@/tools/paint/gradient';
import { useGradientEdit, type GradientEditControls } from './useGradientEdit';
import { useQuickSelectGesture, type QuickSelectGesturePorts } from './useQuickSelectGesture';
import { ALT_EYEDROPPER_TOOLS, toolCursorClass } from './toolCursor';
import { DEFAULT_CANVAS_INK, readCanvasInk } from '@/ui/canvas/overlay/canvasInk';
import { useBrushAdjustGesture } from './useBrushAdjustGesture';
import { useStrokeCatchUp, type SmoothedStroke } from './useStrokeCatchUp';
import { steppedDraft, takeBackDraftPoint, type SteppedDraft } from './canvasDraftSteps';
import { hidePointerReadout, placeBesidePointer } from './pointerReadout';
import { moveDistanceText } from '@/ui/canvas/canvasHudText';
import { alignMoveDrag } from './moveAlignment';
import { paintPickerLoupe, patchCovers, PICKER_PATCH_SIZE, pickerPatch, rgbReadout, samplePatch, type PickerPatch, type PickerSurfacePoint } from './pickerLoupe';
import { useTransformRotating } from '@/ui/canvas/transformRotating';
import { moveRefusedByLock, toolPressBlock, type ToolPressBlock } from './toolPressBlock';
import { toolPressBlockCopy } from './toolPressBlockCopy';
import type {
  CanvasInteraction,
  CloneSession,
  ConvolveSession,
  GuideDragSession,
  InlineTextEditState,
  InlineTextPress,
  LiquifySession,
  MagneticLassoInteraction,
  PanState,
  PenDraftAnchor,
  PenInteraction,
  RasterFrameFlush,
  SmudgeSession,
  TransformInteraction,
} from './interactionTypes';
// ─────────────────────────────────────────────────────────────────────────────
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Shared gesture policies         — Constants, pressure normalization, refusal gates, and brush defaults precede raster side effects.
//   2. Raster session lifecycle        — Lifecycle grammar, shared settlement, and phase ports preserve pointer, ref, and history ordering.
//   3. Concrete raster machines        — Clone, convolve, smudge, and liquify keep distinct readback, preview, footprint, and history rules.
//   4. Interaction contracts            — Ports, the ring seam, the result surface, and the re-export of the three input sub-hooks.
//   5. Tool session types               — The magnetic livewire cache, its path request and result, and the brush flush fingerprint state.
//   6. Gesture transaction coordinator  — One closure preserves preview lineage, dispatch priority, cancellation, commit, and cursor state.
// Search for "── N." to jump. Readers that parse this file as text: vectorEditInteraction.test.ts, protectedLayerGesture.test.ts, transformCommitPredecessor.test.ts, nudgeListenerPhase.test.ts, ../manualDocumentGeometryHistory.test.ts, ../segmentation-lazy/circleItConsent.contract.test.ts.
// 2026-09-16 (ADR 0068 §2 addendum): §4's three input sub-hooks are now
// useCanvasKeyboardInteraction.ts, useCanvasPointerCoordinates.ts and
// useCanvasInteractionState.ts (the last re-exported here under the name CanvasView imports);
// §5's pure helpers are gestureGeometry.ts and ../pixelOps/strokeSamples.ts, both with direct
// tests. A chmod-000 probe of this file failed 40 suites — 38 are real readers (13 repo-wide
// walkers, 12 text readers named above plus this list's own additions, 11 importers) — so run the
// probe, not grep, before moving anything else out.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Shared gesture policies ───────────────────────────────────────────────

type EditorState = ReturnType<typeof useEditorStore.getState>;
const RULER_TOP_HEIGHT = 24;
const RULER_LEFT_WIDTH = 28;
/** Screen px a press must travel before a guide follows it. */
const GUIDE_DRAG_SLOP_PX = 2;
/** Screen px a drawn crop box must reach; a smaller one is a click. */
const CROP_CLICK_SLOP = 6;
/** Sideways travel of a Zoom tool Alt-drag that doubles or halves the zoom. */
const ZOOM_SCRUB_DOUBLE_PX = 120;

function pointIsOnRulers(point: LocalPoint): boolean {
  return (point.y >= 0 && point.y < RULER_TOP_HEIGHT) || (point.x >= 0 && point.x < RULER_LEFT_WIDTH);
}

/** The guide a drag from here would give; the corner box where the rulers meet gives none. */
function rulerOrientationAt(point: LocalPoint): GuideOrientation | null {
  if (point.y >= 0 && point.y < RULER_TOP_HEIGHT && point.x >= RULER_LEFT_WIDTH) return 'horizontal';
  return point.x >= 0 && point.x < RULER_LEFT_WIDTH && point.y >= RULER_TOP_HEIGHT ? 'vertical' : null;
}

/** Tools whose drag may start beside the photo and work from where it enters. */
const OFF_PHOTO_DRAG_TOOLS: ReadonlySet<EditorState['activeTool']> = new Set([
  'brush', 'pencil', 'eraser', 'dodgeBurn', 'sponge', 'blurSharpen', 'smudge', 'gradient', 'quickSelect',
]);

/**
 * Where a stroke starts on its drawable, which may be beside it. A perspective
 * layer must be pressed on: past its vanishing line a point maps to nowhere useful.
 */
function strokeStartPoint(target: DrawableTarget, docPoint: LocalPoint): LocalPoint | null {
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
const TRANSPARENT_PICK = 'Transparent';

/** Magic Wand in Layer mode when the active layer has no raster pixels. */
export const BUCKET_OUTSIDE_LAYER_HINT = 'That spot is outside the layer. Click on the layer, or switch Sample to All layers.';
const QUICK_SELECT_FAILED = 'Could not read the photo to select from it. Paint again.';
export const WAND_NO_PIXEL_LAYER_HINT = 'Select a pixel layer, or switch Sample to All layers.';

/** The layer a Layer-mode pick reads: the active pixel layer, locked or not. */
export function pickerSampleLayer(document: EditorDocument | null): Layer | null {
  const layer = activeLayerOf(document);
  return layer?.type === 'raster' ? layer : null;
}

function showCloneSourceToast(showToast: ShowNotification, documentId: string, message: string, action?: ToastAction) {
  showToast(message, 'info', action, undefined, {
    ...operationNotificationPolicy(documentId, 'info'),
    replaceKey: 'clone-source',
  });
}

/** Offers All layers where This layer has nothing to copy, as on a new empty layer over the photo. */
function sampleAllLayersAction(document: EditorDocument): ToastAction | undefined {
  if (document.layers.length < 2) return undefined;
  return {
    label: paintStrokeCopy.sampleAllLayers,
    run: () => {
      const live = useEditorStore.getState();
      if (live.document?.id === document.id) live.updateToolOptions({ cloneSampleMerged: true });
    },
  };
}

function healDabGeometry(
  target: DrawableTarget,
  document: EditorDocument,
  docPoint: LocalPoint,
  sourcePoint: LocalPoint | null,
  sampleMerged: boolean,
  diameter: number,
) {
  const targetCenter = documentToSourcePoint(target.layer, docPoint);
  const targetRect = spotHealDabRect({ center: targetCenter, width: target.width, height: target.height }, diameter);
  if (!targetRect) return null;

  const center = sampleMerged ? sourcePoint ?? docPoint
    : sourcePoint ? documentToSourcePoint(target.layer, sourcePoint) : targetCenter;
  const { width, height } = sampleMerged ? document : target;
  if (sourcePoint) {
    const sourceRect = spotHealDabRect({ center, width, height }, diameter);
    return sourceRect ? { targetCenter, targetRect, kind: 'sampled' as const, sourceRect } : null;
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
  } : null;
}

function healGeometryHasSourceRoom(geometry: ReturnType<typeof healDabGeometry>) {
  if (!geometry) return false;
  if (geometry.kind === 'sampled') return true;
  const { searchRect, searchTarget, plan } = geometry;
  return spotHealSearchHasRoom({ center: searchTarget, width: searchRect.w, height: searchRect.h }, plan);
}

function healCapacity(diameter: number, geometryAt: (size: number) => ReturnType<typeof healDabGeometry>) {
  return largestFittingHealDiameter(diameter, (size) => geometryAt(size) !== null,
    (size) => healGeometryHasSourceRoom(geometryAt(size)));
}

/** What Undo needs to know of the live draft: its steps, and the words after "Undo" in the menu. */
function canvasDraftOf(live: CanvasInteraction): CanvasDraft | null {
  if (!live) return null;
  switch (live.type) {
    case 'pen': return { kind: live.type, label: 'Pen anchor', points: live.anchors };
    case 'magneticLasso': return { kind: live.type, label: 'Lasso point', points: live.anchors };
    case 'lasso': return live.mode === 'polygon'
      ? { kind: live.mode, label: 'Lasso point', points: live.points }
      : { kind: live.mode, label: 'Selection', points: [live.points] };
    case 'crop': return {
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
const QUICK_MASK_REFUSED_TOOLS: ReadonlySet<EditorState['activeTool']> = new Set(
  toolsInFamily('quick-mask-paused'),
);

/** Tools whose dabs the GPU evaluates once `Compositor.loadGpuPaint` has fetched the evaluator. */
const GPU_DAB_TOOLS: ReadonlySet<EditorState['activeTool']> = new Set(['brush', 'pencil', 'eraser', 'clone', 'dodgeBurn', 'sponge', 'blurSharpen']);

/** Tools whose first stroke is pre-warmed on hover: the GPU dab tools plus the stroke tools that stage a backup. */
const STROKE_BACKUP_WARM_TOOLS: ReadonlySet<EditorState['activeTool']> = new Set([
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
const LAYER_RASTER_MUTATION_TOOLS: ReadonlySet<EditorState['activeTool']> = new Set([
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
const PICKER_LOUPE_SETTLE_MS = 60;
const PICKER_LOUPE_MOVING_MS = 250;

export function isProtectedLayerRasterMutationTool(
  activeTool: EditorState['activeTool'],
): boolean {
  return LAYER_RASTER_MUTATION_TOOLS.has(activeTool);
}

function documentDrawableIsHidden(source: EditorDocument | null, layerId = source?.activeLayerId): boolean {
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

function drawableBecameHidden(startedIn: EditorDocument | null, layerId: string): boolean {
  const live = useEditorStore.getState().document;
  return live !== startedIn && documentDrawableIsHidden(live, layerId);
}

function bucketTargetIsBlocked(live: EditorState, candidate: DrawableTarget | null): boolean {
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

function quickMaskSelectionChangedInRect(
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

interface CoalescedDocSample {
  readonly docPoint: LocalPoint;
  readonly pressure: number;
}

interface PendingAsyncTileCommit {
  settleSync: () => void;
  cancel: () => void;
}

interface PaintFrameFlushPort {
  readonly dirtyRef: MutableRefObject<boolean>;
  readonly schedulePaintFrameFlush?: (flush: () => void) => void;
  readonly presentPaintFrameNow?: () => void;
  readonly pendingAsyncCommitRef: MutableRefObject<PendingAsyncTileCommit | null>;
}

function rasterFrameFlush(
  portRef: MutableRefObject<PaintFrameFlushPort> | undefined,
  isActive: () => boolean,
): RasterFrameFlush | null {
  if (!portRef) return null;
  const port = portRef.current;
  return {
    flushedOnce: false,
    pendingFrameFlush: false,
    dirtyRef: port.dirtyRef,
    scheduleFrameFlush: port.schedulePaintFrameFlush,
    presentNow: port.presentPaintFrameNow,
    pendingAsyncCommitRef: port.pendingAsyncCommitRef,
    isActive,
  };
}

function scheduleRasterFrame(
  flush: RasterFrameFlush | null | undefined,
  layerId: string,
  forceSync: boolean,
  run: () => void,
): boolean {
  if (!flush || forceSync || !flush.flushedOnce || !flush.scheduleFrameFlush) return false;
  if (!flush.pendingFrameFlush) {
    flush.pendingFrameFlush = true;
    const queuedIn = useEditorStore.getState().document;
    flush.scheduleFrameFlush(() => {
      flush.pendingFrameFlush = false;
      if (!flush.isActive() || drawableBecameHidden(queuedIn, layerId)) return;
      run();
    });
  }
  return true;
}

function completeRasterFrameFlush(
  flush: RasterFrameFlush | null | undefined,
  wasFlushedOnce: boolean,
  presentAfter: boolean,
): void {
  if (!flush) return;
  flush.flushedOnce = true;
  if (presentAfter && wasFlushedOnce) flush.presentNow?.();
}

const coalescedDocSamples = new WeakMap<PointerEvent<HTMLElement>, readonly CoalescedDocSample[]>();
const GPU_CLONE_VISIBLE_SENTINEL = new Uint8Array([0, 0, 0, 255]);
const GPU_CLONE_EMPTY_SENTINEL = new Uint8Array(4);

function populateCoalescedDocSamples(
  event: PointerEvent<HTMLElement>,
  getLocalPoint: (clientX: number, clientY: number) => LocalPoint,
  screenToDocument: (point: LocalPoint) => LocalPoint,
): void {
  const nativeEvent = (event as { nativeEvent?: globalThis.PointerEvent }).nativeEvent
    ?? (event as unknown as { getCoalescedEvents?: () => globalThis.PointerEvent[] });
  if (typeof nativeEvent?.getCoalescedEvents !== 'function') {
    return;
  }
  const events = nativeEvent.getCoalescedEvents();
  if (!events || events.length <= 1) {
    return;
  }
  const samples: CoalescedDocSample[] = [];
  for (let i = 0; i < events.length; i += 1) {
    const item = events[i]!;
    samples.push({
      docPoint: screenToDocument(getLocalPoint(item.clientX, item.clientY)),
      pressure: pointerPressure({
        pointerType: event.pointerType,
        pressure: item.pressure,
      }),
    });
  }
  coalescedDocSamples.set(event, samples);
}

function tryPrepareGpuCloneSource(
  currentDocument: EditorDocument,
  target: DrawableTarget,
  sampleMerged: boolean,
): ExportPixelBuffer | null {
  if (
    target.layer.quad
    || (currentDocument.selection && selectionClipTexelShift({ ...target.layer, offset: target.offset }, target.width, target.height) === null)
  ) {
    return null;
  }
  const bridge = useEditorStore.getState().resourceBridge;
  if (!bridge?.applyGpuCloneDabs) {
    return null;
  }
  if (sampleMerged && !bridge.stageCloneMergedSource?.(currentDocument)) {
    return null;
  }
  return {
    width: sampleMerged ? currentDocument.width : target.width,
    height: sampleMerged ? currentDocument.height : target.height,
    data: GPU_CLONE_EMPTY_SENTINEL,
  };
}

function flushGpuCloneSession(
  session: CloneSession,
  target: DrawableTarget,
  opacity: number,
  forceSync = false,
  presentAfter = forceSync,
): boolean {
  const gpu = session.gpuClone;
  if (!gpu) {
    return false;
  }
  if (!forceSync && gpu.flushedOnce && gpu.scheduleFrameFlush) {
    if (!gpu.pendingFrameFlush) {
      gpu.pendingFrameFlush = true;
      const queuedIn = useEditorStore.getState().document;
      gpu.scheduleFrameFlush(() => {
        gpu.pendingFrameFlush = false;
        if (!gpu.isActive() || drawableBecameHidden(queuedIn, session.layerId)) return;
        flushGpuCloneSession(session, target, opacity, true, false);
      });
    }
    return true;
  }
  gpu.pendingFrameFlush = false;
  const wasFlushedOnce = gpu.flushedOnce;
  const bridge = useEditorStore.getState().resourceBridge;
  if (!bridge?.applyGpuCloneDabs) {
    return false;
  }
  const rect = combinedPendingStrokeDirtyRect([session.stroke]);
  const dabs = consumePendingStrokeDabs([session.stroke]);
  if (!rect || dabs.length === 0) {
    session.outputPixels = strokeHasCoverage(session.stroke) ? GPU_CLONE_VISIBLE_SENTINEL : GPU_CLONE_EMPTY_SENTINEL;
    if (presentAfter && wasFlushedOnce) {
      gpu.presentNow?.();
    }
    return true;
  }
  const applied = bridge.applyGpuCloneDabs(
    target.layer.id,
    session.backupId,
    gpu.strokeKey,
    target.width,
    target.height,
    rect,
    dabs,
    !wasFlushedOnce,
    opacity,
    gpu.sampleMerged,
    session.sampleOffset,
    session.layerGeometry,
    strokeSelectionClip([session.stroke]),
  );
  if (!applied) {
    return false;
  }
  gpu.flushedOnce = true;
  clearPendingStrokeBounds([session.stroke]);
  gpu.dirtyRef.current = true;
  session.outputPixels = strokeHasCoverage(session.stroke) ? GPU_CLONE_VISIBLE_SENTINEL : GPU_CLONE_EMPTY_SENTINEL;
  if (presentAfter && wasFlushedOnce) {
    gpu.presentNow?.();
  }
  return true;
}

/**
 * One GPU Clone frame. A refusal retires the GPU path for the rest of the gesture:
 * the refused flush already drained its dabs, so the float coverage can no longer
 * be trusted and the scoped CPU frame (cumulative rect over the backup) takes over.
 */
function tryGpuCloneFrame(session: CloneSession, target: DrawableTarget, opacity: number, forceSync = false): boolean {
  if (!session.gpuClone) return false;
  if (flushGpuCloneSession(session, target, opacity, forceSync)) return true;
  session.gpuClone = null;
  session.needsCumulativeFlush = true;
  return false;
}

/**
 * Tile cells a GPU stroke may have changed. Its upsampled float coverage reaches up to
 * GPU_COVERAGE_BLEED_PX past the exact CPU footprint, so a cell is kept when coverage
 * lies within that distance of it, and kept whole: tightening to the CPU footprint
 * would drop exactly the texels the GPU pass bled into.
 */
function tileRectsNearCoverage(
  rects: readonly TileCaptureRect[],
  coverage: Parameters<typeof filterTileRectsByCoverage>[1],
  width: number,
  height: number,
): TileCaptureRect[] {
  return rects.filter((rect) => {
    const x = Math.max(0, rect.x - GPU_COVERAGE_BLEED_PX);
    const y = Math.max(0, rect.y - GPU_COVERAGE_BLEED_PX);
    const right = Math.min(width, rect.x + rect.width + GPU_COVERAGE_BLEED_PX);
    const bottom = Math.min(height, rect.y + rect.height + GPU_COVERAGE_BLEED_PX);
    return filterTileRectsByCoverage([{ x, y, width: right - x, height: bottom - y }], coverage, width).length > 0;
  });
}

const ASYNC_TILE_COMMIT_MIN_AREA = 1_000_000;
const ASYNC_TILE_COMMIT_MIN_DRAWABLE_PIXELS = 4_000_000;

function tryScheduleAsyncLayerTileCommit<Witness>(
  pendingRef: MutableRefObject<PendingAsyncTileCommit | null>,
  target: DrawableTarget,
  backupId: string,
  rects: readonly TileCaptureRect[],
  label: string,
  commitRegionTileCommand: (
    label: string,
    target: DrawableTarget,
    diff: RegionTileDiff,
    options?: CompletedResourceCommandOptions,
  ) => Witness,
  options: CompletedResourceCommandOptions | undefined,
  disposeBackupOnStart: boolean,
  onBeforeStart?: () => void,
  onSettled?: (witness: Witness | null) => void,
): boolean {
  if (
    target.kind !== 'layer'
    || rects.length === 0
    || (target.width * target.height < ASYNC_TILE_COMMIT_MIN_DRAWABLE_PIXELS && tileRectsArea(rects) < ASYNC_TILE_COMMIT_MIN_AREA)
    || !regionTilesAreCheaper(rects, target.width, target.height)
  ) {
    return false;
  }
  const store = useEditorStore.getState();
  const bridge = store.resourceBridge;
  if (!bridge?.beginCaptureDrawableTilePairAsync || !bridge.restoreDrawableTilesChecked) {
    return false;
  }
  pendingRef.current?.settleSync();
  const expectedDocumentId = useEditorStore.getState().document?.id ?? null;
  const capture = bridge.beginCaptureDrawableTilePairAsync(
    target.layer.id,
    'layer',
    backupId,
    target.layer.id,
    rects,
    { preferHalfFloat: true },
  );
  if (!capture) {
    return false;
  }
  onBeforeStart?.();
  if (disposeBackupOnStart) {
    bridge.disposeBackup(backupId);
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  let done = false;
  let unregisterFromStore: (() => void) | null = null;
  const finishNow = () => {
    if (done) return;
    done = true;
    unregisterFromStore?.();
    unregisterFromStore = null;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (pendingRef.current === entry) {
      pendingRef.current = null;
    }
    const currentDocumentId = useEditorStore.getState().document?.id ?? null;
    if (expectedDocumentId !== null && currentDocumentId !== expectedDocumentId) {
      capture.cancel();
      onSettled?.(null);
      return;
    }
    const { before, after } = capture.finishSync();
    if (
      before.length !== rects.length
      || after.length !== rects.length
      || before.some((tile, index) => tile.storage !== after[index]?.storage || tile.role !== after[index]?.role)
    ) {
      onSettled?.(null);
      return;
    }
    const pruned = pruneIdenticalRawTextureTilePairs(before, after);
    if (pruned.before.length === 0) {
      onSettled?.(null);
      return;
    }
    const diff: RegionTileDiff = {
      before: pruned.before,
      after: pruned.after,
      bytes: rawTextureTilesByteLength(pruned.before) + rawTextureTilesByteLength(pruned.after),
    };
    const witness = commitRegionTileCommand(label, target, diff, options);
    onSettled?.(witness);
  };
  const cancel = () => {
    if (done) return;
    done = true;
    unregisterFromStore?.();
    unregisterFromStore = null;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (pendingRef.current === entry) {
      pendingRef.current = null;
    }
    capture.cancel();
    onSettled?.(null);
  };
  const poll = () => {
    timer = null;
    if (done) return;
    if (capture.pollReady()) {
      finishNow();
    } else {
      timer = setTimeout(poll, 2);
    }
  };
  const entry: PendingAsyncTileCommit = { settleSync: finishNow, cancel };
  pendingRef.current = entry;
  unregisterFromStore = registerPendingRasterCommit(finishNow);
  timer = setTimeout(poll, 2);
  return true;
}

function tryScheduleCloneAsyncCommit(
  ports: CloneFinishPorts,
  session: CloneSession,
  target: DrawableTarget,
  label: string,
): boolean {
  const pendingRef = session.gpuClone?.pendingAsyncCommitRef;
  const rects = combinedStrokeTightTileRects([session.stroke]);
  if (!pendingRef || !rects) {
    return false;
  }
  return tryScheduleAsyncLayerTileCommit(
    pendingRef as MutableRefObject<PendingAsyncTileCommit | null>,
    target,
    session.backupId,
    rects,
    label,
    ports.commitRegionTileCommand,
    { consumesFreshCanvas: true },
    false,
  );
}

function flushSmudgeSession(
  session: SmudgeSession,
  target: DrawableTarget,
  applyImageReplaceScoped: ApplyImageReplaceScopedPort,
  forceSync = false,
  presentAfter = forceSync,
): void {
  const flush = session.frameFlush;
  if (flush && !forceSync && flush.flushedOnce && flush.scheduleFrameFlush) {
    if (!flush.pendingFrameFlush) {
      flush.pendingFrameFlush = true;
      const queuedIn = useEditorStore.getState().document;
      flush.scheduleFrameFlush(() => {
        flush.pendingFrameFlush = false;
        if (!flush.isActive() || drawableBecameHidden(queuedIn, session.layerId)) return;
        flushSmudgeSession(session, target, applyImageReplaceScoped, true, false);
      });
    }
    return;
  }
  if (flush) flush.pendingFrameFlush = false;
  const pending = consumeSmudgePendingRegion(session.stroke);
  if (!pending) return;
  const wasFlushedOnce = flush?.flushedOnce ?? false;
  if (!applyImageReplaceScoped(target, session.backupId, pending.rect, pending.pixels)) {
    session.wholeDrawableRewrite = true;
    if (pending.pixels.byteLength !== target.width * target.height * 4) {
      const full = materializeSmudgePixels(session.stroke);
      applyImageReplaceScoped(target, session.backupId, { x: 0, y: 0, w: target.width, h: target.height }, full);
    }
  }
  if (flush) {
    flush.flushedOnce = true;
    if (presentAfter && wasFlushedOnce) {
      flush.presentNow?.();
    }
  }
}

function tryScheduleSmudgeAsyncCommit(
  ports: SmudgeFinishPorts,
  session: SmudgeSession,
  target: DrawableTarget,
  dirtyRect: PixelRegionRect,
  label: string,
): boolean {
  const pendingRef = session.frameFlush?.pendingAsyncCommitRef;
  if (!pendingRef) return false;
  const rects = smudgeStrokeTouchedTileRects(session.stroke) ?? regionTileRects(dirtyRect, target.width, target.height);
  return tryScheduleAsyncLayerTileCommit(
    pendingRef as MutableRefObject<PendingAsyncTileCommit | null>,
    target,
    session.backupId,
    rects,
    label,
    ports.commitRegionTileCommand,
    { consumesFreshCanvas: true },
    false,
  );
}

interface GpuConvolveState {
  readonly strokeKey: string;
  readonly effect: Extract<PaintCoverageEffect, { type: 'convolve' }>;
  flushedOnce: boolean;
  usedGpu: boolean;
  retired: boolean;
  needsCumulativeFallback: boolean;
  readonly readWholeFallback?: () => ExportPixelBuffer | null;
}

const gpuConvolveSessions = new WeakMap<ConvolveSession, GpuConvolveState>();

function canUseGpuConvolve(currentDocument: EditorDocument, target: DrawableTarget): boolean {
  return !target.layer.quad
    && (!currentDocument.selection || selectionClipTexelShift({ ...target.layer, offset: target.offset }, target.width, target.height) !== null)
    && Boolean(useEditorStore.getState().resourceBridge?.applyGpuBrushDabs);
}

function isGpuConvolveActive(session: ConvolveSession): boolean {
  const gpu = gpuConvolveSessions.get(session);
  return Boolean(gpu && !gpu.retired);
}

function convolveBrushOptions(options: BrushOptions, deferCpuRaster: boolean): BrushOptions {
  return deferCpuRaster ? { ...options, deferCpuRaster: true } : options;
}

function attachGpuConvolveSession(
  session: ConvolveSession,
  strokeKey: string,
  mode: ConvolveSession['mode'],
  rate: number,
  readWholeFallback?: () => ExportPixelBuffer | null,
): void {
  gpuConvolveSessions.set(session, {
    strokeKey,
    effect: { type: 'convolve', mode, centerWeight: convolveCenterWeight(mode, rate) },
    flushedOnce: false,
    usedGpu: false,
    retired: false,
    needsCumulativeFallback: false,
    readWholeFallback,
  });
}

function convolveFallbackRect(session: ConvolveSession, padBleed: boolean): PixelRegionRect | null {
  const dirty = strokeDirtyRect(session.stroke);
  if (!dirty) return null;
  if (!padBleed) return dirty;
  const x0 = Math.max(0, dirty.x - GPU_COVERAGE_BLEED_PX);
  const y0 = Math.max(0, dirty.y - GPU_COVERAGE_BLEED_PX);
  const x1 = Math.min(session.width, dirty.x + dirty.w + GPU_COVERAGE_BLEED_PX);
  const y1 = Math.min(session.height, dirty.y + dirty.h + GPU_COVERAGE_BLEED_PX);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/**
 * Uploads one Blur/Sharpen frame: GPU dabs via `applyGpuBrushDabs` when eligible,
 * otherwise the pixels whose coverage changed since the previous frame convolved
 * on the CPU from the stroke-start source and written in replace mode. A pixel's
 * result depends only on that source and its own coverage, and coverage changes
 * only inside the stroke's pending rect, so every pixel outside it still holds a
 * correct earlier frame. Samples inside one display frame coalesce through
 * `frameFlush`, as Smudge's do; `forceSync` settles them now.
 */
function flushConvolveSession(
  session: ConvolveSession,
  target: DrawableTarget,
  applyImageReplaceScoped: ApplyImageReplaceScopedPort,
  opacity: number,
  forceSync = false,
  presentAfter = forceSync,
): void {
  const clampedOpacity = Math.min(1, Math.max(0, opacity));
  const flush = session.frameFlush;
  if (flush && !forceSync && flush.flushedOnce && flush.scheduleFrameFlush) {
    if (!flush.pendingFrameFlush) {
      flush.pendingFrameFlush = true;
      const queuedIn = useEditorStore.getState().document;
      flush.scheduleFrameFlush(() => {
        flush.pendingFrameFlush = false;
        if (!flush.isActive() || drawableBecameHidden(queuedIn, session.layerId)) return;
        flushConvolveSession(session, target, applyImageReplaceScoped, clampedOpacity, true, false);
      });
    }
    return;
  }
  if (flush) flush.pendingFrameFlush = false;
  const wasFlushedOnce = flush?.flushedOnce ?? false;
  const gpu = gpuConvolveSessions.get(session);
  if (gpu && !gpu.retired) {
    const rect = combinedPendingStrokeDirtyRect([session.stroke]);
    const dabs = consumePendingStrokeDabs([session.stroke]);
    if (!rect) {
      completeRasterFrameFlush(flush, wasFlushedOnce, presentAfter);
      return;
    }
    const bridge = useEditorStore.getState().resourceBridge;
    const applied = dabs.length > 0 && Boolean(bridge?.applyGpuBrushDabs?.(
      target.layer.id,
      'layer',
      session.backupId,
      gpu.strokeKey,
      target.width,
      target.height,
      rect,
      dabs,
      !gpu.flushedOnce,
      [0, 0, 0, 1],
      clampedOpacity,
      false,
      'normal',
      gpu.effect,
      strokeSelectionClip([session.stroke]),
    ));
    if (applied) {
      gpu.flushedOnce = true;
      gpu.usedGpu = true;
      clearPendingStrokeBounds([session.stroke]);
      if (flush) flush.dirtyRef.current = true;
      completeRasterFrameFlush(flush, wasFlushedOnce, presentAfter);
      return;
    }
    // GPU refused (evaluator not loaded yet, context lost, or selection upload refused):
    // retire GPU for the rest of this gesture and re-evaluate the cumulative stroke on CPU.
    gpu.retired = true;
    gpu.needsCumulativeFallback = true;
    if (!session.sourceSnapshot && session.sourcePixels.data.length === 0 && gpu.readWholeFallback) {
      const pixels = gpu.readWholeFallback();
      if (pixels && pixels.width === target.width && pixels.height === target.height) {
        session.sourcePixels = pixels;
      }
    }
  }
  const rect = gpu?.needsCumulativeFallback
    ? convolveFallbackRect(session, gpu.usedGpu)
    : strokePendingDirtyRect(session.stroke);
  if (gpu) gpu.needsCumulativeFallback = false;
  clearPendingStrokeBounds([session.stroke]);
  if (!rect) return;
  if (!session.sourceSnapshot && session.sourcePixels.data.length === 0) return;
  const full = { x: 0, y: 0, w: target.width, h: target.height };
  if (session.wholeDrawableRewrite) {
    const pixels = convolveWholeDrawablePixels(session, clampedOpacity);
    if (pixels) applyImageReplaceScoped(target, session.backupId, full, pixels);
  } else if (applyImageReplaceScoped(target, session.backupId, rect, convolveFramePixels(session, rect, clampedOpacity))) {
    recordConvolveWrittenTiles(session, rect);
  } else {
    // The region seam refused: rewrite the whole drawable, now and on every later frame.
    session.wholeDrawableRewrite = true;
    const pixels = convolveWholeDrawablePixels(session, clampedOpacity);
    if (pixels) applyImageReplaceScoped(target, session.backupId, full, pixels);
  }
  completeRasterFrameFlush(flush, wasFlushedOnce, presentAfter);
}

function recordConvolveWrittenTiles(session: ConvolveSession, rect: PixelRegionRect): void {
  const size = RASTER_HISTORY_TILE_SIZE;
  const tilesX = Math.ceil(session.width / size);
  const tx1 = Math.floor((rect.x + rect.w - 1) / size);
  const ty1 = Math.floor((rect.y + rect.h - 1) / size);
  for (let ty = Math.floor(rect.y / size); ty <= ty1; ty += 1) {
    for (let tx = Math.floor(rect.x / size); tx <= tx1; tx += 1) session.writtenTiles.add(ty * tilesX + tx);
  }
}

/** The history tiles a Blur/Sharpen gesture wrote, in grid order, or null when it wrote none. */
function convolveWrittenTileRects(session: ConvolveSession): TileCaptureRect[] | null {
  const gpu = gpuConvolveSessions.get(session);
  if (gpu?.usedGpu && !gpu.retired) {
    const tight = combinedStrokeTightTileRects([session.stroke]);
    if (tight) return tight.length > 0 ? tight : null;
    const dirty = strokeDirtyRect(session.stroke);
    if (!dirty) return null;
    const near = tileRectsNearCoverage(
      tileRectsForDirtyRect(dirty, session.width, session.height),
      strokeCoverageSource(session.stroke),
      session.width,
      session.height,
    );
    return near.length > 0 ? near : null;
  }
  if (session.writtenTiles.size === 0) return null;
  const size = RASTER_HISTORY_TILE_SIZE;
  const tilesX = Math.ceil(session.width / size);
  return [...session.writtenTiles].sort((a, b) => a - b).map((key) => {
    const x = (key % tilesX) * size;
    const y = Math.floor(key / tilesX) * size;
    return { x, y, width: Math.min(size, session.width - x), height: Math.min(size, session.height - y) };
  });
}

function tryScheduleConvolveAsyncCommit(
  ports: ConvolveFinishPorts,
  session: ConvolveSession,
  target: DrawableTarget,
  rects: readonly TileCaptureRect[],
  label: string,
): boolean {
  const pendingRef = session.frameFlush?.pendingAsyncCommitRef;
  if (!pendingRef) return false;
  return tryScheduleAsyncLayerTileCommit(
    pendingRef as MutableRefObject<PendingAsyncTileCommit | null>,
    target,
    session.backupId,
    rects,
    label,
    ports.commitRegionTileCommand,
    { consumesFreshCanvas: true },
    false,
  );
}

function brushOptionsForRasterEffect(toolOptions: EditorState['toolOptions']): BrushOptions {
  return {
    size: toolOptions.brushSize,
    hardness: toolOptions.brushHardness,
    opacity: toolOptions.brushOpacity,
    flow: toolOptions.brushFlow,
    spacing: toolOptions.brushSpacing,
    kind: 'brush',
  };
}

// ── 2. Raster session lifecycle ──────────────────────────────────────────────

interface LayerSessionIdentity {
  readonly pointerId: number;
  readonly layerId: string;
  readonly backupId: string;
  readonly width: number;
  readonly height: number;
  readonly sourceSnapshot?: { dispose(): void } | null;
  smoother?: StrokeSmoother;
  lastRaw?: BrushSample;
  axisLock?: StrokeAxisLock | null;
  straightSegment?: boolean;
}

/**
 * Shift's level-or-upright lock for the samples of one pointer event, for every stroke tool.
 * A Shift-click line runs straight to the clicked point, so it is never locked to an axis.
 */
function strokeAxisLocker(
  session: { axisLock?: StrokeAxisLock | null; readonly straightSegment?: boolean },
  shiftKey: boolean,
  from: () => LocalPoint,
) {
  const { zoom } = useEditorStore.getState().viewport;
  const held = shiftKey && !session.straightSegment;
  return (point: LocalPoint): LocalPoint => strokeAxisPoint(session, point, held, zoom, from);
}

type LayerSessionFinishPlan =
  | Readonly<{ kind: 'discard' }>
  | Readonly<{
      kind: 'history';
      label: string;
      finalIdPrefix: string;
      plan: RegionTileHistoryPlan;
      options: CompletedResourceCommandOptions | undefined;
    }>;

type LayerSessionBeginPlan<Session extends LayerSessionIdentity> =
  | null
  | Readonly<{ kind: 'handled'; result: boolean }>
  | Readonly<{
      kind: 'session';
      session: Session;
      target: DrawableTarget;
      apply: () => void;
      afterApply?: () => void;
    }>;

interface LayerSessionSettlementPorts {
  readonly copyTarget: (target: DrawableTarget, backupId: string) => void;
  readonly restoreTarget: (target: DrawableTarget, backupId: string) => void;
  readonly commitRegionTileCommand?: (label: string, target: DrawableTarget, diff: RegionTileDiff, options?: CompletedResourceCommandOptions) => void;
  readonly commitCompletedResourceCommand: EditorState['commitCompletedResourceCommand'];
}

type LayerSessionMotion<
  Session extends LayerSessionIdentity,
  FramePorts,
  ContinuePorts extends FramePorts,
> =
  | Readonly<{
      kind: 'smoothed';
      smoothing: (ports: ContinuePorts) => number;
      applySample: (ports: FramePorts, session: Session, target: DrawableTarget, sample: BrushSample) => void;
    }>
  | Readonly<{
      kind: 'direct';
      advance: (ports: ContinuePorts, session: Session, target: DrawableTarget, layerPoint: LocalPoint) => void;
    }>;

interface LayerSessionMachineDefinition<
  Session extends LayerSessionIdentity,
  BeginArguments extends readonly unknown[],
  BeginPorts,
  FramePorts,
  ContinuePorts extends FramePorts,
  FinishPorts extends FramePorts & LayerSessionSettlementPorts,
> {
  readonly publishPoint: 'before-initial-apply' | 'after-initial-apply';
  readonly continueExtent: 'identity' | 'identity-and-size';
  readonly prepareBegin: (
    ports: BeginPorts,
    sessionRef: MutableRefObject<Session | null>,
    getTarget: () => DrawableTarget | null,
    event: PointerEvent<HTMLElement>,
    docPoint: LocalPoint,
    ...args: BeginArguments
  ) => LayerSessionBeginPlan<Session>;
  readonly motion: LayerSessionMotion<Session, FramePorts, ContinuePorts>;
  readonly planFinish: (
    ports: FinishPorts,
    session: Session,
    target: DrawableTarget,
  ) => LayerSessionFinishPlan;
}

function discardUnchangedFullDrawable(
  target: DrawableTarget,
  backupId: string,
  within?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null,
): boolean {
  const bridge = useEditorStore.getState().resourceBridge;
  if (!bridge?.captureDrawableTiles) return false;
  const options = target.kind === 'layer' ? { preferHalfFloat: true } : undefined;
  const unchanged = drawableMatchesBackup({
    captureTiles: (sourceId, rects) => bridge.captureDrawableTiles!(target.layer.id, target.kind, sourceId, rects, options),
    captureTilePair: bridge.captureDrawableTilePair
      ? (beforeId, afterId, rects) => bridge.captureDrawableTilePair!(target.layer.id, target.kind, beforeId, afterId, rects, options)
      : undefined,
  }, backupId, target.layer.id, target.width, target.height, within);
  if (unchanged) bridge.disposeBackup(backupId);
  return unchanged;
}

/**
 * The shared synchronous lifecycle for the four layer-backed raster gesture
 * machines. Tool-specific readback, preview, footprint, and labels stay in
 * explicit parameters; ref publication and history settlement live here so a
 * lifecycle fix lands once instead of being copied into four handlers.
 */
function createLayerSessionMachine<
  Session extends LayerSessionIdentity,
  BeginArguments extends readonly unknown[],
  BeginPorts,
  FramePorts,
  ContinuePorts extends FramePorts,
  FinishPorts extends FramePorts & LayerSessionSettlementPorts,
>(definition: LayerSessionMachineDefinition<Session, BeginArguments, BeginPorts, FramePorts, ContinuePorts, FinishPorts>) {
  const matchesIdentity = (session: Session, target: DrawableTarget, pointerId: number): boolean => (
    target.kind === 'layer'
    && session.pointerId === pointerId
    && session.layerId === target.layer.id
  );

  const settle = (
    sessionRef: MutableRefObject<Session | null>,
    ports: FinishPorts,
    session: Session,
    target: DrawableTarget,
    plan: LayerSessionFinishPlan,
  ): void => {
    if (plan.kind === 'discard' || plan.plan.status === 'no-op') {
      if (plan.kind === 'discard' && (session as { wholeDrawableRewrite?: boolean }).wholeDrawableRewrite) {
        ports.restoreTarget(target, session.backupId);
      }
      useEditorStore.getState().resourceBridge?.disposeBackup(session.backupId);
      sessionRef.current = null;
      return;
    }

    if (plan.plan.status === 'tiles') {
      if (!ports.commitRegionTileCommand) throw new Error('Tile history settlement requires a tile commit port.');
      sessionRef.current = null;
      ports.commitRegionTileCommand(plan.label, target, plan.plan.diff, plan.options);
      useEditorStore.getState().resourceBridge?.disposeBackup(session.backupId);
      return;
    }

    if (discardUnchangedFullDrawable(target, session.backupId)) {
      sessionRef.current = null;
      return;
    }
    const finalId = createId(plan.finalIdPrefix);
    ports.copyTarget(target, finalId);
    const restoreTarget = ports.restoreTarget;
    const backupId = session.backupId;
    ports.commitCompletedResourceCommand(
      plan.label,
      () => restoreTarget(target, finalId),
      () => restoreTarget(target, backupId),
      [finalId, backupId],
      fullLayerHistoryBytes(target.width, target.height),
      plan.options,
    );
    sessionRef.current = null;
  };

  const begin = (
    sessionRef: MutableRefObject<Session | null>,
    getTarget: () => DrawableTarget | null,
    ports: BeginPorts,
    event: PointerEvent<HTMLElement>,
    docPoint: LocalPoint,
    ...args: BeginArguments
  ): boolean => {
    const plan = definition.prepareBegin(ports, sessionRef, getTarget, event, docPoint, ...args);
    if (!plan) return false;
    if (plan.kind === 'handled') return plan.result;

    if (definition.publishPoint === 'before-initial-apply') {
      sessionRef.current = plan.session;
    }
    plan.apply();
    if (definition.publishPoint === 'after-initial-apply') {
      sessionRef.current = plan.session;
    }
    plan.afterApply?.();
    return true;
  };

  const continueSession = (
    sessionRef: MutableRefObject<Session | null>,
    getTarget: () => DrawableTarget | null,
    ports: ContinuePorts,
    event: PointerEvent<HTMLElement>,
    docPoint: LocalPoint,
  ): boolean => {
    const session = sessionRef.current;
    const target = getTarget();
    if (!session || !target || !matchesIdentity(session, target, event.pointerId)
      || (definition.continueExtent === 'identity-and-size'
        && (target.width !== session.width || target.height !== session.height))) return false;

    if (definition.motion.kind === 'direct') {
      definition.motion.advance(ports, session, target, documentToSourcePoint(target.layer, docPoint));
      return true;
    }

    const { lastRaw } = session;
    if (!session.smoother || !lastRaw) throw new Error('Smoothed session state is unavailable.');
    const lockedPoint = strokeAxisLocker(session, event.shiftKey, () => sourceToDocumentPoint(target.layer, lastRaw));
    const coalesced = coalescedDocSamples.get(event);
    if (coalesced && coalesced.length > 1) {
      const smoothing = definition.motion.smoothing(ports);
      let previousRaw = lastRaw;
      for (let i = 0; i < coalesced.length; i += 1) {
        const item = coalesced[i]!;
        const pt = documentToSourcePoint(target.layer, lockedPoint(item.docPoint));
        const itemRaw: BrushSample = { x: pt.x, y: pt.y, pressure: item.pressure };
        const smoothed = smoothPath(session.smoother, previousRaw, itemRaw, smoothing);
        previousRaw = itemRaw;
        session.lastRaw = itemRaw;
        for (const sample of smoothed) definition.motion.applySample(ports, session, target, sample);
      }
      return true;
    }
    const layerPoint = documentToSourcePoint(target.layer, lockedPoint(docPoint));
    const raw: BrushSample = { x: layerPoint.x, y: layerPoint.y, pressure: pointerPressure(event) };
    const smoothed = smoothPath(session.smoother, lastRaw, raw, definition.motion.smoothing(ports));
    session.lastRaw = raw;
    for (const sample of smoothed) definition.motion.applySample(ports, session, target, sample);
    return true;
  };

  const finish = (
    sessionRef: MutableRefObject<Session | null>,
    getTarget: () => DrawableTarget | null,
    ports: FinishPorts,
    pointerId: number,
  ): boolean => {
    const session = sessionRef.current;
    const target = getTarget();
    if (!session || session.pointerId !== pointerId) return false;
    if (!target || !matchesIdentity(session, target, pointerId)) {
      const bridge = useEditorStore.getState().resourceBridge;
      bridge?.restoreLayer(session.backupId, session.layerId);
      session.sourceSnapshot?.dispose();
      bridge?.disposeBackup(session.backupId);
      sessionRef.current = null;
      return true;
    }

    if (definition.motion.kind === 'smoothed') {
      if (!session.smoother || !session.lastRaw) throw new Error('Smoothed session state is unavailable.');
      const trailing = flushSmoother(session.smoother, session.lastRaw);
      if (trailing) definition.motion.applySample(ports, session, target, trailing);
    }
    const plan = definition.planFinish(ports, session, target);
    settle(sessionRef, ports, session, target, plan);
    return false;
  };

  return { begin, continue: continueSession, finish } as const;
}

type CopyTargetPort = (target: DrawableTarget, backupId: string) => void;
type RestoreTargetPort = (target: DrawableTarget, backupId: string) => void;
type ApplyImagePort = (
  target: DrawableTarget,
  pixels: Uint8Array,
  opacity: number,
  replace?: boolean,
  paintEncoding?: PaintImageEncoding,
) => void;
type ApplyImageReplaceScopedPort = (
  target: DrawableTarget,
  sourceId: string,
  rect: PixelRegionRect | null,
  pixels: Uint8Array,
) => boolean;
type PlanTileHistoryPort = (
  target: DrawableTarget,
  beforeSourceId: string,
  rects: readonly TileCaptureRect[],
) => RegionTileHistoryPlan;
type ApplyLiquifyPathPort = (session: LiquifySession, from: LocalPoint, to: LocalPoint) => LiquifyDirtyRegion | null;
/** Composites one rect-packed sub-image over `sourceId`; see `applyImageRegion`. */
type ApplyImageRegionPort = (
  target: DrawableTarget,
  sourceId: string,
  rect: PixelRegionRect,
  pixels: Uint8Array,
  opacity: number,
  replace?: boolean,
  paintEncoding?: PaintImageEncoding,
) => boolean;

/**
 * One Clone frame, scoped to `strokePendingDirtyRect` when the seam allows it.
 * Pixels inside the pending rect are recomposited with their full accumulated
 * coverage over pristine `session.backupId`, while pixels outside it had
 * unchanged coverage and already hold the exact earlier composite over the
 * backup — so pending-only flushes stay byte-identical to cumulative ones.
 * Cumulative `strokeDirtyRect` is used only on mid-gesture GPU retirement or
 * opacity change; whole-drawable fallback still recomputes the entire stroke
 * when the region seam refuses.
 */
export function applyCloneFrame(
  ports: Pick<CloneContinuePorts, 'applyImage' | 'applyImageRegion' | 'restoreTarget' | 'toolOptions'>,
  session: CloneSession,
  target: DrawableTarget,
  forceSync = false,
  presentAfter = forceSync,
): void {
  const opacity = ports.toolOptions.brushOpacity / 100;
  if (tryGpuCloneFrame(session, target, opacity, forceSync)) return;
  const flush = session.mode === 'clone' ? session.frameFlush : null;
  if (scheduleRasterFrame(flush, session.layerId, forceSync, () => applyCloneFrame(ports, session, target, true, false))) return;
  if (flush) flush.pendingFrameFlush = false;
  const wasFlushedOnce = flush?.flushedOnce ?? false;
  const needCumulative = Boolean(session.needsCumulativeFlush)
    || (session.lastAppliedOpacity !== undefined && session.lastAppliedOpacity !== opacity);
  const rect = session.mode === 'heal'
    ? null
    : needCumulative ? strokeDirtyRect(session.stroke) : strokePendingDirtyRect(session.stroke);
  if (session.mode === 'clone') {
    clearPendingStrokeBounds([session.stroke]);
    if (!rect) {
      if (presentAfter && wasFlushedOnce) flush?.presentNow?.();
      return;
    }
  }

  if (rect && !session.wholeDrawableRewrite) {
    const scoped = cloneFramePixels(session, rect);

    // Clone builds its paint from sRGB readbacks, so the shader decodes it before compositing.
    if (ports.applyImageRegion(target, session.backupId, rect, scoped, opacity, false, 'srgb')) {
      session.outputPixels = scoped;
      session.hasVisiblePaint = Boolean(session.hasVisiblePaint) || hasVisibleAlpha(scoped);
      session.needsCumulativeFlush = false;
      session.lastAppliedOpacity = opacity;
      completeRasterFrameFlush(flush, wasFlushedOnce, presentAfter);
      return;
    }
  }

  session.wholeDrawableRewrite = true;
  session.needsCumulativeFlush = false;
  session.lastAppliedOpacity = opacity;
  if (session.sourceSnapshot) {
    const source = session.sourceSnapshot.readRegion({ x: 0, y: 0, w: session.sourceSnapshot.width, h: session.sourceSnapshot.height });
    if (!source) throw new Error('Could not read the Clone source.');
    session.sourcePixels = source;
  }
  session.outputPixels = session.mode === 'heal' && session.destPixels
    ? healPixelsFromStroke(session.stroke, session.sourcePixels, session.destPixels, session.sampleOffset, session.sampleSpace, session.layerGeometry)
    : clonePixelsFromStroke(session.stroke, session.sourcePixels, session.sampleOffset, session.sampleSpace, session.layerGeometry);
  session.hasVisiblePaint = Boolean(session.hasVisiblePaint) || hasVisibleAlpha(session.outputPixels);
  ports.restoreTarget(target, session.backupId);
  ports.applyImage(target, session.outputPixels, opacity, false, 'srgb');
  completeRasterFrameFlush(flush, wasFlushedOnce, presentAfter);
}

interface CloneBeginPorts {
  readonly applyImage: ApplyImagePort;
  readonly applyImageRegion: ApplyImageRegionPort;
  readonly cloneAlignedOffsetRef: MutableRefObject<LocalPoint | null>;
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly copyTarget: CopyTargetPort;
  readonly paintFrameFlushPortRef?: MutableRefObject<PaintFrameFlushPort>;
  readonly restoreTarget: RestoreTargetPort;
  readonly showToast: ShowNotification;
  readonly toolOptions: EditorState['toolOptions'];
}

interface CloneContinuePorts {
  readonly applyImage: ApplyImagePort;
  readonly applyImageRegion: ApplyImageRegionPort;
  readonly document: EditorDocument | null;
  readonly restoreTarget: RestoreTargetPort;
  readonly toolOptions: EditorState['toolOptions'];
}

interface CloneFinishPorts extends CloneContinuePorts, LayerSessionSettlementPorts {
  readonly commitRegionTileCommand: NonNullable<LayerSessionSettlementPorts['commitRegionTileCommand']>;
  readonly planTileHistory: PlanTileHistoryPort;
}

interface ConvolveBeginPorts {
  readonly applyImageReplaceScoped: ApplyImageReplaceScopedPort;
  readonly brushOptions: () => BrushOptions;
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly copyTarget: CopyTargetPort;
  readonly mode: EditorState['toolOptions']['blurSharpenMode'];
  readonly paintFrameFlushPortRef?: MutableRefObject<PaintFrameFlushPort>;
  readonly rate: number;
}

interface ConvolveFramePorts {
  readonly applyImageReplaceScoped: ApplyImageReplaceScopedPort;
  readonly brushOptions: () => BrushOptions;
  readonly document: EditorDocument | null;
}

interface ConvolveContinuePorts extends ConvolveFramePorts {
  readonly smoothing: number;
}

interface ConvolveFinishPorts extends ConvolveFramePorts, LayerSessionSettlementPorts {
  readonly commitRegionTileCommand: NonNullable<LayerSessionSettlementPorts['commitRegionTileCommand']>;
  readonly planTileHistory: PlanTileHistoryPort;
  readonly showToast: ShowNotification;
}

interface SmudgeBeginPorts {
  readonly applyImageReplaceScoped: ApplyImageReplaceScopedPort;
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly copyTarget: CopyTargetPort;
  readonly options: () => SmudgeOptions;
  readonly paintFrameFlushPortRef?: MutableRefObject<PaintFrameFlushPort>;
}

interface SmudgeFramePorts {
  readonly applyImageReplaceScoped: ApplyImageReplaceScopedPort;
  readonly options: () => SmudgeOptions;
}

interface SmudgeContinuePorts extends SmudgeFramePorts {
  readonly smoothing: number;
}

interface SmudgeFinishPorts extends SmudgeFramePorts, LayerSessionSettlementPorts {
  readonly commitRegionTileCommand: NonNullable<LayerSessionSettlementPorts['commitRegionTileCommand']>;
  readonly planTileHistory: PlanTileHistoryPort;
}

interface LiquifyBeginPorts {
  readonly applyPath: ApplyLiquifyPathPort;
  readonly dirtyRef: MutableRefObject<boolean>;
}

interface LiquifyContinuePorts {
  readonly applyPath: ApplyLiquifyPathPort;
  readonly dirtyRef: MutableRefObject<boolean>;
}

interface LiquifyFinishPorts extends LayerSessionSettlementPorts {
  readonly commitRegionTileCommand: NonNullable<LayerSessionSettlementPorts['commitRegionTileCommand']>;
  readonly planTileHistory: PlanTileHistoryPort;
}

// ── 3. Concrete raster machines ──────────────────────────────────────────────

const cloneSessionMachine = createLayerSessionMachine<
  CloneSession,
  [mode?: 'clone' | 'heal'],
  CloneBeginPorts,
  CloneContinuePorts,
  CloneContinuePorts,
  CloneFinishPorts
>({
  publishPoint: 'before-initial-apply',
  continueExtent: 'identity',
  prepareBegin: (ports, _sessionRef, getTarget, event, docPoint, mode = 'clone') => {
    const compositor = ports.compositorRef.current;
    const { document: currentDocument, cloneSource } = useEditorStore.getState();
    const target = getTarget();

    if (!compositor || !currentDocument || !target || target.kind !== 'layer') return null;
    const sourcePoint = cloneSourcePoint(cloneSource, currentDocument.id);
    if (!sourcePoint) {
      showCloneSourceToast(ports.showToast, currentDocument.id, cloneSourceRefusalCopy);
      return null;
    }

    const layerPoint = documentToSourcePoint(target.layer, docPoint);
    if (layerPoint.x < 0 || layerPoint.y < 0 || layerPoint.x >= target.width || layerPoint.y >= target.height) return null;
    const sampleMerged = ports.toolOptions.cloneSampleMerged;
    const sourceBufferPoint = cloneSourceBufferPoint(sourcePoint, currentDocument, target.layer, sampleMerged);
    if (!sourceBufferPoint) {
      showCloneSourceToast(ports.showToast, currentDocument.id, paintStrokeCopy.cloneSourceOutside(sampleMerged));
      return null;
    }
    const gpuSource = mode === 'clone' ? tryPrepareGpuCloneSource(currentDocument, target, sampleMerged) : null;
    const backupId = createId('clone-backup');
    ports.copyTarget(target, backupId);
    const sourceSnapshot = compositor.createRasterStrokeSource?.(currentDocument, target.layer, sampleMerged, backupId, gpuSource !== null);
    const sourcePixels = sourceSnapshot
      ? { width: sourceSnapshot.width, height: sourceSnapshot.height, data: new Uint8Array(0) }
      : sampleMerged ? compositor.readCompositePixelsSrgb(currentDocument) : compositor.readLayerPixelsSrgb(target.layer);
    if (!sourcePixels) {
      useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
      return null;
    }
    const stroke = beginBrushStroke(
      target.width,
      target.height,
      target.offset,
      { x: layerPoint.x, y: layerPoint.y, pressure: pointerPressure(event) },
      { ...brushOptionsForRasterEffect(ports.toolOptions), deferCpuRaster: gpuSource !== null },
      currentDocument.selection,
      target.layer,
    );
    const destinationBufferPoint = ports.toolOptions.cloneSampleMerged ? docPoint : layerPoint;
    const { offset: sampleOffset, nextAlignedOffset } = cloneSampleOffset(
      sourceBufferPoint,
      destinationBufferPoint,
      ports.cloneAlignedOffsetRef.current,
      ports.toolOptions.cloneAligned,
    );
    ports.cloneAlignedOffsetRef.current = nextAlignedOffset;
    const sampleSpace = ports.toolOptions.cloneSampleMerged ? 'document' as const : 'layer' as const;
    const layerGeometry = {
      offset: { ...target.layer.offset },
      rotation: target.layer.rotation,
      size: { ...target.layer.size },
      sourceSize: { ...target.layer.sourceSize },
      ...(target.layer.quad ? { quad: target.layer.quad } : {}),
    };
    const initialSample: BrushSample = { x: layerPoint.x, y: layerPoint.y, pressure: pointerPressure(event) };
    const session: CloneSession = {
      pointerId: event.pointerId,
      layerId: target.layer.id,
      mode,
      width: target.width,
      height: target.height,
      backupId,
      stroke,
      sourceSnapshot,
      sourcePixels,
      destPixels: null,
      outputPixels: new Uint8Array(0),
      sampleOffset,
      sampleSpace,
      layerGeometry,
      smoother: createSmoother(initialSample),
      lastRaw: initialSample,
      gpuClone: gpuSource && ports.paintFrameFlushPortRef ? { strokeKey: backupId, sampleMerged: ports.toolOptions.cloneSampleMerged, flushedOnce: false, pendingFrameFlush: false, dirtyRef: ports.paintFrameFlushPortRef.current.dirtyRef, scheduleFrameFlush: ports.paintFrameFlushPortRef.current.schedulePaintFrameFlush, presentNow: ports.paintFrameFlushPortRef.current.presentPaintFrameNow, pendingAsyncCommitRef: ports.paintFrameFlushPortRef.current.pendingAsyncCommitRef, isActive: () => _sessionRef.current === session } : null,
      frameFlush: rasterFrameFlush(ports.paintFrameFlushPortRef, () => _sessionRef.current === session),
    };
    return {
      kind: 'session',
      target,
      session,
      apply: () => applyCloneFrame(ports, session, target),
    };
  },
  motion: {
    kind: 'smoothed',
    smoothing: (ports) => ports.toolOptions.brushSmoothing,
    applySample: (ports, session, target, sample) => {
      extendBrushStroke(
        session.stroke,
        sample,
        { ...brushOptionsForRasterEffect(ports.toolOptions), deferCpuRaster: Boolean(session.gpuClone) },
        ports.document?.selection ?? null,
      );
      applyCloneFrame(ports, session, target);
    },
  },
  planFinish: (ports, session, target) => {
    if (session.gpuClone ? !tryGpuCloneFrame(session, target, ports.toolOptions.brushOpacity / 100, true) : session.mode === 'clone') applyCloneFrame(ports, session, target, true);
    session.sourceSnapshot?.dispose();
    if (ports.toolOptions.brushOpacity <= 0 || !(session.hasVisiblePaint || hasVisibleAlpha(session.outputPixels))) return { kind: 'discard' };
    const label = session.mode === 'heal' ? 'Healing brush' : 'Clone stamp';
    if (session.gpuClone && !session.wholeDrawableRewrite && tryScheduleCloneAsyncCommit(ports, session, target, label)) return { kind: 'discard' };
    const dirtyRect = session.wholeDrawableRewrite ? null : strokeDirtyRect(session.stroke);
    const plan = dirtyRect
      ? ports.planTileHistory(
          target,
          session.backupId,
          combinedStrokeTightTileRects([session.stroke]) ?? (session.gpuClone
            ? tileRectsNearCoverage(tileRectsForDirtyRect(dirtyRect, target.width, target.height), strokeCoverageSource(session.stroke), target.width, target.height)
            : filterTileRectsByCoverage(tileRectsForDirtyRect(dirtyRect, target.width, target.height), strokeCoverageSource(session.stroke), target.width)),
        )
      : ({ status: 'unavailable' } as const);
    return { kind: 'history', label, finalIdPrefix: 'clone-final', plan, options: { consumesFreshCanvas: true } };
  },
});

const convolveSessionMachine = createLayerSessionMachine<
  ConvolveSession,
  [],
  ConvolveBeginPorts,
  ConvolveFramePorts,
  ConvolveContinuePorts,
  ConvolveFinishPorts
>({
  publishPoint: 'before-initial-apply',
  continueExtent: 'identity',
  prepareBegin: (ports, _sessionRef, getTarget, event, docPoint) => {
    const compositor = ports.compositorRef.current;
    const currentDocument = useEditorStore.getState().document;
    const target = getTarget();
    if (!compositor || !currentDocument || !target || target.kind !== 'layer') return null;
    const point = strokeStartPoint(target, docPoint);
    if (!point) return null;
    const useGpu = canUseGpuConvolve(currentDocument, target);
    const mode = event.altKey ? (ports.mode === 'blur' ? 'sharpen' : 'blur') : ports.mode;
    const backupId = createId('convolve-backup');
    ports.copyTarget(target, backupId);
    // The stroke-start pixels come from the backup a frame's footprint at a time;
    // a whole-layer readback here froze a 16 MP press for hundreds of milliseconds.
    const sourceSnapshot = compositor.createRasterStrokeSource?.(currentDocument, target.layer, false, backupId);
    const sourcePixels = sourceSnapshot || useGpu
      ? { width: target.width, height: target.height, data: new Uint8Array(0) }
      : compositor.readLayerPixelsSrgb(target.layer);
    if (!sourcePixels || sourcePixels.width !== target.width || sourcePixels.height !== target.height) {
      sourceSnapshot?.dispose();
      useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
      return null;
    }
    const initial: BrushSample = { x: point.x, y: point.y, pressure: pointerPressure(event) };
    const stroke = beginBrushStroke(target.width, target.height, target.offset, initial, convolveBrushOptions(ports.brushOptions(), useGpu), currentDocument.selection, target.layer);
    const session: ConvolveSession = {
      pointerId: event.pointerId,
      layerId: target.layer.id,
      width: target.width,
      height: target.height,
      backupId,
      stroke,
      mode,
      rate: ports.rate,
      sourceSnapshot,
      sourcePixels,
      writtenTiles: new Set(),
      smoother: createSmoother(initial),
      lastRaw: initial,
      frameFlush: rasterFrameFlush(ports.paintFrameFlushPortRef, () => _sessionRef.current === session),
    };
    if (useGpu) attachGpuConvolveSession(session, backupId, mode, ports.rate, sourceSnapshot ? undefined : () => compositor.readLayerPixelsSrgb(target.layer));
    return {
      kind: 'session',
      target,
      session,
      apply: () => flushConvolveSession(session, target, ports.applyImageReplaceScoped, ports.brushOptions().opacity / 100, true),
    };
  },
  motion: {
    kind: 'smoothed',
    smoothing: (ports) => ports.smoothing,
    applySample: (ports, session, target, sample) => {
      extendBrushStroke(session.stroke, sample, convolveBrushOptions(ports.brushOptions(), isGpuConvolveActive(session)), ports.document?.selection ?? null);
      flushConvolveSession(session, target, ports.applyImageReplaceScoped, ports.brushOptions().opacity / 100);
    },
  },
  planFinish: (ports, session, target) => {
    const opacityPercent = ports.brushOptions().opacity;
    if (opacityPercent <= 0) {
      session.sourceSnapshot?.dispose();
      ports.restoreTarget(target, session.backupId);
      ports.showToast(paintStrokeCopy.zeroOpacityNoPaint, 'info');
      return { kind: 'discard' };
    }
    flushConvolveSession(session, target, ports.applyImageReplaceScoped, opacityPercent / 100, true);
    session.sourceSnapshot?.dispose();
    if (!strokeHasCoverage(session.stroke)) return { kind: 'discard' };
    const label = session.mode === 'blur' ? 'Blur stroke' : 'Sharpen stroke';
    // Every frame replaced its whole rect from 8-bit pixels, zero-coverage texels
    // included, so the history tiles are every tile a frame wrote — never fewer.
    const tileRects = session.wholeDrawableRewrite ? null : convolveWrittenTileRects(session);
    if (tileRects && tryScheduleConvolveAsyncCommit(ports, session, target, tileRects, label)) return { kind: 'discard' };
    const plan = tileRects
      ? ports.planTileHistory(target, session.backupId, tileRects)
      : ({ status: 'unavailable' } as const);
    return { kind: 'history', label, finalIdPrefix: 'convolve-final', plan, options: { consumesFreshCanvas: true } };
  },
});

const smudgeSessionMachine = createLayerSessionMachine<
  SmudgeSession,
  [],
  SmudgeBeginPorts,
  SmudgeFramePorts,
  SmudgeContinuePorts,
  SmudgeFinishPorts
>({
  publishPoint: 'before-initial-apply',
  continueExtent: 'identity',
  prepareBegin: (ports, _sessionRef, getTarget, event, docPoint) => {
    const compositor = ports.compositorRef.current;
    const currentDocument = useEditorStore.getState().document;
    const target = getTarget();
    if (!compositor || !currentDocument || !target || target.kind !== 'layer') return null;
    const point = strokeStartPoint(target, docPoint);
    if (!point) return null;
    const backupId = createId('smudge-backup');
    ports.copyTarget(target, backupId);
    const sourceSnapshot = compositor.createRasterStrokeSource?.(currentDocument, target.layer, false, backupId);
    const sourcePixels = sourceSnapshot
      ? { width: target.width, height: target.height, data: new Uint8Array(0) }
      : compositor.readLayerPixelsSrgb(target.layer);
    if (!sourcePixels || sourcePixels.width !== target.width || sourcePixels.height !== target.height) {
      sourceSnapshot?.dispose();
      useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
      return null;
    }
    const initial: BrushSample = { x: point.x, y: point.y, pressure: pointerPressure(event) };
    const stroke = beginSmudgeStroke(
      sourcePixels.data, target.width, target.height, target.layer, initial, ports.options(), currentDocument.selection,
      sourceSnapshot ? (rect) => sourceSnapshot.readRegion(rect)?.data ?? null : undefined,
    );
    const session: SmudgeSession = {
      pointerId: event.pointerId,
      layerId: target.layer.id,
      width: target.width,
      height: target.height,
      backupId,
      stroke,
      sourceSnapshot,
      smoother: createSmoother(initial),
      lastRaw: initial,
      frameFlush: rasterFrameFlush(ports.paintFrameFlushPortRef, () => _sessionRef.current === session),
    };
    return {
      kind: 'session',
      target,
      session,
      apply: () => flushSmudgeSession(session, target, ports.applyImageReplaceScoped, true),
    };
  },
  motion: {
    kind: 'smoothed',
    smoothing: (ports) => ports.smoothing,
    applySample: (ports, session, target, sample) => {
      extendSmudgeStroke(session.stroke, sample, ports.options());
      flushSmudgeSession(session, target, ports.applyImageReplaceScoped);
    },
  },
  planFinish: (ports, session, target) => {
    flushSmudgeSession(session, target, ports.applyImageReplaceScoped, true);
    session.sourceSnapshot?.dispose();
    if (!session.wholeDrawableRewrite && !smudgeStrokeDirtyRect(session.stroke)) return { kind: 'discard' };
    const dirtyRect = session.wholeDrawableRewrite ? null : smudgeStrokeDirtyRect(session.stroke);
    if (dirtyRect && tryScheduleSmudgeAsyncCommit(ports, session, target, dirtyRect, 'Smudge stroke')) return { kind: 'discard' };
    const plan = ports.planTileHistory(
      target,
      session.backupId,
      dirtyRect ? smudgeStrokeTouchedTileRects(session.stroke) ?? regionTileRects(dirtyRect, target.width, target.height) : [],
    );
    return { kind: 'history', label: 'Smudge stroke', finalIdPrefix: 'smudge-final', plan, options: { consumesFreshCanvas: true } };
  },
});

const liquifySessionMachine = createLayerSessionMachine<
  LiquifySession,
  [],
  LiquifyBeginPorts,
  unknown,
  LiquifyContinuePorts,
  LiquifyFinishPorts
>({
  publishPoint: 'after-initial-apply',
  continueExtent: 'identity-and-size',
  prepareBegin: (ports, sessionRef, getTarget, event, docPoint) => {
    const target = getTarget();
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge || !target || target.kind !== 'layer') return null;
    const layerPoint = documentToSourcePoint(target.layer, docPoint);
    if (layerPoint.x < 0 || layerPoint.y < 0 || layerPoint.x >= target.width || layerPoint.y >= target.height) return null;

    if (sessionRef.current?.backupId) {
      bridge.disposeBackup(sessionRef.current.backupId);
      sessionRef.current = null;
    }

    const grid = liquifyGridSize(target.width, target.height);
    const field = createLiquifyField(grid.width, grid.height);
    const backupId = createId('liquify-backup');
    if (!bridge.beginLazyLayerBackup?.(target.layer.id, backupId)) bridge.copyLayer(target.layer.id, backupId);
    const session: LiquifySession = {
      pointerId: event.pointerId,
      layerId: target.layer.id,
      width: target.width,
      height: target.height,
      backupId,
      field,
      gridScale: grid.width / target.width,
      lastLayerPoint: layerPoint,
      ...liquifyStrokeOptions(target, grid, event.altKey),
    };
    const initialDirty = ports.applyPath(session, layerPoint, layerPoint);
    return {
      kind: 'session',
      target,
      session,
      apply: () => bridge.applyDisplacementWarp(
        target.layer.id, backupId, field.width, field.height, field.data, initialDirty,
      ),
      afterApply: () => {
        ports.dirtyRef.current = true;
      },
    };
  },
  motion: {
    kind: 'direct',
    advance: (ports, session, _target, layerPoint) => {
      const dirty = ports.applyPath(session, session.lastLayerPoint, layerPoint);
      session.lastLayerPoint = layerPoint;
      if (!dirty) return;
      useEditorStore.getState().resourceBridge?.applyDisplacementWarp(session.layerId, session.backupId, session.field.width, session.field.height, session.field.data, dirty);
      ports.dirtyRef.current = true;
    },
  },
  // The warp copies every texel outside the field's footprint exactly, so the
  // footprint's tiles are the whole change; an empty field changed nothing.
  planFinish: (ports, session, target) => {
    const footprint = liquifyFieldPixelBounds(session.field, target.width, target.height);
    if (!footprint) return { kind: 'discard' };
    const plan = ports.planTileHistory(target, session.backupId, regionTileRects(footprint, target.width, target.height));
    return { kind: 'history', label: 'Liquify', finalIdPrefix: 'liquify-final', plan, options: undefined };
  },
});

// ── 4. Interaction contracts ─────────────────────────────────────────────────

export interface CanvasInteractionPorts {
  readonly askSpotPointActive?: () => boolean;
  readonly markAskSpot?: (point: LocalPoint) => boolean;
  readonly straightPaintGesture?: StraightPaintGesturePort;
  readonly zoomRegionGesture?: ZoomRegionGesturePort;
  readonly state: CanvasInteractionState;
  readonly containerRef: MutableRefObject<HTMLElement | null>;
  readonly cropPreviewCompletionRef?: MutableRefObject<CropPreviewCompletion | null>;
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly dirtyRef: MutableRefObject<boolean>;
  readonly tabOperationBusyRef: { readonly current: boolean };
  readonly document: EditorDocument | null;
  readonly viewport: Viewport;
  readonly activeTool: EditorState['activeTool'];
  readonly activeEditTarget: EditorState['activeEditTarget'];
  readonly toolOptions: EditorState['toolOptions'];
  readonly foregroundColor: string;
  readonly backgroundColor: string;
  readonly showRulers: boolean;
  readonly showGuides: boolean;
  readonly snapToGuides: boolean;
  readonly openImageInDocumentTab: (file: File, mode?: 'open' | 'place', options?: OpenImageFileOptions) => Promise<boolean | void>;
  readonly showToast: ShowNotification;
  readonly setCursor: EditorState['setCursor'];
  readonly beginInlineTextPlacement?: (rect: RectShape, bounded: boolean) => void;
  /** `press` puts the caret where it landed; without it the whole text starts selected. */
  readonly beginInlineTextEdit: (layer: Layer, creationCommand?: Command, press?: InlineTextPress) => boolean;
  readonly commitInlineTextEdit: () => InlineTextEditSettlement;
  readonly inlineTextEdit: InlineTextEditState | null;
  readonly showZoomReadout: (zoom: number) => void;
  readonly setViewport: EditorState['setViewport'];
  readonly zoomAtPoint: EditorState['zoomAtPoint'];
  readonly addGuide: EditorState['addGuide'];
  readonly moveGuide: EditorState['moveGuide'];
  readonly deleteGuide: EditorState['deleteGuide'];
  readonly applySelection: EditorState['applySelection'];
  readonly previewDocument: EditorState['previewDocument'];
  readonly commitDocumentChange: EditorState['commitDocumentChange'];
  readonly executeManualDocumentGeometry: (operation: DocumentGeometryOperation) => void;
  readonly commitCompletedResourceCommand: EditorState['commitCompletedResourceCommand'];
  readonly setForegroundColor: EditorState['setForegroundColor'];
  readonly setBackgroundColor: EditorState['setBackgroundColor'];
  readonly recordPickedColor: EditorState['recordPickedColor'];
  readonly activeRasterLayer: (document: EditorDocument | null) => Layer | null;
  /**
   * CR7 Cut 2 — Circle It's ring assist. Absent, or `armed: false`, and the
   * Lasso behaves exactly as it always has; nothing about this port can change
   * a selection, and the hook never calls `applySelection` for a ring.
   */
  readonly circleItRing?: CircleItRingPortV1;
  readonly selectionSourceCacheRef?: MutableRefObject<SelectionSourceCache>;
  readonly resolveWandWorkerHost?: () => Promise<WandSelectWorkerHost | null>;
  readonly beginWandBusyOverlay?: (onCancel: () => void) => () => void;
  /** `alone` hides the committed outline, for a preview that already includes it. */
  readonly previewSelectionOverlay?: (selection: Selection | null, alone?: boolean) => void;
  readonly presentPaintFrameNow?: () => void;
  readonly schedulePaintFrameFlush?: (flush: () => void) => void;
}

/**
 * A canvas departure consumes the inline draft only after this result says the
 * editor settled. Refused and composing drafts retain their exact session.
 */
export type InlineTextEditSettlement =
  | Readonly<{ kind: 'settled'; status: 'committed' | 'unchanged' | 'inactive' }>
  | Readonly<{ kind: 'retained'; status: string }>
  | Readonly<{ kind: 'queued-for-composition' }>;

function inlineTextSettlementRequiresRetry(settlement: InlineTextEditSettlement): boolean {
  return settlement.kind !== 'settled' || settlement.status === 'committed';
}

/**
 * The ring assist's one seam into the interaction hook.
 *
 * `onRingStaged` receives the finished pointer path in document space. It is
 * the ONLY thing pointer-up does for a ring: staging is not accepting, so this
 * callback may open a review surface and may not publish a selection, mint a
 * capability, or push History. `onRingCleared` fires on Escape, on a second
 * press, and on any abandoned gesture, so a staged ring can never outlive the
 * gesture that drew it.
 */
export interface CircleItRingPortV1 {
  readonly armed: boolean;
  readonly onRingStaged: (points: readonly PointShape[]) => void;
  readonly onRingCleared: () => void;
  /** A cancelled or empty gesture; unlike clearing, never fires on pointer-down. */
  readonly onRingCancelled?: () => void;
}

/**
 * CR7 Cut 2 — the consent boundary of the whole ring assist, as a predicate.
 *
 * True means "this pointer-up finished a Circle It ring", and the pointer-up
 * handler must then STAGE it for review. False means the gesture is an ordinary
 * Lasso, whose pointer-up publishes a selection. Getting this wrong in the
 * permissive direction is precisely the shortcut ADR 0073 refuses in words:
 * pointer-up stages, a labelled press accepts.
 *
 * It is a named export, and named exactly, so the guard can be neutralised
 * mechanically and a test can prove the neutralisation is not equivalent
 * (`circleItConsent.contract.test.ts`).
 */
export function circleItRingGestureFinishedV1(
  document: EditorDocument | null,
  interaction: CanvasInteraction,
): boolean {
  // CR7C_MUTATION_GUARD_RING_STAGES
  return document !== null && interaction?.type === 'lasso' && interaction.mode === 'ring-assist';
}

type LassoTraceMode = 'polygon' | 'magneticLasso';

export interface CanvasInteractionResult {
  readonly cancelPaintGesture: (pointerId?: number) => boolean;
  readonly cursorClass: string;
  readonly onCanvasClick: (event: ReactMouseEvent<HTMLElement>) => void;
  readonly onCanvasContextMenu: (event: ReactMouseEvent<HTMLElement>) => void;
  readonly onCanvasDoubleClick: (event: ReactMouseEvent<HTMLElement>) => void;
  readonly onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  readonly endPointer: (event: PointerEvent<HTMLElement>) => void;
  readonly clearHealEdgeReadout: () => void;
  readonly healEdgeReadoutRef: MutableRefObject<HTMLDivElement | null>;
  /** Set while a press with the active tool would be refused; its reason fills the readout. */
  readonly pressBlock: ToolPressBlock | null;
  readonly pressBlockReadoutRef: MutableRefObject<HTMLDivElement | null>;
  /** The gradient still on the canvas to edit, and how its handles change it. Null while a new one is drawn. */
  readonly gradientLine: GradientLine | null;
  readonly gradientControls: GradientEditControls;
  /** The Color Picker's live swatch beside the pointer; filled and placed by the hook. */
  readonly pickerLoupeRef: MutableRefObject<HTMLDivElement | null>;
  readonly clearPointerCursor: () => void;
  readonly commitCrop: (rect: RectShape, options?: { angle?: number; constrain?: boolean }) => void;
  /**
   * Finish or abandon a Free Transform without a keyboard. Enter and Escape
   * were the only routes, and the three commits and the cancel restore are all
   * private to this hook, so the on-canvas touch strip has to be handed the
   * same two functions the key handler calls rather than a reconstruction.
   */
  readonly commitActiveTransform: (draft: TransformInteraction) => void;
  readonly cancelActiveTransform: (draft: TransformInteraction) => void;
  readonly updateCropPreviewRect: (rect: RectShape, changedDimension?: 'width' | 'height') => void;
}

type CanvasWandPreviewRequest = WandPreviewRequest;

interface CachedWandPreview {
  readonly dedupePoint: LocalPoint;
  readonly exact: boolean;
  readonly key: string;
  readonly selection: Selection;
  readonly sourceKey: string;
}

const WAND_WORKER_PIXEL_THRESHOLD = 1_000_000;
const WAND_PROGRESS_HINT_DELAY_MS = 200;
const GRADIENT_MIN_DRAG_CSS_PIXELS = 4;
/** Screen distance filters click jitter even when zoomed far out. */
function gradientPressIsDrag(press: LocalPoint, event: { readonly clientX: number; readonly clientY: number }): boolean {
  return Math.hypot(event.clientX - press.x, event.clientY - press.y) >= GRADIENT_MIN_DRAG_CSS_PIXELS;
}
/** Screen travel before a Free Transform press outside every handle starts rubber-banding the box. */
const TRANSFORM_BOX_MIN_DRAG_CSS_PIXELS = 4;

function transformBoxPressIsDrag(draft: TransformInteraction, clientX: number, clientY: number): boolean {
  const press = draft.pendingPressClient;
  return !press || Math.hypot(clientX - press.x, clientY - press.y) >= TRANSFORM_BOX_MIN_DRAG_CSS_PIXELS;
}

function snapshotRasterLayerGeometry(layer: Layer): RasterLayerGeometry {
  return {
    offset: { x: layer.offset.x, y: layer.offset.y },
    rotation: layer.rotation,
    size: { w: layer.size.w, h: layer.size.h },
    sourceSize: layerSourceSize(layer),
    quad: layer.quad ?? null,
  };
}

/**
 * The per-stroke Liquify inputs read at the press: the brush scale that makes
 * the warp cover the document-pixel ring on a resized layer, the selection
 * weight, and Alt's flip of the mode.
 */
function liquifyStrokeOptions(
  target: DrawableTarget,
  grid: { width: number; height: number },
  invertMode: boolean,
): Pick<LiquifySession, 'brushScale' | 'selectionWeight' | 'invertMode'> {
  const selection = useEditorStore.getState().document?.selection ?? null;
  return {
    brushScale: target.width / Math.max(1, target.layer.size.w),
    selectionWeight: liquifySelectionWeight(selection, target.layer, target.width, target.height, grid),
    invertMode,
  };
}

/**
 * The selection value of each Liquify grid cell, or `undefined` with no selection.
 * The warp reads the grid bilinearly, so a cell's offset reaches every source
 * pixel within one cell of its centre; a cell takes the least selection value
 * over that span (centre and corners), so no unselected pixel moves on a grid
 * coarser than the layer. Each cell is read once per stroke.
 */
function liquifySelectionWeight(
  selection: Selection | null,
  layer: Layer,
  width: number,
  height: number,
  grid: { width: number; height: number },
): ((gx: number, gy: number) => number) | undefined {
  if (!selection) return undefined;
  const toDocument = prepareSourceToDocumentPoint(snapshotRasterLayerGeometry(layer));
  const cellW = width / grid.width;
  const cellH = height / grid.height;
  const reachX = Math.max(0, cellW - 0.501);
  const reachY = Math.max(0, cellH - 0.501);
  const cache = new Float32Array(grid.width * grid.height).fill(-1);
  const point = { x: 0, y: 0 };
  const valueAt = (x: number, y: number) => (
    toDocument(Math.min(width - 0.5, Math.max(0.5, x)), Math.min(height - 0.5, Math.max(0.5, y)), point)
      ? selectionValueAt(selection, point.x, point.y)
      : 0
  );
  return (gx, gy) => {
    const index = gy * grid.width + gx;
    let value = cache[index]!;
    if (value < 0) {
      const cx = (gx + 0.5) * cellW;
      const cy = (gy + 0.5) * cellH;
      value = valueAt(cx, cy);
      if (reachX > 0 || reachY > 0) {
        value = Math.min(value, valueAt(cx - reachX, cy - reachY), valueAt(cx + reachX, cy - reachY), valueAt(cx - reachX, cy + reachY), valueAt(cx + reachX, cy + reachY));
      }
      cache[index] = value;
    }
    return value;
  };
}

/**
 * The three input sub-hooks are leaf modules (SHAPE2 lane B): the keyboard and
 * paste listeners, the coordinate cache, and the ref belt. `useCanvasInteractionState`
 * and its type are re-exported here under the names `CanvasView.tsx` has always
 * imported from this file, so the coordinator stays the one import site for the
 * whole interaction surface.
 */
export { useCanvasInteractionState, type CanvasInteractionState };

// ── 5. Tool session types ────────────────────────────────────────────────────

/**
 * One magnetic-lasso gesture's cached pixel source and livewire wavefront.
 * The pixels are read once per gesture (not per anchor), and the wavefront is
 * rebuilt only when a new anchor lands or the cursor leaves the solved region
 * — see GIMP_ALGORITHMS.md §5.9.4.
 */
interface MagneticLivewireSession {
  /** Document revision + sampling + contrast options the cached wavefront belongs to. */
  readonly key: string;
  /** Document revision + sampling options for the worker's uploaded pixel buffer (excludes contrast). */
  readonly pixelSourceKey: string;
  readonly pixels: ExportPixelBuffer;
  readonly space: 'document' | 'layer';
  readonly layer: Layer | null;
  anchor: LocalPoint | null;
  region: LivewireRegion | null;
  field: LivewireLinkField | null;
  /** Set when the last region exceeded the solver budget. */
  overBudget: boolean;
  /** Bumped on every field write or anchor change so late async replies cannot overwrite newer state. */
  solveToken: number;
}

interface MagneticPathRequest extends WandPreviewRequest {
  /** Anchor the live path is traced from; part of the scheduler dedupe key. */
  readonly anchor: LocalPoint;
}

interface MagneticPathResult {
  readonly cursor: LocalPoint;
  readonly fallback: boolean;
  readonly path: PointShape[];
}

interface BrushFlushState {
  readonly fingerprint: string;
  readonly document: EditorDocument | null;
  readonly bridge: LayerResourceBridge | null;
}
// ── 6. Gesture transaction coordinator ───────────────────────────────────────

/**
 * How long a move or transform drag must rest before its preview is published
 * to the store (panels then show the live position). While the pointer keeps
 * moving only the canvas draws the preview.
 */
const DRAG_PREVIEW_REST_PUBLISH_MS = 120;

/**
 * How far a quad turned, from its top edge, in (-pi, pi]: the edge crossing
 * the -x axis must not read as a 360 degree turn.
 */
function quadRotationDelta(start: TransformCorners, corners: TransformCorners): number {
  const delta = Math.atan2(corners[1].y - corners[0].y, corners[1].x - corners[0].x)
    - Math.atan2(start[1].y - start[0].y, start[1].x - start[0].x);
  return delta - Math.ceil((delta - Math.PI) / (2 * Math.PI)) * 2 * Math.PI;
}

/** The guides a Crop or Marquee edge snaps to now. Alt bypasses them, as it does for Move. */
function edgeSnapGuides({ altKey }: { readonly altKey: boolean }): readonly Guide[] {
  const { document, showGuides, snapToGuides } = useEditorStore.getState();
  return document && showGuides && snapToGuides && !altKey ? document.guides : [];
}

export function useCanvasInteraction(ports: CanvasInteractionPorts): CanvasInteractionResult {
  const {
    activeEditTarget,
    activeRasterLayer,
    activeTool,
    addGuide,
    applySelection,
    backgroundColor,
    beginInlineTextEdit,
    beginInlineTextPlacement,
    beginWandBusyOverlay,
    circleItRing,
    commitCompletedResourceCommand,
    commitDocumentChange,
    executeManualDocumentGeometry,
    commitInlineTextEdit,
    compositorRef,
    containerRef,
    cropPreviewCompletionRef,
    deleteGuide,
    dirtyRef,
    document,
    foregroundColor,
    inlineTextEdit,
    moveGuide,
    openImageInDocumentTab,
    presentPaintFrameNow,
    previewDocument,
    previewSelectionOverlay,
    recordPickedColor,
    resolveWandWorkerHost,
    schedulePaintFrameFlush,
    selectionSourceCacheRef,
    setBackgroundColor,
    setCursor,
    setForegroundColor,
    setViewport,
    showGuides,
    showRulers,
    showToast,
    showZoomReadout,
    snapToGuides,
    state,
    straightPaintGesture,
    tabOperationBusyRef,
    toolOptions,
    viewport,
    zoomAtPoint,
    zoomRegionGesture,
  } = ports;
  /*
   * CR7 Cut 2 — the ring port is read through a ref so the keydown effect below
   * keeps its existing dependency list. A caller may rebuild the port object
   * every render; the gesture must not restart because of it.
   */
  const circleItRingRef = useRef<CircleItRingPortV1 | undefined>(circleItRing);
  circleItRingRef.current = circleItRing;
  const pendingAsyncCommitRef = useRef<PendingAsyncTileCommit | null>(null);
  const askSpotPressRef = useRef<{ pointerId: number; document: EditorDocument; start: LocalPoint; mark: LocalPoint; dragged: boolean } | null>(null);
  const paintFrameFlushPortRef = useRef<PaintFrameFlushPort>({
    dirtyRef,
    schedulePaintFrameFlush,
    presentPaintFrameNow,
    pendingAsyncCommitRef,
  });
  paintFrameFlushPortRef.current = {
    dirtyRef,
    schedulePaintFrameFlush,
    presentPaintFrameNow,
    pendingAsyncCommitRef,
  };
  useEffect(() => () => {
    pendingAsyncCommitRef.current?.settleSync();
  }, []);
  // UI/runtime identity belongs here rather than in the reusable paint model.
  const brushFlushStateRef = useRef(new WeakMap<BrushStroke, BrushFlushState>());
  const initialBrushChannelsRef = useRef(useEditorStore.getState().channelTarget);
  const brushChannelReplayRef = useRef(!initialBrushChannelsRef.current.red
    || !initialBrushChannelsRef.current.green || !initialBrushChannelsRef.current.blue);
  // The compositor starts with all channels targeted, but CanvasView propagates
  // later channel changes on rAF, with no readable applied-target witness here.
  // A change can even precede pointerdown. Keep legacy full replay after any
  // channel interaction for this canvas mount rather than guess when it landed.
  useLayoutEffect(() => {
    if (useEditorStore.getState().channelTarget !== initialBrushChannelsRef.current) {
      brushChannelReplayRef.current = true;
    }
    return useEditorStore.subscribe((current, previous) => {
      if (current.channelTarget !== previous.channelTarget) {
        brushChannelReplayRef.current = true;
      }
    });
  }, []);
  const {
    brushCursorRef,
    pressBlockedRef,
    brushRingHiddenRef,
    brushHudRef,
    altHeldRef,
    healStrokeRef,
    cloneAlignedOffsetRef,
    cloneRef,
    convolveRef,
    commitCropRef,
    cropHoverTarget,
    guideDraft,
    guideDragRef,
    guideSnapMarksRef,
    interaction,
    interactionRef,
    isPanning,
    lastCursorRef,
    layerPicker,
    liquifyRef,
    moveRef,
    moveHoverRef,
    selectionMoveRef,
    dragPreviewDocumentRef,
    panRef,
    pinchRef,
    quickMaskStrokeRef,
    rulerHover,
    selectedGuideId,
    setRulerHover,
    setCropHoverTarget,
    setTransformHoverCursor,
    transformHoverCursor,
    setGuideDraft,
    setInteraction,
    setIsPanning,
    setLayerPicker,
    setSelectedGuideId,
    setSpacePanning,
    setWandPreviewSelection,
    spacePanning,
    spacePressedRef,
    smudgeRef,
    strokeRef,
    touchGesturePointerIdsRef,
    touchPointersRef,
  } = state;
  const brushAdjust = useBrushAdjustGesture(brushHudRef);
  const wandPreviewLastPointRef = useRef<LocalPoint | null>(null);
  const wheelRunRef = useRef<WheelRun | null>(null);
  const wheelQueueRef = useRef<readonly WheelStep[]>([]);
  const wheelFrameRef = useRef(0);
  const dragViewRef = useRef<OncePerFrame | null>(null);
  /**
   * One run of Direct Selection arrow-key nudges. `key` matches the coalesce
   * key of the History entry the run keeps replacing; `undoDocument` is the
   * document captured BEFORE the first nudge, retained so the merged entry
   * undoes to pre-run geometry (see DocumentMutationOptions.undoDocument for
   * why updateVectorContent may carry one at all). The run is only trusted
   * while the top of the undo stack still carries its key — any interleaved
   * command starts a fresh run, so a stale retained document can never become
   * an undo target.
   */
  const vectorNudgeRunRef = useRef<{ key: string; undoDocument: EditorDocument } | null>(null);
  const guideNudgeRunRef = useRef<{ key: string; guideId: string; undoDocument: EditorDocument } | null>(null);
  const layerNudgeRunRef = useRef<{ key: string; layerId: string; kind: 'layer' | 'mask'; undoDocument: EditorDocument } | null>(null);
  const wandPreviewPointerInsideRef = useRef(false);
  const wandToleranceScrubActiveRef = useRef(false);
  const wandPreviewCacheRef = useRef<CachedWandPreview | null>(null);
  const marqueeGestureRef = useRef<MarqueeGestureState | null>(null);
  const lassoGestureRef = useRef<LassoGestureState | null>(null);
  const lassoTracePressRef = useRef<{
    document: EditorDocument;
    modifiers: SelectionModifierKeys;
    mode: LassoTraceMode;
    point: LocalPoint;
    pointerId: number;
  } | null>(null);
  const lassoTraceClickRef = useRef<{
    document: EditorDocument | null;
    mode: LassoTraceMode;
    vertices: readonly PointShape[] | null;
  } | null>(null);
  /** Where the pointer really is while Shift holds the Polygon Lasso preview on a 45° line. */
  const polygonPointerRef = useRef<LocalPoint | null>(null);
  /** The pointer's last place in a held Lasso drag, so Space can carry the outline by the difference. */
  const lassoPointerRef = useRef<LocalPoint | null>(null);
  const cancelledSelectionPointerIdRef = useRef<number | null>(null);
  const zoomPressRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  /** An Alt press with the Zoom tool: a click zooms out on release, a sideways drag zooms smoothly about the press. */
  const zoomScrubRef = useRef<{ pointerId: number; x: number; y: number; camera: Viewport; moved: boolean } | null>(null);
  /** The pointer rests where a selection-tool press would carry the outline. */
  const [selectionMoveHover, setSelectionMoveHover] = useState(false);
  const [vectorEditHover, setVectorEditHover] = useState(false);
  const modifierKeysRef = useRef<SelectionModifierKeys>({ shiftKey: false, altKey: false });
  const [modifierKeys, setModifierKeys] = useState<SelectionModifierKeys>({ shiftKey: false, altKey: false });

  const syncModifierKeys = useCallback((shiftKey: boolean, altKey: boolean) => {
    const prev = modifierKeysRef.current;
    if (prev.shiftKey === shiftKey && prev.altKey === altKey) {
      return false;
    }
    const next = { shiftKey, altKey };
    modifierKeysRef.current = next;
    setModifierKeys(next);
    return true;
  }, []);

  useEffect(() => {
    if (isSelectionTool(activeTool) || activeTool === 'bucket') {
      void preloadSelectionOutline();
    }
  }, [activeTool]);

  /** The next Polygon Lasso corner: Shift snaps it to 45°, except on the first corner's close target. */
  const polygonCorner = useCallback((points: readonly PointShape[], pointer: LocalPoint, shiftKey: boolean): LocalPoint => {
    const last = points[points.length - 1];
    const snaps = resolvePolygonAngleLock(lassoGestureRef.current, shiftKey);
    if (!last || !snaps || (points.length >= 3 && lassoStartVertexClose(points[0], pointer, viewport.zoom))) return pointer;
    return snapPointToAngle(last, pointer);
  }, [viewport.zoom]);

  useEffect(() => {
    const refreshMarqueeForModifiers = (shiftKey: boolean, altKey: boolean) => {
      const live = interactionRef.current;
      if (live?.type === 'lasso' && live.mode === 'polygon' && polygonPointerRef.current) {
        live.preview = polygonCorner(live.points, polygonPointerRef.current, shiftKey);
        if (brushCursorRef.current) brushCursorRef.current = { ...brushCursorRef.current };
        return;
      }
      if (live?.type !== 'marquee' || live.drag?.kind !== 'draw') {
        return;
      }
      if (!spacePressedRef.current) {
        const constraints = resolveMarqueeDragConstraints(marqueeGestureRef.current, { shiftKey, altKey });
        const aspectRatio = aspectRatioPresetValue(toolOptions.marqueeAspectRatio);
        const current = snapPointToGuides(live.current, edgeSnapGuides({ altKey }), useEditorStore.getState().viewport.zoom);
        live.rect = normalizedRect(live.start, current, constraints.constrainAspect, constraints.fromCenter, aspectRatio);
      }
      if (brushCursorRef.current) {
        brushCursorRef.current = { ...brushCursorRef.current };
      }
    };

    const onSelectionModifierKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) {
        return;
      }
      const changed = syncModifierKeys(event.shiftKey, event.altKey);
      if (changed || event.code === 'Space') {
        refreshMarqueeForModifiers(event.shiftKey, event.altKey);
      }
    };

    const onWindowBlur = () => {
      if (syncModifierKeys(false, false)) {
        refreshMarqueeForModifiers(false, false);
      }
      // The release of a Draw Horizon line or a turn may never arrive: put its angle back now.
      const live = interactionRef.current;
      const held = live?.type === 'crop' ? live.horizon ?? live.turn : undefined;
      if (live?.type === 'crop' && held) {
        const container = containerRef.current;
        if (container?.hasPointerCapture?.(held.pointerId)) container.releasePointerCapture(held.pointerId);
        const next = { ...live, angle: held.baseAngle, horizon: undefined, turn: undefined };
        interactionRef.current = next;
        setInteraction(next);
      }
    };

    window.addEventListener('keydown', onSelectionModifierKey);
    window.addEventListener('keyup', onSelectionModifierKey);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onSelectionModifierKey);
      window.removeEventListener('keyup', onSelectionModifierKey);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [brushCursorRef, containerRef, interactionRef, setInteraction, spacePressedRef, syncModifierKeys, polygonCorner, toolOptions.marqueeAspectRatio]);
  const canvasKeyboardInteractionPorts = useMemo(() => ({
    isAutomationWorkspaceTarget,
    isEditableTarget,
    isCanvasPointerTarget: (target: EventTarget | null) => {
      const container = containerRef.current;
      return container !== null && isCanvasToolTarget({ target, currentTarget: container });
    },
    getViewState: useEditorStore.getState,
    spacePressedRef,
    setSpacePanning,
    ownsActiveCanvasDrag: () => marqueeGestureRef.current !== null
      || (interactionRef.current?.type === 'marquee' && Boolean(interactionRef.current.drag))
      || (interactionRef.current?.type === 'lasso' && interactionRef.current.mode !== 'polygon')
      || interactionRef.current?.type === 'shape' || interactionRef.current?.type === 'text-placement',
    openImage: async (file: File, mode: 'open' | 'place', options: { recordRecent: false }) => {
      await openImageInDocumentTab(file, mode, { ...options, pasted: true });
    },
    showError: (error: unknown) => showToast(clipboardPasteErrorMessage(error, true), 'error'),
    showNoImage: () => showToast(CLIPBOARD_COPY.noImage, 'info'),
  }), [containerRef, interactionRef, openImageInDocumentTab, setSpacePanning, showToast, spacePressedRef]);
  useCanvasKeyboardInteraction(canvasKeyboardInteractionPorts);

  const canvasPointerCoordinatePorts = useMemo(() => ({
    brushCursor: brushCursorRef,
    container: containerRef,
    documentSize: document ? { height: document.height, width: document.width } : null,
    lastCursor: lastCursorRef,
    setCursor,
    viewport,
  }), [brushCursorRef, containerRef, document, lastCursorRef, setCursor, viewport]);
  const { getLocalPoint, remeasure, screenToDocument, updateCursor } = useCanvasPointerCoordinates(canvasPointerCoordinatePorts);

  const getDrawableTarget = useDrawableTarget(useMemo(() => ({
    activeEditTarget,
    document,
  }), [activeEditTarget, document]));
  const activeDrawableHidden = useMemo(() => documentDrawableIsHidden(document), [document]);

  // Move and transform drags produce a preview document per pointermove, and
  // each store publish re-renders every document subscriber (tens of ms). So
  // the per-move previews merge onto one animation frame, and that frame only
  // hands the preview to the canvas (`dragPreviewDocumentRef`, drawn by the
  // render loop). The store gets it when the pointer rests, and always before
  // a commit reads the document back.
  //
  // Three entry points, and the distinction is load-bearing:
  //  - `schedulePreviewDocument` is for per-pointermove previews only.
  //  - `publishPreviewDocument` is for terminal publishes (cancel, restore,
  //    escape). It drops any pending frame so a stale drag preview can never
  //    land on top of the restored document.
  //  - `flushPreviewDocument` settles the store synchronously; `endPointer`
  //    calls it before the move commit reads the document back out.
  const pendingPreviewRef = useRef<Readonly<{
    before: EditorDocument;
    next: EditorDocument;
  }> | null>(null);
  const dragPreviewLineageRef = useRef<Readonly<{
    before: EditorDocument;
    current: EditorDocument;
  }> | null>(null);
  const previewFrameRef = useRef<number | null>(null);

  const previewRestTimerRef = useRef<number | null>(null);

  const cancelPreviewFrame = useCallback(() => {
    if (previewFrameRef.current !== null) {
      cancelAnimationFrame(previewFrameRef.current);
      previewFrameRef.current = null;
    }
    if (previewRestTimerRef.current !== null) {
      window.clearTimeout(previewRestTimerRef.current);
      previewRestTimerRef.current = null;
    }
  }, []);

  const publishPreviewDocument = useCallback((next: EditorDocument) => {
    cancelPreviewFrame();
    pendingPreviewRef.current = null;
    dragPreviewLineageRef.current = null;
    // A terminal publish must also drop the canvas-only preview: after an
    // Escape the store may still hold the very object that preview overrides.
    dragPreviewDocumentRef.current = null;
    dirtyRef.current = true;
    previewDocument(next);
  }, [cancelPreviewFrame, dirtyRef, dragPreviewDocumentRef, previewDocument]);

  const publishOwnedDragPreview = useCallback((pending: Readonly<{
    before: EditorDocument;
    next: EditorDocument;
  }> | null) => {
    if (!pending) {
      return;
    }

    const live = useEditorStore.getState().document;
    const lineage = dragPreviewLineageRef.current;
    const expectedLive = lineage?.before === pending.before
      ? lineage.current
      : pending.before;

    // A preview may replace only the exact drag-start object or the exact
    // preview object this gesture published last. A same-document History,
    // automation, or tab mutation is a different object and wins the race;
    // the pending drag frame is discarded instead of overwriting it.
    if (live !== expectedLive) {
      dragPreviewLineageRef.current = null;
      return;
    }

    previewDocument(pending.next);
    dragPreviewLineageRef.current = {
      before: pending.before,
      current: pending.next,
    };
  }, [previewDocument]);

  const flushPreviewDocument = useCallback(() => {
    cancelPreviewFrame();
    const pending = pendingPreviewRef.current;
    pendingPreviewRef.current = null;

    publishOwnedDragPreview(pending);
    if (dragPreviewDocumentRef.current) {
      dragPreviewDocumentRef.current = null;
      dirtyRef.current = true;
    }
  }, [cancelPreviewFrame, dirtyRef, dragPreviewDocumentRef, publishOwnedDragPreview]);

  const schedulePreviewDocument = useCallback((before: EditorDocument, next: EditorDocument) => {
    pendingPreviewRef.current = { before, next };

    if (previewFrameRef.current !== null) {
      return;
    }

    previewFrameRef.current = requestAnimationFrame(() => {
      previewFrameRef.current = null;
      const pending = pendingPreviewRef.current;
      if (!pending) return;
      // The canvas override names the exact store object this gesture may
      // replace (same ownership rule as `publishOwnedDragPreview`), so a
      // History, automation or tab change wins without any clean-up here.
      const lineage = dragPreviewLineageRef.current;
      dragPreviewDocumentRef.current = {
        before: lineage?.before === pending.before ? lineage.current : pending.before,
        preview: pending.next,
      };
      dirtyRef.current = true;
      if (previewRestTimerRef.current !== null) window.clearTimeout(previewRestTimerRef.current);
      previewRestTimerRef.current = window.setTimeout(() => {
        previewRestTimerRef.current = null;
        const resting = pendingPreviewRef.current;
        pendingPreviewRef.current = null;
        publishOwnedDragPreview(resting);
      }, DRAG_PREVIEW_REST_PUBLISH_MS);
    });
  }, [dirtyRef, dragPreviewDocumentRef, publishOwnedDragPreview]);

  useEffect(() => () => {
    cancelPreviewFrame();
    pendingPreviewRef.current = null;
    dragPreviewLineageRef.current = null;
    dragPreviewDocumentRef.current = null;
  }, [cancelPreviewFrame, dragPreviewDocumentRef]);

  const copyTarget = useCallback(
    (target: DrawableTarget, backupId: string) => {
      const bridge = useEditorStore.getState().resourceBridge;

      copyDrawableTarget(bridge, target, backupId);
    },
    [],
  );

  const restoreTarget = useCallback(
    (target: DrawableTarget, backupId: string) => {
      const bridge = useEditorStore.getState().resourceBridge;

      restoreDrawableTarget(bridge, target, backupId);
    },
    [],
  );

  const applyCoverage = useCallback(
    (target: DrawableTarget, coverage: Uint8Array, erase: boolean, blendMode: BlendMode = 'normal', opacity = toolOptions.brushOpacity / 100, effect?: PaintCoverageEffect, colorHex = foregroundColor) => {
      const fg = hexToRgba(colorHex);
      const maskValue = erase ? 0 : lumaSrgb(fg);
      const color = target.kind === 'mask'
        ? [maskValue, maskValue, maskValue, 1] as const
        : rgbaToLinearTuple(fg);
      useEditorStore.getState().resourceBridge?.applyCoverage(
        target.layer.id,
        target.kind,
        target.width,
        target.height,
        coverage,
        color,
        opacity,
        erase,
        blendMode,
        effect,
      );
      dirtyRef.current = true;
    },
    [dirtyRef, foregroundColor, toolOptions.brushOpacity],
  );

  const applyCoverageRegion = useCallback(
    (
      target: DrawableTarget,
      backupId: string,
      rect: { x: number; y: number; w: number; h: number },
      coverage: Uint8Array,
      erase: boolean,
      blendMode: BlendMode = 'normal',
      opacity = toolOptions.brushOpacity / 100,
      effect?: PaintCoverageEffect,
    ) => {
      const fg = hexToRgba(foregroundColor);
      const maskValue = erase ? 0 : lumaSrgb(fg);
      const color = target.kind === 'mask'
        ? [maskValue, maskValue, maskValue, 1] as const
        : rgbaToLinearTuple(fg);
      useEditorStore.getState().resourceBridge?.applyCoverageRegion(
        target.layer.id,
        target.kind,
        backupId,
        target.width,
        target.height,
        rect,
        coverage,
        color,
        opacity,
        erase,
        blendMode,
        effect,
      );
      dirtyRef.current = true;
    },
    [dirtyRef, foregroundColor, toolOptions.brushOpacity],
  );

  // Push the current accumulated stroke coverage to the drawable. Permanent bounds remain
  // history/full-restyle evidence; resettable pending bounds bound only the next upload.
  // `restoreForFallback` controls whether a genuinely boundless path first restores the
  // drawable (needed mid-stroke only).
  const applyStrokeCoverage = useCallback(
    (
      target: DrawableTarget,
      backupId: string,
      strokes: readonly BrushStroke[],
      erase: boolean,
      blendMode: BlendMode,
      restoreForFallback: boolean,
      effect?: PaintCoverageEffect,
      gpuStrokeKey?: string | null,
    ) => {
      // Every stroke (primary + symmetry mirrors) shares one coverage buffer; upload the
      // union of their dirty rects so mirrored dabs are always inside the refreshed region.
      const primary = strokes[0];

      if (!primary) {
        return;
      }

      const bridge = useEditorStore.getState().resourceBridge;
      const channelTarget = useEditorStore.getState().channelTarget;
      const opacity = toolOptions.brushOpacity / 100;
      const fingerprint = coverageFlushFingerprint(target, erase, blendMode, foregroundColor, opacity, effect, channelTarget);
      const previousFlush = brushFlushStateRef.current.get(primary);
      if (channelTarget !== initialBrushChannelsRef.current) {
        brushChannelReplayRef.current = true;
      }
      const mustRestyleFullStroke = brushChannelReplayRef.current
        || (previousFlush !== undefined
          && (previousFlush.fingerprint !== fingerprint
          || previousFlush.document !== document
          || previousFlush.bridge !== bridge));
      const rect = mustRestyleFullStroke
        ? combinedStrokeDirtyRect(strokes)
        : combinedPendingStrokeDirtyRect(strokes);

      if (rect) {
        if (gpuStrokeKey && bridge?.applyGpuBrushDabs) {
          const restyle = mustRestyleFullStroke || previousFlush === undefined;
          const dabs = restyle ? allStrokeDabs(strokes) : consumePendingStrokeDabs(strokes);
          const fg = hexToRgba(foregroundColor);
          const maskValue = erase ? 0 : lumaSrgb(fg);
          const color = target.kind === 'mask'
            ? [maskValue, maskValue, maskValue, 1] as const
            : rgbaToLinearTuple(fg);
          if (
            bridge.applyGpuBrushDabs(
              target.layer.id,
              target.kind,
              backupId,
              gpuStrokeKey,
              target.width,
              target.height,
              rect,
              dabs,
              restyle,
              color,
              opacity,
              erase,
              blendMode,
              effect,
              strokeSelectionClip(strokes),
            )
          ) {
            dirtyRef.current = true;
            clearPendingStrokeBounds(strokes);
            brushFlushStateRef.current.set(primary, { fingerprint, document, bridge });
            return;
          }
        }
        const coverage = coverageToTextureBytesRegion(
          strokeCoverageSource(primary),
          primary.width,
          rect,
          primary.coverageScratch,
        );
        primary.coverageScratch = coverage;
        applyCoverageRegion(
          target,
          backupId,
          rect,
          coverage,
          erase,
          blendMode,
          undefined,
          effect,
        );
        clearPendingStrokeBounds(strokes);
        brushFlushStateRef.current.set(primary, { fingerprint, document, bridge });
        return;
      }

      // A move that did not stamp any new coverage has no GPU work unless a
      // style/identity change above selected the permanent footprint. Nor has a
      // stroke that is still beside the drawable and has stamped nothing on it.
      if (combinedStrokeDirtyRect(strokes) || !restoreForFallback || !strokeHasCoverage(primary)) {
        return;
      }

      if (restoreForFallback) {
        restoreTarget(target, backupId);
      }

      applyCoverage(target, coverageToTextureBytes(primary.coverage), erase, blendMode, undefined, effect);
      clearPendingStrokeBounds(strokes);
      brushFlushStateRef.current.set(primary, { fingerprint, document, bridge });
    },
    [applyCoverage, applyCoverageRegion, brushFlushStateRef, dirtyRef, document, foregroundColor, restoreTarget, toolOptions.brushOpacity],
  );

  const applyImage = useCallback(
    (target: DrawableTarget, pixels: Uint8Array, opacity: number, replace = false, paintEncoding?: PaintImageEncoding) => {
      useEditorStore.getState().resourceBridge?.applyImage(target.layer.id, target.kind, target.width, target.height, pixels, opacity, replace, paintEncoding);
      dirtyRef.current = true;
    },
    [dirtyRef],
  );

  /**
   * Region-scoped variant of {@link applyImage}. `pixels` is the **rect-packed**
   * sub-image (exactly `rect.w * rect.h * 4` bytes — the compositor refuses any
   * other length); only `rect` is uploaded and composited, sampling the
   * pre-gesture `sourceId` snapshot so texels outside the rect keep their exact
   * RGBA16F values instead of being rewritten from the 8-bit buffer. Returns
   * false when the seam is unavailable, so callers fall back to the
   * whole-drawable path. Callers holding a full-drawable buffer pack it with
   * {@link imagePixelsRegion} first; the clone frame fills a rect-sized buffer
   * directly and so never materialises a full-drawable one at all.
   *
   * In composite mode this is also what lets Clone drop its per-sample restore:
   * the shader samples `sourceId` — the pre-gesture backup — rather than the
   * destination, so `region(backup, rect, paint)` equals
   * `restore(backup); applyImage(wholePaint)` restricted to `rect`. Outside the
   * rect the whole-drawable form composites zero alpha over the backup, which
   * is the identity for every pixel the drawable's opening full apply already
   * settled — so the two paths agree byte for byte, frame for frame.
   */
  const applyImageRegion = useCallback(
    (
      target: DrawableTarget,
      sourceId: string,
      rect: PixelRegionRect,
      pixels: Uint8Array,
      opacity: number,
      replace = false,
      paintEncoding?: PaintImageEncoding,
    ) => {
      const bridge = useEditorStore.getState().resourceBridge;

      if (!bridge?.applyImageRegion) {
        return false;
      }

      const applied = bridge.applyImageRegion(
        target.layer.id,
        target.kind,
        sourceId,
        target.width,
        target.height,
        rect,
        pixels,
        opacity,
        replace,
        paintEncoding,
      );

      if (applied) {
        dirtyRef.current = true;
      }

      return applied;
    },
    [dirtyRef],
  );

  /**
   * Builds the retained tile pair for a completed region edit against the live
   * resource bridge. `unavailable` means the caller must publish its existing
   * full-drawable snapshot command instead.
   */
  const planTileHistory = useCallback(
    (target: DrawableTarget, beforeSourceId: string, rects: readonly TileCaptureRect[]): RegionTileHistoryPlan => {
      const bridge = useEditorStore.getState().resourceBridge;
      const capture = bridge?.captureDrawableTiles;

      if (!capture || !bridge?.restoreDrawableTilesChecked) {
        return { status: 'unavailable' };
      }

      const captureOptions = target.kind === 'layer' ? { preferHalfFloat: true } : undefined;
      const capturePair = target.kind === 'layer' ? bridge?.captureDrawableTilePair : undefined;
      return planRegionTileHistoryFromRects(
        {
          captureTiles: (sourceId, tileRects) => capture(target.layer.id, target.kind, sourceId, tileRects, captureOptions),
          captureTilePair: capturePair
            ? (beforeId, afterId, tileRects) => capturePair(target.layer.id, target.kind, beforeId, afterId, tileRects, captureOptions)
            : undefined,
        },
        beforeSourceId,
        target.layer.id,
        rects,
        target.width,
        target.height,
        target.kind,
      );
    },
    [],
  );

  /**
   * Publishes a completed raster gesture as a checked tile-pair command. No GPU
   * snapshot is retained: undo/redo re-upload the exact 256 px tiles the edit
   * touched, and the retained typed arrays are released when the command leaves
   * history permanently.
   */
  const commitRegionTileCommand = useCallback(
    (label: string, target: DrawableTarget, diff: RegionTileDiff, options?: CompletedResourceCommandOptions) => {
      const parts = createCompatibleRegionTileDiffCommandParts(
        { layerId: target.layer.id, kind: target.kind },
        diff,
        () => useEditorStore.getState().resourceBridge,
      );
      const witness = commitCompletedResourceCommand(
        label,
        parts.redo,
        parts.undo,
        undefined,
        parts.memoryBytes,
        {
          ...options,
          disposeRetainedSnapshots: parts.dispose,
          spillController: parts.spill,
        },
      );
      const committed = useEditorStore.getState().document;
      if (witness && committed) {
        compositorRef.current?.adoptCachedCompositeRevision(committed);
      }
      return witness;
    },
    [commitCompletedResourceCommand, compositorRef],
  );

  // How far the last finished stroke ran past its final dab; a Shift-click line carries on from there.
  const lastStrokeGapRef = useRef(0);
  // The last see-through stroke's coverage. A Shift-click line in the same paint builds on it, so
  // the joint comes out as one stroke instead of being painted twice.
  const lastStrokeJointRef = useRef<{ paint: string; coverage: StrokeCoverageStore | BrushStroke } | null>(null);
  const jointDocumentId = document?.id;
  useEffect(() => () => { lastStrokeJointRef.current = null; }, [activeTool, jointDocumentId]);
  const jointPaint = [
    activeTool, toolOptions.brushOpacity, toolOptions.paintBlendMode, foregroundColor,
    toolOptions.dodgeBurnMode, toolOptions.dodgeBurnRange, toolOptions.dodgeBurnExposure, toolOptions.spongeMode, toolOptions.spongeRate,
  ].join();

  const beginPaint = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint, segmentStart?: LocalPoint) => {
      const target = getDrawableTarget();

      if (!target) {
        return false;
      }

      if ((activeTool === 'dodgeBurn' || activeTool === 'sponge') && target.kind !== 'layer') {
        return false;
      }

      const layerPoint = strokeStartPoint(target, segmentStart ?? docPoint);
      if (!layerPoint || (segmentStart && !strokeStartPoint(target, docPoint))) return false;

      const backupId = createId('paint-backup');
      copyTarget(target, backupId);
      const paintOptions: BrushOptions = {
        size: toolOptions.brushSize,
        hardness: activeTool === 'pencil' ? 100 : toolOptions.brushHardness,
        opacity: toolOptions.brushOpacity,
        flow: toolOptions.brushFlow,
        spacing: toolOptions.brushSpacing,
        kind: activeTool === 'eraser' ? 'eraser' : activeTool === 'pencil' ? 'pencil' : 'brush',
        ...brushStampOptions(activeTool, toolOptions),
      };
      const joint = segmentStart && lastStrokeJointRef.current?.paint === jointPaint ? lastStrokeJointRef.current.coverage : null;
      const joined = joint && 'last' in joint ? strokeCoverageStore(joint) : joint;
      const gpuStrokeKey = (
        !paintOptions.tip
        && !joined
        && (!document?.selection || selectionClipTexelShift({ ...target.layer, offset: target.offset }, target.width, target.height) !== null)
        && !target.layer.quad
        && Boolean(useEditorStore.getState().resourceBridge?.applyGpuBrushDabs)
      )
        ? backupId
        : null;
      if (gpuStrokeKey) {
        paintOptions.deferCpuRaster = true;
      }
      if (segmentStart) paintOptions.resumeDistance = lastStrokeGapRef.current;
      const initialSample: BrushSample = { x: layerPoint.x, y: layerPoint.y, pressure: pointerPressure(event) };
      const stroke = beginBrushStroke(
        target.width,
        target.height,
        target.offset,
        initialSample,
        paintOptions,
        document?.selection ?? null,
        target.layer,
      );
      const joins = joined !== null && joinBrushStroke(stroke, joined);
      const symmetryMode = activeTool === 'dodgeBurn' || activeTool === 'sponge' ? 'off' : toolOptions.symmetryMode;
      const invertMode = event.altKey && (activeTool === 'dodgeBurn' || activeTool === 'sponge');
      const radialSymmetry = {
        mirror: toolOptions.symmetryMirror,
        segments: normalizeRadialSymmetrySegments(toolOptions.symmetrySegments),
      };
      const mirrorOptions = mirrorBrushOptions(paintOptions, symmetryMode, radialSymmetry, true);
      const mirrorStrokes = mirrorSourceSamples(
        target.layer,
        document?.width ?? target.width,
        document?.height ?? target.height,
        initialSample,
        symmetryMode,
        radialSymmetry,
      ).map((mirrorSample, index) => forkBrushStroke(stroke, mirrorSample, mirrorOptions[index] ?? paintOptions, document?.selection ?? null));
      strokeRef.current = {
        straightSegment: segmentStart !== undefined,
        joined: joins ? joined : undefined,
        seeThrough: toolOptions.brushOpacity < 100 || toolOptions.brushFlow < 100 || event.pointerType === 'pen'
          || activeTool === 'dodgeBurn' || activeTool === 'sponge',
        straightPaintPointer: straightPaintGesture !== undefined
          && (event.pointerType === 'mouse' || event.pointerType === 'pen'),
        pointerId: event.pointerId,
        layerId: target.layer.id,
        targetKind: target.kind,
        width: target.width,
        height: target.height,
        backupId,
        stroke,
        symmetryMode,
        radialSymmetry,
        mirrorStrokes,
        smoother: createSmoother(initialSample),
        lastRaw: initialSample,
        gpuStrokeKey,
        pendingFrameFlush: false,
        invertMode,
      };
      applyStrokeCoverage(
        target,
        backupId,
        [stroke, ...mirrorStrokes],
        activeTool === 'eraser',
        activeTool === 'eraser' ? 'normal' : toolOptions.paintBlendMode,
        false,
        coverageEffectForTool(activeTool, toolOptions, invertMode),
        gpuStrokeKey,
      );
      return true;
    },
    [activeTool, applyStrokeCoverage, copyTarget, document, getDrawableTarget, jointPaint, straightPaintGesture, strokeRef, toolOptions],
  );

  const continuePaint = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint, admitSegment = false) => {
      const session = strokeRef.current;
      const target = getDrawableTarget();

      if (!session || !target || session.pointerId !== event.pointerId || session.layerId !== target.layer.id || session.targetKind !== target.kind) {
        return false;
      }

      if (session.straightSegment && !admitSegment) return true;

      const paintOptions: BrushOptions = {
        size: toolOptions.brushSize,
        hardness: activeTool === 'pencil' ? 100 : toolOptions.brushHardness,
        opacity: toolOptions.brushOpacity,
        flow: toolOptions.brushFlow,
        spacing: toolOptions.brushSpacing,
        kind: activeTool === 'eraser' ? 'eraser' : activeTool === 'pencil' ? 'pencil' : 'brush',
        ...brushStampOptions(activeTool, toolOptions),
        deferCpuRaster: Boolean(session.gpuStrokeKey),
      };
      const mirrorOptions = mirrorBrushOptions(paintOptions, session.symmetryMode, session.radialSymmetry);
      const selection = document?.selection ?? null;
      const appendSample = (rawSample: BrushSample) => {
        const samples = session.straightSegment ? [rawSample] : smoothPath(session.smoother, session.lastRaw, rawSample, toolOptions.brushSmoothing);
        session.lastRaw = rawSample;
        samples.forEach(extendWithMirrors);
      };
      const extendWithMirrors = (smoothed: BrushSample) => {
        extendBrushStroke(session.stroke, smoothed, paintOptions, selection, session.straightSegment);

        // Mirror the smoothed sample about the document centre and drive each mirror image
        // through its own sibling stroke (shared coverage → one undo, union dirty-rect).
        const mirrorSamples = mirrorSourceSamples(
          target.layer,
          document?.width ?? session.width,
          document?.height ?? session.height,
          smoothed,
          session.symmetryMode,
          session.radialSymmetry,
        );
        for (let index = 0; index < session.mirrorStrokes.length; index += 1) {
          const mirrorStroke = session.mirrorStrokes[index];
          const mirrorSample = mirrorSamples[index];

          if (mirrorStroke && mirrorSample) {
            extendBrushStroke(mirrorStroke, mirrorSample, mirrorOptions[index] ?? paintOptions, selection, session.straightSegment);
          }
        }
      };
      const lockedPoint = strokeAxisLocker(session, event.shiftKey, () => sourceToDocumentPoint(target.layer, session.lastRaw));

      const coalesced = !session.straightSegment ? coalescedDocSamples.get(event) : undefined;
      if (coalesced && coalesced.length > 1) {
        for (let i = 0; i < coalesced.length; i += 1) {
          const item = coalesced[i]!;
          const pt = documentToSourcePoint(target.layer, lockedPoint(item.docPoint));
          appendSample({ x: pt.x, y: pt.y, pressure: item.pressure });
        }
      } else {
        const layerPoint = documentToSourcePoint(target.layer, lockedPoint(docPoint));
        appendSample({ x: layerPoint.x, y: layerPoint.y, pressure: pointerPressure(event) });
      }
      // A straight segment is drawn once, on press, so its coverage is complete here.
      if (session.joined) session.joined = settleJoinedStroke(session.stroke, session.joined, toolOptions.brushOpacity / 100);

      const scheduledFlush = paintFrameFlushPortRef.current.schedulePaintFrameFlush;
      if (scheduledFlush && !session.straightSegment) {
        if (!session.pendingFrameFlush) {
          session.pendingFrameFlush = true;
          const capturedBackupId = session.backupId;
          scheduledFlush(() => {
            const active = strokeRef.current;
            const currentTarget = getDrawableTarget();
            if (
              !active
              || !currentTarget
              || active.backupId !== capturedBackupId
              || active.layerId !== currentTarget.layer.id
              || active.targetKind !== currentTarget.kind
            ) {
              return;
            }
            active.pendingFrameFlush = false;
            if (drawableBecameHidden(document, active.layerId)) return;
            applyStrokeCoverage(
              currentTarget,
              active.backupId,
              [active.stroke, ...active.mirrorStrokes],
              activeTool === 'eraser',
              activeTool === 'eraser' ? 'normal' : toolOptions.paintBlendMode,
              true,
              coverageEffectForTool(activeTool, toolOptions, active.invertMode),
              active.gpuStrokeKey,
            );
          });
        }
        return true;
      }

      applyStrokeCoverage(
        target,
        session.backupId,
        [session.stroke, ...session.mirrorStrokes],
        activeTool === 'eraser',
        activeTool === 'eraser' ? 'normal' : toolOptions.paintBlendMode,
        true,
        coverageEffectForTool(activeTool, toolOptions, session.invertMode),
        session.gpuStrokeKey,
      );
      return true;
    },
    [activeTool, applyStrokeCoverage, document, getDrawableTarget, strokeRef, toolOptions],
  );

  const finishPaint = useCallback(
    (pointerId: number) => {
      const session = strokeRef.current;
      const target = getDrawableTarget();

      if (!session || session.pointerId !== pointerId) return;
      if (!target || session.layerId !== target.layer.id || session.targetKind !== target.kind) {
        const bridge = useEditorStore.getState().resourceBridge;
        if (session.targetKind === 'mask') bridge?.restoreMask(session.backupId, session.layerId);
        else bridge?.restoreLayer(session.backupId, session.layerId);
        bridge?.disposeBackup(session.backupId);
        strokeRef.current = null;
        dirtyRef.current = true;
        straightPaintGesture?.retire();
        return;
      }
      const endpoint = sourceToDocumentPoint(target.layer, session.lastRaw);

      // Flush the trailing gap: the stabilizer cursor lags behind the release
      // point, so stamp one last segment out to the final raw sample before the
      // stroke commits (otherwise smoothed strokes end short).
      const flushSample = session.straightSegment ? null : flushSmoother(session.smoother, session.lastRaw);

      if (flushSample) {
        const paintOptions: BrushOptions = {
          size: toolOptions.brushSize,
          hardness: activeTool === 'pencil' ? 100 : toolOptions.brushHardness,
          opacity: toolOptions.brushOpacity,
          flow: toolOptions.brushFlow,
          spacing: toolOptions.brushSpacing,
          kind: activeTool === 'eraser' ? 'eraser' : activeTool === 'pencil' ? 'pencil' : 'brush',
          ...brushStampOptions(activeTool, toolOptions),
          deferCpuRaster: Boolean(session.gpuStrokeKey),
        };
        const mirrorOptions = mirrorBrushOptions(paintOptions, session.symmetryMode, session.radialSymmetry);
        const selection = document?.selection ?? null;
        extendBrushStroke(session.stroke, flushSample, paintOptions, selection);

        const mirrorSamples = mirrorSourceSamples(
          target.layer,
          document?.width ?? session.width,
          document?.height ?? session.height,
          flushSample,
          session.symmetryMode,
          session.radialSymmetry,
        );
        for (let index = 0; index < session.mirrorStrokes.length; index += 1) {
          const mirrorStroke = session.mirrorStrokes[index];
          const mirrorSample = mirrorSamples[index];

          if (mirrorStroke && mirrorSample) {
            extendBrushStroke(mirrorStroke, mirrorSample, mirrorOptions[index] ?? paintOptions, selection);
          }
        }

        session.pendingFrameFlush = false;
        applyStrokeCoverage(
          target,
          session.backupId,
          [session.stroke, ...session.mirrorStrokes],
          activeTool === 'eraser',
          activeTool === 'eraser' ? 'normal' : toolOptions.paintBlendMode,
          true,
          coverageEffectForTool(activeTool, toolOptions, session.invertMode),
          session.gpuStrokeKey,
        );
      } else if (session.pendingFrameFlush) {
        session.pendingFrameFlush = false;
        applyStrokeCoverage(
          target,
          session.backupId,
          [session.stroke, ...session.mirrorStrokes],
          activeTool === 'eraser',
          activeTool === 'eraser' ? 'normal' : toolOptions.paintBlendMode,
          true,
          coverageEffectForTool(activeTool, toolOptions, session.invertMode),
          session.gpuStrokeKey,
        );
      }
      paintFrameFlushPortRef.current.presentPaintFrameNow?.();

      if (toolOptions.brushOpacity <= 0 || !strokeHasCoverage(session.stroke)) {
        useEditorStore.getState().resourceBridge?.disposeBackup(session.backupId);
        if (toolOptions.brushOpacity <= 0) showToast(paintStrokeCopy.zeroOpacityNoPaint, 'info');
        strokeRef.current = null;
        straightPaintGesture?.settle(pointerId, null, endpoint);
        return;
      }
      // 0% Exposure or Rate can change nothing; put back any colour round-trip the live preview made.
      const zeroStrength = activeTool === 'dodgeBurn' ? toolOptions.dodgeBurnExposure <= 0 : activeTool === 'sponge' && toolOptions.spongeRate <= 0;
      if (zeroStrength) {
        const bridge = useEditorStore.getState().resourceBridge;
        if (session.targetKind === 'mask') bridge?.restoreMask(session.backupId, session.layerId);
        else bridge?.restoreLayer(session.backupId, session.layerId);
        bridge?.disposeBackup(session.backupId);
        dirtyRef.current = true;
        showToast(activeTool === 'dodgeBurn'
          ? 'Exposure is 0%, so nothing changed. Raise Exposure in the options bar.'
          : 'Rate is 0%, so nothing changed. Raise Rate in the options bar.', 'info');
        strokeRef.current = null;
        straightPaintGesture?.settle(pointerId, null, endpoint);
        return;
      }

      lastStrokeGapRef.current = session.stroke.distanceSinceLastDab;
      lastStrokeJointRef.current = session.straightPaintPointer && !session.invertMode && (session.joined || session.seeThrough)
        ? { paint: jointPaint, coverage: session.joined ?? session.stroke }
        : null;
      const backupId = session.backupId;
      const label = paintStrokeCopy.historyLabel(activeTool === 'eraser'
        ? 'Erase stroke'
        : activeTool === 'pencil'
          ? 'Pencil stroke'
          : activeTool === 'dodgeBurn'
            ? `${(toolOptions.dodgeBurnMode === 'dodge') !== Boolean(session.invertMode) ? 'Dodge' : 'Burn'} stroke`
            : activeTool === 'sponge'
              ? 'Sponge stroke'
              : 'Brush stroke', target.kind);
      const currentState = useEditorStore.getState();
      const eraserLeavesVisibleContent = activeTool !== 'eraser'
        || currentState.documentStartContext !== 'blank-canvas'
        || (currentState.resourceBridge?.captureHistogram(target.layer)?.sampleCount ?? 0) > 0;
      const allStrokes = [session.stroke, ...session.mirrorStrokes];
      const dirtyRect = combinedStrokeDirtyRect(allStrokes);

      // The whole GPU backup is needed only while painting: coverage is
      // recomposited from pristine pixels on every move. Once the gesture is
      // complete, retain exact 256px CPU tile pairs instead of two full GPU
      // drawable copies in history.
      if (dirtyRect) {
        const fastRects = target.kind === 'layer'
          ? combinedStrokeTightTileRects(allStrokes)
          : combinedStrokeCoveredGridTileRects(allStrokes, target.width, target.height);
        const rects = fastRects ?? (() => {
          const coverageSource = strokeCoverageSource(session.stroke);
          if (session.gpuStrokeKey) {
            // GPU dabs bleed past the CPU footprint; keep every cell they can reach, untightened.
            return mergeContiguousTileRects(tileRectsNearCoverage(
              tileRectsForDirtyRect(dirtyRect, target.width, target.height, target.kind === 'layer' ? STROKE_HISTORY_SUBTILE_SIZE : undefined),
              coverageSource,
              target.width,
              target.height,
            ));
          }
          return target.kind === 'layer'
            ? mergeContiguousTileRects(tightenTileRectsByCoverage(
              filterTileRectsByCoverage(
                tileRectsForDirtyRect(dirtyRect, target.width, target.height, STROKE_HISTORY_SUBTILE_SIZE),
                coverageSource,
                target.width,
              ),
              coverageSource,
              target.width,
            ))
            : mergeContiguousTileRects(filterTileRectsByCoverage(
              tileRectsForDirtyRect(dirtyRect, target.width, target.height),
              coverageSource,
              target.width,
            ));
        })();
        if (
          tryScheduleAsyncLayerTileCommit(
            pendingAsyncCommitRef,
            target,
            backupId,
            rects,
            label,
            commitRegionTileCommand,
            {
              consumesFreshCanvas: target.kind === 'layer' && eraserLeavesVisibleContent,
              coalesceKey: `brush-gesture:${backupId}`,
            },
            true,
            () => {
              strokeRef.current = null;
            },
            (witness) => {
              if (witness) {
                straightPaintGesture?.publishing(pointerId);
              }
              straightPaintGesture?.settle(pointerId, witness, endpoint);
            },
          )
        ) {
          return;
        }
        const plan = planTileHistory(target, backupId, rects);

        if (plan.status === 'no-op') {
          // A covered tile can still be byte-identical (for example painting
          // transparent pixels with an eraser). Do not retain a no-op command.
          useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
          strokeRef.current = null;
          straightPaintGesture?.settle(pointerId, null, endpoint);
          return;
        }

        if (plan.status === 'tiles') {
          strokeRef.current = null;
          straightPaintGesture?.publishing(pointerId);
          const witness = commitRegionTileCommand(
            label,
            target,
            plan.diff,
            {
              consumesFreshCanvas: target.kind === 'layer' && eraserLeavesVisibleContent,
              coalesceKey: `brush-gesture:${backupId}`,
            },
          );
          useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
          straightPaintGesture?.settle(pointerId, witness, endpoint);
          return;
        }
      }

      if (discardUnchangedFullDrawable(target, backupId)) {
        strokeRef.current = null;
        straightPaintGesture?.settle(pointerId, null, endpoint);
        return;
      }
      const finalId = createId('paint-final');
      copyTarget(target, finalId);
      straightPaintGesture?.publishing(pointerId);
      const witness = commitCompletedResourceCommand(
        label,
        () => restoreTarget(target, finalId),
        () => restoreTarget(target, backupId),
        [finalId, backupId],
        fullLayerHistoryBytes(target.width, target.height),
        // A stroke owns its first backup.  Its key is gesture-scoped, so it
        // proves the command plumbing without allowing history to replace a
        // prior stroke and dispose the only valid undo snapshot.
        {
          consumesFreshCanvas: target.kind === 'layer' && eraserLeavesVisibleContent,
          coalesceKey: `brush-gesture:${backupId}`,
        },
      );
      strokeRef.current = null;
      straightPaintGesture?.settle(pointerId, witness, endpoint);
    },
    [activeTool, applyStrokeCoverage, commitCompletedResourceCommand, commitRegionTileCommand, copyTarget, dirtyRef, document, getDrawableTarget, jointPaint, planTileHistory, restoreTarget, showToast, straightPaintGesture, strokeRef, toolOptions],
  );

  // GPU dab evaluation is fetched when a tool that uses it is first chosen, so it
  // is ready before the first stroke; a stroke that still beats it paints on the CPU.
  useEffect(() => {
    if (GPU_DAB_TOOLS.has(activeTool)) void compositorRef.current?.loadGpuPaint?.();
  }, [activeTool, compositorRef]);

  // One quiet refusal hint per quick-mask session: the flag re-arms whenever the
  // mode toggles, so re-entering quick mask explains itself again exactly once.
  const quickMaskToastShownRef = useRef(false);

  useEffect(() => useEditorStore.subscribe((current, previous) => {
    if (current.quickMaskActive !== previous.quickMaskActive) {
      quickMaskToastShownRef.current = false;
    }
  }), []);

  const refuseQuickMaskGesture = useCallback(() => {
    if (quickMaskToastShownRef.current) {
      return;
    }

    quickMaskToastShownRef.current = true;
    showToast(QUICK_MASK_REFUSAL_HINT, 'info');
  }, [showToast]);

  // Re-armed with the live-content flag below; see the effect beside it.
  const smartObjectToastShownRef = useRef(false);
  const refuseSmartObjectGesture = useCallback((name: string) => {
    if (smartObjectToastShownRef.current) {
      return;
    }

    smartObjectToastShownRef.current = true;
    showToast(
      `“${name}” is a Smart Object, so its pixels are protected. Transform, adjust, mask, and style it freely, or use Layer ▸ Rasterize Smart Object to paint on it.`,
      'info',
    );
  }, [showToast]);

  const liveContentToastShownRef = useRef(false);
  const protectedHintTargetRef = useRef<string | null>(null);

  // One quiet refusal hint per protected TARGET, not one per mounted canvas.
  // This hook outlives a document switch (the tool and document effects key on
  // `document?.id` rather than remounting), so a flag that is only ever set
  // would silence the sentence for the rest of the session: the second text
  // layer, and the same layer in another document, would refuse the stroke with
  // no explanation at all. Re-arm both flags whenever the refusal would name a
  // different layer, which keeps 'one hint per target, not one per stroke'.
  useEffect(() => {
    const target = `${document?.id ?? ''}:${document?.activeLayerId ?? ''}`;

    if (protectedHintTargetRef.current === target) {
      return;
    }

    protectedHintTargetRef.current = target;
    smartObjectToastShownRef.current = false;
    liveContentToastShownRef.current = false;
  }, [document]);

  const refuseLiveContentGesture = useCallback((source: EditorDocument, layer: Layer, tool: ToolId) => {
    if (liveContentToastShownRef.current) {
      return;
    }

    liveContentToastShownRef.current = true;
    const refusal = liveContentRefusal(source, layer, tool);
    showToast(refusal.message, 'info', refusal.action);
  }, [showToast]);

  // The locked-text refusal names the layer under the POINTER, not the active
  // layer, and a refused press changes neither — so this guard remembers the
  // layer it last named instead of sharing the flag above, which nothing in a
  // refused gesture could re-arm.
  const lockedTextToastLayerIdRef = useRef<string | null>(null);
  const refuseLockedTextGesture = useCallback((layer: Layer) => {
    if (lockedTextToastLayerIdRef.current === layer.id) {
      return;
    }

    lockedTextToastLayerIdRef.current = layer.id;
    showToast(lockedTextLayerEditRefusalMessage(layer.name, !layer.locked), 'info');
  }, [showToast]);

  const quickMaskPaintOptions = useCallback(
    (kind: QuickMaskStrokeSession['kind']): BrushOptions => ({
      size: toolOptions.brushSize,
      hardness: kind === 'pencil' ? 100 : toolOptions.brushHardness,
      opacity: toolOptions.brushOpacity,
      flow: toolOptions.brushFlow,
      spacing: toolOptions.brushSpacing,
      kind,
      ...brushStampOptions(activeTool, toolOptions),
    }),
    [activeTool, toolOptions],
  );

  /**
   * Quick-mask paint bypasses `getDrawableTarget` entirely: the stroke runs in
   * plain document space with identity geometry (a locked layer, a group, or no
   * raster layer at all must not block mask painting), takes no resource-bridge
   * backup (no drawable is written until the pointer-up commit), and passes a
   * null selection to the stamper — the mask being edited must not clip itself.
   * Symmetry mirrors are out of scope while quick mask is active
   * (`mirrorSourceSamples` requires a `Layer`).
   */
  const beginQuickMaskPaint = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => {
      if (!document) {
        return false;
      }

      const kind = activeTool === 'eraser' ? 'eraser' as const : activeTool === 'pencil' ? 'pencil' as const : 'brush' as const;
      const initialSample: BrushSample = { x: docPoint.x, y: docPoint.y, pressure: pointerPressure(event) };
      const stroke = beginBrushStroke(
        document.width,
        document.height,
        { x: 0, y: 0 },
        initialSample,
        quickMaskPaintOptions(kind),
        null,
        0,
      );
      quickMaskStrokeRef.current = {
        pointerId: event.pointerId,
        baseSelection: document.selection,
        stroke,
        smoother: createSmoother(initialSample),
        lastRaw: initialSample,
        gray: lumaSrgb(hexToRgba(foregroundColor)),
        kind,
        opacity: toolOptions.brushOpacity,
        revision: 1,
      };
      return true;
    },
    [activeTool, document, foregroundColor, quickMaskPaintOptions, quickMaskStrokeRef, toolOptions],
  );

  const continueQuickMaskPaint = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => {
      const session = quickMaskStrokeRef.current;

      if (!session || session.pointerId !== event.pointerId) {
        return false;
      }

      const paintOptions = quickMaskPaintOptions(session.kind);
      const lockedPoint = strokeAxisLocker(session, event.shiftKey, () => ({ x: session.lastRaw.x, y: session.lastRaw.y }));
      const extendSmoothed = (rawSample: BrushSample) => {
        for (const smoothed of smoothPath(session.smoother, session.lastRaw, rawSample, toolOptions.brushSmoothing)) {
          extendBrushStroke(session.stroke, smoothed, paintOptions, null);
        }
        session.lastRaw = rawSample;
      };
      const coalesced = coalescedDocSamples.get(event);
      if (coalesced && coalesced.length > 1) {
        for (let i = 0; i < coalesced.length; i += 1) {
          const item = coalesced[i]!;
          const rawSample: BrushSample = { ...lockedPoint(item.docPoint), pressure: item.pressure };
          extendSmoothed(rawSample);
        }
      } else {
        const rawSample: BrushSample = { ...lockedPoint(docPoint), pressure: pointerPressure(event) };
        extendSmoothed(rawSample);
      }
      session.revision += 1;
      return true;
    },
    [quickMaskPaintOptions, quickMaskStrokeRef, toolOptions],
  );

  /**
   * Ends a quick-mask gesture. A cancel discards the stroke outright — nothing
   * was written anywhere, so there is no backup to restore. A completed stroke
   * commits exactly one undoable `setSelectionDirect(…, 'Quick mask paint')`
   * against the gesture-start base (what the live tint showed is what commits),
   * or `null` when the composed mask has no coverage left (Select ▸ None
   * semantics). A stroke that painted nothing commits nothing.
   */
  const finishQuickMaskPaint = useCallback(
    (pointerId: number, cancelled: boolean) => {
      const session = quickMaskStrokeRef.current;

      if (!session || session.pointerId !== pointerId) {
        return false;
      }

      // Clearing the ref is what flips the overlay loop back to (or rebuilds)
      // the committed-selection tint.
      quickMaskStrokeRef.current = null;

      if (cancelled) {
        return true;
      }

      const currentDocument = useEditorStore.getState().document;

      if (
        !currentDocument
        || currentDocument.width !== session.stroke.width
        || currentDocument.height !== session.stroke.height
      ) {
        return true;
      }

      // Flush the stabilizer's trailing gap out to the release point, exactly
      // as the layer paint path does.
      const flushSample = flushSmoother(session.smoother, session.lastRaw);

      if (flushSample) {
        extendBrushStroke(session.stroke, flushSample, quickMaskPaintOptions(session.kind), null);
      }

      if (session.opacity <= 0 || !strokeHasCoverage(session.stroke)) {
        return true;
      }

      const dirtyRect = strokeDirtyRect(session.stroke);
      const composed = composeQuickMaskSelection(
        session.baseSelection,
        currentDocument.width,
        currentDocument.height,
        strokeCoverageSource(session.stroke),
        session.gray,
        session.kind,
        session.opacity,
        dirtyRect,
      );
      const nextSelection = quickMaskSelectionChangedInRect(
        session.baseSelection,
        composed,
        currentDocument.width,
        currentDocument.height,
        dirtyRect,
      )
        ? composed
        : session.baseSelection;
      useEditorStore.getState().setSelectionDirect(nextSelection, 'Quick mask paint');
      return true;
    },
    [quickMaskPaintOptions, quickMaskStrokeRef],
  );

  const healEdgeReadoutRef = useRef<HTMLDivElement | null>(null);
  const healHoverPointRef = useRef<LocalPoint | null>(null);
  useHealWasmPreload(activeTool);
  const healPausedForQuickMask = useEditorStore((state) => activeTool === 'heal' && state.quickMaskActive);
  const queueHealRefusal = useCallback((message: string, action?: ToastAction) => {
    const session = healStrokeRef.current;
    if (session) session.refusal = { message, action };
  }, [healStrokeRef]);
  const flushHealRefusal = useCallback(() => {
    const session = healStrokeRef.current;
    if (!session?.refusal) return;
    const { message, action } = session.refusal;
    showToast(message, 'info', action, undefined, {
      ...operationNotificationPolicy(session.document.id, 'info'),
      replaceKey: 'healing-refusal',
    });
  }, [healStrokeRef, showToast]);

  const updateHealEdgeReadout = useCallback((point: LocalPoint | null) => {
    healHoverPointRef.current = point;
    const readout = healEdgeReadoutRef.current;
    if (!readout) return;
    const live = useEditorStore.getState();
    const options = live.toolOptions;
    if (!point || activeTool !== 'heal' || !document || healPausedForQuickMask || spacePanning
      || options.cloneSourceArmed || modifierKeys.altKey) {
      readout.hidden = true;
      return;
    }
    const docPoint = screenToDocument(point);
    const target = getDrawableTarget();
    const picked = options.healAutomatic === false ? cloneSourcePoint(live.cloneSource, document.id) : null;
    const offset = picked && cloneSampleOffset(picked, docPoint, cloneAlignedOffsetRef.current, options.cloneAligned).offset;
    const sourcePoint = offset ? { x: docPoint.x + offset.x, y: docPoint.y + offset.y } : null;
    if (!target || target.kind !== 'layer' || !spotHealLayerIsEligible(target.layer)
      || target.layer.text || target.layer.vector || target.layer.smartObject
      || (options.healAutomatic === false && !sourcePoint)
      || docPoint.x < 0 || docPoint.y < 0 || docPoint.x >= document.width || docPoint.y >= document.height) {
      readout.hidden = true;
      return;
    }
    const diameter = healEffectiveDiameter(options.brushSize, options.healAutomatic === true);
    const geometryAt = (size: number) => healDabGeometry(target, document, docPoint, sourcePoint, options.cloneSampleMerged, size);
    if (healGeometryHasSourceRoom(geometryAt(diameter))) {
      readout.hidden = true;
      return;
    }

    const capacity = healCapacity(diameter, geometryAt);
    const text = capacity > 0 ? paintStrokeCopy.healEdgeCapacity(capacity) : paintStrokeCopy.healEdgeTooClose;
    if (readout.textContent !== text) readout.textContent = text;
    const screenRadius = diameter * viewport.zoom / 2;
    const above = point.y - Math.max(34, screenRadius + 30);
    const left = point.x - screenRadius - 138;
    const beside = left >= 6 ? left : point.x + screenRadius + 10;
    readout.style.left = `clamp(6px, ${beside}px, calc(100% - 8rem - 6px))`;
    readout.style.top = above >= 6 ? `${above}px` : `min(${point.y + screenRadius + 8}px, calc(100% - 32px))`;
    readout.hidden = false;
  }, [activeTool, cloneAlignedOffsetRef, document, getDrawableTarget, healPausedForQuickMask, modifierKeys.altKey, screenToDocument, spacePanning, viewport.zoom]);

  const clearHealEdgeReadout = useCallback(() => {
    if (healHoverPointRef.current) updateHealEdgeReadout(null);
  }, [updateHealEdgeReadout]);

  useLayoutEffect(() => {
    if (activeTool === 'heal') updateHealEdgeReadout(healHoverPointRef.current);
    else clearHealEdgeReadout();
  }, [activeTool, clearHealEdgeReadout, updateHealEdgeReadout, toolOptions]);

  // A press the handler below would refuse, read ahead so the cursor and a
  // one-line readout beside it say so before the click instead of a silent no.
  const quickMaskActive = useEditorStore((state) => state.quickMaskActive);
  const settingSource = modifierKeys.altKey || Boolean(toolOptions.cloneSourceArmed);
  // Ask's spot marking binds outside the store; its handoff dismisses itself
  // whenever the edit target leaves the layer, so a render-time read is current
  // wherever it matters (a Healing press on a mask).
  const spotPointArmed = activeTool === 'heal' && ports.askSpotPointActive?.() === true;
  const healSampled = activeTool === 'heal' && toolOptions.healAutomatic === false;
  const readsSource = activeTool === 'clone' || healSampled;
  const cloneSourceSet = useEditorStore((state) => readsSource && cloneSourcePoint(state.cloneSource, state.document?.id) !== null);
  const moveAutoSelect = toolOptions.moveAutoSelect;
  const selectedLayerIds = useEditorStore((state) => state.selectedLayerIds);
  const pressBlock = useMemo(() => toolPressBlock({
    activeTool, document, activeEditTarget, quickMaskActive, settingSource, altKey: modifierKeys.altKey,
    pickerSampleMerged: toolOptions.pickerSampleMerged, spotPointArmed,
    moveAutoSelect, guidesShown: showGuides, cloneSourceSet: readsSource ? cloneSourceSet : undefined, healSampled, selectedLayerIds,
  }), [activeEditTarget, activeTool, cloneSourceSet, document, healSampled, modifierKeys.altKey, moveAutoSelect, readsSource, selectedLayerIds, showGuides, quickMaskActive, settingSource, spotPointArmed, toolOptions.pickerSampleMerged]);
  const pressBlockRef = useRef(pressBlock);
  pressBlockRef.current = pressBlock;
  // A resize drag shows its ring even where a press would be refused: it changes the brush, not the photo.
  pressBlockedRef.current = pressBlock !== null && !brushHudRef.current?.adjusting;
  altHeldRef.current = modifierKeys.altKey;
  const altEyedropperActive = !quickMaskActive && modifierKeys.altKey && ALT_EYEDROPPER_TOOLS.has(activeTool);
  brushRingHiddenRef.current = isPanning || spacePanning || (altEyedropperActive && strokeRef.current === null);
  // The area a click would affect, outlined under the pointer. Bucket Fill shows
  // it only where a click would paint pixels; a mask fill has no cheap read.
  const bucketPreview = activeTool === 'bucket' && !quickMaskActive && pressBlock === null && !altEyedropperActive
    && toolOptions.fillOpacity > 0 && activeEditTarget?.kind !== 'mask';
  const areaPreviewOn = bucketPreview || (activeTool === 'wand' && toolOptions.wandPreview);
  const areaPreviewOptions = useMemo(() => (activeTool === 'bucket' ? {
    antialias: toolOptions.bucketAntialias, contiguous: toolOptions.bucketContiguous, criterion: toolOptions.bucketCriterion,
    diagonal: toolOptions.bucketDiagonal, threshold: toolOptions.bucketThreshold,
    feather: 0, sampleMerged: toolOptions.bucketSampleMerged, fill: true,
  } : {
    antialias: toolOptions.wandAntialias, contiguous: toolOptions.wandContiguous, criterion: toolOptions.wandCriterion,
    diagonal: toolOptions.wandDiagonal, threshold: toolOptions.wandThreshold,
    feather: toolOptions.wandFeather, sampleMerged: toolOptions.wandSampleMerged, fill: false,
  }), [activeTool, toolOptions.bucketAntialias, toolOptions.bucketContiguous, toolOptions.bucketCriterion, toolOptions.bucketDiagonal, toolOptions.bucketSampleMerged, toolOptions.bucketThreshold,
    toolOptions.wandAntialias, toolOptions.wandContiguous, toolOptions.wandCriterion, toolOptions.wandDiagonal, toolOptions.wandFeather, toolOptions.wandSampleMerged, toolOptions.wandThreshold]);
  const pressBlockReadoutRef = useRef<HTMLDivElement | null>(null);
  /** Moves the readout with the pointer by transform only; null hides it. */
  const placePressBlockReadout = useCallback((point: LocalPoint | null) => {
    const readout = pressBlockReadoutRef.current;
    if (!readout) return;
    // Space turns the press into a pan, which is never refused.
    if (!point || !pressBlockRef.current || spacePressedRef.current) hidePointerReadout(readout);
    else placeBesidePointer(readout, point);
  }, [spacePressedRef]);
  useLayoutEffect(() => {
    placePressBlockReadout(pressBlock ? brushCursorRef.current : null);
  }, [brushCursorRef, placePressBlockReadout, pressBlock]);

  const cancelHealStroke = useCallback(() => {
    const session = healStrokeRef.current;
    if (!session) return;
    healStrokeRef.current = null;
    session.dabs.cancel();
    session.retirePending?.();
    const diff = session.tiles.diff();
    if (diff.before.length) session.bridge.restoreDrawableTilesChecked!(session.target.layer.id, 'layer', diff.before, diff.after);
    dirtyRef.current = true;
  }, [dirtyRef, healStrokeRef]);

  useLayoutEffect(() => {
    const unsubscribe = useEditorStore.subscribe((current, previous) => {
      const session = healStrokeRef.current;
      if (!session) return;
      if (current.document !== session.document || current.resourceBridge !== session.bridge
        || current.activeEditTarget !== previous.activeEditTarget) {
        cancelHealStroke();
      } else if ((current.activeTool !== 'heal' && current.activeTool !== previous.activeTool)
        || (current.quickMaskActive && !previous.quickMaskActive)) {
        // A tool change can cancel an open gesture. A released gesture already
        // owns a History entry and must settle before the next tool starts.
        if (session.retirePending) session.dabs.settleSync();
        else cancelHealStroke();
      }
    });
    return () => { unsubscribe(); cancelHealStroke(); };
  }, [cancelHealStroke, healStrokeRef]);

  /** Each dab has a checked regional upload; only pointer-up publishes the accumulated tile pair. */
  const applyBoundedSpotHeal = useCallback((docPoint: LocalPoint): boolean => {
    const session = healStrokeRef.current;
    if (!session) return false;
    const initial = useEditorStore.getState();
    const currentDocument = initial.document;
    const target = getDrawableTarget();
    const compositor = compositorRef.current;
    const bridge = initial.resourceBridge;
    const toolOptions = session.options;
    if (currentDocument !== session.document || bridge !== session.bridge || target?.layer.id !== session.target.layer.id) {
      cancelHealStroke();
      return false;
    }
    if (!currentDocument || !target || target.kind !== 'layer' || !compositor || !bridge
      || !bridge.captureDrawableTiles || !bridge.restoreDrawableTilesChecked || !bridge.applyImageRegion || !spotHealLayerIsEligible(target.layer)) {
      showToast('Healing needs an unlocked, untransformed raster layer.', 'info');
      return false;
    }
    const diameter = healEffectiveDiameter(toolOptions.brushSize, toolOptions.healAutomatic === true);
    const radius = diameter / 2;
    const sampleMerged = toolOptions.cloneSampleMerged;
    const sourcePoint = session.sourceOffset ? {
      x: docPoint.x + session.sourceOffset.x,
      y: docPoint.y + session.sourceOffset.y,
    } : null;
    if (!sourcePoint && !spotHealAutomaticSearchPlan(radius)) {
      queueHealRefusal(paintStrokeCopy.healCheckedSourceRefusal);
      return false;
    }
    const geometryAt = (size: number) => healDabGeometry(target, currentDocument, docPoint, sourcePoint, sampleMerged, size);
    const geometry = geometryAt(diameter);
    if (!geometry || !healGeometryHasSourceRoom(geometry)) {
      const capacity = healCapacity(diameter, geometryAt);
      if (capacity === 0) {
        queueHealRefusal(geometry ? paintStrokeCopy.healNoSourceRoom
          : sourcePoint ? paintStrokeCopy.healEdgeSampledNoRoom : paintStrokeCopy.healEdgeNoRoom);
      } else {
        const documentId = currentDocument.id;
        const layerId = target.layer.id;
        const sampledSource = sourcePoint ? initial.cloneSource : null;
        queueHealRefusal(paintStrokeCopy.healEdgeRefusal, {
          label: paintStrokeCopy.healUseFittingSize(capacity),
          run: () => {
            const live = useEditorStore.getState();
            if (live.activeTool !== 'heal' || live.quickMaskActive || healStrokeRef.current
              || live.document?.id !== documentId || activeLayerOf(live.document)?.id !== layerId
              || live.toolOptions.brushSize !== toolOptions.brushSize || live.toolOptions.healAutomatic !== toolOptions.healAutomatic
              || live.toolOptions.cloneSampleMerged !== sampleMerged || (sampledSource && live.cloneSource !== sampledSource)) return;
            live.updateToolOptions({ brushSize: capacity });
          },
        });
      }
      return false;
    }
    const { targetCenter, targetRect } = geometry;
    let cachedSearch: { rect: PixelRegionRect; pixels: ExportPixelBuffer } | null = null;
    let sourceRect = geometry.kind === 'sampled' ? geometry.sourceRect : null;
    if (geometry.kind === 'automatic') {
      const { plan, searchRect, searchTarget } = geometry;
      const searchPixels = sampleMerged
        ? (session.mergedPixels?.read(searchRect) ?? compositor.readCompositeRegionPixelsSrgb(currentDocument, searchRect))
        : session.pixels.read(searchRect);
      const found = searchPixels ? findSpotHealSource(searchPixels, searchTarget, { radius, maxSearchRadius: plan.maxSearchRadius }) : null;
      if (!found || !searchPixels) {
        const layerOnly = !sampleMerged && searchPixels && !spotHealSourceRegionIsOpaque(searchPixels);
        queueHealRefusal(paintStrokeCopy.healBoundedSourceRefusal, layerOnly ? sampleAllLayersAction(currentDocument) : undefined);
        return false;
      }
      cachedSearch = { rect: searchRect, pixels: searchPixels };
      const center = { x: searchRect.x + found.x, y: searchRect.y + found.y };
      const { width, height } = sampleMerged ? currentDocument : target;
      sourceRect = spotHealDabRect({ center, width, height }, diameter);
      cloneAlignedOffsetRef.current = null;
    }
    if (!sourceRect) {
      queueHealRefusal(paintStrokeCopy.healBoundedSourceRefusal);
      return false;
    }
    const sliceCachedSearch = (sub: PixelRegionRect): ExportPixelBuffer | null => {
      if (!cachedSearch) return null;
      const { rect, pixels } = cachedSearch;
      if (sub.x < rect.x || sub.y < rect.y || sub.x + sub.w > rect.x + rect.w || sub.y + sub.h > rect.y + rect.h) {
        return null;
      }
      return {
        width: sub.w,
        height: sub.h,
        data: imagePixelsRegion(pixels.data, pixels.width, { x: sub.x - rect.x, y: sub.y - rect.y, w: sub.w, h: sub.h }),
      };
    };
    const original = (!sampleMerged ? sliceCachedSearch(targetRect) : null)
      ?? session.pixels.read(targetRect);
    const source = sliceCachedSearch(sourceRect)
      ?? (sampleMerged
        ? (session.mergedPixels?.read(sourceRect) ?? compositor.readCompositeRegionPixelsSrgb(currentDocument, sourceRect))
        : session.pixels.read(sourceRect));
    if (!original || !source) {
      showToast('Healing could not read this area. Try again.', 'error');
      return false;
    }
    if (!spotHealSourceRegionIsOpaque(source)) {
      queueHealRefusal(paintStrokeCopy.healOpaqueSourceRefusal, sampleMerged ? undefined : sampleAllLayersAction(currentDocument));
      return false;
    }
    const mergedTargetRect: PixelRegionRect = {
      x: Math.round(target.layer.offset.x) + targetRect.x,
      y: Math.round(target.layer.offset.y) + targetRect.y,
      w: targetRect.w,
      h: targetRect.h,
    };
    const mergedTargetInBounds = mergedTargetRect.x >= 0
      && mergedTargetRect.y >= 0
      && mergedTargetRect.x + mergedTargetRect.w <= currentDocument.width
      && mergedTargetRect.y + mergedTargetRect.h <= currentDocument.height;
    // An opaque target keeps its own pixels as the membrane, exactly as before; the
    // composite (which also shows layers above) only stands in where the layer is see-through.
    let targetOpaque = true;
    for (let i = 3; i < original.data.length; i += 4) {
      if (original.data[i] !== 255) { targetOpaque = false; break; }
    }
    const targetBackdrop = sampleMerged && mergedTargetInBounds && !targetOpaque
      ? (sliceCachedSearch(mergedTargetRect)
        ?? session.mergedPixels?.read(mergedTargetRect)
        ?? compositor.readCompositeRegionPixelsSrgb(currentDocument, mergedTargetRect)
        ?? original)
      : original;
    const coverage = new Float32Array(targetRect.w * targetRect.h);
    const hard = Math.max(toolOptions.healAutomatic ? 0.8 : 0, Math.min(0.95, toolOptions.healHardness / 100));
    for (let y = 0; y < targetRect.h; y += 1) for (let x = 0; x < targetRect.w; x += 1) {
      const dx = targetRect.x + x + 0.5 - targetCenter.x;
      const dy = targetRect.y + y + 0.5 - targetCenter.y;
      const distance = Math.hypot(dx, dy);
      const edge = radius * hard;
      const brush = distance >= radius ? 0 : distance <= edge || edge >= radius ? 1 : (radius - distance) / (radius - edge);
      coverage[y * targetRect.w + x] = brush * (toolOptions.brushOpacity / 100) * selectionValue(currentDocument.selection, target.layer.offset.x + targetRect.x + x + 0.5, target.layer.offset.y + targetRect.y + y + 0.5);
    }
    const holes = new Uint8Array(coverage.length);
    for (let i = 0; i < holes.length; i += 1) holes[i] = coverage[i]! > 0 ? 1 : 0;
    const healed = healRegion(source.data, targetBackdrop.data, holes, targetRect.w, targetRect.h, { linearLight: true, multigrid: true });
    const expectedData = new Uint8Array(original.data);
    let changed = false;
    for (let i = 0; i < coverage.length; i += 1) {
      const weight = coverage[i] ?? 0;
      if (weight <= 0) continue;
      const offset = i * 4;
      if (sampleMerged) {
        const dstR = original.data[offset] ?? 0;
        const dstG = original.data[offset + 1] ?? 0;
        const dstB = original.data[offset + 2] ?? 0;
        const dstA = original.data[offset + 3] ?? 0;
        const hR = healed[offset] ?? dstR;
        const hG = healed[offset + 1] ?? dstG;
        const hB = healed[offset + 2] ?? dstB;
        blendHealPixelOver(dstR, dstG, dstB, dstA, hR, hG, hB, weight, expectedData, offset);
        if (
          expectedData[offset] !== dstR
          || expectedData[offset + 1] !== dstG
          || expectedData[offset + 2] !== dstB
          || expectedData[offset + 3] !== dstA
        ) {
          changed = true;
        }
      } else {
        // A fully transparent pixel shows nothing; its stored colour stays as it was.
        if ((original.data[offset + 3] ?? 0) === 0) continue;
        for (let c = 0; c < 3; c += 1) {
          const before = original.data[offset + c] ?? 0;
          const value = blendHealChannel(before, healed[offset + c] ?? before, weight);
          expectedData[offset + c] = value;
          if (value !== before) changed = true;
        }
      }
    }
    if (!changed) return true;
    const live = useEditorStore.getState();
    const liveTarget = getDrawableTarget();
    if (live.document !== currentDocument || live.document.revision !== currentDocument.revision || live.resourceBridge !== bridge
      || !liveTarget || liveTarget.kind !== 'layer' || liveTarget.layer.id !== target.layer.id) {
      showToast('The photo changed while you were healing, so this part was not applied. Try again.', 'info');
      return false;
    }
    let committed = false;
    try {
      const captureLive = (rects: readonly { x: number; y: number; width: number; height: number }[]) =>
        bridge.captureDrawableTiles!(target.layer.id, 'layer', target.layer.id, rects, { preferHalfFloat: true });
      // The transaction's first capture is the before grid; every later one must read the live layer.
      let beforeCaptured = false;
      commitBoundedRegionPixelOpTransaction({
        expectedDocumentId: currentDocument.id, expectedRevision: currentDocument.revision,
        original, expected: { width: original.width, height: original.height, data: expectedData },
        rects: healStrokeTileRects(targetRect, target.width, target.height),
        captureTiles: (rects) => {
          if (beforeCaptured) return captureLive(rects);
          beforeCaptured = true;
          return session.tiles.before(rects, captureLive);
        },
        uploadReplaceRegion: () => bridge.applyImageRegion!(target.layer.id, 'layer', target.layer.id, target.width, target.height, targetRect, expectedData, 1, true),
        readbackRegion: () => compositor.readLayerRegionPixelsSrgb(target.layer, targetRect),
        restoreTilesChecked: (desired, current) => bridge.restoreDrawableTilesChecked!(target.layer.id, 'layer', desired, current),
        commit: (diff) => {
          session.tiles.append(diff);
          return { documentId: currentDocument.id, revision: currentDocument.revision };
        },
      });
      committed = true;
      session.pixels.write(targetRect, expectedData);
      // The composite this dab changed depends on masks, blend modes and layers above, so
      // it is read again rather than estimated (the cache holds checked pixels only).
      session.mergedPixels?.forget(mergedTargetRect);
      dirtyRef.current = true;
      return true;
    } catch (error) {
      if (error instanceof BoundedRegionPixelOpIntegrityError) throw error;
      showToast(committed ? 'Could not confirm healing here. Check the photo and History before trying again.'
        : 'Healing could not be applied here. This part of the layer is unchanged. Try again.', 'error');
      return false;
    }
  }, [cancelHealStroke, cloneAlignedOffsetRef, compositorRef, dirtyRef, getDrawableTarget, healStrokeRef, queueHealRefusal, showToast]);

  const emptySourceCheckRef = useRef<{ source: object; layerId: string } | null>(null);
  /** Says once per source and layer that This layer is see-through where the brush would copy from. */
  const noteEmptySource = () => {
    const { cloneSource, document: live, toolOptions: options } = useEditorStore.getState();
    const target = getDrawableTarget();
    if (!cloneSource || !live || cloneSource.documentId !== live.id || target?.kind !== 'layer' || options.cloneSampleMerged) return;
    if (emptySourceCheckRef.current?.source === cloneSource && emptySourceCheckRef.current.layerId === target.layer.id) return;
    const point = cloneSourceBufferPoint(cloneSource.point, live, target.layer, false);
    const pixel = point && compositorRef.current?.readLayerRegionPixelsSrgb(target.layer, { x: Math.floor(point.x), y: Math.floor(point.y), w: 1, h: 1 });
    if (!pixel) return;
    emptySourceCheckRef.current = { source: cloneSource, layerId: target.layer.id };
    if (pixel.data[3] === 0) showCloneSourceToast(showToast, live.id, paintStrokeCopy.sourceEmpty, sampleAllLayersAction(live));
  };

  /** Finishes a retouching stroke with its commits also moving the next Shift-click line's start. */
  const finishTrackingLine = useCallback((
    pointerId: number,
    session: Parameters<typeof trackLineStart>[2],
    finish: (commits: Pick<ConvolveFinishPorts, 'commitRegionTileCommand' | 'commitCompletedResourceCommand'>) => boolean,
  ) => {
    const line = trackLineStart(straightPaintGesture, pointerId, session, getDrawableTarget()?.layer);
    const handled = finish({
      commitRegionTileCommand: line.commits(commitRegionTileCommand),
      commitCompletedResourceCommand: line.commits(commitCompletedResourceCommand),
    });
    line.finished(pendingAsyncCommitRef.current !== null);
    return handled;
  }, [commitCompletedResourceCommand, commitRegionTileCommand, getDrawableTarget, straightPaintGesture]);

  const beginClone = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint, mode: 'clone' | 'heal' = 'clone') => {
      if (mode === 'heal') {
        void preloadHealWasm(); // idempotent: covers a stroke that starts before the tool-activation load finished
        const current = useEditorStore.getState();
        const target = getDrawableTarget();
        if (!current.document || !current.resourceBridge || !target) return false;
        const source = toolOptions.healAutomatic === false ? cloneSourcePoint(current.cloneSource, current.document.id) : null;
        // Clone's Aligned offset in document pixels, which on a healable (untransformed) layer equal its own.
        const sampled = source ? cloneSampleOffset(source, docPoint, cloneAlignedOffsetRef.current, toolOptions.cloneAligned) : null;
        const doc = current.document;
        healStrokeRef.current = {
          pointerId: event.pointerId, layerId: target.layer.id, document: doc, target, bridge: current.resourceBridge,
          cancel: cancelHealStroke,
          spacing: new HealStrokeSpacing(docPoint, healEffectiveDiameter(toolOptions.brushSize, toolOptions.healAutomatic === true)),
          dabs: new HealStrokeDabs(applyBoundedSpotHeal, cancelHealStroke),
          tiles: new HealStrokeTiles(), sourceOffset: sampled?.offset ?? null, endpoint: docPoint,
          pixels: new HealStrokePixels(target.width, target.height, (rect) => compositorRef.current?.readLayerRegionPixelsSrgb(target.layer, rect) ?? null),
          mergedPixels: toolOptions.cloneSampleMerged
            ? new HealStrokePixels(doc.width, doc.height, (rect) => compositorRef.current?.readCompositeRegionPixelsSrgb(doc, rect) ?? null)
            : undefined,
          options: { ...toolOptions },
        };
        if (toolOptions.healAutomatic === false && !source) {
          healStrokeRef.current = null;
          showToast(paintStrokeCopy.healSourceRequired, 'info');
          return false;
        }
        try {
          if (!applyBoundedSpotHeal(docPoint)) {
            flushHealRefusal();
            cancelHealStroke();
            return false;
          }
        } catch (error) { cancelHealStroke(); throw error; }
        if (sampled) cloneAlignedOffsetRef.current = sampled.nextAlignedOffset;
        return true;
      }
      return cloneSessionMachine.begin(
        cloneRef, getDrawableTarget,
        { applyImage, applyImageRegion, cloneAlignedOffsetRef, compositorRef, copyTarget, paintFrameFlushPortRef, restoreTarget, showToast, toolOptions },
        event, docPoint, mode,
      );
    },
    [applyBoundedSpotHeal, applyImage, applyImageRegion, cancelHealStroke, cloneAlignedOffsetRef, cloneRef, compositorRef, copyTarget, flushHealRefusal, getDrawableTarget, healStrokeRef, restoreTarget, showToast, toolOptions],
  );

  const continueClone = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => cloneSessionMachine.continue(
      cloneRef, getDrawableTarget,
      { applyImage, applyImageRegion, document, restoreTarget, toolOptions },
      event, docPoint,
    ),
    [applyImage, applyImageRegion, cloneRef, document, getDrawableTarget, restoreTarget, toolOptions],
  );

  const finishClone = useCallback(
    (pointerId: number) => {
      const ending = cloneRef.current?.pointerId === pointerId;
      const handled = finishTrackingLine(pointerId, cloneRef.current, (commits) => cloneSessionMachine.finish(
        cloneRef, getDrawableTarget,
        { applyImage, applyImageRegion, document, restoreTarget, toolOptions, copyTarget, planTileHistory, ...commits },
        pointerId,
      ));
      if (ending && toolOptions.brushOpacity <= 0) showToast(paintStrokeCopy.zeroOpacityNoPaint, 'info');
      return handled;
    },
    [applyImage, applyImageRegion, cloneRef, copyTarget, document, finishTrackingLine, getDrawableTarget, planTileHistory, restoreTarget, showToast, toolOptions],
  );

  const brushOptionsForEffect = useCallback((): BrushOptions => brushOptionsForRasterEffect(toolOptions), [toolOptions]);

  const smudgeOptions = useCallback((): SmudgeOptions => ({
    size: toolOptions.brushSize,
    hardness: toolOptions.brushHardness,
    spacing: toolOptions.brushSpacing,
    rate: toolOptions.smudgeRate,
  }), [toolOptions]);

  /**
   * Replace-mode apply for the image-buffer tools (blur/sharpen, smudge), scoped
   * to the gesture's dirty rect whenever the compositor seam allows it. Returns
   * false when the whole drawable had to be rewritten from the 8-bit buffer —
   * the caller must then keep full-layer history, because out-of-stroke texels
   * were requantised.
   */
  const applyImageReplaceScoped = useCallback(
    (target: DrawableTarget, sourceId: string, rect: PixelRegionRect | null, pixels: Uint8Array): boolean => {
      if (!rect) {
        return true;
      }

      const subPixels = pixels.byteLength === rect.w * rect.h * 4 && (rect.w !== target.width || rect.h !== target.height)
        ? pixels
        : imagePixelsRegion(pixels, target.width, rect);
      if (applyImageRegion(target, sourceId, rect, subPixels, 1, true)) {
        return true;
      }

      if (pixels.byteLength === target.width * target.height * 4) {
        applyImage(target, pixels, 1, true);
      }
      return false;
    },
    [applyImage, applyImageRegion],
  );

  const beginConvolve = useCallback((event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => convolveSessionMachine.begin(
    convolveRef, getDrawableTarget,
    {
      applyImageReplaceScoped, brushOptions: brushOptionsForEffect, compositorRef, copyTarget,
      mode: toolOptions.blurSharpenMode, paintFrameFlushPortRef, rate: toolOptions.blurSharpenRate,
    },
    event, docPoint,
  ), [applyImageReplaceScoped, brushOptionsForEffect, compositorRef, convolveRef, copyTarget, getDrawableTarget, toolOptions.blurSharpenMode, toolOptions.blurSharpenRate]);

  const continueConvolve = useCallback((event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => convolveSessionMachine.continue(
    convolveRef, getDrawableTarget,
    {
      applyImageReplaceScoped, brushOptions: brushOptionsForEffect, document, smoothing: toolOptions.brushSmoothing,
    },
    event, docPoint,
  ), [applyImageReplaceScoped, brushOptionsForEffect, convolveRef, document, getDrawableTarget, toolOptions.brushSmoothing]);

  const finishConvolve = useCallback((pointerId: number) => finishTrackingLine(pointerId, convolveRef.current, (commits) => convolveSessionMachine.finish(
    convolveRef, getDrawableTarget,
    { applyImageReplaceScoped, brushOptions: brushOptionsForEffect, copyTarget, restoreTarget, document, planTileHistory, showToast, ...commits },
    pointerId,
  )), [applyImageReplaceScoped, brushOptionsForEffect, convolveRef, copyTarget, document, finishTrackingLine, getDrawableTarget, planTileHistory, restoreTarget, showToast]);

  const beginSmudge = useCallback((event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => smudgeSessionMachine.begin(
    smudgeRef, getDrawableTarget,
    { applyImageReplaceScoped, compositorRef, copyTarget, options: smudgeOptions, paintFrameFlushPortRef },
    event, docPoint,
  ), [applyImageReplaceScoped, compositorRef, copyTarget, getDrawableTarget, smudgeOptions, smudgeRef]);

  const continueSmudge = useCallback((event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => smudgeSessionMachine.continue(
    smudgeRef, getDrawableTarget,
    { applyImageReplaceScoped, options: smudgeOptions, smoothing: toolOptions.brushSmoothing },
    event, docPoint,
  ), [applyImageReplaceScoped, getDrawableTarget, smudgeOptions, smudgeRef, toolOptions.brushSmoothing]);

  const finishSmudge = useCallback((pointerId: number) => finishTrackingLine(pointerId, smudgeRef.current, (commits) => smudgeSessionMachine.finish(
    smudgeRef, getDrawableTarget,
    { applyImageReplaceScoped, copyTarget, restoreTarget, options: smudgeOptions, planTileHistory, ...commits },
    pointerId,
  )), [applyImageReplaceScoped, copyTarget, finishTrackingLine, getDrawableTarget, planTileHistory, restoreTarget, smudgeOptions, smudgeRef]);

  const applyLiquifyPath = useCallback(
    (session: LiquifySession, from: LocalPoint, to: LocalPoint) => {
      const { liquifyMode, liquifySize, liquifyStrength } = useEditorStore.getState().toolOptions;
      return applyLiquifyFieldPath(session.field, {
        fromX: from.x,
        fromY: from.y,
        toX: to.x,
        toY: to.y,
        layerWidth: session.width,
        layerHeight: session.height,
        gridScale: session.gridScale,
        // The ring is drawn in document pixels; the field works in source pixels.
        brushSize: liquifySize * session.brushScale,
        strength: liquifyStrength / 100,
        mode: liquifyMode,
        selectionWeight: session.selectionWeight,
        reverse: session.invertMode,
      });
    },
    [],
  );

  const selectionMathLoadEpochRef = useRef(0);
  const selectionMathLoadFinishRef = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    selectionMathLoadEpochRef.current += 1;
    selectionMathLoadFinishRef.current?.();
  }, []);
  const deferSelectionMath = useCallback((retry: () => void): boolean => {
    if (wandSelectionMathIfLoaded()) return false;
    const expectedDocument = useEditorStore.getState().document;
    const epoch = ++selectionMathLoadEpochRef.current;
    selectionMathLoadFinishRef.current?.();
    const overlay: { finish?: () => void } = {};
    const cleanup = () => {
      if (selectionMathLoadFinishRef.current !== cleanup) return;
      selectionMathLoadFinishRef.current = null;
      overlay.finish?.();
    };
    overlay.finish = beginWandBusyOverlay?.(() => { selectionMathLoadEpochRef.current += 1; cleanup(); });
    selectionMathLoadFinishRef.current = cleanup;
    void loadWandSelectionMath().then(() => {
      if (selectionMathLoadEpochRef.current === epoch && useEditorStore.getState().document === expectedDocument) retry();
    }).catch(() => showToast(selectionLoadFailure, 'error')).finally(cleanup);
    return true;
  }, [beginWandBusyOverlay, showToast]);

  const beginLiquify = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => liquifySessionMachine.begin(
      liquifyRef, getDrawableTarget,
      { applyPath: applyLiquifyPath, dirtyRef },
      event, docPoint,
    ),
    [applyLiquifyPath, dirtyRef, getDrawableTarget, liquifyRef],
  );

  const continueLiquify = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => liquifySessionMachine.continue(
      liquifyRef, getDrawableTarget,
      { applyPath: applyLiquifyPath, dirtyRef },
      event, docPoint,
    ),
    [applyLiquifyPath, dirtyRef, getDrawableTarget, liquifyRef],
  );

  const finishLiquify = useCallback(
    (pointerId: number) => liquifySessionMachine.finish(
      liquifyRef, getDrawableTarget,
      { copyTarget, restoreTarget, commitRegionTileCommand, commitCompletedResourceCommand, planTileHistory },
      pointerId,
    ),
    [commitCompletedResourceCommand, commitRegionTileCommand, copyTarget, getDrawableTarget, liquifyRef, planTileHistory, restoreTarget],
  );

  const fallbackSelectionSourceCacheRef = useRef<SelectionSourceCache | null>(null);
  const getSelectionSourceCache = useCallback(
    (): SelectionSourceCache => selectionSourceCacheRef?.current
      ?? (fallbackSelectionSourceCacheRef.current ??= new SelectionSourceCache()),
    [selectionSourceCacheRef],
  );

  const runBucketFill = useCallback(
    function fill(docPoint: LocalPoint) {
      if (deferSelectionMath(() => fill(docPoint))) return;
      enqueueBucketFillRef.current(docPoint);
    },
    [deferSelectionMath],
  );
  // Assigned below, once the fill itself is declared; a click can only arrive
  // after this render has finished.
  const enqueueBucketFillRef = useRef<(docPoint: LocalPoint) => void>(() => {});

  const commitBucketFill = useCallback(
    (target: DrawableTarget, region: Selection, documentSelection: Selection | null, regionIsDocumentSized: boolean) => {
      if (toolOptions.fillOpacity <= 0) return;
      const coverage = bucketFillCoverage(target, region, documentSelection, regionIsDocumentSized);
      if (!coverage) return;

      const fillLabel = paintStrokeCopy.historyLabel('Bucket fill', target.kind);
      const backupId = createId('bucket-backup');
      copyTarget(target, backupId);
      // Only the filled rectangle is composited from the backup, sampling one
      // coverage byte per pixel. If that is refused, a mask takes the
      // whole-drawable pass: the RGBA region pass skips one of its rounding steps.
      const fill = hexToRgba(foregroundColor);
      const gray = lumaSrgb(fill);
      const appliedAsRegion = applyBucketFillToDrawable(
        useEditorStore.getState().resourceBridge, target, backupId, coverage,
        target.kind === 'mask' ? [gray, gray, gray, 1] : rgbaToLinearTuple(fill), toolOptions.fillOpacity / 100,
      );
      if (appliedAsRegion) {
        dirtyRef.current = true;
      } else if (target.kind === 'layer') {
        applyCoverageRegion(target, backupId, coverage.rect, bucketFillCoverageToRectBytes(coverage), false, 'normal', toolOptions.fillOpacity / 100);
      } else {
        applyCoverage(target, bucketFillCoverageToFullBytes(coverage, target.width, target.height), false, 'normal', toolOptions.fillOpacity / 100);
      }
      // The coverage composite is a float pass over the live RGBA16F drawable,
      // so texels the fill did not cover keep their exact values and the filled
      // region's tile pair fully describes the edit.
      const tileRects = regionTileRects(coverage.dirtyRect, target.width, target.height);
      // A large layer captures its tile pair off the main thread.
      if (
        target.kind === 'layer'
        && tryScheduleAsyncLayerTileCommit(
          pendingAsyncCommitRef, target, backupId, tileRects, fillLabel, commitRegionTileCommand,
          { consumesFreshCanvas: true }, true,
        )
      ) {
        return;
      }
      const plan = planTileHistory(target, backupId, tileRects);

      if (plan.status === 'no-op') {
        useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
        return;
      }

      if (plan.status === 'tiles') {
        commitRegionTileCommand(fillLabel, target, plan.diff, { consumesFreshCanvas: target.kind === 'layer' });
        useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
        return;
      }

      if (discardUnchangedFullDrawable(target, backupId)) return;
      const finalId = createId('bucket-final');
      copyTarget(target, finalId);
      commitCompletedResourceCommand(
        fillLabel,
        () => restoreTarget(target, finalId),
        () => restoreTarget(target, backupId),
        [finalId, backupId],
        fullLayerHistoryBytes(target.width, target.height),
        { consumesFreshCanvas: target.kind === 'layer' },
      );
    },
    [applyCoverage, applyCoverageRegion, commitCompletedResourceCommand, commitRegionTileCommand, copyTarget, dirtyRef, foregroundColor, pendingAsyncCommitRef, planTileHistory, restoreTarget, toolOptions.fillOpacity],
  );

  // One fill at a time, in click order: a click made while an earlier fill is
  // still being computed waits for it, then runs against the result. The queued
  // click uses the latest render's fill so it sees that result's document.
  const bucketFillQueueRef = useRef({ pending: 0, chain: Promise.resolve() });
  const bucketFillMountedRef = useRef(true);
  useEffect(() => {
    bucketFillMountedRef.current = true;
    return () => { bucketFillMountedRef.current = false; };
  }, []);

  const latestDrawableTargetRef = useRef(getDrawableTarget);
  latestDrawableTargetRef.current = getDrawableTarget;

  const startBucketFill = useCallback(
    (docPoint: LocalPoint): Promise<void> | undefined => {
      const liveState = useEditorStore.getState();
      const target = getDrawableTarget();
      if (bucketTargetIsBlocked(liveState, target)) {
        return undefined;
      }
      // A fill at 0% opacity paints nothing: say so once per click, before any wand work.
      if (toolOptions.fillOpacity <= 0) {
        showToast(paintStrokeCopy.zeroOpacityNoPaint, 'info');
        return undefined;
      }
      const { computeWandSelection } = wandSelectionMathIfLoaded()!;
      const compositor = compositorRef.current;
      const currentDocument = liveState.document;

      if (!compositor || !currentDocument || !target) {
        return undefined;
      }

      const sourceIsDocument = toolOptions.bucketSampleMerged;
      const sourceCache = getSelectionSourceCache();
      const layerPoint = documentToSourcePoint(target.layer, docPoint);
      const sx = sourceIsDocument ? Math.floor(docPoint.x) : Math.floor(layerPoint.x);
      const sy = sourceIsDocument ? Math.floor(docPoint.y) : Math.floor(layerPoint.y);
      const samplePoint = (width: number, height: number) => (
        sx < 0 || sy < 0 || sx >= width || sy >= height ? null : { x: sx, y: sy }
      );
      if (!sourceIsDocument && !samplePoint(target.width, target.height)) {
        const onCanvas = docPoint.x >= 0 && docPoint.y >= 0 && docPoint.x < currentDocument.width && docPoint.y < currentDocument.height;
        if (onCanvas) showToast(BUCKET_OUTSIDE_LAYER_HINT, 'info');
        return undefined;
      }
      const options: WandSelectOptions = {
        threshold: toolOptions.bucketThreshold,
        criterion: toolOptions.bucketCriterion,
        antialias: toolOptions.bucketAntialias,
        diagonal: toolOptions.bucketDiagonal,
        contiguous: toolOptions.bucketContiguous,
      };

      const fillOnMainThread = () => {
        const sourcePixels = sourceIsDocument
          ? sourceCache.readCompositeSync(compositor, currentDocument).pixels
          : target.kind === 'mask'
            ? compositor.readMaskPixelsSrgb(target.layer)
            : sourceCache.readLayerSync(compositor, target.layer)?.pixels ?? null;
        const sample = sourcePixels && samplePoint(sourcePixels.width, sourcePixels.height);
        if (!sourcePixels || !sample) return;
        const pixelBuffer: ExportPixelBuffer = sourcePixels;
        commitBucketFill(target, computeWandSelection(pixelBuffer, sample.x, sample.y, options), currentDocument.selection, sourceIsDocument);
      };

      const sourcePixelCount = sourceIsDocument
        ? currentDocument.width * currentDocument.height
        : target.width * target.height;
      if (sourcePixelCount <= WAND_WORKER_PIXEL_THRESHOLD || !resolveWandWorkerHost) {
        fillOnMainThread();
        return undefined;
      }

      const isStale = () => {
        const live = useEditorStore.getState();
        return !bucketFillMountedRef.current
          || compositorRef.current !== compositor
          || live.document !== currentDocument
          || bucketTargetIsBlocked(live, latestDrawableTargetRef.current());
      };
      const targetIsLive = () => {
        const liveTarget = latestDrawableTargetRef.current();
        return !isStale()
          && liveTarget !== null
          && liveTarget.layer.id === target.layer.id
          && liveTarget.kind === target.kind
          && liveTarget.width === target.width
          && liveTarget.height === target.height;
      };
      if (!sourceIsDocument && target.kind === 'mask') {
        const witness = compositor.captureLayerResourceWitness?.(target.layer.id, target.width, target.height) ?? null;
        if (!witness || typeof compositor.layerResourceWitnessMatches !== 'function') {
          fillOnMainThread();
          return undefined;
        }
        const readMask = typeof compositor.readMaskPixelsSrgbAsync === 'function'
          ? compositor.readMaskPixelsSrgbAsync(target.layer)
          : Promise.resolve(compositor.readMaskPixelsSrgb(target.layer));
        return readMask.then(async (maskPixels) => {
          if (!maskPixels || !targetIsLive() || !compositor.layerResourceWitnessMatches?.(witness)) return;
          const sample = samplePoint(maskPixels.width, maskPixels.height);
          if (!sample) return;
          let region = null as Selection | null;
          const host = await resolveWandWorkerHost().catch(() => null);
          if (!targetIsLive() || !compositor.layerResourceWitnessMatches?.(witness)) return;
          if (host) {
            const outcome = await host.run({
              identity: host.nextIdentity(currentDocument.id, currentDocument.revision),
              sourceKey: createId('bucket-mask'),
              sourcePixels: maskPixels,
              expectedWidth: maskPixels.width,
              expectedHeight: maskPixels.height,
              operation: {
                kind: 'wand',
                x: sample.x,
                y: sample.y,
                options,
                layerToDocument: null,
                featherRadius: 0,
                buildBlockSummary: false,
              },
            });
            if (!targetIsLive() || !compositor.layerResourceWitnessMatches?.(witness)) return;
            if (outcome.kind === 'ok') region = outcome.selection;
          }
          region ??= computeWandSelection(maskPixels, sample.x, sample.y, options);
          commitBucketFill(target, region, currentDocument.selection, false);
        });
      }
      return computeBucketFillRegion({
        compositor,
        document: currentDocument,
        layer: sourceIsDocument ? null : target.layer,
        sourceCache,
        samplePoint,
        options,
        resolveWorkerHost: resolveWandWorkerHost,
        computeOnMainThread: computeWandSelection,
        isStale,
      }).then((outcome) => {
        if (outcome.kind === 'dropped') return;
        // The edit target can move between pixels and mask without a new document.
        if (!targetIsLive()) {
          return;
        }
        if (outcome.kind === 'unwitnessed') {
          fillOnMainThread();
          return;
        }
        commitBucketFill(target, outcome.region, currentDocument.selection, sourceIsDocument);
      });
    },
    [commitBucketFill, compositorRef, getDrawableTarget, getSelectionSourceCache, resolveWandWorkerHost, showToast, toolOptions.bucketAntialias, toolOptions.bucketContiguous, toolOptions.bucketCriterion, toolOptions.bucketDiagonal, toolOptions.fillOpacity, toolOptions.bucketSampleMerged, toolOptions.bucketThreshold],
  );
  enqueueBucketFillRef.current = (docPoint) => {
    const queue = bucketFillQueueRef.current;
    // A failed fill is reported like any uncaught error and must not block
    // the clicks queued behind it.
    const settle = (work: Promise<void>) => {
      queue.pending += 1;
      queue.chain = work.catch((error: unknown) => { globalThis.reportError?.(error); }).finally(() => { queue.pending -= 1; });
    };
    if (queue.pending > 0) {
      settle(queue.chain.then(() => (bucketFillMountedRef.current ? latestStartBucketFillRef.current(docPoint) : undefined)));
      return;
    }
    const work = startBucketFill(docPoint);
    if (work) settle(work);
  };
  const latestStartBucketFillRef = useRef(startBucketFill);
  latestStartBucketFillRef.current = startBucketFill;

  /**
   * GPU-witnessed selection source readback + worker coordination for Magic Wand.
   *
   * Both hover previews and click commits read through {@link SelectionSourceCache},
   * which validates exact GPU texture/mask residency witnesses before reusing a
   * cached readback and fails closed when unwitnessed or after an uncommitted stroke.
   */
  const wandSelectAbortRef = useRef<AbortController | null>(null);
  const wandSelectInFlightDocRef = useRef<EditorDocument | null>(null);
  const wandSelectCleanupRef = useRef<(() => void) | null>(null);
  const requestWandPreviewRef = useRef<(point: LocalPoint) => void>(() => {});

  const cancelActiveWandSelect = useCallback(() => {
    const controller = wandSelectAbortRef.current;
    wandSelectAbortRef.current = null;
    wandSelectInFlightDocRef.current = null;
    const cleanup = wandSelectCleanupRef.current;
    wandSelectCleanupRef.current = null;
    cleanup?.();
    controller?.abort();
  }, []);
  const cancelActiveWandSelectRef = useRef(cancelActiveWandSelect);
  cancelActiveWandSelectRef.current = cancelActiveWandSelect;

  useEffect(() => {
    if (wandSelectInFlightDocRef.current && wandSelectInFlightDocRef.current !== document) {
      cancelActiveWandSelect();
    }
  }, [cancelActiveWandSelect, document]);

  useEffect(() => () => {
    cancelActiveWandSelectRef.current();
  }, []);

  const quickSelectPortsRef = useRef<QuickSelectGesturePorts>(null!);
  quickSelectPortsRef.current = {
    source: (current) => {
      const compositor = compositorRef.current;
      const layer = toolOptions.quickSelectSampleMerged ? null : pickerSampleLayer(current);
      if (!compositor || (!layer && !toolOptions.quickSelectSampleMerged)) return null;
      const target = { layer: layer && snapshotRasterLayerGeometry(layer), documentWidth: current.width, documentHeight: current.height };
      const cache = getSelectionSourceCache();
      if (!layer) return { target, toSource: (point) => point, scale: 1, read: () => cache.readCompositeAsync(compositor, current) };
      return {
        target,
        toSource: (point) => documentToSourcePoint(layer, point),
        scale: layerSourceSize(layer).w / Math.max(1, layer.size.w),
        read: () => cache.readLayerAsync(compositor, layer),
      };
    },
    preview: (selection) => { previewSelectionOverlay?.(selection, selection !== null); },
    failed: () => {
      const noLayer = !toolOptions.quickSelectSampleMerged && !pickerSampleLayer(useEditorStore.getState().document);
      showToast(noLayer ? WAND_NO_PIXEL_LAYER_HINT : QUICK_SELECT_FAILED, noLayer ? 'info' : 'error');
    },
  };
  const quickSelect = useQuickSelectGesture(activeTool === 'quickSelect', quickSelectPortsRef);

  const commitOwnedWandSelection = useCallback(
    (expectedDocument: EditorDocument, incoming: Selection, mode: EditorState['toolOptions']['selectionMode']) => {
      const store = useEditorStore.getState();
      if (store.document !== expectedDocument) {
        return;
      }
      const combined = combineSelectionsOwned(
        expectedDocument.selection,
        incoming,
        mode,
        expectedDocument.width,
        expectedDocument.height,
      );
      attachCombinedSelectionBlockSummary(expectedDocument.selection, incoming, combined, mode);
      store.setSelectionDirect(combined, 'Fuzzy select');
    },
    [],
  );

  const computeExactWandSelectionFromSource = useCallback(
    (
      sourcePixels: ExportPixelBuffer,
      sample: ReturnType<typeof wandSamplePoint>,
      currentDocument: EditorDocument,
      layer: Layer | null,
      wandOptions: WandSelectOptions,
      featherRadius: number,
    ): Selection | null => {
      if (
        sample.x < 0
        || sample.y < 0
        || sample.x >= sourcePixels.width
        || sample.y >= sourcePixels.height
      ) {
        return null;
      }

      const rawSelection = wandSelectionMathIfLoaded()!.computeWandSelection(sourcePixels, sample.x, sample.y, wandOptions);
      const mapped = sample.source === 'document' || !layer
        ? rawSelection
        : sourceSelectionToDocumentOwned(
            rawSelection,
            snapshotRasterLayerGeometry(layer),
            { width: currentDocument.width, height: currentDocument.height },
          );
      const feathered = featherRadius > 0
        ? applyFeatherRadius(mapped, featherRadius, true)
        : mapped;
      attachSelectionBlockSummary(
        feathered,
        buildSelectionBlockSummary(feathered.width, feathered.height, feathered.data, feathered.bounds),
      );
      return feathered;
    },
    [],
  );

  const computeWandPreviewAt = useCallback(
    async (
      docPoint: LocalPoint,
    ): Promise<{ exact: boolean; selection: Selection; sourceKey: string } | null> => {
      const { computeReducedWandPreview } = await loadWandSelectionMath();
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      const layer = areaPreviewOptions.sampleMerged ? null : pickerSampleLayer(currentDocument);

      if (!compositor || !currentDocument || (!areaPreviewOptions.sampleMerged && !layer)) {
        return null;
      }

      const sample = wandSamplePoint(
        areaPreviewOptions.sampleMerged,
        docPoint,
        layer ? documentToSourcePoint(layer, docPoint) : docPoint,
      );
      const wandOptions: WandSelectOptions = areaPreviewOptions;
      const sourceCache = getSelectionSourceCache();
      const docPixels = currentDocument.width * currentDocument.height;

      if (docPixels <= WAND_WORKER_PIXEL_THRESHOLD) {
        const source = sample.source === 'document' || !layer
          ? sourceCache.readCompositeSync(compositor, currentDocument)
          : sourceCache.readLayerSync(compositor, layer);
        if (!source) {
          return null;
        }
        const selection = computeExactWandSelectionFromSource(
          source.pixels,
          sample,
          currentDocument,
          layer,
          wandOptions,
          areaPreviewOptions.feather,
        );
        return selection ? { exact: true, selection, sourceKey: source.sourceKey } : null;
      }

      const layerSpec = sample.source === 'document' || !layer
        ? null
        : {
            layer: snapshotRasterLayerGeometry(layer),
            documentWidth: currentDocument.width,
            documentHeight: currentDocument.height,
          };

      const cachedSource = sample.source === 'document' || !layer
        ? sourceCache.getCachedComposite(compositor, currentDocument)
        : sourceCache.getCachedLayer(compositor, layer);

      if (!cachedSource) {
        const warmRead = sample.source === 'document' || !layer
          ? sourceCache.readCompositeAsync(compositor, currentDocument)
          : sourceCache.readLayerAsync(compositor, layer);
        return warmRead.then((warmed) => {
          if (!warmed || useEditorStore.getState().document !== currentDocument) {
            return null;
          }
          const preview = computeReducedWandPreview(
            warmed.pixels,
            sample.x,
            sample.y,
            wandOptions,
            layerSpec,
            areaPreviewOptions.feather,
            1024,
          );
          return preview ? { exact: false, selection: preview, sourceKey: warmed.sourceKey } : null;
        });
      }

      const preview = computeReducedWandPreview(
        cachedSource.pixels,
        sample.x,
        sample.y,
        wandOptions,
        layerSpec,
        areaPreviewOptions.feather,
        1024,
      );
      return preview ? { exact: false, selection: preview, sourceKey: cachedSource.sourceKey } : null;
    },
    [areaPreviewOptions, compositorRef, computeExactWandSelectionFromSource, getSelectionSourceCache],
  );
  const computeAreaPreviewAt = async (docPoint: LocalPoint) => {
    const planned = useEditorStore.getState().document;
    const result = await computeWandPreviewAt(docPoint);
    if (!result || !areaPreviewOptions.fill) return result;
    const layer = pickerSampleLayer(planned);
    if (!planned || !layer) return null;
    const source = layerSourceSize(layer);
    return {
      ...result,
      exact: false,
      selection: clipFillPreview(result.selection, planned.selection, areaPreviewOptions.sampleMerged
        ? { geometry: snapshotRasterLayerGeometry(layer), width: source.w, height: source.h } : null),
    };
  };
  const computeWandPreviewAtRef = useRef(computeAreaPreviewAt);
  computeWandPreviewAtRef.current = computeAreaPreviewAt;
  const wandPreviewSchedulerRef = useRef<WandPreviewScheduler<CanvasWandPreviewRequest> | null>(null);

  useEffect(() => {
    const scheduler = createWandPreviewScheduler<
      CanvasWandPreviewRequest,
      { exact: boolean; selection: Selection; sourceKey: string } | null
    >({
      cancelFrame: (frame) => window.cancelAnimationFrame(frame),
      compute: (request) => computeWandPreviewAtRef.current(request.point),
      onError: () => {
        wandPreviewCacheRef.current = null;
        if (wandPreviewPointerInsideRef.current || wandToleranceScrubActiveRef.current) {
          setWandPreviewSelection(null);
        }
      },
      publish: (result, request) => {
        // `null` means the compositor/readback is still warming or unavailable,
        // not a valid empty mask. Never make that transient miss sticky.
        wandPreviewCacheRef.current = result
          ? {
            dedupePoint: request.dedupePoint,
            exact: result.exact,
            key: request.key,
            selection: result.selection,
            sourceKey: result.sourceKey,
          }
          : null;
        if (wandPreviewPointerInsideRef.current || wandToleranceScrubActiveRef.current) {
          setWandPreviewSelection(result?.selection ?? null);
        }
      },
      requestFrame: (callback) => window.requestAnimationFrame(callback),
    });
    wandPreviewSchedulerRef.current = scheduler;

    return () => {
      scheduler.dispose();
      if (wandPreviewSchedulerRef.current === scheduler) {
        wandPreviewSchedulerRef.current = null;
      }
    };
  }, [setWandPreviewSelection]);

  const hideWandPreview = useCallback(() => {
    wandPreviewPointerInsideRef.current = false;
    wandPreviewSchedulerRef.current?.clear();
    setWandPreviewSelection((current) => current === null ? current : null);
  }, [setWandPreviewSelection]);
  const clearWandPreview = useCallback(() => {
    wandPreviewLastPointRef.current = null;
    wandToleranceScrubActiveRef.current = false;
    wandPreviewCacheRef.current = null;
    hideWandPreview();
  }, [hideWandPreview]);
  const wandPreviewKey = useMemo(() => [
    document?.id ?? 'no-document',
    document?.revision ?? -1,
    document?.activeLayerId ?? 'no-layer',
    document?.selection?.id ?? 'no-selection',
    ...Object.values(areaPreviewOptions),
  ].join(':'), [areaPreviewOptions, document?.activeLayerId, document?.id, document?.revision, document?.selection?.id]);

  const requestWandPreview = useCallback((point: LocalPoint) => {
    const currentDocument = useEditorStore.getState().document;
    const layer = areaPreviewOptions.sampleMerged ? null : pickerSampleLayer(currentDocument);
    if (!currentDocument || (!areaPreviewOptions.sampleMerged && !layer)) {
      clearWandPreview();
      return;
    }

    const sample = wandSamplePoint(
      areaPreviewOptions.sampleMerged,
      point,
      layer ? documentToSourcePoint(layer, point) : point,
    );
    const request: CanvasWandPreviewRequest = {
      dedupePoint: { x: sample.x, y: sample.y },
      key: wandPreviewKey,
      point,
    };
    const cached = wandPreviewCacheRef.current;
    const cachedMatches = cached?.key === request.key
      && Math.hypot(
        cached.dedupePoint.x - request.dedupePoint.x,
        cached.dedupePoint.y - request.dedupePoint.y,
      ) <= 1;

    // A move under the same key keeps the shown outline until the next one is
    // ready, so it does not blink off on every pointer move. A changed key
    // (photo, layer or options) drops the stale outline at once.
    const staleKey = cached !== null && cached.key !== request.key;
    if (staleKey) wandPreviewCacheRef.current = null;
    if (wandPreviewPointerInsideRef.current || wandToleranceScrubActiveRef.current) {
      if (cachedMatches) setWandPreviewSelection(cached.selection);
      else if (staleKey) setWandPreviewSelection(null);
    }
    if (cachedMatches) {
      return;
    }
    wandPreviewSchedulerRef.current?.request(request);
  }, [clearWandPreview, setWandPreviewSelection, areaPreviewOptions.sampleMerged, wandPreviewKey]);
  requestWandPreviewRef.current = requestWandPreview;

  useEffect(() => {
    const endToleranceScrub = () => {
      if (!wandToleranceScrubActiveRef.current) {
        return;
      }

      wandToleranceScrubActiveRef.current = false;
      if (!wandPreviewPointerInsideRef.current) {
        hideWandPreview();
      }
    };
    const beginToleranceScrub = (event: globalThis.PointerEvent) => {
      const control = event.target instanceof Element
        ? event.target.closest('[data-wand-preview-control="threshold"]')
        : null;
      const point = wandPreviewLastPointRef.current;

      if (
        !control ||
        event.button !== 0 ||
        !areaPreviewOn ||
        !document ||
        !point
      ) {
        return;
      }

      // ScrubValue stops propagation and captures the pointer, so the capture-
      // phase listener starts a separate, deliberate preview session. Pointer
      // leave still hides immediately; pressing this control reveals the cached
      // seed only for the duration of the real tolerance drag.
      wandToleranceScrubActiveRef.current = true;
      requestWandPreview(point);
    };

    window.addEventListener('pointerdown', beginToleranceScrub, true);
    window.addEventListener('pointerup', endToleranceScrub, true);
    window.addEventListener('pointercancel', endToleranceScrub, true);
    window.addEventListener('blur', endToleranceScrub);
    return () => {
      window.removeEventListener('pointerdown', beginToleranceScrub, true);
      window.removeEventListener('pointerup', endToleranceScrub, true);
      window.removeEventListener('pointercancel', endToleranceScrub, true);
      window.removeEventListener('blur', endToleranceScrub);
    };
  }, [areaPreviewOn, document, hideWandPreview, requestWandPreview]);

  const areaPreviewDocumentRef = useRef(document);
  useEffect(() => {
    const changed = areaPreviewDocumentRef.current !== document;
    areaPreviewDocumentRef.current = document;
    // A fill changes the pixels it was matched on. The next match waits for the
    // pointer to move, so repeated clicks do not each pay for an unseen read.
    if (!areaPreviewOn || !document || (changed && bucketPreview)) {
      clearWandPreview();
      return;
    }

    const point = wandPreviewLastPointRef.current;
    if (point) {
      requestWandPreview(point);
    }
  }, [areaPreviewOn, bucketPreview, clearWandPreview, document, requestWandPreview]);

  const runWandSelect = useCallback(
    function select(docPoint: LocalPoint, modeOverride?: SelectionCombineMode) {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      const layer = toolOptions.wandSampleMerged ? null : pickerSampleLayer(currentDocument);

      if (!compositor || !currentDocument) {
        clearWandPreview();
        return;
      }

      if (!toolOptions.wandSampleMerged && !layer) {
        clearWandPreview();
        showToast(WAND_NO_PIXEL_LAYER_HINT, 'info');
        return;
      }

      if (deferSelectionMath(() => select(docPoint, modeOverride))) return;
      const { computeReducedWandPreview } = wandSelectionMathIfLoaded()!;

      const sample = wandSamplePoint(
        toolOptions.wandSampleMerged,
        docPoint,
        layer ? documentToSourcePoint(layer, docPoint) : docPoint,
      );
      const sourceCache = getSelectionSourceCache();
      const mode = modeOverride ?? toolOptions.selectionMode;
      const wandOptions: WandSelectOptions = {
        antialias: toolOptions.wandAntialias,
        contiguous: toolOptions.wandContiguous,
        criterion: toolOptions.wandCriterion,
        diagonal: toolOptions.wandDiagonal,
        threshold: toolOptions.wandThreshold,
      };
      const featherRadius = toolOptions.wandFeather;

      // Reuse an exact full-resolution hover preview only when the sample pixel
      // is identical and the GPU residency witness proves no texels moved.
      const cachedPreview = wandPreviewCacheRef.current;
      if (
        cachedPreview?.exact
        && cachedPreview.key === wandPreviewKey
        && cachedPreview.dedupePoint.x === sample.x
        && cachedPreview.dedupePoint.y === sample.y
      ) {
        const witnessedSource = sample.source === 'document' || !layer
          ? sourceCache.getCachedComposite(compositor, currentDocument)
          : sourceCache.getCachedLayer(compositor, layer);
        if (witnessedSource && witnessedSource.sourceKey === cachedPreview.sourceKey) {
          cancelActiveWandSelect();
          clearWandPreview();
          commitOwnedWandSelection(currentDocument, cachedPreview.selection, mode);
          return;
        }
      }

      cancelActiveWandSelect();
      clearWandPreview();

      const docPixels = currentDocument.width * currentDocument.height;
      if (docPixels <= WAND_WORKER_PIXEL_THRESHOLD || !resolveWandWorkerHost) {
        const source = sample.source === 'document' || !layer
          ? sourceCache.readCompositeSync(compositor, currentDocument)
          : sourceCache.readLayerSync(compositor, layer);
        if (!source) {
          return;
        }
        const selection = computeExactWandSelectionFromSource(
          source.pixels,
          sample,
          currentDocument,
          layer,
          wandOptions,
          featherRadius,
        );
        if (selection) {
          commitOwnedWandSelection(currentDocument, selection, mode);
        }
        return;
      }

      const controller = new AbortController();
      wandSelectAbortRef.current = controller;
      wandSelectInFlightDocRef.current = currentDocument;

      let endBusyOverlay: (() => void) | null = null;
      let showedTransientPreview = false;
      let progressTimer: number | null = window.setTimeout(() => {
        progressTimer = null;
        if (controller.signal.aborted || wandSelectAbortRef.current !== controller) {
          return;
        }
        endBusyOverlay = beginWandBusyOverlay?.(() => {
          cancelActiveWandSelect();
        }) ?? null;
      }, WAND_PROGRESS_HINT_DELAY_MS);

      const cleanupUi = () => {
        if (progressTimer !== null) {
          window.clearTimeout(progressTimer);
          progressTimer = null;
        }
        if (endBusyOverlay) {
          const finish = endBusyOverlay;
          endBusyOverlay = null;
          finish();
        }
        if (showedTransientPreview) {
          showedTransientPreview = false;
          previewSelectionOverlay?.(null);
        }
      };
      wandSelectCleanupRef.current = cleanupUi;

      const layerSpec = sample.source === 'document' || !layer
        ? null
        : {
            layer: snapshotRasterLayerGeometry(layer),
            documentWidth: currentDocument.width,
            documentHeight: currentDocument.height,
          };

      void (async () => {
        try {
          const source = sample.source === 'document' || !layer
            ? await sourceCache.readCompositeAsync(compositor, currentDocument, controller.signal)
            : await sourceCache.readLayerAsync(compositor, layer, controller.signal);

          if (
            !source
            || controller.signal.aborted
            || wandSelectAbortRef.current !== controller
            || useEditorStore.getState().document !== currentDocument
            || sample.x < 0
            || sample.y < 0
            || sample.x >= source.pixels.width
            || sample.y >= source.pixels.height
          ) {
            return;
          }

          if (previewSelectionOverlay) {
            const reduced = computeReducedWandPreview(
              source.pixels,
              sample.x,
              sample.y,
              wandOptions,
              layerSpec,
              featherRadius,
              768,
            );
            if (reduced && !controller.signal.aborted && wandSelectAbortRef.current === controller) {
              showedTransientPreview = true;
              previewSelectionOverlay(reduced);
            }
          }

          const host = await resolveWandWorkerHost();
          if (
            controller.signal.aborted
            || wandSelectAbortRef.current !== controller
            || useEditorStore.getState().document !== currentDocument
          ) {
            return;
          }

          let finalSelection: Selection | null = null;
          if (host) {
            const identity = host.nextIdentity(currentDocument.id, currentDocument.revision);
            const outcome = await host.run({
              identity,
              sourceKey: source.sourceKey,
              sourcePixels: source.pixels,
              expectedWidth: currentDocument.width,
              expectedHeight: currentDocument.height,
              operation: {
                kind: 'wand',
                x: sample.x,
                y: sample.y,
                options: wandOptions,
                layerToDocument: layerSpec,
                featherRadius,
                buildBlockSummary: true,
              },
            }, controller.signal);

            if (outcome.kind === 'cancelled') {
              return;
            }
            if (outcome.kind === 'ok') {
              finalSelection = outcome.selection;
            }
          }

          if (
            !finalSelection
            && !controller.signal.aborted
            && wandSelectAbortRef.current === controller
            && useEditorStore.getState().document === currentDocument
          ) {
            finalSelection = computeExactWandSelectionFromSource(
              source.pixels,
              sample,
              currentDocument,
              layer,
              wandOptions,
              featherRadius,
            );
          }

          if (
            !finalSelection
            || controller.signal.aborted
            || wandSelectAbortRef.current !== controller
            || compositorRef.current !== compositor
            || useEditorStore.getState().document !== currentDocument
          ) {
            return;
          }

          // Re-verify GPU residency immediately before publishing so an
          // uncommitted raster stroke started mid-worker cannot be paired with
          // a selection computed from pre-stroke texels.
          const witnessStillCurrent = sample.source === 'document' || !layer
            ? (typeof compositor.compositeReadbackWitnessMatches !== 'function'
                || sourceCache.getCachedComposite(compositor, currentDocument)?.sourceKey === source.sourceKey)
            : (typeof compositor.layerResourceWitnessMatches !== 'function'
                || sourceCache.getCachedLayer(compositor, layer)?.sourceKey === source.sourceKey);
          if (!witnessStillCurrent) {
            return;
          }

          wandSelectAbortRef.current = null;
          wandSelectInFlightDocRef.current = null;
          wandSelectCleanupRef.current = null;
          cleanupUi();
          commitOwnedWandSelection(currentDocument, finalSelection, mode);
        } finally {
          if (wandSelectAbortRef.current === controller) {
            wandSelectAbortRef.current = null;
            wandSelectInFlightDocRef.current = null;
            wandSelectCleanupRef.current = null;
            cleanupUi();
          }
        }
      })();
    },
    [
      beginWandBusyOverlay,
      cancelActiveWandSelect,
      clearWandPreview,
      commitOwnedWandSelection,
      compositorRef,
      computeExactWandSelectionFromSource,
      getSelectionSourceCache,
      deferSelectionMath,
      previewSelectionOverlay,
      resolveWandWorkerHost,
      showToast,
      toolOptions.selectionMode,
      toolOptions.wandAntialias,
      toolOptions.wandContiguous,
      toolOptions.wandCriterion,
      toolOptions.wandDiagonal,
      toolOptions.wandFeather,
      toolOptions.wandSampleMerged,
      toolOptions.wandThreshold,
      wandPreviewCacheRef,
      wandPreviewKey,
    ],
  );

  // --- Magnetic lasso (Intelligent Scissors, GIMP_ALGORITHMS.md 5.9) -------

  const magneticSessionRef = useRef<MagneticLivewireSession | null>(null);
  const magneticSchedulerRef = useRef<WandPreviewScheduler<MagneticPathRequest> | null>(null);
  const magneticWorkerHostRef = useRef<LivewireWorkerHost | null>(null);
  const magneticPixelSourceKey = useMemo(() => [
    document?.id ?? 'no-document',
    document?.revision ?? -1,
    document?.activeLayerId ?? 'no-layer',
    toolOptions.magneticSampleMerged,
  ].join(':'), [
    document?.activeLayerId,
    document?.id,
    document?.revision,
    toolOptions.magneticSampleMerged,
  ]);
  const magneticSourceKey = useMemo(
    () => `${magneticPixelSourceKey}:${String(toolOptions.magneticContrast)}`,
    [magneticPixelSourceKey, toolOptions.magneticContrast],
  );

  const getMagneticWorkerHost = useCallback((): LivewireWorkerHost | null => {
    if (typeof Worker !== 'function') {
      return null;
    }
    let host = magneticWorkerHostRef.current;
    if (!host) {
      host = new LivewireWorkerHost(
        () => new Worker(new URL('../../../tools/select/livewire.worker.ts', import.meta.url), { type: 'module' }),
      );
      magneticWorkerHostRef.current = host;
    }
    return host;
  }, []);

  const releaseMagneticSession = useCallback(() => {
    magneticSessionRef.current = null;
    magneticSchedulerRef.current?.clear();
    magneticWorkerHostRef.current?.dispose();
    magneticWorkerHostRef.current = null;
  }, []);

  /**
   * Reads (and caches for the gesture) the pixels the cost map is built from.
   * A readback is expensive, so it happens once per gesture rather than once
   * per anchor; the key covers every input that could invalidate it.
   */
  const magneticSession = useCallback((): MagneticLivewireSession | null => {
    const existing = magneticSessionRef.current;

    if (existing && existing.key === magneticSourceKey) {
      return existing;
    }

    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;

    if (!compositor || !currentDocument) {
      return null;
    }

    const sourceCache = getSelectionSourceCache();
    if (toolOptions.magneticSampleMerged) {
      const pixels = sourceCache.readCompositeSync(compositor, currentDocument).pixels;

      if (!pixels) {
        return null;
      }

      const session: MagneticLivewireSession = {
        anchor: null,
        field: null,
        key: magneticSourceKey,
        layer: null,
        overBudget: false,
        pixelSourceKey: magneticPixelSourceKey,
        pixels,
        region: null,
        solveToken: 0,
        space: 'document',
      };
      magneticSessionRef.current = session;
      return session;
    }

    const layer = pickerSampleLayer(currentDocument);
    const pixels = layer ? sourceCache.readLayerSync(compositor, layer)?.pixels ?? null : null;

    if (!layer || !pixels) {
      return null;
    }

    const session: MagneticLivewireSession = {
      anchor: null,
      field: null,
      key: magneticSourceKey,
      layer,
      overBudget: false,
      pixelSourceKey: magneticPixelSourceKey,
      pixels,
      region: null,
      solveToken: 0,
      space: 'layer',
    };
    magneticSessionRef.current = session;
    return session;
  }, [compositorRef, getSelectionSourceCache, magneticPixelSourceKey, magneticSourceKey, toolOptions.magneticSampleMerged]);

  /**
   * Synchronous least-cost boundary from `anchor` to `target`, both in document
   * space. Used when committing/clicking a segment whose preview is not yet
   * ready and as the fallback when `Worker` is unavailable.
   */
  const solveMagneticPath = useCallback((anchor: LocalPoint, target: LocalPoint): PointShape[] | null => {
    const session = magneticSession();

    if (!session) {
      return null;
    }

    const bounds = { height: session.pixels.height, width: session.pixels.width };
    const toSource = (point: LocalPoint): LocalPoint => (
      session.space === 'layer' && session.layer ? documentToSourcePoint(session.layer, point) : point
    );
    const toDocument = (point: PointShape): PointShape => (
      session.space === 'layer' && session.layer ? sourceToDocumentPoint(session.layer, point) : point
    );
    const seedSource = toSource(anchor);
    const targetSource = toSource(target);
    const insideSource = (point: LocalPoint) => (
      point.x >= 0 && point.y >= 0 && point.x < bounds.width && point.y < bounds.height
    );

    if (!insideSource(seedSource) || !insideSource(targetSource)) {
      return null;
    }

    const anchorMoved = !session.anchor || session.anchor.x !== anchor.x || session.anchor.y !== anchor.y;
    const outsideRegion = !session.region || !regionContainsPoint(session.region, targetSource);

    if (anchorMoved || outsideRegion || (!session.field && !session.overBudget)) {
      const region = livewireRegion(seedSource, targetSource, bounds);
      session.solveToken += 1;
      session.anchor = anchor;
      session.region = region;

      if (regionExceedsBudget(region)) {
        session.field = null;
        session.overBudget = true;
        return null;
      }

      session.overBudget = false;
      session.field = computeLivewireLinkField(
        buildCostMap(session.pixels, region, { contrast: toolOptions.magneticContrast }),
        seedSource,
      );
    }

    if (!session.field) {
      return null;
    }

    const traced = traceLivewirePath(session.field, targetSource);
    return traced.length > 0 ? traced.map(toDocument) : null;
  }, [magneticSession, toolOptions.magneticContrast]);
  const solveMagneticPathRef = useRef(solveMagneticPath);
  solveMagneticPathRef.current = solveMagneticPath;

  /**
   * Off-main-thread livewire solve for pointer-move previews: traces
   * synchronously (< 0.1 ms) whenever the cached link field already covers the
   * cursor, and offloads `buildCostMap` + `computeLivewireLinkField` to
   * `livewire.worker.ts` (falling back synchronously when `Worker` is absent or
   * fails) whenever a new region or anchor is needed.
   */
  const solveMagneticPathAsync = useCallback(async (
    anchor: LocalPoint,
    target: LocalPoint,
  ): Promise<{ readonly cancelled: boolean; readonly path: PointShape[] | null }> => {
    const session = magneticSession();

    if (!session) {
      return { cancelled: false, path: null };
    }

    const bounds = { height: session.pixels.height, width: session.pixels.width };
    const toSource = (point: LocalPoint): LocalPoint => (
      session.space === 'layer' && session.layer ? documentToSourcePoint(session.layer, point) : point
    );
    const toDocument = (point: PointShape): PointShape => (
      session.space === 'layer' && session.layer ? sourceToDocumentPoint(session.layer, point) : point
    );
    const seedSource = toSource(anchor);
    const targetSource = toSource(target);
    const insideSource = (point: LocalPoint) => (
      point.x >= 0 && point.y >= 0 && point.x < bounds.width && point.y < bounds.height
    );

    if (!insideSource(seedSource) || !insideSource(targetSource)) {
      return { cancelled: false, path: null };
    }

    const traceField = (field: LivewireLinkField): PointShape[] | null => {
      const traced = traceLivewirePath(field, targetSource);
      return traced.length > 0 ? traced.map(toDocument) : null;
    };

    const anchorMoved = !session.anchor || session.anchor.x !== anchor.x || session.anchor.y !== anchor.y;
    const outsideRegion = !session.region || !regionContainsPoint(session.region, targetSource);

    if (!anchorMoved && !outsideRegion && (session.field || session.overBudget)) {
      return { cancelled: false, path: session.field ? traceField(session.field) : null };
    }

    const region = livewireRegion(seedSource, targetSource, bounds);
    if (regionExceedsBudget(region)) {
      session.solveToken += 1;
      session.anchor = anchor;
      session.region = region;
      session.field = null;
      session.overBudget = true;
      return { cancelled: false, path: null };
    }

    const host = getMagneticWorkerHost();
    if (!host) {
      session.solveToken += 1;
      session.anchor = anchor;
      session.region = region;
      session.overBudget = false;
      session.field = computeLivewireLinkField(
        buildCostMap(session.pixels, region, { contrast: toolOptions.magneticContrast }),
        seedSource,
      );
      return { cancelled: false, path: traceField(session.field) };
    }

    const token = session.solveToken + 1;
    session.solveToken = token;
    const contrast = toolOptions.magneticContrast;
    const outcome = await host.run({
      sourceKey: session.pixelSourceKey,
      sourcePixels: session.pixels,
      anchor: seedSource,
      region,
      contrast,
    });

    if (
      outcome.kind === 'cancelled'
      || magneticSessionRef.current !== session
      || session.solveToken !== token
    ) {
      return { cancelled: true, path: null };
    }

    if (outcome.kind === 'failed') {
      session.anchor = anchor;
      session.region = region;
      session.overBudget = false;
      session.field = computeLivewireLinkField(
        buildCostMap(session.pixels, region, { contrast }),
        seedSource,
      );
      return { cancelled: false, path: traceField(session.field) };
    }

    session.anchor = anchor;
    session.region = region;
    session.overBudget = false;
    session.field = outcome.field;
    return { cancelled: false, path: traceField(outcome.field) };
  }, [getMagneticWorkerHost, magneticSession, toolOptions.magneticContrast]);
  const solveMagneticPathAsyncRef = useRef(solveMagneticPathAsync);
  solveMagneticPathAsyncRef.current = solveMagneticPathAsync;

  useEffect(() => {
    const scheduler = createWandPreviewScheduler<MagneticPathRequest, MagneticPathResult | null>({
      cancelFrame: (frame) => window.cancelAnimationFrame(frame),
      compute: async (request) => {
        const result = await solveMagneticPathAsyncRef.current(request.anchor, request.point);
        if (result.cancelled) {
          return null;
        }
        return {
          cursor: request.point,
          fallback: result.path === null,
          path: result.path ?? [request.anchor, request.point],
        };
      },
      publish: (result, request) => {
        if (!result) {
          return;
        }
        setInteraction((current) => {
          if (current?.type !== 'magneticLasso') {
            return current;
          }
          const currentAnchor = current.anchors[current.anchors.length - 1];
          if (!currentAnchor || currentAnchor.x !== request.anchor.x || currentAnchor.y !== request.anchor.y) {
            return current;
          }
          return { ...current, cursor: result.cursor, livePath: result.path, livePathFallback: result.fallback };
        });
      },
      requestFrame: (callback) => window.requestAnimationFrame(callback),
    });
    magneticSchedulerRef.current = scheduler;

    return () => {
      scheduler.dispose();
      magneticWorkerHostRef.current?.dispose();
      magneticWorkerHostRef.current = null;
      if (magneticSchedulerRef.current === scheduler) {
        magneticSchedulerRef.current = null;
      }
    };
  }, [setInteraction]);

  // Switching tools or documents abandons an unfinished boundary rather than
  // leaving stale anchors floating over unrelated pixels.
  useEffect(() => {
    releaseMagneticSession();
    setInteraction((current) => (current?.type === 'magneticLasso' ? null : current));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Only a document identity change should abandon the draft; adding the full document would clear it after every content revision.
  }, [activeTool, document?.id, releaseMagneticSession, setInteraction]);

  const requestMagneticPath = useCallback((anchor: LocalPoint, cursor: LocalPoint) => {
    magneticSchedulerRef.current?.request({
      anchor,
      dedupePoint: cursor,
      key: magneticSourceKey + '@' + anchor.x.toString() + '@' + anchor.y.toString(),
      point: cursor,
    });
  }, [magneticSourceKey]);

  const finishLassoTrace = useCallback(() => {
    lassoGestureRef.current = null;
    lassoTracePressRef.current = null;
    lassoTraceClickRef.current = null;
    polygonPointerRef.current = null;
    interactionRef.current = null;
    setInteraction(null);
  }, [interactionRef, setInteraction]);

  const settleDraftStep = useCallback((draft: SteppedDraft, shiftKey: boolean) => {
    let next: CanvasInteraction = draft;
    if (draft.type === 'lasso') {
      const pointer = polygonPointerRef.current;
      if (pointer) next = { ...draft, preview: polygonCorner(draft.points, pointer, shiftKey) };
    }
    if (draft.type === 'magneticLasso') {
      magneticSchedulerRef.current?.clear();
      if (magneticSessionRef.current) magneticSessionRef.current.solveToken += 1;
    }
    interactionRef.current = next;
    setInteraction(next);
    // The click ref follows the new array, so a double-click on the new last point still finishes the trace.
    const priorClick = lassoTraceClickRef.current;
    if (priorClick && draft.type !== 'pen') {
      lassoTraceClickRef.current = { ...priorClick, vertices: draft.type === 'lasso' ? draft.points : draft.anchors };
    }
    if (draft.type === 'magneticLasso' && draft.cursor) requestMagneticPath(draft.anchors[draft.anchors.length - 1]!, draft.cursor);
  }, [interactionRef, polygonCorner, requestMagneticPath, setInteraction]);

  const endDraftSteps = useCallback((draft: SteppedDraft) => {
    if (draft.type !== 'pen') finishLassoTrace();
    if (draft.type === 'magneticLasso') releaseMagneticSession();
    interactionRef.current = null;
    setInteraction(null);
  }, [finishLassoTrace, interactionRef, releaseMagneticSession, setInteraction]);

  const takeBackPoint = useCallback((live: SteppedDraft, shiftKey = false) => takeBackDraftPoint(live, {
    interactionRef, settle: (draft) => settleDraftStep(draft, shiftKey), end: endDraftSteps,
  }), [endDraftSteps, interactionRef, settleDraftStep]);

  // A tool, Lasso mode or photo change drops an unfinished polygon draft, so
  // Enter can never close it onto another photo.
  useEffect(() => {
    const live = interactionRef.current;
    if (live?.type === 'lasso' && live.mode === 'polygon') finishLassoTrace();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Only a document identity change should abandon the draft; adding the full document would clear it after every content revision.
  }, [activeTool, toolOptions.lassoMode, document?.id, finishLassoTrace, interactionRef]);

  const commitPolygonLasso = useCallback((points: readonly PointShape[]) => {
    const currentDocument = useEditorStore.getState().document;
    const combineMode = combineModeWithSelection(
      lassoGestureRef.current?.latchedMode ?? toolOptions.selectionMode,
      Boolean(currentDocument?.selection?.bounds),
    );
    finishLassoTrace();
    if (!currentDocument || points.length < 3) return;

    const selection = rasterizePolygon(points, {
      width: currentDocument.width,
      height: currentDocument.height,
      antialias: true,
    });
    if (selection.bounds) {
      applySelection(
        applyFeatherRadius(selection, toolOptions.featherRadius, true),
        combineMode,
        'Polygon lasso select',
      );
    } else if (combineMode === 'replace' && currentDocument.selection) {
      useEditorStore.getState().selectNone();
    }
  }, [applySelection, finishLassoTrace, toolOptions.featherRadius, toolOptions.selectionMode]);

  const commitMagneticLasso = useCallback((session: MagneticLassoInteraction) => {
    const currentDocument = useEditorStore.getState().document;
    const first = session.anchors[0];
    const last = session.anchors[session.anchors.length - 1];

    if (currentDocument && first && last) {
      const closing = magneticSegmentEndsClose(first, last)
        ? [last, first]
        : solveMagneticPathRef.current(last, first) ?? [last, first];
      const boundary = joinMagneticSegments([...session.segments, closing]);
      const points = decimatePath(boundary, DEFAULT_DECIMATION_TOLERANCE);

      if (points.length >= 3) {
        const selection = rasterizePolygon(points, {
          width: currentDocument.width,
          height: currentDocument.height,
          antialias: true,
        });
        const combineMode = combineModeWithSelection(
          lassoGestureRef.current?.latchedMode ?? toolOptions.selectionMode,
          Boolean(currentDocument.selection?.bounds),
        );
        if (selection.bounds) {
          applySelection(
            applyFeatherRadius(selection, toolOptions.featherRadius, true),
            combineMode,
            'Magnetic lasso select',
          );
        } else if (combineMode === 'replace' && currentDocument.selection) {
          useEditorStore.getState().selectNone();
        }
      }
    }

    finishLassoTrace();
    releaseMagneticSession();
  }, [applySelection, finishLassoTrace, releaseMagneticSession, toolOptions.featherRadius, toolOptions.selectionMode]);

  const onCanvasClick = (event: ReactMouseEvent<HTMLElement>) => {
    const press = lassoTracePressRef.current;
    const priorClick = lassoTraceClickRef.current;
    lassoTracePressRef.current = null;
    lassoTraceClickRef.current = null;
    if (!press || tabOperationBusyRef.current || event.button !== 0 || event.detail === 0) return;

    const live = useEditorStore.getState();
    if (live.document !== press.document) return;
    const polygon = press.mode === 'polygon';
    if (polygon ? live.activeTool !== 'lasso' || live.toolOptions.lassoMode !== 'polygon' : live.activeTool !== 'magneticLasso') return;

    const draft = interactionRef.current;
    const polygonDraft = polygon && draft?.type === 'lasso' && draft.mode === 'polygon' ? draft : null;
    const magneticDraft = !polygon && draft?.type === 'magneticLasso' ? draft : null;
    const vertices = polygonDraft?.points ?? magneticDraft?.anchors ?? null;

    // The native click carries the click count. Match it to the prior accepted
    // vertex so a click on chrome or outside the photo cannot finish a trace.
    if (event.detail === 2 && priorClick?.document === live.document && priorClick.mode === press.mode
      && priorClick.vertices === vertices) {
      if (polygonDraft) commitPolygonLasso(polygonDraft.points);
      if (magneticDraft) commitMagneticLasso(magneticDraft);
      return;
    }

    if (!vertices) {
      lassoGestureRef.current = beginLassoSelectionGesture(
        null, press.modifiers.shiftKey, press.modifiers.altKey, toolOptions.selectionMode,
        Boolean(live.document?.selection?.bounds),
      );
    }
    const point = press.point;
    if (polygon) {
      if (polygonDraft && polygonDraft.points.length >= 3 && lassoStartVertexClose(polygonDraft.points[0], point, viewport.zoom)) {
        commitPolygonLasso(polygonDraft.points);
        // A second click on the closing vertex must not start another trace.
        lassoTraceClickRef.current = { document: useEditorStore.getState().document, mode: press.mode, vertices: null };
        return;
      }
      const corner = polygonCorner(polygonDraft?.points ?? [], point, press.modifiers.shiftKey);
      const points = [...(polygonDraft?.points ?? []), corner];
      polygonPointerRef.current = point;
      setInteraction({ type: 'lasso', mode: 'polygon', points, preview: corner });
      lassoTraceClickRef.current = { document: live.document, mode: press.mode, vertices: points };
      return;
    }

    const anchor = {
      x: Math.min(press.document.width - 1, Math.max(0, point.x)),
      y: Math.min(press.document.height - 1, Math.max(0, point.y)),
    };
    if (magneticDraft && magneticDraft.anchors.length >= 2 && lassoStartVertexClose(magneticDraft.anchors[0], anchor, viewport.zoom)) {
      commitMagneticLasso(magneticDraft);
      // A second click on the closing anchor must not start another trace.
      lassoTraceClickRef.current = { document: useEditorStore.getState().document, mode: press.mode, vertices: null };
      return;
    }

    let segments: PointShape[][] = [];
    if (magneticDraft) {
      const last = magneticDraft.anchors[magneticDraft.anchors.length - 1];
      // Freeze the path shown in the preview when it matches the placed anchor.
      const previewed = magneticDraft.livePath;
      const previewMatches = !magneticDraft.livePathFallback
        && magneticSegmentEndsClose(previewed[0], last)
        && magneticSegmentEndsClose(previewed[previewed.length - 1], anchor);
      const segment = previewMatches
        ? previewed
        : last ? solveMagneticPath(last, anchor) ?? [last, anchor] : [anchor];
      segments = [...magneticDraft.segments, segment];
    } else {
      releaseMagneticSession();
    }

    magneticSchedulerRef.current?.clear();
    if (magneticSessionRef.current) {
      magneticSessionRef.current.solveToken += 1;
    }
    const anchors = [...(magneticDraft?.anchors ?? []), anchor];
    setInteraction({ type: 'magneticLasso', anchors, cursor: anchor, segments, livePath: [], livePathFallback: false });
    lassoTraceClickRef.current = { document: live.document, mode: press.mode, vertices: anchors };
  };

  // Fill takes the foreground swatch and stroke the background swatch, captured
  // once at creation; the layer owns its own colors from then on (Properties edits
  // them). The options bar says exactly this, so nothing here is a hidden rule.
  // The swatches are normalized to #rrggbb here, not trusted: the store validates
  // vector content all-or-nothing and SILENTLY no-ops on a color it cannot parse,
  // so an unparseable swatch would drop the whole gesture with no feedback.
  const vectorStyleFromToolOptions = useCallback((): { fill: VectorFill; stroke: VectorStroke } => ({
    fill: createVectorFill({
      color: normalizeVectorHexColor(foregroundColor, createVectorFill().color),
      enabled: toolOptions.vectorFillEnabled,
    }),
    stroke: createVectorStroke({
      color: normalizeVectorHexColor(backgroundColor, createVectorStroke().color),
      width: Math.max(0, toolOptions.vectorStrokeWidth),
      enabled: toolOptions.vectorStrokeEnabled,
    }),
  }), [backgroundColor, foregroundColor, toolOptions.vectorFillEnabled, toolOptions.vectorStrokeEnabled, toolOptions.vectorStrokeWidth]);

  const commitShapeLayer = useCallback((rect: RectShape) => {
    const style = vectorStyleFromToolOptions();

    // A click with no drag is not a shape; refuse rather than dropping an
    // invisible layer into the stack. A line only needs length, so a
    // horizontal or vertical one (a box with no area) still commits.
    if (!shapeDragHasExtent(toolOptions.shapeKind, rect)) {
      return;
    }

    // A line is exempt: it has no Fill or Stroke switch and always gets its stroke below.
    if (toolOptions.shapeKind !== 'line' && !style.fill.enabled && !style.stroke.enabled) {
      showToast('Turn on Fill or Stroke, then draw the shape again.', 'error');
      return;
    }

    // A line is an open subpath, so a fill alone paints nothing. Turn the stroke on
    // rather than committing an invisible layer; the guide chip already says the
    // stroke comes from the background swatch.
    const stroke = toolOptions.shapeKind === 'line' && !style.stroke.enabled
      ? { ...style.stroke, enabled: true, width: Math.max(1, style.stroke.width) }
      : style.stroke;

    useEditorStore.getState().addShapeLayer(
      toolOptions.shapeKind,
      { x: rect.x, y: rect.y, w: rect.w, h: rect.h },
      { sides: toolOptions.shapeSides, cornerRadius: toolOptions.shapeCornerRadius, fill: style.fill, stroke },
    );
  }, [showToast, toolOptions.shapeCornerRadius, toolOptions.shapeKind, toolOptions.shapeSides, vectorStyleFromToolOptions]);

  const commitPenPath = useCallback((session: PenInteraction) => {
    const path = penDraftToVectorPath(session.anchors, session.closed);

    if (!path) {
      setInteraction(null);
      return;
    }

    const style = vectorStyleFromToolOptions();

    // The options row's Fill and Stroke decide, open path or closed. Only a path that would
    // paint nothing gets a stroke instead: neither is on, or Fill alone meets a straight line.
    const rendersSomething = style.stroke.enabled || (penPathFillShows(path) && style.fill.enabled);
    const stroke = rendersSomething
      ? style.stroke
      : { ...style.stroke, enabled: true, width: Math.max(1, style.stroke.width) };

    useEditorStore.getState().addPathLayer(path, { fill: style.fill, stroke });
    setInteraction(null);
    if (!rendersSomething && style.fill.enabled) {
      showToast('A straight line has nothing to fill, so it got a stroke.', 'info');
    }
  }, [setInteraction, showToast, vectorStyleFromToolOptions]);

  // Abandons an unfinished path on a tool or document switch, exactly as the
  // magnetic-lasso effect above abandons an unfinished boundary.
  useEffect(() => {
    setInteraction((current) => (current?.type === 'pen' ? null : current));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Only a document identity change should abandon the draft; adding the full document would clear it after every content revision.
  }, [activeTool, document?.id, setInteraction]);

  useEffect(() => {
    if (activeTool === 'shape' && document) {
      return;
    }

    setInteraction((current) => (current?.type === 'shape' ? null : current));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Only a document identity change should abandon the draft; adding the full document would clear it after every content revision.
  }, [activeTool, document?.id, setInteraction]);

  useCropPutAway({ activeTool, containerRef, document, interactionRef, setInteraction });

  // A Text tool placement drag is dropped the same way, so its release cannot
  // open a text box under another tool or document.
  useEffect(() => {
    if (activeTool === 'text' && document) {
      return;
    }

    setInteraction((current) => (current?.type === 'text-placement' ? null : current));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Only a document identity change should abandon the draft; adding the full document would clear it after every content revision.
  }, [activeTool, document?.id, setInteraction]);

  // Direct Selection lifecycle. Switching tools or documents abandons an
  // unfinished drag and clears the anchor selection (the pen-draft precedent).
  useEffect(() => {
    if (activeTool === 'directSelect' && document) {
      return;
    }

    setInteraction((current) => (current?.type === 'vectorEdit' ? null : current));
    useEditorStore.getState().setVectorSelection(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Only a document identity change should abandon the draft; adding the full document would clear it after every content revision.
  }, [activeTool, document?.id, setInteraction]);

  // The selection's indices address one specific layer's content, so changing
  // the active layer clears it outright.
  const activeLayerIdForVectorSelection = document?.activeLayerId ?? null;
  useEffect(() => {
    useEditorStore.getState().setVectorSelection(null);
  }, [activeLayerIdForVectorSelection]);

  // Undo/redo (and Inspector edits) can restructure the content underneath a
  // still-plausible selection; reconcile the positional ref against the live
  // content on every document change rather than trusting it.
  useEffect(() => {
    const store = useEditorStore.getState();
    const ref = store.vectorSelection;

    if (!ref) {
      return;
    }

    const layer = activeLayerOf(document);
    store.setVectorSelection(layer?.vector ? reconcileAnchorRef(layer.vector, ref) : null);
  }, [document]);

  /**
   * The Color Picker's sample at a document point: the clamped sample box of
   * the merged composite or the active layer, as the click picks it. Null where
   * there is nothing to pick: off the pixels, or fully see-through ones.
   */
  const samplePickerColor = useCallback(
    (docPoint: LocalPoint, report?: ShowNotification): RgbaColor | null => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;

      if (!compositor || !currentDocument) {
        return null;
      }

      let color: RgbaColor | null = null;

      try {
        if (toolOptions.pickerSampleMerged) {
          // Read back only the clamped sample box. A full-composite readback
          // costs 256 MB at 8k² and hard-fails past ~11,585 px, for at most 25
          // texels; `captureCompositeRectSample` is texel-exact at this size
          // (25 <= its 65,536-pixel cap, so it never downscales).
          const sampleWindow = pickerSampleWindow(
            currentDocument.width,
            currentDocument.height,
            docPoint.x,
            docPoint.y,
            toolOptions.pickerSampleSize,
          );

          if (!sampleWindow) {
            return null;
          }

          color = samplePixels(
            compositor.captureCompositeRectSample(currentDocument, sampleWindow.rect),
            sampleWindow.x,
            sampleWindow.y,
            toolOptions.pickerSampleSize,
          );
        } else {
          // Reading pixels needs no unlocked layer, unlike `activeRasterLayer`.
          const layer = pickerSampleLayer(currentDocument);

          if (!layer) {
            report?.(PICKER_NO_PIXEL_LAYER, 'error');
            return null;
          }

          // Same bound as the merged branch above, in the layer's SOURCE space:
          // a scaled layer's source size is not its display size, and
          // `readTextureRegionSrgb` validates the rect against the texture's
          // own dimensions. `pickerSampleWindow` clamps exactly as
          // `samplePixels` does, so the averaged texel set — and the picked
          // colour — is identical to the full readback at every position.
          // Measured on a 4096x4096 layer in headless Chromium: 67,108,864
          // bytes and 83.5 ms for the whole layer, 100 bytes and 2.2 ms for
          // the rect. Above ~11,585 px square the full readback did not just
          // stall, it threw `MAX_RGBA8_BUFFER_BYTES`.
          const layerPoint = documentToSourcePoint(layer, docPoint);
          const source = layerSourceSize(layer);
          const sampleWindow = pickerSampleWindow(
            source.w,
            source.h,
            layerPoint.x,
            layerPoint.y,
            toolOptions.pickerSampleSize,
          );

          if (!sampleWindow) {
            // Off the layer (including `documentToSourcePoint`'s off-quad
            // sentinel). `samplePixels` returned null here too, so this stays a
            // silent no-pick rather than a toast.
            return null;
          }

          // `pickerSampleWindow` speaks `{width,height}`; the regional readback
          // speaks `{w,h}`. Build the rect explicitly.
          const region = compositor.readLayerRegionPixelsSrgb(layer, {
            x: sampleWindow.rect.x,
            y: sampleWindow.rect.y,
            w: sampleWindow.rect.width,
            h: sampleWindow.rect.height,
          });

          if (region) {
            color = samplePixels(region, sampleWindow.x, sampleWindow.y, toolOptions.pickerSampleSize);
          } else {
            // A transformed quadrilateral layer has no truthful source-space
            // rect, so the regional read refuses it by design; those still need
            // the full readback.
            const pixels = compositor.readLayerPixelsSrgb(layer);

            if (!pixels) {
              report?.(EDITOR_ERROR.sample, 'error');
              return null;
            }

            color = samplePixels(pixels, layerPoint.x, layerPoint.y, toolOptions.pickerSampleSize);
          }
        }
      } catch {
        report?.(EDITOR_ERROR.sample, 'error');
        return null;
      }

      return color && pickableColor(color);
    },
    [compositorRef, toolOptions.pickerSampleMerged, toolOptions.pickerSampleSize],
  );

  /** Where a pick at a document point reads, in the merged photo's pixels or the active layer's own; null off them. */
  const pickerSurfacePoint = useCallback((docPoint: LocalPoint): PickerSurfacePoint | null => {
    const currentDocument = useEditorStore.getState().document;
    if (!currentDocument) return null;
    let point = docPoint;
    let size = { w: currentDocument.width, h: currentDocument.height };
    if (!toolOptions.pickerSampleMerged) {
      // A quad layer has no source-space rectangle, so it gets no loupe.
      const layer = pickerSampleLayer(currentDocument);
      if (!layer || layer.quad) return null;
      point = documentToSourcePoint(layer, docPoint);
      size = layerSourceSize(layer);
    }
    const x = Math.floor(point.x), y = Math.floor(point.y);
    return x >= 0 && y >= 0 && x < size.w && y < size.h ? { x, y, width: size.w, height: size.h } : null;
  }, [toolOptions.pickerSampleMerged]);

  /**
   * The loupe's read of the pixels around a pick, through the fenced PBO
   * readbacks instead of a synchronous readPixels that drains the GPU on a
   * pointer move. Both region reads run the region-sample shader (texelFetch +
   * linear_to_srgb), the same conversion the click's read applies texel for
   * texel, so the loupe shows what a click picks; the click itself stays on
   * the synchronous read.
   */
  const readPickerPatch = useCallback(
    async (at: PickerSurfacePoint): Promise<PickerPatch | null> => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      const patch = pickerSampleWindow(at.width, at.height, at.x, at.y, PICKER_PATCH_SIZE);
      if (!compositor || !currentDocument || !patch) return null;
      const rect = { x: patch.rect.x, y: patch.rect.y, w: patch.rect.width, h: patch.rect.height };
      try {
        const layer = toolOptions.pickerSampleMerged ? null : pickerSampleLayer(currentDocument);
        const pixels = toolOptions.pickerSampleMerged
          ? await compositor.readCompositeRegionPixelsSrgbAsync(currentDocument, rect)
          : layer && await compositor.readLayerRegionPixelsSrgbAsync(layer, rect);
        return pixels ? pickerPatch(pixels, patch) : null;
      } catch {
        return null;
      }
    },
    [compositorRef, toolOptions.pickerSampleMerged],
  );

  const runPicker = useCallback(
    (docPoint: LocalPoint, background: boolean, report: ShowNotification | undefined = showToast): boolean => {
      const color = samplePickerColor(docPoint, report);

      if (!color) {
        return false;
      }

      const hex = rgbaToHex(color);

      if (background) {
        setBackgroundColor(hex);
      } else {
        setForegroundColor(hex);
      }

      recordPickedColor({
        hex,
        target: background ? 'background' : 'foreground',
        source: toolOptions.pickerSampleMerged ? 'merged' : 'layer',
        sampleSize: toolOptions.pickerSampleSize,
        x: Math.floor(docPoint.x),
        y: Math.floor(docPoint.y),
      });
      return true;
    },
    [recordPickedColor, samplePickerColor, setBackgroundColor, setForegroundColor, showToast, toolOptions.pickerSampleMerged, toolOptions.pickerSampleSize],
  );

  // The Color Picker's loupe: the pixels around the pointer, magnified, with
  // the colour a click would pick above the one it would replace. It follows
  // the pointer by transform only and redraws at most once a frame, from a
  // patch of pixels already read while the pointer stays inside it. A fenced
  // GPU readback starts when the pointer leaves the patch or settles on a new
  // pixel, never during a press or a pan. It reads the WebGL composite, so
  // neither it nor the overlay can sample itself.
  const pickerLoupeRef = useRef<HTMLDivElement | null>(null);
  // An Eyedropper press-and-drag: each redraw previews the colour without
  // touching Recent Colours; the release picks once, as a click does.
  const pickerDragRef = useRef<{ pointerId: number; background: boolean; original: string; lastDocPoint: LocalPoint | null; preview: (hex: string) => void } | null>(null);
  const pickerLoupePorts = { surface: pickerSurfacePoint, read: readPickerPatch, size: toolOptions.pickerSampleSize, ownTarget: activeTool === 'picker' ? toolOptions.pickerTarget : 'foreground' as const, flips: activeTool === 'picker' };
  const pickerLoupeRun = useRef({
    point: null as LocalPoint | null, docPoint: null as LocalPoint | null, frame: 0, timer: 0,
    sampledAt: -Infinity, sampledPixel: '', reading: 0, settled: false, ink: DEFAULT_CANVAS_INK,
    patch: null as { document: EditorDocument | null; read: typeof readPickerPatch; pixels: PickerPatch } | null,
    ports: pickerLoupePorts,
  });
  pickerLoupeRun.current.ports = pickerLoupePorts;
  const hidePickerLoupe = useCallback(() => {
    const run = pickerLoupeRun.current;
    if (run.frame) window.cancelAnimationFrame(run.frame);
    if (run.timer) window.clearTimeout(run.timer);
    run.frame = 0;
    run.timer = 0;
    run.point = null;
    run.docPoint = null;
    run.sampledAt = -Infinity;
    run.sampledPixel = '';
    run.settled = false;
    run.patch = null;
    // A read still in flight belongs to the hidden loupe; its result is dropped.
    run.reading = 0;
    hidePointerReadout(pickerLoupeRef.current);
  }, []);
  const showPickerLoupe = useCallback((loupe: HTMLElement, patch: PickerPatch, at: PickerSurfacePoint) => {
    const run = pickerLoupeRun.current;
    if (!run.point) return;
    const sampled = samplePatch(patch, at, run.ports.size);
    if (!sampled) return;
    const color = pickableColor(sampled);
    const hex = color ? rgbaToHex(color) : null;
    const drag = pickerDragRef.current;
    const swatches = useEditorStore.getState();
    if (drag && hex) {
      if ((drag.background ? swatches.backgroundColor : swatches.foregroundColor) !== hex) drag.preview(hex);
      drag.lastDocPoint = run.docPoint;
    }
    const background = (run.ports.ownTarget === 'background') !== (run.ports.flips && modifierKeysRef.current.altKey);
    const before = drag ? drag.original : background ? paintBackgroundColor(swatches) : paintForegroundColor(swatches);
    const part = (name: string) => loupe.querySelector<HTMLElement>(`[data-picker-loupe-${name}]`);
    const swatch = part('swatch'), beforeSwatch = part('before'), label = part('hex'), rgb = part('rgb');
    if (swatch) swatch.style.backgroundColor = hex ?? before;
    if (beforeSwatch) beforeSwatch.style.backgroundColor = before;
    const text = hex?.toUpperCase() ?? TRANSPARENT_PICK;
    if (label && label.textContent !== text) label.textContent = text;
    if (rgb) rgb.textContent = hex ? rgbReadout(hex) : '';
    loupe.dataset.pickerLoupe = hex ?? '';
    const grid = part('grid');
    if (grid instanceof HTMLCanvasElement) paintPickerLoupe(grid, patch, at, run.ports.size, run.ink);
    placeBesidePointer(loupe, run.point);
  }, []);
  const drawPickerLoupe = useCallback(function drawFrame() {
    const run = pickerLoupeRun.current;
    run.frame = 0;
    const loupe = pickerLoupeRef.current;
    if (!loupe || !run.point || !run.docPoint) return;
    const at = run.ports.surface(run.docPoint);
    if (!at) {
      hidePointerReadout(loupe);
      return;
    }
    const document = useEditorStore.getState().document;
    const { read } = run.ports;
    const patch = run.patch?.document === document && run.patch.read === read && patchCovers(run.patch.pixels, at) ? run.patch.pixels : null;
    if (patch) showPickerLoupe(loupe, patch, at);
    if (run.reading) return;
    const pixel = at.x + ',' + at.y;
    const now = performance.now();
    const wanted = patch ? run.settled && pixel !== run.sampledPixel : run.settled || now - run.sampledAt >= PICKER_LOUPE_MOVING_MS;
    run.settled = false;
    if (!wanted) return;
    run.sampledAt = now;
    run.sampledPixel = pixel;
    run.reading = now;
    if (loupe.hidden) run.ink = readCanvasInk();
    void read(at).then((pixels) => {
      if (run.reading !== now) return;
      run.reading = 0;
      run.patch = pixels && { document, read, pixels };
      const live = run.docPoint && run.ports.surface(run.docPoint);
      if (!live || !pixels) {
        hidePointerReadout(loupe);
        return;
      }
      if (run.ports.read === read && useEditorStore.getState().document === document && patchCovers(pixels, live)) {
        showPickerLoupe(loupe, pixels, live);
      } else if (!run.timer && !run.frame) {
        // The pointer or the document moved on while the GPU worked and then
        // rested; a pending settle timer would have read again by itself.
        run.settled = true;
        run.frame = window.requestAnimationFrame(drawFrame);
      }
    });
  }, [showPickerLoupe]);
  const trackPickerLoupe = useCallback((point: LocalPoint, docPoint: LocalPoint) => {
    const run = pickerLoupeRun.current;
    run.point = point;
    run.docPoint = docPoint;
    const loupe = pickerLoupeRef.current;
    if (loupe && !loupe.hidden) placeBesidePointer(loupe, point);
    if (!run.frame) run.frame = window.requestAnimationFrame(drawPickerLoupe);
    if (run.timer) window.clearTimeout(run.timer);
    run.timer = window.setTimeout(() => {
      run.timer = 0;
      run.settled = true;
      if (!run.frame) run.frame = window.requestAnimationFrame(drawPickerLoupe);
    }, PICKER_LOUPE_SETTLE_MS);
  }, [drawPickerLoupe]);
  brushRingHiddenRef.current = isPanning || spacePanning || (altEyedropperActive && strokeRef.current === null);
  // Alt, an option, an edit or a zoom changes what a resting pointer would pick.
  useEffect(() => {
    const run = pickerLoupeRun.current;
    if (run.point) trackPickerLoupe(run.point, screenToDocument(run.point));
  }, [backgroundColor, document, foregroundColor, modifierKeys.altKey, pickerSurfacePoint, readPickerPatch, screenToDocument, toolOptions.pickerSampleSize, toolOptions.pickerTarget, trackPickerLoupe]);
  const startPickerDrag = (event: PointerEvent<HTMLElement>, point: LocalPoint, docPoint: LocalPoint, background: boolean) => {
    const swatches = useEditorStore.getState();
    const setColor = background ? setBackgroundColor : setForegroundColor;
    // On a mask the swatch shows black or white, not the plain colour, so
    // a cancel puts back the one shown.
    const original = background ? paintBackgroundColor(swatches) : paintForegroundColor(swatches);
    const color = samplePickerColor(docPoint, showToast);
    if (color) setColor(rgbaToHex(color), false);
    pickerDragRef.current = {
      pointerId: event.pointerId,
      background,
      original,
      lastDocPoint: color ? docPoint : null,
      preview: (hex) => setColor(hex, false),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    trackPickerLoupe(point, docPoint);
    event.preventDefault();
  };
  useEffect(() => {
    if (activeTool === 'picker' || pickerDragRef.current) return;
    if (!altEyedropperActive || brushHudRef.current?.adjusting || spacePanning || pressBlock !== null || strokeRef.current !== null || interactionRef.current !== null) {
      hidePickerLoupe();
      return;
    }
    const point = brushCursorRef.current;
    if (point && document) trackPickerLoupe(point, screenToDocument(point));
  }, [activeTool, altEyedropperActive, brushCursorRef, brushHudRef, document, hidePickerLoupe, interactionRef, pressBlock, screenToDocument, spacePanning, strokeRef, trackPickerLoupe]);
  useEffect(() => hidePickerLoupe, [hidePickerLoupe]);

  const gradientEdit = useGradientEdit({
    activeTool,
    applyImage,
    backgroundColor,
    blocked: pressBlock !== null,
    commitCompletedResourceCommand,
    copyTarget,
    dirtyRef,
    discardUnchanged: discardUnchangedFullDrawable,
    document,
    foregroundColor,
    getDrawableTarget,
    restoreTarget,
    showToast,
    toolOptions,
  });
  const {
    cancelPreview: cancelGradientPreview,
    commitLine: commitGradient,
    controls: gradientControls,
    livePointerId: gradientLivePointerId,
    previewLine: previewGradient,
    rollBack: rollBackGradient,
  } = gradientEdit;

  const commitCrop = useCallback(
    (rect: RectShape, options?: { angle?: number; constrain?: boolean }) => {
      const currentDocument = useEditorStore.getState().document;

      if (!currentDocument) {
        return;
      }

      const angle = options?.angle ?? 0;
      if (!rectHasArea(rect)) return;
      const crop = cropOutputRect(rect, currentDocument, angle, options?.constrain !== false);
      const operation: DocumentGeometryOperation = { kind: 'crop', x: crop.x, y: crop.y, width: crop.w, height: crop.h, ...(angle ? { angle } : {}) };
      // The shared executor rejects while a source document edit is active.
      // Retire this crop interaction before entering its synchronous preflight.
      interactionRef.current = null;
      setInteraction(null);
      executeManualDocumentGeometry(operation);
    },
    [executeManualDocumentGeometry, interactionRef, setInteraction],
  );
  commitCropRef.current = commitCrop;

  const commitCropPreview = useCallback(
    () => cropPreviewCompletionRef?.current?.apply() ?? false,
    [cropPreviewCompletionRef],
  );

  const commitTransform = useCallback(
    (rect: RectShape) => {
      const currentDocument = useEditorStore.getState().document;
      const layer = activeRasterLayer(currentDocument);

      if (!currentDocument || !layer || !rectHasArea(rect)) {
        return;
      }

      const nextX = Math.round(rect.x);
      const nextY = Math.round(rect.y);
      const nextWidth = Math.max(1, Math.round(rect.w));
      const nextHeight = Math.max(1, Math.round(rect.h));

      const frame = layerRect(layer);
      if (nextX === frame.x && nextY === frame.y && nextWidth === frame.w && nextHeight === frame.h) {
        setInteraction(null);
        return;
      }

      const after = updateLayer(currentDocument, layer.id, (current) => layerWithContentFrame(current, {
        offset: { x: nextX, y: nextY },
        size: { w: nextWidth, h: nextHeight },
      }));
      commitDocumentChange('Free transform', currentDocument, after);
      setInteraction(null);
    },
    [activeRasterLayer, commitDocumentChange, setInteraction],
  );

  /**
   * Quad drags retain the source pixels (ADR 0012). Corners scale unless
   * distortion is explicit; edges stretch one axis and body drags translate.
   * Returns null when the candidate is degenerate, so the caller keeps the last
   * valid quad instead of committing something the compositor cannot render.
   */
  const nextTransformCorners = useCallback(
    (draft: TransformInteraction, docPoint: LocalPoint, shiftKey: boolean, altKey: boolean): TransformCorners | null => {
      const startCorners = draft.startCorners;

      if (!startCorners) {
        return null;
      }

      const dx = docPoint.x - draft.start.x;
      const dy = docPoint.y - draft.start.y;
      const index = draft.handleIndex ?? 0;
      let candidate: TransformCorners;

      if (draft.set && draft.mode === 'quad-move') {
        // Whole pixels, so nothing in the set is redrawn between them by a plain move.
        candidate = cornersTranslated(startCorners, Math.round(dx), Math.round(dy));
        return candidate;
      }

      if (draft.mode === 'corner' && draft.distort) {
        candidate = cornersWithMovedCorner(startCorners, index, { x: startCorners[index]!.x + dx, y: startCorners[index]!.y + dy });
      } else if (draft.mode === 'corner' || draft.mode === 'edge') {
        candidate = cornersScaledFromHandle(startCorners, draft.mode, index, dx, dy, Boolean(draft.lockAspect) !== shiftKey, altKey);
      } else if (draft.mode === 'rotate') {
        // The quad is authoritative, so rotation spins its four corners
        // about their centroid. Shift snaps the drag delta, not an absolute angle.
        const center = quadCentroid(startCorners);
        const startAngle = Math.atan2(draft.start.y - center.y, draft.start.x - center.x);
        const currentAngle = Math.atan2(docPoint.y - center.y, docPoint.x - center.x);
        candidate = cornersRotated(startCorners, center, snappedRotation(currentAngle - startAngle, shiftKey));
      } else {
        candidate = cornersTranslated(startCorners, dx, dy);
      }

      if (!isRenderableQuad(candidate)) return null;
      if (draft.set) {
        const map = mapBetweenFrames(startCorners, candidate);
        return map && mappedLayerSet(draft.set.target, map) ? candidate : null;
      }
      // The handles sit on the artwork; the layer's own frame reaches further and must stay drawable too.
      const layer = findLayerById(draft.before.layers, draft.layerId);
      return !layer || draft.mode === 'quad-move' || layerWithContentCorners(layer, candidate) ? candidate : null;
    },
    [],
  );

  const quadPreviewDocument = useCallback(
    (draft: TransformInteraction, corners: TransformCorners) => updateLayer(
      draft.before,
      draft.layerId,
      (layer) => {
        const start = draft.startCorners!;
        const delta = quadRotationDelta(start, corners);
        const maskProperties = draft.mode === 'quad-move' && layer.hasMask && layer.maskLinked === false
          ? {
              ...layer.maskProperties,
              offset: {
                x: (layer.maskProperties?.offset?.x ?? 0) - (corners[0].x - start[0].x),
                y: (layer.maskProperties?.offset?.y ?? 0) - (corners[0].y - start[0].y),
              },
            }
          : layer.maskProperties;
        return {
          ...layer,
          // A body drag shifts the layer's own corners exactly; every other drag carries them along with the artwork's.
          quad: draft.mode === 'quad-move' && layerContentSourceBox(layer)
            ? { corners: cornersTranslated(transformCorners(layer), corners[0].x - start[0].x, corners[0].y - start[0].y) }
            : layerWithContentCorners(layer, corners)?.quad ?? { corners },
          rotation: draft.mode === 'rotate' ? draft.startRotation + delta : layer.rotation,
          ...(maskProperties !== layer.maskProperties ? { maskProperties } : {}),
        };
      },
    ),
    [],
  );

  /**
   * Claims the exact preview object published by this drag, then republishes
   * its drag-start document as the predecessor for one History commit.
   *
   * Identity is load-bearing here. Preview builders increment `revision`, so
   * revision equality cannot distinguish a legitimate preview from another
   * same-document mutation. Document id alone is too weak: it would let a
   * History or automation edit made during the drag be overwritten. The
   * lineage established by `publishOwnedDragPreview` proves both ownership
   * and ordering: the live object must be the exact last preview this gesture
   * published. Otherwise the other mutation wins and the drag is abandoned.
   */
  const claimDragPreviewForCommit = useCallback((before: EditorDocument): EditorDocument | null => {
    // Pointer-up flushes first, but Enter can finish a gesture while its last
    // pointer frame is still queued. Settle that frame here too so the claimed
    // object, rather than a React render closure, is always terminal truth.
    flushPreviewDocument();
    const live = useEditorStore.getState().document;
    const lineage = dragPreviewLineageRef.current;
    dragPreviewLineageRef.current = null;

    if (!live || lineage?.before !== before || lineage.current !== live) {
      return null;
    }

    previewDocument(before);
    return live;
  }, [flushPreviewDocument, previewDocument]);

  /** Restore a cancelled/unchanged drag only while it still owns live state. */
  const restoreDragStartDocument = useCallback((before: EditorDocument): boolean => {
    cancelPreviewFrame();
    pendingPreviewRef.current = null;
    // The canvas-only preview goes too: the store may still hold `before`
    // itself, and the render loop would keep drawing the abandoned drag.
    dragPreviewDocumentRef.current = null;
    dirtyRef.current = true;
    const live = useEditorStore.getState().document;
    const lineage = dragPreviewLineageRef.current;
    dragPreviewLineageRef.current = null;

    if (live === before) {
      return true;
    }
    if (!live || lineage?.before !== before || lineage.current !== live) {
      return false;
    }

    previewDocument(before);
    return true;
  }, [cancelPreviewFrame, dirtyRef, dragPreviewDocumentRef, previewDocument]);

  const commitQuadTransform = useCallback(
    (draft: TransformInteraction) => {
      const label = draft.mode === 'corner' && draft.distort ? 'Perspective transform' : 'Free transform';
      const after = claimDragPreviewForCommit(draft.before);
      const beforeLayer = findLayerById(draft.before.layers, draft.layerId) ?? null;
      const afterLayer = findLayerById(after?.layers, draft.layerId) ?? null;
      const unchanged = !beforeLayer || !afterLayer || transformCorners(afterLayer).every(
        (corner, index) => {
          const startCorner = transformCorners(beforeLayer)[index];
          return corner.x === startCorner.x && corner.y === startCorner.y;
        },
      );

      // Pointermove state is a presentation aid and React may batch it past
      // pointerup. The exact preview object claimed above is the authoritative
      // final geometry. A failed claim means another mutation won the race;
      // leave that state untouched rather than restoring the drag start.
      if (after && !unchanged) {
        const uniformTextScale = draft.mode === 'corner' && !draft.distort && beforeLayer && afterLayer
          ? detectUniformTextCornerScale(beforeLayer, transformCorners(beforeLayer), transformCorners(afterLayer))
          : null;
        if (!uniformTextScale || !useEditorStore.getState().scaleTextLayerUniformly(
          draft.layerId,
          uniformTextScale.scale,
          uniformTextScale.nextOffset,
          draft.before,
        )) {
          commitDocumentChange(label, draft.before, after);
        }
      }
      setInteraction(null);
    },
    [claimDragPreviewForCommit, commitDocumentChange, setInteraction],
  );

  /** The frame the last move of a set drag previewed; React may batch the interaction state past the release. */
  const layerSetCornersRef = useRef<TransformCorners | null>(null);

  const commitSetTransform = useCallback(
    (draft: TransformInteraction) => {
      const corners = layerSetCornersRef.current;
      layerSetCornersRef.current = null;
      const claimed = claimDragPreviewForCommit(draft.before);
      const map = claimed && corners && draft.startCorners ? mapBetweenFrames(draft.startCorners, corners) : null;
      if (map) commitLayerSetMap('Free transform', map);
      setInteraction(null);
    },
    [claimDragPreviewForCommit, setInteraction],
  );

  const commitRotation = useCallback(
    (draft: TransformInteraction) => {
      const after = claimDragPreviewForCommit(draft.before);
      const beforeLayer = findLayerById(draft.before.layers, draft.layerId) ?? null;
      const afterLayer = findLayerById(after?.layers, draft.layerId) ?? null;

      if (after && beforeLayer && afterLayer && Math.abs(afterLayer.rotation - beforeLayer.rotation) >= 1e-6) {
        commitDocumentChange('Free transform', draft.before, after);
      }
      setInteraction(null);
    },
    [claimDragPreviewForCommit, commitDocumentChange, setInteraction],
  );

  /**
   * Finish a Free Transform, whatever kind it is.
   *
   * Enter was the only route in, and a tablet has no Enter. The three commits
   * are private to this hook and the choice between them is not a detail a
   * caller should re-derive — a strip that picked `commitTransform` for a quad
   * drag would bake the wrong geometry — so the fork lives here and both the
   * key handler and the on-canvas strip call the same function.
   */
  const commitActiveTransform = useCallback(
    (draft: TransformInteraction) => {
      if (draft.set) {
        commitSetTransform(draft);
      } else if (draft.startCorners) {
        commitQuadTransform(draft);
      } else if (draft.mode === 'rotate') {
        commitRotation(draft);
      } else if (draft.pendingPressClient) {
        // A box press that never moved is a click: its rect is the layer's own
        // box, and committing it would round a fractional offset or size into
        // a stray undoable edit.
        setInteraction(null);
      } else {
        commitTransform(draft.rect);
      }
    },
    [commitQuadTransform, commitRotation, commitSetTransform, commitTransform, setInteraction],
  );

  /** Abandon a Free Transform. Escape was likewise the only route out. */
  const cancelActiveTransform = useCallback(
    (draft: TransformInteraction) => {
      if (draft.mode !== 'scale') {
        // Rotate and every quad drag preview live, so cancelling must replay the
        // pre-drag document; a box-scale drag never published a preview.
        restoreDragStartDocument(draft.before);
      }

      interactionRef.current = null;
      setInteraction(null);
    },
    [interactionRef, restoreDragStartDocument, setInteraction],
  );

  const startGuideDrag = (
    pointerId: number,
    orientation: GuideOrientation,
    point: LocalPoint,
    guideId: string | null,
  ) => {
    const origin = guideCoordinate(point, orientation);
    const position = document?.guides.find((guide) => guide.id === guideId)?.position ?? origin;
    const draft: GuideDragSession = {
      guideId,
      orientation,
      pointerId,
      point,
      position,
      grab: position - origin,
      origin,
      moved: false,
      discard: guideId === null,
      targets: document && snapToGuides ? documentGuideSnapTargets(document, orientation) : [],
      snap: null,
    };
    guideSnapMarksRef.current = null;
    setRulerHover(null);
    guideDragRef.current = draft;
    setGuideDraft(draft);
    setSelectedGuideId(guideId);
  };

  const retireGradientGesture = useCallback((pointerId?: number, keepPreview = false): boolean => {
    const live = interactionRef.current;
    if (live?.type !== 'gradient' || (pointerId !== undefined && live.pointerId !== pointerId)) return false;
    if (!keepPreview) cancelGradientPreview(live.pointerId);
    interactionRef.current = null;
    setInteraction(null);
    const container = containerRef.current;
    if (container?.hasPointerCapture(live.pointerId)) container.releasePointerCapture(live.pointerId);
    return true;
  }, [cancelGradientPreview, containerRef, interactionRef, setInteraction]);

  useEffect(() => {
    const live = interactionRef.current;
    if (live?.type === 'gradient' && (activeTool !== 'gradient' || live.expectedDocument !== document)) {
      retireGradientGesture(live.pointerId);
    }
  }, [activeTool, document, interactionRef, retireGradientGesture]);

  const cancelPaintGesture = useCallback((pointerId?: number): boolean => {
    if (retireGradientGesture(pointerId)) return true;
    const stroke = strokeRef.current;
    if (!stroke?.straightPaintPointer || (pointerId !== undefined && stroke.pointerId !== pointerId)) return false;
    straightPaintGesture?.retire();
    const bridge = useEditorStore.getState().resourceBridge;
    if (stroke.targetKind === 'mask') bridge?.restoreMask(stroke.backupId, stroke.layerId);
    else bridge?.restoreLayer(stroke.backupId, stroke.layerId);
    bridge?.disposeBackup(stroke.backupId);
    strokeRef.current = null;
    dirtyRef.current = true;
    const container = containerRef.current;
    if (container?.hasPointerCapture(stroke.pointerId)) container.releasePointerCapture(stroke.pointerId);
    return true;
  }, [containerRef, dirtyRef, retireGradientGesture, straightPaintGesture, strokeRef]);

  // A stroke whose pointer is still down. A released heal still waiting on its
  // dabs already owns its History entry, so it is not live.
  const liveStrokePointerId = useCallback((): number | null => {
    const heal = healStrokeRef.current;
    const live = strokeRef.current ?? (heal && !heal.retirePending ? heal : null) ?? cloneRef.current
      ?? convolveRef.current ?? smudgeRef.current ?? liquifyRef.current ?? quickMaskStrokeRef.current;
    return live?.pointerId ?? quickSelect.pointerId() ?? gradientLivePointerId();
  }, [cloneRef, convolveRef, gradientLivePointerId, healStrokeRef, liquifyRef, quickMaskStrokeRef, quickSelect, smudgeRef, strokeRef]);

  // Escape rolls the live stroke back exactly as a pointercancel would.
  const cancelLiveStroke = useCallback((keepPointerCapture = false): boolean => {
    const pointerId = liveStrokePointerId();
    if (pointerId === null) return false;
    straightPaintGesture?.retire();
    if (quickSelect.pointerId() === pointerId) quickSelect.cancel();
    if (healStrokeRef.current?.pointerId === pointerId) cancelHealStroke();
    const bridge = useEditorStore.getState().resourceBridge;
    const stroke = strokeRef.current;
    if (stroke?.pointerId === pointerId) {
      if (stroke.targetKind === 'mask') bridge?.restoreMask(stroke.backupId, stroke.layerId);
      else bridge?.restoreLayer(stroke.backupId, stroke.layerId);
      bridge?.disposeBackup(stroke.backupId);
      strokeRef.current = null;
    }
    for (const ref of [cloneRef, convolveRef, smudgeRef] as const) {
      const session = ref.current;
      if (session?.pointerId !== pointerId) continue;
      bridge?.restoreLayer(session.backupId, session.layerId);
      session.sourceSnapshot?.dispose();
      bridge?.disposeBackup(session.backupId);
      ref.current = null;
    }
    const liquify = liquifyRef.current;
    if (liquify?.pointerId === pointerId) {
      bridge?.restoreLayer(liquify.backupId, liquify.layerId);
      bridge?.disposeBackup(liquify.backupId);
      liquifyRef.current = null;
    }
    finishQuickMaskPaint(pointerId, true);
    // A new gradient's line goes with its pixels; a handle drag puts the line back.
    if (rollBackGradient(pointerId) && interactionRef.current?.type === 'gradient') {
      interactionRef.current = null;
      setInteraction(null);
    }
    dirtyRef.current = true;
    const container = containerRef.current;
    if (!keepPointerCapture && container?.hasPointerCapture(pointerId)) container.releasePointerCapture(pointerId);
    return true;
  }, [cancelHealStroke, cloneRef, containerRef, convolveRef, dirtyRef, finishQuickMaskPaint, healStrokeRef, interactionRef, liquifyRef, liveStrokePointerId, quickSelect, rollBackGradient, setInteraction, smudgeRef, straightPaintGesture, strokeRef]);

  // The store rolls a live stroke back before History moves or a command runs under it. A release is
  // exempt: its finish* calls commit the stroke themselves while the session ref is still set, and a
  // roll-back there would discard the pixels being committed.
  const releasingStrokeRef = useRef(false);
  // The pointer of a stroke the store rolled back is still down. Remembering its layer lets the next
  // move or the release still explain a layer that was hidden under the stroke.
  const rolledBackStrokeRef = useRef<{ readonly pointerId: number; readonly layerId: string } | null>(null);
  // Read through a ref: a host that passes a new showToast each render must not re-register, or a
  // canvas that is going away could take the registration back from the one on screen.
  const strokeNoticeRef = useRef(showToast);
  strokeNoticeRef.current = showToast;
  useEffect(() => registerLiveRasterGesture((cause) => {
    if (releasingStrokeRef.current) return;
    const stroke = strokeRef.current ?? healStrokeRef.current ?? cloneRef.current
      ?? convolveRef.current ?? smudgeRef.current ?? liquifyRef.current;
    // Capture stays with the canvas so the release still arrives and ends the gesture here.
    if (!cancelLiveStroke(true)) return;
    if (stroke) rolledBackStrokeRef.current = { pointerId: stroke.pointerId, layerId: stroke.layerId };
    // Said only when the person's own command did not end the stroke; theirs needs no explaining.
    if (cause === 'arrival') strokeNoticeRef.current(EDITOR_ERROR.strokeCancelledByArrival, 'info');
  }, () => !releasingStrokeRef.current && liveStrokePointerId() !== null), [cancelLiveStroke, cloneRef, convolveRef, healStrokeRef, liquifyRef, liveStrokePointerId, smudgeRef, strokeRef]);

  const cancelActiveMutationForTouchGesture = () => {
    quickSelect.cancel();
    if (pickerDragRef.current?.lastDocPoint) pickerDragRef.current.preview(pickerDragRef.current.original);
    pickerDragRef.current = null;
    straightPaintGesture?.retire();
    cancelHealStroke();
    zoomRegionGesture?.cancel();
    const bridge = useEditorStore.getState().resourceBridge;
    const stroke = strokeRef.current;
    const clone = cloneRef.current;
    const convolve = convolveRef.current;
    const smudge = smudgeRef.current;
    const liquify = liquifyRef.current;
    const move = moveRef.current;

    if (stroke) {
      if (stroke.targetKind === 'mask') {
        bridge?.restoreMask(stroke.backupId, stroke.layerId);
      } else {
        bridge?.restoreLayer(stroke.backupId, stroke.layerId);
      }
      bridge?.disposeBackup(stroke.backupId);
      strokeRef.current = null;
    }

    if (clone) {
      bridge?.restoreLayer(clone.backupId, clone.layerId);
      clone.sourceSnapshot?.dispose();
      bridge?.disposeBackup(clone.backupId);
      cloneRef.current = null;
    }

    if (convolve) {
      bridge?.restoreLayer(convolve.backupId, convolve.layerId);
      convolve.sourceSnapshot?.dispose();
      bridge?.disposeBackup(convolve.backupId);
      convolveRef.current = null;
    }

    if (smudge) {
      bridge?.restoreLayer(smudge.backupId, smudge.layerId);
      smudge.sourceSnapshot?.dispose();
      bridge?.disposeBackup(smudge.backupId);
      smudgeRef.current = null;
    }

    if (liquify) {
      bridge?.restoreLayer(liquify.backupId, liquify.layerId);
      bridge?.disposeBackup(liquify.backupId);
      liquifyRef.current = null;
    }

    if (move) {
      restoreDragStartDocument(move.before);
      moveRef.current = null;
    }

    if (interaction?.type === 'transform') {
      restoreDragStartDocument(interaction.before);
    }

    rollBackGradient();
    guideDragRef.current = null;
    setGuideDraft(null);
    setInteraction(null);
    panRef.current = null;
    setIsPanning(false);
    dirtyRef.current = true;
  };

  /**
   * The raster gesture that owns the drawable until its pointer settles it.
   *
   * Every one of these sessions has already written pixels into its drawable and
   * holds a GPU backup that only its own pointer's up/cancel can settle —
   * `matchesIdentity` keys on `pointerId`, so a session begun by one pointer can
   * never be continued, committed, or rolled back by another. A second press that
   * started a second session would therefore strand the first one's pixels past
   * Undo and leak its backup, which is why `onPointerDown` refuses it outright.
   */
  const activeDrawableStroke = () => (
    strokeRef.current ?? healStrokeRef.current ?? cloneRef.current
    ?? convolveRef.current ?? smudgeRef.current ?? liquifyRef.current
  );
  const drawableStrokeIsHidden = (pointerId: number): boolean => {
    const stroke = activeDrawableStroke() ?? rolledBackStrokeRef.current;
    if (!stroke || stroke.pointerId !== pointerId) return false;
    const live = useEditorStore.getState().document;
    return live === document && stroke.layerId === document?.activeLayerId
      ? activeDrawableHidden
      : documentDrawableIsHidden(live, stroke.layerId);
  };

  const onCanvasContextMenu = (event: ReactMouseEvent<HTMLElement>) => {
    if (brushAdjust.takeContextMenu()) {
      event.preventDefault();
      return;
    }
    if (!document) {
      return;
    }

    const point = getLocalPoint(event.clientX, event.clientY);
    const docPoint = screenToDocument(point);

    if (docPoint.x < 0 || docPoint.y < 0 || docPoint.x >= document.width || docPoint.y >= document.height) {
      return;
    }

    const layerIds = layersAtDocumentPoint(document, docPoint).map((layer) => layer.id);

    if (layerIds.length === 0) {
      return;
    }

    event.preventDefault();
    const blocked = fullResolutionBlockReason(document.id);
    if (blocked) {
      showToast(blocked, 'info');
      return;
    }
    if (inlineTextEdit && inlineTextSettlementRequiresRetry(commitInlineTextEdit())) {
      return;
    }
    const picker = { x: point.x, y: point.y, layerIds };
    const area = { documentId: document.id, x: docPoint.x, y: docPoint.y };
    // Ask, while open, marks what is under the pointer and shows that mark's menu instead.
    if (announceAskArea({ ...area, layerIds, pickLayer: () => setLayerPicker(picker) })) {
      return;
    }
    setLayerPicker({ ...picker, point: area });
  };

  const onCanvasDoubleClick = (event: ReactMouseEvent<HTMLElement>) => {
    if (activeTool === 'crop' && interactionRef.current?.type === 'crop') {
      if (event.target instanceof Element && event.target.closest('[data-crop-preview]')) return;
      event.preventDefault();
      const crop = interactionRef.current;
      if (!document || crop.drawHorizon) return;
      // Inside the box only: beside it, or on a line being traced, a double-click means something else.
      const cropRect = cropOutputRect(crop.rect, document, crop.angle ?? 0, crop.constrain !== false);
      if (hitCropTarget(cropRect, screenToDocument(getLocalPoint(event.clientX, event.clientY)), viewport.zoom)) commitCropPreview();
      return;
    }
    if (!document || (activeTool !== 'move' && activeTool !== 'text')) {
      return;
    }

    if (inlineTextEdit && inlineTextSettlementRequiresRetry(commitInlineTextEdit())) {
      event.preventDefault();
      return;
    }

    const point = getLocalPoint(event.clientX, event.clientY);
    const docPoint = screenToDocument(point);
    // The same guide a Move press here would have caught.
    const guide = activeTool === 'move' && showGuides && !(showRulers && pointIsOnRulers(point))
      && docPoint.x >= 0 && docPoint.y >= 0 && docPoint.x <= document.width && docPoint.y <= document.height
      ? nearestGuideAtPoint(document.guides, docPoint, viewport.zoom)
      : null;
    if (guide && requestGuideEdit(guide.id)) {
      event.preventDefault();
      return;
    }
    const layer = textLayerAtDocumentPoint(document, docPoint);

    if (layer && beginInlineTextEdit(layer)) {
      moveRef.current = null;
      publishPreviewDocument(document);
      event.preventDefault();
      return;
    }

    if (layer) {
      return;
    }

    // Double-clicking text is how the editor is opened, so a double-click that
    // opens nothing because the layer is locked must say so rather than read as
    // a dead canvas.
    const lockedTextLayer = lockedTextLayerAtDocumentPoint(document, docPoint);

    if (lockedTextLayer) {
      refuseLockedTextGesture(lockedTextLayer);
    }
  };

  /**
   * Canvas presses cancel pointer-down's default, and that also cancels the
   * browser's own focus move. A press a tool accepts takes keyboard focus here
   * instead. Without it, Cmd+Z, Cmd+D, the arrow nudge and Crop's Enter stay
   * with the last focused control (Ask's prompt, a number field, the tool rail),
   * and the keymap rightly leaves a text field's keys alone. Leaving a field
   * can commit it on blur, so the result says whether the press still matches
   * live state: the document it edits, the viewport that mapped its point (a
   * zoom field applies its draft on blur), and the tool options it reads.
   * `target` is a guide's own strip; every other press focuses the canvas.
   */
  const claimCanvasKeyboard = (event: PointerEvent<HTMLElement>, target: HTMLElement = event.currentTarget): boolean => {
    const planned = useEditorStore.getState();
    if (target === event.currentTarget) target.focus(CANVAS_PRESS_FOCUS);
    else target.focus();
    const live = useEditorStore.getState();
    return live.document === planned.document && live.viewport === planned.viewport
      && live.toolOptions === planned.toolOptions;
  };

  const startRectPointer = (
    event: PointerEvent<HTMLElement>,
    next: Extract<CanvasInteraction, { type: 'marquee' | 'crop' }>,
  ): boolean => {
    event.preventDefault();
    // Crop handle presses arrive here before the shared claim in onPointerDown.
    if (!claimCanvasKeyboard(event)) return false;
    if (next.type === 'crop' && useEditorStore.getState().document !== document) return false;
    setInteraction(next);
    event.currentTarget.setPointerCapture(event.pointerId);
    return true;
  };

  /**
   * Zoom about a canvas point, stopping on 100 % and Fit. Reads the live view, not this render's: more steps can
   * arrive before React commits, and the readout names the zoom reached after the limits.
   */
  const zoomByAt = (factor: number, at: LocalPoint) => {
    const live = useEditorStore.getState();
    const fitZoom = live.document && hasMeasuredCanvas(live.canvasSize) ? fitToWindowViewport(live).zoom : null;
    zoomAtPoint(at.x, at.y, snapZoomStep(live.viewport.zoom, live.viewport.zoom * factor, fitZoom));
    showZoomReadout(useEditorStore.getState().viewport.zoom);
  };

  /** One Zoom tool click: the same stops as the zoom keys, about the clicked point. */
  const zoomStepAt = (direction: ZoomStepDirection, at: LocalPoint) => {
    glideViewportChange(useEditorStore.getState, () => {
      zoomAtPoint(at.x, at.y, nextZoomPercent(useEditorStore.getState().viewport.zoom, direction) / 100);
      showZoomReadout(useEditorStore.getState().viewport.zoom);
    });
  };

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    remeasure();
    lassoTracePressRef.current = null;
    // The press lands on the view on screen, so wheel movement not yet drawn is dropped.
    wheelQueueRef.current = [];
    dragViewRef.current?.drop();
    const hadPendingAsyncCommit = hasPendingRasterCommit();
    flushPendingRasterCommit();
    const currentDocument = hadPendingAsyncCommit ? (useEditorStore.getState().document ?? document) : document;
    zoomRegionGesture?.preparePointer(event.pointerId);
    if (tabOperationBusyRef.current) {
      straightPaintGesture?.retire();
      zoomRegionGesture?.cancel();
      event.preventDefault();
      return;
    }
    if (!document) {
      return;
    }

    const pixelsBlocked = fullResolutionBlockReason(document.id);
    if (pixelsBlocked && event.button !== 1 && event.button !== 2 && activeTool !== 'hand' && !spacePressedRef.current) {
      event.preventDefault();
      showToast(pixelsBlocked, 'info');
      return;
    }

    let closedUnchangedText = false;
    if (inlineTextEdit) {
      const settlement = commitInlineTextEdit();
      if (inlineTextSettlementRequiresRetry(settlement)) {
        event.preventDefault();
        return;
      }
      closedUnchangedText = settlement.kind === 'settled' && settlement.status === 'unchanged';
    }

    if (!spacePressedRef.current && liveStrokePointerId() === null) {
      const point = getLocalPoint(event.clientX, event.clientY);
      if (brushAdjust.begin(event, point)) {
        setLayerPicker(null);
        hidePickerLoupe();
        updateCursor(point);
        event.preventDefault();
        return;
      }
    }

    // On a Mac, Ctrl-click is the right click: it opens the menu and must not also leave a dab.
    if (event.button === 2 || (event.button === 0 && event.ctrlKey && toolHasFamily(activeTool, 'brush-cursor') && shortcutPlatform() === 'mac')) {
      return;
    }

    setLayerPicker(null);

    const shouldPan = event.button === 1 || activeTool === 'hand' || spacePressedRef.current;
    const point = getLocalPoint(event.clientX, event.clientY);
    const docPoint = screenToDocument(point);

    if (event.pointerType === 'touch') {
      straightPaintGesture?.retire();
      touchPointersRef.current.set(event.pointerId, point);

      if (pinchRef.current) {
        touchGesturePointerIdsRef.current.add(event.pointerId);
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
        return;
      }

      if (touchPointersRef.current.size >= 2) {
        const entries = Array.from(touchPointersRef.current.entries()).slice(0, 2);
        const first = entries[0];
        const second = entries[1];

        if (first && second) {
          cancelActiveMutationForTouchGesture();
          const center = {
            x: (first[1].x + second[1].x) * 0.5,
            y: (first[1].y + second[1].y) * 0.5,
          };
          const startDistance = Math.max(1, Math.hypot(second[1].x - first[1].x, second[1].y - first[1].y));
          pinchRef.current = {
            anchor: {
              x: (center.x - viewport.panX) / viewport.zoom,
              y: (center.y - viewport.panY) / viewport.zoom,
            },
            pointerIds: [first[0], second[0]],
            startDistance,
            startZoom: viewport.zoom,
          };
          touchGesturePointerIdsRef.current.add(first[0]);
          touchGesturePointerIdsRef.current.add(second[0]);
          event.currentTarget.setPointerCapture(event.pointerId);
          event.preventDefault();
          return;
        }
      }
    }

    // A palm, a second finger, or a pen landing while a raster gesture is
    // already running is a grip accident, not a new stroke: refuse it and let
    // the live session finish.
    //
    // This placement is load-bearing and must stay BELOW the touch block above.
    // A second TOUCH arms a pinch there and rolls the stroke back through
    // `cancelActiveMutationForTouchGesture` first, so two-finger zoom keeps
    // cancelling the stroke; only presses that block does not claim — a pen
    // beside a finger, either order, which never enters `touchPointersRef` —
    // reach here. It must also stay ABOVE every tool branch, because those are
    // what would otherwise mint the orphan session.
    const liveInteraction = interactionRef.current;
    const liveSession = activeDrawableStroke() ?? quickMaskStrokeRef.current
      ?? (liveInteraction?.type === 'gradient' ? liveInteraction : null);
    if (liveSession && liveSession.pointerId !== event.pointerId) {
      event.preventDefault();
      return;
    }

    cancelledSelectionPointerIdRef.current = null;
    syncModifierKeys(event.shiftKey, event.altKey);

    if (event.button === 0 && !spacePressedRef.current) {
      const rulerOrientation = showRulers ? rulerOrientationAt(point) : null;

      if (rulerOrientation) {
        // The pull's first point was mapped through the viewport, so drop it
        // when leaving a field changes that viewport or the document.
        if (!claimCanvasKeyboard(event)) {
          event.preventDefault();
          return;
        }
        startGuideDrag(event.pointerId, rulerOrientation, docPoint, null);
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
        return;
      }

      // The rulers and their corner box are opaque chrome: a press there that
      // pulls no guide reaches no tool underneath.
      if (showRulers && !shouldPan && pointIsOnRulers(point)) {
        event.preventDefault();
        return;
      }

      const pointerTarget = event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-canvas-guide-id]')
        : null;
      const targetedGuide = pointerTarget?.dataset.canvasGuideId
        ? document.guides.find((guide) => guide.id === pointerTarget.dataset.canvasGuideId) ?? null
        : docPoint.x >= 0 && docPoint.y >= 0 && docPoint.x <= document.width && docPoint.y <= document.height
          ? nearestGuideAtPoint(document.guides, docPoint, viewport.zoom)
          : null;

      if (showGuides && targetedGuide && activeTool === 'move' && !shouldPan) {
        // A guide's strip owns its arrow keys. A guide caught by proximity has
        // no strip under the pointer, and the canvas keys move the selected one.
        // That proximity hit used the old viewport, so a stale press is dropped.
        if (!claimCanvasKeyboard(event, pointerTarget ?? event.currentTarget)) {
          event.preventDefault();
          return;
        }
        startGuideDrag(
          event.pointerId,
          targetedGuide.orientation,
          docPoint,
          targetedGuide.id,
        );
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
        return;
      }

      setSelectedGuideId(null);
    }

    if (shouldPan) {
      straightPaintGesture?.leave();
      zoomRegionGesture?.cancel();
      if (activeTool === 'wand' || activeTool === 'bucket') {
        clearWandPreview();
      }
      panRef.current = {
        pointerId: event.pointerId,
        startX: point.x,
        startY: point.y,
        panX: viewport.panX,
        panY: viewport.panY,
        lastX: point.x,
        lastY: point.y,
        written: viewport,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      setIsPanning(true);
      event.preventDefault();
      return;
    }

    // A Zoom tool press with a mouse or pen may become a framing drag, so its
    // click zoom waits for the release (endPointer), as an Alt press waits to be a click or a scrub.
    zoomPressRef.current = null;
    zoomScrubRef.current = null;
    if (activeTool === 'zoom' && event.button === 0 && event.altKey && (event.pointerType === 'mouse' || event.pointerType === 'pen')) {
      zoomScrubRef.current = { pointerId: event.pointerId, x: point.x, y: point.y, camera: viewport, moved: false };
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    if (zoomRegionGesture && activeTool === 'zoom' && event.button === 0 && !event.altKey
      && (event.pointerType === 'mouse' || event.pointerType === 'pen')) {
      if (zoomRegionGesture.begin(event, docPoint, viewport)) {
        zoomPressRef.current = { pointerId: event.pointerId, x: point.x, y: point.y };
        event.preventDefault();
        return;
      }
      if (event.shiftKey) {
        event.preventDefault();
        return;
      }
    }

    if (activeTool === 'crop' && interaction?.type === 'crop') {
      if (interaction.drawHorizon) {
        startRectPointer(event, { ...interaction, horizon: { start: docPoint, current: docPoint, pointerId: event.pointerId, baseAngle: interaction.angle ?? 0 } });
        return;
      }
      const cropRect = cropOutputRect(interaction.rect, document, interaction.angle ?? 0, interaction.constrain !== false);
      const target = rectHasArea(cropRect) ? hitCropTarget(cropRect, docPoint, viewport.zoom) : null;

      if (target && target !== 'draw') {
        const started = startRectPointer(event, {
          ...interaction,
          current: docPoint,
          rect: cropRect,
          start: docPoint,
          drag: {
            pointerId: event.pointerId,
            kind: target,
            start: docPoint,
            baseRect: cropRect,
            priorRect: interaction.rect,
          },
        });
        if (started) setCropHoverTarget(target);
        return;
      }
      if (!target && rectHasArea(cropRect) && cropPressTurns(cropRect, docPoint, viewport.zoom, document)) {
        if (startRectPointer(event, {
          ...interaction, current: docPoint, turn: { pointerId: event.pointerId, start: docPoint, baseAngle: interaction.angle ?? 0 },
        })) setCropHoverTarget(cropTurnCursor(docPoint, document));
        return;
      }
    }

    const transformSet = activeTool === 'transform' ? layerSetTarget(document, document.activeLayerId, selectedLayerIds) : null;
    const transformLayer = activeTool === 'transform' && !transformSet ? activeRasterLayer(document) : null;
    const transformStartCorners = transformSet ? layerSetFrame(transformSet) : transformLayer && layerContentCorners(transformLayer);
    const transformHandle = transformStartCorners && hitTransformHandle(transformStartCorners, docPoint, viewport.zoom);
    const outsideDocument = docPoint.x < 0 || docPoint.y < 0 || docPoint.x >= document.width || docPoint.y >= document.height;
    // The transform overlay can extend past the image. A hit there owns the
    // press, while empty workspace must never start the box-scale fallback.
    // A Zoom click (Alt-click, tap) works on the workspace around the photo too.
    // Paint and Gradient drags may start there and work from where they enter;
    // an Alt press there has no colour to pick.
    const dragsInFromOutside = OFF_PHOTO_DRAG_TOOLS.has(activeTool)
      && !(event.altKey && ALT_EYEDROPPER_TOOLS.has(activeTool) && !useEditorStore.getState().quickMaskActive);
    if (outsideDocument && !transformHandle && activeTool !== 'zoom' && !dragsInFromOutside) {
      return;
    }

    // Every tool branch below works on the photo, so its press takes the
    // keyboard before the tool samples live state. Zoom only navigates (Hand
    // and pans returned above), Text hands the keyboard to its own inline
    // editor, and a spot marked for Ask belongs to Ask's draft, whose Keep and
    // Discard return focus to the prompt. Those leave focus where it was.
    const keepsFocus = activeTool === 'zoom' || activeTool === 'text'
      || (activeTool === 'heal' && ports.askSpotPointActive?.() === true);
    if (event.button === 0 && !keepsFocus && !claimCanvasKeyboard(event)) {
      // Leaving the field committed it. This press was planned against the
      // state before that commit (its point mapped through the old viewport),
      // so drop it. A new document also ends a straight-line anchor and a Pen
      // draft whose anchors belong to the old one. A new viewport or tool
      // option leaves those document-space anchors valid, so they stay.
      if (useEditorStore.getState().document !== currentDocument) {
        straightPaintGesture?.retire();
        if (activeTool === 'pen') setInteraction(null);
      }
      event.preventDefault();
      return;
    }

    // While quick mask is active, brush/pencil/eraser route to the selection
    // mask and every other raster-mutating gesture refuses before any
    // backup/copy side effect: no gesture may write a layer while the user is
    // looking at the mask. Read at event time so the routing can never go
    // stale against the toggle.
    if (useEditorStore.getState().quickMaskActive) {
      straightPaintGesture?.retire();
      if (activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser') {
        if (beginQuickMaskPaint(event, docPoint)) {
          event.currentTarget.setPointerCapture(event.pointerId);
          event.preventDefault();
        }

        return;
      }

      if (QUICK_MASK_REFUSED_TOOLS.has(activeTool)) {
        refuseQuickMaskGesture();
        event.preventDefault();
        return;
      }
    }

    // Quick Mask above routes its strokes to the selection. Outside Quick Mask,
    // Alt+Click on paint and fill tools samples the foreground colour without
    // mutating pixels or pushing History (Clone and Heal keep Alt for source).
    if (!useEditorStore.getState().quickMaskActive && event.altKey && event.button === 0 && ALT_EYEDROPPER_TOOLS.has(activeTool)) {
      straightPaintGesture?.retire();
      startPickerDrag(event, point, docPoint, false);
      return;
    }

    // Quick Mask above routes its strokes to the selection. Here, visibility
    // applies to both drawables, while live-content protection applies to pixels.
    if (isProtectedLayerRasterMutationTool(activeTool)) {
      const live = useEditorStore.getState();
      const settingSource = (activeTool === 'clone' || activeTool === 'heal')
        && (event.altKey || live.toolOptions.cloneSourceArmed);
      if (!settingSource && documentDrawableIsHidden(live.document, document.activeLayerId)) {
        straightPaintGesture?.retire();
        const hiddenLayer = activeLayerOf(live.document);
        showToast(HIDDEN_DRAWABLE_EDIT_NOTICE, 'info', live.document && hiddenLayer ? showLayerAction(live.document, hiddenLayer) : undefined);
        event.preventDefault();
        return;
      }

      const protectedTarget = getDrawableTarget();

      if (protectedTarget?.kind === 'mask' && toolHasFamily(activeTool, 'layer-pixels-only') && !settingSource
        && !(activeTool === 'heal' && ports.askSpotPointActive?.() === true)) {
        straightPaintGesture?.retire();
        const refusal = maskSelectedRefusal(document, protectedTarget.layer);
        showToast(refusal.message, 'info', refusal.action);
        event.preventDefault();
        return;
      }

      if (protectedTarget?.kind === 'layer') {
        if (protectedTarget.layer.smartObject) {
          refuseSmartObjectGesture(protectedTarget.layer.smartObject.name);
          event.preventDefault();
          return;
        }

        if (protectedTarget.layer.text || protectedTarget.layer.vector) {
          refuseLiveContentGesture(document, protectedTarget.layer, activeTool);
          event.preventDefault();
          return;
        }
      }
    }

    if (activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser' || activeTool === 'dodgeBurn' || activeTool === 'sponge') {
      const participates = straightPaintGesture !== undefined
        && event.button === 0 && (event.pointerType === 'mouse' || event.pointerType === 'pen');
      if (participates && strokeRef.current !== null) {
        event.preventDefault();
        return;
      }
      const segmentStart = participates ? straightPaintGesture?.prepare(event, docPoint) ?? undefined : undefined;
      const livePaint = useEditorStore.getState();
      const pressDocumentCurrent = livePaint.document === document
        || (hadPendingAsyncCommit && livePaint.document === currentDocument && documentOnlyAdvancedByStrokeSave(document, currentDocument));
      if (participates && (!pressDocumentCurrent || livePaint.activeEditTarget !== activeEditTarget
        || livePaint.activeTool !== activeTool || livePaint.toolOptions !== toolOptions
        || paintForegroundColor(livePaint) !== foregroundColor)) {
        straightPaintGesture?.retire();
        event.preventDefault();
        return;
      }
      try {
        if (beginPaint(event, docPoint, segmentStart)) {
          if (segmentStart) continuePaint(event, docPoint, true);
          event.currentTarget.setPointerCapture(event.pointerId);
          event.preventDefault();
        } else straightPaintGesture?.retire();
      } catch (error) {
        straightPaintGesture?.retire();
        throw error;
      }
      return;
    }

    if (activeTool === 'blurSharpen' || activeTool === 'smudge') {
      const participates = event.button === 0 && (event.pointerType === 'mouse' || event.pointerType === 'pen');
      const segmentStart = participates ? straightPaintGesture?.prepare(event, docPoint) ?? null : null;
      const start = segmentStart ?? docPoint;
      if (activeTool === 'blurSharpen' ? beginConvolve(event, start) : beginSmudge(event, start)) {
        const session = convolveRef.current ?? smudgeRef.current;
        if (segmentStart && session) {
          session.straightSegment = true;
          if (!continueConvolve(event, docPoint)) continueSmudge(event, docPoint);
        }
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      } else straightPaintGesture?.retire();
      return;
    }

    if (activeTool === 'clone' || activeTool === 'heal') {
      // Alt-click is not the only route to a source point: the Tool Options
      // “Set source” toggle arms the same gesture for a device with no Alt key.
      // The flag is read through getState() at event time — this file's house
      // rule for store reads inside a handler — and cleared inside the branch
      // that spends it, so an armed state can never survive the press.
      const sourceArmed = useEditorStore.getState().toolOptions.cloneSourceArmed;

      if (activeTool === 'heal' && !event.altKey && !sourceArmed && ports.askSpotPointActive?.()) {
        if (event.isPrimary && event.button === 0 && !askSpotPressRef.current) {
          askSpotPressRef.current = { pointerId: event.pointerId, document, start: point, mark: docPoint, dragged: false };
          event.currentTarget.setPointerCapture(event.pointerId);
        }
        event.preventDefault();
        return;
      }

      if (event.altKey || sourceArmed) {
        if (sourceArmed) {
          useEditorStore.getState().updateToolOptions({ cloneSourceArmed: false });
        }
        if (activeTool === 'heal') useEditorStore.getState().updateToolOptions({ healAutomatic: false });
        cloneAlignedOffsetRef.current = null;
        const snapshotState = useEditorStore.getState();
        snapshotState.setCloneSource({ documentId: document.id, point: docPoint });
        if (activeTool === 'clone' && snapshotState.document && snapshotState.toolOptions.cloneSampleMerged) {
          snapshotState.resourceBridge?.stageCloneMergedSource?.(snapshotState.document);
        }
        const sampleMerged = snapshotState.toolOptions.cloneSampleMerged;
        const target = getDrawableTarget();
        // The mark on the photo and the options bar's "Source set" confirm a good source; only a bad one needs a message.
        if (activeTool === 'clone' && target?.kind === 'layer'
          && !cloneSourceBufferPoint(docPoint, document, target.layer, sampleMerged)) {
          showCloneSourceToast(showToast, document.id, paintStrokeCopy.cloneSourceOutside(sampleMerged));
        } else noteEmptySource();
        event.preventDefault();
        return;
      }

      const participates = event.button === 0 && (event.pointerType === 'mouse' || event.pointerType === 'pen');
      const segmentStart = participates ? straightPaintGesture?.prepare(event, docPoint) ?? null : null;
      if (activeTool === 'clone') noteEmptySource();
      if (beginClone(event, segmentStart ?? docPoint, activeTool === 'heal' ? 'heal' : 'clone')) {
        const healing = healStrokeRef.current;
        if (segmentStart && cloneRef.current) {
          cloneRef.current.straightSegment = true;
          continueClone(event, docPoint);
        } else if (segmentStart && healing) {
          healing.straightSegment = true;
          healing.endpoint = docPoint;
          healing.spacing.extend(docPoint, (dab) => healing.dabs.append(dab));
        }
        clearHealEdgeReadout();
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      } else {
        straightPaintGesture?.retire();
        if (activeTool === 'heal' && event.pointerType !== 'touch') updateHealEdgeReadout(point);
      }
      return;
    }

    if (activeTool === 'liquify') {
      if (beginLiquify(event, docPoint)) {
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }
      return;
    }

    if (activeTool === 'bucket') {
      // The outline belongs to the pixels before the fill; the next move draws a new one.
      clearWandPreview();
      runBucketFill(docPoint);
      event.preventDefault();
      return;
    }

    if (activeTool === 'wand') {
      const wandMode = combineModeWithSelection(resolveModifierCombineMode(
        { shiftKey: event.shiftKey, altKey: event.altKey },
        toolOptions.selectionMode,
      ), Boolean(document.selection?.bounds));
      runWandSelect(docPoint, wandMode);
      event.preventDefault();
      return;
    }

    if (activeTool === 'quickSelect') {
      const subtract = quickSelectCombineMode(event, toolOptions.quickSelectMode, Boolean(document.selection?.bounds)) === 'subtract';
      quickSelect.begin(event, docPoint, { size: toolOptions.quickSelectSize, subtract });
      event.preventDefault();
      return;
    }

    if (activeTool === 'picker') {
      startPickerDrag(event, point, docPoint, toolOptions.pickerTarget === 'background' ? !event.altKey : event.altKey);
      return;
    }

    if (activeTool === 'text') {
      const existingTextLayer = textLayerAtDocumentPoint(document, docPoint);

      if (existingTextLayer) {
        // Consume an existing text target even if its edit cannot start, so
        // this press cannot create an accidental second layer beneath it.
        const { clientX, clientY, pointerType, timeStamp } = event;
        beginInlineTextEdit(existingTextLayer, undefined, { clientX, clientY, pointerType, timeStamp });
        event.preventDefault();
        return;
      }

      const lockedTextLayer = lockedTextLayerAtDocumentPoint(document, docPoint);

      if (lockedTextLayer) {
        // A locked text layer is still an existing text target: the press
        // belongs to it, so it may not mint a second layer over the headline
        // the user was aiming at. Nothing can open, so say why instead.
        refuseLockedTextGesture(lockedTextLayer);
        event.preventDefault();
        return;
      }

      // Clicking away ends an edit and nothing more, whether or not it changed anything.
      if (closedUnchangedText) {
        event.preventDefault();
        return;
      }

      const snapLines = placementSnapLines(document, { showGuides, snapToGuides });
      const start = snapPlacementPoint(docPoint, snapLines, viewport.zoom);
      setInteraction({ type: 'text-placement', pointerId: event.pointerId, press: docPoint, start, current: snapPlacementPoint(docPoint, [], viewport.zoom), rect: normalizedRect(start, start, false, false), snapLines });
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'shape') {
      const snapLines = placementSnapLines(document, { showGuides, snapToGuides });
      const start = snapPlacementPoint(docPoint, snapLines, viewport.zoom);
      setInteraction({
        type: 'shape',
        pointerId: event.pointerId,
        start,
        current: snapPlacementPoint(docPoint, [], viewport.zoom),
        rect: shapeDragRect(toolOptions.shapeKind, start, start, event.shiftKey, event.altKey),
        snapLines,
      });
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'pen') {
      event.preventDefault();
      if (useEditorStore.getState().document !== currentDocument) {
        setInteraction(null);
        return;
      }

      const existing = interaction?.type === 'pen' ? interaction : null;
      const first = existing?.anchors[0] ?? null;

      // Clicking back onto the first anchor closes the subpath and commits it,
      // The target is a fixed reach in screen pixels, so it holds at any zoom.
      if (existing && first && penDraftCanClose(existing.anchors, docPoint, viewport.zoom)) {
        commitPenPath({ ...existing, closed: true });
        return;
      }

      // A press on the anchor just placed (a double-click, most often) reshapes it:
      // released in place it is a corner, dragged it gets new handles.
      const placed = existing?.anchors ?? [];
      const last = placed[placed.length - 1];
      const anchors: PenDraftAnchor[] = last && penDraftRetakesLast(placed, docPoint, viewport.zoom)
        ? [...placed.slice(0, -1), { x: last.x, y: last.y }]
        : [...placed, last ? snapAngleEndpoint(last, docPoint, event.shiftKey) : { x: docPoint.x, y: docPoint.y }];
      setInteraction({
        type: 'pen',
        anchors,
        closed: false,
        cursor: docPoint,
        drag: { pointerId: event.pointerId, anchorIndex: anchors.length - 1 },
      });
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    if (activeTool === 'directSelect') {
      const layer = activeLayerOf(document);
      const content = layer?.vector ?? null;
      // A press off this layer's own anchors, on another shape, moves on to that shape.
      const takeUpShapeHere = () => {
        const [over] = layersAtDocumentPoint(document, docPoint);
        if (!over?.vector || over.id === layer?.id || layerHasLockedAncestry(document, over)) return;
        useEditorStore.getState().setActiveLayer(over.id);
        event.preventDefault();
      };

      if (!layer || !content) {
        takeUpShapeHere();
        return;
      }

      const grip = hitCornerGrip(rectCornerGrips(layer, content, viewport.zoom), docPoint, VECTOR_GRAB_RADIUS_SCREEN_PX / viewport.zoom);
      if (grip) {
        event.preventDefault();
        const pressed = tryDocumentToSourcePoint(layer, docPoint);
        if (layer.locked || !pressed) return;
        setInteraction({
          type: 'vectorEdit', pointerId: event.pointerId, layerId: layer.id, ref: grip.ref, kind: 'radius',
          startContent: content, grabOffset: { x: -pressed.x, y: -pressed.y }, breakTangent: false, currentDocument: docPoint, previewContent: content,
        });
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }

      // Compare the same projected points that the overlay draws. A document-space
      // radius stays circular through anisotropic scale, rotation, and perspective.
      const hit = hitTestProjectedVectorAnchors(
        projectVectorAnchors(layer, content),
        docPoint,
        VECTOR_GRAB_RADIUS_SCREEN_PX / viewport.zoom,
      );
      const store = useEditorStore.getState();

      if (!hit) {
        store.setVectorSelection(null);
        takeUpShapeHere();
        return;
      }

      store.setVectorSelection(hit.ref);
      event.preventDefault();

      // A locked layer still shows and selects; the DRAG is what it refuses,
      // matching the commit door (`updateVectorContent` refuses locked layers).
      if (layer.locked) {
        return;
      }

      const anchor = anchorAt(content, hit.ref);
      const grabbed = !anchor
        ? null
        : hit.kind === 'anchor'
          ? { x: anchor.x, y: anchor.y }
          : hit.kind === 'hIn' ? anchor.hIn : anchor.hOut;

      // The hit candidate is the anchor/handle itself, not the pointer. Map the
      // actual press independently so an off-centre grab retains its source-space
      // offset instead of snapping the candidate under the cursor on first move.
      const pointerSourcePoint = tryDocumentToSourcePoint(layer, docPoint);

      if (!grabbed || !pointerSourcePoint || !isReasonablePoint(pointerSourcePoint)) {
        return;
      }

      setInteraction({
        type: 'vectorEdit',
        pointerId: event.pointerId,
        layerId: layer.id,
        ref: hit.ref,
        kind: hit.kind,
        startContent: content,
        grabOffset: {
          x: grabbed.x - pointerSourcePoint.x,
          y: grabbed.y - pointerSourcePoint.y,
        },
        breakTangent: false,
        currentDocument: docPoint,
        previewContent: content,
      });
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    if (activeTool === 'zoom') {
      // Live zoom, not this render's: rapid clicks step from the latest view,
      // and the readout names the zoom reached after the limits.
      zoomStepAt(event.altKey ? 'out' : 'in', point);
      event.preventDefault();
      return;
    }

    if (activeTool === 'move') {
      const editTarget = useEditorStore.getState().activeEditTarget;
      const layer = editTarget?.kind === 'mask' ? activeLayerOf(document) : moveTargetLayer(document, docPoint, toolOptions.moveAutoSelect);

      if (!layer) {
        return;
      }

      // Several selected layers move together when the press is on one of them.
      const selection = editTarget?.kind === 'mask' ? undefined : moveSelectionIds(layer, useEditorStore.getState().selectedLayerIds);
      if (moveRefusedByLock(document, layer, editTarget?.kind === 'mask' ? layer.id : undefined, selection)) {
        showToast(toolPressBlockCopy['move-locked'], 'info');
        event.preventDefault();
        return;
      }

      let before = currentDocument ?? document;
      if (document.activeLayerId !== layer.id) {
        if (selection) useEditorStore.getState().setLayerSelection(selection, layer.id);
        else useEditorStore.getState().setActiveLayer(layer.id);
        // Activating the layer publishes a new document; the drag preview may
        // only replace the object it started from, so start from that one.
        before = useEditorStore.getState().document ?? before;
      }

      guideSnapMarksRef.current = null;
      moveRef.current = {
        pointerId: event.pointerId,
        before,
        layerId: layer.id,
        start: docPoint,
        offset: layer.offset,
        offsets: moveTargetOffsets(document, layer, editTarget?.kind === 'mask' ? layer.id : undefined, selection),
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    // A plain press inside the selection with the tool that draws it carries
    // the outline (never pixels). Add, subtract and intersect, by modifier or
    // by the tool's mode, still start a new shape below.
    if ((activeTool === 'marquee' || (activeTool === 'lasso' && toolOptions.lassoMode !== 'polygon' && !circleItRingRef.current?.armed))
      && event.button === 0 && document.selection
      && pressMovesSelection({ selection: document.selection, point: docPoint, shiftKey: event.shiftKey, altKey: event.altKey, mode: toolOptions.selectionMode })) {
      selectionMoveRef.current = {
        pointerId: event.pointerId, document: currentDocument ?? document, selection: document.selection,
        start: docPoint, delta: { x: 0, y: 0 },
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'marquee' && toolOptions.marqueeStyle === 'fixed-size') {
      // Fixed Size: skip drag-resize math and drop an exact-size rect anchored at
      // the click point, clamped into the document. A 'move' drag lets the user
      // reposition the same-size rect before releasing; pointer-up rasterizes it
      // through the shared feather/selection-mode path below.
      const marqueeStart = beginMarqueeSelectionGesture({
        pointerId: event.pointerId,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        defaultMode: toolOptions.selectionMode,
        hasActiveSelection: Boolean(document.selection?.bounds),
      });
      marqueeGestureRef.current = marqueeStart.gesture;
      const rect = fixedSizeRect(docPoint, toolOptions.marqueeFixedWidth, toolOptions.marqueeFixedHeight, {
        width: document.width,
        height: document.height,
      });
      setInteraction({
        type: 'marquee',
        start: docPoint,
        current: docPoint,
        rect,
        drag: {
          pointerId: event.pointerId,
          kind: 'move',
          start: docPoint,
          baseRect: rect,
        },
      });
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'marquee' || activeTool === 'crop') {
      const aspectRatio = activeTool === 'crop'
        ? sessionCropRatio(toolOptions.cropAspectRatio, document)
        : aspectRatioPresetValue(toolOptions.marqueeAspectRatio);
      let constrainAspect = event.shiftKey;
      let fromCenter = event.altKey;
      if (activeTool === 'marquee') {
        const marqueeStart = beginMarqueeSelectionGesture({
          pointerId: event.pointerId,
          shiftKey: event.shiftKey,
          altKey: event.altKey,
          defaultMode: toolOptions.selectionMode,
          hasActiveSelection: Boolean(document.selection?.bounds),
        });
        marqueeGestureRef.current = marqueeStart.gesture;
        constrainAspect = marqueeStart.constrainAspect;
        fromCenter = marqueeStart.fromCenter;
      }
      const start = snapPointToGuides(docPoint, edgeSnapGuides(event), viewport.zoom);
      const rect = normalizedRect(start, start, constrainAspect, fromCenter, aspectRatio);
      startRectPointer(event, {
        type: activeTool,
        // Redrawing the box keeps the photo as turned as it was.
        ...(activeTool === 'crop' ? { constrain: useCropSession.getState().constrain, angle: interaction?.type === 'crop' ? interaction.angle : undefined } : {}),
        start,
        current: docPoint,
        rect,
        drag: {
          pointerId: event.pointerId,
          kind: 'draw',
          start: docPoint,
          baseRect: interaction?.type === 'crop' ? interaction.rect : rect,
        },
      });
      return;
    }

    if (activeTool === 'lasso' || activeTool === 'magneticLasso') {
      if (activeTool === 'magneticLasso' || toolOptions.lassoMode === 'polygon') {
        if (event.button !== 0) return;
        event.preventDefault();
        if (!currentDocument || useEditorStore.getState().document !== currentDocument) return;
        lassoTracePressRef.current = {
          document: currentDocument,
          modifiers: { shiftKey: event.shiftKey, altKey: event.altKey },
          mode: activeTool === 'magneticLasso' ? 'magneticLasso' : 'polygon',
          point: docPoint,
          pointerId: event.pointerId,
        };
      } else if (circleItRingRef.current?.armed) {
        lassoPointerRef.current = docPoint;
        // A new press abandons whatever ring was staged before it. Starting a
        // ring is never an acceptance of the previous one — the phone's
        // "second touch cancels" rule (cr7 § 4) and the desktop's are one rule.
        circleItRingRef.current.onRingCleared();
        setInteraction({ type: 'lasso', mode: 'ring-assist', points: [docPoint] });
      } else {
        lassoPointerRef.current = docPoint;
        setInteraction({ type: 'lasso', mode: 'freehand', points: [docPoint] });
        lassoGestureRef.current = beginLassoSelectionGesture(
          event.pointerId,
          event.shiftKey,
          event.altKey,
          toolOptions.selectionMode,
          Boolean(document.selection?.bounds),
        );
      }
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'gradient') {
      if (event.button !== 0) return;
      const target = getDrawableTarget();
      if (!target) {
        showToast(GRADIENT_TARGET_REQUIRED_TOAST, 'info');
        event.preventDefault();
        return;
      }
      setInteraction({
        type: 'gradient',
        pointerId: event.pointerId,
        pressClient: { x: event.clientX, y: event.clientY },
        start: docPoint,
        current: docPoint,
        expectedDocument: document,
        layerId: target.layer.id,
        targetKind: target.kind,
      });
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'transform') {
      if (useEditorStore.getState().document !== document) {
        event.preventDefault();
        return;
      }
      const layer = transformLayer;
      const corners = transformStartCorners;

      if (transformSet) {
        event.preventDefault();
        if (!corners || !transformHandle) return;
        const angle = frameAngle(corners);
        layerSetCornersRef.current = null;
        setInteraction({
          type: 'transform',
          mode: transformHandle.kind === 'body' ? 'quad-move' : transformHandle.kind,
          lockAspect: true,
          layerId: document.activeLayerId ?? transformSet.members[0]!.id,
          before: document,
          start: docPoint,
          current: docPoint,
          rect: { ...corners[0], ...frameSize(corners) },
          startRotation: angle,
          rotation: angle,
          startCorners: corners,
          corners,
          handleIndex: transformHandle.index,
          set: { target: transformSet, memberIds: transformSet.members.map(({ id }) => id) },
        });
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }

      if (!layer || !corners) {
        return;
      }

      const handle = transformHandle;

      // No handle under the pointer: a drag keeps the pre-quad behavior of
      // rubber-banding the layer box from its offset to the pointer. On a quad
      // layer the box is superseded, so that drag would be a silent no-op — do
      // nothing instead.
      if (!handle && layer.quad) {
        event.preventDefault();
        return;
      }

      const rect = layerRect(layer);

      // The quad carries the visible geometry for every handle, including a
      // previously distorted photo; source pixels remain editable.
      if (handle && handle.kind !== 'rotate') {
        setInteraction({
          type: 'transform',
          mode: handle.kind === 'body' ? 'quad-move' : handle.kind,
          distort: toolOptions.transformMode === 'distort' || event.ctrlKey || event.metaKey,
          lockAspect: true,
          layerId: layer.id,
          before: currentDocument ?? document,
          start: docPoint,
          current: docPoint,
          rect,
          startRotation: layer.rotation,
          rotation: layer.rotation,
          startCorners: corners,
          corners,
          handleIndex: handle.index,
        });
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
        return;
      }

      const rotate = handle?.kind === 'rotate';
      const start = rotate ? docPoint : { x: rect.x, y: rect.y };

      setInteraction({
        type: 'transform',
        mode: rotate ? 'rotate' : 'scale',
        layerId: layer.id,
        before: currentDocument ?? document,
        start,
        current: docPoint,
        // A quad layer's rotate arc spins its corners instead of the scalar angle.
        ...(rotate && layer.quad ? { startCorners: corners, corners, handleIndex: handle?.index ?? 0 } : {}),
        // The box is the layer's own until the pointer travels: the press point
        // alone is not a size, or one click outside the box would resize it
        // (and a click above or left of the offset would collapse it to 1×1).
        ...(rotate ? {} : { pendingPressClient: { x: event.clientX, y: event.clientY } }),
        rect,
        startRotation: layer.rotation,
        rotation: layer.rotation,
      });
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    event.preventDefault();
  };

  const abandonPointerSessionsForBusyTab = (event: PointerEvent<HTMLElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    touchPointersRef.current.delete(event.pointerId);
    touchGesturePointerIdsRef.current.delete(event.pointerId);
    panRef.current = null;
    pinchRef.current = null;
    guideDragRef.current = null;
    setGuideDraft(null);
    setIsPanning(false);
    // Raster rollback ownership stays with its session; transitions reject
    // active sessions before switching, so a busy pointer event must never
    // discard a backup or replay a source preview into the transient document.
  };

  const smoothedStroke = (): SmoothedStroke | null => {
    const mask = quickMaskStrokeRef.current;
    if (mask) return { pointerId: mask.pointerId, at: { x: mask.smoother.x, y: mask.smoother.y }, pointer: mask.lastRaw };
    const session = strokeRef.current ?? cloneRef.current ?? convolveRef.current ?? smudgeRef.current;
    const line = session?.straightSegment;
    const target = session && !line ? getDrawableTarget() : null;
    return session && target ? {
      pointerId: session.pointerId,
      at: sourceToDocumentPoint(target.layer, session.smoother),
      pointer: sourceToDocumentPoint(target.layer, session.lastRaw),
    } : null;
  };
  const trackSmoothedStroke = useStrokeCatchUp({
    stroke: smoothedStroke,
    advance: (sample, docPoint) => {
      const event = sample as PointerEvent<HTMLElement>;
      if (tabOperationBusyRef.current || drawableStrokeIsHidden(event.pointerId)) return;
      if (!(continueQuickMaskPaint(event, docPoint) || continuePaint(event, docPoint) || continueClone(event, docPoint) || continueConvolve(event, docPoint))) {
        continueSmudge(event, docPoint);
      }
    },
    smoothing: toolOptions.brushSmoothing,
    zoom: viewport.zoom,
  }, brushHudRef);

  const panTo = (pan: PanState, point: LocalPoint) => {
    if (panRef.current !== pan || tabOperationBusyRef.current) return;
    const { viewport: live, document: liveDocument, canvasSize } = useEditorStore.getState();
    if (live !== pan.written) {
      // A wheel zoom or a resized canvas moved the view mid-drag: carry on from there, not from the press.
      pan.panX = live.panX;
      pan.panY = live.panY;
      pan.startX = pan.lastX;
      pan.startY = pan.lastY;
    }
    const wanted = { panX: pan.panX + point.x - pan.startX, panY: pan.panY + point.y - pan.startY };
    setViewport(liveDocument ? panWithinReach(live, wanted, liveDocument, canvasSize) : wanted);
    pan.lastX = point.x;
    pan.lastY = point.y;
    pan.written = useEditorStore.getState().viewport;
  };
  /** One view change per frame: each one re-renders the canvas, and two fingers send two events per frame. */
  const dragView = (apply: () => void) => (dragViewRef.current ??= createOncePerFrame()).run(apply);

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    if (tabOperationBusyRef.current) {
      straightPaintGesture?.retire();
      zoomRegionGesture?.cancel();
      abandonPointerSessionsForBusyTab(event);
      event.preventDefault();
      return;
    }
    const point = getLocalPoint(event.clientX, event.clientY);
    if (brushAdjust.move(event, point, viewport.zoom)) {
      event.preventDefault();
      return;
    }
    const spotPress = askSpotPressRef.current;
    if (spotPress?.pointerId === event.pointerId && Math.hypot(point.x - spotPress.start.x, point.y - spotPress.start.y) > 6) {
      spotPress.dragged = true;
    }

    if (event.pointerType === 'touch' && touchPointersRef.current.has(event.pointerId)) {
      touchPointersRef.current.set(event.pointerId, point);
      const pinch = pinchRef.current;

      if (pinch && touchGesturePointerIdsRef.current.has(event.pointerId)) {
        dragView(() => {
          if (pinchRef.current !== pinch || tabOperationBusyRef.current) return;
          const first = touchPointersRef.current.get(pinch.pointerIds[0]);
          const second = touchPointersRef.current.get(pinch.pointerIds[1]);
          if (first && second) setViewport(viewportForPinch(pinch, first, second));
        });

        event.preventDefault();
        return;
      }

      if (touchGesturePointerIdsRef.current.has(event.pointerId)) {
        event.preventDefault();
        return;
      }
    }

    const guideDrag = guideDragRef.current;

    if (guideDrag && guideDrag.pointerId === event.pointerId) {
      const docPoint = screenToDocument(point);
      const horizontal = guideDrag.orientation === 'horizontal';
      const coordinate = guideCoordinate(docPoint, guideDrag.orientation);
      const moved = guideDrag.moved || Math.abs(coordinate - guideDrag.origin) * viewport.zoom >= GUIDE_DRAG_SLOP_PX;
      const wanted = coordinate + guideDrag.grab;
      const onRuler = showRulers && (horizontal ? point.y < RULER_TOP_HEIGHT : point.x < RULER_LEFT_WIDTH);
      const snap = moved && !onRuler && !event.altKey ? nearestGuideTarget(guideDrag.targets, wanted, viewport.zoom) : null;
      const position = snap?.position ?? (moved ? Math.round(wanted) : guideDrag.position);
      const nextDraft: GuideDragSession = {
        ...guideDrag,
        point: docPoint,
        position,
        moved,
        discard: moved ? onRuler || !document || !guidePositionInBounds(guideDrag.orientation, position, document) : guideDrag.discard,
        snap,
      };
      // A guide pulled out while guides are hidden brings them back, so the pull is never invisible.
      if (moved && !useEditorStore.getState().showGuides) useEditorStore.getState().toggleGuides();
      guideSnapMarksRef.current = nextGuideSnapMarks(
        guideSnapMarksRef.current,
        snap ? [{ orientation: guideDrag.orientation, position: snap.position, from: snap.from, to: snap.to }] : [],
        performance.now(),
      );
      guideDragRef.current = nextDraft;
      setGuideDraft(nextDraft);
      event.preventDefault();
      return;
    }

    const pan = panRef.current;

    if (pan && pan.pointerId === event.pointerId) {
      dragView(() => panTo(pan, point));
      event.preventDefault();
      return;
    }

    const docPoint = screenToDocument(point);
    syncModifierKeys(event.shiftKey, event.altKey);
    const hoveredRuler = showRulers && document && event.buttons === 0 && !spacePressedRef.current ? rulerOrientationAt(point) : null;
    setRulerHover((current) => (current?.orientation === hoveredRuler ? current : hoveredRuler ? { orientation: hoveredRuler, point } : null));
    if (cancelledSelectionPointerIdRef.current === event.pointerId) {
      updateCursor(point);
      event.preventDefault();
      return;
    }
    if (spacePressedRef.current) straightPaintGesture?.leave();
    else straightPaintGesture?.move(event, docPoint, strokeRef.current !== null);
    const scrub = zoomScrubRef.current;
    if (scrub?.pointerId === event.pointerId) {
      scrub.moved ||= !isZoomClick(scrub, point);
      if (scrub.moved && event.buttons & 1) {
        const live = useEditorStore.getState().viewport.zoom;
        zoomAtPoint(scrub.x, scrub.y, snapZoomStep(live, scrub.camera.zoom * 2 ** ((point.x - scrub.x) / ZOOM_SCRUB_DOUBLE_PX)));
        showZoomReadout(useEditorStore.getState().viewport.zoom);
      }
      event.preventDefault();
      return;
    }
    if (zoomRegionGesture?.move(event, docPoint)) {
      event.preventDefault();
      return;
    }
    updateCursor(point);
    moveHoverRef.current = activeTool === 'move' && document && event.buttons === 0 && !spacePressedRef.current
      && !quickMaskActive && activeEditTarget?.kind !== 'mask' && toolOptions.moveAutoSelect !== 'off'
      ? moveTargetLayer(document, docPoint, toolOptions.moveAutoSelect)?.id ?? null : null;
    const selectionMove = selectionMoveRef.current;
    if (selectionMove?.pointerId === event.pointerId) {
      // The overlay reads this delta each frame; no document or React state per move.
      selectionMove.delta = selectionMoveDelta(selectionMove.selection, selectionMove.start, docPoint);
      event.preventDefault();
      return;
    }
    const overSelection = !interaction && event.buttons === 0 && Boolean(document?.selection)
      && (activeTool === 'marquee' || (activeTool === 'lasso' && toolOptions.lassoMode !== 'polygon'))
      && pressMovesSelection({ selection: document?.selection ?? null, point: docPoint, shiftKey: event.shiftKey, altKey: event.altKey, mode: toolOptions.selectionMode });
    setSelectionMoveHover((current) => (current === overSelection ? current : overSelection));
    if (activeTool === 'heal' && event.buttons === 0) updateHealEdgeReadout(point);
    if (pressBlockRef.current) placePressBlockReadout(point);
    const altEyedropperHover = !quickMaskActive && modifierKeysRef.current.altKey && ALT_EYEDROPPER_TOOLS.has(activeTool) && !pressBlockRef.current;
    const pickerDragging = pickerDragRef.current?.pointerId === event.pointerId;
    if ((pickerDragging || ((activeTool === 'picker' || altEyedropperHover) && event.buttons === 0)) && !spacePressedRef.current) trackPickerLoupe(point, docPoint);
    else if (activeTool === 'picker' || ALT_EYEDROPPER_TOOLS.has(activeTool)) hidePickerLoupe();
    const cropTarget = activeTool === 'crop' && interaction?.type === 'crop' && document
      ? (() => {
            // Draw Horizon: a press anywhere draws the line, so no resize cursor.
          if (interaction.drawHorizon) return 'draw';
          const cropRect = cropOutputRect(interaction.rect, document, interaction.angle ?? 0, interaction.constrain !== false);
          if (!rectHasArea(cropRect)) return null;
          return hitCropTarget(cropRect, docPoint, viewport.zoom) ?? (cropPressTurns(cropRect, docPoint, viewport.zoom, document) ? cropTurnCursor(docPoint, document) : null);
        })()
      : null;

    setCropHoverTarget((current) => (current === cropTarget ? current : cropTarget));
    // Idle Free Transform names what a press here would do: resize, rotate,
    // move, or nothing. Same hit test as the press, so the two cannot disagree.
    const transformHoverSet = activeTool === 'transform' && !interaction ? layerSetTarget(document, document?.activeLayerId, selectedLayerIds) : null;
    const transformHoverLayer = activeTool === 'transform' && !interaction && !transformHoverSet && document ? activeRasterLayer(document) : null;
    const transformHoverCorners = transformHoverSet ? layerSetFrame(transformHoverSet) : transformHoverLayer && layerContentCorners(transformHoverLayer);
    const transformHover = transformHoverCorners
      ? (() => {
          const corners = transformHoverCorners;
          return cursorClassForTransformHandle(hitTransformHandle(corners, docPoint, viewport.zoom), corners) ?? 'cursor-default';
        })()
      : null;
    setTransformHoverCursor((current) => (current === transformHover ? current : transformHover));
    // Idle Direct Selection: the same hit test as the press, so the cursor tells the truth.
    const vectorHoverLayer = activeTool === 'directSelect' && !interaction && event.buttons === 0 ? activeLayerOf(document) : null;
    const overVectorAnchor = vectorHoverLayer?.vector
      ? hitTestProjectedVectorAnchors(projectVectorAnchors(vectorHoverLayer, vectorHoverLayer.vector), docPoint, VECTOR_GRAB_RADIUS_SCREEN_PX / viewport.zoom) !== null
        || hitCornerGrip(rectCornerGrips(vectorHoverLayer, vectorHoverLayer.vector, viewport.zoom), docPoint, VECTOR_GRAB_RADIUS_SCREEN_PX / viewport.zoom) !== null
      : false;
    setVectorEditHover((current) => (current === overVectorAnchor ? current : overVectorAnchor));

    if (areaPreviewOn && event.pointerType !== 'touch') {
      if (
        document &&
        !(bucketPreview && event.buttons !== 0) &&
        docPoint.x >= 0 &&
        docPoint.y >= 0 &&
        docPoint.x < document.width &&
        docPoint.y < document.height
      ) {
        wandPreviewPointerInsideRef.current = true;
        wandPreviewLastPointRef.current = docPoint;
        requestWandPreview(docPoint);
      } else {
        hideWandPreview();
      }
    }

    if (drawableStrokeIsHidden(event.pointerId)) {
      endPointer(event, true);
      event.preventDefault();
      return;
    }

    if (
      strokeRef.current?.pointerId === event.pointerId
      || cloneRef.current?.pointerId === event.pointerId
      || quickMaskStrokeRef.current?.pointerId === event.pointerId
      || convolveRef.current?.pointerId === event.pointerId
      || smudgeRef.current?.pointerId === event.pointerId
      || healStrokeRef.current?.pointerId === event.pointerId
    ) {
      populateCoalescedDocSamples(event, getLocalPoint, screenToDocument);
    }

    if (continueQuickMaskPaint(event, docPoint)) {
      trackSmoothedStroke(event, docPoint);
      event.preventDefault();
      return;
    }

    if (continuePaint(event, docPoint)) {
      trackSmoothedStroke(event, docPoint);
      event.preventDefault();
      return;
    }

    const healing = healStrokeRef.current;
    if (healing?.pointerId === event.pointerId) {
      if (!healing.retirePending && !healing.straightSegment) {
        const lockedPoint = strokeAxisLocker(healing, event.shiftKey, () => healing.spacing.last);
        for (const item of coalescedDocSamples.get(event) ?? [{ docPoint }]) {
          healing.endpoint = lockedPoint(item.docPoint);
          healing.spacing.extend(healing.endpoint, (point) => healing.dabs.append(point));
        }
      }
      event.preventDefault();
      return;
    }

    const cloneLine = cloneRef.current?.straightSegment && cloneRef.current.pointerId === event.pointerId;
    if (cloneLine || continueClone(event, docPoint)) {
      trackSmoothedStroke(event, docPoint);
      event.preventDefault();
      return;
    }

    const effectLine = convolveRef.current ?? smudgeRef.current;
    if ((effectLine?.straightSegment && effectLine.pointerId === event.pointerId) || continueConvolve(event, docPoint)) {
      trackSmoothedStroke(event, docPoint);
      event.preventDefault();
      return;
    }

    if (continueSmudge(event, docPoint)) {
      trackSmoothedStroke(event, docPoint);
      event.preventDefault();
      return;
    }

    if (continueLiquify(event, docPoint) || quickSelect.move(event, docPoint)) {
      event.preventDefault();
      return;
    }
    if (activeTool === 'quickSelect' && event.buttons === 0) quickSelect.hover();

    if (
      event.buttons === 0
      && !activeDrawableHidden
      && compositorRef.current?.warmStrokeBackup
      && STROKE_BACKUP_WARM_TOOLS.has(activeTool)
    ) {
      const hoverTarget = getDrawableTarget();
      if (hoverTarget) {
        // In idle time, so the backup allocation does not land in this pointer event.
        const compositor = compositorRef.current;
        if (compositor.requestStrokeBackupWarm) compositor.requestStrokeBackupWarm(hoverTarget.layer.id, hoverTarget.kind);
        else compositor.warmStrokeBackup(hoverTarget.layer.id, hoverTarget.kind);
      }
      if (activeTool === 'clone' && document && toolOptions.cloneSampleMerged) {
        const live = useEditorStore.getState();
        if (cloneSourcePoint(live.cloneSource, document.id)) live.resourceBridge?.stageCloneMergedSource?.(document);
      }
    }

    const move = moveRef.current;

    if (move && move.pointerId === event.pointerId && document) {
      if (!move.marks && !moveDragStarted(move.start, docPoint, viewport.zoom)) {
        event.preventDefault();
        return;
      }
      let dx = docPoint.x - move.start.x;
      let dy = docPoint.y - move.start.y;
      let lockHorizontalPosition = false;
      let lockVerticalPosition = false;
      // Shift locks the drag to the dominant axis (Photoshop/GIMP muscle memory).
      if (event.shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) {
          dy = 0;
          lockVerticalPosition = true;
        } else {
          dx = 0;
          lockHorizontalPosition = true;
        }
      }

      // A dragged layer lands on whole document pixels at every zoom, so its
      // pixels are not resampled soft and Position shows whole numbers. A
      // Shift-locked axis keeps the exact value it started with.
      const rawOffset = {
        x: lockHorizontalPosition ? move.offset.x : Math.round(move.offset.x + dx),
        y: lockVerticalPosition ? move.offset.y : Math.round(move.offset.y + dy),
      };
      let nextOffset = rawOffset;
      let guideHit: RectGuideSnap | null = null;
      // Snap the box the person sees: a group's layers together, a
      // free-transformed layer by its quad, a rotated layer by its turned box.
      const startBounds = showGuides && snapToGuides && !event.altKey ? moveTargetVisibleBounds(move.before, move.offsets) : null;

      if (startBounds) {
        const box = { ...startBounds, x: startBounds.x + rawOffset.x - move.offset.x, y: startBounds.y + rawOffset.y - move.offset.y };
        const snapped = snapRectToGuides(
          box,
          move.before.guides,
          viewport.zoom,
          DEFAULT_GUIDE_SNAP_THRESHOLD_PX,
        );
        guideHit = snapped;
        // The snap keeps the whole-pixel promise above: the centre of an odd-sized
        // layer lands within half a pixel of the guide instead of resampling soft.
        nextOffset = {
          x: lockHorizontalPosition ? rawOffset.x : Math.round(rawOffset.x + snapped.dx),
          y: lockVerticalPosition ? rawOffset.y : Math.round(rawOffset.y + snapped.dy),
        };
      }

      // An unlinked mask moves without its layer, so the layer's box says nothing about it.
      const maskTarget = useEditorStore.getState().activeEditTarget?.kind === 'mask'
        && findLayerById(move.before.layers, move.layerId)?.maskLinked === false;
      const aligned = alignMoveDrag(move, rawOffset, nextOffset, {
        guides: startBounds ? move.before.guides : [],
        lockX: lockHorizontalPosition,
        lockY: lockVerticalPosition,
        snaps: snapToGuides && !event.altKey && !maskTarget,
        zoom: viewport.zoom,
      });
      // Another layer's line may have won an axis from its guide: mark only the guides still held.
      guideSnapMarksRef.current = startBounds && guideHit
        ? nextGuideSnapMarks(
          guideSnapMarksRef.current,
          layerSnapMarks(
            {
              vertical: !lockHorizontalPosition && aligned.offset.x === nextOffset.x ? guideHit.vertical : null,
              horizontal: !lockVerticalPosition && aligned.offset.y === nextOffset.y ? guideHit.horizontal : null,
            },
            { ...startBounds, x: startBounds.x + aligned.offset.x - move.offset.x, y: startBounds.y + aligned.offset.y - move.offset.y },
          ),
          performance.now(),
        )
        : null;
      nextOffset = aligned.offset;
      moveHoverRef.current = null;
      const delta = { x: nextOffset.x - move.offset.x, y: nextOffset.y - move.offset.y };
      move.marks = {
        delta,
        outlines: maskTarget ? [] : move.outlines ??= moveOutlines(move.before, moveSelectionIds(
          findLayerById(move.before.layers, move.layerId)!, useEditorStore.getState().selectedLayerIds) ?? [move.layerId]),
        lines: aligned.lines,
        text: moveDistanceText(delta, aligned.lines.filter((line) => line.canvasCenter).length === 2),
        pointer: docPoint,
      };

      schedulePreviewDocument(
        move.before,
        updateMovedLayerOffsets(
          move.before,
          move.offsets,
          nextOffset.x - move.offset.x,
          nextOffset.y - move.offset.y,
          useEditorStore.getState().activeEditTarget?.kind === 'mask' ? move.layerId : undefined,
        ),
      );
      event.preventDefault();
      return;
    }

    if (interaction?.type === 'crop' && interaction.horizon?.pointerId === event.pointerId) {
      // The photo turns on release: turning it under the line would move the edge being traced.
      const lineLength = Math.hypot(docPoint.x - interaction.horizon.start.x, docPoint.y - interaction.horizon.start.y) * viewport.zoom;
      // The line is traced on the photo as it is turned now, so its correction adds to that angle.
      const proposed = lineLength >= 12 ? horizonAngle(interaction.horizon.baseAngle, interaction.horizon.start, docPoint) : undefined;
      setInteraction({ ...interaction, horizon: { ...interaction.horizon, current: docPoint, proposed } });
      event.preventDefault();
      return;
    }

    if (document && interaction?.type === 'crop' && interaction.turn?.pointerId === event.pointerId) {
      const { baseAngle, start } = interaction.turn;
      setInteraction({ ...interaction, current: docPoint, angle: cropTurnAngle(baseAngle, start, docPoint, document, event.shiftKey) });
      event.preventDefault();
      return;
    }

    const liveInteraction = interactionRef.current ?? interaction;
    if (liveInteraction?.type === 'marquee' && liveInteraction.drag?.pointerId === event.pointerId) {
      const aspectRatio = aspectRatioPresetValue(toolOptions.marqueeAspectRatio);
      const constraints = resolveMarqueeDragConstraints(marqueeGestureRef.current, {
        shiftKey: event.shiftKey,
        altKey: event.altKey,
      });
      const dragKind = liveInteraction.drag.kind === 'move' ? 'move' : 'draw';
      const stepped = stepMarqueeDrag({
        start: liveInteraction.start,
        current: liveInteraction.current,
        rect: liveInteraction.rect,
        dragKind,
        dragStart: liveInteraction.drag.start,
        baseRect: liveInteraction.drag.baseRect,
        nextDocPoint: dragKind === 'draw' && !spacePressedRef.current
          ? snapPointToGuides(docPoint, edgeSnapGuides(event), viewport.zoom)
          : docPoint,
        spacePressed: spacePressedRef.current,
        constrainAspect: constraints.constrainAspect,
        fromCenter: constraints.fromCenter,
        aspectRatio,
        documentBounds: document ? { width: document.width, height: document.height } : null,
      });
      liveInteraction.start = stepped.start;
      // The raw pointer: Space measures its move from here, so a snapped point would jump the box.
      liveInteraction.current = docPoint;
      liveInteraction.rect = stepped.rect;
      liveInteraction.drag.start = stepped.dragStart;
      liveInteraction.drag.baseRect = stepped.baseRect;
      event.preventDefault();
      return;
    }

    if (interaction?.type === 'crop' && interaction.drag?.pointerId === event.pointerId) {
      const { baseRect, kind, start } = interaction.drag;
      const dx = docPoint.x - start.x;
      const dy = docPoint.y - start.y;
      const angle = interaction.constrain === false ? 0 : interaction.angle ?? 0;
      const dragOptions = document && {
        ratio: sessionCropRatio(toolOptions.cropAspectRatio, document), shiftKey: event.shiftKey, altKey: event.altKey, size: document, angle,
      };
      const guides = edgeSnapGuides(event);
      const slide = (from: RectShape, x: number, y: number) => (
        !document ? from : angle ? slideRotatedCrop(from, x, y, document, angle) : moveRectWithinBounds(from, x, y, document)
      );
      let rect = interaction.rect;
      // Snap before the ratio and bounds rules, so a locked ratio stays exact.
      if (dragOptions && kind === 'draw') {
        rect = drawnCropRect(interaction.start, snapPointToGuides(docPoint, guides, viewport.zoom), dragOptions);
      } else if (dragOptions && kind === 'move') {
        const moved = slide(baseRect, dx, dy);
        const snap = snapRectToGuides(moved, guides, viewport.zoom);
        rect = slide(moved, snap.dx, snap.dy);
      } else if (dragOptions && kind !== 'draw' && kind !== 'move') {
        const snapped = snapResizeDeltaToGuides(baseRect, dx, dy, kind, guides, viewport.zoom);
        rect = resizedCropRect(baseRect, snapped.dx, snapped.dy, kind, dragOptions);
      }
      setInteraction({
        ...interaction,
        current: docPoint,
        rect,
      });
      event.preventDefault();
      return;
    }

    if (interaction?.type === 'transform') {
      // startCorners is set exactly when this drag edits the quad (ADR 0012):
      // corner, edge, body-translate, and rotate-on-a-quad-layer all land here.
      if (interaction.startCorners) {
        const next = nextTransformCorners(interaction, docPoint, event.shiftKey, event.altKey);

        // A degenerate candidate is refused outright: the drag simply does not
        // move, and the last valid quad stays on screen.
        if (next) {
          // The HUD angle is the one the release commits (quadPreviewDocument).
          const rotation = interaction.mode === 'rotate'
            ? interaction.startRotation + quadRotationDelta(interaction.startCorners, next)
            : interaction.rotation;
          setInteraction({ ...interaction, current: docPoint, corners: next, rotation });
          const setMap = interaction.set && mapBetweenFrames(interaction.startCorners, next);
          const moved = interaction.set && setMap ? mappedLayerSet(interaction.set.target, setMap) : null;
          if (moved) {
            layerSetCornersRef.current = next;
            const { before } = interaction;
            schedulePreviewDocument(before, { ...before, revision: before.revision + 1, layers: before.layers.map((layer) => moved.get(layer.id) ?? layer) });
            event.preventDefault();
            return;
          }
          schedulePreviewDocument(
            interaction.before,
            quadPreviewDocument({ ...interaction, current: docPoint }, next),
          );
        }

        event.preventDefault();
        return;
      }

      if (interaction.mode === 'rotate') {
        const center = rectCenter(interaction.rect);
        const startAngle = Math.atan2(interaction.start.y - center.y, interaction.start.x - center.x);
        const currentAngle = Math.atan2(docPoint.y - center.y, docPoint.x - center.x);
        const rotation = snappedRotation(interaction.startRotation + currentAngle - startAngle, event.shiftKey);

        setInteraction({
          ...interaction,
          current: docPoint,
          rotation,
        });
        schedulePreviewDocument(
          interaction.before,
          updateLayer(interaction.before, interaction.layerId, (layer) => layerContentRotatedTo(layer, rotation)),
        );
        event.preventDefault();
        return;
      }

      // Screen distance, so hand shake stays a click at any zoom. Once the press
      // becomes a drag it stays one, even if the pointer comes back.
      if (!transformBoxPressIsDrag(interaction, event.clientX, event.clientY)) {
        event.preventDefault();
        return;
      }

      setInteraction({
        ...interaction,
        pendingPressClient: undefined,
        current: docPoint,
        rect: normalizedRect(interaction.start, docPoint, event.shiftKey, false),
      });
      event.preventDefault();
      return;
    }

    if (interaction?.type === 'magneticLasso') {
      const anchor = interaction.anchors[interaction.anchors.length - 1];

      if (anchor && document) {
        // Presentation only: the scheduler publishes a new live path on a
        // trailing frame, so no state churns per move and document.selection
        // is untouched until the boundary closes.
        requestMagneticPath(anchor, {
          x: Math.min(document.width - 1, Math.max(0, docPoint.x)),
          y: Math.min(document.height - 1, Math.max(0, docPoint.y)),
        });
      }

      event.preventDefault();
      return;
    }

    if (liveInteraction?.type === 'lasso') {
      if (liveInteraction.mode === 'polygon') {
        polygonPointerRef.current = docPoint;
        liveInteraction.preview = polygonCorner(liveInteraction.points, docPoint, event.shiftKey);
        event.preventDefault();
        return;
      }

      const from = lassoPointerRef.current ?? docPoint;
      lassoPointerRef.current = docPoint;
      if (spacePressedRef.current) {
        const { points } = liveInteraction;
        for (let index = 0; index < points.length; index += 1) {
          points[index] = { x: points[index]!.x + docPoint.x - from.x, y: points[index]!.y + docPoint.y - from.y };
        }
        event.preventDefault();
        return;
      }

      const last = liveInteraction.points[liveInteraction.points.length - 1];

      if (!last || Math.hypot(docPoint.x - last.x, docPoint.y - last.y) >= 2) {
        // `liveInteraction.mode` stays unchanged: a ring gesture and a freehand
        // gesture sample the pointer identically, and only pointer-up tells
        // them apart. Mutating in place avoids re-rendering CanvasView per move;
        // `updateCursor(point)` already invalidates the overlay signature.
        liveInteraction.points.push(docPoint);
      }

      event.preventDefault();
      return;
    }

    if ((interaction?.type === 'shape' || interaction?.type === 'text-placement') && interaction.pointerId === event.pointerId) {
      // Space held slides the box being placed; releasing it resumes sizing.
      setInteraction({
        ...interaction,
        ...stepPlacementDrag({
          kind: interaction.type === 'shape' ? toolOptions.shapeKind : 'text',
          start: interaction.start,
          current: interaction.current,
          rect: interaction.rect,
          nextDocPoint: snapPlacementPoint(docPoint, [], viewport.zoom),
          sizeTo: snapPlacementPoint(docPoint, interaction.snapLines, viewport.zoom),
          spacePressed: spacePressedRef.current,
          shiftKey: event.shiftKey,
          altKey: event.altKey,
        }),
      });
      event.preventDefault();
      return;
    }

    if (interaction?.type === 'vectorEdit' && interaction.pointerId === event.pointerId) {
      const currentDocument = useEditorStore.getState().document;
      const layer = findLayerById(currentDocument?.layers, interaction.layerId) ?? null;

      if (!layer) {
        event.preventDefault();
        return;
      }

      const sourcePoint = tryDocumentToSourcePoint(layer, docPoint);
      // The CURRENT pointer with the fixed grab offset — never an accumulated
      // delta, so one bad frame cannot leave residue in later ones.
      const target = sourcePoint && { x: sourcePoint.x + interaction.grabOffset.x, y: sourcePoint.y + interaction.grabOffset.y };
      // Alt latches for the rest of the gesture (the Illustrator convention):
      // once the tangent is broken the handle stays independent.
      const breakTangent = interaction.breakTangent || ((interaction.kind === 'hIn' || interaction.kind === 'hOut') && event.altKey);

      // An un-invertible quad frame is absent. Abandon the FRAME (keep the last
      // good preview); never let a failed projection become geometry.
      if (!target || !isReasonablePoint(target)) {
        setInteraction({ ...interaction, breakTangent, currentDocument: docPoint });
        event.preventDefault();
        return;
      }

      // previewContent derives from the pristine startContent every frame;
      // frame-to-frame accumulation drifts with pointer sample rate.
      const rect = interaction.kind === 'radius' ? roundedRectOf(interaction.startContent.shapes[interaction.ref.shapeIndex]!.path) : null;
      const previewContent = interaction.kind === 'radius'
        // A corner's grab offset is the press itself, negated, so `target` is the distance dragged.
        ? rect ? withCornerRadius(interaction.startContent, interaction.ref.shapeIndex, draggedCornerRadius(rect, interaction.ref.anchorIndex, { x: 0, y: 0 }, target)) : interaction.startContent
        : interaction.kind === 'anchor'
        ? moveVectorAnchor(interaction.startContent, interaction.ref, target)
        : moveVectorHandle(interaction.startContent, interaction.ref, interaction.kind, target, breakTangent);

      setInteraction({ ...interaction, breakTangent, currentDocument: docPoint, previewContent });
      event.preventDefault();
      return;
    }

    if (interaction?.type === 'pen') {
      // Dragging off the anchor just placed pulls symmetric handles through it,
      // turning a corner point into a smooth one. Releasing without moving leaves
      // the corner alone.
      if (interaction.drag?.pointerId === event.pointerId) {
        const index = interaction.drag.anchorIndex;
        const anchor = interaction.anchors[index];

        if (anchor) {
          const anchors = [...interaction.anchors];
          anchors[index] = penAnchorWithSymmetricHandles(anchor, snapAngleEndpoint(anchor, docPoint, event.shiftKey));
          setInteraction({ ...interaction, anchors, cursor: docPoint });
          event.preventDefault();
          return;
        }
      }

      // Shift keeps the next segment on a multiple of 45°, except onto the first anchor, which closes the path.
      const last = interaction.anchors.at(-1);
      const cursor = last && !penDraftCanClose(interaction.anchors, docPoint, viewport.zoom)
        ? snapAngleEndpoint(last, docPoint, event.shiftKey) : docPoint;
      setInteraction({ ...interaction, cursor });
      event.preventDefault();
      return;
    }

    if (interaction?.type === 'gradient' && interaction.pointerId === event.pointerId) {
      const current = snapAngleEndpoint(interaction.start, docPoint, event.shiftKey);
      setInteraction({ ...interaction, current });
      // Once shown, the pixels follow the line even back inside the click distance; the release decides.
      if (gradientLivePointerId() !== null || gradientPressIsDrag(interaction.pressClient, event)) {
        previewGradient({ start: interaction.start, end: current }, event.pointerId);
      }
      event.preventDefault();
    }
  };

  const endPointer = (event: PointerEvent<HTMLElement>, cancelledBecauseHidden = false) => {
    // The view ends where the last move put it, before the pan or pinch below lets go.
    dragViewRef.current?.flush();
    if (brushAdjust.end(event)) {
      syncModifierKeys(event.shiftKey, event.altKey);
      updateCursor(getLocalPoint(event.clientX, event.clientY));
      event.preventDefault();
      return;
    }
    const pickerDrag = pickerDragRef.current?.pointerId === event.pointerId ? pickerDragRef.current : null;
    if (pickerDrag) {
      pickerDragRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      const release = screenToDocument(getLocalPoint(event.clientX, event.clientY));
      const picked = event.type === 'pointerup' && !cancelledBecauseHidden && !tabOperationBusyRef.current
        && (runPicker(release, pickerDrag.background, undefined)
          || (pickerDrag.lastDocPoint !== null && runPicker(pickerDrag.lastDocPoint, pickerDrag.background, undefined)));
      if (!picked && pickerDrag.lastDocPoint !== null) pickerDrag.preview(pickerDrag.original);
      // Alt may have come up during a temporary Eyedropper drag.
      if (activeTool !== 'picker' && !modifierKeysRef.current.altKey) hidePickerLoupe();
    }
    if ((event.type === 'pointercancel' || tabOperationBusyRef.current)
      && lassoTracePressRef.current?.pointerId === event.pointerId) {
      lassoTracePressRef.current = null;
      lassoTraceClickRef.current = null;
    }
    const askSpotPress = askSpotPressRef.current?.pointerId === event.pointerId ? askSpotPressRef.current : null;
    if (askSpotPress) askSpotPressRef.current = null;
    if (tabOperationBusyRef.current) {
      straightPaintGesture?.retire();
      zoomRegionGesture?.cancel();
      abandonPointerSessionsForBusyTab(event);
      event.preventDefault();
      return;
    }

    const scrub = zoomScrubRef.current;
    if (scrub?.pointerId === event.pointerId) {
      zoomScrubRef.current = null;
      if (event.type === 'pointerup' && !scrub.moved) zoomStepAt('out', scrub);
      event.preventDefault();
      return;
    }
    const zoomPress = zoomPressRef.current;
    if (zoomPress?.pointerId === event.pointerId) {
      zoomPressRef.current = null;
      const released = getLocalPoint(event.clientX, event.clientY);
      // A press that never left its spot is a click: retire the frame and zoom
      // in as a click always has. A frame Escape already retired stays retired.
      if (event.type === 'pointerup' && isZoomClick(zoomPress, released) && zoomRegionGesture?.cancel(event.pointerId)) {
        zoomRegionGesture.end(event, screenToDocument(released), false);
        zoomStepAt('in', zoomPress);
        event.preventDefault();
        return;
      }
    }
    if (zoomRegionGesture?.end(event, screenToDocument(getLocalPoint(event.clientX, event.clientY)),
      event.pointerType === 'touch' && touchGesturePointerIdsRef.current.has(event.pointerId))) {
      if (event.pointerType === 'touch') touchPointersRef.current.delete(event.pointerId);
      event.preventDefault();
      return;
    }

    // Settle any coalesced drag preview before this handler commits. The move
    // commit reads `document` back out of the store, and a frame still pending
    // here would otherwise either be missed by that read or land *after* the
    // commit and overwrite it.
    flushPreviewDocument();
    if (event.pointerType === 'touch') {
      const wasGesturePointer = touchGesturePointerIdsRef.current.has(event.pointerId);
      touchPointersRef.current.delete(event.pointerId);
      touchGesturePointerIdsRef.current.delete(event.pointerId);

      if (wasGesturePointer) {
        const pinch = pinchRef.current;
        if (pinch?.pointerIds.includes(event.pointerId)) {
          pinchRef.current = null;
        }

        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }

        event.preventDefault();
        return;
      }
    }

    if (askSpotPress) {
      const point = getLocalPoint(event.clientX, event.clientY);
      if (!cancelledBecauseHidden && !askSpotPress.dragged && event.type === 'pointerup' && activeTool === 'heal'
        && useEditorStore.getState().document === askSpotPress.document
        && Math.hypot(point.x - askSpotPress.start.x, point.y - askSpotPress.start.y) <= 6) {
        ports.markAskSpot?.(askSpotPress.mark);
      }
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    const guideDrag = guideDragRef.current;

    if (guideDrag && guideDrag.pointerId === event.pointerId) {
      guideDragRef.current = null;
      setGuideDraft(null);

      const currentDocument = useEditorStore.getState().document;
      const cancelled = event.type === 'pointercancel';
      // Only the guide's own axis decides: the pointer may wander over the
      // pasteboard beside the photo without dropping or deleting the guide.
      const insideDocument = !guideDrag.discard && Boolean(
        currentDocument &&
        guidePositionInBounds(guideDrag.orientation, guideDrag.position, currentDocument),
      );

      if (!cancelled && currentDocument) {
        if (guideDrag.guideId === null) {
          setSelectedGuideId(insideDocument ? addGuide(guideDrag.orientation, guideDrag.position) : null);
        } else if (!insideDocument) {
          deleteGuide(guideDrag.guideId);
          setSelectedGuideId(null);
        } else {
          moveGuide(guideDrag.guideId, guideDrag.position);
          setSelectedGuideId(guideDrag.guideId);
        }
      }

      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }

      event.preventDefault();
      return;
    }

    const pan = panRef.current;

    if (pan && pan.pointerId === event.pointerId) {
      panRef.current = null;
      setIsPanning(false);

      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }

      return;
    }

    const hidden = event.type !== 'pointercancel' && (cancelledBecauseHidden || drawableStrokeIsHidden(event.pointerId));
    const cancelled = event.type === 'pointercancel' || hidden;
    const selectionMove = selectionMoveRef.current;
    if (selectionMove?.pointerId === event.pointerId) {
      selectionMoveRef.current = null;
      const store = useEditorStore.getState();
      // The release supplies the endpoint if the browser skipped the last move.
      const delta = event.type === 'pointerup'
        ? selectionMoveDelta(selectionMove.selection, selectionMove.start, screenToDocument(getLocalPoint(event.clientX, event.clientY)))
        : selectionMove.delta;
      // One History step, and only if the press's document and selection are
      // still the live ones. A press that never moved commits nothing.
      if (!cancelled && (delta.x !== 0 || delta.y !== 0) && store.document === selectionMove.document
        && store.document.selection === selectionMove.selection) {
        store.setSelectionDirect(translateSelectionMask(selectionMove.selection, delta), 'Move selection');
      }
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    if (quickSelect.end(event, cancelled)) {
      event.preventDefault();
      return;
    }
    const live = interactionRef.current;
    if (live?.type === 'gradient') {
      if (live.pointerId !== event.pointerId) return;
      const released = !cancelled && event.type === 'pointerup';
      const drawn = released && gradientPressIsDrag(live.pressClient, event);
      retireGradientGesture(event.pointerId, drawn);
      // The release event supplies the endpoint if the browser skipped a move.
      if (drawn) {
        const end = snapAngleEndpoint(live.start, screenToDocument(getLocalPoint(event.clientX, event.clientY)), event.shiftKey);
        commitGradient({ start: live.start, end }, live);
      } else if (released) {
        // A plain click puts the last gradient's handles away.
        gradientControls.finish();
      }
      return;
    }
    if (rolledBackStrokeRef.current?.pointerId === event.pointerId) rolledBackStrokeRef.current = null;
    releasingStrokeRef.current = !cancelled;
    // Cleared in a microtask as well, so a finish that throws cannot leave releases exempt for good.
    queueMicrotask(() => { releasingStrokeRef.current = false; });
    if (cancelled) {
      if (healStrokeRef.current?.pointerId === event.pointerId) cancelHealStroke();
      straightPaintGesture?.retire();
      const bridge = useEditorStore.getState().resourceBridge;
      const stroke = strokeRef.current;
      const clone = cloneRef.current;
      const convolve = convolveRef.current;
      const smudge = smudgeRef.current;
      const liquify = liquifyRef.current;

      if (stroke?.pointerId === event.pointerId) {
        if (stroke.targetKind === 'mask') {
          bridge?.restoreMask(stroke.backupId, stroke.layerId);
        } else {
          bridge?.restoreLayer(stroke.backupId, stroke.layerId);
        }
        bridge?.disposeBackup(stroke.backupId);
        strokeRef.current = null;
      }

      if (clone?.pointerId === event.pointerId) {
        bridge?.restoreLayer(clone.backupId, clone.layerId);
        clone.sourceSnapshot?.dispose();
        bridge?.disposeBackup(clone.backupId);
        cloneRef.current = null;
      }

      if (convolve?.pointerId === event.pointerId) {
        bridge?.restoreLayer(convolve.backupId, convolve.layerId);
        convolve.sourceSnapshot?.dispose();
        bridge?.disposeBackup(convolve.backupId);
        convolveRef.current = null;
      }

      if (smudge?.pointerId === event.pointerId) {
        bridge?.restoreLayer(smudge.backupId, smudge.layerId);
        smudge.sourceSnapshot?.dispose();
        bridge?.disposeBackup(smudge.backupId);
        smudgeRef.current = null;
      }

      if (liquify?.pointerId === event.pointerId) {
        bridge?.restoreLayer(liquify.backupId, liquify.layerId);
        bridge?.disposeBackup(liquify.backupId);
        liquifyRef.current = null;
      }

      // A cancelled quick-mask stroke needs no bridge work: nothing was
      // written anywhere, so discarding the session also discards the stroke.
      finishQuickMaskPaint(event.pointerId, true);

      dirtyRef.current = true;
      if (hidden) showToast(HIDDEN_DRAWABLE_EDIT_NOTICE, 'info');
    } else {
      finishQuickMaskPaint(event.pointerId, false);
      try {
        finishPaint(event.pointerId);
      } catch (error) {
        straightPaintGesture?.retire();
        throw error;
      }
      const healing = healStrokeRef.current;
      if (healing?.pointerId === event.pointerId) {
        const complete = () => {
          healing.retirePending?.();
          if (healStrokeRef.current !== healing) return;
          const diff = healing.tiles.diff();
          flushHealRefusal();
          if (healStrokeRef.current !== healing) return;
          healStrokeRef.current = null;
          if (diff.before.length) {
            try {
              straightPaintGesture?.publishing(event.pointerId);
              const witness = commitRegionTileCommand('Healing brush', healing.target, diff, { consumesFreshCanvas: true });
              straightPaintGesture?.settle(event.pointerId, witness, healing.endpoint);
              if (!witness) healing.bridge.restoreDrawableTilesChecked!(healing.target.layer.id, 'layer', diff.before, diff.after);
            } catch (error) {
              if (useEditorStore.getState().document === healing.document) {
                healing.bridge.restoreDrawableTilesChecked!(healing.target.layer.id, 'layer', diff.before, diff.after);
              }
              throw error;
            }
          } else straightPaintGesture?.settle(event.pointerId, null, healing.endpoint);
        };
        if (healing.dabs.pending) {
          const pending = { settleSync: () => healing.dabs.settleSync(), cancel: cancelHealStroke };
          pendingAsyncCommitRef.current = pending;
          const unregister = registerPendingRasterCommit(pending.settleSync);
          healing.retirePending = () => {
            unregister();
            if (pendingAsyncCommitRef.current === pending) pendingAsyncCommitRef.current = null;
          };
        }
        healing.dabs.release(complete);
      }
      if (finishClone(event.pointerId)) dirtyRef.current = true;
      if (finishConvolve(event.pointerId)) dirtyRef.current = true;
      if (finishSmudge(event.pointerId)) dirtyRef.current = true;
      if (finishLiquify(event.pointerId)) dirtyRef.current = true;
    }
    releasingStrokeRef.current = false;

    const move = moveRef.current;

    if (move && move.pointerId === event.pointerId) {
      const after = useEditorStore.getState().document;
      moveRef.current = null;

      if (cancelled) {
        restoreDragStartDocument(move.before);
      } else if (after && after !== move.before) {
        const ownedAfter = claimDragPreviewForCommit(move.before);
        if (ownedAfter) {
          // `ownedAfter` is the exact last preview object this drag published,
          // so no same-document History or automation edit can be overwritten
          // while rebasing the drag-start predecessor for the commit.
          const movedLayer = findLayerById(move.before.layers, move.layerId);
          commitDocumentChange(moveHistoryLabel(move.before, movedLayer, move.offsets, 'Move'), move.before, ownedAfter);
        }
      }
    }

    syncModifierKeys(event.shiftKey, event.altKey);
    if (cancelledSelectionPointerIdRef.current === event.pointerId) {
      cancelledSelectionPointerIdRef.current = null;
      marqueeGestureRef.current = null;
      lassoGestureRef.current = null;
      setInteraction(null);
      return;
    }

    // A Draw Horizon line or a turn that did not end in a release on the Crop
    // tool puts back the angle it started from; the box stays.
    const heldTurn = interaction?.type === 'crop' ? interaction.horizon ?? interaction.turn : undefined;
    if (interaction?.type === 'crop' && heldTurn?.pointerId === event.pointerId
      && (cancelled || event.type !== 'pointerup' || activeTool !== 'crop')) {
      setInteraction({ ...interaction, angle: heldTurn.baseAngle, horizon: undefined, turn: undefined });
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      return;
    }

    // A crop drag the browser took away is undone like Escape: the box it started from stays.
    if (cancelled && interaction?.type === 'crop' && interaction.drag?.pointerId === event.pointerId && activeTool === 'crop') {
      const prior = cancelledCropDragRect(interaction.drag);
      setInteraction(prior ? { ...interaction, current: rectCenter(prior), rect: prior, drag: undefined } : null);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      return;
    }

    if (cancelled && interaction) {
      marqueeGestureRef.current = null;
      lassoGestureRef.current = null;
      if (interaction.type === 'transform') {
        restoreDragStartDocument(interaction.before);
      }
      if (interaction.type === 'lasso' && interaction.mode === 'ring-assist') {
        // A lost pointer is not a ring. Clearing here is what keeps a cancelled
        // gesture from leaving a staged ring behind for the next press to
        // "accept" (cr7 § 3.4: cancel clears the transient candidate).
        circleItRingRef.current?.onRingCleared();
        circleItRingRef.current?.onRingCancelled?.();
      }
      setInteraction(null);
    } else if (interaction?.type === 'text-placement' && interaction.pointerId === event.pointerId) {
      const bounded = interaction.rect.w * viewport.zoom >= 4 && interaction.rect.h * viewport.zoom >= 4;
      beginInlineTextPlacement?.(bounded ? interaction.rect : { ...interaction.rect, ...interaction.press }, bounded);
      setInteraction(null);
    } else if (interaction?.type === 'transform' && interaction.set) {
      commitSetTransform(interaction);
    } else if (interaction?.type === 'transform' && interaction.startCorners) {
      commitQuadTransform(interaction);
    } else if (interaction?.type === 'transform' && interaction.mode === 'rotate') {
      commitRotation(interaction);
    } else if (interaction?.type === 'transform' && interaction.mode === 'scale') {
      // A drag commits the box its last move previewed, so pressing or letting
      // go of Shift between that move and the release cannot reshape it. A
      // press still pending is a click and commits nothing, unless the release
      // itself is past jitter: the browser skipped the last move, so the
      // release supplies the endpoint.
      const rect = !interaction.pendingPressClient
        ? interaction.rect
        : transformBoxPressIsDrag(interaction, event.clientX, event.clientY)
          ? normalizedRect(interaction.start, screenToDocument(getLocalPoint(event.clientX, event.clientY)), event.shiftKey, false)
          : null;
      if (rect && rectHasArea(rect)) {
        commitTransform(rect);
      } else {
        setInteraction(null);
      }
    } else if (document && interaction?.type === 'marquee') {
      const liveMarquee = interactionRef.current?.type === 'marquee' ? interactionRef.current : interaction;
      const combineMode = marqueeGestureRef.current?.latchedMode ?? toolOptions.selectionMode;
      marqueeGestureRef.current = null;
      const clampedRect = clampRectToDocument(liveMarquee.rect, document);

      if (rectHasArea(clampedRect)) {
        const selection = toolOptions.marqueeShape === 'ellipse'
          ? rasterizeEllipse(liveMarquee.rect, { width: document.width, height: document.height, antialias: true })
          : rasterizeRectangle(snapRectToPixels(clampedRect, document), { width: document.width, height: document.height, antialias: false });
        if (selection.bounds) {
          applySelection(
            applyFeatherRadius(selection, toolOptions.featherRadius, true),
            combineMode,
            'Marquee select',
          );
        } else if (!cancelled && combineMode === 'replace' && document.selection) {
          useEditorStore.getState().selectNone();
        }
      } else if (!cancelled && combineMode === 'replace' && document.selection) {
        // A plain click that drew nothing lets go of the selection.
        useEditorStore.getState().selectNone();
      }

      setInteraction(null);
    } else if (circleItRingGestureFinishedV1(document, interaction)) {
      // CR7 Cut 2's one behavioural difference from freehand: this branch calls
      // nothing that mutates — no selection publish, no history entry, no
      // capability. It hands the finished path to the review surface and ends
      // the gesture.
      const staged: readonly PointShape[] = interaction?.type === 'lasso' ? interaction.points : [];
      setInteraction(null);
      if (staged.length >= 3) {
        circleItRingRef.current?.onRingStaged(staged.map((point) => ({ x: point.x, y: point.y })));
      } else {
        // A tap is not a ring: fewer than three points cannot enclose an area.
        circleItRingRef.current?.onRingCleared();
        circleItRingRef.current?.onRingCancelled?.();
      }
    } else if (document && interaction?.type === 'lasso' && interaction.mode === 'freehand') {
      const combineMode = combineModeWithSelection(effectiveLassoCombineMode(
        lassoGestureRef.current,
        { shiftKey: event.shiftKey, altKey: event.altKey },
        toolOptions.selectionMode,
      ), Boolean(document.selection?.bounds));
      lassoGestureRef.current = null;
      if (lassoPressIsClick(interaction.points, viewport.zoom)) {
        // A plain click lets go of the selection; a combining click changes nothing.
        if (!cancelled && combineMode === 'replace' && document.selection) useEditorStore.getState().selectNone();
      } else if (interaction.points.length >= 3) {
        const selection = rasterizePolygon(interaction.points, { width: document.width, height: document.height, antialias: true });
        if (selection.bounds) {
          applySelection(
            applyFeatherRadius(selection, toolOptions.featherRadius, true),
            combineMode,
            'Lasso select',
          );
        } else if (!cancelled && combineMode === 'replace' && document.selection) {
          useEditorStore.getState().selectNone();
        }
      }

      setInteraction(null);
    } else if (interaction?.type === 'shape') {
      if (!cancelled) {
        commitShapeLayer(interaction.rect);
      }

      setInteraction(null);
    } else if (interaction?.type === 'pen') {
      // The pen gesture survives pointerup: only the handle drag ends here, so the
      // next click keeps extending the same path.
      setInteraction(cancelled ? null : { ...interaction, drag: undefined });
    } else if (interaction?.type === 'vectorEdit') {
      if (interaction.pointerId === event.pointerId) {
        const store = useEditorStore.getState();
        const liveLayer = activeLayerOf(store.document);
        const stillOwnsSource = store.activeTool === 'directSelect'
          && liveLayer?.id === interaction.layerId
          && liveLayer.vector === interaction.startContent;

        if (stillOwnsSource && interaction.previewContent !== interaction.startContent) {
          // The single commit door: it validates all-or-nothing, refuses locked
          // layers, and re-rasterizes on both the do and the undo hook, so one
          // drag is exactly one named History entry.
          store.updateVectorContent(
            interaction.layerId,
            interaction.previewContent,
            interaction.kind === 'radius' ? 'Edit corner radius' : interaction.kind === 'anchor' ? 'Move anchor' : 'Move handle',
          );
        }

        setInteraction(null);
      }
    } else if (interaction?.type === 'crop') {
      if (interaction.horizon?.pointerId === event.pointerId) {
        // Too short to be a line: the mode stays on for another try.
        const { proposed } = interaction.horizon;
        setInteraction(proposed === undefined ? { ...interaction, horizon: undefined } : { ...interaction, angle: proposed, horizon: undefined, drawHorizon: false });
      }
      if (interaction.turn?.pointerId === event.pointerId) setInteraction({ ...interaction, turn: undefined });
      const rect = document ? clampRectToDocument(interaction.rect, document) : interaction.rect;
      const drag = interaction.drag?.pointerId === event.pointerId ? interaction.drag : null;
      const isClick = drag && (drag.kind === 'draw'
        ? !rectHasArea(rect) || Math.max(rect.w, rect.h) * viewport.zoom < CROP_CLICK_SLOP
        : interaction.current.x === drag.start.x && interaction.current.y === drag.start.y);

      if (isClick) {
        // A click draws and moves nothing, so the box that was there stays, whole.
        const prior = cancelledCropDragRect(drag);
        setInteraction(prior ? { ...interaction, current: rectCenter(prior), rect: prior, drag: undefined } : null);
      } else if (!rectHasArea(rect)) {
        setInteraction(null);
      } else if (drag) {
        setInteraction({
          ...interaction,
          current: rectCenter(rect),
          rect,
          drag: undefined,
        });
      }
    }

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  // A crop drag in flight is undone alone and the box it started from stays. Mid-line or mid-turn puts
  // the angle back; Draw Horizon armed leaves the mode. With none of these, the box is discarded.
  // Undo gets back the way to restore a discarded box; Escape has no use for it.
  const cancelCropStep = useCallback((live: Extract<CanvasInteraction, { type: 'marquee' | 'crop' }>): RestoreCanvasDraft | void => {
    const held = live.horizon ?? live.turn;
    const pointerId = live.drag?.pointerId ?? held?.pointerId;
    if (pointerId !== undefined && containerRef.current?.hasPointerCapture(pointerId)) {
      containerRef.current.releasePointerCapture(pointerId);
    }
    let next = null as CanvasInteraction;
    if (live.drag) {
      const restored = cancelledCropDragRect(live.drag);
      next = restored ? { ...live, current: rectCenter(restored), rect: restored, drag: undefined } : null;
    } else if (held) {
      next = { ...live, angle: held.baseAngle, horizon: undefined, turn: undefined };
    } else if (live.drawHorizon) {
      next = { ...live, drawHorizon: false };
    }
    interactionRef.current = next;
    setInteraction(next);
    const from = useEditorStore.getState().document;
    if (next || live.drag || !from) return;
    return () => {
      const target = useEditorStore.getState().document;
      // The box belongs to Crop; another tool would put it away again.
      if (interactionRef.current || useEditorStore.getState().activeTool !== 'crop' || target?.id !== from.id || target.width !== from.width || target.height !== from.height) return false;
      interactionRef.current = live;
      setInteraction(live);
      return true;
    };
  }, [containerRef, interactionRef, setInteraction]);

  /** Drops a drag that has committed nothing: its release then finds nothing to do. */
  const dropDrag = useCallback((live: Extract<CanvasInteraction, { type: 'marquee' | 'crop' | 'shape' | 'text-placement' | 'vectorEdit' | 'lasso' }>) => {
    if (live.type === 'shape' || live.type === 'text-placement') {
      if (containerRef.current?.hasPointerCapture(live.pointerId)) containerRef.current.releasePointerCapture(live.pointerId);
    } else if (live.type === 'lasso') {
      if (live.mode === 'ring-assist') {
        circleItRingRef.current?.onRingCleared();
        circleItRingRef.current?.onRingCancelled?.();
      }
      cancelledSelectionPointerIdRef.current = lassoGestureRef.current?.pointerId ?? null;
      lassoGestureRef.current = null;
    } else if (live.type === 'marquee') {
      cancelledSelectionPointerIdRef.current = live.drag?.pointerId ?? null;
      marqueeGestureRef.current = null;
      if (brushCursorRef.current) brushCursorRef.current = { ...brushCursorRef.current };
    }
    interactionRef.current = null;
    setInteraction(null);
  }, [brushCursorRef, containerRef, interactionRef, setInteraction]);

  const undoDraftStep = useCallback((): RestoreCanvasDraft | void => {
    const live = interactionRef.current;
    const stepped = steppedDraft(live);
    if (stepped) return takeBackPoint(stepped);
    if (live?.type === 'crop') return cancelCropStep(live);
    else if (live?.type === 'transform') cancelActiveTransform(live);
    else if (live?.type === 'gradient') cancelPaintGesture(live.pointerId);
    else if (live && live.type !== 'pen' && live.type !== 'magneticLasso') dropDrag(live);
  }, [cancelActiveTransform, cancelCropStep, cancelPaintGesture, dropDrag, interactionRef, takeBackPoint]);

  // Undo weighs the draft's newest step against the newest document edit, so it hears of every change.
  useLayoutEffect(() => noteCanvasDraft(canvasDraftOf(interaction)), [interaction]);
  useEffect(() => registerCanvasDraftUndo({
    read: () => canvasDraftOf(interactionRef.current),
    stepBack: undoDraftStep,
  }), [interactionRef, undoDraftStep]);
  useCanvasDragUndo({
    containerRef,
    readDraft: () => canvasDraftOf(interactionRef.current),
    draftIdentity: () => interactionRef.current,
    draftOwnsPress: () => steppedDraft(interactionRef.current) !== null && !panRef.current && !guideDragRef.current,
    dropDraftDrag: undoDraftStep,
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Keys on Hub tiles and panes reach this listener outside editable controls.
      if (editorSurfaceKeysSuspended() || isAutomationWorkspaceTarget(event.target) || isEditableTarget(event.target)) {
        return;
      }
      if (!event.isComposing && event.keyCode !== 229 && spacePressedRef.current) straightPaintGesture?.leave();
      if (event.defaultPrevented) return;
      if ((event.key === 'Enter' || event.key === 'Escape')
        && event.target instanceof Element && event.target.closest('[data-crop-preview="true"]')) return;

      if (event.key !== 'Escape' && !event.isComposing && event.keyCode !== 229) {
        straightPaintGesture?.shift(event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
          && !spacePressedRef.current && event.code !== 'Space');
      }

      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && zoomScrubRef.current) {
        const { camera, moved, pointerId } = zoomScrubRef.current;
        zoomScrubRef.current = null;
        if (moved) useEditorStore.getState().setViewport(camera);
        if (containerRef.current?.hasPointerCapture?.(pointerId)) containerRef.current.releasePointerCapture(pointerId);
        event.preventDefault();
        return;
      }

      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && zoomRegionGesture?.cancel()) {
        event.preventDefault();
        return;
      }

      // An Eyedropper drag: Escape puts back the colour shown before the press
      // and the release that follows picks nothing.
      const pickerDrag = pickerDragRef.current;
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && pickerDrag) {
        pickerDragRef.current = null;
        if (pickerDrag.lastDocPoint) pickerDrag.preview(pickerDrag.original);
        const pickerContainer = containerRef.current;
        if (pickerContainer?.hasPointerCapture?.(pickerDrag.pointerId)) pickerContainer.releasePointerCapture(pickerDrag.pointerId);
        hidePickerLoupe();
        event.preventDefault();
        return;
      }

      if (event.key === 'Escape' && selectionMathLoadFinishRef.current) {
        clearWandPreview();
        selectionMathLoadEpochRef.current += 1;
        selectionMathLoadFinishRef.current();
        event.preventDefault();
        return;
      }

      if (event.key === 'Escape' && wandSelectAbortRef.current) {
        cancelActiveWandSelectRef.current();
        event.preventDefault();
        return;
      }

      if (event.key === 'Escape' && activeTool === 'wand' && wandPreviewLastPointRef.current) {
        clearWandPreview();
        event.preventDefault();
        return;
      }

      // Secondary path only. The layer picker is a real Radix menu now
      // (`LayerPickerMenu` in `CanvasView.tsx`), it takes focus when it opens,
      // and it owns Escape itself — and once focus is inside it this listener
      // has already bailed above, because `[role="menu"]` is one of
      // `isEditableTarget`'s boundaries. This branch survives for the case where
      // the picker is open while focus is still out on the canvas.
      if (event.key === 'Escape' && layerPicker) {
        setLayerPicker(null);
        event.preventDefault();
        return;
      }

      // Escape mid guide drag leaves the guides as they were.
      const liveGuideDrag = guideDragRef.current;
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && liveGuideDrag) {
        guideDragRef.current = null;
        setGuideDraft(null);
        const container = containerRef.current;
        if (container?.hasPointerCapture(liveGuideDrag.pointerId)) container.releasePointerCapture(liveGuideDrag.pointerId);
        event.preventDefault();
        return;
      }

      if (selectedGuideId) {
        const currentDocument = useEditorStore.getState().document;
        const guide = currentDocument?.guides.find((candidate) => candidate.id === selectedGuideId) ?? null;

        if (!currentDocument || !guide) {
          setSelectedGuideId(null);
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
          deleteGuide(guide.id);
          setSelectedGuideId(null);
          event.preventDefault();
          return;
        } else if (event.key === 'Escape') {
          setSelectedGuideId(null);
          event.preventDefault();
          return;
        } else {
          const direction = guide.orientation === 'vertical'
            ? event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
            : event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;

          if (direction !== 0) {
            const guides = nudgeGuide(currentDocument.guides, guide.id, direction * (event.shiftKey ? 10 : 1), currentDocument);

            if (guides) {
              const topKey = useEditorStore.getState().history.undoStack.at(-1)?.coalesceKey ?? null;
              let run = guideNudgeRunRef.current;

              if (!run || run.key !== topKey || run.guideId !== guide.id) {
                run = { key: createId('guide-nudge'), guideId: guide.id, undoDocument: currentDocument };
                guideNudgeRunRef.current = run;
              }

              commitDocumentChange('Move guide', currentDocument, bumpRevision({ ...currentDocument, guides }),
                { coalesceKey: run.key, undoDocument: run.undoDocument });
            }

            event.preventDefault();
            return;
          }
        }
      }

      const liveInteraction = interactionRef.current;
      if (event.key === 'Escape' && liveInteraction?.type === 'gradient') {
        cancelPaintGesture(liveInteraction.pointerId);
        event.preventDefault();
        return;
      }
      // Escape drops a handle drag, and otherwise puts the handles away; the gradient stays. Enter does the same.
      if ((event.key === 'Escape' || (event.key === 'Enter' && !event.repeat)) && activeTool === 'gradient'
        && !event.isComposing && event.keyCode !== 229 && !liveInteraction
        && !(event.key === 'Enter' && event.target instanceof Element && event.target.closest('button'))) {
        // The handles are about to go; a focused one leaves the keyboard with the canvas.
        const focusCanvas = !gradientControls.isDragging()
          && globalThis.document.activeElement?.closest('[data-gradient-line]') != null;
        if (gradientControls.finish()) {
          if (focusCanvas) containerRef.current?.focus(CANVAS_PRESS_FOCUS);
          event.preventDefault();
          return;
        }
      }
      if (liveInteraction?.type === 'magneticLasso') {
        if (event.key === 'Escape') {
          finishLassoTrace();
          releaseMagneticSession();
          event.preventDefault();
          return;
        }

        if (event.key === 'Enter') {
          // One anchor encloses nothing: keep it rather than throw the trace away.
          if (liveInteraction.anchors.length >= 2) commitMagneticLasso(liveInteraction);
          event.preventDefault();
          return;
        }
      }

      // Backspace takes back the last Pen anchor or lasso point, whatever was edited since; Redo puts it back.
      const stepped = steppedDraft(liveInteraction);
      if ((event.key === 'Backspace' || event.key === 'Delete') && stepped) {
        takeBackCanvasDraft(() => takeBackPoint(stepped, event.shiftKey));
        event.preventDefault();
        return;
      }

      // Pen keys mirror the magnetic lasso: Escape abandons, Enter commits what is there.
      if (interaction?.type === 'pen') {
        if (event.key === 'Escape') {
          setInteraction(null);
          event.preventDefault();
          return;
        }

        if (event.key === 'Enter') {
          commitPenPath(interaction);
          event.preventDefault();
          return;
        }
      }

      // A Direct Selection drag previews entirely inside the interaction —
      // nothing has been committed — so Escape abandons it with NO History
      // entry, matching crop, transform, and the pen draft.
      if (event.key === 'Escape' && interaction?.type === 'vectorEdit') {
        dropDrag(interaction);
        event.preventDefault();
        return;
      }

      // With no drag to abandon, Escape lets go of the selected anchor.
      if (event.key === 'Escape' && activeTool === 'directSelect' && !interaction
        && !event.isComposing && event.keyCode !== 229 && useEditorStore.getState().vectorSelection) {
        useEditorStore.getState().setVectorSelection(null);
        event.preventDefault();
        return;
      }

      if (event.key === 'Escape' && (interaction?.type === 'shape' || interaction?.type === 'text-placement')) {
        dropDrag(interaction);
        event.preventDefault();
        return;
      }

      if (event.key === 'Escape' && interaction?.type === 'marquee') {
        dropDrag(interaction);
        event.preventDefault();
        return;
      }

      if (event.key === 'Escape' && (lassoTracePressRef.current
        || (liveInteraction?.type === 'lasso' && liveInteraction.mode === 'polygon'))) {
        finishLassoTrace();
        event.preventDefault();
        return;
      }

      const liveSelectionMove = selectionMoveRef.current;
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && liveSelectionMove) {
        selectionMoveRef.current = null;
        const moveContainer = containerRef.current;
        if (moveContainer?.hasPointerCapture(liveSelectionMove.pointerId)) moveContainer.releasePointerCapture(liveSelectionMove.pointerId);
        event.preventDefault();
        return;
      }

      // A layer drag in flight: Escape puts the layer back and the release
      // that follows finds no drag to commit.
      const liveMove = moveRef.current;
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && liveMove) {
        moveRef.current = null;
        restoreDragStartDocument(liveMove.before);
        const moveContainer = containerRef.current;
        if (moveContainer?.hasPointerCapture(liveMove.pointerId)) moveContainer.releasePointerCapture(liveMove.pointerId);
        dirtyRef.current = true;
        event.preventDefault();
        return;
      }

      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && interaction?.type === 'crop') {
        cancelCropStep(interaction);
        event.preventDefault();
        return;
      }

      if (event.key === 'Escape' && (interaction?.type === 'crop' || interaction?.type === 'transform' || interaction?.type === 'lasso')) {
        if (interaction.type === 'lasso' && interaction.mode === 'ring-assist') {
          circleItRingRef.current?.onRingCleared();
          circleItRingRef.current?.onRingCancelled?.();
        }
        if (interaction.type === 'transform') {
          cancelActiveTransform(interaction);
        } else {
          if (interaction.type === 'lasso') {
            cancelledSelectionPointerIdRef.current = lassoGestureRef.current?.pointerId ?? null;
            lassoGestureRef.current = null;
            interactionRef.current = null;
          }
          setInteraction(null);
        }
        event.preventDefault();
        return;
      }

      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        if (brushAdjust.cancel() || cancelPaintGesture() || cancelLiveStroke() || quickSelect.cancel() || straightPaintGesture?.retire()) {
          event.preventDefault();
          return;
        }
      }

      if (event.key === 'Enter' && interaction?.type === 'crop') {
        if (event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.target instanceof Element && event.target.closest('button')) return;
        event.preventDefault();
        if (!event.repeat) commitCropPreview();
        return;
      }

      // Option and Control with an arrow belong to other things (alternatives, desktops): neither nudges.
      const plainArrow = !event.altKey && !event.ctrlKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key);
      if (interaction?.type === 'crop' && plainArrow) {
        const currentDocument = useEditorStore.getState().document;

        if (!currentDocument) {
          return;
        }

        const rect = cropOutputRect(interaction.rect, currentDocument, interaction.angle ?? 0, interaction.constrain !== false);

        if (!rectHasArea(rect)) {
          return;
        }

        const amount = event.shiftKey ? 10 : 1;
        const dx = event.key === 'ArrowLeft' ? -amount : event.key === 'ArrowRight' ? amount : 0;
        const dy = event.key === 'ArrowUp' ? -amount : event.key === 'ArrowDown' ? amount : 0;
        const nextRect = interaction.angle && interaction.constrain !== false
          ? moveConstrainedRotatedCrop(rect, dx, dy, currentDocument, interaction.angle)
          : moveRectWithinBounds(rect, dx, dy, { width: currentDocument.width, height: currentDocument.height });
        setInteraction({
          ...interaction,
          current: rectCenter(nextRect),
          rect: nextRect,
          drag: undefined,
        });
        setCropHoverTarget('move');
        event.preventDefault();
        return;
      }

      if (event.key === 'Enter' && interaction?.type === 'transform') {
        commitActiveTransform(interaction);
        event.preventDefault();
        return;
      }

      if (event.key === 'Enter' && liveInteraction?.type === 'lasso' && liveInteraction.mode === 'polygon') {
        // Too few corners to enclose an area: keep them rather than throw the trace away.
        if (liveInteraction.points.length >= 3) commitPolygonLasso(liveInteraction.points);
        event.preventDefault();
        return;
      }

      // Delete or Backspace removes the selected anchor, as the Properties button does.
      if (
        activeTool === 'directSelect' && !interaction && (event.key === 'Delete' || event.key === 'Backspace')
        && !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
      ) {
        const state = useEditorStore.getState();
        if (activeLayerOf(state.document)?.vector && state.vectorSelection) {
          event.preventDefault();
          // Settle pending pixels first so Undo of the delete cannot revert them.
          flushPendingRasterCommit();
          const store = useEditorStore.getState();
          const layer = activeLayerOf(store.document);
          const ref = store.vectorSelection;
          if (!layer?.vector || !ref || layer.locked) return;
          const next = deleteVectorAnchor(layer.vector, ref);
          if (next) store.updateVectorContent(layer.id, next, 'Delete anchor');
          else showToast(DELETE_VECTOR_ANCHOR_BLOCKED, 'info');
          return;
        }
      }

      if ((event.key === 'Delete' || event.key === 'Backspace') && !event.repeat && !event.shiftKey && !interaction) {
        // A layer or selection drag lives outside `interaction`; filling under
        // it would commit the live drag preview as the fill's before-document.
        // A live stroke is still writing pixels; a fill under it is refused.
        if (moveRef.current || selectionMoveRef.current || liveStrokePointerId() !== null) {
          event.preventDefault();
          return;
        }
        flushPendingRasterCommit();
        const currentDocument = useEditorStore.getState().document;
        const command = event.metaKey || event.ctrlKey;
        const isClear = !event.altKey && !command && Boolean(currentDocument?.selection?.bounds);
        const isForegroundFill = event.altKey && !command;
        const isBackgroundFill = command && !event.altKey;

        if (currentDocument && (isClear || isForegroundFill || isBackgroundFill)) {
          if (useEditorStore.getState().quickMaskActive) {
            event.preventDefault();
            showToast(QUICK_MASK_LAYER_EDIT_REFUSAL, 'info');
            return;
          }
          const blocked = fullResolutionBlockReason(currentDocument.id);
          if (blocked) {
            showToast(blocked, 'info');
            event.preventDefault();
            return;
          }
          if (documentDrawableIsHidden(currentDocument)) {
            showToast(HIDDEN_DRAWABLE_EDIT_NOTICE, 'info');
            event.preventDefault();
            return;
          }

          const target = getDrawableTarget();
          if (target && !target.layer.locked) {
            const coverage = eraseCoverageForTarget(target, currentDocument.selection);
            if (coverage) {
              const label = isClear
                ? 'Delete Selected Pixels'
                : isForegroundFill
                  ? 'Fill with Foreground Color'
                  : 'Fill with Background Color';
              const fill = hexToRgba(isBackgroundFill ? backgroundColor : foregroundColor);
              const maskValue = isClear ? 0 : lumaSrgb(fill);
              applySelectionEdit({
                target,
                coverage,
                label,
                color: target.kind === 'mask' ? [maskValue, maskValue, maskValue, 1] : rgbaToLinearTuple(fill),
                erase: isClear,
                options: { consumesFreshCanvas: !isClear && target.kind === 'layer' },
                onApplied: () => { dirtyRef.current = true; },
                onSettled: (witness) => {
                  const committed = useEditorStore.getState().document;
                  if (witness && committed) compositorRef.current?.adoptCachedCompositeRevision(committed);
                },
              });
            }

            return;
          }
        }
      }

      if (
        activeTool === 'directSelect'
        && interaction?.type !== 'vectorEdit'
        && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
      ) {
        const store = useEditorStore.getState();
        const currentDocument = store.document;
        const layer = activeLayerOf(currentDocument);
        const ref = store.vectorSelection;

        if (!currentDocument || !layer?.vector || layer.locked || !ref) {
          return;
        }

        const amount = event.shiftKey ? 10 : 1;
        const dx = event.key === 'ArrowLeft' ? -amount : event.key === 'ArrowRight' ? amount : 0;
        const dy = event.key === 'ArrowUp' ? -amount : event.key === 'ArrowDown' ? amount : 0;
        const next = nudgeVectorAnchorInDocument(layer.vector, layer, ref, { x: dx, y: dy });

        if (!next || next === layer.vector) {
          return;
        }

        // Coalesce the run: while the top of the undo stack still carries this
        // run's key, each press REPLACES that entry and the merged entry
        // undoes to the retained pre-run document. Any interleaved command
        // changes the top key, which starts a fresh run — a stale retained
        // document can never become an undo target.
        const topKey = store.history.undoStack[store.history.undoStack.length - 1]?.coalesceKey ?? null;
        let run = vectorNudgeRunRef.current;

        if (!run || run.key !== topKey) {
          run = { key: createId('vector-nudge'), undoDocument: currentDocument };
          vectorNudgeRunRef.current = run;
        }

        store.updateVectorContent(layer.id, next, 'Nudge anchor', {
          coalesceKey: run.key,
          undoDocument: run.undoDocument,
        });
        event.preventDefault();
        return;
      }

      if (activeTool === 'move' && plainArrow) {
        // Mid-drag, a nudge would commit the live preview and strand the
        // drag's own commit on release.
        if (moveRef.current || selectionMoveRef.current) {
          event.preventDefault();
          return;
        }
        const currentDocument = useEditorStore.getState().document;
        const layer = activeLayerOf(currentDocument);

        if (!currentDocument || !layer || layer.type === 'adjustment') {
          return;
        }

        const editKind = useEditorStore.getState().activeEditTarget?.kind === 'mask' ? 'mask' : 'layer';
        const selection = editKind === 'mask' ? undefined : moveSelectionIds(layer, useEditorStore.getState().selectedLayerIds);
        if (moveRefusedByLock(currentDocument, layer, editKind === 'mask' ? layer.id : undefined, selection)) {
          // The same reason the pointer readout gives a locked layer's drag.
          event.preventDefault();
          showToast(toolPressBlockCopy['move-locked'], 'info');
          return;
        }

        event.preventDefault();
        const blocked = fullResolutionBlockReason(currentDocument.id);
        if (blocked) {
          showToast(blocked, 'info');
          return;
        }

        const amount = event.shiftKey ? 10 : 1;
        const dx = event.key === 'ArrowLeft' ? -amount : event.key === 'ArrowRight' ? amount : 0;
        const dy = event.key === 'ArrowUp' ? -amount : event.key === 'ArrowDown' ? amount : 0;
        const offsets = moveTargetOffsets(currentDocument, layer, editKind === 'mask' ? layer.id : undefined, selection);
        const after = updateMovedLayerOffsets(currentDocument, offsets, dx, dy, editKind === 'mask' ? layer.id : undefined);
        const topKey = useEditorStore.getState().history.undoStack.at(-1)?.coalesceKey ?? null;
        // A different set of moved layers starts a fresh Undo run.
        const runLayerId = selection ? Object.keys(offsets).join(',') : layer.id;
        let run = layerNudgeRunRef.current;

        if (!run || run.key !== topKey || run.layerId !== runLayerId || run.kind !== editKind) {
          run = { key: createId('layer-nudge'), layerId: runLayerId, kind: editKind, undoDocument: currentDocument };
          layerNudgeRunRef.current = run;
        }

        commitDocumentChange(
          moveHistoryLabel(currentDocument, layer, offsets, 'Nudge'),
          currentDocument,
          after,
          { coalesceKey: run.key, undoDocument: run.undoDocument },
        );
      }
    };

    // BUBBLE PHASE IS LOAD-BEARING — do not add `true` or `{ capture: true }`.
    // Every focusable control in the app that owns arrow keys (the dock and
    // pro-split resize separators, ScrubValue, Radix Slider) is protected from
    // the nudge above by exactly one mechanism: it calls preventDefault(),
    // React's root-delegated listener runs first, and the handler bails on
    // `event.defaultPrevented`. On the capture phase this listener would run
    // BEFORE React, defaultPrevented would still be false, and every slider in
    // the app would start moving the active layer — with no type error, no
    // failing test and no console warning. Capture-phase keydown is a normal
    // pattern here (`blockInteractiveShortcut` in AppShell, and CullMode), so
    // this is a realistic edit, not a hypothetical.
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTool, backgroundColor, brushAdjust, brushCursorRef, cancelActiveTransform, cancelCropStep, cancelLiveStroke, cancelPaintGesture, clearWandPreview, commitActiveTransform, commitCropPreview, commitDocumentChange, commitMagneticLasso, commitPenPath, commitPolygonLasso, commitQuadTransform, commitRotation, commitTransform, compositorRef, containerRef, deleteGuide, dirtyRef, dropDrag, finishLassoTrace, foregroundColor, getDrawableTarget, gradientControls, guideDragRef, hidePickerLoupe, interaction, interactionRef, layerPicker, liveStrokePointerId, moveRef, releaseMagneticSession, restoreDragStartDocument, selectedGuideId, selectionMoveRef, setCropHoverTarget, setGuideDraft, setInteraction, setLayerPicker, setSelectedGuideId, showToast, spacePressedRef, straightPaintGesture, takeBackPoint, zoomRegionGesture, quickSelect]);

  const applyWheelStep = (step: WheelStep) => {
    if (step.kind === 'zoom') {
      zoomByAt(step.factor, step);
      return;
    }
    const { viewport: live, document: liveDocument, canvasSize } = useEditorStore.getState();
    if (liveDocument) {
      setViewport(panWithinReach(live, { panX: live.panX + step.dx, panY: live.panY + step.dy }, liveDocument, canvasSize));
    }
  };
  // Each view change re-renders the canvas. The first step shows at once; the rest of a burst share one change per frame.
  const drawWheelFrame = (documentId: string) => {
    wheelFrameRef.current = window.requestAnimationFrame(() => {
      wheelFrameRef.current = 0;
      const queue = wheelQueueRef.current;
      wheelQueueRef.current = [];
      const live = useEditorStore.getState();
      // Fit pressed, another photo opened or a tab switch under way: the steps were aimed at a view that is gone.
      if (!queue.length || tabOperationBusyRef.current || live.viewportFollowsCanvas || live.document?.id !== documentId) return;
      queue.forEach(applyWheelStep);
      drawWheelFrame(documentId);
    });
  };
  useEffect(() => () => {
    dragViewRef.current?.drop();
    window.cancelAnimationFrame(wheelFrameRef.current);
    wheelFrameRef.current = 0;
    wheelQueueRef.current = [];
  }, []);

  const setWheelTarget = useNativeWheelRef((event) => {
    const workspace = containerRef.current;
    const zoomsPhoto = document && workspace && isCanvasToolTarget({ target: event.target, currentTarget: workspace });
    if (!zoomsPhoto && !event.ctrlKey) return;
    event.preventDefault();
    if (!zoomsPhoto) return;
    if (!event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) wheelRunRef.current = nextWheelRun(event, wheelRunRef.current);
    const step = wheelStep(event, wheelRunRef.current, getLocalPoint(event.clientX, event.clientY),
      { width: workspace.clientWidth, height: workspace.clientHeight });
    if (!step) return;
    zoomRegionGesture?.cancel();
    dragViewRef.current?.flush();
    if (wheelFrameRef.current) {
      wheelQueueRef.current = queueWheelStep(wheelQueueRef.current, step);
      return;
    }
    applyWheelStep(step);
    drawWheelFrame(document.id);
  });
  useEffect(() => {
    setWheelTarget(containerRef.current);
    return () => setWheelTarget(null);
  }, [containerRef, setWheelTarget]);

  const activeCropCursorTarget = interaction?.type === 'crop' ? interaction.turn && document ? cropTurnCursor(interaction.current, document) : interaction.drag?.kind ?? cropHoverTarget : null;
  const activeCropCursorClass = cropCursorClass(activeCropCursorTarget);
  // Quad drags say which handle is held, so the cursor can name the gesture.
  const activeTransformCursorClass = interaction?.type === 'transform' && interaction.mode === 'rotate'
    ? interaction.corners ? turningCursorClass(interaction.corners, interaction.current) : 'cursor-transform-rotate'
    : interaction?.type === 'transform' && interaction.startCorners
      ? cursorClassForTransformHandle(
          interaction.mode === 'corner' || interaction.mode === 'edge'
            ? { kind: interaction.mode, index: interaction.handleIndex ?? 0 }
            : interaction.mode === 'quad-move' ? { kind: 'body', index: 0 } : null,
          interaction.startCorners,
        )
      : null;
  const transformRotating = interaction?.type === 'transform' && interaction.mode === 'rotate';
  useEffect(() => {
    useTransformRotating.setState({ rotating: transformRotating });
    return () => { useTransformRotating.setState({ rotating: false }); };
  }, [transformRotating]);
  const activeHandleCursorClass = activeCropCursorClass ?? activeTransformCursorClass
    ?? (activeTool === 'transform' && !interaction ? transformHoverCursor : null)
    ?? (interaction?.type === 'vectorEdit' ? 'cursor-grabbing' : activeTool === 'directSelect' && !interaction && vectorEditHover ? 'cursor-move' : null);
  const storedCombineMode = activeTool === 'quickSelect' ? toolOptions.quickSelectMode : toolOptions.selectionMode;
  const selectionGestureView = {
    activeTool,
    defaultMode: storedCombineMode,
    hasActiveSelection: Boolean(document?.selection?.bounds),
    shiftKey: modifierKeys.shiftKey,
    altKey: modifierKeys.altKey,
    spacePressed: spacePanning,
    interactionType: interaction?.type ?? null,
    lassoMode: interaction?.type === 'lasso' ? interaction.mode : null,
    ringArmed: Boolean(circleItRingRef.current?.armed),
    marqueeGesture: marqueeGestureRef.current,
    lassoGesture: lassoGestureRef.current,
  };
  const activeSelectionCursorClass = selectionCursorClass(selectionGestureView);
  // Only with a selection to combine with; a capital typed in a field is not a held modifier.
  const gestureCombineMode = isSelectionTool(activeTool) && !quickMaskActive && selectionGestureView.hasActiveSelection
    && !selectionGestureView.ringArmed && !globalThis.document.activeElement?.matches('input, textarea, [contenteditable="true"]')
    ? selectionGestureCombineMode(selectionGestureView)
    : null;
  // Null while the stored mode already says it, so picking a mode in the bar never waits for this effect.
  const heldCombineMode = gestureCombineMode === storedCombineMode ? null : gestureCombineMode;
  useEffect(() => publishHeldCombineMode(heldCombineMode), [heldCombineMode]);
  useEffect(() => () => publishHeldCombineMode(null), []);
  // Inside the selection a plain press with its own tool carries the outline.
  const selectionMoveShowsCursor = selectionMoveHover && !interaction && Boolean(document?.selection?.bounds)
    && (activeTool === 'marquee' || activeTool === 'lasso') && toolOptions.selectionMode === 'replace'
    && !modifierKeys.shiftKey && !modifierKeys.altKey;
  // An idle ruler shows the same cursor as the guide it is about to give.
  const guideAxis = guideDraft?.orientation ?? (isPanning || spacePanning || interaction ? null : rulerHover?.orientation);
  const cursorClass = guideAxis
    ? guideAxis === 'vertical' ? 'cursor-ew-resize' : 'cursor-ns-resize'
    : isPanning
      ? 'cursor-grabbing'
      : (interaction?.type === 'marquee' || (interaction?.type === 'lasso' && interaction.mode !== 'polygon')) && activeSelectionCursorClass
        ? activeSelectionCursorClass
        : (activeTool === 'hand' || spacePanning) && interaction?.type !== 'shape' && interaction?.type !== 'text-placement'
          ? 'cursor-grab'
          : selectionMoveShowsCursor
          ? 'cursor-crop-move'
          : activeHandleCursorClass
            ? activeHandleCursorClass
            : activeSelectionCursorClass
              ? activeSelectionCursorClass
              : brushHudRef.current?.adjusting ? 'cursor-crosshair' : toolCursorClass({ activeTool, altKey: modifierKeys.altKey, pressBlocked: pressBlock !== null, settingSource, quickMaskActive, tinyBrush: (brushCursorMetrics(activeTool, toolOptions, viewport.zoom)?.outerRadius ?? Infinity) < TINY_BRUSH_RADIUS });
  const clearPointerCursor = useCallback(() => {
    clearHealEdgeReadout();
    straightPaintGesture?.leave();
    brushCursorRef.current = null;
    lastCursorRef.current = null;
    moveHoverRef.current = null;
    setCropHoverTarget(null);
    setRulerHover(null);
    setTransformHoverCursor(null);
    setSelectionMoveHover(false);
    setVectorEditHover(false);
    setCursor(null);
    hideWandPreview();
    placePressBlockReadout(null);
    hidePickerLoupe();
  }, [brushCursorRef, clearHealEdgeReadout, hideWandPreview, hidePickerLoupe, lastCursorRef, moveHoverRef, placePressBlockReadout, setCropHoverTarget, setCursor, setRulerHover, setTransformHoverCursor, straightPaintGesture]);

  const updateCropPreviewRect = useCallback((rect: RectShape, changedDimension?: 'width' | 'height') => {
    if (!document) return;
    const positiveRect = { ...rect, w: Math.max(1, rect.w), h: Math.max(1, rect.h) };
    const aspectRatio = sessionCropRatio(toolOptions.cropAspectRatio, document);
    const ratioLockedRect = aspectRatio && changedDimension === 'width'
      ? { ...positiveRect, h: positiveRect.w / aspectRatio }
      : aspectRatio && changedDimension === 'height'
        ? { ...positiveRect, w: positiveRect.h * aspectRatio }
        : positiveRect;
    const ratioScale = aspectRatio && changedDimension
      ? Math.min(1, document.width / ratioLockedRect.w, document.height / ratioLockedRect.h)
      : 1;
    const fittedRatioRect = ratioScale < 1
      ? { ...ratioLockedRect, w: ratioLockedRect.w * ratioScale, h: ratioLockedRect.h * ratioScale }
      : ratioLockedRect;
    const nextRect = clampSizedRectWithinBounds(
      {
        x: Math.round(fittedRatioRect.x),
        y: Math.round(fittedRatioRect.y),
        w: Math.round(fittedRatioRect.w),
        h: Math.round(fittedRatioRect.h),
      },
      { width: document.width, height: document.height },
    );
    setInteraction((current) => current?.type === 'crop'
      ? { ...current, current: rectCenter(nextRect), rect: nextRect, drag: undefined }
      : current);
  }, [document, setInteraction, toolOptions.cropAspectRatio]);

  return {
    cancelActiveTransform,
    cancelPaintGesture,
    clearHealEdgeReadout,
    clearPointerCursor,
    commitActiveTransform,
    commitCrop,
    cursorClass,
    endPointer,
    gradientControls,
    gradientLine: interaction || pressBlock ? null : gradientEdit.line,
    healEdgeReadoutRef,
    onCanvasClick,
    onCanvasContextMenu,
    onCanvasDoubleClick,
    onPointerDown,
    onPointerMove,
    pickerLoupeRef,
    pressBlock,
    pressBlockReadoutRef,
    updateCropPreviewRect,
  };
}
