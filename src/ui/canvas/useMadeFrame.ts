import { useCallback, useEffect, useRef, useState, type Dispatch, type PointerEvent as ReactPointerEvent, type RefObject, type SetStateAction } from 'react';

import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { tryDocumentToSourcePoint } from '@/lib/layer/layerTransform';
import type { ShowNotification } from '@/lib/platform/notifications';
import { layersDeletedText } from '@/lib/shell/layersDeletedText';
import { readyShapesRuntime, setReadyShapeHandleDrag, useReadyShapeRuntime } from '@/lib/vector/readyShapeRuntime';
import { hitCornerGrip } from '@/lib/vector/rectCorners';
import type { Document as EditorDocument } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';
import type { ToolId } from '@/model/toolRegistry';
import { flushPendingRasterCommit, useEditorStore, type EditorState } from '@/state/editorStore';
import { createOneStepLayerEdit } from '@/ui/layout/oneStepLayerEdit';
import { rememberReadyShapeValues } from '@/ui/layout/readyShapeArm';

import { showDocumentEditSuccess } from './documentEditNotifications';
import { cursorClassForTransformHandle } from './geometry/rectTransform';
import type { CanvasInteraction } from './hooks/interactionTypes';
import { CANVAS_PRESS_FOCUS } from './hooks/useStraightPaintGesture';
import { hitMadeFrame, madeFrame } from './madeFrame';
import { VECTOR_GRAB_RADIUS_SCREEN_PX } from './overlay/hoveredHandle';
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
  const cleanupDragRef = useRef<(() => void) | null>(null);
  // Subscribe once so a cold-opened saved ready shape repaints its handles as soon as the lazy chunk arrives.
  useReadyShapeRuntime((state) => state.runtime);

  useEffect(() => () => { cleanupDragRef.current?.(); }, []);

  /** The pointer in document space when this frame can answer, or null. */
  const frameAt = useCallback((event: ReactPointerEvent<HTMLElement>, live: EditorDocument | null) => {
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
  const holdAt = useCallback((event: ReactPointerEvent<HTMLElement>, live: EditorDocument | null) => {
    const at = frameAt(event, live);
    if (!at) return null;
    const { viewport } = inputRef.current;
    const grip = at.made.marks.shapeGrips
      ? hitCornerGrip(at.made.marks.shapeGrips, at.point, VECTOR_GRAB_RADIUS_SCREEN_PX / viewport.zoom)
      : null;
    if (grip) return { kind: 'shape-grip' as const, grip, made: at.made, point: at.point };
    const handle = hitMadeFrame(at.made, at.point, viewport.zoom, event.altKey);
    return handle && { kind: 'transform' as const, handle, made: at.made, point: at.point };
  }, [frameAt]);

  const track = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (cleanupDragRef.current) { setCursor('cursor-grabbing'); return; }
    const held = event.buttons === 0 ? holdAt(event, inputRef.current.document) : null;
    if (!held) { setCursor(null); return; }
    setCursor(held.kind === 'shape-grip' ? 'cursor-move' : cursorClassForTransformHandle(held.handle, held.made.corners));
  }, [holdAt]);

  /** Starts Free Transform's drag, or a ready-shape handle drag whose ticks merge into one Undo step. */
  const take = useCallback((event: ReactPointerEvent<HTMLElement>): boolean => {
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
      const host = event.currentTarget;
      const pointerId = event.pointerId;
      const layer = held.made.layer;
      const grip = held.grip;
      const edit = createOneStepLayerEdit();
      let last: { key: string; values: readonly number[]; readout: string } | null = null;
      const finish = (cancel: boolean) => {
        host.removeEventListener('pointermove', onMove);
        host.removeEventListener('pointerup', onUp);
        host.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('keydown', onKeyDown, true);
        if (host.hasPointerCapture(pointerId)) host.releasePointerCapture(pointerId);
        cleanupDragRef.current = null;
        if (cancel) edit.cancel();
        else edit.end();
        setReadyShapeHandleDrag(null);
        setCursor(null);
      };
      const onMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) return;
        moveEvent.preventDefault();
        const liveViewport = inputRef.current.viewport;
        const bounds = host.getBoundingClientRect();
        const docPoint = {
          x: (moveEvent.clientX - bounds.left - liveViewport.panX) / liveViewport.zoom,
          y: (moveEvent.clientY - bounds.top - liveViewport.panY) / liveViewport.zoom,
        };
        const liveLayer = findLayerById(useEditorStore.getState().document?.layers, layer.id);
        const sourcePoint = liveLayer && tryDocumentToSourcePoint(liveLayer, docPoint);
        const runtime = readyShapesRuntime();
        if (!liveLayer || !sourcePoint || !runtime || !Number.isFinite(sourcePoint.x) || !Number.isFinite(sourcePoint.y)) return;
        edit.shape(layer.id, 'Adjust shape', (startShape) => {
          const dragged = runtime.dragGrip({ shapes: [startShape] }, 0, grip.ref.anchorIndex, sourcePoint);
          if (!dragged) return startShape;
          last = { key: dragged.key, values: dragged.values, readout: dragged.readout };
          return dragged.content.shapes[0]!;
        }, () => { if (last) rememberReadyShapeValues(last.key, last.values); });
        if (last) setReadyShapeHandleDrag({ layerId: layer.id, ref: grip.ref, pointer: docPoint, readout: last.readout });
      };
      const onUp = (upEvent: PointerEvent) => { if (upEvent.pointerId === pointerId) finish(false); };
      const onCancel = (cancelEvent: PointerEvent) => { if (cancelEvent.pointerId === pointerId) finish(true); };
      const onKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key !== 'Escape') return;
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        finish(true);
      };
      cleanupDragRef.current?.();
      cleanupDragRef.current = () => finish(true);
      host.setPointerCapture(pointerId);
      host.addEventListener('pointermove', onMove);
      host.addEventListener('pointerup', onUp);
      host.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onKeyDown, true);
      setCursor('cursor-grabbing');
      setReadyShapeHandleDrag({ layerId: layer.id, ref: grip.ref, pointer: held.point, readout: held.made.marks.shapeGrips?.find((each) => each.ref === grip.ref)?.label ?? 'Shape' });
      return true;
    }

    const { handle: { index, kind }, made: { corners, layer }, point } = held;
    setCursor(null);
    setInteraction({
      type: 'transform',
      mode: kind === 'body' ? 'quad-move' : kind,
      distort: false,
      // A shape resizes the way it was drawn, freely, with Shift for even; words keep their proportions.
      lockAspect: Boolean(layer.text),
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

  const clear = useCallback(() => { if (!cleanupDragRef.current) setCursor(null); }, []);
  return { clear, cursor, take, track };
}
