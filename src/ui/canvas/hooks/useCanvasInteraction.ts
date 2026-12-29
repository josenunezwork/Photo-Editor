import { announceAskArea } from '@/ui/canvas/canvasContextMenu';
import { isSteadyEnabled, steadyEdgeKeepActive } from '@/ui/canvas/hand/steadyOptions';
import { useSteadyHost } from '@/ui/canvas/hand/useSteadyHost';
import { canvasThingAt } from '@/ui/canvas/canvasThing';
import { CLIPBOARD_COPY } from '@/lib/clipboard/clipboardCopy';
import { selectionLoadFailure } from '@/ui/canvas/busyOverlayCopy';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { paintBackgroundColor, paintForegroundColor } from '@/state/slices/workspaceSlice';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent,
} from 'react';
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

import {
  filterTileRectsByCoverage,
  mergeContiguousTileRects,
  STROKE_HISTORY_SUBTILE_SIZE,
  tightenTileRectsByCoverage,
  tileRectsForDirtyRect,
} from '@/engine/gl/rasterTileRects';
import { EDITOR_ACTION_ERROR_COPY as EDITOR_ERROR } from '@/ui/canvas/editorActionErrorCopy';
import { liveContentRefusal, maskSelectedRefusal, showLayerAction } from './paintRefusal';
import { colorsWordsOrShapes, fillKeyAddsLayer } from './fillKeyColors';
import { operationNotificationPolicy } from '@/lib/platform/notifications';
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
import { hasLiveCanvasDraft, noteCanvasDraft, refreshCanvasDraftLabels, registerCanvasDraftUndo, takeBackCanvasDraft, type RestoreCanvasDraft } from '@/lib/shell/canvasDraftUndo';
import { createOncePerFrame, type OncePerFrame } from '@/lib/platform/oncePerFrame';
import { attachHistoryRecordedWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { autoSelectAtPress } from '@/lib/shell/lentMove';
import { layerSnapMarks, nearestGuideTarget, nextGuideSnapMarks } from '@/lib/shell/guideSnap';
import { colorName } from '@/lib/shell/colorName';
import { arrowNudge, editorSurfaceKeysSuspended, isAutomationWorkspaceTarget, isEditableTarget } from '@/lib/shell/keymap';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { commitLayerDrag, commitLayerNudge, type LayerNudgeRun } from '@/ui/canvas/hooks/commitLayerMove';
import { isRenderableQuad } from '@/lib/homography';
import {
  documentToSourcePoint,
  layerHasLockedAncestry,
  sourceSelectionToDocumentOwned,
  sourceToDocumentPoint,
  tryDocumentToSourcePoint,
} from '@/lib/layer/layerTransform';
import { hexToRgba, lumaSrgb, rgbaToHex } from '@/lib/color/color';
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
import type { PenOnPath } from '@/lib/vector/penOnPath';
import { nudgeVectorAnchorInDocument } from '@/lib/vector/vectorAnchorNudge';
import { toolHasFamily, type ToolId } from '@/model/toolRegistry';
import { shortcutPlatform } from '@/lib/shell/shortcutLabels';
import { GRADIENT_TARGET_REQUIRED_TOAST, QUICK_MASK_LAYER_EDIT_REFUSAL, QUICK_MASK_REFUSAL_HINT } from '@/lib/shell/statusHints';
import { HIDDEN_DRAWABLE_EDIT_NOTICE } from '@/ui/canvas/pixelOps/drawableEditCopy';
import { viewportForPinch } from '@/lib/shell/touchGesture';
import { glideViewportChange } from '@/lib/shell/viewportGlide';
import { nextZoomPercent, snapZoomStep, type ZoomStepDirection } from '@/lib/shell/viewportZoom';
import { fitToWindowViewport, hasMeasuredCanvas } from '@/state/slices/viewportSlice';
import { clampSizedRectWithinBounds, fixedSizeRect, moveRectWithinBounds, snapRectToPixels } from '@/lib/rect';
import type { PixelBuffer as ExportPixelBuffer } from '@/lib/export/exportFormats';
import type { PaintCoverageEffect, Viewport } from '@/model/EditorValueTypes';
import { bumpRevision, updateLayer, type Document as EditorDocument } from '@/model/Document';
import type { GuideOrientation } from '@/model/Guide';
import { activeLayerOf, createId, findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import {
  applyFeatherRadius,
  combineSelectionsOwned,
  rasterizeEllipse,
  rasterizePolygon,
  rasterizeRectangle,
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
import { nextShapePaint } from '@/lib/vector/nextShapePaint';
import { addPickedReadyShape, commitShapeGripTransform, stepShapeGripTransform } from '@/ui/canvas/useMadeFrame';
import { commandPublishedForWitness, flushPendingRasterCommit, hasPendingRasterCommit, registerLiveRasterGesture, registerPendingRasterCommit, useEditorStore, type CompletedResourceCommandOptions } from '@/state/editorStore';
import { refreshMaskTokens } from '@/state/maskOrigins';
import {
  aimHealDab, allStrokeDabs, applyBucketFillToDrawable, applyLiquifyPath as applyLiquifyFieldPath,
  applySelectionEdit, beginBrushStroke, blendHealChannel, blendHealPixelOver, BoundedRegionPixelOpIntegrityError,
  brushOptionsForRasterEffect, bucketFillCoverage, bucketFillCoverageToFullBytes,
  bucketFillCoverageToRectBytes, buildCostMap, calmHealRim, clearOutside, keepToSeenTones, clearPendingStrokeBounds, cloneSessionMachine,
  coalescedDocSamples, combinedPendingStrokeDirtyRect, combinedStrokeCoveredGridTileRects, combinedStrokeDirtyRect,
  combinedStrokeTightTileRects, composeQuickMaskSelection,
  computeBucketFillRegion, computeLivewireLinkField, consumePendingStrokeDabs, convolveSessionMachine,
  coverageEffectForTool, coverageFlushFingerprint, coverageToTextureBytes, coverageToTextureBytesRegion,
  createCompatibleRegionTileDiffCommandParts, decimatePath, DEFAULT_DECIMATION_TOLERANCE,
  discardUnchangedFullDrawable, documentPixelsOnLayer, extendBrushStroke, forkBrushStroke, fullLayerHistoryBytes,
  healDocumentRect, healLayerIsPlain, healReadableLayer, healRegion, healSampleOffset, healScratchAgain, HealScratchStroke, healSourcePoint,
  HealStrokeDabs, HealStrokePixels, HealStrokeSpacing, HealStrokeTiles, imagePixelsRegion,
  isSolidWithin, isWithin, joinBrushStroke, layerCarriedTo, liquifySessionMachine, livewireRegion, LivewireWorkerHost, planRegionTileHistoryFromRects,
  populateCoalescedDocSamples, preloadHealWasm, readPastEdge, rectOnImage, regionContainsPoint, regionExceedsBudget, regionTileRects,
  selectionClipTexelShift, settleJoinedStroke, smudgeSessionMachine, spotHealAutomaticSearchPlan,
  spotHealLayerIsEligible, spotHealSourceRegionIsOpaque, strokeAxisLocker, strokeCoverageSource, strokeCoverageStore,
  strokeDirtyRect, strokeHasCoverage, strokeSelectionClip, tileRectsNearCoverage, traceLivewirePath,
  transformSnapScene, transformStep, tryScheduleAsyncLayerTileCommit, turnedHealCoverage, uploadHealedRect,
} from '@/ui/canvas/lazyCanvasEditing';
import { brushStampOptions } from '@/ui/canvas/pixelOps/brushStampOptions';
import type { HealDab } from '@/ui/canvas/pixelOps/healStroke';
import type { BrushOptions, BrushSample, BrushStroke, StrokeCoverageStore } from '@/tools/paint/brush';
import { brushRingMetrics } from '@/lib/shell/brushCursorRing';
import { HEAL_AUTOMATIC_MAX_DIAMETER, healEffectiveDiameter } from '@/lib/shell/healReadout';
import { cloneSourceBufferPoint, cloneSourcePoint } from '@/lib/shell/cloneSource';
import { useCanvasDragUndo } from './useCanvasDragUndo';
import { useHealWasmPreload } from './useHealWasmPreload';
import { useHistoryBrushPixels } from './useHistoryBrushPixels';
import { useHistoryBrushRefusal } from '@/state/historyBrushStore';
import { createSmoother, flushSmoother, smoothPath } from '@/tools/paint/strokeSmoothing';
import {
  type SmudgeOptions,
} from '@/tools/paint/smudge';
import { mirrorBrushOptions, mirrorSourceSamples, normalizeRadialSymmetrySegments } from '@/tools/paint/symmetry';
import {
  type WandSelectOptions,
} from '@/tools/select/fuzzy';
import { SelectionSourceCache } from '@/tools/select/selectionSourceCache';
import { clipFillPreview } from '@/tools/select/fillPreview';
import { createWandPreviewScheduler, wandSamplePoint, type WandPreviewScheduler } from '@/tools/select/wandPreviewScheduler';
import { loadWandSelectionMath, wandSelectionMathIfLoaded } from '@/tools/select/wandSelectionMathLoader';
import type { LivewireLinkField, LivewireWorkerHost as LivewireWorkerHostType } from '@/tools/select/livewire';
import type { QuickMaskStrokeSession } from '@/tools/paint/quickMaskStroke';

import { layerContentCorners } from '@/lib/layer/layerContentBounds';
import {
  frameAngle, layerSetFrame, layerSetTarget, mapBetweenFrames, mappedFrame, mappedLayerSet, rememberLayerSetFrame, translationMap,
} from '@/lib/layer/layerSetTransform';
import { markTextMovedByHand } from '@/lib/text/readableInk';
import { commitLayerSetMap } from '@/state/layerSetTransform';
import { rememberTransform } from '@/state/transformAgain';
import { redrawScaledShape } from '@/state/sharpLayerScale';
import { isPlainPhotoFrame } from '@/state/slices/photoFrameSlice';
import { photoFrameBox } from '@/lib/layer/photoFrame';
import { pointAtPhotoFrame } from '@/ui/canvas/photoFrameTarget';
import { photoFramesSwappedBy, SWAP_PHOTOS_LABEL, trackPhotoFrameSwap } from './photoFrameSwap';
import { detectUniformTextCornerScale } from '@/state/textStateHelpers';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import type { ToastAction } from '@/ui/canvas/CanvasActionsContext';
import { sessionCropRatio, useCropSession } from '@/tools/cropSession';
import { cropOutputRect, cropTurnAngle, drawnCropRect, horizonAngle, moveConstrainedRotatedCrop, resizedCropRect, slideRotatedCrop } from '@/tools/cropGeometry';
import { draggedCornerOrReadyGrip, hitCornerGrip, rectCornerGrips } from '@/lib/vector/rectCorners';
import { VECTOR_GRAB_RADIUS_SCREEN_PX } from '@/ui/canvas/overlay/hoveredHandle';
import {
  clampRectToDocument,
  cropCursorClass,
  cropTurnCursor,
  cursorClassForTransformHandle,
  turningCursorClass,
  hitCropTarget,
  hitTransformHandle,
  normalizedRect,
  rectCenter,
  rectHasArea,
  shapeDragHasExtent,
  shapeDragRect,
  stepPlacementDrag,
  transformCorners,
  type LocalPoint,
  type TransformCorners,
} from '@/ui/canvas/geometry/rectTransform';
import { PIXEL_EDIT_FAILURE_COPY } from '@/ui/canvas/pixelEditFailureCopy';
import {
  eraseCoverageForTarget,
  selectionValue,
  type DrawableTarget,
} from '@/ui/canvas/pixelOps/coverage';
import { pickableColor } from '@/ui/canvas/pixelOps/pickerSample';
import { lockRefusal, lockRefusalCopy, moveLockRefusal, paintLockRefusal, refuseWithoutPixelLayer } from '@/ui/canvas/lockRefusal';
// The clone/heal source sentences are shared with the Tool Options control that
// arms the gesture, so they live in that surface's copy module — a leaf with no
// runtime of its own — rather than being written twice.
import { paintStrokeCopy } from '@/ui/layout/paintStrokeCopy';
import type { PixelRegionRect, RegionTileDiff, RegionTileHistoryPlan, TileCaptureRect } from '@/ui/canvas/pixelOps/regionTileHistory';
import {
  aspectRatioPresetValue,
  cancelledCropDragRect,
  isZoomClick,
  clickedOneOfSeveral,
  codeLayerAtDocumentPoint,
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
  movePressAt,
  wordsOfShapeAt,
  moveHistoryLabel,
  moveSelectionIds,
  moveTargetOffsets,
  moveTargetVisibleBounds,
  nearestGuideAtPoint,
  photoUnderTheRest,
  textLayerAtDocumentPoint,
  updateMovedLayerOffsets,
} from './gestureGeometry';
import { carryMoveToOtherPhoto } from './moveToOtherPhoto';
import { dropMagneticAnchors, magneticResumeDistance, withMagneticEdgeShown } from './magneticAnchors';
import { placementSnapLines, reachesPhoto, snapPlacementPoint } from './placementSnap';
import { panWithinReach, type WheelStep } from './canvasNavigation';
import { useCanvasInteractionState, type CanvasInteractionState } from './useCanvasInteractionState';
import { clipboardPasteErrorMessage, useCanvasKeyboardInteraction } from './useCanvasKeyboardInteraction';
import { isCanvasToolTarget } from './useCanvasPointerBoundary';
import { cropCoversPhoto, cropFrameAtRest, cropTargetAt } from './useCropPreviewEntry';
import { useCropPutAway } from './useCropPutAway';
import { useCodeDialogStore } from '@/ui/dialogs/codeDialogStore';
import { PEN_HOVER_CURSOR, penPathTarget, pressPenOnPath, writeContinuedPath } from './penPathTarget';
import { showsPenPath, usePenPutAway } from './usePenPutAway';
import { strokeHasStrength, useSelectionLimitNotice } from './useSelectionLimitNotice';
import { TINY_BRUSH_RADIUS } from '@/ui/canvas/overlay/brushRingShapes';
import { framedLayer, madeTextAt } from '@/ui/canvas/madeFrame';
import { TOOL_CANVAS } from '@/ui/canvas/toolCanvas';
import { deleteFramedLayer } from '@/ui/canvas/useMadeFrame';
import { deleteLayerFromPhoto } from '@/ui/canvas/deleteLayerFromPhoto';
import { requestGuideEdit } from '@/ui/canvas/overlay/guideEditRequest';
import { useCanvasPointerCoordinates } from './useCanvasPointerCoordinates';
import { useCanvasWheel } from './useCanvasWheel';
import { trackLineStart, CANVAS_PRESS_FOCUS } from './useStraightPaintGesture';
import { drawablePaintColor, redoFromCopy, useDrawableTarget } from './useDrawableTarget';
import { useDrawablePixelWrites } from './useDrawablePixelWrites';
import { useGradientEdit } from './useGradientEdit';
import { useColorPickerSample } from './useColorPickerSample';
import { useQuickSelectGesture, type QuickSelectGesturePorts } from './useQuickSelectGesture';
import { liveDrawableStroke, useStrokeHeldSettings } from './useStrokeHeldSettings';
import { useSelectedPixelsMove, withCarriedSelection } from './useSelectedPixelsMove';
import { toolCursorClass } from './toolCursor';
import { DEFAULT_CANVAS_INK, readCanvasInk } from '@/ui/canvas/overlay/canvasInk';
import { useBrushAdjustGesture } from './useBrushAdjustGesture';
import { useStrokeCatchUp, type SmoothedStroke } from './useStrokeCatchUp';
import { steppedDraft, takeBackDraftPoint, type SteppedDraft } from './canvasDraftSteps';
import { hidePointerReadout, placeBesidePointer } from './pointerReadout';
import { moveDistanceText } from '@/ui/canvas/photoReadoutText';
import { alignMoveDrag, moveDragSnaps, moveDragTravel } from './moveAlignment';
import { keepMoveCopy, showMoveCopy, shownMoveCopy } from './moveCopy';
import type { TransformSnapScene } from './transformDrag';
import { paintPickerLoupe, patchCovers, rgbReadout, samplePatch, type PickerPatch, type PickerSurfacePoint } from './pickerLoupe';
import { useTransformRotating } from '@/ui/canvas/transformRotating';
import { toolPressBlock } from './toolPressBlock';
import { toolPressBlockCopy } from './toolPressBlockCopy';
import type {
  CanvasInteraction,
  GuideDragSession,
  CloneSession,
  LiquifySession,
  MagneticLassoInteraction,
  PanState,
  PenDraftAnchor,
  PenInteraction,
  TransformInteraction,
  CanvasWandPreviewRequest,
  CachedWandPreview,
  MagneticLivewireSession,
  MagneticPathRequest,
  MagneticPathResult,
  BrushFlushState,
} from './interactionTypes';
import { createLiveGeometryFields, keepDraggedSetFrame, type DragPreview } from './liveGeometryFields';
import { flickVelocity, startPanCoast, trackPan } from './panCoast';
import {
  type EditorState,
  RULER_TOP_HEIGHT,
  RULER_LEFT_WIDTH,
  GUIDE_DRAG_SLOP_PX,
  CROP_CLICK_SLOP,
  ZOOM_SCRUB_DOUBLE_PX,
  pointIsOnRulers,
  rulerOrientationAt,
  strokeStartPoint,
  pointerPressure,
  TRANSPARENT_PICK,
  BUCKET_OUTSIDE_LAYER_HINT,
  QUICK_SELECT_FAILED,
  WAND_NO_PIXEL_LAYER_HINT,
  pickerSampleLayer,
  showCloneSourceToast,
  sampleAllLayersAction,
  healDabGeometry,
  healGeometryHasSourceRoom,
  healCapacity,
  healLayerRefusal,
  canvasDraftOf,
  QUICK_MASK_REFUSED_TOOLS,
  PICKER_LOUPE_SETTLE_MS,
  PICKER_LOUPE_MOVING_MS,
  isProtectedLayerRasterMutationTool,
  documentDrawableIsHidden,
  documentOnlyAdvancedByStrokeSave,
  drawableBecameHidden,
  bucketTargetIsBlocked,
  quickMaskSelectionChangedInRect,
  WAND_WORKER_PIXEL_THRESHOLD,
  WAND_PROGRESS_HINT_DELAY_MS,
  gradientPressIsDrag,
  transformPressIsDrag,
  snapshotRasterLayerGeometry,
  DRAG_PREVIEW_REST_PUBLISH_MS,
  edgeSnapGuides,
} from './gesturePolicies';
import {
  type CanvasInteractionPorts,
  inlineTextSettlementRequiresRetry,
  type CircleItRingPortV1,
  circleItRingGestureFinishedV1,
  type LassoTraceMode,
  type CanvasInteractionResult,
  followAskSpotPress,
} from './canvasInteractionPorts';
import type { PendingAsyncTileCommit, PaintFrameFlushPort, ConvolveFinishPorts } from './layerSessionMachines';
export { type CanvasInteractionPorts, type InlineTextEditSettlement, circleItRingGestureFinishedV1 } from './canvasInteractionPorts';
export { pickerSampleLayer, isProtectedLayerRasterMutationTool, documentOnlyAdvancedByStrokeSave } from './gesturePolicies';
// ─────────────────────────────────────────────────────────────────────────────
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Gesture transaction coordinator  — One closure preserves preview lineage, dispatch priority, cancellation, commit, and cursor state.
// Search for "── N." to jump. Readers that parse this file as text: vectorEditInteraction.test.ts, protectedLayerGesture.test.ts, transformCommitPredecessor.test.ts, nudgeListenerPhase.test.ts, ../manualDocumentGeometryHistory.test.ts, ../segmentation-lazy/circleItConsent.contract.test.ts.
// 2026-09-16 (ADR 0068 §2 addendum): §4's three input sub-hooks are now
// useCanvasKeyboardInteraction.ts, useCanvasPointerCoordinates.ts and
// useCanvasInteractionState.ts (the last re-exported here under the name CanvasView imports);
// §5's pure helpers are gestureGeometry.ts and ../pixelOps/strokeSamples.ts, both with direct
// tests. A chmod-000 probe of this file failed 40 suites — 38 are real readers (13 repo-wide
// walkers, 12 text readers named above plus this list's own additions, 11 importers) — so run the
// probe, not grep, before moving anything else out.
// ─────────────────────────────────────────────────────────────────────────────

/** Handed on while the hook renders, when the lazy name may still be undefined; one identity for every render. */
const discardUnchangedGradient: typeof discardUnchangedFullDrawable = (...change) => discardUnchangedFullDrawable(...change);

/**
 * The three input sub-hooks are leaf modules (SHAPE2 lane B): the keyboard and
 * paste listeners, the coordinate cache, and the ref belt. `useCanvasInteractionState`
 * and its type are re-exported here under the names `CanvasView.tsx` has always
 * imported from this file, so the coordinator stays the one import site for the
 * whole interaction surface.
 */
export { useCanvasInteractionState, type CanvasInteractionState };

// ── 1. Gesture transaction coordinator ───────────────────────────────────────

export function useCanvasInteraction(ports: CanvasInteractionPorts): CanvasInteractionResult {
  const {
    activeEditTarget,
    activeRasterLayer,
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
    inlineTextEdit,
    moveGuide,
    openImageInDocumentTab, handleCanvasDrop,
    presentPaintFrameNow,
    previewDocument,
    previewSelectionOverlay,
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
    viewport,
    zoomAtPoint,
    zoomRegionGesture,
  } = ports;
  const strokeSettings = useStrokeHeldSettings(ports, () => liveDrawableStroke(state) !== null);
  const { activeTool, foregroundColor, letGo: letGoStrokeSettings, toolOptions } = strokeSettings;
  /*
   * CR7 Cut 2 — the ring port is read through a ref so the keydown effect below
   * keeps its existing dependency list. A caller may rebuild the port object
   * every render; the gesture must not restart because of it.
   */
  const circleItRingRef = useRef<CircleItRingPortV1 | undefined>(circleItRing);
  circleItRingRef.current = circleItRing;
  const pendingAsyncCommitRef = useRef<PendingAsyncTileCommit | null>(null);
  const askSpotPressRef = useRef<{ pointerId: number; document: EditorDocument; start: LocalPoint; mark: LocalPoint; dragged: boolean; trail: LocalPoint[]; end?: CanvasInteractionPorts['endAskStroke'] } | null>(null);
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
    brushRingStateRef,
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
  const brushAdjust = useBrushAdjustGesture(brushRingStateRef);
  const { ref: steadyHostRef, get: steadyHost } = useSteadyHost(document, activeTool, toolOptions);
  const wandPreviewLastPointRef = useRef<LocalPoint | null>(null);
  const wheelQueueRef = useRef<readonly WheelStep[]>([]);
  const dragViewRef = useRef<OncePerFrame | null>(null);
  const stopPanCoastRef = useRef<(() => void) | null>(null);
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
  const layerNudgeRunRef = useRef<LayerNudgeRun | null>(null);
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
  const [penHover, setPenHover] = useState<PenOnPath['kind'] | null>(null);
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

    const modifierKeyBehindHub = 'reshapes a marquee drag in progress; no drag can run behind the inert canvas';
    const removeModifierKeyDown = addCanvasKeyListener(window, 'keydown', onSelectionModifierKey, { runsBehindHub: modifierKeyBehindHub });
    const removeModifierKeyUp = addCanvasKeyListener(window, 'keyup', onSelectionModifierKey, { runsBehindHub: modifierKeyBehindHub });
    window.addEventListener('blur', onWindowBlur);
    return () => {
      removeModifierKeyDown();
      removeModifierKeyUp();
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [brushCursorRef, containerRef, interactionRef, setInteraction, spacePressedRef, syncModifierKeys, polygonCorner, toolOptions.marqueeAspectRatio]);
  const canvasKeyboardInteractionPorts = useMemo(() => ({
    isAutomationWorkspaceTarget,
    isEditableTarget,
    isCanvasPointerTarget: (target: EventTarget | null) => {
      const container = containerRef.current;
      // The Before and After divider steps aside while Space is held.
      return container !== null && (isCanvasToolTarget({ target, currentTarget: container })
        || (target instanceof Element && target.hasAttribute('data-effect-comparison-divider')));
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
    ...(handleCanvasDrop ? { openPastedFiles: (files: File[]) => handleCanvasDrop(files, []) } : {}),
    showError: (error: unknown) => showToast(clipboardPasteErrorMessage(error, true), 'error'),
    showNoImage: () => showToast(CLIPBOARD_COPY.noImage, 'info'),
  }), [containerRef, interactionRef, openImageInDocumentTab, handleCanvasDrop, setSpacePanning, showToast, spacePressedRef]);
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
  const pendingPreviewRef = useRef<DragPreview | null>(null);
  const [liveFields] = useState(createLiveGeometryFields);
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
    liveFields.rest();
    previewDocument(next);
  }, [cancelPreviewFrame, dirtyRef, dragPreviewDocumentRef, liveFields, previewDocument]);

  const publishOwnedDragPreview = useCallback((pending: DragPreview | null) => {
    liveFields.rest();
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

    keepDraggedSetFrame(pending, useEditorStore.getState().selectedLayerIds);
    previewDocument(pending.next);
    dragPreviewLineageRef.current = {
      before: pending.before,
      current: pending.next,
    };
  }, [liveFields, previewDocument]);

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

  const schedulePreviewDocument = useCallback((before: EditorDocument, next: EditorDocument, corners?: TransformCorners) => {
    pendingPreviewRef.current = { before, next, corners };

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
      const live = useEditorStore.getState();
      if (live.document === dragPreviewDocumentRef.current.before) {
        liveFields.show(pending, live.selectedLayerIds);
      }
      if (previewRestTimerRef.current !== null) window.clearTimeout(previewRestTimerRef.current);
      previewRestTimerRef.current = window.setTimeout(() => {
        previewRestTimerRef.current = null;
        const resting = pendingPreviewRef.current;
        pendingPreviewRef.current = null;
        publishOwnedDragPreview(resting);
      }, DRAG_PREVIEW_REST_PUBLISH_MS);
    });
  }, [dirtyRef, dragPreviewDocumentRef, liveFields, publishOwnedDragPreview]);

  useEffect(() => () => {
    cancelPreviewFrame();
    liveFields.rest();
    pendingPreviewRef.current = null;
    dragPreviewLineageRef.current = null;
    dragPreviewDocumentRef.current = null;
  }, [cancelPreviewFrame, dragPreviewDocumentRef, liveFields]);

  const { applyImage, applyImageRegion, copyTarget, restoreTarget } = useDrawablePixelWrites(dirtyRef);

  const applyCoverage = useCallback(
    (target: DrawableTarget, coverage: Uint8Array, erase: boolean, blendMode: BlendMode = 'normal', opacity = toolOptions.brushOpacity / 100, effect?: PaintCoverageEffect, colorHex = foregroundColor) => {
      const color = drawablePaintColor(target, hexToRgba(colorHex), erase);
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
      const color = drawablePaintColor(target, hexToRgba(foregroundColor), erase);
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
          const color = drawablePaintColor(target, hexToRgba(foregroundColor), erase);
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
        !(segmentStart === undefined && steadyEdgeKeepActive(activeTool, toolOptions, target.kind === 'mask', false)) && !paintOptions.tip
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
      steadyHost().beginPaintStroke({ tool: activeTool, options: toolOptions, compositor: compositorRef.current, document, target, session: strokeRef.current, startDocPoint: docPoint, clientPoint: { x: event.clientX, y: event.clientY }, initialSample, zoom: viewport.zoom, callbacks: { getSession: () => strokeRef.current, getTarget: getDrawableTarget, getDocument: () => useEditorStore.getState().document, getZoom: () => useEditorStore.getState().viewport.zoom, getPaintOptions: (deferCpuRaster) => ({ ...paintOptions, deferCpuRaster }), restoreBackup: restoreTarget, flushStroke: (liveTarget, liveSession, clearFlush) => { if (clearFlush) brushFlushStateRef.current.set(liveSession.stroke, { fingerprint: '', document: null, bridge: null }); applyStrokeCoverage(liveTarget, liveSession.backupId, [liveSession.stroke, ...liveSession.mirrorStrokes], activeTool === 'eraser', activeTool === 'eraser' ? 'normal' : toolOptions.paintBlendMode, true, coverageEffectForTool(activeTool, toolOptions, liveSession.invertMode), liveSession.gpuStrokeKey); } } });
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
    [activeTool, applyStrokeCoverage, brushFlushStateRef, compositorRef, copyTarget, document, getDrawableTarget, jointPaint, restoreTarget, steadyHost, straightPaintGesture, strokeRef, toolOptions, viewport.zoom],
  );

  const continuePaint = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint, admitSegment = false) => {
      const session = strokeRef.current;
      const target = getDrawableTarget();

      if (!session || !target || session.pointerId !== event.pointerId || session.layerId !== target.layer.id || session.targetKind !== target.kind) {
        return false;
      }

      if (session.straightSegment && !admitSegment) return true;
      if (steadyHost().movePaintStroke({ pointerId: event.pointerId, clientPoint: { x: event.clientX, y: event.clientY }, docPoint, layerPoint: documentToSourcePoint(target.layer, docPoint), pressure: pointerPressure(event), shiftKey: event.shiftKey })) return true;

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
            steadyHost().ensurePaintEdgeKeepCovered(active);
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

      steadyHost().ensurePaintEdgeKeepCovered(session);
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
    [activeTool, applyStrokeCoverage, document, getDrawableTarget, steadyHost, strokeRef, toolOptions],
  );

  const finishPaint = useCallback(
    (pointerId: number) => {
      const session = strokeRef.current;
      const target = getDrawableTarget();

      if (!session || session.pointerId !== pointerId) return;
      try { if (!target || session.layerId !== target.layer.id || session.targetKind !== target.kind) {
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
      const flushSample = session.straightSegment || steadyHost().isPaintShapeLocked(pointerId) ? null : flushSmoother(session.smoother, session.lastRaw);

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

        session.pendingFrameFlush = true;
      }
      if (session.pendingFrameFlush) {
        session.pendingFrameFlush = false;
        steadyHost().ensurePaintEdgeKeepCovered(session, true);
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
      steadyHost().preparePaintFinish(session, target);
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
            // Named before the commit, not once it is over: the line's start watches the store, and drops out at a
            // document change nobody announced.
            (...commit: Parameters<typeof commitRegionTileCommand>) => {
              straightPaintGesture?.publishing(pointerId);
              return commitRegionTileCommand(...commit);
            },
            {
              consumesFreshCanvas: target.kind === 'layer' && eraserLeavesVisibleContent,
              coalesceKey: `brush-gesture:${backupId}`,
            },
            () => {
              strokeRef.current = null;
            },
            (witness) => straightPaintGesture?.settle(pointerId, witness, endpoint),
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
      const redo = redoFromCopy(() => copyTarget(target, finalId), () => restoreTarget(target, finalId));
      straightPaintGesture?.publishing(pointerId);
      const witness = commitCompletedResourceCommand(
        label,
        redo,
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
      } finally { steadyHost().disposePaint(); }
    },
    [activeTool, applyStrokeCoverage, commitCompletedResourceCommand, commitRegionTileCommand, copyTarget, dirtyRef, document, getDrawableTarget, jointPaint, planTileHistory, restoreTarget, showToast, steadyHost, straightPaintGesture, strokeRef, toolOptions],
  );

  // GPU dab evaluation is fetched when a tool that uses it is first chosen, so it
  // is ready before the first stroke; a stroke that still beats it paints on the CPU.
  useEffect(() => {
    if (TOOL_CANVAS[activeTool].gpuDab) void compositorRef.current?.loadGpuPaint?.();
    const target = TOOL_CANVAS[activeTool].warmsStroke ? getDrawableTarget() : null;
    if (target) compositorRef.current?.requestStrokeBackupWarm?.(target.layer.id, target.kind);
  }, [activeTool, compositorRef, getDrawableTarget]);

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

  const selectionLimit = useSelectionLimitNotice(showToast, compositorRef);

  /** True when the layer or a group it is in is locked. Says so, with the button that unlocks it. */
  const refuseLocked = useCallback((layer: Layer): boolean => {
    const current = useEditorStore.getState().document;
    const lock = current && lockRefusal(current, layer);
    if (lock) showToast(lock.message, 'refused', lock.action);
    return lock !== null;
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
      steadyHost().beginQuickMaskStroke({ tool: activeTool, options: toolOptions, compositor: compositorRef.current, document, session: quickMaskStrokeRef.current, startDocPoint: docPoint, clientPoint: { x: event.clientX, y: event.clientY }, initialSample, zoom: viewport.zoom, callbacks: { getSession: () => quickMaskStrokeRef.current, setSession: (next) => { quickMaskStrokeRef.current = next; }, getDocument: () => useEditorStore.getState().document, getZoom: () => useEditorStore.getState().viewport.zoom, getPaintOptions: quickMaskPaintOptions } });
      return true;
    },
    [activeTool, compositorRef, document, foregroundColor, quickMaskPaintOptions, quickMaskStrokeRef, steadyHost, toolOptions, viewport.zoom],
  );

  const continueQuickMaskPaint = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => {
      const session = quickMaskStrokeRef.current;

      if (!session || session.pointerId !== event.pointerId) return false;
      if (steadyHost().moveQuickMaskStroke({ pointerId: event.pointerId, clientPoint: { x: event.clientX, y: event.clientY }, docPoint, pressure: pointerPressure(event), shiftKey: event.shiftKey })) return true;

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
      steadyHost().ensureQuickMaskEdgeKeepCovered(session);
      session.revision += 1;
      return true;
    },
    [quickMaskPaintOptions, quickMaskStrokeRef, steadyHost, toolOptions],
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
      const shapeLocked = steadyHost().isQuickMaskShapeLocked(pointerId);
      try {
      if (cancelled) return true;
      const currentDocument = useEditorStore.getState().document;
      if (!currentDocument || currentDocument.width !== session.stroke.width || currentDocument.height !== session.stroke.height) return true;

      // Flush the stabilizer's trailing gap out to the release point, exactly
      // as the layer paint path does.
      const flushSample = shapeLocked ? null : flushSmoother(session.smoother, session.lastRaw);

      if (flushSample) {
        extendBrushStroke(session.stroke, flushSample, quickMaskPaintOptions(session.kind), null);
        steadyHost().ensureQuickMaskEdgeKeepCovered(session, true);
      }
      steadyHost().prepareQuickMaskFinish(session, cancelled);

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
      } finally { steadyHost().disposeQuickMask(); }
    },
    [quickMaskPaintOptions, quickMaskStrokeRef, steadyHost],
  );

  const healEdgeReadoutRef = useRef<HTMLDivElement | null>(null);
  const healHoverPointRef = useRef<LocalPoint | null>(null);
  useHealWasmPreload(activeTool);
  useHistoryBrushPixels(activeTool, compositorRef);
  const healPausedForQuickMask = useEditorStore((state) => activeTool === 'heal' && state.quickMaskActive);
  const queueHealRefusal = useCallback((message: string, action?: ToastAction, offLayer = false) => {
    const session = healStrokeRef.current;
    if (session && !(offLayer && session.refusal)) session.refusal = { message, action, offLayer };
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
    const offset = picked && target && healSampleOffset(target.layer, options.cloneSampleMerged, picked, docPoint, cloneAlignedOffsetRef.current, options.cloneAligned).offset;
    const sourcePoint = offset && target ? healSourcePoint(target.layer, options.cloneSampleMerged, docPoint, offset) : null;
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
  const askTakesStroke = spotPointArmed && ports.askTakesStroke?.() === true, healSampled = activeTool === 'heal' && toolOptions.healAutomatic === false;
  const readsSource = activeTool === 'clone' || healSampled;
  const cloneSourceSet = useEditorStore((state) => readsSource && cloneSourcePoint(state.cloneSource, state.document?.id) !== null);
  const moveAutoSelect = toolOptions.moveAutoSelect;
  const selectedLayerIds = useEditorStore((state) => state.selectedLayerIds);
  const historyRefusal = useHistoryBrushRefusal();
  const pressBlock = useMemo(() => toolPressBlock({
    activeTool, document, activeEditTarget, quickMaskActive, settingSource, altKey: modifierKeys.altKey,
    pickerSampleMerged: toolOptions.pickerSampleMerged, spotPointArmed, askTakesStroke,
    moveAutoSelect, guidesShown: showGuides, cloneSourceSet: readsSource ? cloneSourceSet : undefined, healSampled, selectedLayerIds, historyRefusal,
  }), [activeEditTarget, activeTool, askTakesStroke, cloneSourceSet, document, healSampled, historyRefusal, modifierKeys.altKey, moveAutoSelect, readsSource, selectedLayerIds, showGuides, quickMaskActive, settingSource, spotPointArmed, toolOptions.pickerSampleMerged]);
  const pressBlockRef = useRef(pressBlock);
  pressBlockRef.current = pressBlock;
  // A resize drag shows its ring even where a press would be refused: it changes the brush, not the photo.
  pressBlockedRef.current = pressBlock !== null && !brushRingStateRef.current?.adjusting;
  altHeldRef.current = modifierKeys.altKey;
  const altEyedropperActive = !quickMaskActive && modifierKeys.altKey && TOOL_CANVAS[activeTool].altPicksColor;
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
        // A released gesture already owns a History entry and must settle before the next tool starts.
        // While the pointer is down a new tool waits for the release, as with paint; Quick Mask ends the stroke.
        if (session.retirePending) session.dabs.settleSync();
        else if (current.quickMaskActive) cancelHealStroke();
      }
    });
    return () => { unsubscribe(); cancelHealStroke(); };
  }, [cancelHealStroke, healStrokeRef]);

  /** Each dab has a checked regional upload; only pointer-up publishes the accumulated tile pair. */
  const applyBoundedSpotHeal = useCallback(function* (docPoint: LocalPoint): HealDab {
    const session = healStrokeRef.current;
    if (!session) return 'stopped';
    const initial = useEditorStore.getState();
    const currentDocument = initial.document;
    const target = getDrawableTarget();
    const compositor = compositorRef.current;
    const bridge = initial.resourceBridge;
    const toolOptions = session.options;
    if (currentDocument !== session.document || bridge !== session.bridge || target?.layer.id !== session.target.layer.id) {
      cancelHealStroke();
      return 'stopped';
    }
    if (!currentDocument || !target || target.kind !== 'layer' || !compositor || !bridge
      || !bridge.captureDrawableTiles || !bridge.restoreDrawableTilesChecked || !bridge.applyImageRegion || !spotHealLayerIsEligible(target.layer)) {
      if (currentDocument) showToast(healLayerRefusal(currentDocument, target?.layer ?? null), 'refused');
      return 'stopped';
    }
    const diameter = healEffectiveDiameter(toolOptions.brushSize, toolOptions.healAutomatic === true);
    const radius = diameter / 2;
    const sampleMerged = toolOptions.cloneSampleMerged;
    const plainLayer = healLayerIsPlain(target.layer);
    const sourcePoint = session.sourceOffset ? healSourcePoint(target.layer, sampleMerged, docPoint, session.sourceOffset) : null;
    if (!sourcePoint && !spotHealAutomaticSearchPlan(radius)) {
      queueHealRefusal(paintStrokeCopy.healCheckedSourceRefusal);
      return 'refused';
    }
    const geometryAt = (size: number) => healDabGeometry(target, currentDocument, docPoint, sourcePoint, sampleMerged, size);
    const geometry = geometryAt(diameter);
    if (!geometry || !healGeometryHasSourceRoom(geometry)) {
      const capacity = healCapacity(diameter, geometryAt);
      // Without a source to place, a dab has no geometry only where the brush lies off the layer altogether.
      const offLayer = !geometry && !healDabGeometry(target, currentDocument, docPoint, null, sampleMerged, Math.min(diameter, HEAL_AUTOMATIC_MAX_DIAMETER));
      // A stroke over the photo's edge starts or ends beside it, where there is nothing to heal and nothing to say.
      if (offLayer && (docPoint.x < 0 || docPoint.y < 0 || docPoint.x >= currentDocument.width || docPoint.y >= currentDocument.height)) return 'refused';
      if (capacity === 0) {
        queueHealRefusal(geometry ? paintStrokeCopy.healNoSourceRoom
          : sourcePoint && !offLayer ? paintStrokeCopy.healEdgeSampledNoRoom : paintStrokeCopy.healEdgeNoRoom, undefined, offLayer);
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
      return 'refused';
    }
    const readDocumentPixels = (rect: PixelRegionRect) => readPastEdge(rect, currentDocument, (part) =>
      session.mergedPixels?.read(part) ?? compositor.readCompositeRegionPixelsSrgb(currentDocument, part));
    const readLayerPixels = (rect: PixelRegionRect) => readPastEdge(rect, target, (part) => session.pixels.read(part));
    /** A dab this large takes long enough to feel, so it lets the page draw between its parts. */
    const inSteps = geometry.targetRect.w > 128;
    const aiming = aimHealDab({
      geometry, geometryAt, diameter, layer: target.layer, docPoint, sampleMerged,
      space: sampleMerged ? currentDocument : target,
      firstDab: session.dabs.first,
      read: sampleMerged ? readDocumentPixels : readLayerPixels,
    });
    let aimed = aiming.next();
    while (!aimed.done) {
      if (inSteps) yield;
      aimed = aiming.next();
    }
    const aim = aimed.value;
    const { targetCenter, targetRect } = aim.geometry;
    /** What the dab may change: all of its square, unless the brush hangs over the layer's edge. */
    const layerRect = rectOnImage(targetRect, target) ?? targetRect;
    const pastEdge = layerRect.w !== targetRect.w || layerRect.h !== targetRect.h;
    const cachedSearch = aim.search;
    const sourcePlace = aim.source;
    session.scratch?.dab(targetCenter, sourcePlace?.score);
    if (!sourcePlace) {
      const layerOnly = !sampleMerged && cachedSearch
        && !spotHealSourceRegionIsOpaque({ ...cachedSearch.pixels, data: session.pixels.keepHidden(cachedSearch.rect, cachedSearch.pixels.data) });
      queueHealRefusal(paintStrokeCopy.healBoundedSourceRefusal, layerOnly ? sampleAllLayersAction(currentDocument) : undefined);
      return 'refused';
    }
    if (geometry.kind === 'automatic') cloneAlignedOffsetRef.current = null;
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
      ?? readLayerPixels(targetRect);
    const { rect: sourceRect, documentShift } = sourcePlace;
    const readDocument = (rect: PixelRegionRect) => sliceCachedSearch(rect) ?? readDocumentPixels(rect);
    const sourcePixels = sampleMerged ? readDocument(sourceRect) : sliceCachedSearch(sourceRect) ?? readLayerPixels(sourceRect);
    const source = sourcePixels && documentShift
      ? documentPixelsOnLayer(target.layer, targetRect, documentShift, sourcePixels, sourceRect) : sourcePixels;
    if (!original || !source) {
      showToast(pixelFailureReason('Healing could not read this area. Try again.'), 'error');
      return 'stopped';
    }
    if (!isSolidWithin(source, targetRect, layerRect)) {
      queueHealRefusal(paintStrokeCopy.healOpaqueSourceRefusal, sampleMerged ? undefined : sampleAllLayersAction(currentDocument));
      return 'refused';
    }
    const mergedTargetRect: PixelRegionRect | null = plainLayer ? {
      x: Math.round(target.layer.offset.x) + targetRect.x,
      y: Math.round(target.layer.offset.y) + targetRect.y,
      w: targetRect.w,
      h: targetRect.h,
    } : healDocumentRect(target.layer, targetRect, { x: 0, y: 0 }, currentDocument);
    const mergedTargetReadable = mergedTargetRect !== null && (pastEdge || (mergedTargetRect.x >= 0
      && mergedTargetRect.y >= 0
      && mergedTargetRect.x + mergedTargetRect.w <= currentDocument.width
      && mergedTargetRect.y + mergedTargetRect.h <= currentDocument.height));
    // An opaque target keeps its own pixels as the membrane, exactly as before; the
    // composite (which also shows layers above) only stands in where the layer is see-through.
    const targetOpaque = isSolidWithin(original, targetRect, layerRect);
    const backdropPixels = sampleMerged && mergedTargetReadable && !targetOpaque ? readDocument(mergedTargetRect) : null;
    const backdrop = backdropPixels && mergedTargetRect && !plainLayer
      ? documentPixelsOnLayer(target.layer, targetRect, { x: 0, y: 0 }, backdropPixels, mergedTargetRect) : backdropPixels ?? original;
    // Beside a placed picture lies another one: the repair takes its tone from this layer's side only.
    const targetBackdrop = pastEdge && backdrop !== original ? clearOutside(backdrop, targetRect, layerRect) : backdrop;
    const hard = Math.max(toolOptions.healAutomatic ? 0.8 : 0, Math.min(0.95, toolOptions.healHardness / 100));
    const coverage = plainLayer ? new Float32Array(targetRect.w * targetRect.h)
      : turnedHealCoverage(target.layer, targetRect, docPoint, { radius, hard, opacity: toolOptions.brushOpacity / 100 }, currentDocument.selection, aim.spotAt);
    if (plainLayer) for (let y = 0; y < targetRect.h; y += 1) for (let x = 0; x < targetRect.w; x += 1) {
      const dx = targetRect.x + x + 0.5 - targetCenter.x;
      const dy = targetRect.y + y + 0.5 - targetCenter.y;
      const distance = Math.hypot(dx, dy);
      const edge = radius * hard;
      const brush = distance >= radius ? 0 : distance <= edge || edge >= radius ? 1 : (radius - distance) / (radius - edge);
      coverage[y * targetRect.w + x] = Math.max(brush, brush < 1 ? aim.spotAt(x, y) : 0) * (toolOptions.brushOpacity / 100) * selectionValue(currentDocument.selection, target.layer.offset.x + targetRect.x + x + 0.5, target.layer.offset.y + targetRect.y + y + 0.5);
    }
    const holes = new Uint8Array(coverage.length);
    for (let i = 0; i < holes.length; i += 1) holes[i] = coverage[i]! > 0 ? 1 : 0;
    if (pastEdge) for (let i = 0; i < coverage.length; i += 1) {
      if (!isWithin(targetRect.x + (i % targetRect.w), targetRect.y + Math.floor(i / targetRect.w), layerRect)) coverage[i] = 0;
    }
    if (inSteps) yield;
    const rim = calmHealRim(source.data, targetBackdrop.data, holes, targetRect.w, targetRect.h, aim, geometry.kind === 'sampled');
    const healed = healRegion(source.data, rim, holes, targetRect.w, targetRect.h, { linearLight: true, multigrid: true });
    if (geometry.kind === 'automatic') keepToSeenTones(healed, source.data, targetBackdrop.data, holes);
    if (inSteps) yield;
    const expectedData = new Uint8Array(original.data);
    let changed = false;
    for (let i = 0; i < coverage.length; i += 1) {
      const weight = coverage[i] ?? 0;
      if (weight <= 0) continue;
      const offset = i * 4;
      if (sampleMerged && !target.layer.transparencyLocked) {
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
    if (!changed) return 'done';
    const live = useEditorStore.getState();
    const liveTarget = getDrawableTarget();
    if (live.document !== currentDocument || live.document.revision !== currentDocument.revision || live.resourceBridge !== bridge
      || !liveTarget || liveTarget.kind !== 'layer' || liveTarget.layer.id !== target.layer.id) {
      showToast('The photo changed while you were healing, so this part was not applied. Try again.', 'info');
      return 'stopped';
    }
    const cropped = (data: Uint8Array) => (pastEdge
      ? new Uint8Array(imagePixelsRegion(data, targetRect.w, { x: layerRect.x - targetRect.x, y: layerRect.y - targetRect.y, w: layerRect.w, h: layerRect.h })) : data);
    const originalData = cropped(original.data);
    const layerData = cropped(expectedData);
    let committed = false;
    try {
      uploadHealedRect(session, compositor, layerRect, originalData, layerData);
      committed = true;
      session.scratch?.keep(layerRect, originalData, aim.geometry === geometry ? undefined
        : { data: layerData, spotAt: (x, y) => aim.spotAt(x + layerRect.x - targetRect.x, y + layerRect.y - targetRect.y) });
      // The composite this dab changed depends on masks, blend modes and layers above, so
      // it is read again rather than estimated (the cache holds checked pixels only).
      if (mergedTargetRect) session.mergedPixels?.forget(mergedTargetRect);
      dirtyRef.current = true;
      return 'done';
    } catch (error) {
      if (error instanceof BoundedRegionPixelOpIntegrityError) throw error;
      showToast(committed ? 'Could not confirm healing here. Check the photo and History before trying again.'
        : pixelFailureReason('Healing could not be applied here. This part of the layer is unchanged. Try again.'), 'error');
      return 'stopped';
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
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint, mode: CloneSession['mode'] = 'clone') => {
      if (mode === 'heal') {
        void preloadHealWasm(); // idempotent: covers a stroke that starts before the tool-activation load finished
        const current = useEditorStore.getState();
        const target = getDrawableTarget();
        if (!current.document || !current.resourceBridge) return false;
        if (!target) {
          showToast(healLayerRefusal(current.document, activeLayerOf(current.document)), 'refused');
          return false;
        }
        const source = toolOptions.healAutomatic === false ? cloneSourcePoint(current.cloneSource, current.document.id) : null;
        const sampled = source ? healSampleOffset(target.layer, toolOptions.cloneSampleMerged, source, docPoint, cloneAlignedOffsetRef.current, toolOptions.cloneAligned) : null;
        const doc = current.document;
        healStrokeRef.current = {
          pointerId: event.pointerId, layerId: target.layer.id, document: doc, target, bridge: current.resourceBridge,
          cancel: cancelHealStroke,
          spacing: new HealStrokeSpacing(docPoint, healEffectiveDiameter(toolOptions.brushSize, toolOptions.healAutomatic === true)),
          dabs: new HealStrokeDabs(applyBoundedSpotHeal, cancelHealStroke),
          tiles: new HealStrokeTiles(), sourceOffset: sampled?.offset ?? null, endpoint: docPoint,
          pixels: new HealStrokePixels(target.width, target.height, (rect) => compositorRef.current?.readLayerRegionPixelsSrgb(healReadableLayer(target.layer), rect) ?? null,
            toolOptions.healAutomatic && !toolOptions.cloneSampleMerged ? { layer: target.layer, canvas: doc } : undefined),
          mergedPixels: toolOptions.cloneSampleMerged
            ? new HealStrokePixels(doc.width, doc.height, (rect) => compositorRef.current?.readCompositeRegionPixelsSrgb(doc, rect) ?? null)
            : undefined,
          scratch: toolOptions.healAutomatic && !toolOptions.cloneSampleMerged
            ? HealScratchStroke.on(target.layer, healEffectiveDiameter(toolOptions.brushSize, true) / 2) : undefined,
          options: { ...toolOptions },
        };
        if (toolOptions.healAutomatic === false && !source) {
          healStrokeRef.current = null;
          showToast(paintStrokeCopy.healSourceRequired, 'info');
          return false;
        }
        try {
          // Refused only at this place, as over the photo's edge: the stroke goes on to where it can heal.
          if (healStrokeRef.current.dabs.press(applyBoundedSpotHeal(docPoint)) === 'stopped') {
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
    [applyBoundedSpotHeal, applyImage, applyImageRegion, cancelHealStroke, cloneAlignedOffsetRef, cloneRef, compositorRef, copyTarget, getDrawableTarget, healStrokeRef, restoreTarget, showToast, toolOptions],
  );

  const continueClone = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => cloneSessionMachine.continue(
      cloneRef, getDrawableTarget,
      { applyImage, applyImageRegion, compositorRef, document, restoreTarget, toolOptions },
      event, docPoint,
    ),
    [applyImage, applyImageRegion, cloneRef, compositorRef, document, getDrawableTarget, restoreTarget, toolOptions],
  );

  const finishClone = useCallback(
    (pointerId: number) => {
      const ending = cloneRef.current?.pointerId === pointerId;
      const handled = finishTrackingLine(pointerId, cloneRef.current, (commits) => cloneSessionMachine.finish(
        cloneRef, getDrawableTarget,
        { applyImage, applyImageRegion, compositorRef, document, restoreTarget, showToast, toolOptions, copyTarget, planTileHistory, ...commits },
        pointerId,
      ));
      if (ending && toolOptions.brushOpacity <= 0 && compositorRef.current?.isContextLost?.() !== true) showToast(paintStrokeCopy.zeroOpacityNoPaint, 'info');
      return handled;
    },
    [applyImage, applyImageRegion, cloneRef, compositorRef, copyTarget, document, finishTrackingLine, getDrawableTarget, planTileHistory, restoreTarget, showToast, toolOptions],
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
    convolveRef, getDrawableTarget, { applyImageReplaceScoped, brushOptions: brushOptionsForEffect, compositorRef, copyTarget, mode: toolOptions.blurSharpenMode, paintFrameFlushPortRef, rate: toolOptions.blurSharpenRate, restoreTarget, showToast, steadyHost: isSteadyEnabled('blurSharpen', toolOptions) ? steadyHost() : undefined, toolOptions, zoom: viewport.zoom }, event, docPoint,
  ), [applyImageReplaceScoped, brushOptionsForEffect, compositorRef, convolveRef, copyTarget, getDrawableTarget, restoreTarget, showToast, steadyHost, toolOptions, viewport.zoom]);

  const continueConvolve = useCallback((event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => convolveSessionMachine.continue(
    convolveRef, getDrawableTarget, { applyImageReplaceScoped, brushOptions: brushOptionsForEffect, compositorRef, document, smoothing: toolOptions.brushSmoothing, steadyHost: steadyHostRef.current ?? undefined }, event, docPoint,
  ), [applyImageReplaceScoped, brushOptionsForEffect, compositorRef, convolveRef, document, getDrawableTarget, steadyHostRef, toolOptions.brushSmoothing]);

  const finishConvolve = useCallback((pointerId: number) => {
    try {
      return finishTrackingLine(pointerId, convolveRef.current, (commits) => convolveSessionMachine.finish(
        convolveRef, getDrawableTarget, { applyImageReplaceScoped, beginBusyOverlay: beginWandBusyOverlay, brushOptions: brushOptionsForEffect, compositorRef, copyTarget, restoreTarget, document, planTileHistory, showToast, steadyHost: steadyHostRef.current ?? undefined, ...commits }, pointerId,
      ));
    } finally {
      if (!convolveRef.current) steadyHostRef.current?.disposeConvolve();
    }
  }, [applyImageReplaceScoped, beginWandBusyOverlay, brushOptionsForEffect, compositorRef, convolveRef, copyTarget, document, finishTrackingLine, getDrawableTarget, planTileHistory, restoreTarget, showToast, steadyHostRef]);

  const beginSmudge = useCallback((event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => smudgeSessionMachine.begin(
    smudgeRef, getDrawableTarget, { applyImageReplaceScoped, compositorRef, copyTarget, options: smudgeOptions, paintFrameFlushPortRef, showToast }, event, docPoint,
  ), [applyImageReplaceScoped, compositorRef, copyTarget, getDrawableTarget, showToast, smudgeOptions, smudgeRef]);

  const continueSmudge = useCallback((event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => smudgeSessionMachine.continue(
    smudgeRef, getDrawableTarget, { applyImageReplaceScoped, compositorRef, options: smudgeOptions, showToast, smoothing: toolOptions.brushSmoothing }, event, docPoint,
  ), [applyImageReplaceScoped, compositorRef, getDrawableTarget, showToast, smudgeOptions, smudgeRef, toolOptions.brushSmoothing]);

  const finishSmudge = useCallback((pointerId: number) => finishTrackingLine(pointerId, smudgeRef.current, (commits) => smudgeSessionMachine.finish(
    smudgeRef, getDrawableTarget, { applyImageReplaceScoped, compositorRef, copyTarget, restoreTarget, options: smudgeOptions, planTileHistory, showToast, ...commits }, pointerId,
  )), [applyImageReplaceScoped, compositorRef, copyTarget, finishTrackingLine, getDrawableTarget, planTileHistory, restoreTarget, showToast, smudgeOptions, smudgeRef]);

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
      const filled = useEditorStore.getState().document;
      if (filled) selectionLimit.fill(filled, !coverage && documentSelection !== null
        && bucketFillCoverage(target, region, null, regionIsDocumentSized) !== null);
      if (!coverage) return;

      const fillLabel = paintStrokeCopy.historyLabel('Bucket fill', target.kind);
      const backupId = createId('bucket-backup');
      copyTarget(target, backupId);
      // Only the filled rectangle is composited from the backup, sampling one
      // coverage byte per pixel. If that is refused, a mask takes the
      // whole-drawable pass: the RGBA region pass skips one of its rounding steps.
      try {
        const appliedAsRegion = applyBucketFillToDrawable(
          useEditorStore.getState().resourceBridge, target, backupId, coverage,
          drawablePaintColor(target, hexToRgba(foregroundColor)), toolOptions.fillOpacity / 100,
        );
        if (appliedAsRegion) {
          dirtyRef.current = true;
        } else if (target.kind === 'layer') {
          applyCoverageRegion(target, backupId, coverage.rect, bucketFillCoverageToRectBytes(coverage), false, 'normal', toolOptions.fillOpacity / 100);
        } else {
          applyCoverage(target, bucketFillCoverageToFullBytes(coverage, target.width, target.height), false, 'normal', toolOptions.fillOpacity / 100);
        }
      } catch (error) {
        restoreTarget(target, backupId);
        useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
        throw error;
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
          { consumesFreshCanvas: true },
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
      const redo = redoFromCopy(() => copyTarget(target, finalId), () => restoreTarget(target, finalId));
      commitCompletedResourceCommand(
        fillLabel,
        redo,
        () => restoreTarget(target, backupId),
        [finalId, backupId],
        fullLayerHistoryBytes(target.width, target.height),
        { consumesFreshCanvas: target.kind === 'layer' },
      );
    },
    [applyCoverage, applyCoverageRegion, commitCompletedResourceCommand, commitRegionTileCommand, copyTarget, dirtyRef, foregroundColor, pendingAsyncCommitRef, planTileHistory, restoreTarget, selectionLimit, toolOptions.fillOpacity],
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
        if (outcome.kind === 'unread') {
          showToast(pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.unreadable), 'error');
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
      showToast(noLayer ? WAND_NO_PIXEL_LAYER_HINT : pixelFailureReason(QUICK_SELECT_FAILED, 'other'), noLayer ? 'info' : 'error');
    },
    prepareThing: async (current) => {
      const { prepareThingAtClick } = await import('@/ui/canvas/segmentation-lazy/thingAtClick'), compositor = compositorRef.current;
      if (compositor) await prepareThingAtClick(compositor, current, () => { dirtyRef.current = true; });
    },
    findThing: async (current, point, show, signal) => {
      const { findThingAtClick } = await import('@/ui/canvas/segmentation-lazy/thingAtClick'), compositor = compositorRef.current;
      if (compositor && !signal.aborted) await findThingAtClick(compositor, current, point, show, () => { dirtyRef.current = true; }, signal);
    },
  };
  const quickSelect = useQuickSelectGesture(activeTool === 'quickSelect', quickSelectPortsRef);
  const selectedPixels = useSelectedPixelsMove({ active: activeTool === 'move', containerRef, compositorRef, dirtyRef, moveRef, selectionMoveRef });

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
      store.setSelectionDirect(combined, 'Magic wand select');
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
          showToast(pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.unreadable, 'other'), 'error');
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
            controller.signal.aborted
            || wandSelectAbortRef.current !== controller
            || useEditorStore.getState().document !== currentDocument
          ) {
            return;
          }
          if (!source) {
            showToast(pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.unreadable, 'other'), 'error');
            return;
          }
          if (
            sample.x < 0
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
  const magneticWorkerHostRef = useRef<LivewireWorkerHostType | null>(null);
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

  const getMagneticWorkerHost = useCallback((): LivewireWorkerHostType | null => {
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
          const next = { ...current, cursor: result.cursor, livePath: result.path, livePathFallback: result.fallback };
          // A straight fallback line follows no edge, so only a click fixes a point on it.
          return request.dropsAnchors && !result.fallback ? dropMagneticAnchors(next, useEditorStore.getState().viewport.zoom) : next;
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

  /** Where the pointer was when a point was taken back: the same anchor must not drop again before it has moved on. */
  const magneticHoldRef = useRef<LocalPoint | null>(null);
  const requestMagneticPath = useCallback((anchor: LocalPoint, cursor: LocalPoint, dropsAnchors = false) => {
    magneticSchedulerRef.current?.request({
      anchor,
      dropsAnchors,
      dedupePoint: cursor,
      key: magneticSourceKey + '@' + anchor.x.toString() + '@' + anchor.y.toString(),
      point: cursor,
    });
  }, [magneticSourceKey]);

  const steppedDraftEpochRef = useRef(0);
  /** The epoch whose path was taken back to nothing: one Backspace too many must not go on to delete the layer. */
  const emptiedDraftEpochRef = useRef(-1);
  const retireSteppedDraft = useCallback(() => {
    steppedDraftEpochRef.current += 1;
    refreshCanvasDraftLabels();
  }, []);

  const clearLassoTrace = useCallback(() => {
    lassoGestureRef.current = null;
    lassoTracePressRef.current = null;
    lassoTraceClickRef.current = null;
    polygonPointerRef.current = null;
    interactionRef.current = null;
    setInteraction(null);
  }, [interactionRef, setInteraction]);

  const finishLassoTrace = useCallback(() => {
    retireSteppedDraft();
    clearLassoTrace();
  }, [clearLassoTrace, retireSteppedDraft]);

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
    if (draft.type === 'magneticLasso') magneticHoldRef.current = draft.cursor;
    if (draft.type === 'magneticLasso' && draft.cursor) requestMagneticPath(draft.anchors[draft.anchors.length - 1]!, draft.cursor);
  }, [interactionRef, polygonCorner, requestMagneticPath, setInteraction]);

  const endDraftSteps = useCallback((draft: SteppedDraft) => {
    if (draft.type !== 'pen') clearLassoTrace();
    if (draft.type === 'magneticLasso') releaseMagneticSession();
    interactionRef.current = null;
    setInteraction(null);
  }, [clearLassoTrace, interactionRef, releaseMagneticSession, setInteraction]);

  const takeBackPoint = useCallback((live: SteppedDraft, shiftKey = false) => {
    const epoch = steppedDraftEpochRef.current;
    const fromDocumentId = useEditorStore.getState().document?.id ?? null;
    const savedLassoGesture = live.type === 'pen' ? null : lassoGestureRef.current;
    const isAlive = () => {
      if (steppedDraftEpochRef.current !== epoch) return false;
      const state = useEditorStore.getState();
      if (!fromDocumentId || state.document?.id !== fromDocumentId) return false;
      if (live.type === 'pen') return true;
      if (live.type === 'magneticLasso') return state.activeTool === 'magneticLasso';
      return state.activeTool === 'lasso' && state.toolOptions.lassoMode === 'polygon';
    };
    return takeBackDraftPoint(live, {
      interactionRef,
      settle: (draft) => settleDraftStep(draft, shiftKey),
      end: endDraftSteps,
      restart: (draft) => {
        if (draft.type !== 'pen') lassoGestureRef.current = savedLassoGesture;
        settleDraftStep(draft, shiftKey);
      },
      isAlive,
      canRestart: () => !interactionRef.current && !hasLiveCanvasDraft()
        && (live.type !== 'pen' || showsPenPath(useEditorStore.getState().activeTool)),
    });
  }, [endDraftSteps, interactionRef, settleDraftStep]);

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

  const closeOpenLassoTrace = () => {
    const live = interactionRef.current;
    if (live?.type === 'lasso' && live.mode === 'polygon') commitPolygonLasso(live.points);
    else if (live?.type === 'magneticLasso') commitMagneticLasso(live);
  };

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
    magneticHoldRef.current = null;
    const anchors = [...(magneticDraft?.anchors ?? []), anchor];
    setInteraction({ type: 'magneticLasso', anchors, cursor: anchor, segments, livePath: [], livePathFallback: false });
    lassoTraceClickRef.current = { document: live.document, mode: press.mode, vertices: anchors };
  };

  // A new shape looks as the options row says; the layer owns its own colors from then on.
  const newShapePaint = useCallback(() => nextShapePaint({
    vectorFillColor: toolOptions.vectorFillColor, vectorFillEnabled: toolOptions.vectorFillEnabled,
    vectorStrokeColor: toolOptions.vectorStrokeColor, vectorStrokeEnabled: toolOptions.vectorStrokeEnabled, vectorStrokeWidth: toolOptions.vectorStrokeWidth,
  }, { backgroundColor, foregroundColor }), [backgroundColor, foregroundColor, toolOptions.vectorFillColor, toolOptions.vectorFillEnabled,
    toolOptions.vectorStrokeColor, toolOptions.vectorStrokeEnabled, toolOptions.vectorStrokeWidth]);

  const commitShapeLayer = useCallback((rect: RectShape) => {
    const style = newShapePaint();

    // A click with no drag is not a shape; refuse rather than dropping an
    // invisible layer into the stack. A line only needs length, so a
    // horizontal or vertical one (a box with no area) still commits.
    if (!shapeDragHasExtent(toolOptions.shapeKind, rect)) {
      return;
    }
    // Nor is one dragged wholly beside the photo, where nobody would see it.
    const photo = useEditorStore.getState().document;
    if (photo && !reachesPhoto(rect, photo)) return;

    // A line is exempt: it has no Fill or Stroke switch and always gets its stroke below.
    if (toolOptions.shapeKind !== 'line' && !style.fill.enabled && !style.stroke.enabled) {
      showToast('Turn on Fill or Stroke, then draw the shape again.', 'refused');
      return;
    }

    // A line is an open subpath, so a fill alone paints nothing: its one paint is always on.
    const stroke = toolOptions.shapeKind === 'line'
      ? { ...style.line, ...(toolOptions.shapeLineHeads === 'none' ? {} : { heads: toolOptions.shapeLineHeads }) }
      : style.stroke;

    if (toolOptions.shapeKind !== 'line' && addPickedReadyShape(rect, style)) return;
    useEditorStore.getState().addShapeLayer(
      toolOptions.shapeKind,
      { x: rect.x, y: rect.y, w: rect.w, h: rect.h },
      { sides: toolOptions.shapeSides, cornerRadius: toolOptions.shapeCornerRadius, fill: style.fill, stroke },
    );
  }, [newShapePaint, showToast, toolOptions.shapeCornerRadius, toolOptions.shapeKind, toolOptions.shapeLineHeads, toolOptions.shapeSides]);

  const commitPenPath = useCallback((session: PenInteraction) => {
    const path = penDraftToVectorPath(session.anchors, session.closed);

    // Gone: the path it went on from is no longer there, so what was drawn becomes a path of its own.
    const goneOn = session.continues ? writeContinuedPath(session.continues, session, path) : 'gone';
    // Refused for want of memory, the drawn points stay on the canvas to be tried again.
    if (goneOn === 'refused') return;
    if (goneOn === 'written' || !path) {
      retireSteppedDraft();
      interactionRef.current = null;
      setInteraction(null);
      return;
    }

    const style = newShapePaint();

    // The options row's Fill and Stroke decide, open path or closed. Only a path that would
    // paint nothing gets a line's paint instead: neither is on, or Fill alone meets a straight line.
    const rendersSomething = style.stroke.enabled || (penPathFillShows(path) && style.fill.enabled);
    const stroke = rendersSomething ? style.stroke : style.line;

    // Refused for want of memory, the drawn path stays on the canvas to be tried again.
    if (!useEditorStore.getState().addPathLayer(path, { fill: style.fill, stroke })) return;
    retireSteppedDraft();
    interactionRef.current = null;
    setInteraction(null);
    if (!rendersSomething && style.fill.enabled) {
      showToast('A straight line has nothing to fill, so it got a stroke.', 'info');
    }
  }, [interactionRef, newShapePaint, retireSteppedDraft, setInteraction, showToast]);

  // A Shape, Text box or Direct Selection drag ends when its tool is left or the photo closes, so its release cannot act later.
  const hasDocument = document !== null;
  useEffect(() => {
    setInteraction((current) => {
      const tool = current?.type === 'shape' ? 'shape' : current?.type === 'text-placement' ? 'text'
        : current?.type === 'vectorEdit' ? 'directSelect' : null;
      return tool && (tool !== activeTool || !hasDocument) ? null : current;
    });
  }, [activeTool, hasDocument, setInteraction]);

  useCropPutAway({ activeTool, containerRef, document, interactionRef, setInteraction });
  // After the other tools' cleanups, so a path coming back is not cleared by them.
  usePenPutAway({ activeTool, cloneAlignedOffsetRef, containerRef, documentId: document?.id ?? null, interactionRef, setInteraction, showToast });

  // Outside Direct Selection no anchor is selected.
  useEffect(() => {
    if (activeTool !== 'directSelect' || !hasDocument) useEditorStore.getState().setVectorSelection(null);
  }, [activeTool, document?.id, hasDocument]);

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

  const { samplePickerColor, pickerSurfacePoint, readPickerPatch, runPicker } = useColorPickerSample(ports);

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
    const swatch = part('swatch'), beforeSwatch = part('before'), label = part('hex'), rgb = part('rgb'), name = part('name');
    if (swatch) swatch.style.backgroundColor = hex ?? before;
    if (beforeSwatch) beforeSwatch.style.backgroundColor = before;
    const text = hex?.toUpperCase() ?? TRANSPARENT_PICK;
    if (label && label.textContent !== text) label.textContent = text;
    if (rgb) rgb.textContent = hex ? rgbReadout(hex) : '';
    if (name) name.textContent = hex ? colorName(hex) : '';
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
    // On a mask the swatch shows the mask's own grey, not the plain colour, so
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
    if (!altEyedropperActive || brushRingStateRef.current?.adjusting || spacePanning || pressBlock !== null || strokeRef.current !== null || interactionRef.current !== null) {
      hidePickerLoupe();
      return;
    }
    const point = brushCursorRef.current;
    if (point && document) trackPickerLoupe(point, screenToDocument(point));
  }, [activeTool, altEyedropperActive, brushCursorRef, brushRingStateRef, document, hidePickerLoupe, interactionRef, pressBlock, screenToDocument, spacePanning, strokeRef, trackPickerLoupe]);
  useEffect(() => hidePickerLoupe, [hidePickerLoupe]);

  const gradientEdit = useGradientEdit({
    activeTool,
    applyImage,
    backgroundColor,
    blocked: pressBlock !== null,
    commitCompletedResourceCommand,
    copyTarget,
    dirtyRef,
    discardUnchanged: discardUnchangedGradient,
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
    (rect: RectShape, options?: { angle?: number; tip?: number; constrain?: boolean }) => {
      const currentDocument = useEditorStore.getState().document;

      if (!currentDocument) {
        return;
      }

      const angle = options?.angle ?? 0, tip = options?.tip ?? 0;
      if (!rectHasArea(rect)) return;
      const crop = cropOutputRect(rect, currentDocument, angle, options?.constrain !== false, tip);
      if (cropCoversPhoto(crop, currentDocument, angle, tip)) return;
      const operation: Extract<DocumentGeometryOperation, { kind: 'crop' }> = { kind: 'crop', x: crop.x, y: crop.y, width: crop.w, height: crop.h, ...(angle ? { angle } : {}), ...(tip ? { tip } : {}) };
      // The shared executor rejects while a source document edit is active.
      // Retire this crop interaction before entering its synchronous preflight.
      // The painted frame stays until the cropped photo is in the store, where
      // useCropPreviewEntry swaps it: without it the uncropped photo would show for some frames.
      const applying = { source: currentDocument, rect: crop };
      interactionRef.current = null;
      setInteraction((current) => (current?.type === 'crop'
        ? { ...current, rect, angle, tip: tip || undefined, constrain: options?.constrain, drag: undefined, turn: undefined, applying }
        : null));
      void Promise.resolve(executeManualDocumentGeometry(operation)).catch(() => undefined).then((committed) => {
        const { document: cropped, resourceBridge } = useEditorStore.getState();
        const command = committed ? commandPublishedForWitness(committed) : null;
        if (command && cropped) {
          if (!tip) attachHistoryRecordedWitnessV1(command, { ...operation, of: { width: currentDocument.width, height: currentDocument.height } }, currentDocument, cropped);
          // The cut masks were stamped once more after the step was published; the next step is not what wrote them.
          refreshMaskTokens(cropped, resourceBridge);
        }
        if (cropped !== currentDocument) return;
        // Nothing was cropped, so the box is the person's again.
        setInteraction((current) => (current?.type === 'crop' && current.applying === applying ? { ...current, applying: undefined } : current));
      });
    },
    [executeManualDocumentGeometry, interactionRef, setInteraction],
  );
  commitCropRef.current = commitCrop;

  const commitCropPreview = useCallback(
    () => cropPreviewCompletionRef?.current?.apply() ?? false,
    [cropPreviewCompletionRef],
  );

  /** Null when the step could not be drawn, so the drag keeps the last shape that could (ADR 0012). */
  const transformPreview = useCallback((draft: TransformInteraction, corners: TransformCorners): EditorDocument | null => {
    const { before, set, startCorners } = draft;
    if (!isRenderableQuad(corners)) return null;
    if (set) {
      const map = mapBetweenFrames(startCorners, corners);
      const moved = map && mappedLayerSet(set.target, map);
      return moved && { ...before, revision: before.revision + 1, layers: before.layers.map((layer) => moved.get(layer.id) ?? layer) };
    }
    const layer = findLayerById(before.layers, draft.layerId);
    const next = layer && layerCarriedTo(layer, startCorners, corners);
    return next ? updateLayer(before, layer.id, () => next) : null;
  }, []);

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
    liveFields.rest();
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
  }, [cancelPreviewFrame, dirtyRef, dragPreviewDocumentRef, liveFields, previewDocument]);

  const commitQuadTransform = useCallback(
    (draft: TransformInteraction) => {
      const label = draft.mode === 'corner' && draft.distort ? 'Perspective transform' : 'Free transform';
      const after = claimDragPreviewForCommit(draft.before);
      const beforeLayer = findLayerById(draft.before.layers, draft.layerId) ?? null;
      const afterLayer = findLayerById(after?.layers, draft.layerId) ?? null;
      const unchanged = !beforeLayer || !afterLayer || transformCorners(afterLayer).every(
        (corner, index) => {
          const startCorner = transformCorners(beforeLayer)[index];
          return Math.abs(corner.x - startCorner.x) < 1e-6 && Math.abs(corner.y - startCorner.y) < 1e-6;
        },
      );

      // Pointermove state is a presentation aid and React may batch it past
      // pointerup. The exact preview object claimed above is the authoritative
      // final geometry. A failed claim means another mutation won the race;
      // leave that state untouched rather than restoring the drag start.
      if (after && !unchanged) {
        if (beforeLayer.text && (Math.abs(afterLayer.offset.x - beforeLayer.offset.x) > 0.5 || Math.abs(afterLayer.offset.y - beforeLayer.offset.y) > 0.5)) {
          markTextMovedByHand(beforeLayer.id, beforeLayer.offset);
        }
        rememberTransform(transformCorners(beforeLayer), transformCorners(afterLayer));
        const uniformTextScale = draft.mode === 'corner' && !draft.distort && beforeLayer && afterLayer
          ? detectUniformTextCornerScale(beforeLayer, transformCorners(beforeLayer), transformCorners(afterLayer))
          : null;
        const reframed = draft.mode !== 'rotate' && !draft.distort && isPlainPhotoFrame(beforeLayer) && isPlainPhotoFrame(afterLayer)
          && useEditorStore.getState().resizePhotoFrame(draft.layerId, photoFrameBox(afterLayer), label);
        const redrawn = reframed || (uniformTextScale && useEditorStore.getState().scaleTextLayerUniformly(
          draft.layerId,
          uniformTextScale.scale,
          uniformTextScale.nextOffset,
          draft.before,
        )) || ((draft.mode === 'corner' || draft.mode === 'edge') && !draft.distort && redrawScaledShape(beforeLayer, afterLayer, label));
        if (!redrawn) {
          commitDocumentChange(label, draft.before, after);
        }
      }
      setInteraction(null);
    },
    [claimDragPreviewForCommit, commitDocumentChange, setInteraction],
  );

  /** The frame the last move of a set drag previewed; React may batch the interaction state past the release. */
  const layerSetCornersRef = useRef<TransformCorners | null>(null);
  const toolBeforeTransformRef = useRef<ToolId>('move');
  useEffect(() => {
    if (activeTool !== 'transform') toolBeforeTransformRef.current = activeTool;
  }, [activeTool]);

  /** What the drag in flight can line up with, read at its first move. */
  const transformSceneRef = useRef<TransformSnapScene | null>(null);

  const commitSetTransform = useCallback(
    (draft: TransformInteraction) => {
      const corners = layerSetCornersRef.current;
      layerSetCornersRef.current = null;
      const claimed = claimDragPreviewForCommit(draft.before);
      const map = claimed && corners && draft.startCorners ? mapBetweenFrames(draft.startCorners, corners) : null;
      if (map && draft.startCorners && corners) rememberTransform(draft.startCorners, corners);
      if (map) commitLayerSetMap('Free transform', map);
      setInteraction(null);
    },
    [claimDragPreviewForCommit, setInteraction],
  );

  /**
   * Finish a Free Transform, whatever it holds. Enter was the only route in, and a tablet has no Enter; the two commits
   * are private to this hook, so the key handler and any on-canvas control call the same function.
   */
  const commitActiveTransform = useCallback(
    (draft: TransformInteraction) => {
      if (draft.shapeGrip) { commitShapeGripTransform(draft); interactionRef.current = null; setInteraction(null); return; }
      if (draft.set) commitSetTransform(draft);
      else commitQuadTransform(draft);
    },
    [commitQuadTransform, commitSetTransform, interactionRef, setInteraction],
  );

  /** The frame round the words takes a press on its marks for a drag; let go without one, it was a click of the Text tool. */
  const typeAtFrameClick = ({ clientX, clientY, pointerType, timeStamp }: { clientX: number; clientY: number; pointerType: string; timeStamp: number }, live: EditorDocument, point: LocalPoint) => {
    if (point.x < 0 || point.y < 0 || point.x >= live.width || point.y >= live.height) return;
    const words = textLayerAtDocumentPoint(live, point) ?? madeTextAt(live, useEditorStore.getState().selectedLayerIds, point, viewport.zoom);
    const locked = words ? null : lockedTextLayerAtDocumentPoint(live, point);
    if (words) beginInlineTextEdit(words, undefined, { clientX, clientY, pointerType, timeStamp });
    else if (locked) refuseLocked(locked);
    else beginInlineTextPlacement?.({ ...point, w: 0, h: 0 }, false);
  };

  /** Abandon a Free Transform. Escape was likewise the only route out. */
  const cancelActiveTransform = useCallback(
    (draft: TransformInteraction) => {
      // Every drag previews live, so cancelling must replay the pre-drag document.
      restoreDragStartDocument(draft.before);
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
    steadyHostRef.current?.disposePaint();
    const bridge = useEditorStore.getState().resourceBridge;
    if (stroke.targetKind === 'mask') bridge?.restoreMask(stroke.backupId, stroke.layerId);
    else bridge?.restoreLayer(stroke.backupId, stroke.layerId);
    bridge?.disposeBackup(stroke.backupId);
    strokeRef.current = null;
    letGoStrokeSettings();
    dirtyRef.current = true;
    const container = containerRef.current;
    if (container?.hasPointerCapture(stroke.pointerId)) container.releasePointerCapture(stroke.pointerId);
    return true;
  }, [containerRef, dirtyRef, letGoStrokeSettings, retireGradientGesture, steadyHostRef, straightPaintGesture, strokeRef]);

  // A stroke whose pointer is still down. A released heal still waiting on its
  // dabs already owns its History entry, so it is not live.
  const liveStrokePointerId = useCallback((): number | null => {
    const heal = healStrokeRef.current;
    const live = strokeRef.current ?? (heal && !heal.retirePending ? heal : null) ?? cloneRef.current
      ?? convolveRef.current ?? smudgeRef.current ?? liquifyRef.current ?? quickMaskStrokeRef.current;
    return live?.pointerId ?? quickSelect.pointerId() ?? selectedPixels.pointerId() ?? gradientLivePointerId();
  }, [cloneRef, convolveRef, gradientLivePointerId, healStrokeRef, liquifyRef, quickMaskStrokeRef, quickSelect, selectedPixels, smudgeRef, strokeRef]);

  // Escape rolls the live stroke back exactly as a pointercancel would.
  const cancelLiveStroke = useCallback((keepPointerCapture = false): boolean => {
    const pointerId = liveStrokePointerId();
    if (pointerId === null) return false;
    straightPaintGesture?.retire();
    if (quickSelect.pointerId() === pointerId) quickSelect.cancel();
    if (selectedPixels.pointerId() === pointerId) selectedPixels.cancel();
    if (healStrokeRef.current?.pointerId === pointerId) cancelHealStroke();
    const bridge = useEditorStore.getState().resourceBridge;
    const stroke = strokeRef.current;
    if (stroke?.pointerId === pointerId) {
      steadyHostRef.current?.disposePaint();
      if (stroke.targetKind === 'mask') bridge?.restoreMask(stroke.backupId, stroke.layerId);
      else bridge?.restoreLayer(stroke.backupId, stroke.layerId);
      bridge?.disposeBackup(stroke.backupId);
      strokeRef.current = null;
    }
    for (const ref of [cloneRef, convolveRef, smudgeRef] as const) {
      const session = ref.current;
      if (session?.pointerId !== pointerId) continue;
      if (ref === convolveRef) steadyHostRef.current?.disposeConvolve();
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
    letGoStrokeSettings();
    dirtyRef.current = true;
    const container = containerRef.current;
    if (!keepPointerCapture && container?.hasPointerCapture(pointerId)) container.releasePointerCapture(pointerId);
    return true;
  }, [cancelHealStroke, cloneRef, containerRef, convolveRef, dirtyRef, finishQuickMaskPaint, healStrokeRef, interactionRef, letGoStrokeSettings, liquifyRef, liveStrokePointerId, quickSelect, rollBackGradient, selectedPixels, setInteraction, smudgeRef, steadyHostRef, straightPaintGesture, strokeRef]);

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
    if (askSpotPressRef.current) { askSpotPressRef.current = null; ports.endAskStroke?.(null); }
    quickSelect.cancel();
    selectedPixels.cancel();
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
      steadyHostRef.current?.disposeConvolve();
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
      move.carry?.end();
      restoreDragStartDocument(move.before);
      moveRef.current = null;
      pointAtPhotoFrame(null);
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
  const activeDrawableStroke = () => liveDrawableStroke(state);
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
    event.preventDefault();
    const blocked = fullResolutionBlockReason(document.id);
    if (blocked) {
      showToast(blocked, 'info');
      return;
    }
    if (inlineTextEdit && inlineTextSettlementRequiresRetry(commitInlineTextEdit())) {
      return;
    }
    const live = useEditorStore.getState();
    // Committing the text above may have published a new document.
    const { thing, layerIds, activate } = canvasThingAt({
      document: live.document ?? document, point: docPoint, tool: activeTool, autoSelect: toolOptions.moveAutoSelect, selectedLayerIds: live.selectedLayerIds,
      keepLayer: interaction !== null || quickMaskActive || live.activeEditTarget?.kind === 'mask',
      guidesLive: activeTool === 'move' && showGuides && !(showRulers && pointIsOnRulers(point)), zoom: viewport.zoom,
    });
    const picker = { x: point.x, y: point.y, layerIds };
    const area = { documentId: document.id, x: docPoint.x, y: docPoint.y };
    // Ask, while open, marks what is under the pointer and shows that mark's menu instead; never through a frame being pulled.
    if (activeTool !== 'transform' && activeTool !== 'crop' && layerIds.length > 0 && announceAskArea({ ...area, layerIds, pickLayer: () => setLayerPicker(picker) })) {
      return;
    }
    if (activate && thing.kind === 'layers') live.setLayerSelection(live.selectedLayerIds, activate);
    else if (activate) live.setActiveLayer(activate);
    if (thing.kind === 'guide') setSelectedGuideId(thing.guideId);
    setLayerPicker({ ...picker, point: { ...area, thing } });
  };

  const onCanvasDoubleClick = (event: ReactMouseEvent<HTMLElement>) => {
    if (activeTool === 'crop' && interactionRef.current?.type === 'crop') {
      if (event.target instanceof Element && event.target.closest('[data-crop-preview]')) return;
      event.preventDefault();
      const crop = interactionRef.current;
      if (!document || crop.drawHorizon) return;
      // Inside the box only: beside it, or on a line being traced, a double-click means something else.
      const cropRect = cropOutputRect(crop.rect, document, crop.angle ?? 0, crop.constrain !== false, crop.tip);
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
    const layer = textLayerAtDocumentPoint(document, docPoint)
      ?? (activeTool === 'move' ? wordsOfShapeAt(document, docPoint) : null);

    if (layer && beginInlineTextEdit(layer)) {
      moveRef.current = null;
      // Opening the text made it the current layer, which `document` from before does not know.
      publishPreviewDocument(useEditorStore.getState().document ?? document);
      event.preventDefault();
      return;
    }

    if (layer) {
      return;
    }

    const code = codeLayerAtDocumentPoint(document, docPoint);
    if (code) {
      moveRef.current = null;
      if (!refuseLocked(code)) {
        useEditorStore.getState().setActiveLayer(code.id);
        useCodeDialogStore.getState().openEdit(code.id);
      }
      event.preventDefault();
      return;
    }

    // Double-clicking text is how the editor is opened, so a double-click that
    // opens nothing because the layer is locked must say so rather than read as
    // a dead canvas.
    const lockedTextLayer = lockedTextLayerAtDocumentPoint(document, docPoint);

    if (lockedTextLayer) {
      refuseLocked(lockedTextLayer);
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

    // Space with Command zooms in at the press and with Option out, whatever the tool, as in Photoshop.
    if (event.button === 0 && spacePressedRef.current && (event.metaKey || event.ctrlKey || event.altKey)) {
      zoomStepAt(event.altKey ? 'out' : 'in', point);
      event.preventDefault();
      return;
    }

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
        trail: [{ x: point.x, y: point.y, at: event.timeStamp }],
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
      if (interaction.applying?.source === document) {
        event.preventDefault();
        return;
      }
      if (interaction.drawHorizon) {
        startRectPointer(event, { ...interaction, horizon: { start: docPoint, current: docPoint, pointerId: event.pointerId, baseAngle: interaction.angle ?? 0 } });
        return;
      }
      const cropRect = cropOutputRect(interaction.rect, document, interaction.angle ?? 0, interaction.constrain !== false, interaction.tip);
      const target = rectHasArea(cropRect) ? cropTargetAt(cropRect, docPoint, viewport.zoom, document, interaction.angle, event.metaKey || event.ctrlKey, interaction.tip) : null;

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
      if (!target && rectHasArea(cropRect)) {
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
    // A lasso traced by clicks takes no corner there: a stray click must not close it.
    // Nor do Clone and the Healing Brush set a source there, or a spot for Ask, unless Ask takes a drag too.
    const dragsInFromOutside = TOOL_CANVAS[activeTool].startsOffPhoto
      && !(activeTool === 'lasso' && toolOptions.lassoMode === 'polygon')
      && !((activeTool === 'clone' || activeTool === 'heal') && (event.altKey || useEditorStore.getState().toolOptions.cloneSourceArmed || (ports.askSpotPointActive?.() === true && !ports.askTakesStroke?.())))
      && !(event.altKey && TOOL_CANVAS[activeTool].altPicksColor && !useEditorStore.getState().quickMaskActive);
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
      // so drop it. A new document also ends a straight-line anchor. A Pen
      // path stays: `usePenPutAway` puts it away if the photo itself changed.
      if (useEditorStore.getState().document !== currentDocument) straightPaintGesture?.retire();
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
    if (!useEditorStore.getState().quickMaskActive && event.altKey && event.button === 0 && TOOL_CANVAS[activeTool].altPicksColor) {
      straightPaintGesture?.retire();
      startPickerDrag(event, point, docPoint, false);
      return;
    }

    // Quick Mask above routes its strokes to the selection. Here, visibility
    // applies to both drawables, while live-content protection applies to pixels.
    if (isProtectedLayerRasterMutationTool(activeTool)) {
      if (compositorRef.current?.isContextLost?.() === true) { straightPaintGesture?.retire(); showToast(paintStrokeCopy.displayUnavailable, 'info'); event.preventDefault(); return; }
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

      const lock = settingSource || (activeTool === 'heal' && ports.askSpotPointActive?.() === true) ? null
        : paintLockRefusal(document);
      if (lock) {
        straightPaintGesture?.retire();
        showToast(lock.message, 'refused', lock.action);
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

      if (protectedTarget?.kind === 'layer' && !(activeTool === 'heal' && ports.askTakesStroke?.())) {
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

    if (activeTool === 'blurSharpen' || activeTool === 'smudge' || activeTool === 'historyBrush') {
      const participates = event.button === 0 && (event.pointerType === 'mouse' || event.pointerType === 'pen');
      const segmentStart = participates ? straightPaintGesture?.prepare(event, docPoint) ?? null : null;
      const start = segmentStart ?? docPoint;
      if (activeTool === 'blurSharpen' ? beginConvolve(event, start) : activeTool === 'smudge' ? beginSmudge(event, start) : beginClone(event, start, 'history')) {
        const session = convolveRef.current ?? smudgeRef.current ?? cloneRef.current;
        if (segmentStart && session) {
          session.straightSegment = true;
          if (!continueConvolve(event, docPoint) && !continueClone(event, docPoint)) continueSmudge(event, docPoint);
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
          askSpotPressRef.current = { pointerId: event.pointerId, document, start: point, mark: docPoint, dragged: false, trail: [docPoint], end: ports.endAskStroke };
          event.currentTarget.setPointerCapture(event.pointerId);
        }
        event.preventDefault(); return;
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
      const existingTextLayer = textLayerAtDocumentPoint(document, docPoint)
        ?? madeTextAt(document, useEditorStore.getState().selectedLayerIds, docPoint, viewport.zoom);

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
        refuseLocked(lockedTextLayer);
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
      if (useEditorStore.getState().document !== currentDocument) return;

      const existing = interaction?.type === 'pen' ? interaction : null;
      const first = existing?.anchors[0] ?? null;

      // With no path in hand, a press on the active layer's own path works on it. Shift starts a new path there.
      const pressed = existing || event.shiftKey ? null : pressPenOnPath(currentDocument, docPoint, viewport.zoom);
      if (pressed) {
        if (pressed.kind === 'blocked') showToast(DELETE_VECTOR_ANCHOR_BLOCKED, 'info');
        if (pressed.kind === 'draft') setInteraction({ type: 'pen', ...pressed.draft, closed: false, cursor: docPoint });
        setPenHover(null);
        return;
      }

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
      // The end a drawn path was taken up at keeps its curve, however often it is pressed.
      if (existing?.continues?.startCount === placed.length && penDraftRetakesLast(placed, docPoint, viewport.zoom)) return;
      const anchors: PenDraftAnchor[] = last && penDraftRetakesLast(placed, docPoint, viewport.zoom)
        ? [...placed.slice(0, -1), { x: last.x, y: last.y }]
        : [...placed, last ? snapAngleEndpoint(last, docPoint, event.shiftKey) : { x: docPoint.x, y: docPoint.y }];
      setInteraction({
        type: 'pen',
        anchors,
        continues: existing?.continues,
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
        if (refuseLocked(layer) || !pressed) return;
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
      if (refuseLocked(layer)) {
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
      const { target: layer, lockedOnTop } = editTarget?.kind === 'mask' ? { target: activeLayerOf(document), lockedOnTop: null }
        : selectedPixels.holds(document, docPoint) ? { target: activeLayerOf(document), lockedOnTop: null }
          : movePressAt(document, docPoint, autoSelectAtPress(toolOptions.moveAutoSelect, event), useEditorStore.getState().selectedLayerIds, viewport.zoom);

      if (!layer) {
        const lock = lockedOnTop && lockRefusal(document, lockedOnTop);
        if (lock) {
          showToast(lock.message, 'refused', lock.action);
          event.preventDefault();
        }
        return;
      }

      // Several selected layers move together when the press is on one of them.
      const selection = editTarget?.kind === 'mask' ? undefined : moveSelectionIds(layer, useEditorStore.getState().selectedLayerIds);
      const lock = moveLockRefusal(document, layer, editTarget?.kind === 'mask' ? layer.id : undefined, selection);
      if (lock) {
        showToast(lock.message, 'refused', lock.action);
        event.preventDefault();
        return;
      }

      let before = currentDocument ?? document;
      const staysPut = document.activeLayerId !== layer.id && !selection && !event.altKey && photoUnderTheRest(document, layer);
      if (document.activeLayerId !== layer.id && !staysPut) {
        if (selection) useEditorStore.getState().setLayerSelection(selection, layer.id);
        else useEditorStore.getState().setActiveLayer(layer.id);
        // Activating the layer publishes a new document; the drag preview may
        // only replace the object it started from, so start from that one.
        before = useEditorStore.getState().document ?? before;
      }

      guideSnapMarksRef.current = null;
      if (selectedPixels.press(event, before, layer, docPoint)) return;
      moveRef.current = {
        pointerId: event.pointerId,
        before,
        layerId: layer.id,
        start: docPoint,
        offset: layer.offset,
        offsets: moveTargetOffsets(document, layer, editTarget?.kind === 'mask' ? layer.id : undefined, selection),
        copies: event.altKey && editTarget?.kind !== 'mask',
        commandPressed: event.metaKey || event.ctrlKey,
        staysPut,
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
        ...(activeTool === 'crop' ? { constrain: useCropSession.getState().constrain, angle: interaction?.type === 'crop' ? interaction.angle : undefined, tip: interaction?.type === 'crop' ? interaction.tip : undefined } : {}),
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
        steadyHostRef.current?.cancelLassoSnap();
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

      event.preventDefault();
      const target = activeLayerOf(document), lock = corners || !target ? null : moveLockRefusal(document, target, undefined, selectedLayerIds);
      if (lock) showToast(lock.message, 'refused', lock.action);
      if (!corners || !transformHandle || (!layer && !transformSet)) return;
      const angle = transformSet ? frameAngle(corners) : layer!.rotation;
      layerSetCornersRef.current = null;
      transformSceneRef.current = null;
      setInteraction({
        type: 'transform',
        mode: transformHandle.kind === 'body' ? 'quad-move' : transformHandle.kind,
        ...(transformSet
          ? { set: { target: transformSet, memberIds: transformSet.members.map(({ id }) => id) } }
          : { distort: (toolOptions.transformMode ?? 'scale') !== 'scale' || event.ctrlKey || event.metaKey, perspective: toolOptions.transformMode === 'perspective' }),
        lockAspect: true,
        layerId: layer?.id ?? document.activeLayerId ?? transformSet!.members[0]!.id,
        before: document,
        start: docPoint,
        current: docPoint,
        startRotation: angle,
        rotation: angle,
        startCorners: corners,
        corners,
        handleIndex: transformHandle.index,
        pendingPressClient: { x: event.clientX, y: event.clientY },
      });
      event.currentTarget.setPointerCapture(event.pointerId);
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
  }, brushRingStateRef);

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
  /** A flicked photo slides on. Anything else that moves the view, a new photo or a tab switch ends it. */
  const coastPan = (velocity: LocalPoint, lastMoveAt: number) => {
    const start = useEditorStore.getState();
    let written = start.viewport;
    stopPanCoastRef.current?.();
    stopPanCoastRef.current = startPanCoast(velocity, lastMoveAt, (distance) => {
      const live = useEditorStore.getState();
      if (live.viewport !== written || !live.document || live.document.id !== start.document?.id
        || live.documentReplacementEpoch !== start.documentReplacementEpoch || tabOperationBusyRef.current) return false;
      const wanted = { panX: start.viewport.panX + distance.x, panY: start.viewport.panY + distance.y };
      setViewport(panWithinReach(written, wanted, live.document, live.canvasSize));
      written = useEditorStore.getState().viewport;
      return true;
    });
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
    if (spotPress?.pointerId === event.pointerId && followAskSpotPress(spotPress, point, screenToDocument(point))) ports.drawAskStroke?.(event.currentTarget, spotPress.trail);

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
      trackPan(pan.trail, { x: point.x, y: point.y, at: event.timeStamp });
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
      && !quickMaskActive && activeEditTarget?.kind !== 'mask' && toolOptions.moveAutoSelect !== 'off' && !selectedPixels.holds(document, docPoint)
      ? movePressAt(document, docPoint, toolOptions.moveAutoSelect, selectedLayerIds, viewport.zoom).target?.id ?? null : null;
    if (selectedPixels.move(event, docPoint, viewport.zoom)) return;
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
    const altEyedropperHover = !quickMaskActive && modifierKeysRef.current.altKey && TOOL_CANVAS[activeTool].altPicksColor && !pressBlockRef.current;
    const pickerDragging = pickerDragRef.current?.pointerId === event.pointerId;
    if ((pickerDragging || ((activeTool === 'picker' || altEyedropperHover) && event.buttons === 0)) && !spacePressedRef.current) trackPickerLoupe(point, docPoint);
    else if (activeTool === 'picker' || TOOL_CANVAS[activeTool].altPicksColor) hidePickerLoupe();
    const cropTarget = activeTool === 'crop' && interaction?.type === 'crop' && document
      ? (() => {
            // Draw Horizon: a press anywhere draws the line, so no resize cursor.
          if (interaction.drawHorizon) return 'draw';
          const cropRect = cropOutputRect(interaction.rect, document, interaction.angle ?? 0, interaction.constrain !== false, interaction.tip);
          if (!rectHasArea(cropRect)) return null;
          return cropTargetAt(cropRect, docPoint, viewport.zoom, document, interaction.angle, event.metaKey || event.ctrlKey, interaction.tip) ?? cropTurnCursor(docPoint, document);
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
          return cursorClassForTransformHandle(hitTransformHandle(corners, docPoint, viewport.zoom), corners);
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
    setPenHover(activeTool === 'pen' && !interaction && event.buttons === 0 && !event.shiftKey
      ? penPathTarget(document, docPoint, viewport.zoom)?.onPath.kind ?? null : null);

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
      && TOOL_CANVAS[activeTool].warmsStroke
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
      if (carryMoveToOtherPhoto(move, event, docPoint, { guideSnapMarksRef, moveRef, restoreDragStartDocument, schedulePreviewDocument }) || move.staysPut) {
        event.preventDefault();
        return;
      }
      if (move.copies && !move.copy && !showMoveCopy(move, moveRef)) {
        moveRef.current = null;
        return;
      }
      const snaps = moveDragSnaps(move, event);
      const { rawOffset, lockHorizontalPosition, lockVerticalPosition } = moveDragTravel(move, docPoint, event.shiftKey);
      let nextOffset = rawOffset;
      let guideHit: RectGuideSnap | null = null;
      // Snap the box the person sees: a group's layers together, a
      // free-transformed layer by its quad, a rotated layer by its turned box.
      const startBounds = showGuides && snapToGuides && snaps ? moveTargetVisibleBounds(move.before, move.offsets) : null;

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
        snaps: snapToGuides && snaps && !maskTarget,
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
        gaps: aligned.gaps,
        text: moveDistanceText(delta, aligned.lines.filter((line) => line.canvasCenter).length === 2),
        // A carried outline says where it is beside the pointer, and two readouts would lie on each other.
        pointer: !move.copies && selectedPixels.carryOutline(move, delta) ? { x: NaN, y: NaN } : docPoint,
      };

      schedulePreviewDocument(
        move.before,
        move.copy ? shownMoveCopy(move, move.copy, delta) : updateMovedLayerOffsets(
          move.before,
          move.offsets,
          nextOffset.x - move.offset.x,
          nextOffset.y - move.offset.y,
          useEditorStore.getState().activeEditTarget?.kind === 'mask' ? move.layerId : undefined,
        ),
      );
      if (!move.copies) trackPhotoFrameSwap(move, docPoint);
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
      const angle = interaction.constrain === false ? 0 : interaction.angle ?? 0, tip = interaction.constrain === false ? 0 : interaction.tip ?? 0;
      const dragOptions = document && {
        ratio: sessionCropRatio(toolOptions.cropAspectRatio, document), shiftKey: event.shiftKey, altKey: event.altKey, size: document, angle, tip,
      };
      const guides = edgeSnapGuides(event);
      const slide = (from: RectShape, x: number, y: number) => (
        !document ? from : angle || tip ? slideRotatedCrop(from, x, y, document, angle, tip) : moveRectWithinBounds(from, x, y, document)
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
      event.preventDefault();
      if (interaction.shapeGrip) { const next = stepShapeGripTransform(interaction, docPoint); if (next) setInteraction(next); return; }
      // Screen distance, so hand shake stays a click at any zoom. Once the press
      // becomes a drag it stays one, even if the pointer comes back.
      if (!transformPressIsDrag(interaction, event.clientX, event.clientY)) return;
      const { before, set } = interaction;
      const { showGuides: guidesShown } = useEditorStore.getState();
      const scene = snapToGuides
        ? transformSceneRef.current ??= transformSnapScene(before, set?.memberIds ?? [interaction.layerId], guidesShown ? before.guides : [])
        : null;
      const step = transformStep(
        interaction, docPoint, event, set ? null : findLayerById(before.layers, interaction.layerId) ?? null, scene, viewport.zoom,
      );
      const next = transformPreview(interaction, step.corners);
      // A shape that could not be drawn is refused outright: the drag does not
      // move, and the last valid one stays on screen.
      if (!next) return;
      setInteraction({ ...interaction, pendingPressClient: undefined, current: docPoint, corners: step.corners, rotation: step.rotation, marks: step.marks });
      if (set) layerSetCornersRef.current = step.corners;
      schedulePreviewDocument(before, next, set ? step.corners : undefined);
      return;
    }

    if (interaction?.type === 'magneticLasso') {
      const anchor = interaction.anchors[interaction.anchors.length - 1];

      if (anchor && document) {
        // Presentation only: the scheduler publishes a new live path on a
        // trailing frame, so no state churns per move and document.selection
        // is untouched until the boundary closes.
        const cursor = {
          x: Math.min(document.width - 1, Math.max(0, docPoint.x)),
          y: Math.min(document.height - 1, Math.max(0, docPoint.y)),
        };
        const held = magneticHoldRef.current;
        const resume = magneticResumeDistance(viewport.zoom);
        if (held && Math.hypot(docPoint.x - held.x, docPoint.y - held.y) >= resume) magneticHoldRef.current = null;
        // Well off the photo the pointer is on its way to a menu or a button, not along an edge.
        const onPhoto = Math.hypot(docPoint.x - cursor.x, docPoint.y - cursor.y) <= resume;
        requestMagneticPath(anchor, cursor, onPhoto && magneticHoldRef.current === null);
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
      const previewContent = interaction.kind === 'radius'
        // A corner's grab offset is the press itself, negated, so `target` is the distance dragged; a ready-shape handle reads `sourcePoint`.
        ? draggedCornerOrReadyGrip(interaction.startContent, interaction.ref, sourcePoint!, target)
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
      const cursor = activeTool !== 'pen' ? null : last && !penDraftCanClose(interaction.anchors, docPoint, viewport.zoom)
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
        const { mark, document: { height, width } } = askSpotPress;
        if (mark.x >= 0 && mark.y >= 0 && mark.x < width && mark.y < height) ports.markAskSpot?.(mark);
      } else if (askSpotPress.dragged) {
        ports.endAskStroke?.(!cancelledBecauseHidden && event.type === 'pointerup' && useEditorStore.getState().document === askSpotPress.document ? askSpotPress.trail : null);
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
      const flick = event.type === 'pointerup' && !cancelledBecauseHidden ? flickVelocity(pan.trail, event.timeStamp) : null;
      if (flick) coastPan(flick, pan.trail.at(-1)!.at);

      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }

      return;
    }

    const hidden = event.type !== 'pointercancel' && (cancelledBecauseHidden || drawableStrokeIsHidden(event.pointerId));
    const cancelled = event.type === 'pointercancel' || hidden;
    if (selectedPixels.end(event, cancelled, screenToDocument(getLocalPoint(event.clientX, event.clientY)), viewport.zoom)) return;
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
        steadyHostRef.current?.disposePaint();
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
        steadyHostRef.current?.disposeConvolve();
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
          // A stroke that healed what lies on the layer has nothing to say about the part beside it.
          if (!healing.refusal?.offLayer || diff.before.length === 0) flushHealRefusal();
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
        if (healing.dabs.pending || healing.scratch?.doubtful()) {
          const pending = { settleSync: () => healing.dabs.settleSync(), cancel: cancelHealStroke };
          pendingAsyncCommitRef.current = pending;
          const unregister = registerPendingRasterCommit(pending.settleSync);
          healing.retirePending = () => {
            unregister();
            if (pendingAsyncCommitRef.current === pending) pendingAsyncCommitRef.current = null;
          };
        }
        healing.dabs.release(complete, (signal, waiting) => healScratchAgain(healing, compositorRef.current, signal, waiting, () => { dirtyRef.current = true; })?.catch((error) => {
          if (!signal.aborted) showToast(pixelFailureReason('Healing could not be applied here. The layer is as it was before the stroke. Try again.'), 'error');
          throw error;
        }) ?? null);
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
      pointAtPhotoFrame(null);

      if (cancelled || move.carry) {
        restoreDragStartDocument(move.before);
        if (cancelled) move.carry?.end();
        else move.carry?.drop(event.clientX, event.clientY);
      } else if (move.staysPut) {
        const released = screenToDocument(getLocalPoint(event.clientX, event.clientY));
        if (moveDragStarted(move.start, released, viewport.zoom)) showToast(lockRefusalCopy.photoStays, 'info');
        else useEditorStore.getState().setActiveLayer(move.layerId);
      } else if (move.copy) {
        if (restoreDragStartDocument(move.before)) keepMoveCopy(move);
      } else if (after && after !== move.before) {
        const ownedAfter = claimDragPreviewForCommit(move.before);
        if (ownedAfter) {
          // `ownedAfter` is the exact last preview object this drag published,
          // so no same-document History or automation edit can be overwritten
          // while rebasing the drag-start predecessor for the commit.
          const movedLayer = findLayerById(move.before.layers, move.layerId);
          const editTarget = useEditorStore.getState().activeEditTarget;
          const swapped = photoFramesSwappedBy(move);
          if (swapped) commitDocumentChange(SWAP_PHOTOS_LABEL, move.before, swapped);
          else commitLayerDrag(moveHistoryLabel(move.before, movedLayer, move.offsets, 'Move', editTarget?.kind === 'mask' ? editTarget.layerId : undefined), move.before,
            withCarriedSelection(move.before, ownedAfter, move.offsets, move.marks?.delta ?? { x: 0, y: 0 }), move.offsets);
        }
      } else if (!move.marks && !move.copies && !event.shiftKey && !event.ctrlKey) {
        const { activeEditTarget: edited, selectedLayerIds: several, setActiveLayer } = useEditorStore.getState();
        const one = edited?.kind === 'mask' ? null
          : clickedOneOfSeveral(move.before, move.start, autoSelectAtPress(toolOptions.moveAutoSelect, event), several, viewport.zoom);
        if (one) setActiveLayer(one.id);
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

    if (cancelled && interaction && interaction.type !== 'pen') {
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
    } else if (interaction?.type === 'transform') {
      const isClick = activeTool === 'text' && interaction.pendingPressClient !== undefined;
      commitActiveTransform(interaction);
      if (isClick && document && useEditorStore.getState().document === document) typeAtFrameClick(event, document, interaction.start);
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
        const drawnPoints = interaction.points.map((point) => ({ x: point.x, y: point.y }));
        const selection = rasterizePolygon(interaction.points, { width: document.width, height: document.height, antialias: true });
        if (selection.bounds) {
          applySelection(applyFeatherRadius(selection, toolOptions.featherRadius, true), combineMode, 'Lasso select');
          const afterDrawn = useEditorStore.getState().document;
          if (!cancelled && isSteadyEnabled('lasso', toolOptions) && compositorRef.current && afterDrawn && afterDrawn !== document) steadyHost().scheduleLassoSnap({ compositor: compositorRef.current, documentBeforeCommit: document, documentAfterDrawn: afterDrawn, drawnPoints, zoom: viewport.zoom, featherRadius: toolOptions.featherRadius, combineMode, applySelection, beginBusyOverlay: beginWandBusyOverlay });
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
      setInteraction({ ...interaction, drag: undefined });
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
            interaction.ref.subpathIndex === -1 ? 'Edit shape' : interaction.kind === 'radius' ? 'Edit corner radius' : interaction.kind === 'anchor' ? 'Move anchor' : 'Move handle',
          );
        }

        setInteraction(null);
      }
    } else if (interaction?.type === 'crop') {
      if (interaction.horizon?.pointerId === event.pointerId) {
        // Too short to be a line: the mode stays on for another try.
        const { proposed } = interaction.horizon;
        setInteraction(proposed === undefined ? { ...interaction, horizon: undefined } : { ...interaction, angle: proposed, tip: undefined, horizon: undefined, drawHorizon: false });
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
    const canRestore = (): boolean | 'never' => {
      const state = useEditorStore.getState();
      const target = state.document;
      if (target?.id !== from.id) return 'never';
      // The box belongs to Crop; another tool keeps it waiting until Crop is active again.
      return (!interactionRef.current || cropFrameAtRest(interactionRef.current))
        && !hasLiveCanvasDraft()
        && state.activeTool === 'crop'
        && target.width === from.width
        && target.height === from.height;
    };
    return {
      canRestore,
      restore: () => {
        if (canRestore() !== true) return false;
        interactionRef.current = live;
        setInteraction(live);
        return true;
      },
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
      if (event.key === 'Escape' && !event.isComposing && askSpotPressRef.current) { const { end } = askSpotPressRef.current; askSpotPressRef.current = null; end?.(null); event.preventDefault(); return; }
      // Keys on Hub tiles and panes reach this listener outside editable controls.
      if (editorSurfaceKeysSuspended() || isAutomationWorkspaceTarget(event.target) || isEditableTarget(event.target)) {
        return;
      }
      if (!event.isComposing && event.keyCode !== 229 && spacePressedRef.current) straightPaintGesture?.leave();
      if (event.defaultPrevented) return;
      // Any other key acts on the photo as the arrows left it.
      if (event.key !== 'Shift' && !event.key.startsWith('Arrow')) selectedPixels.settleNudge();
      if ((event.key === 'Enter' || event.key === 'Escape')
        && event.target instanceof Element && event.target.closest('[data-crop-preview="true"]')) return;
      // Enter on a focused button presses that button; it never also finishes or drops a path.
      const enterForPath = event.key === 'Enter' && !(event.target instanceof Element && event.target.closest('button'));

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

        if (enterForPath) {
          // One anchor encloses nothing: keep it rather than throw the trace away.
          if (liveInteraction.anchors.length >= 2) commitMagneticLasso(withMagneticEdgeShown(liveInteraction));
          event.preventDefault();
          return;
        }
      }

      // Backspace takes back the last Pen anchor or lasso point, whatever was edited since; Redo puts it back.
      const stepped = steppedDraft(liveInteraction);
      if ((event.key === 'Backspace' || event.key === 'Delete') && stepped) {
        takeBackCanvasDraft(() => takeBackPoint(stepped, event.shiftKey));
        if (!interactionRef.current) emptiedDraftEpochRef.current = steppedDraftEpochRef.current;
        event.preventDefault();
        return;
      }

      // Pen keys mirror the magnetic lasso: Escape abandons, Enter commits what is there.
      if (interaction?.type === 'pen') {
        if (event.key === 'Escape') {
          retireSteppedDraft();
          interactionRef.current = null;
          setInteraction(null);
          event.preventDefault();
          return;
        }

        if (enterForPath) {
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

      if (selectedPixels.escape(event)) return;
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
        liveMove.carry?.end();
        restoreDragStartDocument(liveMove.before);
        const moveContainer = containerRef.current;
        if (moveContainer?.hasPointerCapture(liveMove.pointerId)) moveContainer.releasePointerCapture(liveMove.pointerId);
        dirtyRef.current = true;
        event.preventDefault();
        return;
      }

      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && interaction?.type === 'crop') {
        // An untouched frame has nothing to give back: Esc leaves Crop, as Cancel does. `useCropPutAway` clears the frame.
        if (cropFrameAtRest(interaction) && !interaction.drawHorizon) useEditorStore.getState().setActiveTool('move');
        else cancelCropStep(interaction);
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
        if (brushAdjust.cancel() || cancelPaintGesture() || cancelLiveStroke() || steadyHostRef.current?.cancelConvolveRefine() || quickSelect.cancel() || straightPaintGesture?.retire() || steadyHostRef.current?.cancelLassoSnap()) {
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

        const rect = cropOutputRect(interaction.rect, currentDocument, interaction.angle ?? 0, interaction.constrain !== false, interaction.drawHorizon ? 0 : interaction.tip);

        if (!rectHasArea(rect)) {
          return;
        }

        const { x: dx, y: dy } = arrowNudge(event.key, event.shiftKey)!;
        const nextRect = (interaction.angle || (!interaction.drawHorizon && interaction.tip)) && interaction.constrain !== false
          ? moveConstrainedRotatedCrop(rect, dx, dy, currentDocument, interaction.angle ?? 0, interaction.drawHorizon ? 0 : interaction.tip)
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

      // Every release has already applied, so Enter means "done": back to the tool that was in hand.
      if (event.key === 'Enter' && activeTool === 'transform' && !interaction && !event.repeat && !event.isComposing && event.keyCode !== 229
        && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
        && !(event.target instanceof Element && event.target.closest('button, a, [role="button"], [role="menuitem"], [role="option"], [role="treeitem"], [tabindex="0"]'))) {
        event.preventDefault();
        useEditorStore.getState().setActiveTool(toolBeforeTransformRef.current);
        return;
      }

      if (enterForPath && liveInteraction?.type === 'lasso' && liveInteraction.mode === 'polygon') {
        // Too few corners to enclose an area: keep them rather than throw the trace away.
        if (liveInteraction.points.length >= 3) commitPolygonLasso(liveInteraction.points);
        event.preventDefault();
        return;
      }

      // Escape or Enter after every point was undone still ends the path for good and drops its Redo entries.
      if ((event.key === 'Escape' || enterForPath) && !liveInteraction && !event.isComposing && event.keyCode !== 229
        && (activeTool === 'pen' || activeTool === 'magneticLasso' || (activeTool === 'lasso' && toolOptions.lassoMode === 'polygon'))) {
        retireSteppedDraft();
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
          if (!layer?.vector || !ref || refuseLocked(layer)) return;
          const next = deleteVectorAnchor(layer.vector, ref);
          if (next) store.updateVectorContent(layer.id, next, 'Delete anchor');
          else showToast(DELETE_VECTOR_ANCHOR_BLOCKED, 'info');
          return;
        }
      }

      // The shape or words in the frame are an object: Delete removes them. With a selection it clears those pixels, as ever.
      const framed = interaction || inlineTextEdit || moveRef.current ? null : framedLayer(useEditorStore.getState());
      if (framed && (event.key === 'Delete' || event.key === 'Backspace') && !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey
        && !event.shiftKey && !useEditorStore.getState().document?.selection?.bounds) {
        event.preventDefault();
        deleteFramedLayer(framed, showToast);
        return;
      }

      if ((event.key === 'Delete' || event.key === 'Backspace') && !event.repeat && !event.shiftKey && (!interaction || cropFrameAtRest(interaction))) {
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
          if (!isClear && (colorsWordsOrShapes(isBackgroundFill ? backgroundColor : foregroundColor, showToast)
            || fillKeyAddsLayer(isBackgroundFill ? 'background' : 'foreground', showToast))) {
            event.preventDefault();
            return;
          }

          const target = getDrawableTarget();
          if (!target) {
            refuseWithoutPixelLayer(showToast, 'Select a pixel layer first.');
            event.preventDefault();
            return;
          }
          if (!target.layer.locked) {
            const coverage = eraseCoverageForTarget(target, currentDocument.selection);
            if (coverage) {
              const label = isClear
                ? 'Delete selected pixels'
                : isForegroundFill
                  ? 'Fill with foreground color'
                  : 'Fill with background color';
              const fill = hexToRgba(isBackgroundFill ? backgroundColor : foregroundColor);
              applySelectionEdit({
                target,
                coverage,
                label,
                color: drawablePaintColor(target, fill, isClear),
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

        const ownsKey = event.target === containerRef.current || event.target === globalThis.document.body;
        const pathInHand = emptiedDraftEpochRef.current === steppedDraftEpochRef.current
          && (activeTool === 'pen' || activeTool === 'magneticLasso' || activeTool === 'lasso');
        if (ownsKey && !event.altKey && !command && !event.isComposing && event.keyCode !== 229 && !currentDocument?.selection?.bounds
          && !interactionRef.current && !inlineTextEdit && activeTool !== 'transform' && !pathInHand) {
          event.preventDefault();
          deleteLayerFromPhoto(showToast);
          return;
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

        if (!currentDocument || !layer?.vector || !ref || refuseLocked(layer)) {
          return;
        }

        const { x: dx, y: dy } = arrowNudge(event.key, event.shiftKey)!;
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

      if ((activeTool === 'move' || activeTool === 'transform' || framed) && plainArrow) {
        const { x: dx, y: dy } = arrowNudge(event.key, event.shiftKey)!;
        if (activeTool === 'move' && !interaction && selectedPixels.nudge(event, dx, dy)) return;
        // Mid-drag, a nudge would commit the live preview and strand the
        // drag's own commit on release.
        if (moveRef.current || selectionMoveRef.current || interaction) {
          event.preventDefault();
          return;
        }
        const store = useEditorStore.getState();
        const currentDocument = store.document;
        const active = activeLayerOf(currentDocument);
        // An adjustment has no place of its own; the pictures chosen with it do, and a drag moves them.
        const layer = active?.type === 'adjustment' && activeTool === 'move' && store.activeEditTarget?.kind !== 'mask'
          ? currentDocument?.layers.filter(({ id, type }) => type !== 'adjustment' && store.selectedLayerIds.includes(id)).at(-1) ?? active
          : active;
        // Free Transform nudges what its frame holds, and leaves a set's locked layers where they are, as its drag does.
        const frameSet = activeTool === 'transform' ? layerSetTarget(currentDocument, layer?.id, store.selectedLayerIds) : null;

        if (!currentDocument || !layer || layer.type === 'adjustment') {
          return;
        }

        const editKind = activeTool === 'move' && store.activeEditTarget?.kind === 'mask' ? 'mask' : 'layer';
        const selection = editKind === 'mask' ? undefined : moveSelectionIds(layer, store.selectedLayerIds);
        const frame = frameSet && layerSetFrame(frameSet);
        const lock = frameSet && frame ? null : moveLockRefusal(currentDocument, layer, editKind === 'mask' ? layer.id : undefined, frameSet ? store.selectedLayerIds : selection);
        if (lock) {
          event.preventDefault();
          showToast(lock.message, 'refused', lock.action);
          return;
        }
        if (frameSet && !frame) {
          event.preventDefault();
          showToast(toolPressBlockCopy[frameSet.locked + frameSet.hidden > 0 ? 'transform-set-fixed' : 'transform-set-empty'], 'info');
          return;
        }

        event.preventDefault();
        const blocked = fullResolutionBlockReason(currentDocument.id);
        if (blocked) {
          showToast(blocked, 'info');
          return;
        }

        const offsets = frameSet
          ? Object.fromEntries([...frameSet.members, ...frameSet.masks, ...frameSet.areas].map(({ id, offset }) => [id, { ...offset }]))
          : moveTargetOffsets(currentDocument, layer, editKind === 'mask' ? layer.id : undefined, selection);
        const shifted = updateMovedLayerOffsets(currentDocument, offsets, dx, dy, editKind === 'mask' ? layer.id : undefined);
        const after = activeTool === 'move' ? withCarriedSelection(currentDocument, shifted, offsets, { x: dx, y: dy }) : shifted;
        const runLayerId = selection || frameSet ? Object.keys(offsets).join(',') : layer.id;
        layerNudgeRunRef.current = commitLayerNudge(layerNudgeRunRef.current, moveHistoryLabel(currentDocument, layer, offsets, 'Nudge', editKind === 'mask' ? layer.id : undefined),
          currentDocument, after, offsets, runLayerId, editKind);
        if (frameSet && frame) {
          const moved = after.layers.filter(({ id }) => frameSet.members.some((member) => member.id === id));
          rememberLayerSetFrame(moved, mappedFrame(frame, translationMap(dx, dy)));
        }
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
    return addCanvasKeyListener(window, 'keydown', onKeyDown);
  }, [activeTool, backgroundColor, brushAdjust, brushCursorRef, cancelActiveTransform, cancelCropStep, cancelLiveStroke, cancelPaintGesture, clearWandPreview, commitActiveTransform, commitCropPreview, commitDocumentChange, commitMagneticLasso, commitPenPath, commitPolygonLasso, compositorRef, containerRef, deleteGuide, dirtyRef, dropDrag, finishLassoTrace, foregroundColor, getDrawableTarget, gradientControls, guideDragRef, hidePickerLoupe, inlineTextEdit, interaction, interactionRef, layerPicker, liveStrokePointerId, moveRef, refuseLocked, releaseMagneticSession, restoreDragStartDocument, retireSteppedDraft, selectedGuideId, selectedPixels, selectionMoveRef, setCropHoverTarget, setGuideDraft, setInteraction, setLayerPicker, setSelectedGuideId, showToast, spacePressedRef, steadyHostRef, straightPaintGesture, takeBackPoint, toolOptions.lassoMode, zoomRegionGesture, quickSelect]);

  useEffect(() => () => {
    dragViewRef.current?.drop();
    stopPanCoastRef.current?.();
  }, []);
  useCanvasWheel(wheelQueueRef, {
    containerRef,
    document,
    getLocalPoint,
    onStep: () => {
      zoomRegionGesture?.cancel();
      dragViewRef.current?.flush();
    },
    tabOperationBusyRef,
    zoomByAt,
  });

  const activeCropCursorTarget = interaction?.type === 'crop' ? interaction.turn && document ? cropTurnCursor(interaction.current, document) : interaction.drag?.kind ?? cropHoverTarget : null;
  const activeCropCursorClass = cropCursorClass(activeCropCursorTarget);
  // Quad drags say which handle is held, so the cursor can name the gesture.
  const activeTransformCursorClass = interaction?.type === 'transform' && interaction.mode === 'rotate'
    ? turningCursorClass(interaction.corners, interaction.current)
    : interaction?.type === 'transform'
      ? cursorClassForTransformHandle(
          interaction.mode === 'corner' || interaction.mode === 'edge'
            ? { kind: interaction.mode, index: interaction.handleIndex }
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
    ?? (interaction?.type === 'vectorEdit' ? 'cursor-grabbing' : activeTool === 'directSelect' && !interaction && vectorEditHover ? 'cursor-move' : null)
    ?? (activeTool === 'pen' && !interaction && penHover ? PEN_HOVER_CURSOR[penHover] : null);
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
              : brushRingStateRef.current?.adjusting ? 'cursor-crosshair' : toolCursorClass({ activeTool, altKey: modifierKeys.altKey, pressBlocked: pressBlock !== null, settingSource, quickMaskActive, tinyBrush: (brushRingMetrics(activeTool, toolOptions, viewport.zoom)?.outerRadius ?? Infinity) < TINY_BRUSH_RADIUS });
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
    setPenHover(null);
    setCursor(null);
    hideWandPreview();
    placePressBlockReadout(null);
    hidePickerLoupe();
  }, [brushCursorRef, clearHealEdgeReadout, hideWandPreview, hidePickerLoupe, lastCursorRef, moveHoverRef, placePressBlockReadout, setCropHoverTarget, setCursor, setRulerHover, setTransformHoverCursor, straightPaintGesture]);

  // Around the handlers, not inside them: every paint tool begins and ends its own session in there.
  const documentPointOf = (event: PointerEvent<HTMLElement>) => screenToDocument(getLocalPoint(event.clientX, event.clientY));
  const pressAndWatch = (event: PointerEvent<HTMLElement>) => {
    const another = activeDrawableStroke() !== null;
    onPointerDown(event);
    strokeSettings.hold();
    if (!another) selectionLimit.press(activeDrawableStroke(), documentPointOf(event), activeTool === 'liquify' ? toolOptions.liquifySize : toolOptions.brushSize, strokeHasStrength(activeTool, toolOptions));
  };
  const moveAndWatch = (event: PointerEvent<HTMLElement>) => {
    onPointerMove(event);
    if (activeDrawableStroke()) selectionLimit.move(event.pointerId, smoothedStroke()?.pointer ?? documentPointOf(event));
  };
  const endAndWatch: typeof endPointer = (event, cancelledBecauseHidden) => {
    const stroke = activeDrawableStroke();
    const finished = event.type === 'pointerup' && !cancelledBecauseHidden && stroke?.pointerId === event.pointerId;
    endPointer(event, cancelledBecauseHidden);
    if (!stroke || stroke.pointerId === event.pointerId) letGoStrokeSettings();
    selectionLimit.release(event.pointerId, finished);
  };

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
    closeOpenLassoTrace,
    commitActiveTransform,
    commitCrop,
    cursorClass,
    endPointer: endAndWatch,
    gradientControls,
    gradientLine: interaction || pressBlock ? null : gradientEdit.line,
    healEdgeReadoutRef,
    onCanvasClick,
    onCanvasContextMenu,
    onCanvasDoubleClick,
    onPointerDown: pressAndWatch,
    onPointerMove: moveAndWatch,
    pickerLoupeRef,
    pressBlock,
    pressBlockReadoutRef,
    updateCropPreviewRect,
  };
}
