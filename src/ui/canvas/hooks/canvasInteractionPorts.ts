import type { DocumentCommitWitness } from '@/state/editorStore';
import type { Command } from '@/state/history';
import type { MouseEvent as ReactMouseEvent, MutableRefObject, PointerEvent } from 'react';
import type { Compositor } from '@/engine/Compositor';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import type { Viewport } from '@/model/EditorValueTypes';
import type { Document as EditorDocument } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { PointShape, Selection, RectShape } from '@/model/Selection';
import type { SelectionSourceCache } from '@/tools/select/selectionSourceCache';
import type { WandSelectWorkerHost } from '@/tools/select/wandSelectWorkerHost';
import type { OpenImageFileOptions } from '@/ui/canvas/CanvasActionsContext';
import type { CropPreviewCompletion } from '@/ui/canvas/overlay/CropActionStrip';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import type { CanvasInteractionState } from './useCanvasInteractionState';
import type { DocumentIOActions } from './documentIoContracts';
import type { ZoomRegionGesturePort } from './useZoomRegionGesture';
import type { StraightPaintGesturePort } from './useStraightPaintGesture';
import type { GradientLine } from '@/tools/paint/gradient';
import type { GradientEditControls } from './useGradientEdit';
import type { ToolPressBlock } from './toolPressBlock';
import type { CanvasInteraction, InlineTextEditState, InlineTextPress, TransformInteraction } from './interactionTypes';
import type { EditorState } from './gesturePolicies';

export interface CanvasInteractionPorts {
  readonly askSpotPointActive?: () => boolean;
  readonly markAskSpot?: (point: LocalPoint) => boolean;
  readonly askTakesStroke?: () => boolean;
  readonly drawAskStroke?: (host: Element, points: readonly LocalPoint[]) => void;
  readonly endAskStroke?: (points: readonly LocalPoint[] | null) => void;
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
  /** Where several pasted files go. */
  readonly handleCanvasDrop?: DocumentIOActions['handleCanvasDrop'];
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
  readonly executeManualDocumentGeometry: (operation: DocumentGeometryOperation) => void | Promise<DocumentCommitWitness | undefined>;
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

export function inlineTextSettlementRequiresRetry(settlement: InlineTextEditSettlement): boolean {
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

/** Follows a press for Ask that is a click until it has left its start by 6 px of the screen. Whether it is a drag by now. */
export function followAskSpotPress(press: { readonly start: LocalPoint; dragged: boolean; readonly trail: LocalPoint[] }, onScreen: LocalPoint, onPhoto: LocalPoint): boolean {
  if (Math.hypot(onScreen.x - press.start.x, onScreen.y - press.start.y) > 6) press.dragged = true;
  press.trail.push(onPhoto);
  return press.dragged;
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

export type LassoTraceMode = 'polygon' | 'magneticLasso';

export interface CanvasInteractionResult {
  readonly cancelPaintGesture: (pointerId?: number) => boolean;
  readonly cursorClass: string;
  readonly onCanvasClick: (event: ReactMouseEvent<HTMLElement>) => void;
  readonly onCanvasContextMenu: (event: ReactMouseEvent<HTMLElement>) => void;
  readonly onCanvasDoubleClick: (event: ReactMouseEvent<HTMLElement>) => void;
  readonly onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  readonly endPointer: (event: PointerEvent<HTMLElement>) => void;
  /** Closes an open lasso trace into its selection, or drops one too short to enclose anything. */
  readonly closeOpenLassoTrace: () => void;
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
  readonly commitCrop: (rect: RectShape, options?: { angle?: number; tip?: number; constrain?: boolean }) => void;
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
