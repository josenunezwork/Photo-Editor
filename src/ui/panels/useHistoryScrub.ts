import { useEffect, useRef, useState, type RefObject } from 'react';

import { useEditorStore } from '@/state/editorStore';
import { currentHistoryIndex } from '@/state/history';

import { historyTimelineScrollports } from './historyTimelineScroll';

const START_PX = 4;
/** This close to the list's visible edge, the list scrolls under the pointer: faster the nearer it is. */
const EDGE_PX = 28;
const SCROLL_PX_PER_FRAME = 18;

interface HistoryScrubActions {
  /** False when something open on the canvas must be finished first; it has then told the person so. */
  admit: () => boolean;
  /** The step the drag ended on. It goes the way a click goes, so a refusal is explained once, at the release. */
  land: (index: number) => void;
}

interface Drag {
  readonly pointerId: number;
  readonly startY: number;
  readonly startIndex: number;
  readonly documentId: string;
  readonly epoch: number;
  y: number;
  target: number | null;
  /** The row under the pointer when the current one was pressed: it asks for nothing until the pointer leaves it. */
  resting: HTMLElement | null;
  running: boolean;
  blocked: boolean;
  frame: number;
}

const jumpOf = (row: HTMLElement) => Number(row.dataset.historyJump ?? row.dataset.historyIndex);

/** The bounds a person can see the timeline in, and the viewport that scrolls it. */
function visibleBounds(timeline: HTMLElement) {
  let top = -Infinity;
  let bottom = Infinity;
  let scrollport: HTMLElement | null = null;
  for (const viewport of historyTimelineScrollports(timeline)) {
    if (viewport === timeline) continue;
    const box = viewport.getBoundingClientRect();
    top = Math.max(top, box.top);
    bottom = Math.min(bottom, box.bottom);
    if (!scrollport && viewport.scrollHeight > viewport.clientHeight) scrollport = viewport;
  }
  return { top, bottom, scrollport };
}

function rowAt(timeline: HTMLElement, y: number): HTMLElement | null {
  let found: HTMLElement | null = null;
  for (const row of timeline.querySelectorAll<HTMLElement>('[data-history-index]')) {
    if (found && row.getBoundingClientRect().top > y) break;
    found = row;
  }
  return found;
}

/**
 * Press and drag along the timeline: the photo follows the row under the pointer. Every move is `jumpToHistory`,
 * so it is Undo and Redo and leaves no step of its own. At most one jump a frame: a heavy step skips rows rather
 * than queueing them. Touch keeps the drag for scrolling. Escape goes back to where the drag began.
 */
export function useHistoryScrub(timelineRef: RefObject<HTMLElement | null>, active: boolean, actions: HistoryScrubActions): boolean {
  const [scrubbing, setScrubbing] = useState(false);
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  useEffect(() => {
    const timeline = timelineRef.current;
    if (!timeline || !active) return undefined;
    const page = timeline.ownerDocument;
    let drag: Drag | null = null;

    const live = (held: Drag) => {
      const state = useEditorStore.getState();
      return state.document?.id === held.documentId && state.documentReplacementEpoch === held.epoch ? state : null;
    };
    const swallowClick = () => {
      const stop = (event: Event) => { event.preventDefault(); event.stopPropagation(); };
      window.addEventListener('click', stop, true);
      window.setTimeout(() => window.removeEventListener('click', stop, true), 0);
    };
    const end = () => {
      const held = drag;
      drag = null;
      page.removeEventListener('pointermove', move);
      page.removeEventListener('pointerup', up);
      page.removeEventListener('pointercancel', end);
      window.removeEventListener('blur', end);
      window.removeEventListener('keydown', key, true);
      if (!held?.running) return;
      window.cancelAnimationFrame(held.frame);
      if (timeline.hasPointerCapture(held.pointerId)) timeline.releasePointerCapture(held.pointerId);
      setScrubbing(false);
    };
    const land = (index: number) => {
      actionsRef.current.land(index);
      // The press left focus on the row it began on; the arrow keys go on from the row it ended on.
      window.requestAnimationFrame(() => {
        if (timeline.contains(page.activeElement)) timeline.querySelector<HTMLElement>('[aria-current="step"]')?.focus({ preventScroll: true });
      });
    };
    const aim = (held: Drag) => {
      const bounds = visibleBounds(timeline);
      const row = rowAt(timeline, Math.max(bounds.top + 1, Math.min(bounds.bottom - 1, held.y)));
      if (row === held.resting) return bounds;
      held.resting = null;
      held.target = row ? jumpOf(row) : null;
      return bounds;
    };
    const step = () => {
      const held = drag;
      if (!held) return;
      const state = live(held);
      if (!state) { end(); return; }
      const { top, bottom, scrollport } = aim(held);
      if (scrollport) {
        // No further than the list's own ends: what lies above and below it in the panel is not part of the drag.
        const list = timeline.getBoundingClientRect();
        const above = Math.min(1, (top + EDGE_PX - held.y) / EDGE_PX);
        const below = Math.min(1, (held.y - bottom + EDGE_PX) / EDGE_PX);
        if (above > 0) scrollport.scrollTop -= Math.min(Math.ceil(above * SCROLL_PX_PER_FRAME), Math.max(0, top - list.top));
        else if (below > 0) scrollport.scrollTop += Math.min(Math.ceil(below * SCROLL_PX_PER_FRAME), Math.max(0, list.bottom - bottom));
      }
      const target = held.target;
      if (target !== null && !held.blocked && target !== currentHistoryIndex(state.history)) {
        try {
          // A step still on disk arrives by itself. A draft that holds the jump back would hold every one back.
          held.blocked = state.jumpToHistory(target) === 'ran'
            && currentHistoryIndex(useEditorStore.getState().history) !== target;
        } catch { held.blocked = true; }
      }
      if (drag === held) held.frame = window.requestAnimationFrame(step);
    };
    const move = (event: PointerEvent) => {
      const held = drag;
      if (!held || event.pointerId !== held.pointerId) return;
      held.y = event.clientY;
      if (held.running || Math.abs(held.y - held.startY) < START_PX) return;
      if (!live(held) || !actionsRef.current.admit()) { end(); swallowClickOnRelease(); return; }
      held.running = true;
      try { timeline.setPointerCapture(held.pointerId); } catch { /* The document listeners carry the drag. */ }
      setScrubbing(true);
      step();
    };
    const swallowClickOnRelease = () => page.addEventListener('pointerup', swallowClick, { once: true });
    const up = (event: PointerEvent) => {
      const held = drag;
      if (!held || event.pointerId !== held.pointerId) return;
      if (!held.running) { end(); return; }
      held.y = event.clientY;
      aim(held);
      swallowClick();
      const target = live(held) ? held.target : null;
      end();
      if (target !== null) land(target);
    };
    const key = (event: KeyboardEvent) => {
      const held = drag;
      if (event.key !== 'Escape' || !held?.running) return;
      event.preventDefault();
      event.stopPropagation();
      const back = live(held) ? held.startIndex : null;
      end();
      swallowClickOnRelease();
      if (back !== null) land(back);
    };
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || event.pointerType === 'touch' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const row = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-history-index]') : null;
      const state = useEditorStore.getState();
      if (!row || !state.document) return;
      end();
      drag = {
        pointerId: event.pointerId, startY: event.clientY, y: event.clientY,
        startIndex: currentHistoryIndex(state.history),
        documentId: state.document.id, epoch: state.documentReplacementEpoch,
        target: null, resting: row.getAttribute('aria-current') === 'step' ? row : null,
        running: false, blocked: false, frame: 0,
      };
      page.addEventListener('pointermove', move);
      page.addEventListener('pointerup', up);
      page.addEventListener('pointercancel', end);
      window.addEventListener('blur', end);
      window.addEventListener('keydown', key, true);
    };
    timeline.addEventListener('pointerdown', down);
    return () => { timeline.removeEventListener('pointerdown', down); end(); };
  }, [active, timelineRef]);

  return scrubbing;
}
