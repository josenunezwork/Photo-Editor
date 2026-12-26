import { useCallback, useRef, useState, type Dispatch, type PointerEvent, type RefObject, type SetStateAction } from 'react';

import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { tryDocumentToSourcePoint } from '@/lib/layer/layerTransform';
import type { ShowNotification } from '@/lib/platform/notifications';
import { layersDeletedText } from '@/lib/shell/layersDeletedText';
import { readyShapeDrawings, useReadyShapeDrawings } from '@/lib/vector/readyShapeDrawings';
import type { Document as EditorDocument } from '@/model/Document';
import { createId, findLayerById, type Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import type { ToolId } from '@/model/toolRegistry';
import type { VectorContent, VectorShape } from '@/model/VectorContent';
import { flushPendingRasterCommit, useEditorStore, type EditorState } from '@/state/editorStore';
import { armedReadyShapePath, rememberReadyShapeValues } from '@/ui/layout/readyShapeArm';

import { showDocumentEditSuccess } from './documentEditNotifications';
import { cursorClassForTransformHandle, type LocalPoint } from './geometry/rectTransform';
import type { CanvasInteraction, TransformInteraction } from './hooks/interactionTypes';
import { CANVAS_PRESS_FOCUS } from './hooks/useStraightPaintGesture';
import { hitMadeFrame, hitShapeGrip, madeFrame } from './madeFrame';
import { RULER_LEFT_WIDTH, RULER_TOP_HEIGHT } from './overlay/overlayPainters';

interface MadeFrameInput {
  readonly activeTool: ToolId;
  /** The next press places a note or asks about a pixel. */
  readonly blocked: boolean;
  readonly document: EditorDocument | null;
  readonly interactionRef: RefObject<CanvasInteraction | null>;
  readonly offered: boolean;
  readonly setInteraction: Dispatch<SetStateAction<CanvasInteraction | null>>;
  readonly showRulers: boolean;
  readonly spacePressedRef: RefObject<boolean>;
  readonly tabOperationBusyRef: RefObject<boolean>;
  readonly viewport: EditorState['viewport'];
}

/** Adds the ready shape picked for the next drag; false where a plain kind is to be drawn. */
export function addPickedReadyShape(rect: RectShape, { fill, stroke }: Pick<VectorShape, 'fill' | 'stroke'>): boolean {
  const picked = armedReadyShapePath(rect);
  if (!picked) return false;
  const { name, ...drawn } = picked;
  useEditorStore.getState().addVectorLayer({ shapes: [{ id: createId('shape'), ...drawn, fill, stroke }] }, name, 'Add shape layer');
  return true;
}

/** One move of a ready shape's handle. Only the overlay draws it; the layer is made again when the pull ends. */
export function stepShapeGripTransform(interaction: TransformInteraction, docPoint: LocalPoint): TransformInteraction | null {
  const grip = interaction.shapeGrip;
  if (!grip) return null;
  const layer = findLayerById(interaction.before.layers, interaction.layerId);
  const sourcePoint = layer && tryDocumentToSourcePoint(layer, docPoint);
  const dragged = sourcePoint && Number.isFinite(sourcePoint.x) && Number.isFinite(sourcePoint.y)
    ? readyShapeDrawings()?.dragReadyShapeGrip(grip.startContent, grip.ref.shapeIndex, grip.ref.anchorIndex, sourcePoint)
    : null;
  if (!dragged) return null;
  return {
    ...interaction,
    current: docPoint,
    marks: { lines: [], gaps: [], text: dragged.readout },
    shapeGrip: { ...grip, previewContent: dragged.content },
  };
}

/** The pull as one step of History; one that ends where it began is none. The next shape of this kind starts with its numbers. */
export function commitShapeGripTransform({ layerId, shapeGrip }: TransformInteraction): void {
  const readyIn = (content: VectorContent | undefined) => (shapeGrip ? content?.shapes[shapeGrip.ref.shapeIndex]?.ready : undefined);
  const start = readyIn(shapeGrip?.startContent), next = readyIn(shapeGrip?.previewContent);
  if (!shapeGrip || !next || next.values.every((value, index) => value === start?.values[index])) return;
  useEditorStore.getState().updateVectorContent(layerId, shapeGrip.previewContent, 'Edit shape');
  rememberReadyShapeValues(next.key, next.values);
}

/** Asks nothing: the notice offers Undo, as a delete in the Layers panel does. */
export function deleteFramedLayer(framed: Layer, notify: ShowNotification): void {
  // Settle pending pixels first so Undo of the delete cannot revert them.
  flushPendingRasterCommit();
  const before = useEditorStore.getState();
  const blocked = before.document && fullResolutionBlockReason(before.document.id);
  if (blocked) notify(blocked, 'info');
  else if (before.activeLayerId === framed.id) {
    before.deleteActiveLayer(false);
    showDocumentEditSuccess(notify, layersDeletedText(framed.name, 1, 1), before);
  }
}

/** The pointer on the handles of the shape or words just made (`madeFrame`), under the tool that made them. */
export function useMadeFrame(input: MadeFrameInput) {
  const inputRef = useRef(input);
  inputRef.current = input;
  const [cursor, setCursor] = useState<string | null>(null);
  // A saved ready shape gets its handles as soon as what draws them is here.
  useReadyShapeDrawings();

  /** The pointer in document space when this frame can answer, or null. */
  const frameAt = useCallback((event: PointerEvent<HTMLElement>, live: EditorDocument | null) => {
    const { activeTool, blocked, interactionRef, offered, showRulers, spacePressedRef, viewport } = inputRef.current;
    if (!offered || blocked || !live || interactionRef.current || spacePressedRef.current || event.pointerType === 'touch') return null;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
    if (showRulers && (x < RULER_LEFT_WIDTH || y < RULER_TOP_HEIGHT)) return null;
    const made = madeFrame(live, activeTool, useEditorStore.getState().selectedLayerIds, viewport.zoom);
    const point = { x: (x - viewport.panX) / viewport.zoom, y: (y - viewport.panY) / viewport.zoom };
    return made && { made, point };
  }, []);

  /** The hold a press has, or null when the press belongs to the tool. */
  const holdAt = useCallback((event: PointerEvent<HTMLElement>, live: EditorDocument | null) => {
    const at = frameAt(event, live);
    if (!at) return null;
    const { viewport } = inputRef.current;
    const grip = hitShapeGrip(at.made, at.point, viewport.zoom);
    if (grip) return { kind: 'shape-grip' as const, grip, made: at.made, point: at.point };
    const handle = hitMadeFrame(at.made, at.point, viewport.zoom, event.altKey);
    return handle && { kind: 'transform' as const, handle, made: at.made, point: at.point };
  }, [frameAt]);

  const track = useCallback((event: PointerEvent<HTMLElement>) => {
    const held = event.buttons === 0 ? holdAt(event, inputRef.current.document) : null;
    if (!held) { setCursor(null); return; }
    setCursor(held.kind === 'shape-grip' ? 'cursor-move' : cursorClassForTransformHandle(held.handle, held.made.corners));
  }, [holdAt]);

  /** Starts Free Transform's drag, or a ready-shape handle drag that previews on the overlay and commits once. */
  const take = useCallback((event: PointerEvent<HTMLElement>): boolean => {
    const { document, setInteraction, tabOperationBusyRef, viewport } = inputRef.current;
    if (event.button !== 0 || !document || !holdAt(event, document) || tabOperationBusyRef.current || fullResolutionBlockReason(document.id)) return false;
    event.preventDefault();
    // Leaving a field may apply it and change the photo or the view this press was aimed at; then it takes hold of nothing.
    event.currentTarget.focus(CANVAS_PRESS_FOCUS);
    flushPendingRasterCommit();
    const store = useEditorStore.getState();
    const held = store.viewport === viewport ? holdAt(event, store.document) : null;
    if (!held || !store.document) return true;

    if (held.kind === 'shape-grip') {
      const { grip, made: { corners, layer }, point } = held;
      if (!layer.vector) return true;
      setCursor(null);
      setInteraction({
        type: 'transform',
        mode: 'shape-grip',
        layerId: layer.id,
        before: store.document,
        start: point,
        current: point,
        startRotation: layer.rotation,
        rotation: layer.rotation,
        startCorners: corners,
        corners,
        handleIndex: grip.ref.anchorIndex,
        marks: { lines: [], gaps: [], text: grip.label },
        shapeGrip: { ref: grip.ref, startContent: layer.vector, previewContent: layer.vector },
      });
      event.currentTarget.setPointerCapture(event.pointerId);
      return true;
    }

    const { handle: { index, kind }, made: { corners, layer }, point } = held;
    setCursor(null);
    setInteraction({
      type: 'transform',
      mode: kind === 'body' ? 'quad-move' : kind,
      distort: false,
      // A shape resizes the way it was drawn: a plain one freely, with Shift for even, a ready one the other way round. Words keep their proportions.
      lockAspect: Boolean(layer.text || layer.vector?.shapes.some((shape) => shape.ready)),
      layerId: layer.id,
      before: store.document,
      start: point,
      current: point,
      startRotation: layer.rotation,
      rotation: layer.rotation,
      startCorners: corners,
      corners,
      handleIndex: index,
      pendingPressClient: { x: event.clientX, y: event.clientY },
    });
    event.currentTarget.setPointerCapture(event.pointerId);
    return true;
  }, [holdAt]);

  const clear = useCallback(() => setCursor(null), []);
  return { clear, cursor, take, track };
}
