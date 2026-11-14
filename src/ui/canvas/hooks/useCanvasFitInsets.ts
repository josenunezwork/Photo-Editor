import { useLayoutEffect, type RefObject } from 'react';
import { canvasFitInsets, CANVAS_DRAFT_TOP, manualDraftTop, photoSeatRect, sameCanvasInsets, type CanvasFitInsets } from '@/lib/shell/canvasFitInsets';
import { useEditorStore } from '@/state/editorStore';

const BOTTOM_SEATS = '[data-contextual-action-bar], [data-contextual-action-bar-collapsed], [data-instant-effect-pill], [data-canvas-bottom-controls]';

/** Measure shared canvas seats; only views still following Fit change their framing. */
export function useCanvasFitInsets(container: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const node = container.current;
    if (!node) return;
    const host: HTMLElement = node;
    let measureFrame = 0;
    let motionFrame = 0;
    let target: CanvasFitInsets = { top: 0, bottom: 0 };
    const observed = new Set<Element>();
    const publish = (insets: CanvasFitInsets) => {
      const state = useEditorStore.getState();
      if (!sameCanvasInsets(state.canvasSize.fitInsets, insets)) state.setCanvasSize({ ...state.canvasSize, fitInsets: insets });
    };
    const schedule = () => { if (!measureFrame) measureFrame = requestAnimationFrame(measure); };
    const resize = new ResizeObserver(schedule);
    const css = (name: string, value: number) => {
      const text = `${value}px`;
      if (host.style.getPropertyValue(name) !== text) host.style.setProperty(name, text);
    };
    function measure() {
      measureFrame = 0;
      const canvas = host.getBoundingClientRect();
      const draft = host.querySelector<HTMLElement>('[data-ask-draft-bar]');
      const seats = [...globalThis.document.querySelectorAll<HTMLElement>(BOTTOM_SEATS)].filter(element => element.getClientRects().length > 0);
      const elements = new Set<Element>([host, ...seats, ...(draft ? [draft] : [])]);
      for (const element of observed) if (!elements.has(element)) { resize.unobserve(element); observed.delete(element); }
      for (const element of elements) if (!observed.has(element)) { resize.observe(element); observed.add(element); }
      // The photo is refitted only for the moment a draft is on it. In ordinary editing the strip, the pill and the
      // view controls come and go, and a photo that moved each time would feel loose under the cursor.
      const bottom = draft ? seats.map(element => element.getBoundingClientRect()) : [];
      const state = useEditorStore.getState();
      const height = draft?.getBoundingClientRect().height ?? 0;
      const bottomInset = canvasFitInsets(canvas, [], bottom).bottom;
      const top = !state.viewportFollowsCanvas && state.document
        ? manualDraftTop(photoSeatRect(canvas, state.viewport, state.document.width, state.document.height), canvas, height, bottomInset)
        : CANVAS_DRAFT_TOP;
      css('--canvas-draft-top', top);
      css('--canvas-toast-top', draft ? top + height + 8 : 12);
      const topSeats = draft ? [{ left: canvas.left, right: canvas.right, top: canvas.top + top, bottom: canvas.top + top + height }] : [];
      const next = canvasFitInsets(canvas, topSeats, bottom);
      if (sameCanvasInsets(target, next)) return;
      target = next;
      cancelAnimationFrame(motionFrame);
      const from = state.canvasSize.fitInsets ?? { top: 0, bottom: 0 };
      if (!state.viewportFollowsCanvas || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { publish(next); return; }
      const start = performance.now();
      const animate = (now: number) => {
        const progress = Math.min(1, (now - start) / 150);
        const eased = 1 - (1 - progress) ** 3;
        publish({ top: from.top + (next.top - from.top) * eased, bottom: from.bottom + (next.bottom - from.bottom) * eased });
        if (progress < 1) motionFrame = requestAnimationFrame(animate);
      };
      motionFrame = requestAnimationFrame(animate);
    }
    const mutations = new MutationObserver(schedule);
    mutations.observe(globalThis.document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
    const unsubscribe = useEditorStore.subscribe(schedule);
    window.addEventListener('resize', schedule);
    measure();
    return () => {
      cancelAnimationFrame(measureFrame); cancelAnimationFrame(motionFrame);
      mutations.disconnect(); resize.disconnect(); unsubscribe();
      window.removeEventListener('resize', schedule);
    };
  }, [container]);
}
