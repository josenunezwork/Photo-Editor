import { useEffect, useMemo, useRef, type MutableRefObject, type PointerEvent } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { layerHasLockedAncestry, layerHasVisibleAncestry, sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { DEFAULT_GUIDE_SNAP_THRESHOLD_PX, snapRectToGuides } from '@/lib/shell/guides';
import type { Document as EditorDocument } from '@/model/Document';
import { activeLayerOf, layerSourceSize, type Layer } from '@/model/Layer';
import type { RectShape, Selection } from '@/model/Selection';
import { flushPendingRasterCommit, registerPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { selectionSourceRect, selectionValue } from '@/ui/canvas/pixelOps/coverage';

import { shiftSelectionPastEdges } from './carriedSelection';
import { moveDragStarted, moveTargetVisibleBounds } from './gestureGeometry';
import type { MoveSession, SelectionMoveSession } from './interactionTypes';
import { moveDragSnaps } from './moveAlignment';
import type { SelectedPixelsMove } from './selectedPixelsMove';

// With an area selected, the Move tool moves the pixels in it (ADR draft-u4-movesel). This is the press, the drag and
// the arrow keys; `selectedPixelsMove.ts` holds the pixels.

/** The arrow keys settle into one History step once they have rested this long. */
const NUDGE_REST_MS = 700;

/** The pointer id of a move no pointer handler may take for its own. */
const CARRIED = -1;

type MoveModule = typeof import('./selectedPixelsMove');
let loadedModule: MoveModule | null = null;
const loadModule = () => import('./selectedPixelsMove').then((module) => (loadedModule = module));

export interface SelectedPixelsMovePorts {
  readonly active: boolean;
  readonly containerRef: MutableRefObject<HTMLElement | null>;
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly dirtyRef: MutableRefObject<boolean>;
  readonly moveRef: MutableRefObject<MoveSession | null>;
  readonly selectionMoveRef: MutableRefObject<SelectionMoveSession | null>;
}

/** A move in progress, by the pointer or by the arrow keys. */
interface LiveMove {
  /** Null for the arrow keys. */
  readonly pointerId: number | null;
  readonly document: EditorDocument;
  readonly layer: Layer;
  readonly start: LocalPoint;
  readonly copy: boolean;
  readonly guard: MoveSession;
  /** Null until the pointer has travelled. */
  pixels: SelectedPixelsMove | null;
}

const solidSelections = new WeakMap<Selection, boolean>();
/** Every pixel inside the outline's box is fully selected. Read once per selection: a hover asks on every move. */
function selectionIsSolidBox(selection: Selection): boolean {
  let solid = solidSelections.get(selection);
  if (solid === undefined) {
    const { bounds, data, width } = selection;
    solid = bounds !== null;
    for (let y = bounds?.y ?? 0; solid && bounds && y < bounds.y + bounds.h; y += 1) {
      for (let at = y * width + bounds.x, end = at + bounds.w; at < end; at += 1) {
        if (data[at]! < 1) {
          solid = false;
          break;
        }
      }
    }
    solidSelections.set(selection, solid);
  }
  return solid;
}

/**
 * All of the layer that lies on the canvas is selected, as after Select All: the layer itself moves, which rewrites no
 * pixel and leaves nothing of it behind past the edge.
 */
function selectionTakesWholeLayer(selection: Selection, layer: Layer, pixels: RectShape): boolean {
  const { bounds } = selection;
  return Boolean(bounds) && [[0, 0], [1, 0], [0, 1], [1, 1]].every(([x, y]) => {
    const corner = sourceToDocumentPoint(layer, { x: pixels.x + x! * pixels.w, y: pixels.y + y! * pixels.h });
    const atX = Math.min(selection.width, Math.max(0, corner.x));
    const atY = Math.min(selection.height, Math.max(0, corner.y));
    return atX >= bounds!.x && atY >= bounds!.y && atX <= bounds!.x + bounds!.w && atY <= bounds!.y + bounds!.h;
  }) && selectionIsSolidBox(selection);
}

/** The layer whose selected pixels the Move tool would move: its own pixels, unlocked, shown, and under the selection. */
function holdsSelectedPixels(document: EditorDocument, layer: Layer | null, copy = false): layer is Layer {
  const { activeEditTarget, quickMaskActive, resourceBridge, selectedLayerIds } = useEditorStore.getState();
  const bounds = document.selection?.bounds;
  // A quad is a bent perspective: a straight step on the canvas is not one step in its pixels.
  if (!bounds || !layer || quickMaskActive || layer.type !== 'raster' || layer.text || layer.vector || layer.smartObject || layer.quad || layer.transparencyLocked
    || (activeEditTarget?.kind === 'mask' && activeEditTarget.layerId === layer.id)
    || (selectedLayerIds.length > 1 && selectedLayerIds.includes(layer.id))
    || !layerHasVisibleAncestry(document, layer) || layerHasLockedAncestry(document, layer)) return false;
  const { w, h } = layerSourceSize(layer);
  const area = selectionSourceRect(layer, w, h, bounds, 0.5);
  const pixels = area && resourceBridge?.readLayerPixelBounds?.(layer);
  return Boolean(area && pixels && area.x < pixels.x + pixels.w && pixels.x < area.x + area.w
    && area.y < pixels.y + pixels.h && pixels.y < area.y + area.h
    && (copy || !selectionTakesWholeLayer(document.selection!, layer, pixels)));
}

/** Whether a drag with the Move tool would now move the selected pixels rather than a whole layer. */
export function moveToolHoldsSelectedPixels(document: EditorDocument | null): boolean {
  return document !== null && holdsSelectedPixels(document, activeLayerOf(document));
}

/** A layer that moves whole takes an outline drawn over it along; an outline round something else stays there. */
function wholeMoveCarriesSelection(document: EditorDocument, offsets: Record<string, LocalPoint>): boolean {
  const bounds = document.selection?.bounds;
  const box = bounds && !useEditorStore.getState().quickMaskActive ? moveTargetVisibleBounds(document, offsets) : null;
  return Boolean(bounds && box && box.x < bounds.x + bounds.w && bounds.x < box.x + box.w
    && box.y < bounds.y + bounds.h && bounds.y < box.y + box.h);
}

/** `after` with the outline of `before` moved along with the layers. */
export function withCarriedSelection(before: EditorDocument, after: EditorDocument, offsets: Record<string, LocalPoint>, delta: LocalPoint): EditorDocument {
  return before.selection && wholeMoveCarriesSelection(before, offsets)
    ? { ...after, selection: shiftSelectionPastEdges(before.selection, { x: Math.round(delta.x), y: Math.round(delta.y) }) }
    : after;
}

export function useSelectedPixelsMove(ports: SelectedPixelsMovePorts) {
  const portsRef = useRef(ports);
  portsRef.current = ports;
  const liveRef = useRef<LiveMove | null>(null);
  const nudgeRef = useRef<{ timer: number; unregister: () => void; delta: LocalPoint } | null>(null);

  const gesture = useMemo(() => {
    const canvas = () => portsRef.current.containerRef.current
      ?.querySelector<HTMLCanvasElement>('canvas[data-canvas-tool-surface="true"]') ?? null;
    /** Takes the live move out of the shared refs, so nothing that commits below finds it still running. */
    const release = (): LiveMove | null => {
      const live = liveRef.current;
      liveRef.current = null;
      if (!live) return null;
      const { moveRef, selectionMoveRef, dirtyRef } = portsRef.current;
      if (moveRef.current === live.guard) moveRef.current = null;
      if (selectionMoveRef.current?.pointerId === CARRIED) selectionMoveRef.current = null;
      dirtyRef.current = true;
      return live;
    };
    const dropNudge = () => {
      const nudge = nudgeRef.current;
      nudgeRef.current = null;
      if (!nudge) return;
      window.clearTimeout(nudge.timer);
      nudge.unregister();
    };
    const hold = (pointerId: number | null, document: EditorDocument, layer: Layer, start: LocalPoint, copy: boolean, commandPressed = false): LiveMove => {
      // `moveRef` is what the rest of the editor asks before it saves, switches tabs or starts another edit.
      const guard: MoveSession = { pointerId: pointerId ?? CARRIED, before: document, layerId: layer.id, start, offset: layer.offset, offsets: {}, copies: copy, commandPressed };
      const live: LiveMove = { pointerId, document, layer, start, copy, guard, pixels: null };
      liveRef.current = live;
      portsRef.current.moveRef.current = guard;
      return live;
    };
    /** Null when there is nothing to lift, or when the graphics card had no room: then the move is over and the person knows. */
    const lift = (live: LiveMove): SelectedPixelsMove | null => {
      const compositor = portsRef.current.compositorRef.current;
      const surface = canvas();
      if (live.pixels || !compositor || !surface || !loadedModule) return live.pixels;
      try {
        return live.pixels = loadedModule.beginSelectedPixelsMove(surface, compositor, live.document, live.layer, live.copy);
      } catch (error) {
        // Refused and told once: a drag still held would ask again at every step of the pointer.
        release();
        if (error instanceof TextureRefusedError) return null;
        throw error;
      }
    };
    /** False when the graphics card had no room for this step: the pixels are back in place and the person knows. */
    const show = (live: LiveMove, delta: LocalPoint): boolean => {
      const { selectionMoveRef, dirtyRef } = portsRef.current;
      let taken: LocalPoint;
      try {
        taken = live.pixels!.moveTo(delta);
      } catch (error) {
        dropNudge();
        release();
        live.pixels!.cancel();
        if (loadedModule?.tellRefusal(error)) return false;
        throw error;
      }
      // The canvas draws the outline, and says where it is, from this.
      selectionMoveRef.current = { pointerId: CARRIED, document: live.document, selection: live.document.selection!, start: live.start, delta: taken };
      dirtyRef.current = true;
      return true;
    };
    const dropCarriedOutline = () => {
      const { selectionMoveRef } = portsRef.current;
      if (!liveRef.current && selectionMoveRef.current?.pointerId === CARRIED) selectionMoveRef.current = null;
    };
    const follow = (live: LiveMove, event: PointerEvent<HTMLElement>, point: LocalPoint, zoom: number) => {
      // The canvas let go of the drag, with its context or its photo: nothing here is drawn any more.
      if (portsRef.current.moveRef.current !== live.guard) {
        release();
        return;
      }
      if (!live.pixels && (!moveDragStarted(live.start, point, zoom) || !lift(live))) return;
      const delta = { x: Math.round(point.x - live.start.x), y: Math.round(point.y - live.start.y) };
      const { showGuides, snapToGuides } = useEditorStore.getState();
      const bounds = live.document.selection!.bounds!;
      if (showGuides && snapToGuides && moveDragSnaps(live.guard, event)) {
        const snapped = snapRectToGuides({ ...bounds, x: bounds.x + delta.x, y: bounds.y + delta.y },
          live.document.guides, zoom, DEFAULT_GUIDE_SNAP_THRESHOLD_PX);
        delta.x = Math.round(delta.x + snapped.dx);
        delta.y = Math.round(delta.y + snapped.dy);
      }
      // Shift keeps to one axis, as it does for a layer.
      if (event.shiftKey) {
        if (Math.abs(point.x - live.start.x) >= Math.abs(point.y - live.start.y)) delta.y = 0;
        else delta.x = 0;
      }
      show(live, delta);
    };
    const settleNudge = () => {
      if (!nudgeRef.current) return;
      dropNudge();
      release()?.pixels?.commit();
    };
    /** The pixels go back and History is left alone. */
    const cancel = (): boolean => {
      dropCarriedOutline();
      const live = liveRef.current;
      if (!live) return false;
      dropNudge();
      release();
      live.pixels?.cancel();
      const container = portsRef.current.containerRef.current;
      if (live.pointerId !== null && container?.hasPointerCapture?.(live.pointerId)) container.releasePointerCapture(live.pointerId);
      return true;
    };
    const nudgeBy = (dx: number, dy: number): boolean => {
      let live = liveRef.current;
      if (live && live.pointerId !== null) return true;
      if (!live) {
        if (portsRef.current.moveRef.current || portsRef.current.selectionMoveRef.current) return false;
        flushPendingRasterCommit();
        const { document } = useEditorStore.getState();
        const layer = activeLayerOf(document);
        if (!document || fullResolutionBlockReason(document.id) || !holdsSelectedPixels(document, layer)) return false;
        // The tool fetched this when it met the selection; until it is here the key waits for its next press.
        if (!loadedModule) {
          void loadModule().catch(() => undefined);
          return true;
        }
        live = hold(null, document, layer, layer.offset, false);
        if (!lift(live)) {
          // Told already: the key must not go on to move the whole layer instead.
          const refused = liveRef.current !== live;
          release();
          return refused;
        }
        nudgeRef.current = { timer: 0, unregister: registerPendingRasterCommit(settleNudge), delta: { x: 0, y: 0 } };
      }
      const nudge = nudgeRef.current!;
      window.clearTimeout(nudge.timer);
      nudge.delta = { x: nudge.delta.x + dx, y: nudge.delta.y + dy };
      if (!show(live, nudge.delta)) return true;
      nudge.delta = portsRef.current.selectionMoveRef.current?.delta ?? nudge.delta;
      nudge.timer = window.setTimeout(settleNudge, NUDGE_REST_MS);
      return true;
    };

    return {
      /** Whether a press here takes hold of the active layer's selected pixels, whatever layer lies on top. */
      holds: (document: EditorDocument, point: LocalPoint): boolean => Boolean(document.selection?.bounds)
        && selectionValue(document.selection, point.x, point.y) >= 0.5 && holdsSelectedPixels(document, activeLayerOf(document)),

      press: (event: PointerEvent<HTMLElement>, document: EditorDocument, layer: Layer, point: LocalPoint): boolean => {
        const current = activeLayerOf(document);
        if (current?.id !== layer.id || !holdsSelectedPixels(document, current, event.altKey)) return false;
        if (!loadedModule) void loadModule().catch(() => undefined);
        hold(event.pointerId, document, current, point, event.altKey, event.metaKey || event.ctrlKey);
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
        return true;
      },

      move: (event: PointerEvent<HTMLElement>, point: LocalPoint, zoom: number): boolean => {
        const live = liveRef.current;
        if (!live || live.pointerId !== event.pointerId) return false;
        event.preventDefault();
        follow(live, event, point, zoom);
        return true;
      },

      end: (event: PointerEvent<HTMLElement>, cancelled: boolean, point: LocalPoint, zoom: number): boolean => {
        dropCarriedOutline();
        const live = liveRef.current;
        if (!live || live.pointerId !== event.pointerId) return false;
        const dropped = !cancelled && event.type === 'pointerup';
        // The release supplies the last place if the browser skipped the move to it.
        if (dropped) follow(live, event, point, zoom);
        // Null when the canvas let the drag go: its pixels went with it.
        const pixels = release()?.pixels;
        if (dropped) pixels?.commit();
        else pixels?.cancel();
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        event.preventDefault();
        return true;
      },

      /** A second finger, or Undo under the drag. */
      cancel,

      escape: (event: KeyboardEvent): boolean => {
        if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || !cancel()) return false;
        event.preventDefault();
        return true;
      },

      /** The pointer of a drag that has written pixels no History step owns yet. */
      pointerId: (): number | null => (liveRef.current?.pixels ? liveRef.current.pointerId : null),

      nudge: (event: KeyboardEvent, dx: number, dy: number): boolean => {
        if (!nudgeBy(dx, dy)) return false;
        event.preventDefault();
        return true;
      },
      settleNudge,

      /** Shows the outline going along with a layer that moves whole. */
      carryOutline: (move: MoveSession, delta: LocalPoint): boolean => {
        const { selection } = move.before;
        if (!selection || !(move.carriesSelection ??= wholeMoveCarriesSelection(move.before, move.offsets))) return false;
        portsRef.current.selectionMoveRef.current = { pointerId: CARRIED, document: move.before, selection, start: move.start, delta };
        return true;
      },
    };
  }, []);

  const hasSelection = useEditorStore((state) => Boolean(state.document?.selection?.bounds));
  const { active } = ports;
  useEffect(() => {
    if (!active || !hasSelection) return undefined;
    // After the tool switch has painted: the first drag then neither waits for the download nor links a program.
    const timer = window.setTimeout(() => {
      void loadModule().then((module) => {
        const surface = portsRef.current.containerRef.current?.querySelector<HTMLCanvasElement>('canvas[data-canvas-tool-surface="true"]');
        if (surface && portsRef.current.compositorRef.current) module.warmSelectedPixelsMove(surface);
      }).catch(() => undefined);
    }, 60);
    return () => {
      window.clearTimeout(timer);
      gesture.settleNudge();
    };
  }, [active, gesture, hasSelection]);
  // The kept copy of the layer is as large as the layer, so it goes with the tool.
  useEffect(() => () => { loadedModule?.endMovedSelectionRun(); }, [active]);
  useEffect(() => () => { gesture.cancel(); }, [gesture]);
  return gesture;
}
