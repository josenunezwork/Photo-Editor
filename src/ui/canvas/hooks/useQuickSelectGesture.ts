import { useEffect, useMemo, useRef, type MutableRefObject, type PointerEvent } from 'react';

import type { Document } from '@/model/Document';
import { combineSelectionsOwned, type Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { QuickSelectController, QuickSelectGesture, QuickSelectSource } from '@/tools/select/quickSelect/quickSelectController';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';

/** Cuts out what the thing stands on; null where there is nothing larger after all. */
export type FindLargerThing = (signal: AbortSignal) => Promise<Selection | null>;

export interface QuickSelectGesturePorts {
  readonly source: (document: Document) => QuickSelectSource | null;
  readonly preview: (selection: Selection | null) => void;
  readonly failed: () => void;
  /** Lets the object finder read the photo ahead of the first click, where it is on this device. */
  readonly prepareThing: (document: Document) => Promise<void>;
  /** Shows the whole thing under a document pixel, and once more where that was only a part of it. `larger` is for a second click at the same place. */
  readonly findThing: (document: Document, point: LocalPoint, show: (thing: Selection, larger?: FindLargerThing | null) => void, signal: AbortSignal) => Promise<void>;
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

/** What a second click may take: only while the document is still the very one the first click left. */
interface LargerOffer {
  readonly document: Document;
  readonly point: LocalPoint;
  /** What was selected before the first click, which the thing was added to. */
  readonly before: Selection | null;
  readonly find: FindLargerThing;
}

/** Long enough for the tool switch to paint first, and for a tool only passed through to read nothing. */
const READY_AFTER_MS = 100;
/** A pointer that comes back after this long may find the object finder put away: a hidden window does that. */
const READY_AGAIN_MS = 15_000;
/** How far a press may stray, in screen pixels, and still be a click. */
const CLICK_SLOP = 3;
/** How far from the first click, in screen pixels, a second one still means the same place. */
const SAME_CLICK_SLOP = 8;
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
  const offerRef = useRef<LargerOffer | null>(null);
  /** A press at the place of the offer: let go it takes the larger thing, moved it is a stroke like any other. */
  const secondPressRef = useRef<{ readonly gesture: QuickSelectGesture; readonly offer: LargerOffer } | null>(null);

  const brush = useMemo<QuickSelectBrush>(() => {
    const endSearch = (): boolean => {
      const search = searchRef.current;
      searchRef.current = null;
      search?.abort();
      return search !== null;
    };
    const startSearch = (): AbortController => {
      endSearch();
      const search = new AbortController(), place = placeRef.current;
      searchRef.current = search;
      if (place) { place.dataset.findingThing = 'true'; place.style.cursor = 'progress'; }
      search.signal.addEventListener('abort', () => { if (place) { delete place.dataset.findingThing; place.style.cursor = ''; } }, { once: true });
      return search;
    };
    const runBrush = (gesture: QuickSelectGesture) => {
      void controller()
        .then((ready) => ready.run(gesture), () => portsRef.current.failed())
        .finally(() => { gesturesRef.current.delete(gesture); });
    };
    /** The patch is selected at once; the thing takes its place in the same History step, unless anything has changed by then. With no patch, the step comes with the thing. */
    const commit = (selection: Selection | null, gesture: QuickSelectGesture) => {
      const { document: before, setSelectionDirect } = useEditorStore.getState();
      offerRef.current = null;
      if (!gesture.click || !before) { setSelectionDirect(selection, HISTORY_LABEL); return; }
      const step = { coalesceKey: `quick-select-click:${(clicks += 1).toString()}`, undoDocument: before };
      if (selection) setSelectionDirect(selection, HISTORY_LABEL, step);
      let shown = useEditorStore.getState().document;
      // A press made while the patch was still settling, or another tool, has ended this search before it began.
      if (!shown || !controllerRef.current || [...gesturesRef.current].some((other) => other !== gesture)) return;
      const search = startSearch(), point = gesture.points[0]!, selected = before.selection?.bounds ? before.selection : null;
      let last: Selection | null = null;
      void portsRef.current.findThing(shown, point, (thing, larger) => {
        if (searchRef.current !== search) return;
        if (useEditorStore.getState().document !== shown) { endSearch(); return; }
        if (thing !== last) {
          last = thing;
          setSelectionDirect(selected ? combineSelectionsOwned(selected, thing, 'add', before.width, before.height) : thing, HISTORY_LABEL, step);
          shown = useEditorStore.getState().document;
        }
        offerRef.current = larger && shown ? { document: shown, point, before: selected, find: larger } : null;
      }, search.signal).catch(() => undefined).finally(() => { if (searchRef.current === search) endSearch(); });
    };
    const takeLarger = ({ before, document, find }: LargerOffer) => {
      const search = startSearch();
      void find(search.signal).then((larger) => {
        const { document: now, setSelectionDirect } = useEditorStore.getState();
        if (!larger?.bounds || searchRef.current !== search || now !== document) return;
        setSelectionDirect(before ? combineSelectionsOwned(before, larger, 'add', document.width, document.height) : larger, HISTORY_LABEL);
      }).catch(() => undefined).finally(() => { if (searchRef.current === search) endSearch(); });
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
        const { document, viewport } = useEditorStore.getState();
        if (!document || painting()) return;
        endSearch();
        pressRef.current = { x: event.clientX, y: event.clientY };
        placeRef.current = event.currentTarget;
        const offer = offerRef.current;
        const isSecond = offer !== null && !subtract && offer.document === document && (!event.shiftKey || offer.before !== null)
          && Math.hypot(point.x - offer.point.x, point.y - offer.point.y) * viewport.zoom <= SAME_CLICK_SLOP;
        const gesture: QuickSelectGesture = {
          pointerId: event.pointerId, documentId: document.id, points: [point], radius: size / 2, subtract,
          click: !subtract && (event.shiftKey || !document.selection?.bounds || isSecond),
          released: false, cancelled: false, wake: () => undefined,
        };
        gesturesRef.current.add(gesture);
        event.currentTarget.setPointerCapture(event.pointerId);
        secondPressRef.current = isSecond ? { gesture, offer } : null;
        if (!isSecond) runBrush(gesture);
      },
      move: (event, point) => {
        const gesture = painting();
        if (gesture?.pointerId !== event.pointerId) return false;
        gesture.points.push(point);
        if (Math.hypot(event.clientX - pressRef.current.x, event.clientY - pressRef.current.y) > CLICK_SLOP) {
          gesture.click = false;
          if (secondPressRef.current?.gesture === gesture) { secondPressRef.current = null; runBrush(gesture); }
        }
        gesture.wake();
        return true;
      },
      end: (event, cancelled) => {
        const gesture = painting();
        if (gesture?.pointerId !== event.pointerId) return false;
        gesture.released = true;
        gesture.cancelled ||= cancelled;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        const second = secondPressRef.current;
        secondPressRef.current = null;
        if (second?.gesture === gesture) {
          gesturesRef.current.delete(gesture);
          if (!gesture.cancelled) { offerRef.current = null; takeLarger(second.offer); }
          return true;
        }
        gesture.wake();
        return true;
      },
      cancel: () => {
        const searching = endSearch();
        const second = secondPressRef.current;
        offerRef.current = null;
        secondPressRef.current = null;
        const dropped = [...gesturesRef.current].filter((gesture) => !gesture.cancelled);
        for (const gesture of dropped) {
          gesture.cancelled = true;
          gesture.released = true;
          gesture.wake();
        }
        if (second) gesturesRef.current.delete(second.gesture);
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
      offerRef.current = null;
      secondPressRef.current = null;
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
