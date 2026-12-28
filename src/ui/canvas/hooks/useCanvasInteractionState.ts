/**
 * The canvas gesture surface's ref belt and React state, as a leaf module
 * (SHAPE2 lane B, ADR 0068 §4.4). Every ref and every state pair is declared
 * here and handed to the coordinator through one object, so the declaration
 * order that the gesture transaction depends on lives in one readable place.
 * `useCanvasInteraction.ts` re-exports this hook and its type under the names
 * `CanvasView.tsx` has always imported.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';

import type { GuideSnapMark } from '@/lib/shell/guideSnap';
import { setCropDrawHorizonActive } from '@/tools/cropSession';
import type { Document as EditorDocument } from '@/model/Document';
import type { CursorPosition } from '@/model/EditorValueTypes';
import type { Selection } from '@/model/Selection';
import type { QuickMaskStrokeSession } from '@/tools/paint/quickMaskStroke';
import {
  clampRectToDocument,
  type LocalPoint,
  type CropHoverTarget,
} from '@/ui/canvas/geometry/rectTransform';
import type { BrushRingState } from '@/ui/canvas/overlay/brushRingShapes';

import type {
  CanvasInteraction,
  CloneSession,
  HealSession,
  ConvolveSession,
  GuideDragSession,
  LayerPickerState,
  LiquifySession,
  MoveSession,
  PanState,
  PinchGesture,
  SelectionMoveSession,
  SmudgeSession,
  RulerHover,
  StrokeSession,
} from './interactionTypes';

export interface CanvasInteractionState {
  readonly interaction: CanvasInteraction;
  readonly setInteraction: Dispatch<SetStateAction<CanvasInteraction>>;
  readonly guideDraft: GuideDragSession | null;
  readonly setGuideDraft: Dispatch<SetStateAction<GuideDragSession | null>>;
  readonly rulerHover: RulerHover | null;
  readonly setRulerHover: Dispatch<SetStateAction<RulerHover | null>>;
  readonly selectedGuideId: string | null;
  readonly setSelectedGuideId: Dispatch<SetStateAction<string | null>>;
  readonly isPanning: boolean;
  readonly setIsPanning: Dispatch<SetStateAction<boolean>>;
  readonly spacePanning: boolean;
  readonly setSpacePanning: Dispatch<SetStateAction<boolean>>;
  readonly cropHoverTarget: CropHoverTarget | null;
  readonly setCropHoverTarget: Dispatch<SetStateAction<CropHoverTarget | null>>;
  /** Cursor class for the Free Transform handle under an idle pointer; null before the first move. */
  readonly transformHoverCursor: string | null;
  readonly setTransformHoverCursor: Dispatch<SetStateAction<string | null>>;
  readonly layerPicker: LayerPickerState | null;
  readonly setLayerPicker: Dispatch<SetStateAction<LayerPickerState | null>>;
  readonly interactionRef: MutableRefObject<CanvasInteraction>;
  readonly panRef: MutableRefObject<PanState | null>;
  readonly pinchRef: MutableRefObject<PinchGesture | null>;
  readonly touchPointersRef: MutableRefObject<Map<number, LocalPoint>>;
  readonly touchGesturePointerIdsRef: MutableRefObject<Set<number>>;
  readonly strokeRef: MutableRefObject<StrokeSession | null>;
  readonly quickMaskStrokeRef: MutableRefObject<QuickMaskStrokeSession | null>;
  readonly healStrokeRef: MutableRefObject<HealSession | null>;
  readonly cloneRef: MutableRefObject<CloneSession | null>;
  readonly convolveRef: MutableRefObject<ConvolveSession | null>;
  readonly smudgeRef: MutableRefObject<SmudgeSession | null>;
  readonly liquifyRef: MutableRefObject<LiquifySession | null>;
  readonly cloneAlignedOffsetRef: MutableRefObject<LocalPoint | null>;
  readonly moveRef: MutableRefObject<MoveSession | null>;
  /** The layer or group a Move press here would pick up; the overlay outlines it. */
  readonly moveHoverRef: MutableRefObject<string | null>;
  /**
   * The newest move/transform drag preview the store has not been given yet.
   * The render loop draws `preview` while the store still holds `before`, so
   * the layer follows the pointer every frame without re-rendering every
   * document subscriber per frame.
   */
  readonly dragPreviewDocumentRef: MutableRefObject<Readonly<{ before: EditorDocument; preview: EditorDocument }> | null>;
  /** Read each overlay frame: the marching ants draw shifted by its delta while it is live. */
  readonly selectionMoveRef: MutableRefObject<SelectionMoveSession | null>;
  readonly guideDragRef: MutableRefObject<GuideDragSession | null>;
  /** Read each overlay frame while a layer or guide drag is live; replaced, never mutated. */
  readonly guideSnapMarksRef: MutableRefObject<readonly GuideSnapMark[] | null>;
  readonly commitCropRef: MutableRefObject<((rect: Parameters<typeof clampRectToDocument>[0]) => void) | null>;
  readonly brushCursorRef: MutableRefObject<LocalPoint | null>;
  /** True while a press with the active tool would be refused; the overlay then draws no brush ring. */
  readonly pressBlockedRef: MutableRefObject<boolean>;
  /** True while the pointer is panning or picking a color, when a ring would promise a stroke. */
  readonly brushRingHiddenRef: MutableRefObject<boolean>;
  /** The brush's live extras: a resize drag's preview, or how far a smoothed stroke has got. */
  readonly brushRingStateRef: MutableRefObject<BrushRingState | null>;
  /** Alt as the canvas last saw it; the Liquify ring shows the reversed mode while it is held. */
  readonly altHeldRef: MutableRefObject<boolean>;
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
  const healStrokeRef = useRef<HealSession | null>(null);
  const cloneRef = useRef<CloneSession | null>(null);
  const convolveRef = useRef<ConvolveSession | null>(null);
  const smudgeRef = useRef<SmudgeSession | null>(null);
  const liquifyRef = useRef<LiquifySession | null>(null);
  const cloneAlignedOffsetRef = useRef<LocalPoint | null>(null);
  const moveRef = useRef<MoveSession | null>(null);
  const moveHoverRef = useRef<string | null>(null);
  const selectionMoveRef = useRef<SelectionMoveSession | null>(null);
  const dragPreviewDocumentRef = useRef<Readonly<{ before: EditorDocument; preview: EditorDocument }> | null>(null);
  const guideDragRef = useRef<GuideDragSession | null>(null);
  const guideSnapMarksRef = useRef<readonly GuideSnapMark[] | null>(null);
  const commitCropRef = useRef<((rect: Parameters<typeof clampRectToDocument>[0]) => void) | null>(null);
  const brushCursorRef = useRef<LocalPoint | null>(null);
  const pressBlockedRef = useRef(false);
  const brushRingHiddenRef = useRef(false);
  const brushRingStateRef = useRef<BrushRingState | null>(null);
  const altHeldRef = useRef(false);
  const lastCursorRef = useRef<CursorPosition | null>(null);
  const spacePressedRef = useRef(false);
  const [interaction, setRawInteraction] = useState<CanvasInteraction>(null);
  const setInteraction: Dispatch<SetStateAction<CanvasInteraction>> = useCallback((next) => {
    if (typeof next !== 'function') {
      setCropDrawHorizonActive(next?.type === 'crop' && !next.applying && Boolean(next.drawHorizon));
      setRawInteraction(next);
      return;
    }
    setRawInteraction((current) => {
      const resolved = next(current);
      setCropDrawHorizonActive(resolved?.type === 'crop' && !resolved.applying && Boolean(resolved.drawHorizon));
      return resolved;
    });
  }, []);
  useEffect(() => () => { setCropDrawHorizonActive(false); }, []);
  const [guideDraft, setGuideDraft] = useState<GuideDragSession | null>(null);
  const [rulerHover, setRulerHover] = useState<RulerHover | null>(null);
  const [selectedGuideId, setSelectedGuideId] = useState<string | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [spacePanning, setSpacePanning] = useState(false);
  const [cropHoverTarget, setCropHoverTarget] = useState<CropHoverTarget | null>(null);
  const [transformHoverCursor, setTransformHoverCursor] = useState<string | null>(null);
  const [layerPicker, setLayerPicker] = useState<LayerPickerState | null>(null);
  const [wandPreviewSelection, setWandPreviewSelection] = useState<Selection | null>(null);
  interactionRef.current = interaction?.type === 'crop' && interaction.applying ? null : interaction;

  return {
    brushCursorRef,
    pressBlockedRef,
    brushRingHiddenRef,
    brushRingStateRef,
    altHeldRef,
    cloneAlignedOffsetRef,
    healStrokeRef,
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
    transformHoverCursor,
    setTransformHoverCursor,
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
