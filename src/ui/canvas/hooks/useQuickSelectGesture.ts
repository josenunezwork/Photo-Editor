import { useEffect, useMemo, useRef, type MutableRefObject, type PointerEvent } from 'react';

import type { Document } from '@/model/Document';
import { combineSelectionsOwned, type Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { QuickSelectController, QuickSelectGesture, QuickSelectSource } from '@/tools/select/quickSelect/quickSelectController';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';

export interface QuickSelectGesturePorts {
  readonly source: (document: Document) => QuickSelectSource | null;
  readonly preview: (selection: Selection | null) => void;
  readonly failed: () => void;
  /** Lets the object finder read the photo ahead of the first click, where it is on this device. */
  readonly prepareThing: (document: Document) => Promise<void>;
  /** Shows the whole thing under a document pixel, and once more where that was only a part of it. */
  readonly findThing: (document: Document, point: LocalPoint, show: (thing: Selection) => void, signal: AbortSignal) => Promise<void>;
}

export interface QuickSelectBrush {
  /** Called as the pointer moves over the photo with no button down. Gets the photo ready for a press, once for each state of it and after a pause. */
  hover: () => void;
  begin: (event: PointerEvent<HTMLElement>, point: LocalPoint, stroke: { readonly size: number; readonly subtract: boolean }) => void;
  move: (event: PointerEvent<HTMLElement>, point: LocalPoint) => boolean;
  end: (event: PointerEvent<HTMLElement>, cancelled: boolean) => boolean;
  /** Drops every stroke that has not reached History. */
  cancel: () => boolean;
  /** The pointer of a stroke still being painted. */
  pointerId: () => number | null;
}

/** Long enough for the tool switch to paint first, and for a tool only passed through to read nothing. */
const READY_AFTER_MS = 100;
/** A pointer that comes back after this long may find the object finder put away: a hidden window does that. */
const READY_AGAIN_MS = 15_000;
/** How far a press may stray, in screen pixels, and still be a click. */
const CLICK_SLOP = 3;
const HISTORY_LABEL = 'Quick selection';
let clicks = 0;

/** The Quick Selection brush's press, drag and release. The photo is read soon after the brush is picked, or at the first hover. */
export function useQuickSelectGesture(active: boolean, portsRef: MutableRefObject<QuickSelectGesturePorts>): QuickSelectBrush {
  const controllerRef = useRef<Promise<QuickSelectController> | null>(null);
  const warmedRef = useRef<Document | null>(null);
  const hoveredRef = useRef(0);
  const gesturesRef = useRef<Set<QuickSelectGesture>>(new Set());
  const pressRef = useRef({ x: 0, y: 0 });
  /** The canvas that was pressed: it shows the waiting pointer while the thing is looked for. */
  const placeRef = useRef<HTMLElement | null>(null);
  /** The search for the thing under the last click. */
  const searchRef = useRef<AbortController | null>(null);

  const brush = useMemo<QuickSelectBrush>(() => {
    const endSearch = (): boolean => {
      const search = searchRef.current;
      searchRef.current = null;
      search?.abort();
      return search !== null;
    };
    /** The patch is selected at once; the thing takes its place in the same History step, unless anything has changed by then. With no patch, the step comes with the thing. */
    const commit = (selection: Selection | null, gesture: QuickSelectGesture) => {
      const { document: before, setSelectionDirect } = useEditorStore.getState();
      if (!gesture.click || !before) { setSelectionDirect(selection, HISTORY_LABEL); return; }
      const step = { coalesceKey: `quick-select-click:${(clicks += 1).toString()}`, undoDocument: before };
      if (selection) setSelectionDirect(selection, HISTORY_LABEL, step);
      let shown = useEditorStore.getState().document;
      // A press made while the patch was still settling, or another tool, has ended this search before it began.
      if (!shown || !controllerRef.current || [...gesturesRef.current].some((other) => other !== gesture)) return;
      endSearch();
      const search = new AbortController(), place = placeRef.current;
      searchRef.current = search;
      if (place) { place.dataset.findingThing = 'true'; place.style.cursor = 'progress'; }
      search.signal.addEventListener('abort', () => { if (place) { delete place.dataset.findingThing; place.style.cursor = ''; } }, { once: true });
      void portsRef.current.findThing(shown, gesture.points[0]!, (thing) => {
        if (searchRef.current !== search) return;
        if (useEditorStore.getState().document !== shown) { endSearch(); return; }
        setSelectionDirect(before.selection?.bounds ? combineSelectionsOwned(before.selection, thing, 'add', before.width, before.height) : thing, HISTORY_LABEL, step);
        shown = useEditorStore.getState().document;
      }, search.signal).catch(() => undefined).finally(() => { if (searchRef.current === search) endSearch(); });
    };
    const controller = () => controllerRef.current ??= Promise.all([
      import('@/tools/select/quickSelect/quickSelectController'),
      typeof Worker === 'undefined' ? null : import('@/tools/select/quickSelect/quickSelectWorkerFactory'),
    ]).then(([{ createQuickSelectController }, factory]) => createQuickSelectController({
      document: () => useEditorStore.getState().document,
      source: (document) => portsRef.current.source(document),
      preview: (selection) => portsRef.current.preview(selection),
      commit,
      failed: () => portsRef.current.failed(),
    }, factory?.spawnQuickSelectWorker ?? null)).catch((error: unknown) => {
      controllerRef.current = null;
      throw error;
    });
    const painting = () => [...gesturesRef.current].find((gesture) => !gesture.released) ?? null;
    return {
      hover: () => {
        const { document } = useEditorStore.getState(), now = performance.now(), isBack = now - hoveredRef.current > READY_AGAIN_MS;
        hoveredRef.current = now;
        if (!document || (warmedRef.current === document && !isBack) || !portsRef.current.source(document)) return;
        warmedRef.current = document;
        // The press reports a failure; getting ready early may fail quietly.
        void controller().then((ready) => ready.warm()).catch(() => undefined);
        void portsRef.current.prepareThing(document).catch(() => undefined);
      },
      begin: (event, point, { size, subtract }) => {
        const { document } = useEditorStore.getState();
        if (!document || painting()) return;
        endSearch();
        pressRef.current = { x: event.clientX, y: event.clientY };
        placeRef.current = event.currentTarget;
        const gesture: QuickSelectGesture = {
          pointerId: event.pointerId, documentId: document.id, points: [point], radius: size / 2, subtract,
          click: !subtract && (event.shiftKey || !document.selection?.bounds),
          released: false, cancelled: false, wake: () => undefined,
        };
        gesturesRef.current.add(gesture);
        event.currentTarget.setPointerCapture(event.pointerId);
        void controller()
          .then((ready) => ready.run(gesture), () => portsRef.current.failed())
          .finally(() => { gesturesRef.current.delete(gesture); });
      },
      move: (event, point) => {
        const gesture = painting();
        if (gesture?.pointerId !== event.pointerId) return false;
        gesture.points.push(point);
        if (Math.hypot(event.clientX - pressRef.current.x, event.clientY - pressRef.current.y) > CLICK_SLOP) gesture.click = false;
        gesture.wake();
        return true;
      },
      end: (event, cancelled) => {
        const gesture = painting();
        if (gesture?.pointerId !== event.pointerId) return false;
        gesture.released = true;
        gesture.cancelled ||= cancelled;
        gesture.wake();
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        return true;
      },
      cancel: () => {
        const searching = endSearch();
        const dropped = [...gesturesRef.current].filter((gesture) => !gesture.cancelled);
        for (const gesture of dropped) {
          gesture.cancelled = true;
          gesture.released = true;
          gesture.wake();
        }
        if (dropped.length > 0) portsRef.current.preview(null);
        return searching || dropped.length > 0;
      },
      pointerId: () => painting()?.pointerId ?? null,
    };
  }, [portsRef]);

  // Putting the brush away frees the worker's copy of the photo, once a stroke still settling has landed.
  useEffect(() => {
    if (!active) return undefined;
    const gestures = gesturesRef.current;
    const getReady = setTimeout(brush.hover, READY_AFTER_MS);
    return () => {
      clearTimeout(getReady);
      searchRef.current?.abort();
      searchRef.current = null;
      const closing = controllerRef.current;
      controllerRef.current = null;
      warmedRef.current = null;
      if (!closing) return;
      for (const gesture of gestures) {
        if (!gesture.released) gesture.cancelled = true;
        gesture.released = true;
        gesture.wake();
      }
      void closing.then((controller) => controller.settled().then(controller.dispose), () => undefined);
    };
  }, [active, brush]);

  return brush;
}
