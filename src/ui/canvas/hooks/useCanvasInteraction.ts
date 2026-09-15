import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
  type PointerEvent,
  type SetStateAction,
  type WheelEvent,
} from 'react';

import type { Compositor } from '@/engine/Compositor';
import {
  filterTileRectsByCoverage,
  tileRectsForDirtyRect,
} from '@/engine/gl/rawTextureTileSnapshot';
import { errorMessage } from '@/lib/platform/errors';
import type { DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import { effectComparisonOwnsEscape } from '@/lib/effect/effectComparison';
import { effectSoloOwnsEscape } from '@/lib/effect/effectSoloPreview';
import {
  DEFAULT_GUIDE_SNAP_THRESHOLD_PX,
  guidePositionInBounds,
  snapLayerOffsetToGuides,
} from '@/lib/shell/guides';
import { isAutomationWorkspaceTarget, isEditableTarget } from '@/lib/shell/keymap';
import { isRenderableQuad } from '@/lib/homography';
import { translateLayerQuad } from '@/lib/layer/layerQuad';
import {
  documentToSourcePoint,
  layerContainsDocumentPoint,
  layerHasVisibleAncestry,
  nearestLayerGroup,
  sourceSelectionToDocument,
  sourceToDocumentPoint,
  tryDocumentToSourcePoint,
} from '@/lib/layer/layerTransform';
import { textToSelection } from '@/lib/text/textSelection';
import { hexToRgba, lumaSrgb, rgbaToHex, rgbaToLinearTuple, type RgbaColor } from '@/lib/color/color';
import { penAnchorWithSymmetricHandles, penAnchorsClose, penDraftToVectorPath } from '@/lib/shell/penDraft';
import {
  anchorAt,
  isReasonablePoint,
  moveVectorAnchor,
  moveVectorHandle,
  reconcileAnchorRef,
} from '@/lib/vector/vectorPathEdit';
import { hitTestProjectedVectorAnchors, projectVectorAnchors } from '@/lib/vector/vectorPathProjection';
import { toolsInFamily } from '@/model/toolRegistry';
import { QUICK_MASK_REFUSAL_HINT } from '@/lib/shell/toolHints';
import { viewportForPinch } from '@/lib/shell/touchGesture';
import { clampSizedRectWithinBounds, fixedSizeRect, moveRectWithinBounds, resizeRectFromHandle } from '@/lib/rect';
import type { PixelBuffer as ExportPixelBuffer } from '@/lib/export/encode';
import type { AspectRatioPreset, CursorPosition, PaintCoverageEffect, Viewport } from '@/model/EditorValueTypes';
import { getLayerAndDescendantIds, replaceLayers, updateLayer, type Document as EditorDocument } from '@/model/Document';
import type { Guide, GuideOrientation } from '@/model/Guide';
import { activeLayerOf, createId, findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import {
  applyFeatherRadius,
  rasterizeEllipse,
  rasterizePolygon,
  rasterizeRectangle,
  type PointShape,
  type Selection,
  type RectShape,
} from '@/model/Selection';
import type { BlendMode } from '@/model/types';
import { createVectorFill, createVectorStroke, type VectorFill, type VectorStroke } from '@/model/VectorContent';
import { normalizeVectorHexColor } from '@/lib/vector/vectorLayer';
import { useEditorStore, type CompletedResourceCommandOptions, type LayerResourceBridge } from '@/state/editorStore';
import {
  beginBrushStroke,
  clearPendingStrokeBounds,
  combinedStrokeDirtyRect,
  combinedPendingStrokeDirtyRect,
  coverageToTextureBytes,
  coverageToTextureBytesRegion,
  extendBrushStroke,
  forkBrushStroke,
  strokeDirtyRect,
  type BrushOptions,
  type BrushSample,
  type BrushStroke,
  type StrokeDirtyRect,
} from '@/tools/paint/brush';
import { cloneSampleOffset } from '@/tools/paint/clone';
import { convolveStroke } from '@/tools/paint/convolve';
import { createGradientPixels, type GradientLine } from '@/tools/paint/gradient';
import { healRegion } from '@/tools/paint/heal';
import { findSpotHealSource, spotHealAutomaticSearchPlan, spotHealSourceRegionIsOpaque } from '@/tools/paint/spotHeal';
import { applyLiquifyDab, createLiquifyField, liquifyGridSize, type LiquifyField } from '@/tools/paint/liquify';
import { createSmoother, flushSmoother, smoothSample, type StrokeSmoother } from '@/tools/paint/strokeSmoothing';
import { beginSmudgeStroke, extendSmudgeStroke, smudgeStrokeDirtyRect, type SmudgeOptions } from '@/tools/paint/smudge';
import { mirrorSourceSamples, normalizeRadialSymmetrySegments } from '@/tools/paint/symmetry';
import { getStarterBrushTips } from '@/tools/paint/brushTip';
import {
  computeWandSelection,
  createWandPreviewScheduler,
  fuzzySelect,
  selectByColor,
  wandSamplePoint,
  type WandPreviewRequest,
  type WandPreviewScheduler,
} from '@/tools/select/fuzzy';
import {
  DEFAULT_DECIMATION_TOLERANCE,
  buildCostMap,
  computeLivewireField,
  decimatePath,
  livewireRegion,
  regionContainsPoint,
  regionExceedsBudget,
  traceLivewirePath,
  type LivewireField,
  type LivewireRegion,
} from '@/tools/select/livewire';
import { composeQuickMaskSelection, type QuickMaskStrokeSession } from '@/tools/paint/quickMaskStroke';
import { BoundedRegionPixelOpIntegrityError, commitBoundedRegionPixelOpTransaction } from '@/ui/canvas/pixelOps/boundedRegionPixelOpTransaction';

import type { OpenImageFileOptions, ToastAction, ToastTone } from '@/ui/canvas/CanvasActionsContext';
import {
  clampRectToDocument,
  cornersRotated,
  cornersTranslated,
  cornersWithMovedCorner,
  cornersWithSkewedEdge,
  cropCursorClass,
  cursorClassForTransformHandle,
  hitCropTarget,
  hitTransformHandle,
  isCropResizeHandle,
  layerRect,
  normalizedRect,
  quadCentroid,
  rectCenter,
  rectHasArea,
  snappedRotation,
  transformCorners,
  type LocalPoint,
  type RectDragKind,
  type TransformCorners,
} from '@/ui/canvas/geometry/rectTransform';
import {
  coverageFromSelection,
  hasVisibleAlpha,
  samplePixels,
  selectionValue,
  type DrawableTarget,
} from '@/ui/canvas/pixelOps/coverage';
import { pickerSampleWindow } from '@/ui/canvas/pixelOps/pickerSample';
import { lockedTextLayerEditRefusalMessage } from '@/ui/canvas/textEditCopy';
// The clone/heal source sentences are shared with the Tool Options control that
// arms the gesture, so they live in that surface's copy module — a leaf with no
// runtime of its own — rather than being written twice.
import { toolOptionsBarCopy } from '@/ui/layout/toolOptionsBarCopy';
import {
  coverageBytesDirtyRect,
  createCompatibleRegionTileDiffCommandParts,
  fullLayerHistoryBytes,
  imagePixelsRegion,
  planRegionTileHistoryFromRects,
  regionTileRects,
  type PixelRegionRect,
  type RegionTileDiff,
  type RegionTileHistoryPlan,
  type TileCaptureRect,
} from '@/ui/canvas/pixelOps/regionTileHistory';
import { copyDrawableTarget, restoreDrawableTarget, useDrawableTarget } from './useDrawableTarget';
import type {
  CanvasInteraction,
  CloneSession,
  ConvolveSession,
  GuideDragSession,
  InlineTextEditState,
  LayerPickerState,
  LiquifySession,
  MagneticLassoInteraction,
  MoveSession,
  PanState,
  PenDraftAnchor,
  PenInteraction,
  PinchGesture,
  StrokeSession,
  SmudgeSession,
  TransformInteraction,
} from './interactionTypes';
// ─────────────────────────────────────────────────────────────────────────────
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Shared gesture policies         — Constants, pressure normalization, refusal gates, and brush defaults precede raster side effects.
//   2. Raster session lifecycle        — Lifecycle grammar, shared settlement, and phase ports preserve pointer, ref, and history ordering.
//   3. Concrete raster machines        — Clone, convolve, smudge, and liquify keep distinct readback, preview, footprint, and history rules.
//   4. Input sub-hooks and contracts    — Global input, coordinate caching, state refs, and public ports keep frame-hot identities stable.
//   5. Tool geometry and pixel helpers  — Selection, livewire, healing, hit-test, move, and guide helpers bound per-tool math and work limits.
//   6. Gesture transaction coordinator  — One closure preserves preview lineage, dispatch priority, cancellation, commit, and cursor state.
// Search for "── N." to jump. Readers that parse this file as text: vectorEditInteraction.test.ts, protectedLayerGesture.test.ts, nudgeListenerPhase.test.ts, spotHealBoundedWiring.test.ts, transformCommitPredecessor.test.ts, useCanvasInteraction.pressure.test.ts, sessionMachineWiring.test.ts.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Shared gesture policies ───────────────────────────────────────────────

type EditorState = ReturnType<typeof useEditorStore.getState>;
const RULER_TOP_HEIGHT = 24;
/** Click radius (document px) that closes a magnetic-lasso boundary on its first anchor. */
const MAGNETIC_CLOSE_RADIUS = 4;
const RULER_LEFT_WIDTH = 28;
/** Direct Selection grab radius in SCREEN px — a comfortable target over the 6 px anchor squares. */
const VECTOR_GRAB_RADIUS_SCREEN_PX = 7;

/**
 * Pointer Events reports 0.5 for an active pointer whose device cannot measure
 * pressure. A mouse therefore always paints at the configured size/flow, while
 * touch keeps a non-sentinel reading from pressure-capable hardware. Pen 0.5 is
 * genuine pressure and passes through; only its existing zero fallback remains.
 */
export function pointerPressure(
  event: Pick<PointerEvent<HTMLElement>, 'pointerType' | 'pressure'>,
): number {
  if (event.pointerType === 'mouse') return 1;
  if (event.pointerType === 'pen') return event.pressure === 0 ? 1 : event.pressure;
  return event.pressure === 0 || event.pressure === 0.5 ? 1 : event.pressure;
}

export function liveContentPaintRefusalCopy(name: string): string {
  return `“${name}” has live text or shape content, so its pixels are re-rendered from its text or geometry on every edit. Rasterize the text or shape layer before painting on it.`;
}

/**
 * Why a Clone drag painted nothing. The source point is set on the CANVAS, not
 * from the tool button in the rail, and it has two routes there: the Alt-click
 * gesture and the Tool Options “Set source” toggle, which is the only one a
 * tablet can produce. Both are named from one fragment in the copy module, so
 * this refusal cannot drift from the Tool Options recipe that teaches it.
 */
export const cloneSourceRefusalCopy = toolOptionsBarCopy.cloneSourceRefusal;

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

/**
 * Every tool that writes a layer's pixels. A Smart Object refuses all of them, which is the entire
 * contract the marker buys — transforms, adjustments, masks, styles, opacity, and blend mode are
 * untouched, because those are already non-destructive here.
 *
 * The refusal is deliberately at the gesture, not in `getDrawableTarget`: returning no target would
 * refuse silently, and Photoshop tells you why and offers the way out.
 */
const SMART_OBJECT_REFUSED_TOOLS: ReadonlySet<EditorState['activeTool']> = new Set([
  ...QUICK_MASK_REFUSED_TOOLS,
  'brush',
  'pencil',
  'eraser',
]);

export function isProtectedLayerRasterMutationTool(
  activeTool: EditorState['activeTool'],
): boolean {
  return SMART_OBJECT_REFUSED_TOOLS.has(activeTool);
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
  smoother?: StrokeSmoother;
  lastRaw?: BrushSample;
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

    const layerPoint = documentToSourcePoint(target.layer, docPoint);
    if (definition.motion.kind === 'direct') {
      definition.motion.advance(ports, session, target, layerPoint);
      return true;
    }

    if (!session.smoother || !session.lastRaw) throw new Error('Smoothed session state is unavailable.');
    const raw: BrushSample = { x: layerPoint.x, y: layerPoint.y, pressure: pointerPressure(event) };
    session.lastRaw = raw;
    const smoothed = smoothSample(session.smoother, raw, definition.motion.smoothing(ports));
    definition.motion.applySample(ports, session, target, smoothed);
    return true;
  };

  const finish = (
    sessionRef: MutableRefObject<Session | null>,
    getTarget: () => DrawableTarget | null,
    ports: FinishPorts,
    pointerId: number,
  ): void => {
    const session = sessionRef.current;
    const target = getTarget();
    if (!session || !target || !matchesIdentity(session, target, pointerId)) return;

    if (definition.motion.kind === 'smoothed') {
      if (!session.smoother || !session.lastRaw) throw new Error('Smoothed session state is unavailable.');
      const trailing = flushSmoother(session.smoother, session.lastRaw);
      if (trailing) definition.motion.applySample(ports, session, target, trailing);
    }
    const plan = definition.planFinish(ports, session, target);
    settle(sessionRef, ports, session, target, plan);
  };

  return { begin, continue: continueSession, finish } as const;
}

type CopyTargetPort = (target: DrawableTarget, backupId: string) => void;
type RestoreTargetPort = (target: DrawableTarget, backupId: string) => void;
type ApplyImagePort = (target: DrawableTarget, pixels: Uint8Array, opacity: number, replace?: boolean) => void;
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
type ApplyLiquifyPathPort = (field: LiquifyField, from: LocalPoint, to: LocalPoint, gridScale: number) => void;
/** Composites one rect-packed sub-image over `sourceId`; see `applyImageRegion`. */
type ApplyImageRegionPort = (
  target: DrawableTarget,
  sourceId: string,
  rect: PixelRegionRect,
  pixels: Uint8Array,
  opacity: number,
) => boolean;

function applyScopedRasterFrame(
  session: ConvolveSession | SmudgeSession,
  target: DrawableTarget,
  applyImageReplaceScoped: ApplyImageReplaceScopedPort,
  rect: PixelRegionRect | null,
  pixels: Uint8Array,
): void {
  if (!applyImageReplaceScoped(target, session.backupId, rect, pixels)) session.wholeDrawableRewrite = true;
}

/**
 * One Clone frame, scoped to the stroke's dirty rect when the seam allows it.
 * The rect MUST be `strokeDirtyRect` (cumulative), never the pending one:
 * coverage grows monotonically, so a dab overlapping an earlier one raises that
 * pixel's coverage and every covered pixel has to be re-composited against the
 * backup each frame — a pending-only rect would leave the overlap stale and too
 * light for the rest of the gesture. See {@link applyImageRegion} for why one
 * scissored pass stands in for both the restore and the whole-drawable upload,
 * and for why the scoped and unscoped paths agree byte for byte.
 *
 * The fallback is today's exact path and recomputes the whole-drawable buffer,
 * because the scoped one is rect-packed. Heal never takes the scoped path: its
 * membrane solve indexes the result with the full `stroke.width` stride.
 */
function applyCloneFrame(ports: CloneContinuePorts, session: CloneSession, target: DrawableTarget): void {
  const opacity = ports.toolOptions.brushOpacity / 100;
  const rect = session.mode === 'heal' ? null : strokeDirtyRect(session.stroke);

  if (rect) {
    const scoped = cloneFramePixels(session, rect);

    if (ports.applyImageRegion(target, session.backupId, rect, scoped, opacity)) {
      session.outputPixels = scoped;
      return;
    }
  }

  session.outputPixels = session.mode === 'heal' && session.destPixels
    ? healPixelsFromStroke(session.stroke, session.sourcePixels, session.destPixels, session.sampleOffset, session.sampleSpace, session.layerGeometry)
    : clonePixelsFromStroke(session.stroke, session.sourcePixels, session.sampleOffset, session.sampleSpace, session.layerGeometry);
  ports.restoreTarget(target, session.backupId);
  ports.applyImage(target, session.outputPixels, opacity);
}

interface CloneBeginPorts {
  readonly applyBoundedSpotHeal: (docPoint: LocalPoint) => boolean;
  readonly applyImage: ApplyImagePort;
  readonly cloneAlignedOffsetRef: MutableRefObject<LocalPoint | null>;
  readonly cloneSourceRef: MutableRefObject<LocalPoint | null>;
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly copyTarget: CopyTargetPort;
  readonly showToast: (message: string, tone?: ToastTone, action?: ToastAction) => void;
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
  readonly rate: number;
}

interface ConvolveFramePorts {
  readonly applyImageReplaceScoped: ApplyImageReplaceScopedPort;
  readonly brushOptions: () => BrushOptions;
  readonly document: EditorDocument | null;
  readonly mode: EditorState['toolOptions']['blurSharpenMode'];
  readonly rate: number;
}

interface ConvolveContinuePorts extends ConvolveFramePorts {
  readonly smoothing: number;
}

interface ConvolveFinishPorts extends ConvolveFramePorts, LayerSessionSettlementPorts {
  readonly commitRegionTileCommand: NonNullable<LayerSessionSettlementPorts['commitRegionTileCommand']>;
  readonly planTileHistory: PlanTileHistoryPort;
}

interface SmudgeBeginPorts {
  readonly applyImageReplaceScoped: ApplyImageReplaceScopedPort;
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly copyTarget: CopyTargetPort;
  readonly options: () => SmudgeOptions;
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

type LiquifyFinishPorts = LayerSessionSettlementPorts;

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
    if (mode === 'heal') {
      return { kind: 'handled', result: ports.applyBoundedSpotHeal(docPoint) };
    }

    const compositor = ports.compositorRef.current;
    const currentDocument = useEditorStore.getState().document;
    const target = getTarget();
    const sourcePoint = ports.cloneSourceRef.current;

    if (!compositor || !currentDocument || !target || target.kind !== 'layer') return null;
    if (!sourcePoint) {
      ports.showToast(cloneSourceRefusalCopy, 'info');
      return null;
    }

    const layerPoint = documentToSourcePoint(target.layer, docPoint);
    if (layerPoint.x < 0 || layerPoint.y < 0 || layerPoint.x >= target.width || layerPoint.y >= target.height) return null;
    const sourcePixels = ports.toolOptions.cloneSampleMerged
      ? compositor.readCompositePixelsSrgb(currentDocument)
      : compositor.readLayerPixelsSrgb(target.layer);
    if (!sourcePixels) return null;

    const sourceBufferPoint = ports.toolOptions.cloneSampleMerged
      ? sourcePoint
      : documentToSourcePoint(target.layer, sourcePoint);
    if (sourceBufferPoint.x < 0 || sourceBufferPoint.y < 0 || sourceBufferPoint.x >= sourcePixels.width || sourceBufferPoint.y >= sourcePixels.height) {
      ports.showToast(ports.toolOptions.cloneSampleMerged ? 'Clone source is outside the document.' : 'Clone source is outside the active layer.', 'info');
      return null;
    }

    const backupId = createId('clone-backup');
    ports.copyTarget(target, backupId);
    const stroke = beginBrushStroke(
      target.width,
      target.height,
      target.offset,
      { x: layerPoint.x, y: layerPoint.y, pressure: pointerPressure(event) },
      brushOptionsForRasterEffect(ports.toolOptions),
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
    };
    const outputPixels = clonePixelsFromStroke(stroke, sourcePixels, sampleOffset, sampleSpace, layerGeometry);
    const initialSample: BrushSample = { x: layerPoint.x, y: layerPoint.y, pressure: pointerPressure(event) };
    const session: CloneSession = {
      pointerId: event.pointerId,
      layerId: target.layer.id,
      mode,
      width: target.width,
      height: target.height,
      backupId,
      stroke,
      sourcePixels,
      destPixels: null,
      outputPixels,
      sampleOffset,
      sampleSpace,
      layerGeometry,
      smoother: createSmoother(initialSample),
      lastRaw: initialSample,
    };
    return {
      kind: 'session',
      target,
      session,
      apply: () => ports.applyImage(target, session.outputPixels, ports.toolOptions.brushOpacity / 100),
    };
  },
  motion: {
    kind: 'smoothed',
    smoothing: (ports) => ports.toolOptions.brushSmoothing,
    applySample: (ports, session, target, sample) => {
      extendBrushStroke(
        session.stroke,
        sample,
        brushOptionsForRasterEffect(ports.toolOptions),
        ports.document?.selection ?? null,
      );
      applyCloneFrame(ports, session, target);
    },
  },
  planFinish: (ports, session, target) => {
    if (ports.toolOptions.brushOpacity <= 0 || !hasVisibleAlpha(session.outputPixels)) return { kind: 'discard' };
    const label = session.mode === 'heal' ? 'Healing brush' : 'Clone stamp';
    const dirtyRect = strokeDirtyRect(session.stroke);
    const plan = dirtyRect
      ? ports.planTileHistory(
          target,
          session.backupId,
          filterTileRectsByCoverage(
            tileRectsForDirtyRect(dirtyRect, target.width, target.height),
            session.stroke.coverage,
            target.width,
          ),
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
    const point = documentToSourcePoint(target.layer, docPoint);
    if (point.x < 0 || point.y < 0 || point.x >= target.width || point.y >= target.height) return null;
    const sourcePixels = compositor.readLayerPixelsSrgb(target.layer);
    if (!sourcePixels || sourcePixels.width !== target.width || sourcePixels.height !== target.height) return null;

    const backupId = createId('convolve-backup');
    ports.copyTarget(target, backupId);
    const initial: BrushSample = { x: point.x, y: point.y, pressure: pointerPressure(event) };
    const stroke = beginBrushStroke(target.width, target.height, target.offset, initial, ports.brushOptions(), currentDocument.selection, target.layer);
    const outputPixels = convolveStroke(
      sourcePixels.data,
      target.width,
      target.height,
      stroke.coverage,
      strokeDirtyRect(stroke),
      ports.mode,
      ports.rate,
    );
    const session: ConvolveSession = {
      pointerId: event.pointerId,
      layerId: target.layer.id,
      width: target.width,
      height: target.height,
      backupId,
      stroke,
      sourcePixels,
      outputPixels,
      smoother: createSmoother(initial),
      lastRaw: initial,
    };
    return {
      kind: 'session',
      target,
      session,
      apply: () => applyScopedRasterFrame(
        session, target, ports.applyImageReplaceScoped, strokeDirtyRect(session.stroke), session.outputPixels,
      ),
    };
  },
  motion: {
    kind: 'smoothed',
    smoothing: (ports) => ports.smoothing,
    applySample: (ports, session, target, sample) => {
      extendBrushStroke(session.stroke, sample, ports.brushOptions(), ports.document?.selection ?? null);
      session.outputPixels = convolveStroke(
        session.sourcePixels.data,
        session.width,
        session.height,
        session.stroke.coverage,
        strokeDirtyRect(session.stroke),
        ports.mode,
        ports.rate,
      );
      applyScopedRasterFrame(session, target, ports.applyImageReplaceScoped, strokeDirtyRect(session.stroke), session.outputPixels);
    },
  },
  planFinish: (ports, session, target) => {
    if (!session.stroke.coverage.some((value) => value > 0)) return { kind: 'discard' };
    const label = ports.mode === 'blur' ? 'Blur stroke' : 'Sharpen stroke';
    const dirtyRect = session.wholeDrawableRewrite ? null : strokeDirtyRect(session.stroke);
    const plan = dirtyRect
      ? ports.planTileHistory(
          target,
          session.backupId,
          filterTileRectsByCoverage(
            tileRectsForDirtyRect(dirtyRect, target.width, target.height),
            session.stroke.coverage,
            target.width,
          ),
        )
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
    const point = documentToSourcePoint(target.layer, docPoint);
    if (point.x < 0 || point.y < 0 || point.x >= target.width || point.y >= target.height) return null;
    const sourcePixels = compositor.readLayerPixelsSrgb(target.layer);
    if (!sourcePixels || sourcePixels.width !== target.width || sourcePixels.height !== target.height) return null;

    const backupId = createId('smudge-backup');
    ports.copyTarget(target, backupId);
    const initial: BrushSample = { x: point.x, y: point.y, pressure: pointerPressure(event) };
    const stroke = beginSmudgeStroke(sourcePixels.data, target.width, target.height, target.layer, initial, ports.options(), currentDocument.selection);
    const session: SmudgeSession = {
      pointerId: event.pointerId,
      layerId: target.layer.id,
      width: target.width,
      height: target.height,
      backupId,
      stroke,
      smoother: createSmoother(initial),
      lastRaw: initial,
    };
    return {
      kind: 'session',
      target,
      session,
      apply: () => applyScopedRasterFrame(
        session, target, ports.applyImageReplaceScoped, smudgeStrokeDirtyRect(session.stroke), session.stroke.pixels,
      ),
    };
  },
  motion: {
    kind: 'smoothed',
    smoothing: (ports) => ports.smoothing,
    applySample: (ports, session, target, sample) => {
      extendSmudgeStroke(session.stroke, sample, ports.options());
      applyScopedRasterFrame(
        session,
        target,
        ports.applyImageReplaceScoped,
        smudgeStrokeDirtyRect(session.stroke),
        session.stroke.pixels,
      );
    },
  },
  planFinish: (ports, session, target) => {
    const dirtyRect = session.wholeDrawableRewrite ? null : smudgeStrokeDirtyRect(session.stroke);
    const plan = ports.planTileHistory(
      target,
      session.backupId,
      dirtyRect ? regionTileRects(dirtyRect, target.width, target.height) : [],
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
    const gridScale = grid.width / target.width;
    const backupId = createId('liquify-backup');
    bridge.copyLayer(target.layer.id, backupId);
    ports.applyPath(field, layerPoint, layerPoint, gridScale);
    const session: LiquifySession = {
      pointerId: event.pointerId,
      layerId: target.layer.id,
      width: target.width,
      height: target.height,
      backupId,
      field,
      gridScale,
      lastLayerPoint: layerPoint,
    };
    return {
      kind: 'session',
      target,
      session,
      apply: () => bridge.applyDisplacementWarp(
        target.layer.id, backupId, field.width, field.height, field.data,
      ),
      afterApply: () => {
        ports.dirtyRef.current = true;
      },
    };
  },
  motion: {
    kind: 'direct',
    advance: (ports, session, _target, layerPoint) => {
      ports.applyPath(session.field, session.lastLayerPoint, layerPoint, session.gridScale);
      session.lastLayerPoint = layerPoint;
      useEditorStore
        .getState()
        .resourceBridge?.applyDisplacementWarp(session.layerId, session.backupId, session.field.width, session.field.height, session.field.data);
      ports.dirtyRef.current = true;
    },
  },
  planFinish: () => ({ kind: 'history', label: 'Liquify', finalIdPrefix: 'liquify-final', plan: { status: 'unavailable' }, options: undefined }),
});

// ── 4. Input sub-hooks and contracts ─────────────────────────────────────────

export interface CanvasKeyboardInteractionPorts {
  readonly isAutomationWorkspaceTarget: (target: EventTarget | null) => boolean;
  readonly isEditableTarget: (target: EventTarget | null) => boolean;
  readonly getViewState: () => Readonly<{
    compareEffectsEnabled: boolean;
    compareEffectsPeek: boolean;
    effectSoloTarget: unknown;
    document: unknown;
  }>;
  readonly spacePressedRef: { current: boolean };
  readonly setSpacePanning: (active: boolean) => void;
  readonly openImage: (file: File, mode: 'open' | 'place') => Promise<void>;
  readonly showError: (error: unknown) => void;
}

/** Owns the global keyboard/paste part of canvas interaction lifecycle. */
export function useCanvasKeyboardInteraction(ports: CanvasKeyboardInteractionPorts): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || ports.isAutomationWorkspaceTarget(event.target)) return;
      const state = ports.getViewState();
      if (
        effectSoloOwnsEscape(event.key, state.effectSoloTarget as never)
        || effectComparisonOwnsEscape(event.key, state.compareEffectsEnabled, state.compareEffectsPeek)
        || ports.isEditableTarget(event.target)
      ) return;
      if (event.code === 'Space') {
        ports.spacePressedRef.current = true;
        ports.setSpacePanning(true);
        event.preventDefault();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        ports.spacePressedRef.current = false;
        ports.setSpacePanning(false);
      }
    };
    const onPaste = (event: ClipboardEvent) => {
      const clipboard = event.clipboardData;
      if (!clipboard) return;
      const file = Array.from(clipboard.files).find((candidate) => candidate.type.startsWith('image/'))
        ?? Array.from(clipboard.items)
          .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
          .map((item) => item.getAsFile())
          .find((candidate): candidate is File => candidate !== null);
      if (!file) return;
      event.preventDefault();
      ports.openImage(file, ports.getViewState().document ? 'place' : 'open').catch(ports.showError);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('paste', onPaste);
    };
  }, [ports]);
}

export interface CanvasPointerCoordinatePorts {
  readonly container: { current: HTMLElement | null };
  readonly documentSize: Readonly<{ width: number; height: number }> | null;
  readonly viewport: Readonly<{ panX: number; panY: number; zoom: number }>;
  readonly lastCursor: { current: CursorPosition | null };
  readonly brushCursor: { current: LocalPoint | null };
  readonly setCursor: (cursor: CursorPosition | null) => void;
}

/** Keeps coordinate conversion and cursor publication together. */
export function useCanvasPointerCoordinates(ports: CanvasPointerCoordinatePorts): Readonly<{
  getLocalPoint: (clientX: number, clientY: number) => LocalPoint;
  screenToDocument: (point: LocalPoint) => LocalPoint;
  updateCursor: (point: LocalPoint) => void;
}> {
  // `getLocalPoint` runs on every pointermove (often several times per event
  // once cursor publication and tool handlers are counted), and each call used
  // to force a layout read. The container's origin is cached instead, with
  // three independent invalidations so it can never be meaningfully stale:
  //  - a ResizeObserver on the container itself (panel dock, zen mode, window
  //    chrome — every layout change that moves the canvas resizes its host),
  //  - window `resize` and capture-phase `scroll` (an ancestor scrolling moves
  //    the container without resizing it),
  //  - a one-frame expiry, so the cache is a per-frame coalescer and nothing
  //    more; anything the first two miss self-corrects on the next frame.
  const containerOriginRef = useRef<{ left: number; top: number } | null>(null);
  const observedContainerRef = useRef<HTMLElement | null>(null);
  const containerObserverRef = useRef<ResizeObserver | null>(null);
  const originExpiryFrameRef = useRef<number | null>(null);

  const invalidateContainerOrigin = useCallback(() => {
    containerOriginRef.current = null;

    if (originExpiryFrameRef.current !== null) {
      cancelAnimationFrame(originExpiryFrameRef.current);
      originExpiryFrameRef.current = null;
    }
  }, []);

  useEffect(() => {
    window.addEventListener('resize', invalidateContainerOrigin);
    window.addEventListener('scroll', invalidateContainerOrigin, true);

    return () => {
      window.removeEventListener('resize', invalidateContainerOrigin);
      window.removeEventListener('scroll', invalidateContainerOrigin, true);
      containerObserverRef.current?.disconnect();
      containerObserverRef.current = null;
      observedContainerRef.current = null;
      invalidateContainerOrigin();
    };
  }, [invalidateContainerOrigin]);

  const containerOrigin = useCallback((): { left: number; top: number } | null => {
    const container = ports.container.current;

    if (!container) {
      invalidateContainerOrigin();
      return null;
    }

    if (observedContainerRef.current !== container) {
      containerObserverRef.current?.disconnect();
      containerObserverRef.current = typeof ResizeObserver === 'function'
        ? new ResizeObserver(invalidateContainerOrigin)
        : null;
      containerObserverRef.current?.observe(container);
      observedContainerRef.current = container;
      invalidateContainerOrigin();
    }

    const cached = containerOriginRef.current;

    if (cached) {
      return cached;
    }

    const rect = container.getBoundingClientRect();
    const origin = { left: rect.left, top: rect.top };
    containerOriginRef.current = origin;
    originExpiryFrameRef.current = requestAnimationFrame(() => {
      originExpiryFrameRef.current = null;
      containerOriginRef.current = null;
    });

    return origin;
  }, [invalidateContainerOrigin, ports]);

  const getLocalPoint = useCallback((clientX: number, clientY: number): LocalPoint => {
    const origin = containerOrigin();
    return origin ? { x: clientX - origin.left, y: clientY - origin.top } : { x: 0, y: 0 };
  }, [containerOrigin]);

  const screenToDocument = useCallback((point: LocalPoint): LocalPoint => ({
    x: (point.x - ports.viewport.panX) / ports.viewport.zoom,
    y: (point.y - ports.viewport.panY) / ports.viewport.zoom,
  }), [ports]);

  const updateCursor = useCallback((point: LocalPoint) => {
    ports.brushCursor.current = point;
    const documentSize = ports.documentSize;
    if (!documentSize) {
      if (ports.lastCursor.current !== null) {
        ports.lastCursor.current = null;
        ports.setCursor(null);
      }
      return;
    }
    const docPoint = screenToDocument(point);
    if (docPoint.x < 0 || docPoint.y < 0 || docPoint.x >= documentSize.width || docPoint.y >= documentSize.height) {
      if (ports.lastCursor.current !== null) {
        ports.lastCursor.current = null;
        ports.setCursor(null);
      }
      return;
    }
    const next = { x: Math.floor(docPoint.x), y: Math.floor(docPoint.y) };
    if (!ports.lastCursor.current || ports.lastCursor.current.x !== next.x || ports.lastCursor.current.y !== next.y) {
      ports.lastCursor.current = next;
      ports.setCursor(next);
    }
  }, [ports, screenToDocument]);

  return { getLocalPoint, screenToDocument, updateCursor };
}

export interface CanvasInteractionState {
  readonly interaction: CanvasInteraction;
  readonly setInteraction: Dispatch<SetStateAction<CanvasInteraction>>;
  readonly guideDraft: GuideDragSession | null;
  readonly setGuideDraft: Dispatch<SetStateAction<GuideDragSession | null>>;
  readonly selectedGuideId: string | null;
  readonly setSelectedGuideId: Dispatch<SetStateAction<string | null>>;
  readonly isPanning: boolean;
  readonly setIsPanning: Dispatch<SetStateAction<boolean>>;
  readonly spacePanning: boolean;
  readonly setSpacePanning: Dispatch<SetStateAction<boolean>>;
  readonly cropHoverTarget: RectDragKind | null;
  readonly setCropHoverTarget: Dispatch<SetStateAction<RectDragKind | null>>;
  readonly layerPicker: LayerPickerState | null;
  readonly setLayerPicker: Dispatch<SetStateAction<LayerPickerState | null>>;
  readonly interactionRef: MutableRefObject<CanvasInteraction>;
  readonly panRef: MutableRefObject<PanState | null>;
  readonly pinchRef: MutableRefObject<PinchGesture | null>;
  readonly touchPointersRef: MutableRefObject<Map<number, LocalPoint>>;
  readonly touchGesturePointerIdsRef: MutableRefObject<Set<number>>;
  readonly strokeRef: MutableRefObject<StrokeSession | null>;
  readonly quickMaskStrokeRef: MutableRefObject<QuickMaskStrokeSession | null>;
  readonly cloneRef: MutableRefObject<CloneSession | null>;
  readonly convolveRef: MutableRefObject<ConvolveSession | null>;
  readonly smudgeRef: MutableRefObject<SmudgeSession | null>;
  readonly liquifyRef: MutableRefObject<LiquifySession | null>;
  readonly cloneSourceRef: MutableRefObject<LocalPoint | null>;
  readonly cloneAlignedOffsetRef: MutableRefObject<LocalPoint | null>;
  readonly moveRef: MutableRefObject<MoveSession | null>;
  readonly guideDragRef: MutableRefObject<GuideDragSession | null>;
  readonly commitCropRef: MutableRefObject<((rect: Parameters<typeof clampRectToDocument>[0]) => void) | null>;
  readonly brushCursorRef: MutableRefObject<LocalPoint | null>;
  readonly lastCursorRef: MutableRefObject<CursorPosition | null>;
  readonly spacePressedRef: MutableRefObject<boolean>;
  readonly wandPreviewSelection: Selection | null;
  readonly setWandPreviewSelection: Dispatch<SetStateAction<Selection | null>>;
}

export function useCanvasInteractionState(): CanvasInteractionState {
  const interactionRef = useRef<CanvasInteraction>(null);
  const panRef = useRef<PanState | null>(null);
  const pinchRef = useRef<PinchGesture | null>(null);
  const touchPointersRef = useRef(new Map<number, LocalPoint>());
  const touchGesturePointerIdsRef = useRef(new Set<number>());
  const strokeRef = useRef<StrokeSession | null>(null);
  const quickMaskStrokeRef = useRef<QuickMaskStrokeSession | null>(null);
  const cloneRef = useRef<CloneSession | null>(null);
  const convolveRef = useRef<ConvolveSession | null>(null);
  const smudgeRef = useRef<SmudgeSession | null>(null);
  const liquifyRef = useRef<LiquifySession | null>(null);
  const cloneSourceRef = useRef<LocalPoint | null>(null);
  const cloneAlignedOffsetRef = useRef<LocalPoint | null>(null);
  const moveRef = useRef<MoveSession | null>(null);
  const guideDragRef = useRef<GuideDragSession | null>(null);
  const commitCropRef = useRef<((rect: Parameters<typeof clampRectToDocument>[0]) => void) | null>(null);
  const brushCursorRef = useRef<LocalPoint | null>(null);
  const lastCursorRef = useRef<CursorPosition | null>(null);
  const spacePressedRef = useRef(false);
  const [interaction, setInteraction] = useState<CanvasInteraction>(null);
  const [guideDraft, setGuideDraft] = useState<GuideDragSession | null>(null);
  const [selectedGuideId, setSelectedGuideId] = useState<string | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [spacePanning, setSpacePanning] = useState(false);
  const [cropHoverTarget, setCropHoverTarget] = useState<RectDragKind | null>(null);
  const [layerPicker, setLayerPicker] = useState<LayerPickerState | null>(null);
  const [wandPreviewSelection, setWandPreviewSelection] = useState<Selection | null>(null);
  interactionRef.current = interaction;

  return {
    brushCursorRef,
    cloneAlignedOffsetRef,
    cloneRef,
    convolveRef,
    cloneSourceRef,
    commitCropRef,
    cropHoverTarget,
    guideDraft,
    guideDragRef,
    interaction,
    interactionRef,
    isPanning,
    lastCursorRef,
    layerPicker,
    liquifyRef,
    moveRef,
    panRef,
    pinchRef,
    quickMaskStrokeRef,
    selectedGuideId,
    setCropHoverTarget,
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
    wandPreviewSelection,
  };
}

export interface CanvasInteractionPorts {
  readonly state: CanvasInteractionState;
  readonly containerRef: MutableRefObject<HTMLElement | null>;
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
  readonly openImageInDocumentTab: (file: File, mode?: 'open' | 'place', options?: OpenImageFileOptions) => Promise<void>;
  readonly showToast: (message: string, tone?: ToastTone, action?: ToastAction) => void;
  readonly setCursor: EditorState['setCursor'];
  readonly beginInlineTextEdit: (layer: Layer) => boolean;
  readonly commitInlineTextEdit: () => void;
  readonly inlineTextEdit: InlineTextEditState | null;
  readonly setInlineTextEdit: (next: SetStateAction<InlineTextEditState | null>) => void;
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

export interface CanvasInteractionResult {
  readonly cursorClass: string;
  readonly onCanvasContextMenu: (event: ReactMouseEvent<HTMLElement>) => void;
  readonly onCanvasDoubleClick: (event: ReactMouseEvent<HTMLElement>) => void;
  readonly onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  readonly endPointer: (event: PointerEvent<HTMLElement>) => void;
  readonly onWheel: (event: WheelEvent<HTMLElement>) => void;
  readonly clearPointerCursor: () => void;
  readonly commitCrop: (rect: RectShape) => void;
  /**
   * Finish or abandon a Free Transform without a keyboard. Enter and Escape
   * were the only routes, and the three commits and the cancel restore are all
   * private to this hook, so the on-canvas touch strip has to be handed the
   * same two functions the key handler calls rather than a reconstruction.
   */
  readonly commitActiveTransform: (draft: TransformInteraction) => void;
  readonly cancelActiveTransform: (draft: TransformInteraction) => void;
  readonly updateCropPreviewRect: (rect: RectShape) => void;
}

type CanvasWandPreviewRequest = WandPreviewRequest;

interface CachedWandPreview {
  readonly dedupePoint: LocalPoint;
  readonly key: string;
  readonly selection: Selection;
}

// ── 5. Tool geometry and pixel helpers ───────────────────────────────────────

/**
 * One magnetic-lasso gesture's cached pixel source and livewire wavefront.
 * The pixels are read once per gesture (not per anchor), and the wavefront is
 * rebuilt only when a new anchor lands or the cursor leaves the solved region
 * — see GIMP_ALGORITHMS.md §5.9.4.
 */
interface MagneticLivewireSession {
  /** Document revision + sampling options the cached pixels belong to. */
  readonly key: string;
  readonly pixels: ExportPixelBuffer;
  readonly space: 'document' | 'layer';
  readonly layer: Layer | null;
  anchor: LocalPoint | null;
  region: LivewireRegion | null;
  field: LivewireField | null;
  /** Set when the last region exceeded the solver budget. */
  overBudget: boolean;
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

function magneticSegmentEndsClose(a: PointShape | undefined, b: PointShape | undefined): boolean {
  return Boolean(a && b && Math.hypot(a.x - b.x, a.y - b.y) <= MAGNETIC_CLOSE_RADIUS);
}

/** Drops the duplicate joint vertices where consecutive traced segments meet. */
function joinMagneticSegments(segments: readonly PointShape[][]): PointShape[] {
  const joined: PointShape[] = [];

  for (const segment of segments) {
    for (const point of segment) {
      const previous = joined[joined.length - 1];

      if (previous && previous.x === point.x && previous.y === point.y) {
        continue;
      }

      joined.push(point);
    }
  }

  return joined;
}

function coverageEffectForTool(tool: EditorState['activeTool'], options: EditorState['toolOptions']): PaintCoverageEffect | undefined {
  if (tool === 'dodgeBurn') {
    const signedExposure = options.dodgeBurnExposure / 100 * (options.dodgeBurnMode === 'burn' ? -1 : 1);
    return { type: 'dodge-burn', exposure: signedExposure, range: options.dodgeBurnRange };
  }
  if (tool === 'sponge') {
    return { type: 'sponge', mode: options.spongeMode, rate: options.spongeRate / 100 };
  }
  return undefined;
}

function coverageFlushFingerprint(
  target: DrawableTarget,
  erase: boolean,
  blendMode: BlendMode,
  foreground: string,
  opacity: number,
  effect: PaintCoverageEffect | undefined,
  channelTarget: EditorState['channelTarget'],
): string {
  // A regional upload is correct only while it is replaying the same paint
  // operation against the pristine backup. Mid-gesture option changes retain
  // the live behaviour of restyling the complete accumulated coverage.
  return JSON.stringify({
    target: { id: target.layer.id, kind: target.kind, width: target.width, height: target.height },
    erase,
    blendMode,
    foreground,
    opacity,
    effect: effect ?? null,
    channelTarget,
  });
}

interface BrushFlushState {
  readonly fingerprint: string;
  readonly document: EditorDocument | null;
  readonly bridge: LayerResourceBridge | null;
}

function brushTipStampOptions(tool: EditorState['activeTool'], options: EditorState['toolOptions']): Pick<BrushOptions, 'tip' | 'tipAngle' | 'tipFollowDirection'> {
  if (tool !== 'brush' && tool !== 'eraser') return { tip: null, tipAngle: 0, tipFollowDirection: false };
  const id = tool === 'eraser' ? options.eraserTipId : options.brushTipId;
  const decoded = id ? useEditorStore.getState().decodedBrushTips[id] : undefined;
  const tip = id ? getStarterBrushTips().find((entry) => entry.id === id) ?? decoded ?? null : null;
  return {
    tip,
    tipAngle: tool === 'eraser' ? options.eraserTipAngle : options.brushTipAngle,
    tipFollowDirection: tool === 'eraser' ? options.eraserTipFollowDirection : options.brushTipFollowDirection,
  };
}

/**
 * Map a stroke-buffer pixel to its integer source-buffer sample coordinate using
 * the clone/heal sample offset. Returns null when the sample lands outside the
 * source buffer.
 */
function strokeToSourceSample(
  x: number,
  y: number,
  sampleOffset: LocalPoint,
  sampleSpace: 'document' | 'layer',
  layerGeometry: Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize'> | null,
  sourceWidth: number,
  sourceHeight: number,
): { sx: number; sy: number } | null {
  const sourcePoint = sampleSpace === 'document' && layerGeometry
    ? (() => {
        const destinationPoint = sourceToDocumentPoint(layerGeometry, { x: x + 0.5, y: y + 0.5 });
        return {
          x: destinationPoint.x + sampleOffset.x,
          y: destinationPoint.y + sampleOffset.y,
        };
      })()
    : { x: x + sampleOffset.x, y: y + sampleOffset.y };
  const sx = Math.floor(sourcePoint.x);
  const sy = Math.floor(sourcePoint.y);

  if (sx < 0 || sy < 0 || sx >= sourceWidth || sy >= sourceHeight) {
    return null;
  }

  return { sx, sy };
}

/**
 * Coverage-scaled source sample for a stroke.
 *
 * With no `rect` this visits and allocates the whole drawable — `stroke.width *
 * stroke.height * 4` bytes, 64 MiB on a 4096² layer — which is what
 * {@link healPixelsFromStroke} needs, because its membrane solve indexes the
 * result with the full `stroke.width` stride.
 *
 * With a `rect` it visits only that rectangle and returns a tightly packed
 * `rect.w * rect.h * 4` buffer, ready to hand to `applyImageRegion` without a
 * second packing copy. `out`, when given, must be exactly that length; it is
 * zeroed first, because pixels the stroke does not cover must read as
 * transparent and a reused buffer still holds the previous frame's rect.
 */
function clonePixelsFromStroke(
  stroke: BrushStroke,
  source: ExportPixelBuffer,
  sampleOffset: LocalPoint,
  sampleSpace: 'document' | 'layer' = 'layer',
  layerGeometry: Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize'> | null = null,
  rect: StrokeDirtyRect | null = null,
  out: Uint8Array | null = null,
): Uint8Array {
  const originX = rect?.x ?? 0;
  const originY = rect?.y ?? 0;
  const width = rect?.w ?? stroke.width;
  const height = rect?.h ?? stroke.height;
  const data = out ?? new Uint8Array(width * height * 4);
  // A fresh allocation is already zero; a reused one still holds the previous
  // frame's rect, at a different origin and stride.
  out?.fill(0);

  for (let row = 0; row < height; row += 1) {
    const y = originY + row;

    for (let column = 0; column < width; column += 1) {
      const x = originX + column;
      const coverage = stroke.coverage[y * stroke.width + x] ?? 0;

      if (coverage <= 0) {
        continue;
      }

      const sample = strokeToSourceSample(x, y, sampleOffset, sampleSpace, layerGeometry, source.width, source.height);

      if (!sample) {
        continue;
      }

      const sourceOffset = (sample.sy * source.width + sample.sx) * 4;
      const targetOffset = (row * width + column) * 4;
      data[targetOffset] = source.data[sourceOffset] ?? 0;
      data[targetOffset + 1] = source.data[sourceOffset + 1] ?? 0;
      data[targetOffset + 2] = source.data[sourceOffset + 2] ?? 0;
      data[targetOffset + 3] = Math.round((source.data[sourceOffset + 3] ?? 0) * coverage);
    }
  }

  return data;
}

/**
 * One frame's rect-packed clone sample, reusing the session's buffer.
 *
 * The stroke's dirty rect only ever grows, so the buffer is grown and never
 * shrunk; the returned view is exactly `rect.w * rect.h * 4` bytes, which
 * `applyImageRegionToDrawable` requires exactly and silently refuses otherwise.
 */
function cloneFramePixels(session: CloneSession, rect: StrokeDirtyRect): Uint8Array {
  const bytes = rect.w * rect.h * 4;
  const buffer = session.frameBuffer && session.frameBuffer.length >= bytes
    ? session.frameBuffer
    : new Uint8Array(bytes);
  session.frameBuffer = buffer;
  return clonePixelsFromStroke(
    session.stroke,
    session.sourcePixels,
    session.sampleOffset,
    session.sampleSpace,
    session.layerGeometry,
    rect,
    buffer.length === bytes ? buffer : buffer.subarray(0, bytes),
  );
}

/** Long-edge cap (px) for the per-continue heal membrane solve, bounding cost on long strokes. */
const HEAL_SOLVE_CAP = 320;
/** Maximum bounded readback/search working set for one Spot Heal dab. */
const SPOT_HEAL_MAX_REGION_PIXELS = 512 * 512;
/** Extra ring (px) of destination boundary added around the stroke's covered rect for the solve. */
const HEAL_BOUNDARY_MARGIN = 6;

/**
 * Gradient-domain healing brush: like {@link clonePixelsFromStroke} but the RGB
 * of the covered pixels is reconstructed so that source *texture* is kept while
 * the *tone* blends into the destination (the pre-stroke layer content) at the
 * stroke boundary — a seamless repair. Alpha stays coverage-scaled source alpha,
 * so compositing matches the clone path exactly. The Poisson solve runs on the
 * covered bounding rect plus a small boundary margin, capped in resolution.
 */
function healPixelsFromStroke(
  stroke: BrushStroke,
  source: ExportPixelBuffer,
  destination: ExportPixelBuffer,
  sampleOffset: LocalPoint,
  sampleSpace: 'document' | 'layer',
  layerGeometry: Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize'> | null,
): Uint8Array {
  // Baseline: covered pixels carry raw source RGB + coverage-scaled source alpha.
  const output = clonePixelsFromStroke(stroke, source, sampleOffset, sampleSpace, layerGeometry);

  const covered = strokeDirtyRect(stroke);
  // Destination must line up with the stroke buffer (both are active-layer source space).
  if (!covered || destination.width !== stroke.width || destination.height !== stroke.height) {
    return output;
  }

  // Expand the covered rect by a boundary ring so the membrane has fixed
  // destination-tone pixels to blend toward.
  const px0 = Math.max(0, covered.x - HEAL_BOUNDARY_MARGIN);
  const py0 = Math.max(0, covered.y - HEAL_BOUNDARY_MARGIN);
  const px1 = Math.min(stroke.width, covered.x + covered.w + HEAL_BOUNDARY_MARGIN);
  const py1 = Math.min(stroke.height, covered.y + covered.h + HEAL_BOUNDARY_MARGIN);
  const patchW = px1 - px0;
  const patchH = py1 - py0;
  if (patchW < 3 || patchH < 3) {
    return output;
  }

  const srcPatch = new Uint8ClampedArray(patchW * patchH * 4);
  const dstPatch = new Uint8ClampedArray(patchW * patchH * 4);
  const holeMask = new Uint8Array(patchW * patchH);

  for (let y = 0; y < patchH; y += 1) {
    const ly = py0 + y;
    for (let x = 0; x < patchW; x += 1) {
      const lx = px0 + x;
      const di = (y * patchW + x) * 4;
      const dstOffset = (ly * destination.width + lx) * 4;
      const dr = destination.data[dstOffset] ?? 0;
      const dg = destination.data[dstOffset + 1] ?? 0;
      const db = destination.data[dstOffset + 2] ?? 0;
      const da = destination.data[dstOffset + 3] ?? 0;
      dstPatch[di] = dr;
      dstPatch[di + 1] = dg;
      dstPatch[di + 2] = db;
      dstPatch[di + 3] = da;

      // Source sampled at every patch pixel (ignoring coverage) so the boundary
      // ring has real source values. Where the source is out of bounds, fall
      // back to the destination so the correction there is neutral (diff 0).
      const sample = strokeToSourceSample(lx, ly, sampleOffset, sampleSpace, layerGeometry, source.width, source.height);
      if (sample) {
        const sourceOffset = (sample.sy * source.width + sample.sx) * 4;
        srcPatch[di] = source.data[sourceOffset] ?? 0;
        srcPatch[di + 1] = source.data[sourceOffset + 1] ?? 0;
        srcPatch[di + 2] = source.data[sourceOffset + 2] ?? 0;
        srcPatch[di + 3] = source.data[sourceOffset + 3] ?? 0;
      } else {
        srcPatch[di] = dr;
        srcPatch[di + 1] = dg;
        srcPatch[di + 2] = db;
        srcPatch[di + 3] = da;
      }

      if ((stroke.coverage[ly * stroke.width + lx] ?? 0) > 0) {
        holeMask[y * patchW + x] = 1;
      }
    }
  }

  const healed = healRegion(srcPatch, dstPatch, holeMask, patchW, patchH, { cap: HEAL_SOLVE_CAP });

  // Write the healed RGB back into the covered output pixels; keep the
  // coverage-scaled alpha computed by the clone baseline.
  for (let y = 0; y < patchH; y += 1) {
    const ly = py0 + y;
    for (let x = 0; x < patchW; x += 1) {
      if (!holeMask[y * patchW + x]) {
        continue;
      }
      const lx = px0 + x;
      const di = (y * patchW + x) * 4;
      const oi = (ly * stroke.width + lx) * 4;
      // Only override where the clone baseline actually placed a source sample.
      if ((output[oi + 3] ?? 0) === 0) {
        continue;
      }
      output[oi] = healed[di] ?? output[oi];
      output[oi + 1] = healed[di + 1] ?? output[oi + 1];
      output[oi + 2] = healed[di + 2] ?? output[oi + 2];
    }
  }

  return output;
}

/** Spot Heal admits only translation-only rasters. A scaled, rotated, or
 * perspective layer needs a document-to-source resampling contract first. */
function spotHealLayerIsEligible(layer: Layer): boolean {
  return layer.type === 'raster'
    && !layer.locked
    && !layer.quad
    && layer.rotation === 0
    && layer.size.w === layer.sourceSize.w
    && layer.size.h === layer.sourceSize.h;
}


function textLayerContainsDocumentPoint(layer: Layer, point: LocalPoint): boolean {
  if (!layer.text || !layerContainsDocumentPoint(layer, point)) return false;
  const localPoint = documentToSourcePoint(layer, point);
  // Bounded text is an editable box, not merely its currently painted glyph
  // alpha. A user must be able to enter an empty line or whitespace inside the
  // declared box without hunting for an ink pixel. Legacy point text retains
  // the narrower painted-bounds hit target below.
  if (layer.text.boxWidth && layer.text.boxHeight
    && localPoint.x >= layer.text.x
    && localPoint.y >= layer.text.y
    && localPoint.x <= layer.text.x + layer.text.boxWidth
    && localPoint.y <= layer.text.y + layer.text.boxHeight) return true;
  const sourceSize = layerSourceSize(layer);
  const selection = textToSelection(layer.text, sourceSize.w, sourceSize.h);
  if (selectionValue(selection, localPoint.x, localPoint.y) > 0.02) return true;
  const bounds = selection.bounds;
  const padding = Math.max(4, layer.text.fontSize * 0.15);
  return Boolean(
    bounds
    && localPoint.x >= bounds.x - padding
    && localPoint.y >= bounds.y - padding
    && localPoint.x <= bounds.x + bounds.w + padding
    && localPoint.y <= bounds.y + bounds.h + padding,
  );
}

function layersAtDocumentPoint(document: EditorDocument, point: LocalPoint): Layer[] {
  const matches: Layer[] = [];
  for (let index = document.layers.length - 1; index >= 0; index -= 1) {
    const layer = document.layers[index];
    if (
      !layer
      || layer.type !== 'raster'
      || !layerHasVisibleAncestry(document, layer)
      || !layerContainsDocumentPoint(layer, point)
      || (layer.text && !textLayerContainsDocumentPoint(layer, point))
    ) continue;
    matches.push(layer);
  }
  return matches;
}

function textLayerAtDocumentPoint(document: EditorDocument, point: LocalPoint): Layer | null {
  return layersAtDocumentPoint(document, point).find((layer) => layer.text && !layer.locked) ?? null;
}

/**
 * The mirror of `textLayerAtDocumentPoint`: the text layer a press landed on
 * that no edit can open. It is consulted only when the editable lookup found
 * nothing, so a locked headline over an editable caption still opens the
 * caption exactly as before.
 */
function lockedTextLayerAtDocumentPoint(document: EditorDocument, point: LocalPoint): Layer | null {
  return layersAtDocumentPoint(document, point).find((layer) => layer.text && layer.locked) ?? null;
}

function moveTargetLayer(document: EditorDocument, point: LocalPoint, mode: 'off' | 'layer' | 'group'): Layer | null {
  if (mode === 'off') return activeLayerOf(document);
  const hit = layersAtDocumentPoint(document, point).find((layer) => !layer.locked) ?? null;
  return !hit || mode === 'layer' ? hit : nearestLayerGroup(document, hit) ?? hit;
}

function moveTargetOffsets(document: EditorDocument, target: Layer): Record<string, LocalPoint> {
  const ids = target.type === 'group' ? getLayerAndDescendantIds(document, target.id) : new Set([target.id]);
  const offsets: Record<string, LocalPoint> = {};
  for (const layer of document.layers) {
    if (ids.has(layer.id)) offsets[layer.id] = { ...layer.offset };
  }
  return offsets;
}

function updateMovedLayerOffsets(
  document: EditorDocument,
  offsets: Record<string, LocalPoint>,
  dx: number,
  dy: number,
): EditorDocument {
  if (Math.abs(dx) <= 1e-9 && Math.abs(dy) <= 1e-9) return document;
  return replaceLayers(
    document,
    // `offsets` was captured from this same document, so `layer.quad` here is the
    // drag-start quad and translating it by the same delta keeps a warped layer
    // under the pointer (ADR 0012: translation commutes with the homography).
    document.layers.map((layer) => {
      const offset = offsets[layer.id];
      if (!offset) return layer;
      const moved = { ...layer, offset: { x: offset.x + dx, y: offset.y + dy } };
      return layer.quad ? { ...moved, quad: translateLayerQuad(layer.quad, dx, dy) } : moved;
    }),
    document.activeLayerId,
  );
}

function aspectRatioPresetValue(aspectRatio: AspectRatioPreset): number | null {
  if (aspectRatio === '1:1') return 1;
  if (aspectRatio === '4:3') return 4 / 3;
  if (aspectRatio === '3:2') return 3 / 2;
  if (aspectRatio === '16:9') return 16 / 9;
  return null;
}

function guideCoordinate(point: LocalPoint, orientation: GuideOrientation): number {
  return orientation === 'vertical' ? point.x : point.y;
}

function nearestGuideAtPoint(guides: readonly Guide[], point: LocalPoint, zoom: number): Guide | null {
  let nearest: Guide | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const guide of guides) {
    const distance = Math.abs(guide.position - guideCoordinate(point, guide.orientation)) * zoom;
    if (distance <= DEFAULT_GUIDE_SNAP_THRESHOLD_PX && distance < nearestDistance) {
      nearest = guide;
      nearestDistance = distance;
    }
  }
  return nearest;
}

function layerSelectionToDocument(document: EditorDocument, layer: Layer, selection: Selection): Selection {
  return sourceSelectionToDocument(selection, layer, { width: document.width, height: document.height });
}

// ── 6. Gesture transaction coordinator ───────────────────────────────────────

export function useCanvasInteraction(ports: CanvasInteractionPorts): CanvasInteractionResult {
  const {
    activeEditTarget,
    activeRasterLayer,
    activeTool,
    addGuide,
    applySelection,
    backgroundColor,
    beginInlineTextEdit,
    circleItRing,
    commitCompletedResourceCommand,
    commitDocumentChange,
    executeManualDocumentGeometry,
    commitInlineTextEdit,
    compositorRef,
    containerRef,
    deleteGuide,
    dirtyRef,
    document,
    foregroundColor,
    inlineTextEdit,
    moveGuide,
    openImageInDocumentTab,
    previewDocument,
    recordPickedColor,
    setBackgroundColor,
    setCursor,
    setForegroundColor,
    setInlineTextEdit,
    setViewport,
    showGuides,
    showRulers,
    showToast,
    showZoomReadout,
    snapToGuides,
    state,
    tabOperationBusyRef,
    toolOptions,
    viewport,
    zoomAtPoint,
  } = ports;
  /*
   * CR7 Cut 2 — the ring port is read through a ref so the keydown effect below
   * keeps its existing dependency list. A caller may rebuild the port object
   * every render; the gesture must not restart because of it.
   */
  const circleItRingRef = useRef<CircleItRingPortV1 | undefined>(circleItRing);
  circleItRingRef.current = circleItRing;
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
    cloneAlignedOffsetRef,
    cloneRef,
    convolveRef,
    cloneSourceRef,
    commitCropRef,
    cropHoverTarget,
    guideDraft,
    guideDragRef,
    interaction,
    interactionRef,
    isPanning,
    lastCursorRef,
    layerPicker,
    liquifyRef,
    moveRef,
    panRef,
    pinchRef,
    quickMaskStrokeRef,
    selectedGuideId,
    setCropHoverTarget,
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
  const wandPreviewLastPointRef = useRef<LocalPoint | null>(null);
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
  const wandPreviewPointerInsideRef = useRef(false);
  const wandToleranceScrubActiveRef = useRef(false);
  const wandPreviewCacheRef = useRef<CachedWandPreview | null>(null);
  const canvasKeyboardInteractionPorts = useMemo(() => ({
    isAutomationWorkspaceTarget,
    isEditableTarget,
    getViewState: useEditorStore.getState,
    spacePressedRef,
    setSpacePanning,
    openImage: openImageInDocumentTab,
    showError: (error: unknown) => showToast(errorMessage(error, 'Paste from clipboard failed.'), 'error'),
  }), [openImageInDocumentTab, setSpacePanning, showToast, spacePressedRef]);
  useCanvasKeyboardInteraction(canvasKeyboardInteractionPorts);

  const canvasPointerCoordinatePorts = useMemo(() => ({
    brushCursor: brushCursorRef,
    container: containerRef,
    documentSize: document ? { height: document.height, width: document.width } : null,
    lastCursor: lastCursorRef,
    setCursor,
    viewport,
  }), [brushCursorRef, containerRef, document, lastCursorRef, setCursor, viewport]);
  const { getLocalPoint, screenToDocument, updateCursor } = useCanvasPointerCoordinates(canvasPointerCoordinatePorts);

  const getDrawableTarget = useDrawableTarget(useMemo(() => ({
    activeEditTarget,
    document,
  }), [activeEditTarget, document]));

  // Move and transform drags publish a preview document per pointermove, and
  // each publish re-renders every document subscriber. Pointer events outrun
  // the display — a high-rate pointer delivers well past 60 events/s — so the
  // per-move publishes merge onto a single trailing animation frame.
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

  const cancelPreviewFrame = useCallback(() => {
    if (previewFrameRef.current !== null) {
      cancelAnimationFrame(previewFrameRef.current);
      previewFrameRef.current = null;
    }
  }, []);

  const publishPreviewDocument = useCallback((next: EditorDocument) => {
    cancelPreviewFrame();
    pendingPreviewRef.current = null;
    dragPreviewLineageRef.current = null;
    previewDocument(next);
  }, [cancelPreviewFrame, previewDocument]);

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
  }, [cancelPreviewFrame, publishOwnedDragPreview]);

  const schedulePreviewDocument = useCallback((before: EditorDocument, next: EditorDocument) => {
    pendingPreviewRef.current = { before, next };

    if (previewFrameRef.current !== null) {
      return;
    }

    previewFrameRef.current = requestAnimationFrame(() => {
      previewFrameRef.current = null;
      const pending = pendingPreviewRef.current;
      pendingPreviewRef.current = null;

      publishOwnedDragPreview(pending);
    });
  }, [publishOwnedDragPreview]);

  useEffect(() => () => {
    cancelPreviewFrame();
    pendingPreviewRef.current = null;
    dragPreviewLineageRef.current = null;
  }, [cancelPreviewFrame]);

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
    (target: DrawableTarget, coverage: Uint8Array, erase: boolean, blendMode: BlendMode = 'normal', opacity = toolOptions.brushOpacity / 100, effect?: PaintCoverageEffect) => {
      const fg = hexToRgba(foregroundColor);
      const maskValue = lumaSrgb(fg);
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
      const maskValue = lumaSrgb(fg);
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
        const coverage = coverageToTextureBytesRegion(
          primary.coverage,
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
      // style/identity change above selected the permanent footprint.
      if (combinedStrokeDirtyRect(strokes)) {
        return;
      }

      if (restoreForFallback) {
        restoreTarget(target, backupId);
      }

      applyCoverage(target, coverageToTextureBytes(primary.coverage), erase, blendMode, undefined, effect);
      clearPendingStrokeBounds(strokes);
      brushFlushStateRef.current.set(primary, { fingerprint, document, bridge });
    },
    [applyCoverage, applyCoverageRegion, brushFlushStateRef, document, foregroundColor, restoreTarget, toolOptions.brushOpacity],
  );

  const applyImage = useCallback(
    (target: DrawableTarget, pixels: Uint8Array, opacity: number, replace = false) => {
      useEditorStore.getState().resourceBridge?.applyImage(target.layer.id, target.kind, target.width, target.height, pixels, opacity, replace);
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
    (target: DrawableTarget, sourceId: string, rect: PixelRegionRect, pixels: Uint8Array, opacity: number, replace = false) => {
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

      return planRegionTileHistoryFromRects(
        { captureTiles: (sourceId, tileRects) => capture(target.layer.id, target.kind, sourceId, tileRects) },
        beforeSourceId,
        target.layer.id,
        rects,
        target.width,
        target.height,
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
      commitCompletedResourceCommand(
        label,
        parts.redo,
        parts.undo,
        undefined,
        parts.memoryBytes,
        {
          ...options,
          disposeRetainedSnapshots: parts.dispose,
        },
      );
    },
    [commitCompletedResourceCommand],
  );

  const beginPaint = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => {
      const target = getDrawableTarget();

      if (!target) {
        return false;
      }

      if ((activeTool === 'dodgeBurn' || activeTool === 'sponge') && target.kind !== 'layer') {
        return false;
      }

      const layerPoint = documentToSourcePoint(target.layer, docPoint);

      if (layerPoint.x < 0 || layerPoint.y < 0 || layerPoint.x >= target.width || layerPoint.y >= target.height) {
        return false;
      }

      const backupId = createId('paint-backup');
      copyTarget(target, backupId);
      const paintOptions: BrushOptions = {
        size: toolOptions.brushSize,
        hardness: activeTool === 'pencil' ? 100 : toolOptions.brushHardness,
        opacity: toolOptions.brushOpacity,
        flow: toolOptions.brushFlow,
        spacing: toolOptions.brushSpacing,
        kind: activeTool === 'eraser' ? 'eraser' : activeTool === 'pencil' ? 'pencil' : 'brush',
        ...brushTipStampOptions(activeTool, toolOptions),
      };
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
      const symmetryMode = activeTool === 'dodgeBurn' || activeTool === 'sponge' ? 'off' : toolOptions.symmetryMode;
      const radialSymmetry = {
        mirror: toolOptions.symmetryMirror,
        segments: normalizeRadialSymmetrySegments(toolOptions.symmetrySegments),
      };
      const mirrorStrokes = mirrorSourceSamples(
        target.layer,
        document?.width ?? target.width,
        document?.height ?? target.height,
        initialSample,
        symmetryMode,
        radialSymmetry,
      ).map((mirrorSample) => forkBrushStroke(stroke, mirrorSample, paintOptions, document?.selection ?? null));
      strokeRef.current = {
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
      };
      applyStrokeCoverage(
        target,
        backupId,
        [stroke, ...mirrorStrokes],
        activeTool === 'eraser',
        activeTool === 'eraser' ? 'normal' : toolOptions.paintBlendMode,
        false,
        coverageEffectForTool(activeTool, toolOptions),
      );
      return true;
    },
    [activeTool, applyStrokeCoverage, copyTarget, document, getDrawableTarget, strokeRef, toolOptions],
  );

  const continuePaint = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => {
      const session = strokeRef.current;
      const target = getDrawableTarget();

      if (!session || !target || session.pointerId !== event.pointerId || session.layerId !== target.layer.id || session.targetKind !== target.kind) {
        return false;
      }

      const layerPoint = documentToSourcePoint(target.layer, docPoint);
      const rawSample: BrushSample = { x: layerPoint.x, y: layerPoint.y, pressure: pointerPressure(event) };
      session.lastRaw = rawSample;
      const smoothed = smoothSample(session.smoother, rawSample, toolOptions.brushSmoothing);
      const paintOptions: BrushOptions = {
        size: toolOptions.brushSize,
        hardness: activeTool === 'pencil' ? 100 : toolOptions.brushHardness,
        opacity: toolOptions.brushOpacity,
        flow: toolOptions.brushFlow,
        spacing: toolOptions.brushSpacing,
        kind: activeTool === 'eraser' ? 'eraser' : activeTool === 'pencil' ? 'pencil' : 'brush',
        ...brushTipStampOptions(activeTool, toolOptions),
      };
      const selection = document?.selection ?? null;
      extendBrushStroke(session.stroke, smoothed, paintOptions, selection);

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
          extendBrushStroke(mirrorStroke, mirrorSample, paintOptions, selection);
        }
      }

      applyStrokeCoverage(
        target,
        session.backupId,
        [session.stroke, ...session.mirrorStrokes],
        activeTool === 'eraser',
        activeTool === 'eraser' ? 'normal' : toolOptions.paintBlendMode,
        true,
        coverageEffectForTool(activeTool, toolOptions),
      );
      return true;
    },
    [activeTool, applyStrokeCoverage, document, getDrawableTarget, strokeRef, toolOptions],
  );

  const finishPaint = useCallback(
    (pointerId: number) => {
      const session = strokeRef.current;
      const target = getDrawableTarget();

      if (!session || !target || session.pointerId !== pointerId || session.layerId !== target.layer.id || session.targetKind !== target.kind) {
        return;
      }

      // Flush the trailing gap: the stabilizer cursor lags behind the release
      // point, so stamp one last segment out to the final raw sample before the
      // stroke commits (otherwise smoothed strokes end short).
      const flushSample = flushSmoother(session.smoother, session.lastRaw);

      if (flushSample) {
        const paintOptions: BrushOptions = {
          size: toolOptions.brushSize,
          hardness: activeTool === 'pencil' ? 100 : toolOptions.brushHardness,
          opacity: toolOptions.brushOpacity,
          flow: toolOptions.brushFlow,
          spacing: toolOptions.brushSpacing,
          kind: activeTool === 'eraser' ? 'eraser' : activeTool === 'pencil' ? 'pencil' : 'brush',
          ...brushTipStampOptions(activeTool, toolOptions),
        };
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
            extendBrushStroke(mirrorStroke, mirrorSample, paintOptions, selection);
          }
        }

        applyStrokeCoverage(
          target,
          session.backupId,
          [session.stroke, ...session.mirrorStrokes],
          activeTool === 'eraser',
          activeTool === 'eraser' ? 'normal' : toolOptions.paintBlendMode,
          true,
          coverageEffectForTool(activeTool, toolOptions),
        );
      }

      if (toolOptions.brushOpacity <= 0 || !session.stroke.coverage.some((value) => value > 0)) {
        useEditorStore.getState().resourceBridge?.disposeBackup(session.backupId);
        strokeRef.current = null;
        return;
      }

      const backupId = session.backupId;
      const label = activeTool === 'eraser'
        ? 'Erase stroke'
        : activeTool === 'pencil'
          ? 'Pencil stroke'
          : activeTool === 'dodgeBurn'
            ? `${toolOptions.dodgeBurnMode === 'dodge' ? 'Dodge' : 'Burn'} stroke`
            : activeTool === 'sponge'
              ? 'Sponge stroke'
              : 'Brush stroke';
      const eraserLeavesVisibleContent = activeTool !== 'eraser'
        || (useEditorStore.getState().resourceBridge?.captureHistogram(target.layer)?.sampleCount ?? 0) > 0;
      const dirtyRect = combinedStrokeDirtyRect([session.stroke, ...session.mirrorStrokes]);

      // The whole GPU backup is needed only while painting: coverage is
      // recomposited from pristine pixels on every move. Once the gesture is
      // complete, retain exact 256px CPU tile pairs instead of two full GPU
      // drawable copies in history.
      if (dirtyRect) {
        const rects = filterTileRectsByCoverage(
          tileRectsForDirtyRect(dirtyRect, target.width, target.height),
          session.stroke.coverage,
          target.width,
        );
        const plan = planTileHistory(target, backupId, rects);

        if (plan.status === 'no-op') {
          // A covered tile can still be byte-identical (for example painting
          // transparent pixels with an eraser). Do not retain a no-op command.
          useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
          strokeRef.current = null;
          return;
        }

        if (plan.status === 'tiles') {
          strokeRef.current = null;
          commitRegionTileCommand(
            label,
            target,
            plan.diff,
            {
              consumesFreshCanvas: target.kind === 'layer' && eraserLeavesVisibleContent,
              coalesceKey: `brush-gesture:${backupId}`,
            },
          );
          useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
          return;
        }
      }

      const finalId = createId('paint-final');
      copyTarget(target, finalId);
      commitCompletedResourceCommand(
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
    },
    [activeTool, applyStrokeCoverage, commitCompletedResourceCommand, commitRegionTileCommand, copyTarget, document, getDrawableTarget, planTileHistory, restoreTarget, strokeRef, toolOptions],
  );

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

  const refuseLiveContentGesture = useCallback((name: string) => {
    if (liveContentToastShownRef.current) {
      return;
    }

    liveContentToastShownRef.current = true;
    showToast(
      liveContentPaintRefusalCopy(name),
      'info',
    );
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
    showToast(lockedTextLayerEditRefusalMessage(layer.name), 'info');
  }, [showToast]);

  const quickMaskPaintOptions = useCallback(
    (kind: QuickMaskStrokeSession['kind']): BrushOptions => ({
      size: toolOptions.brushSize,
      hardness: kind === 'pencil' ? 100 : toolOptions.brushHardness,
      opacity: toolOptions.brushOpacity,
      flow: toolOptions.brushFlow,
      spacing: toolOptions.brushSpacing,
      kind,
      ...brushTipStampOptions(activeTool, toolOptions),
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

      const rawSample: BrushSample = { x: docPoint.x, y: docPoint.y, pressure: pointerPressure(event) };
      session.lastRaw = rawSample;
      const smoothed = smoothSample(session.smoother, rawSample, toolOptions.brushSmoothing);
      extendBrushStroke(session.stroke, smoothed, quickMaskPaintOptions(session.kind), null);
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

      if (session.opacity <= 0 || !session.stroke.coverage.some((value) => value > 0)) {
        return true;
      }

      const composed = composeQuickMaskSelection(
        session.baseSelection,
        currentDocument.width,
        currentDocument.height,
        session.stroke.coverage,
        session.gray,
        session.kind,
        session.opacity,
        strokeDirtyRect(session.stroke),
      );
      useEditorStore.getState().setSelectionDirect(composed, 'Quick mask paint');
      return true;
    },
    [quickMaskPaintOptions, quickMaskStrokeRef],
  );

  /**
   * One bounded Healing/Spot Heal dab. It is intentionally a single-spot
   * transaction: a drag would need a separate bounded union contract for every
   * sampled segment. This keeps auto and explicit Alt-click sources equally
   * reviewable and prevents the old full-layer readback path.
   */
  const applyBoundedSpotHeal = useCallback((docPoint: LocalPoint): boolean => {
    const initial = useEditorStore.getState();
    const currentDocument = initial.document;
    const target = getDrawableTarget();
    const compositor = compositorRef.current;
    const bridge = initial.resourceBridge;
    if (!currentDocument || !target || target.kind !== 'layer' || !compositor || !bridge
      || !bridge.captureDrawableTiles || !bridge.restoreDrawableTilesChecked || !bridge.applyImageRegion || !spotHealLayerIsEligible(target.layer)) {
      showToast('Healing needs an unlocked, untransformed raster layer.', 'info');
      return false;
    }
    const targetCenter = documentToSourcePoint(target.layer, docPoint);
    const radius = Math.max(1, Math.min(96, Math.round(toolOptions.brushSize / 2)));
    const boundary = Math.max(2, Math.min(12, Math.ceil(radius * 0.25)));
    const targetRect = { x: Math.floor(targetCenter.x - radius - boundary), y: Math.floor(targetCenter.y - radius - boundary), w: (radius + boundary) * 2 + 1, h: (radius + boundary) * 2 + 1 };
    if (targetRect.x < 0 || targetRect.y < 0 || targetRect.x + targetRect.w > target.width || targetRect.y + targetRect.h > target.height
      || targetRect.w * targetRect.h > SPOT_HEAL_MAX_REGION_PIXELS) {
      showToast('Healing spot needs more room around the brush inside the active layer.', 'info');
      return false;
    }
    const sampleMerged = toolOptions.cloneSampleMerged;
    let sourcePoint = cloneSourceRef.current;
    if (!sourcePoint) {
      const searchPlan = spotHealAutomaticSearchPlan(radius);
      if (!searchPlan) {
        showToast(toolOptionsBarCopy.healCheckedSourceRefusal, 'info');
        return false;
      }
      const { maxSearchRadius, searchPad } = searchPlan;
      const searchRect = {
        x: Math.floor((sampleMerged ? docPoint.x : targetCenter.x) - searchPad),
        y: Math.floor((sampleMerged ? docPoint.y : targetCenter.y) - searchPad),
        w: searchPad * 2 + 1,
        h: searchPad * 2 + 1,
      };
      const sourceSize = sampleMerged ? { w: currentDocument.width, h: currentDocument.height } : { w: target.width, h: target.height };
      if (searchRect.x < 0 || searchRect.y < 0 || searchRect.x + searchRect.w > sourceSize.w || searchRect.y + searchRect.h > sourceSize.h
        || searchRect.w * searchRect.h > SPOT_HEAL_MAX_REGION_PIXELS) {
        showToast('Healing spot is too close to an edge for its bounded source search.', 'info');
        return false;
      }
      const searchPixels = sampleMerged
        ? compositor.readCompositeRegionPixelsSrgb(currentDocument, searchRect)
        : compositor.readLayerRegionPixelsSrgb(target.layer, searchRect);
      const searchTarget = sampleMerged ? { x: docPoint.x - searchRect.x, y: docPoint.y - searchRect.y } : { x: targetCenter.x - searchRect.x, y: targetCenter.y - searchRect.y };
      const found = searchPixels ? findSpotHealSource(searchPixels, searchTarget, { radius, maxSearchRadius }) : null;
      if (!found) {
        showToast(toolOptionsBarCopy.healBoundedSourceRefusal, 'info');
        return false;
      }
      sourcePoint = sampleMerged
        ? { x: searchRect.x + found.x, y: searchRect.y + found.y }
        : sourceToDocumentPoint(target.layer, { x: searchRect.x + found.x, y: searchRect.y + found.y });
      cloneAlignedOffsetRef.current = null;
    }
    const sourceCenter = sampleMerged ? sourcePoint : documentToSourcePoint(target.layer, sourcePoint);
    const sourceRect = { x: Math.floor(sourceCenter.x - radius - boundary), y: Math.floor(sourceCenter.y - radius - boundary), w: targetRect.w, h: targetRect.h };
    const sourceSize = sampleMerged ? { w: currentDocument.width, h: currentDocument.height } : { w: target.width, h: target.height };
    if (sourceRect.x < 0 || sourceRect.y < 0 || sourceRect.x + sourceRect.w > sourceSize.w || sourceRect.y + sourceRect.h > sourceSize.h) {
      showToast(sampleMerged ? 'Healing source is outside the document.' : 'Healing source is outside the active layer.', 'info');
      return false;
    }
    const original = compositor.readLayerRegionPixelsSrgb(target.layer, targetRect);
    const source = sampleMerged
      ? compositor.readCompositeRegionPixelsSrgb(currentDocument, sourceRect)
      : compositor.readLayerRegionPixelsSrgb(target.layer, sourceRect);
    if (!original || !source) {
      showToast('Could not read the bounded Healing source and target.', 'error');
      return false;
    }
    if (!spotHealSourceRegionIsOpaque(source)) {
      showToast('Healing source and its boundary must be fully opaque.', 'info');
      return false;
    }
    const coverage = new Float32Array(targetRect.w * targetRect.h);
    const hard = Math.max(0, Math.min(1, toolOptions.brushHardness / 100));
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
    const healed = healRegion(source.data, original.data, holes, targetRect.w, targetRect.h, { cap: 256 });
    const expectedData = new Uint8Array(original.data);
    let changed = false;
    for (let i = 0; i < coverage.length; i += 1) {
      const weight = coverage[i] ?? 0;
      if (weight <= 0) continue;
      for (let c = 0; c < 3; c += 1) {
        const before = original.data[i * 4 + c] ?? 0;
        const value = Math.round(before + ((healed[i * 4 + c] ?? before) - before) * weight);
        expectedData[i * 4 + c] = value;
        if (value !== before) changed = true;
      }
    }
    if (!changed) { showToast('Healing found no pixel change.', 'info'); return false; }
    const live = useEditorStore.getState();
    const liveTarget = getDrawableTarget();
    if (live.document !== currentDocument || live.document.revision !== currentDocument.revision || live.resourceBridge !== bridge
      || !liveTarget || liveTarget.kind !== 'layer' || liveTarget.layer.id !== target.layer.id) {
      showToast('The Healing target changed before pixels could be committed.', 'info');
      return false;
    }
    try {
      commitBoundedRegionPixelOpTransaction({
        expectedDocumentId: currentDocument.id, expectedRevision: currentDocument.revision + 1,
        original, expected: { width: original.width, height: original.height, data: expectedData },
        rects: regionTileRects(targetRect, target.width, target.height),
        captureTiles: (rects) => bridge.captureDrawableTiles!(target.layer.id, 'layer', target.layer.id, rects),
        uploadReplaceRegion: () => bridge.applyImageRegion!(target.layer.id, 'layer', target.layer.id, target.width, target.height, targetRect, expectedData, 1, true),
        readbackRegion: () => compositor.readLayerRegionPixelsSrgb(target.layer, targetRect),
        restoreTilesChecked: (desired, current) => bridge.restoreDrawableTilesChecked!(target.layer.id, 'layer', desired, current),
        commit: (diff) => {
          commitRegionTileCommand('Healing brush', target, diff, { consumesFreshCanvas: true });
          const committed = useEditorStore.getState().document;
          return committed ? { documentId: committed.id, revision: committed.revision } : null;
        },
      });
      dirtyRef.current = true;
      // A manual source is an explicit single spot in the bounded workflow;
      // prevent stale alignment/source state from leaking into the next dab.
      cloneSourceRef.current = null;
      cloneAlignedOffsetRef.current = null;
      showToast('Healing applied', 'success');
      return true;
    } catch (error) {
      if (error instanceof BoundedRegionPixelOpIntegrityError) throw error;
      showToast('Could not apply Healing without changing the layer.', 'error');
      return false;
    }
  }, [cloneAlignedOffsetRef, cloneSourceRef, commitRegionTileCommand, compositorRef, dirtyRef, getDrawableTarget, showToast, toolOptions]);

  const beginClone = useCallback(
    (event: PointerEvent<HTMLElement>, docPoint: LocalPoint, mode: 'clone' | 'heal' = 'clone') => cloneSessionMachine.begin(
      cloneRef, getDrawableTarget,
      {
        applyBoundedSpotHeal, applyImage, cloneAlignedOffsetRef, cloneSourceRef,
        compositorRef, copyTarget, showToast, toolOptions,
      },
      event, docPoint, mode,
    ),
    [applyBoundedSpotHeal, applyImage, cloneAlignedOffsetRef, cloneRef, cloneSourceRef, compositorRef, copyTarget, getDrawableTarget, showToast, toolOptions],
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
    (pointerId: number) => cloneSessionMachine.finish(
      cloneRef, getDrawableTarget,
      {
        applyImage, applyImageRegion, document, restoreTarget, toolOptions, copyTarget,
        commitRegionTileCommand, commitCompletedResourceCommand, planTileHistory,
      },
      pointerId,
    ),
    [applyImage, applyImageRegion, cloneRef, commitCompletedResourceCommand, commitRegionTileCommand, copyTarget, document, getDrawableTarget, planTileHistory, restoreTarget, toolOptions],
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
      if (rect && applyImageRegion(target, sourceId, rect, imagePixelsRegion(pixels, target.width, rect), 1, true)) {
        return true;
      }

      applyImage(target, pixels, 1, true);
      return false;
    },
    [applyImage, applyImageRegion],
  );

  const beginConvolve = useCallback((event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => convolveSessionMachine.begin(
    convolveRef, getDrawableTarget,
    {
      applyImageReplaceScoped, brushOptions: brushOptionsForEffect, compositorRef, copyTarget,
      mode: toolOptions.blurSharpenMode, rate: toolOptions.blurSharpenRate,
    },
    event, docPoint,
  ), [applyImageReplaceScoped, brushOptionsForEffect, compositorRef, convolveRef, copyTarget, getDrawableTarget, toolOptions.blurSharpenMode, toolOptions.blurSharpenRate]);

  const continueConvolve = useCallback((event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => convolveSessionMachine.continue(
    convolveRef, getDrawableTarget,
    {
      applyImageReplaceScoped, brushOptions: brushOptionsForEffect, document,
      mode: toolOptions.blurSharpenMode, rate: toolOptions.blurSharpenRate, smoothing: toolOptions.brushSmoothing,
    },
    event, docPoint,
  ), [applyImageReplaceScoped, brushOptionsForEffect, convolveRef, document, getDrawableTarget, toolOptions.blurSharpenMode, toolOptions.blurSharpenRate, toolOptions.brushSmoothing]);

  const finishConvolve = useCallback((pointerId: number) => convolveSessionMachine.finish(
    convolveRef, getDrawableTarget,
    {
      applyImageReplaceScoped, brushOptions: brushOptionsForEffect, copyTarget, restoreTarget,
      commitRegionTileCommand, commitCompletedResourceCommand, document, planTileHistory,
      mode: toolOptions.blurSharpenMode, rate: toolOptions.blurSharpenRate,
    },
    pointerId,
  ), [applyImageReplaceScoped, brushOptionsForEffect, commitCompletedResourceCommand, commitRegionTileCommand, convolveRef, copyTarget, document, getDrawableTarget, planTileHistory, restoreTarget, toolOptions.blurSharpenMode, toolOptions.blurSharpenRate]);

  const beginSmudge = useCallback((event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => smudgeSessionMachine.begin(
    smudgeRef, getDrawableTarget,
    { applyImageReplaceScoped, compositorRef, copyTarget, options: smudgeOptions },
    event, docPoint,
  ), [applyImageReplaceScoped, compositorRef, copyTarget, getDrawableTarget, smudgeOptions, smudgeRef]);

  const continueSmudge = useCallback((event: PointerEvent<HTMLElement>, docPoint: LocalPoint) => smudgeSessionMachine.continue(
    smudgeRef, getDrawableTarget,
    { applyImageReplaceScoped, options: smudgeOptions, smoothing: toolOptions.brushSmoothing },
    event, docPoint,
  ), [applyImageReplaceScoped, getDrawableTarget, smudgeOptions, smudgeRef, toolOptions.brushSmoothing]);

  const finishSmudge = useCallback((pointerId: number) => smudgeSessionMachine.finish(
    smudgeRef, getDrawableTarget,
    {
      applyImageReplaceScoped, copyTarget, restoreTarget,
      commitRegionTileCommand, commitCompletedResourceCommand, options: smudgeOptions, planTileHistory,
    },
    pointerId,
  ), [applyImageReplaceScoped, commitCompletedResourceCommand, commitRegionTileCommand, copyTarget, getDrawableTarget, planTileHistory, restoreTarget, smudgeOptions, smudgeRef]);

  const applyLiquifyPath = useCallback(
    (field: LiquifyField, from: LocalPoint, to: LocalPoint, gridScale: number) => {
      const { liquifyMode, liquifySize, liquifyStrength } = useEditorStore.getState().toolOptions;
      const radiusLayer = Math.max(1, liquifySize / 2);
      const strength = liquifyStrength / 100;
      const deltaX = to.x - from.x;
      const deltaY = to.y - from.y;
      const distance = Math.hypot(deltaX, deltaY);
      const steps = Math.max(1, Math.ceil(distance / Math.max(1, radiusLayer * 0.25)));

      for (let step = 1; step <= steps; step += 1) {
        const t = step / steps;
        applyLiquifyDab(field, {
          x: (from.x + deltaX * t) * gridScale,
          y: (from.y + deltaY * t) * gridScale,
          dx: (deltaX / steps) * gridScale,
          dy: (deltaY / steps) * gridScale,
          radius: radiusLayer * gridScale,
          strength,
          mode: liquifyMode,
        });
      }
    },
    [],
  );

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
      { copyTarget, restoreTarget, commitCompletedResourceCommand },
      pointerId,
    ),
    [commitCompletedResourceCommand, copyTarget, getDrawableTarget, liquifyRef, restoreTarget],
  );

  const runBucketFill = useCallback(
    (docPoint: LocalPoint) => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      const target = getDrawableTarget();

      if (!compositor || !currentDocument || !target) {
        return;
      }

      const sourceIsDocument = toolOptions.bucketSampleMerged;
      const sourcePixels = sourceIsDocument ? compositor.readCompositePixelsSrgb(currentDocument) : compositor.readLayerPixelsSrgb(target.layer);

      if (!sourcePixels) {
        return;
      }

      const layerPoint = documentToSourcePoint(target.layer, docPoint);
      const sx = sourceIsDocument ? Math.floor(docPoint.x) : Math.floor(layerPoint.x);
      const sy = sourceIsDocument ? Math.floor(docPoint.y) : Math.floor(layerPoint.y);

      if (sx < 0 || sy < 0 || sx >= sourcePixels.width || sy >= sourcePixels.height) {
        return;
      }

      const pixelBuffer: ExportPixelBuffer = sourcePixels;
      const region = toolOptions.bucketContiguous
        ? fuzzySelect(pixelBuffer, sx, sy, {
            threshold: toolOptions.bucketThreshold,
            criterion: toolOptions.bucketCriterion,
            antialias: toolOptions.bucketAntialias,
            diagonal: toolOptions.bucketDiagonal,
          })
        : selectByColor(pixelBuffer, sy * sourcePixels.width + sx, {
            threshold: toolOptions.bucketThreshold,
            criterion: toolOptions.bucketCriterion,
            antialias: toolOptions.bucketAntialias,
          });
      const coverage = coverageFromSelection(target, region, currentDocument.selection, sourceIsDocument);

      if (toolOptions.fillOpacity <= 0 || !coverage.some((value) => value > 0)) {
        return;
      }

      const backupId = createId('bucket-backup');
      copyTarget(target, backupId);
      applyCoverage(target, coverage, false, 'normal', toolOptions.fillOpacity / 100);
      // The coverage composite is a float pass over the live RGBA16F drawable,
      // so texels the fill did not cover keep their exact values and the filled
      // region's tile pair fully describes the edit.
      const fillRect = coverageBytesDirtyRect(coverage, target.width, target.height);
      const plan = planTileHistory(target, backupId, fillRect ? regionTileRects(fillRect, target.width, target.height) : []);

      if (plan.status === 'no-op') {
        useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
        return;
      }

      if (plan.status === 'tiles') {
        commitRegionTileCommand('Bucket fill', target, plan.diff, { consumesFreshCanvas: target.kind === 'layer' });
        useEditorStore.getState().resourceBridge?.disposeBackup(backupId);
        return;
      }

      const finalId = createId('bucket-final');
      copyTarget(target, finalId);
      commitCompletedResourceCommand(
        'Bucket fill',
        () => restoreTarget(target, finalId),
        () => restoreTarget(target, backupId),
        [finalId, backupId],
        fullLayerHistoryBytes(target.width, target.height),
        { consumesFreshCanvas: target.kind === 'layer' },
      );
    },
    [applyCoverage, commitCompletedResourceCommand, commitRegionTileCommand, compositorRef, copyTarget, getDrawableTarget, planTileHistory, restoreTarget, toolOptions],
  );

  /**
   * Single-entry source readback for the wand's hover **preview only**.
   *
   * Both wand readbacks allocate a fresh document-sized RGBA8 buffer and finish
   * with a synchronous full-canvas `gl.readPixels` — a GPU pipeline stall — and
   * the merged one composites the whole document first. The preview scheduler
   * runs one computation per animation frame while the pointer moves, so that
   * was a stall and a document-sized allocation per frame.
   *
   * The key is deliberately narrower than `wandPreviewKey`: these pixels depend
   * only on the document, its revision, the active layer and the sampling
   * space, so scrubbing tolerance or toggling antialias reuses one readback
   * instead of re-reading the GPU every frame.
   *
   * It is never consulted by `runWandSelect`. A stroke can change GPU pixels
   * without advancing `document.revision` (PERF1's disclosed regression), so a
   * shared cache could commit a real selection computed from stale pixels.
   * Confined to the preview the worst case is one transient outline, and it is
   * dropped by `clearWandPreview` — which the tool/document effect below runs
   * whenever the wand stops being the active tool, i.e. before any stroke that
   * could desynchronise it can start.
   */
  const wandReadbackCacheRef = useRef<{ key: string; pixels: ExportPixelBuffer } | null>(null);
  const computeWandSelectionAt = useCallback(
    (docPoint: LocalPoint, cacheReadback = false): Selection | null => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      const layer = activeRasterLayer(currentDocument);

      if (!compositor || !currentDocument || !layer) {
        return null;
      }

      const sample = wandSamplePoint(
        toolOptions.wandSampleMerged,
        docPoint,
        documentToSourcePoint(layer, docPoint),
      );
      const readbackKey = `${currentDocument.id}:${currentDocument.revision}:${layer.id}:${sample.source}`;
      const cachedReadback = cacheReadback ? wandReadbackCacheRef.current : null;
      const sourcePixels = cachedReadback?.key === readbackKey
        ? cachedReadback.pixels
        : sample.source === 'document'
          ? compositor.readCompositePixelsSrgb(currentDocument)
          : compositor.readLayerPixelsSrgb(layer);

      if (cacheReadback) {
        wandReadbackCacheRef.current = sourcePixels ? { key: readbackKey, pixels: sourcePixels } : null;
      }

      if (
        !sourcePixels ||
        sample.x < 0 ||
        sample.y < 0 ||
        sample.x >= sourcePixels.width ||
        sample.y >= sourcePixels.height
      ) {
        return null;
      }

      const rawSelection = computeWandSelection(sourcePixels, sample.x, sample.y, {
        antialias: toolOptions.wandAntialias,
        contiguous: toolOptions.wandContiguous,
        criterion: toolOptions.wandCriterion,
        diagonal: toolOptions.wandDiagonal,
        threshold: toolOptions.wandThreshold,
      });
      const selection = sample.source === 'document'
        ? rawSelection
        : layerSelectionToDocument(currentDocument, layer, rawSelection);
      return applyFeatherRadius(selection, toolOptions.wandFeather, true);
    },
    [activeRasterLayer, compositorRef, toolOptions.wandAntialias, toolOptions.wandContiguous, toolOptions.wandCriterion, toolOptions.wandDiagonal, toolOptions.wandFeather, toolOptions.wandSampleMerged, toolOptions.wandThreshold],
  );
  const computeWandSelectionAtRef = useRef(computeWandSelectionAt);
  computeWandSelectionAtRef.current = computeWandSelectionAt;
  const wandPreviewSchedulerRef = useRef<WandPreviewScheduler<CanvasWandPreviewRequest> | null>(null);

  useEffect(() => {
    const scheduler = createWandPreviewScheduler<CanvasWandPreviewRequest, Selection | null>({
      cancelFrame: (frame) => window.cancelAnimationFrame(frame),
      // `true` opts this — and only this — call site into the preview readback
      // cache. `runWandSelect` deliberately keeps taking a fresh readback.
      compute: (request) => computeWandSelectionAtRef.current(request.point, true),
      onError: () => {
        wandPreviewCacheRef.current = null;
        if (wandPreviewPointerInsideRef.current || wandToleranceScrubActiveRef.current) {
          setWandPreviewSelection(null);
        }
      },
      publish: (selection, request) => {
        // `null` means the compositor/readback was temporarily unavailable,
        // not a valid empty mask. Never make that transient miss sticky.
        wandPreviewCacheRef.current = selection
          ? {
            dedupePoint: request.dedupePoint,
            key: request.key,
            selection,
          }
          : null;
        if (wandPreviewPointerInsideRef.current || wandToleranceScrubActiveRef.current) {
          setWandPreviewSelection(selection);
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
    // Releases the retained document-sized readback along with the cached
    // outline, and is the only thing standing between the preview cache and a
    // document whose GPU pixels moved under it.
    wandReadbackCacheRef.current = null;
    hideWandPreview();
  }, [hideWandPreview]);
  const wandPreviewKey = useMemo(() => [
    document?.id ?? 'no-document',
    document?.revision ?? -1,
    document?.activeLayerId ?? 'no-layer',
    toolOptions.wandAntialias,
    toolOptions.wandContiguous,
    toolOptions.wandCriterion,
    toolOptions.wandDiagonal,
    toolOptions.wandFeather,
    toolOptions.wandSampleMerged,
    toolOptions.wandThreshold,
  ].join(':'), [document?.activeLayerId, document?.id, document?.revision, toolOptions.wandAntialias, toolOptions.wandContiguous, toolOptions.wandCriterion, toolOptions.wandDiagonal, toolOptions.wandFeather, toolOptions.wandSampleMerged, toolOptions.wandThreshold]);

  const requestWandPreview = useCallback((point: LocalPoint) => {
    const currentDocument = useEditorStore.getState().document;
    const layer = activeRasterLayer(currentDocument);
    if (!currentDocument || !layer) {
      clearWandPreview();
      return;
    }

    const sample = wandSamplePoint(
      toolOptions.wandSampleMerged,
      point,
      documentToSourcePoint(layer, point),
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

    if (wandPreviewPointerInsideRef.current || wandToleranceScrubActiveRef.current) {
      setWandPreviewSelection(cachedMatches ? cached.selection : null);
    }
    if (cachedMatches) {
      return;
    }
    wandPreviewSchedulerRef.current?.request(request);
  }, [activeRasterLayer, clearWandPreview, setWandPreviewSelection, toolOptions.wandSampleMerged, wandPreviewKey]);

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
        activeTool !== 'wand' ||
        !toolOptions.wandPreview ||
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
  }, [activeTool, document, hideWandPreview, requestWandPreview, toolOptions.wandPreview]);

  useEffect(() => {
    if (activeTool !== 'wand' || !toolOptions.wandPreview || !document) {
      clearWandPreview();
      return;
    }

    const point = wandPreviewLastPointRef.current;
    if (point) {
      requestWandPreview(point);
    }
  }, [activeTool, clearWandPreview, document, requestWandPreview, toolOptions.wandPreview]);

  const runWandSelect = useCallback(
    (docPoint: LocalPoint) => {
      clearWandPreview();
      const selection = computeWandSelectionAt(docPoint);

      if (selection) {
        applySelection(selection, toolOptions.selectionMode, 'Fuzzy select');
      }
    },
    [applySelection, clearWandPreview, computeWandSelectionAt, toolOptions.selectionMode],
  );

  // --- Magnetic lasso (Intelligent Scissors, GIMP_ALGORITHMS.md 5.9) -------

  const magneticSessionRef = useRef<MagneticLivewireSession | null>(null);
  const magneticSchedulerRef = useRef<WandPreviewScheduler<MagneticPathRequest> | null>(null);
  const magneticSourceKey = useMemo(() => [
    document?.id ?? 'no-document',
    document?.revision ?? -1,
    document?.activeLayerId ?? 'no-layer',
    toolOptions.magneticSampleMerged,
    toolOptions.magneticContrast,
  ].join(':'), [
    document?.activeLayerId,
    document?.id,
    document?.revision,
    toolOptions.magneticContrast,
    toolOptions.magneticSampleMerged,
  ]);

  const releaseMagneticSession = useCallback(() => {
    magneticSessionRef.current = null;
    magneticSchedulerRef.current?.clear();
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

    if (toolOptions.magneticSampleMerged) {
      const pixels = compositor.readCompositePixelsSrgb(currentDocument);

      if (!pixels) {
        return null;
      }

      const session: MagneticLivewireSession = {
        anchor: null,
        field: null,
        key: magneticSourceKey,
        layer: null,
        overBudget: false,
        pixels,
        region: null,
        space: 'document',
      };
      magneticSessionRef.current = session;
      return session;
    }

    const layer = activeRasterLayer(currentDocument);
    const pixels = layer ? compositor.readLayerPixelsSrgb(layer) : null;

    if (!layer || !pixels) {
      return null;
    }

    const session: MagneticLivewireSession = {
      anchor: null,
      field: null,
      key: magneticSourceKey,
      layer,
      overBudget: false,
      pixels,
      region: null,
      space: 'layer',
    };
    magneticSessionRef.current = session;
    return session;
  }, [activeRasterLayer, compositorRef, magneticSourceKey, toolOptions.magneticSampleMerged]);

  /**
   * Least-cost boundary from `anchor` to `target`, both in document space.
   * Returns `null` when no magnetic path is available (no pixel source, the
   * region exceeds the solver budget, or the wavefront never reached the
   * cursor); the caller then draws a straight segment.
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
      session.anchor = anchor;
      session.region = region;

      if (regionExceedsBudget(region)) {
        session.field = null;
        session.overBudget = true;
        return null;
      }

      session.overBudget = false;
      session.field = computeLivewireField(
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

  useEffect(() => {
    const scheduler = createWandPreviewScheduler<MagneticPathRequest, MagneticPathResult>({
      cancelFrame: (frame) => window.cancelAnimationFrame(frame),
      compute: (request) => {
        const path = solveMagneticPathRef.current(request.anchor, request.point);
        return {
          cursor: request.point,
          fallback: path === null,
          path: path ?? [request.anchor, request.point],
        };
      },
      publish: (result) => {
        setInteraction((current) => current?.type === 'magneticLasso'
          ? { ...current, cursor: result.cursor, livePath: result.path, livePathFallback: result.fallback }
          : current);
      },
      requestFrame: (callback) => window.requestAnimationFrame(callback),
    });
    magneticSchedulerRef.current = scheduler;

    return () => {
      scheduler.dispose();
      if (magneticSchedulerRef.current === scheduler) {
        magneticSchedulerRef.current = null;
      }
    };
  }, [setInteraction]);

  // Switching tools or documents abandons an unfinished boundary rather than
  // leaving stale anchors floating over unrelated pixels.
  useEffect(() => {
    if (activeTool === 'magneticLasso' && document) {
      return;
    }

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
        applySelection(
          applyFeatherRadius(selection, toolOptions.featherRadius, true),
          toolOptions.selectionMode,
          'Magnetic lasso select',
        );
      }
    }

    setInteraction(null);
    releaseMagneticSession();
  }, [applySelection, releaseMagneticSession, setInteraction, toolOptions.featherRadius, toolOptions.selectionMode]);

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
    // invisible zero-area layer into the stack.
    if (!rectHasArea(rect)) {
      return;
    }

    if (!style.fill.enabled && !style.stroke.enabled) {
      showToast('Enable fill or stroke before drawing a shape.', 'error');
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
    showToast('Shape layer added', 'success');
  }, [showToast, toolOptions.shapeCornerRadius, toolOptions.shapeKind, toolOptions.shapeSides, vectorStyleFromToolOptions]);

  const commitPenPath = useCallback((session: PenInteraction) => {
    const path = penDraftToVectorPath(session.anchors, session.closed);

    if (!path) {
      setInteraction(null);
      return;
    }

    const style = vectorStyleFromToolOptions();

    // A fill only shows on a closed path, so an open path needs a stroke, and a
    // closed path needs at least one of the two. Force a visible stroke rather
    // than committing a layer that paints nothing.
    const rendersSomething = style.stroke.enabled || (session.closed && style.fill.enabled);
    const stroke = rendersSomething
      ? style.stroke
      : { ...style.stroke, enabled: true, width: Math.max(1, style.stroke.width) };

    useEditorStore.getState().addPathLayer(path, { fill: style.fill, stroke });
    setInteraction(null);
    showToast('Path layer added', 'success');
  }, [setInteraction, showToast, vectorStyleFromToolOptions]);

  // Switching tools or documents abandons an unfinished path rather than leaving
  // stale anchors floating over unrelated pixels (the magnetic-lasso precedent).
  useEffect(() => {
    if (activeTool === 'pen' && document) {
      return;
    }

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

  const runPicker = useCallback(
    (docPoint: LocalPoint, background: boolean) => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;

      if (!compositor || !currentDocument) {
        return;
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
            return;
          }

          color = samplePixels(
            compositor.captureCompositeRectSample(currentDocument, sampleWindow.rect),
            sampleWindow.x,
            sampleWindow.y,
            toolOptions.pickerSampleSize,
          );
        } else {
          const layer = activeRasterLayer(currentDocument);

          if (!layer) {
            showToast('No active raster layer to sample.', 'error');
            return;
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
            return;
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
              showToast('Could not sample the active layer.', 'error');
              return;
            }

            color = samplePixels(pixels, layerPoint.x, layerPoint.y, toolOptions.pickerSampleSize);
          }
        }
      } catch (error) {
        showToast(errorMessage(error, 'Could not sample that pixel.'), 'error');
        return;
      }

      if (!color) {
        return;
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
    },
    [activeRasterLayer, compositorRef, recordPickedColor, setBackgroundColor, setForegroundColor, showToast, toolOptions.pickerSampleMerged, toolOptions.pickerSampleSize],
  );

  const commitGradient = useCallback(
    (line: GradientLine) => {
      const currentDocument = useEditorStore.getState().document;
      const target = getDrawableTarget();

      if (!currentDocument || !target) {
        return;
      }

      if (toolOptions.fillOpacity <= 0) {
        return;
      }

      const layerLine = {
        start: documentToSourcePoint(target.layer, line.start),
        end: documentToSourcePoint(target.layer, line.end),
      };
      const pixels = createGradientPixels(
        target.width,
        target.height,
        target.offset,
        layerLine,
        foregroundColor,
        backgroundColor,
        {
          shape: toolOptions.gradientShape,
          colorMode: toolOptions.gradientColorMode,
          blendSpace: toolOptions.gradientBlendSpace,
          reverse: toolOptions.gradientReverse,
          dither: toolOptions.gradientDither,
          stops: toolOptions.gradientStops,
        },
        currentDocument.selection,
        target.layer,
      );

      if (!hasVisibleAlpha(pixels)) {
        return;
      }

      const backupId = createId('gradient-backup');
      const finalId = createId('gradient-final');
      copyTarget(target, backupId);
      applyImage(target, pixels, toolOptions.fillOpacity / 100);
      copyTarget(target, finalId);
      commitCompletedResourceCommand(
        'Gradient fill',
        () => restoreTarget(target, finalId),
        () => restoreTarget(target, backupId),
        [finalId, backupId],
        fullLayerHistoryBytes(target.width, target.height),
        { consumesFreshCanvas: target.kind === 'layer' },
      );
    },
    [
      applyImage,
      backgroundColor,
      commitCompletedResourceCommand,
      copyTarget,
      foregroundColor,
      getDrawableTarget,
      restoreTarget,
      toolOptions,
    ],
  );

  const commitCrop = useCallback(
    (rect: RectShape) => {
      const currentDocument = useEditorStore.getState().document;

      if (!currentDocument) {
        return;
      }

      const crop = clampRectToDocument(rect, currentDocument);

      if (!rectHasArea(crop)) {
        return;
      }

      // Round edges as a pair. Rounding origin and extent independently can
      // turn a valid fractional preview at the right/bottom boundary into an
      // out-of-bounds checked operation.
      const cropX = Math.max(0, Math.min(currentDocument.width - 1, Math.round(crop.x)));
      const cropY = Math.max(0, Math.min(currentDocument.height - 1, Math.round(crop.y)));
      const cropRight = Math.max(cropX + 1, Math.min(currentDocument.width, Math.round(crop.x + crop.w)));
      const cropBottom = Math.max(cropY + 1, Math.min(currentDocument.height, Math.round(crop.y + crop.h)));
      const operation: DocumentGeometryOperation = { kind: 'crop', x: cropX, y: cropY, width: cropRight - cropX, height: cropBottom - cropY };
      // The shared executor rejects while a source document edit is active.
      // Retire this crop interaction before entering its synchronous preflight.
      interactionRef.current = null;
      setInteraction(null);
      executeManualDocumentGeometry(operation);
    },
    [executeManualDocumentGeometry, interactionRef, setInteraction],
  );
  commitCropRef.current = commitCrop;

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

      if (
        nextX === layer.offset.x
        && nextY === layer.offset.y
        && nextWidth === layer.size.w
        && nextHeight === layer.size.h
      ) {
        setInteraction(null);
        return;
      }

      const after = updateLayer(currentDocument, layer.id, (current) => ({
        ...current,
        offset: { x: nextX, y: nextY },
        size: { w: nextWidth, h: nextHeight },
      }));
      commitDocumentChange('Free transform', currentDocument, after);
      setInteraction(null);
    },
    [activeRasterLayer, commitDocumentChange, setInteraction],
  );

  /**
   * Quad drags (ADR 0012). Corner drags move one corner, edge drags slide the
   * edge's two corners along the edge (skew), body drags translate all four.
   * Returns null when the candidate is degenerate, so the caller keeps the last
   * valid quad instead of committing something the compositor cannot render.
   */
  const nextTransformCorners = useCallback(
    (draft: TransformInteraction, docPoint: LocalPoint, shiftKey: boolean): TransformCorners | null => {
      const startCorners = draft.startCorners;

      if (!startCorners) {
        return null;
      }

      const dx = docPoint.x - draft.start.x;
      const dy = docPoint.y - draft.start.y;
      const index = draft.handleIndex ?? 0;
      let candidate: TransformCorners;

      if (draft.mode === 'corner') {
        candidate = cornersWithMovedCorner(startCorners, index, docPoint);
      } else if (draft.mode === 'edge') {
        candidate = cornersWithSkewedEdge(startCorners, index, dx, dy);
      } else if (draft.mode === 'rotate') {
        // A quad has no scalar rotation to write, so its rotate arc spins the four
        // corners about their centroid. Shift snaps the drag delta, not an absolute angle.
        const center = quadCentroid(startCorners);
        const startAngle = Math.atan2(draft.start.y - center.y, draft.start.x - center.x);
        const currentAngle = Math.atan2(docPoint.y - center.y, docPoint.x - center.x);
        candidate = cornersRotated(startCorners, center, snappedRotation(currentAngle - startAngle, shiftKey));
      } else {
        candidate = cornersTranslated(startCorners, dx, dy);
      }

      return isRenderableQuad(candidate) ? candidate : null;
    },
    [],
  );

  const quadPreviewDocument = useCallback(
    (draft: TransformInteraction, corners: TransformCorners) => updateLayer(
      draft.before,
      draft.layerId,
      (layer) => ({ ...layer, quad: { corners } }),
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
  }, [cancelPreviewFrame, previewDocument]);

  const commitQuadTransform = useCallback(
    (draft: TransformInteraction) => {
      const label = draft.mode === 'corner'
        ? 'Perspective transform'
        : draft.mode === 'edge' ? 'Skew transform' : 'Free transform';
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
        commitDocumentChange(label, draft.before, after);
      }
      setInteraction(null);
    },
    [claimDragPreviewForCommit, commitDocumentChange, setInteraction],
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
      if (draft.startCorners) {
        commitQuadTransform(draft);
      } else if (draft.mode === 'rotate') {
        commitRotation(draft);
      } else {
        commitTransform(draft.rect);
      }
    },
    [commitQuadTransform, commitRotation, commitTransform],
  );

  /** Abandon a Free Transform. Escape was likewise the only route out. */
  const cancelActiveTransform = useCallback(
    (draft: TransformInteraction) => {
      if (draft.mode !== 'scale') {
        // Rotate and every quad drag preview live, so cancelling must replay the
        // pre-drag document; a box-scale drag never published a preview.
        restoreDragStartDocument(draft.before);
      }

      setInteraction(null);
    },
    [restoreDragStartDocument, setInteraction],
  );

  const startGuideDrag = (
    pointerId: number,
    orientation: GuideOrientation,
    point: LocalPoint,
    guideId: string | null,
  ) => {
    const draft: GuideDragSession = {
      guideId,
      orientation,
      pointerId,
      point,
      position: guideCoordinate(point, orientation),
    };
    guideDragRef.current = draft;
    setGuideDraft(draft);
    setSelectedGuideId(guideId);
  };

  const cancelActiveMutationForTouchGesture = () => {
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
      bridge?.disposeBackup(clone.backupId);
      cloneRef.current = null;
    }

    if (convolve) {
      bridge?.restoreLayer(convolve.backupId, convolve.layerId);
      bridge?.disposeBackup(convolve.backupId);
      convolveRef.current = null;
    }

    if (smudge) {
      bridge?.restoreLayer(smudge.backupId, smudge.layerId);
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

    guideDragRef.current = null;
    setGuideDraft(null);
    setInteraction(null);
    panRef.current = null;
    setIsPanning(false);
    dirtyRef.current = true;
  };

  /**
   * The pointer that owns the live raster gesture, or null when none is running.
   *
   * Every one of these sessions has already written pixels into its drawable and
   * holds a GPU backup that only its own pointer's up/cancel can settle —
   * `matchesIdentity` keys on `pointerId`, so a session begun by one pointer can
   * never be continued, committed, or rolled back by another. A second press that
   * started a second session would therefore strand the first one's pixels past
   * Undo and leak its backup, which is why `onPointerDown` refuses it outright.
   */
  const activeRasterSessionPointerId = (): number | null => (
    strokeRef.current?.pointerId
    ?? cloneRef.current?.pointerId
    ?? convolveRef.current?.pointerId
    ?? smudgeRef.current?.pointerId
    ?? liquifyRef.current?.pointerId
    ?? quickMaskStrokeRef.current?.pointerId
    ?? null
  );

  const onCanvasContextMenu = (event: ReactMouseEvent<HTMLElement>) => {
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
    setInlineTextEdit(null);
    setLayerPicker({ x: point.x, y: point.y, layerIds });
  };

  const onCanvasDoubleClick = (event: ReactMouseEvent<HTMLElement>) => {
    if (!document || (activeTool !== 'move' && activeTool !== 'text')) {
      return;
    }

    const point = getLocalPoint(event.clientX, event.clientY);
    const docPoint = screenToDocument(point);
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

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (tabOperationBusyRef.current) {
      event.preventDefault();
      return;
    }
    if (!document) {
      return;
    }

    if (event.button === 2) {
      return;
    }

    setLayerPicker(null);

    if (inlineTextEdit) {
      commitInlineTextEdit();
    }

    const shouldPan = event.button === 1 || activeTool === 'hand' || spacePressedRef.current;
    const point = getLocalPoint(event.clientX, event.clientY);
    const docPoint = screenToDocument(point);

    if (event.pointerType === 'touch') {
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
    const liveSessionPointerId = activeRasterSessionPointerId();
    if (liveSessionPointerId !== null && liveSessionPointerId !== event.pointerId) {
      event.preventDefault();
      return;
    }

    if (event.button === 0 && !spacePressedRef.current) {
      const rulerOrientation = showRulers && showGuides
        ? point.y >= 0 && point.y < RULER_TOP_HEIGHT && point.x >= RULER_LEFT_WIDTH
          ? 'horizontal'
          : point.x >= 0 && point.x < RULER_LEFT_WIDTH && point.y >= RULER_TOP_HEIGHT
            ? 'vertical'
            : null
        : null;

      if (rulerOrientation) {
        startGuideDrag(event.pointerId, rulerOrientation, docPoint, null);
        event.currentTarget.setPointerCapture(event.pointerId);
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
        pointerTarget?.focus();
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
      if (activeTool === 'wand') {
        clearWandPreview();
      }
      panRef.current = {
        pointerId: event.pointerId,
        startX: point.x,
        startY: point.y,
        panX: viewport.panX,
        panY: viewport.panY,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      setIsPanning(true);
      event.preventDefault();
      return;
    }

    if (activeTool === 'crop' && interaction?.type === 'crop') {
      const cropRect = clampRectToDocument(interaction.rect, document);
      const target = rectHasArea(cropRect) ? hitCropTarget(cropRect, docPoint, viewport.zoom) : null;

      if (target && target !== 'draw') {
        setInteraction({
          ...interaction,
          current: docPoint,
          rect: cropRect,
          start: docPoint,
          drag: {
            pointerId: event.pointerId,
            kind: target,
            start: docPoint,
            baseRect: cropRect,
          },
        });
        setCropHoverTarget(target);
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
        return;
      }
    }

    if (docPoint.x < 0 || docPoint.y < 0 || docPoint.x >= document.width || docPoint.y >= document.height) {
      return;
    }

    // While quick mask is active, brush/pencil/eraser route to the selection
    // mask and every other raster-mutating gesture refuses before any
    // backup/copy side effect: no gesture may write a layer while the user is
    // looking at the mask. Read at event time so the routing can never go
    // stale against the toggle.
    if (useEditorStore.getState().quickMaskActive) {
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

    // Protected live content refuses pixel tools on the LAYER only — its mask is still paintable,
    // and Quick Mask above has already routed those strokes to the selection instead.
    if (isProtectedLayerRasterMutationTool(activeTool)) {
      const protectedTarget = getDrawableTarget();

      if (protectedTarget?.kind === 'layer') {
        if (protectedTarget.layer.smartObject) {
          refuseSmartObjectGesture(protectedTarget.layer.smartObject.name);
          event.preventDefault();
          return;
        }

        if (protectedTarget.layer.text || protectedTarget.layer.vector) {
          refuseLiveContentGesture(protectedTarget.layer.name);
          event.preventDefault();
          return;
        }
      }
    }

    if (activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser' || activeTool === 'dodgeBurn' || activeTool === 'sponge') {
      if (beginPaint(event, docPoint)) {
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }
      return;
    }

    if (activeTool === 'blurSharpen') {
      if (beginConvolve(event, docPoint)) {
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }
      return;
    }

    if (activeTool === 'smudge') {
      if (beginSmudge(event, docPoint)) {
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }
      return;
    }

    if (activeTool === 'clone' || activeTool === 'heal') {
      // Alt-click is not the only route to a source point: the Tool Options
      // “Set source” toggle arms the same gesture for a device with no Alt key.
      // The flag is read through getState() at event time — this file's house
      // rule for store reads inside a handler — and cleared inside the branch
      // that spends it, so an armed state can never survive the press.
      const sourceArmed = useEditorStore.getState().toolOptions.cloneSourceArmed;

      if (event.altKey || sourceArmed) {
        if (sourceArmed) {
          useEditorStore.getState().updateToolOptions({ cloneSourceArmed: false });
        }
        cloneSourceRef.current = docPoint;
        cloneAlignedOffsetRef.current = null;
        showToast(activeTool === 'heal' ? 'Heal source set' : 'Clone source set', 'success');
        event.preventDefault();
        return;
      }

      if (beginClone(event, docPoint, activeTool === 'heal' ? 'heal' : 'clone')) {
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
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
      runBucketFill(docPoint);
      event.preventDefault();
      return;
    }

    if (activeTool === 'wand') {
      runWandSelect(docPoint);
      event.preventDefault();
      return;
    }

    if (activeTool === 'picker') {
      const pickBackground = toolOptions.pickerTarget === 'background' ? !event.altKey : event.altKey;
      runPicker(docPoint, pickBackground);
      event.preventDefault();
      return;
    }

    if (activeTool === 'text') {
      const existingTextLayer = textLayerAtDocumentPoint(document, docPoint);

      if (existingTextLayer) {
        // Consume an existing text target even if its edit cannot start, so
        // this press cannot create an accidental second layer beneath it.
        beginInlineTextEdit(existingTextLayer);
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

      useEditorStore.getState().addTextLayer({
        align: toolOptions.textAlign,
        bold: toolOptions.textBold,
        color: foregroundColor,
        content: toolOptions.textContent,
        fontFamily: toolOptions.textFontFamily,
        fontSize: toolOptions.textFontSize,
        italic: toolOptions.textItalic,
        letterSpacing: toolOptions.textLetterSpacing,
        lineHeight: toolOptions.textLineHeight,
        position: docPoint,
      });
      const createdLayerId = useEditorStore.getState().document?.activeLayerId ?? null;
      const createdDocument = useEditorStore.getState().document;
      const createdLayer = findLayerById(createdDocument?.layers, createdLayerId) ?? null;
      if (createdLayer?.text) {
        beginInlineTextEdit(createdLayer);
      }
      showToast('Text layer added · type on canvas, then commit', 'success');
      event.preventDefault();
      return;
    }

    if (activeTool === 'shape') {
      const rect = normalizedRect(docPoint, docPoint, event.shiftKey, event.altKey);
      setInteraction({
        type: 'shape',
        pointerId: event.pointerId,
        start: docPoint,
        current: docPoint,
        rect,
      });
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'pen') {
      const existing = interaction?.type === 'pen' ? interaction : null;
      const first = existing?.anchors[0] ?? null;

      // Clicking back onto the first anchor closes the subpath and commits it,
      // the magnetic-lasso closing-target precedent (4 px in document space).
      if (existing && first && existing.anchors.length >= 2 && penAnchorsClose(first, docPoint)) {
        commitPenPath({ ...existing, closed: true });
        event.preventDefault();
        return;
      }

      const anchors: PenDraftAnchor[] = [...(existing?.anchors ?? []), { x: docPoint.x, y: docPoint.y }];
      setInteraction({
        type: 'pen',
        anchors,
        closed: false,
        cursor: docPoint,
        drag: { pointerId: event.pointerId, anchorIndex: anchors.length - 1 },
      });
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'directSelect') {
      const layer = activeLayerOf(document);
      const content = layer?.vector ?? null;

      if (!layer || !content) {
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
      const nextZoom = viewport.zoom * (event.altKey ? 1 / 1.25 : 1.25);
      zoomAtPoint(point.x, point.y, nextZoom);
      showZoomReadout(nextZoom);
      event.preventDefault();
      return;
    }

    if (activeTool === 'move') {
      const layer = moveTargetLayer(document, docPoint, toolOptions.moveAutoSelect);

      if (!layer || layer.locked) {
        return;
      }

      if (document.activeLayerId !== layer.id) {
        useEditorStore.getState().setActiveLayer(layer.id);
      }

      moveRef.current = {
        pointerId: event.pointerId,
        before: document,
        layerId: layer.id,
        start: docPoint,
        offset: layer.offset,
        offsets: moveTargetOffsets(document, layer),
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
        ? aspectRatioPresetValue(toolOptions.cropAspectRatio)
        : aspectRatioPresetValue(toolOptions.marqueeAspectRatio);
      const rect = normalizedRect(docPoint, docPoint, event.shiftKey, event.altKey, aspectRatio);
      setInteraction({
        type: activeTool,
        start: docPoint,
        current: docPoint,
        rect,
        drag: {
          pointerId: event.pointerId,
          kind: 'draw',
          start: docPoint,
          baseRect: rect,
        },
      });
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'lasso') {
      if (toolOptions.lassoMode === 'polygon') {
        const existing = interaction?.type === 'lasso' && interaction.mode === 'polygon' ? interaction : null;
        const points = existing ? [...existing.points, docPoint] : [docPoint];

        if (event.detail >= 2 && points.length >= 3) {
          const selection = rasterizePolygon(points, { width: document.width, height: document.height, antialias: true });
          applySelection(
            applyFeatherRadius(selection, toolOptions.featherRadius, true),
            toolOptions.selectionMode,
            'Polygon lasso select',
          );
          setInteraction(null);
        } else {
          setInteraction({ type: 'lasso', mode: 'polygon', points, preview: docPoint });
        }
      } else if (circleItRingRef.current?.armed) {
        // A new press abandons whatever ring was staged before it. Starting a
        // ring is never an acceptance of the previous one — the phone's
        // "second touch cancels" rule (cr7 § 4) and the desktop's are one rule.
        circleItRingRef.current.onRingCleared();
        setInteraction({ type: 'lasso', mode: 'ring-assist', points: [docPoint] });
      } else {
        setInteraction({ type: 'lasso', mode: 'freehand', points: [docPoint] });
      }
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'magneticLasso') {
      const anchor = {
        x: Math.min(document.width - 1, Math.max(0, docPoint.x)),
        y: Math.min(document.height - 1, Math.max(0, docPoint.y)),
      };
      const existing = interaction?.type === 'magneticLasso' ? interaction : null;

      if (!existing) {
        releaseMagneticSession();
        setInteraction({
          anchors: [anchor],
          cursor: anchor,
          livePath: [],
          livePathFallback: false,
          segments: [],
          type: 'magneticLasso',
        });
      } else {
        const first = existing.anchors[0];
        const closesLoop = existing.anchors.length >= 2
          && (event.detail >= 2 || magneticSegmentEndsClose(first, anchor));

        if (closesLoop) {
          commitMagneticLasso(existing);
        } else {
          const last = existing.anchors[existing.anchors.length - 1];
          // The frozen segment is the live path when it already ends on this
          // click, so a committed boundary always matches what was previewed.
          const previewed = existing.livePath;
          const previewMatches = !existing.livePathFallback
            && magneticSegmentEndsClose(previewed[0], last)
            && magneticSegmentEndsClose(previewed[previewed.length - 1], anchor);
          const segment = previewMatches
            ? previewed
            : last ? solveMagneticPath(last, anchor) ?? [last, anchor] : [anchor];

          setInteraction({
            ...existing,
            anchors: [...existing.anchors, anchor],
            cursor: anchor,
            livePath: [],
            livePathFallback: false,
            segments: [...existing.segments, segment],
          });
        }
      }

      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'gradient') {
      setInteraction({ type: 'gradient', start: docPoint, current: docPoint });
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }

    if (activeTool === 'transform') {
      const layer = activeRasterLayer(document);

      if (!layer) {
        return;
      }

      const corners = transformCorners(layer);
      const handle = hitTransformHandle(corners, docPoint, viewport.zoom);

      // No handle under the pointer: keep the pre-quad behavior of rubber-banding
      // the layer box from a click anywhere. On a quad layer the box is superseded,
      // so that drag would be a silent no-op — do nothing instead.
      if (!handle && layer.quad) {
        event.preventDefault();
        return;
      }

      const rect = layerRect(layer);

      // Corner and edge handles drive the non-destructive quad (ADR 0012). On a
      // layer that already has one, body drags translate it and the rotate arcs
      // spin it, because offset/size/rotation are superseded while a quad exists.
      if (handle && (handle.kind === 'corner' || handle.kind === 'edge' || (layer.quad && handle.kind !== 'rotate'))) {
        setInteraction({
          type: 'transform',
          mode: handle.kind === 'body' ? 'quad-move' : handle.kind,
          layerId: layer.id,
          before: document,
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
      const start = rotate ? docPoint : { x: layer.offset.x, y: layer.offset.y };

      setInteraction({
        type: 'transform',
        mode: rotate ? 'rotate' : 'scale',
        layerId: layer.id,
        before: document,
        start,
        current: docPoint,
        // A quad layer's rotate arc spins its corners instead of the scalar angle.
        ...(rotate && layer.quad ? { startCorners: corners, corners, handleIndex: handle?.index ?? 0 } : {}),
        rect: rotate
          ? rect
          : {
              x: layer.offset.x,
              y: layer.offset.y,
              w: Math.max(1, docPoint.x - layer.offset.x),
              h: Math.max(1, docPoint.y - layer.offset.y),
            },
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

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    if (tabOperationBusyRef.current) {
      abandonPointerSessionsForBusyTab(event);
      event.preventDefault();
      return;
    }
    const point = getLocalPoint(event.clientX, event.clientY);

    if (event.pointerType === 'touch' && touchPointersRef.current.has(event.pointerId)) {
      touchPointersRef.current.set(event.pointerId, point);
      const pinch = pinchRef.current;

      if (pinch && touchGesturePointerIdsRef.current.has(event.pointerId)) {
        const first = touchPointersRef.current.get(pinch.pointerIds[0]);
        const second = touchPointersRef.current.get(pinch.pointerIds[1]);

        if (first && second) {
          setViewport(viewportForPinch(pinch, first, second));
        }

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
      const nextDraft = {
        ...guideDrag,
        point: docPoint,
        position: guideCoordinate(docPoint, guideDrag.orientation),
      };
      guideDragRef.current = nextDraft;
      setGuideDraft(nextDraft);
      event.preventDefault();
      return;
    }

    const pan = panRef.current;

    if (pan && pan.pointerId === event.pointerId) {
      setViewport({
        panX: pan.panX + point.x - pan.startX,
        panY: pan.panY + point.y - pan.startY,
      });
      event.preventDefault();
      return;
    }

    updateCursor(point);
    const docPoint = screenToDocument(point);
    const cropTarget = activeTool === 'crop' && interaction?.type === 'crop' && document
      ? (() => {
          const cropRect = clampRectToDocument(interaction.rect, document);
          return rectHasArea(cropRect) ? hitCropTarget(cropRect, docPoint, viewport.zoom) : null;
        })()
      : null;

    setCropHoverTarget((current) => (current === cropTarget ? current : cropTarget));

    if (activeTool === 'wand' && toolOptions.wandPreview && event.pointerType !== 'touch') {
      if (
        document &&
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

    if (continueQuickMaskPaint(event, docPoint)) {
      event.preventDefault();
      return;
    }

    if (continuePaint(event, docPoint)) {
      event.preventDefault();
      return;
    }

    if (continueClone(event, docPoint)) {
      event.preventDefault();
      return;
    }

    if (continueConvolve(event, docPoint)) {
      event.preventDefault();
      return;
    }

    if (continueSmudge(event, docPoint)) {
      event.preventDefault();
      return;
    }

    if (continueLiquify(event, docPoint)) {
      event.preventDefault();
      return;
    }

    const move = moveRef.current;

    if (move && move.pointerId === event.pointerId && document) {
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

      const rawOffset = { x: move.offset.x + dx, y: move.offset.y + dy };
      const movingLayer = findLayerById(move.before.layers, move.layerId) ?? null;
      let nextOffset = rawOffset;

      if (movingLayer?.type === 'raster' && showGuides && snapToGuides && !event.altKey) {
        const snapped = snapLayerOffsetToGuides(
          rawOffset,
          movingLayer.size,
          move.before.guides,
          viewport.zoom,
          DEFAULT_GUIDE_SNAP_THRESHOLD_PX,
          movingLayer.rotation,
        ).offset;
        nextOffset = {
          x: lockHorizontalPosition ? rawOffset.x : snapped.x,
          y: lockVerticalPosition ? rawOffset.y : snapped.y,
        };
      }

      schedulePreviewDocument(
        move.before,
        updateMovedLayerOffsets(
          move.before,
          move.offsets,
          nextOffset.x - move.offset.x,
          nextOffset.y - move.offset.y,
        ),
      );
      event.preventDefault();
      return;
    }

    if ((interaction?.type === 'marquee' || interaction?.type === 'crop') && interaction.drag?.pointerId === event.pointerId) {
      const aspectRatio = interaction.type === 'crop'
        ? aspectRatioPresetValue(toolOptions.cropAspectRatio)
        : aspectRatioPresetValue(toolOptions.marqueeAspectRatio);
      const dx = docPoint.x - interaction.drag.start.x;
      const dy = docPoint.y - interaction.drag.start.y;
      const rect = interaction.drag.kind === 'draw'
        ? normalizedRect(interaction.start, docPoint, event.shiftKey, event.altKey, aspectRatio)
        : interaction.drag.kind === 'move' && document
          ? moveRectWithinBounds(interaction.drag.baseRect, dx, dy, { width: document.width, height: document.height })
          : interaction.type === 'crop' && document && isCropResizeHandle(interaction.drag.kind)
            ? resizeRectFromHandle(
                interaction.drag.baseRect,
                dx,
                dy,
                interaction.drag.kind,
                {
                  aspectRatio: event.shiftKey ? 1 : aspectRatio,
                  bounds: { width: document.width, height: document.height },
                },
              )
            : interaction.rect;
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
        const next = nextTransformCorners(interaction, docPoint, event.shiftKey);

        // A degenerate candidate is refused outright: the drag simply does not
        // move, and the last valid quad stays on screen.
        if (next) {
          setInteraction({ ...interaction, current: docPoint, corners: next });
          schedulePreviewDocument(
            interaction.before,
            quadPreviewDocument(interaction, next),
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
          updateLayer(interaction.before, interaction.layerId, (layer) => ({
            ...layer,
            rotation,
          })),
        );
        event.preventDefault();
        return;
      }

      setInteraction({
        ...interaction,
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

    if (interaction?.type === 'lasso') {
      if (interaction.mode === 'polygon') {
        setInteraction({ ...interaction, preview: docPoint });
        event.preventDefault();
        return;
      }

      const last = interaction.points[interaction.points.length - 1];

      if (!last || Math.hypot(docPoint.x - last.x, docPoint.y - last.y) >= 2) {
        // `interaction.mode` is carried through unchanged: a ring gesture and a
        // freehand gesture sample the pointer identically, and only pointer-up
        // tells them apart.
        setInteraction({ type: 'lasso', mode: interaction.mode, points: [...interaction.points, docPoint] });
      }

      event.preventDefault();
      return;
    }

    if (interaction?.type === 'shape' && interaction.pointerId === event.pointerId) {
      setInteraction({
        ...interaction,
        current: docPoint,
        rect: normalizedRect(interaction.start, docPoint, event.shiftKey, event.altKey),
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
      const breakTangent = interaction.breakTangent || (interaction.kind !== 'anchor' && event.altKey);

      // An un-invertible quad frame is absent. Abandon the FRAME (keep the last
      // good preview); never let a failed projection become geometry.
      if (!target || !isReasonablePoint(target)) {
        setInteraction({ ...interaction, breakTangent, currentDocument: docPoint });
        event.preventDefault();
        return;
      }

      // previewContent derives from the pristine startContent every frame;
      // frame-to-frame accumulation drifts with pointer sample rate.
      const previewContent = interaction.kind === 'anchor'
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
          anchors[index] = penAnchorWithSymmetricHandles(anchor, docPoint);
          setInteraction({ ...interaction, anchors, cursor: docPoint });
          event.preventDefault();
          return;
        }
      }

      setInteraction({ ...interaction, cursor: docPoint });
      event.preventDefault();
      return;
    }

    if (interaction?.type === 'gradient') {
      setInteraction({ ...interaction, current: docPoint });
      event.preventDefault();
    }
  };

  const endPointer = (event: PointerEvent<HTMLElement>) => {
    if (tabOperationBusyRef.current) {
      abandonPointerSessionsForBusyTab(event);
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

    const guideDrag = guideDragRef.current;

    if (guideDrag && guideDrag.pointerId === event.pointerId) {
      guideDragRef.current = null;
      setGuideDraft(null);

      const currentDocument = useEditorStore.getState().document;
      const cancelled = event.type === 'pointercancel';
      const insideDocument = Boolean(
        currentDocument &&
        guideDrag.point.x >= 0 &&
        guideDrag.point.y >= 0 &&
        guideDrag.point.x <= currentDocument.width &&
        guideDrag.point.y <= currentDocument.height &&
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

    const cancelled = event.type === 'pointercancel';
    if (cancelled) {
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
        bridge?.disposeBackup(clone.backupId);
        cloneRef.current = null;
      }

      if (convolve?.pointerId === event.pointerId) {
        bridge?.restoreLayer(convolve.backupId, convolve.layerId);
        bridge?.disposeBackup(convolve.backupId);
        convolveRef.current = null;
      }

      if (smudge?.pointerId === event.pointerId) {
        bridge?.restoreLayer(smudge.backupId, smudge.layerId);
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
    } else {
      finishQuickMaskPaint(event.pointerId, false);
      finishPaint(event.pointerId);
      finishClone(event.pointerId);
      finishConvolve(event.pointerId);
      finishSmudge(event.pointerId);
      finishLiquify(event.pointerId);
    }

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
          commitDocumentChange(movedLayer?.type === 'group' ? 'Move group' : 'Move layer', move.before, ownedAfter);
        }
      }
    }

    if (cancelled && interaction) {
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
    } else if (interaction?.type === 'transform' && interaction.startCorners) {
      commitQuadTransform(interaction);
    } else if (interaction?.type === 'transform' && interaction.mode === 'rotate') {
      commitRotation(interaction);
    } else if (interaction?.type === 'transform' && interaction.mode === 'scale') {
      if (rectHasArea(interaction.rect)) {
        commitTransform(interaction.rect);
      } else {
        setInteraction(null);
      }
    } else if (document && interaction?.type === 'marquee') {
      const rect = clampRectToDocument(interaction.rect, document);

      if (rectHasArea(rect)) {
        const selection = toolOptions.marqueeShape === 'ellipse'
          ? rasterizeEllipse(rect, { width: document.width, height: document.height, antialias: true })
          : rasterizeRectangle(rect, { width: document.width, height: document.height, antialias: true });
        applySelection(
          applyFeatherRadius(selection, toolOptions.featherRadius, true),
          toolOptions.selectionMode,
          'Marquee select',
        );
      }

      setInteraction(null);
    } else if (circleItRingGestureFinishedV1(document, interaction)) {
      // CR7 Cut 2's one behavioural difference from freehand: this branch calls
      // nothing that mutates — no selection publish, no history entry, no
      // capability. It hands the finished path to the review surface and ends
      // the gesture. Its guard is textual, in
      // `useCanvasInteraction.circleIt.test.ts`, which reads this exact branch
      // and fails on any mutating identifier inside it. Keep that in mind
      // before naming one in a comment here.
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
      if (interaction.points.length >= 3) {
        const selection = rasterizePolygon(interaction.points, { width: document.width, height: document.height, antialias: true });
        applySelection(
          applyFeatherRadius(selection, toolOptions.featherRadius, true),
          toolOptions.selectionMode,
          'Lasso select',
        );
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
            interaction.kind === 'anchor' ? 'Move anchor' : 'Move handle',
          );
        }

        setInteraction(null);
      }
    } else if (interaction?.type === 'gradient') {
      commitGradient({ start: interaction.start, end: interaction.current });
      setInteraction(null);
    } else if (interaction?.type === 'crop') {
      const rect = document ? clampRectToDocument(interaction.rect, document) : interaction.rect;

      if (!rectHasArea(rect)) {
        setInteraction(null);
      } else if (interaction.drag?.pointerId === event.pointerId) {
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

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isAutomationWorkspaceTarget(event.target) || isEditableTarget(event.target)) {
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
            const nextPosition = guide.position + direction * (event.shiftKey ? 10 : 1);

            if (guidePositionInBounds(guide.orientation, nextPosition, currentDocument)) {
              moveGuide(guide.id, nextPosition);
            }

            event.preventDefault();
            return;
          }
        }
      }

      if (interaction?.type === 'magneticLasso') {
        if (event.key === 'Escape') {
          setInteraction(null);
          releaseMagneticSession();
          event.preventDefault();
          return;
        }

        if (event.key === 'Enter') {
          commitMagneticLasso(interaction);
          event.preventDefault();
          return;
        }

        if (event.key === 'Backspace' || event.key === 'Delete') {
          if (interaction.anchors.length <= 1) {
            setInteraction(null);
            releaseMagneticSession();
          } else {
            setInteraction({
              ...interaction,
              anchors: interaction.anchors.slice(0, -1),
              livePath: [],
              livePathFallback: false,
              segments: interaction.segments.slice(0, -1),
            });
          }

          event.preventDefault();
          return;
        }
      }

      // Pen keys mirror the magnetic lasso: Escape abandons, Enter commits what is
      // there, Backspace pops the last anchor (and abandons at the last one).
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

        if (event.key === 'Backspace' || event.key === 'Delete') {
          if (interaction.anchors.length <= 1) {
            setInteraction(null);
          } else {
            setInteraction({ ...interaction, anchors: interaction.anchors.slice(0, -1), drag: undefined });
          }

          event.preventDefault();
          return;
        }
      }

      // A Direct Selection drag previews entirely inside the interaction —
      // nothing has been committed — so Escape abandons it with NO History
      // entry, matching crop, transform, and the pen draft.
      if (event.key === 'Escape' && interaction?.type === 'vectorEdit') {
        setInteraction(null);
        event.preventDefault();
        return;
      }

      if (event.key === 'Escape' && interaction?.type === 'shape') {
        setInteraction(null);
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
          setInteraction(null);
        }

        event.preventDefault();
        return;
      }

      if (event.key === 'Enter' && interaction?.type === 'crop') {
        commitCrop(interaction.rect);
        event.preventDefault();
        return;
      }

      if (interaction?.type === 'crop' && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        const currentDocument = useEditorStore.getState().document;

        if (!currentDocument) {
          return;
        }

        const rect = clampRectToDocument(interaction.rect, currentDocument);

        if (!rectHasArea(rect)) {
          return;
        }

        const amount = event.shiftKey ? 10 : 1;
        const dx = event.key === 'ArrowLeft' ? -amount : event.key === 'ArrowRight' ? amount : 0;
        const dy = event.key === 'ArrowUp' ? -amount : event.key === 'ArrowDown' ? amount : 0;
        const nextRect = moveRectWithinBounds(rect, dx, dy, { width: currentDocument.width, height: currentDocument.height });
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

      if (event.key === 'Enter' && interaction?.type === 'lasso' && interaction.mode === 'polygon') {
        const currentDocument = useEditorStore.getState().document;

        if (currentDocument && interaction.points.length >= 3) {
          const selection = rasterizePolygon(interaction.points, { width: currentDocument.width, height: currentDocument.height, antialias: true });
          applySelection(
            applyFeatherRadius(selection, toolOptions.featherRadius, true),
            toolOptions.selectionMode,
            'Polygon lasso select',
          );
        }

        setInteraction(null);
        event.preventDefault();
        return;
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

        const anchor = anchorAt(layer.vector, ref);

        if (!anchor) {
          return;
        }

        const amount = event.shiftKey ? 10 : 1;
        const dx = event.key === 'ArrowLeft' ? -amount : event.key === 'ArrowRight' ? amount : 0;
        const dy = event.key === 'ArrowUp' ? -amount : event.key === 'ArrowDown' ? amount : 0;
        const next = moveVectorAnchor(layer.vector, ref, { x: anchor.x + dx, y: anchor.y + dy });

        if (next === layer.vector) {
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

      if (activeTool === 'move' && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        const currentDocument = useEditorStore.getState().document;
        const layer = activeLayerOf(currentDocument);

        if (!currentDocument || !layer || layer.locked || layer.type === 'adjustment') {
          return;
        }

        const amount = event.shiftKey ? 10 : 1;
        const dx = event.key === 'ArrowLeft' ? -amount : event.key === 'ArrowRight' ? amount : 0;
        const dy = event.key === 'ArrowUp' ? -amount : event.key === 'ArrowDown' ? amount : 0;
        const after = updateMovedLayerOffsets(currentDocument, moveTargetOffsets(currentDocument, layer), dx, dy);
        commitDocumentChange(layer.type === 'group' ? 'Nudge group' : 'Nudge layer', currentDocument, after);
        event.preventDefault();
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
    // this is a realistic edit, not a hypothetical. Pinned by
    // `nudgeListenerPhase.test.ts`.
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTool, applySelection, cancelActiveTransform, clearWandPreview, commitActiveTransform, commitCrop, commitDocumentChange, commitMagneticLasso, commitPenPath, commitQuadTransform, commitRotation, commitTransform, deleteGuide, interaction, layerPicker, moveGuide, releaseMagneticSession, restoreDragStartDocument, selectedGuideId, setCropHoverTarget, setInteraction, setLayerPicker, setSelectedGuideId, toolOptions.featherRadius, toolOptions.selectionMode]);

  const onWheel = (event: WheelEvent<HTMLElement>) => {
    if (!document) {
      return;
    }

    event.preventDefault();
    const point = getLocalPoint(event.clientX, event.clientY);
    const factor = Math.exp(-event.deltaY * 0.0015);
    const nextZoom = viewport.zoom * factor;
    zoomAtPoint(point.x, point.y, nextZoom);
    showZoomReadout(nextZoom);
  };

  const activeCropCursorTarget = interaction?.type === 'crop' ? interaction.drag?.kind ?? cropHoverTarget : null;
  const activeCropCursorClass = cropCursorClass(activeCropCursorTarget);
  // Quad drags say which handle is held, so the cursor can name the gesture.
  const activeTransformCursorClass = interaction?.type === 'transform' && interaction.startCorners
    ? cursorClassForTransformHandle(
        interaction.mode === 'corner' || interaction.mode === 'edge'
          ? { kind: interaction.mode, index: interaction.handleIndex ?? 0 }
          : interaction.mode === 'quad-move' ? { kind: 'body', index: 0 } : null,
      )
    : null;
  const activeHandleCursorClass = activeCropCursorClass ?? activeTransformCursorClass;
  const cursorClass = guideDraft
    ? guideDraft.orientation === 'vertical' ? 'cursor-ew-resize' : 'cursor-ns-resize'
    : isPanning
      ? 'cursor-grabbing'
      : activeTool === 'hand' || spacePanning
        ? 'cursor-grab'
        : activeHandleCursorClass
          ? activeHandleCursorClass
          : activeTool === 'move' || activeTool === 'transform'
            ? 'cursor-move'
            : activeTool === 'zoom'
              ? 'cursor-zoom-tool'
              : activeTool === 'picker'
                ? 'cursor-picker-tool'
                : activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser' || activeTool === 'clone' || activeTool === 'heal' || activeTool === 'dodgeBurn' || activeTool === 'sponge' || activeTool === 'blurSharpen' || activeTool === 'smudge' || activeTool === 'liquify' || activeTool === 'marquee' || activeTool === 'lasso' || activeTool === 'magneticLasso' || activeTool === 'wand' || activeTool === 'crop' || activeTool === 'gradient' || activeTool === 'bucket' || activeTool === 'pen' || activeTool === 'shape'
                  ? 'cursor-crosshair'
                  : 'cursor-default';
  const clearPointerCursor = useCallback(() => {
    brushCursorRef.current = null;
    lastCursorRef.current = null;
    setCropHoverTarget(null);
    setCursor(null);
    hideWandPreview();
  }, [brushCursorRef, hideWandPreview, lastCursorRef, setCropHoverTarget, setCursor]);

  const updateCropPreviewRect = useCallback((rect: RectShape) => {
    if (!document) return;
    const nextRect = clampSizedRectWithinBounds(
      {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        w: Math.round(rect.w),
        h: Math.round(rect.h),
      },
      { width: document.width, height: document.height },
    );
    setInteraction((current) => current?.type === 'crop'
      ? { ...current, current: rectCenter(nextRect), rect: nextRect, drag: undefined }
      : current);
  }, [document, setInteraction]);

  return {
    cancelActiveTransform,
    clearPointerCursor,
    commitActiveTransform,
    commitCrop,
    cursorClass,
    endPointer,
    onCanvasContextMenu,
    onCanvasDoubleClick,
    onPointerDown,
    onPointerMove,
    onWheel,
    updateCropPreviewRect,
  };
}
