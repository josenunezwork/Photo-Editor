import { useCallback, useRef, useState, type Dispatch, type PointerEvent, type RefObject, type SetStateAction } from 'react';

import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import type { ShowNotification } from '@/lib/platform/notifications';
import { layersDeletedText } from '@/lib/shell/layersDeletedText';
import type { Document as EditorDocument } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { ToolId } from '@/model/toolRegistry';
import { flushPendingRasterCommit, useEditorStore, type EditorState } from '@/state/editorStore';

import { showDocumentEditSuccess } from './documentEditNotifications';
import { cursorClassForTransformHandle } from './geometry/rectTransform';
import type { CanvasInteraction } from './hooks/interactionTypes';
import { CANVAS_PRESS_FOCUS } from './hooks/useStraightPaintGesture';
import { hitMadeFrame, madeFrame } from './madeFrame';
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

  /** The hold a press has, or null when the press belongs to the tool. */
  const holdAt = useCallback((event: PointerEvent<HTMLElement>, live: EditorDocument | null) => {
    const { activeTool, blocked, interactionRef, offered, showRulers, spacePressedRef, viewport } = inputRef.current;
    if (!offered || blocked || !live || interactionRef.current || spacePressedRef.current || event.pointerType === 'touch') return null;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
    if (showRulers && (x < RULER_LEFT_WIDTH || y < RULER_TOP_HEIGHT)) return null;
    const made = madeFrame(live, activeTool, useEditorStore.getState().selectedLayerIds, viewport.zoom);
    const point = { x: (x - viewport.panX) / viewport.zoom, y: (y - viewport.panY) / viewport.zoom };
    const handle = made && hitMadeFrame(made, point, viewport.zoom, event.altKey);
    return made && handle && { handle, made, point };
  }, []);

  const track = useCallback((event: PointerEvent<HTMLElement>) => {
    const held = event.buttons === 0 ? holdAt(event, inputRef.current.document) : null;
    setCursor(held && cursorClassForTransformHandle(held.handle, held.made.corners));
  }, [holdAt]);

  /** Starts Free Transform's own drag on that hold, so its snapping, readouts, Undo step and Escape are the same ones. */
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

  const clear = useCallback(() => setCursor(null), []);
  return { clear, cursor, take, track };
}
