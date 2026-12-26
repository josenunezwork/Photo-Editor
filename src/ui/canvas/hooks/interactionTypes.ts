import type { ReadableText } from '@/lib/text/readableText';
import type { LayerCarry } from '@/ui/canvas/layerCarry';
import type { LayerSetTarget } from '@/lib/layer/layerSetTransform';
import type { Compositor } from '@/engine/Compositor';
import type { Command } from '@/state/history';
import type { LayerResourceBridge } from '@/state/editorStore';
import type { ToolOptionsState, Viewport } from '@/model/EditorValueTypes';
import type { DrawableTarget } from '@/ui/canvas/pixelOps/coverage';
import type { ToastAction } from '@/ui/canvas/CanvasActionsContext';
import type { HealStrokeDabs, HealStrokeSpacing, HealStrokeTiles } from '@/ui/canvas/pixelOps/healStroke';
import type { HealScratchStroke } from '@/ui/canvas/pixelOps/healScratchStroke';
import type { HealStrokePixels } from '@/ui/canvas/pixelOps/healStrokePixels';
import type { CloneSourceTileCache } from '@/ui/canvas/pixelOps/cloneSourceTileCache';
import type { Layer, TextContent } from '@/model/Layer';
import type { TextInputSelection } from '@/lib/text/textInputSplice';
import type { TextSplice } from '@/lib/text/textSplice';
import type { Document as EditorDocument } from '@/model/Document';
import type { GuideSnapTarget } from '@/lib/shell/guideSnap';
import type { GuideOrientation } from '@/model/Guide';
import type { ContentBox } from '@/lib/layer/layerContentBounds';
import type { SnapGap, SnapLine } from '@/lib/layer/layerSnapLines';
import type { PointShape, RectShape, Selection, SelectionBounds } from '@/model/Selection';
import type { VectorContent } from '@/model/VectorContent';
import type { PenContinuation } from '@/lib/vector/penOnPath';
import type { VectorAnchorRef, VectorHandleKind } from '@/lib/vector/vectorPathEdit';
import type { BrushSample, BrushStroke, StrokeCoverageStore } from '@/tools/paint/brush';
import type { ConvolveKernel, ConvolveMode } from '@/tools/paint/convolve';
import type { StrokeSmoother } from '@/tools/paint/strokeSmoothing';
import type { RadialSymmetryOptions, SymmetryMode } from '@/tools/paint/symmetry';
import type { LiquifyField } from '@/tools/paint/liquify';
import type { SmudgeStroke } from '@/tools/paint/smudge';
import type { PixelBuffer, PixelBuffer as ExportPixelBuffer } from '@/lib/export/exportFormats';
import type { CanvasContextPoint } from '@/ui/canvas/canvasContextMenu';

import type { LocalPoint, RectDragKind, TransformCorners } from '@/ui/canvas/geometry/rectTransform';
import type { PanSample } from './panCoast';
import type { StrokeAxisLock } from '@/ui/canvas/hooks/gestureGeometry';
import type { WandPreviewRequest } from '@/tools/select/wandPreviewScheduler';
import type { LivewireLinkField, LivewireRegion } from '@/tools/select/livewire';

/** Session state is owned by the interaction hooks, not the CanvasView shell. */
export interface PanState {
  pointerId: number;
  startX: number;
  startY: number;
  panX: number;
  panY: number;
  lastX: number;
  lastY: number;
  /** The last moments of the drag: how fast the hand was going when it let go. */
  trail: PanSample[];
  /** The view this drag last wrote. Any other view means something else moved the camera mid-drag. */
  written: Viewport;
}

export interface PinchGesture {
  anchor: LocalPoint;
  pointerIds: [number, number];
  startDistance: number;
  startZoom: number;
}

export interface StrokeSession {
  /** A straight segment admits its endpoint on press and ignores later movement. */
  straightSegment?: boolean;
  /** Shift held during the drag: the straight line the stroke is kept on. */
  axisLock?: StrokeAxisLock | null;
  /** The coverage this Shift-click line builds on; after it is drawn, the two together. */
  joined?: StrokeCoverageStore;
  /** Painting over this stroke's end again would show: see-through paint, or a tool that shifts tones. */
  seeThrough?: boolean;
  /** Mouse/pen paint participates in endpoint ownership; touch stays native. */
  straightPaintPointer?: boolean;
  pointerId: number;
  layerId: string;
  targetKind: 'layer' | 'mask';
  width: number;
  height: number;
  backupId: string;
  stroke: BrushStroke;
  symmetryMode: SymmetryMode;
  radialSymmetry: RadialSymmetryOptions;
  mirrorStrokes: BrushStroke[];
  smoother: StrokeSmoother;
  lastRaw: BrushSample;
  gpuStrokeKey?: string | null;
  pendingFrameFlush?: boolean;
  /** Alt was held at the press: Dodge burns and Sponge flips for this stroke. */
  invertMode?: boolean;
}

export interface HealSession {
  axisLock?: StrokeAxisLock | null;
  pointerId: number;
  layerId: string;
  document: EditorDocument;
  target: DrawableTarget;
  bridge: LayerResourceBridge;
  spacing: HealStrokeSpacing;
  dabs: HealStrokeDabs;
  tiles: HealStrokeTiles;
  /** Layer pixels read so far in this gesture, kept in step with every checked dab upload. */
  pixels: HealStrokePixels;
  /** Document-composite pixels cached for `Sample: Merged` so consecutive dabs reuse composite tiles. */
  mergedPixels?: HealStrokePixels;
  /** What an automatic stroke on this layer keeps so that a scratch can be healed again as one piece. */
  scratch?: HealScratchStroke;
  /** Sampled healing: picked source minus pressed point, Fixed or Aligned, in document pixels. */
  sourceOffset: LocalPoint | null;
  /** Newest point the stroke was given, in document pixels: where a Shift-click line starts next. */
  endpoint: LocalPoint;
  /** A Shift-click line takes both ends on press and ignores later movement. */
  straightSegment?: boolean;
  options: ToolOptionsState;
  /** `offLayer`: the brush only lay beside the layer, which needs no word when the rest of the stroke healed. */
  refusal?: { message: string; action?: ToastAction; offLayer?: boolean };
  retirePending?: () => void;
  cancel: () => void;
}

export interface CloneSession {
  axisLock?: StrokeAxisLock | null;
  pointerId: number;
  layerId: string;
  /** `history` is the History Brush: it reads this layer's own earlier pixels, at the place it paints. */
  mode: 'clone' | 'heal' | 'history';
  /** A Shift-click line takes both ends on press and ignores later movement. */
  straightSegment?: boolean;
  width: number;
  height: number;
  backupId: string;
  stroke: BrushStroke;
  sourceSnapshot?: ReturnType<Compositor['createRasterStrokeSource']>;
  /** Tile cache over `sourceSnapshot`, created by the first scoped CPU frame and dropped with the session. */
  sourceTileCache?: CloneSourceTileCache;
  /**
   * Set where the earlier pixels are see-through: the pixels `from` under the stroke fade into them, alpha included.
   * Such a frame writes finished pixels, as Blur does; see {@link ConvolveSession.writtenTiles}.
   */
  fade?: { readonly from: CloneSourceTileCache; readonly writtenTiles: Set<number> };
  sourcePixels: PixelBuffer;
  destPixels: PixelBuffer | null;
  /**
   * The pixels the last frame uploaded: rect-packed for the scoped path, whole
   * drawable for the fallback and for Heal's membrane solve. Pending-only CPU
   * frames replace this with the newest rect each frame, so {@link hasVisiblePaint}
   * tracks whether any earlier frame already painted visible pixels.
   */
  outputPixels: Uint8Array;
  /**
   * Backing store reused across the gesture's scoped frames, so a stroke costs
   * one rect-sized allocation instead of a fresh whole-drawable one (64 MiB on
   * a 4096² layer) per pointer sample. Grown, never shrunk, and zeroed on each
   * reuse — the pending dirty rect's origin and stride move with it.
   */
  frameBuffer?: Uint8Array;
  /** Reusable coverage scratch buffer for `readStrokeCoverageRegion` across scoped frames; grown, never shrunk. */
  coverageBuffer?: Float32Array;
  sampleOffset: LocalPoint;
  sampleSpace: 'document' | 'layer';
  layerGeometry: Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize' | 'quad'>;
  smoother: StrokeSmoother;
  lastRaw: BrushSample;
  gpuClone?: {
    strokeKey: string;
    sampleMerged: boolean;
    flushedOnce: boolean;
    pendingFrameFlush: boolean;
    dirtyRef: { current: boolean };
    scheduleFrameFlush?: (flush: () => void) => void;
    presentNow?: () => void;
    pendingAsyncCommitRef?: { current: { settleSync: () => void; cancel: () => void } | null };
    isActive: () => boolean;
  } | null;
  /** Display-frame coalescing for CPU Clone frames, matching Blur/Sharpen and Smudge. */
  frameFlush?: RasterFrameFlush | null;
  /**
   * Sticky flag set once any flushed frame produced visible alpha, so an empty
   * trailing move (sampling outside source bounds or outside the selection)
   * cannot discard an earlier painted stroke on release.
   */
  hasVisiblePaint?: boolean;
  /** Set when GPU clone retires mid-gesture so the first CPU takeover repaints cumulative coverage once. */
  needsCumulativeFlush?: boolean;
  /** Opacity applied by the last scoped CPU frame; a mid-gesture change triggers one cumulative repaint. */
  lastAppliedOpacity?: number;
  /** See {@link ConvolveSession.wholeDrawableRewrite}. */
  wholeDrawableRewrite?: boolean;
}

/**
 * Display-frame coalescing for a CPU raster gesture (Clone, Blur/Sharpen, Smudge):
 * the first frame uploads at once, later samples queue one flush for the next
 * display frame, and release settles it synchronously.
 */
export interface RasterFrameFlush {
  flushedOnce: boolean;
  pendingFrameFlush: boolean;
  dirtyRef: { current: boolean };
  scheduleFrameFlush?: (flush: () => void) => void;
  presentNow?: () => void;
  pendingAsyncCommitRef?: { current: { settleSync: () => void; cancel: () => void } | null };
  isActive: () => boolean;
}

export interface ConvolveSession {
  axisLock?: StrokeAxisLock | null;
  pointerId: number;
  layerId: string;
  /** A Shift-click line takes both ends on press and ignores later movement. */
  straightSegment?: boolean;
  width: number;
  height: number;
  backupId: string;
  stroke: BrushStroke;
  /**
   * Fixed at press: frames convolve only the pixels whose coverage changed, so a
   * mode or kernel read per frame would leave one stroke in two styles.
   */
  mode: ConvolveMode;
  kernel: ConvolveKernel;
  /**
   * Stroke-start pixels read from the backup on demand, so a press never reads
   * the whole photo back. Absent when the compositor cannot provide one; then
   * `sourcePixels` holds a whole-layer readback instead of an empty buffer.
   */
  sourceSnapshot?: ReturnType<Compositor['createRasterStrokeSource']>;
  /** Tile cache over `sourceSnapshot`, created by the first frame and dropped with the session. */
  sourceTileCache?: CloneSourceTileCache;
  sourcePixels: PixelBuffer;
  /** Rect-packed output and coverage reused across frames; grown, never shrunk. */
  frameBuffer?: Uint8Array;
  coverageBuffer?: Float32Array;
  /**
   * Keys of the history tiles (`RASTER_HISTORY_TILE_SIZE` grid, row-major) the
   * frames wrote. Frames upload only the pixels whose coverage changed, so
   * these tiles, not every tile under the stroke's bounding box, hold all of
   * the gesture's changes.
   */
  writtenTiles: Set<number>;
  smoother: StrokeSmoother;
  lastRaw: BrushSample;
  frameFlush?: RasterFrameFlush | null;
  /**
   * True once any frame of this gesture had to rewrite the whole drawable from
   * its 8-bit buffer because the region seam was unavailable. Out-of-stroke
   * texels are requantised in that case, so history must retain the full-layer
   * snapshot pair rather than a stroke-scoped tile diff.
   */
  wholeDrawableRewrite?: boolean;
}

export interface SmudgeSession {
  axisLock?: StrokeAxisLock | null;
  pointerId: number;
  layerId: string;
  /** A Shift-click line takes both ends on press and ignores later movement. */
  straightSegment?: boolean;
  width: number;
  height: number;
  backupId: string;
  stroke: SmudgeStroke;
  sourceSnapshot?: ReturnType<Compositor['createRasterStrokeSource']>;
  smoother: StrokeSmoother;
  lastRaw: BrushSample;
  frameFlush?: RasterFrameFlush | null;
  /** See {@link ConvolveSession.wholeDrawableRewrite}. */
  wholeDrawableRewrite?: boolean;
}

export interface LiquifySession {
  pointerId: number;
  layerId: string;
  width: number;
  height: number;
  backupId: string;
  field: LiquifyField;
  gridScale: number;
  /** Where the last dab of the drag went; `holdPoint` is where the pointer is now. */
  lastLayerPoint: LocalPoint;
  holdPoint: LocalPoint;
  /** Source pixels per document pixel, so the warp covers the brush ring on a resized layer. */
  brushScale: number;
  /** Selection value of a grid cell; absent when nothing is selected. */
  selectionWeight?: (gx: number, gy: number) => number;
  /** Alt was held at the press: this stroke runs the opposite mode. */
  invertMode: boolean;
}

export interface MoveSession {
  pointerId: number;
  before: EditorDocument;
  layerId: string;
  start: LocalPoint;
  offset: LocalPoint;
  offsets: Record<string, LocalPoint>;
  /** Pressed with Option: the layers stay and copies of them travel. */
  readonly copies?: boolean;
  /** Pressed with Command or Control, which then says nothing about snapping. */
  readonly commandPressed?: boolean;
  /** The press found the photo under everything unpicked: a click picks it, a drag leaves it where it is. */
  readonly staysPut?: boolean;
  /** The copies on show while the drag lasts; the release makes its own. */
  copy?: MoveCopy;
  /** What the drag can line up with, read once at its first move. */
  snapLines?: readonly SnapLine[];
  /** The boxes it can be spaced evenly with, read at the same time. */
  snapBoxes?: readonly ContentBox[];
  /** The moved layers' outlines where the press found them. */
  outlines?: readonly (readonly LocalPoint[])[];
  /** Absent until the pointer has really travelled. Replaced, never mutated: the overlay repaints on its identity. */
  marks?: MoveMarks;
  /** Whether the selection's outline goes along, read once at the first move. */
  carriesSelection?: boolean;
  /** The frame the dragged photo was picked up in; null when none was. Read once at the first move. */
  frameHeld?: Layer | null;
  /** Another frame under the pointer: a release there exchanges the two photos. */
  swapFrameId?: string | null;
  /** Set while the pointer is over another photo, which would then get a copy. */
  carry?: LayerCarry;
}

/** The photo with copies of the dragged layers in it, still where their layers are. */
export interface MoveCopy {
  readonly document: EditorDocument;
  readonly copyIds: ReadonlyMap<string, string>;
}

/** What the overlay draws for a Move drag in flight. */
export interface MoveMarks {
  readonly delta: LocalPoint;
  readonly outlines: readonly (readonly LocalPoint[])[];
  readonly lines: readonly SnapLine[];
  readonly gaps: readonly SnapGap[];
  readonly text: string;
  readonly pointer: LocalPoint;
}

export interface LayerPickerState {
  x: number;
  y: number;
  layerIds: string[];
  /** Set by a right-click on the photo, which adds the photo's own rows; absent when Ask asks for the layers alone. */
  point?: CanvasContextPoint;
}

export interface InlineTextEditState {
  newLayer?: Layer;
  creationCommand?: Command;
  /** The step that added the shape these words are on, when they opened with it: Undo with nothing typed takes that back. */
  placedBy?: Command;
  bounds: SelectionBounds;
  baseContent: string;
  baseRevision: number;
  /** The layer's own text when the edit opened, by identity; none for text not placed yet. */
  baseText?: TextContent;
  currentText: TextContent;
  /** The shadow or ground that keeps the words readable, as chosen so far. */
  readable?: ReadableText | null;
  documentId: string;
  expectedDocument: EditorDocument;
  draft: string;
  layerId: string;
  original: string;
  /** The caret of the step Undo or Redo last landed on; a new object asks the input to apply it. */
  restoreSelection?: TextInputSelection;
  splices: readonly TextSplice[];
  /** Read once, when the native input mounts. Without it all the text starts selected, ready to be typed over. */
  initialSelection?: TextInputSelection;
  /** The Text tool press that opened this edit: the caret goes where it landed. */
  openedAt?: InlineTextPress;
}

export type InlineTextPress = Pick<PointerEvent, 'clientX' | 'clientY' | 'pointerType' | 'timeStamp'>;

export interface GuideDragSession {
  guideId: string | null;
  orientation: GuideOrientation;
  pointerId: number;
  point: LocalPoint;
  position: number;
  /** The guide's position less the pressed coordinate, so a guide caught 4 px off its line does not jump. */
  grab: number;
  /** The pressed coordinate on the guide's own axis. */
  origin: number;
  /** False until the pointer has really travelled: a click or double-click leaves the guide where it is. */
  moved: boolean;
  /** Releasing here adds nothing, or deletes the guide: past the photo's edge, or back on the ruler. */
  discard: boolean;
  targets: readonly GuideSnapTarget[];
  snap: GuideSnapTarget | null;
}

/** An idle pointer over a ruler, with the point where it came in. */
export interface RulerHover {
  readonly orientation: GuideOrientation;
  readonly point: LocalPoint;
}

/** A selection-tool drag that carries the existing selection outline; pixels never move. */
export interface SelectionMoveSession {
  pointerId: number;
  /** The document the press saw; a different live document abandons the move. */
  document: EditorDocument;
  selection: Selection;
  start: LocalPoint;
  /** Whole document px, already clamped so the outline stays inside the photo. */
  delta: LocalPoint;
}

export interface RectDragSession {
  pointerId: number;
  kind: RectDragKind;
  start: LocalPoint;
  baseRect: RectShape;
  /**
   * Crop only: the box as it was before the press. It can be larger than `baseRect`, which is already fitted to the
   * straighten angle; a click or an Escape puts this one back so returning to 0° still restores the full box.
   */
  priorRect?: RectShape;
}

export interface RectInteraction {
  type: 'marquee' | 'crop';
  angle?: number;
  constrain?: boolean;
  drawHorizon?: boolean;
  /**
   * baseAngle is the straighten angle before this line, which Escape puts back. `proposed` is what the release will set:
   * the photo keeps still until then, or the edge being traced would turn away from the pointer. Unset while too short.
   */
  horizon?: { start: LocalPoint; current: LocalPoint; pointerId: number; baseAngle: number; proposed?: number };
  /** The straighten slider is held, which shows the fine grid. */
  turning?: boolean;
  /** A drag beside the crop box that turns the photo; Escape puts baseAngle back. */
  turn?: { pointerId: number; start: LocalPoint; baseAngle: number };
  start: LocalPoint;
  current: LocalPoint;
  rect: RectShape;
  drag?: RectDragSession;
  /**
   * Apply was pressed: only the painted frame is left, over `source`, until the photo cropped to `rect` replaces it.
   * `interactionRef` reads null meanwhile, because the geometry executor refuses while an interaction is live.
   */
  applying?: { readonly source: EditorDocument; readonly rect: RectShape };
}

export interface TransformInteraction {
  type: 'transform';
  mode: 'rotate' | 'corner' | 'edge' | 'quad-move' | 'shape-grip';
  /** The corner or side goes where the pointer goes, instead of scaling the layer. */
  distort?: boolean;
  /** With `distort`: the corner at the other end of that side goes the opposite way, no keys held. */
  perspective?: boolean;
  lockAspect?: boolean;
  layerId: string;
  before: EditorDocument;
  start: LocalPoint;
  current: LocalPoint;
  startRotation: number;
  rotation: number;
  /** The artwork's corners, or a set's shared frame, when the press landed (ADR 0012). */
  startCorners: TransformCorners;
  /** The live corners, previewed and then committed. */
  corners: TransformCorners;
  /** Which corner or edge the drag grabbed. */
  handleIndex: number;
  /**
   * The press in client pixels, kept until the pointer travels past click jitter. While it is set the press is still
   * a click and nothing has been previewed, so releasing or pressing Enter changes nothing.
   */
  pendingPressClient?: LocalPoint;
  /** What the overlay adds during the drag: the lines and equal spaces it holds, and the readout by the pointer. */
  marks?: { readonly lines: readonly SnapLine[]; readonly gaps: readonly SnapGap[]; readonly text: string };
  /** A group or several selected layers: `startCorners` is their shared frame, and every member follows it. */
  set?: { readonly target: LayerSetTarget; readonly memberIds: readonly string[] };
  /** A ready-shape handle drag in the Shape tool: previews on the overlay at 60 fps and commits once on release. */
  shapeGrip?: {
    readonly ref: VectorAnchorRef;
    readonly startContent: VectorContent;
    readonly previewContent: VectorContent;
    readonly key?: string;
    readonly values?: readonly number[];
  };
}

/*
 * `ring-assist` is CR7 Cut 2's Circle It ring. It reuses the freehand pointer
 * lifecycle exactly — down starts, move appends, up ends the gesture — and
 * differs in one load-bearing way: pointer-up STAGES the ring for review and
 * changes neither `document.selection` nor History. Acceptance is a separate
 * labelled press (cr7 § 3.4 "Pointer-up only stages").
 */
interface LassoInteraction {
  type: 'lasso';
  mode: 'freehand' | 'polygon' | 'ring-assist';
  points: PointShape[];
  preview?: PointShape;
}

/**
 * Magnetic lasso (Intelligent Scissors). `segments[i]` is the committed
 * least-cost boundary from `anchors[i]` to `anchors[i + 1]`, so removing the
 * last anchor is a pop of both arrays. `livePath` is the presentation-only
 * preview from the last anchor to the cursor — it becomes a segment only when
 * an anchor lands, and `document.selection` is untouched until the boundary
 * closes.
 */
export interface MagneticLassoInteraction {
  type: 'magneticLasso';
  anchors: PointShape[];
  segments: PointShape[][];
  livePath: PointShape[];
  /** True while the live path is the straight-line fallback for an over-budget region. */
  livePathFallback: boolean;
  cursor: PointShape | null;
}

interface GradientInteraction {
  type: 'gradient';
  pointerId: number;
  pressClient: LocalPoint;
  start: LocalPoint;
  current: LocalPoint;
  expectedDocument: EditorDocument;
  layerId: string;
  targetKind: 'layer' | 'mask';
}

/**
 * One Shape-tool drag. Geometry is document-space (a fresh vector layer is
 * document-sized with an identity transform), so
 * `rect` is both the on-screen preview and the committed shape box. It comes
 * from `shapeDragRect`: normalized for closed kinds, signed for a line so the
 * line runs from the press point to the pointer.
 */
export interface ShapeInteraction {
  type: 'shape';
  pointerId: number;
  start: LocalPoint;
  current: LocalPoint;
  rect: RectShape;
  /** What the box can land on, read at the press. */
  snapLines: readonly SnapLine[];
}

/**
 * One in-progress Pen path. Anchors are document-space during the gesture and
 * become layer-local at commit (identity transform on the new layer). Handles are
 * absolute control points, matching `VectorAnchor`. `drag` is live only while the
 * pointer is still down on the anchor just placed — that is what turns a corner
 * anchor into a smooth one with symmetric handles.
 */
export interface PenDraftAnchor {
  x: number;
  y: number;
  hIn?: PointShape | null;
  hOut?: PointShape | null;
}

export interface PenInteraction {
  type: 'pen';
  anchors: PenDraftAnchor[];
  /** The drawn path this draft goes on with; without it the draft becomes a layer of its own. */
  continues?: PenContinuation;
  /** Set when the user clicked back onto the first anchor; the commit closes the subpath. */
  closed: boolean;
  cursor: PointShape | null;
  drag?: {
    pointerId: number;
    anchorIndex: number;
  };
}

/**
 * One Direct Selection (A) drag over committed vector geometry (IMP33).
 *
 * `startContent` is the pristine pre-drag sidecar; **every frame derives
 * `previewContent` from it**, never from the previous frame — frame-to-frame
 * accumulation drifts and makes the result depend on pointer sample rate.
 * `grabOffset` (layer-local source px) is the fixed offset from the mapped
 * pointer to the grabbed point, captured at pointer-down: mapping the CURRENT
 * pointer with a fixed offset is what keeps one un-invertible quad frame
 * (an explicit null projection) from ever entering the geometry.
 * `currentDocument` is the live pointer in document space, carried so
 * CanvasView can draw the drag without touching the committed document; the
 * commit happens only on pointer-up, through `updateVectorContent`.
 */
export interface VectorEditInteraction {
  readonly type: 'vectorEdit';
  readonly pointerId: number;
  readonly layerId: string;
  readonly ref: VectorAnchorRef;
  /** `radius` is a corner grip of a drawn rectangle; its `ref` names the corner, not an anchor. */
  readonly kind: VectorHandleKind | 'radius';
  readonly startContent: VectorContent;
  readonly grabOffset: PointShape;
  /** Latched once Alt is observed mid-drag: the handle stays independent for the rest of the gesture. */
  readonly breakTangent: boolean;
  readonly currentDocument: PointShape;
  readonly previewContent: VectorContent;
}

export type CanvasInteraction =
  | RectInteraction
  | TransformInteraction
  | LassoInteraction
  | MagneticLassoInteraction
  | GradientInteraction
  /** `press` is the unsnapped point: a click with no drag puts its text exactly there. */
  | { type: 'text-placement'; pointerId: number; press: LocalPoint; start: LocalPoint; current: LocalPoint; rect: RectShape; snapLines: readonly SnapLine[] }
  | ShapeInteraction
  | PenInteraction
  | VectorEditInteraction
  | null;

export type CanvasWandPreviewRequest = WandPreviewRequest;

export interface CachedWandPreview {
  readonly dedupePoint: LocalPoint;
  readonly exact: boolean;
  readonly key: string;
  readonly selection: Selection;
  readonly sourceKey: string;
}

/**
 * One magnetic-lasso gesture's cached pixel source and livewire wavefront.
 * The pixels are read once per gesture (not per anchor), and the wavefront is
 * rebuilt only when a new anchor lands or the cursor leaves the solved region
 * — see GIMP_ALGORITHMS.md §5.9.4.
 */
export interface MagneticLivewireSession {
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

export interface MagneticPathRequest extends WandPreviewRequest {
  /** Anchor the live path is traced from; part of the scheduler dedupe key. */
  readonly anchor: LocalPoint;
  /** The pointer is following an edge, so the settled part of the path takes anchors by itself. */
  readonly dropsAnchors: boolean;
}

export interface MagneticPathResult {
  readonly cursor: LocalPoint;
  readonly fallback: boolean;
  readonly path: PointShape[];
}

export interface BrushFlushState {
  readonly fingerprint: string;
  readonly document: EditorDocument | null;
  readonly bridge: LayerResourceBridge | null;
}
