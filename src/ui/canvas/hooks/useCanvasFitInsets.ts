import { useLayoutEffect, type RefObject } from 'react';
import { canvasFitInsets, CANVAS_DRAFT_TOP, CANVAS_SEAT_GAP, manualDraftTop, photoSeatRect, sameCanvasInsets, type CanvasFitInsets } from '@/lib/shell/canvasFitInsets';
import { useEditorStore } from '@/state/editorStore';

const DRAFT_BAR = '[data-ask-draft-bar]';
const RULER = '[data-canvas-horizontal-ruler]';
const INSTANT_EFFECT_PILL = '[data-instant-effect-pill]';
const BOTTOM_SEATS = `[data-contextual-action-seat], [data-canvas-bottom-controls], ${INSTANT_EFFECT_PILL}`;
const FIT_SEATS = `${BOTTOM_SEATS}, ${DRAFT_BAR}, ${RULER}`;
const ZERO_INSETS: CanvasFitInsets = { top: 0, bottom: 0 };

function containsFitSeat(node: Node): boolean {
  return node instanceof Element && (node.matches(FIT_SEATS) || node.querySelector(FIT_SEATS) !== null);
}

/** Measure shared canvas seats; only views still following Fit change their framing. */
export function useCanvasFitInsets(container: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const node = container.current;
    if (!node) return;
    const host: HTMLElement = node;
    let measureFrame = 0;
    let motionFrame = 0;
    let target = useEditorStore.getState().canvasSize.fitInsets ?? ZERO_INSETS;
    let transientFitBottom = 0;
    let draft: HTMLElement | null = null;
    const observed = new Set<Element>();
    const publish = (insets: CanvasFitInsets) => {
      const state = useEditorStore.getState();
      const size = state.canvasSize;
      const changed = !sameCanvasInsets(size.fitInsets, insets) || (size.transientFitBottom ?? 0) !== transientFitBottom;
      // A hidden canvas can still hold its last measured size while its controls have no layout.
      if (changed && host.getClientRects().length > 0) {
        state.setCanvasSize({ ...size, fitInsets: insets, transientFitBottom });
      }
    };
    const schedule = () => { if (!measureFrame) measureFrame = requestAnimationFrame(measure); };
    const resize = new ResizeObserver(schedule);
    resize.observe(host);
    const css = (name: string, value: number) => {
      const text = `${value}px`;
      if (host.style.getPropertyValue(name) !== text) host.style.setProperty(name, text);
    };
    function measure() {
      measureFrame = 0;
      draft = host.querySelector<HTMLElement>(DRAFT_BAR);
      const ruler = draft ? host.querySelector<HTMLElement>(RULER) : null;
      const seats = [...globalThis.document.querySelectorAll<HTMLElement>(BOTTOM_SEATS)];
      const elements = new Set<Element>(seats);
      if (draft) elements.add(draft);
      if (ruler) elements.add(ruler);
      for (const element of observed) if (!elements.has(element)) { resize.unobserve(element); observed.delete(element); }
      for (const element of elements) if (!observed.has(element)) { resize.observe(element); observed.add(element); }

      const bottomSeats: DOMRect[] = [];
      const transientSeats: DOMRect[] = [];
      for (const seat of seats) {
        if (!seat.getClientRects().length) continue;
        (seat.matches(INSTANT_EFFECT_PILL) ? transientSeats : bottomSeats).push(seat.getBoundingClientRect());
      }
      const canvas = draft || bottomSeats.length || transientSeats.length ? host.getBoundingClientRect() : null;
      const bottom = canvas ? canvasFitInsets(canvas, [], bottomSeats).bottom : 0;
      transientFitBottom = canvas ? canvasFitInsets(canvas, [], transientSeats).bottom : 0;
      const state = useEditorStore.getState();
      const from = state.canvasSize.fitInsets ?? ZERO_INSETS;
      let next: CanvasFitInsets = { top: 0, bottom };
      if (draft && canvas) {
        const height = draft.getBoundingClientRect().height;
        const bottomInset = Math.max(bottom, transientFitBottom);
        const rulerInset = ruler ? Math.max(0, ruler.getBoundingClientRect().bottom - canvas.top) : 0;
        const top = !state.viewportFollowsCanvas && state.document
          ? manualDraftTop(photoSeatRect(canvas, state.viewport, state.document.width, state.document.height), canvas, height, bottomInset, rulerInset)
          : CANVAS_DRAFT_TOP;
        css('--canvas-draft-top', top);
        css('--canvas-toast-top', top + height + CANVAS_SEAT_GAP);
        const topSeats = [{ left: canvas.left, right: canvas.right, top: canvas.top + top, bottom: canvas.top + top + height }];
        next = { top: canvasFitInsets(canvas, topSeats, []).top, bottom: bottomInset };
      } else {
        css('--canvas-draft-top', CANVAS_DRAFT_TOP);
        css('--canvas-toast-top', 12);
      }

      if (sameCanvasInsets(target, next)) {
        publish(from);
        return;
      }
      target = next;
      cancelAnimationFrame(motionFrame);
      if (from.top === next.top || !state.viewportFollowsCanvas || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        publish(next);
        return;
      }
      publish(from);
      const start = performance.now();
      const animate = (now: number) => {
        const progress = Math.min(1, (now - start) / 150);
        const eased = 1 - (1 - progress) ** 3;
        publish({ top: from.top + (next.top - from.top) * eased, bottom: from.bottom + (next.bottom - from.bottom) * eased });
        if (progress < 1) motionFrame = requestAnimationFrame(animate);
      };
      motionFrame = requestAnimationFrame(animate);
    }
    const mutations = new MutationObserver((records) => {
      // The portal sits outside the canvas. A seat can move when an ancestor's gutter changes
      // without resizing the seat itself, so watch its ancestor chain as well as mount and removal.
      if (records.some(record => {
        if (record.type === 'childList') return [...record.addedNodes, ...record.removedNodes].some(containsFitSeat);
        if (record.target === host && record.attributeName === 'style') return false;
        return [...observed].some(element => record.target.contains(element));
      })) schedule();
    });
    mutations.observe(globalThis.document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
    const unsubscribe = useEditorStore.subscribe((next, prev) => {
      if (draft && (next.viewportFollowsCanvas !== prev.viewportFollowsCanvas
        || (!next.viewportFollowsCanvas && (next.document !== prev.document || next.viewport !== prev.viewport)))) schedule();
    });
    window.addEventListener('resize', schedule);
    measure();
    return () => {
      cancelAnimationFrame(measureFrame); cancelAnimationFrame(motionFrame);
      mutations.disconnect(); resize.disconnect(); unsubscribe();
      window.removeEventListener('resize', schedule);
    };
  }, [container]);
}
