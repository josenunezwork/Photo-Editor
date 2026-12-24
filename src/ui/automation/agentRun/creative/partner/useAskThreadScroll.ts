import { useEffect, useState } from 'react';

/** `covers`: the Latest pill's place at the scroller's foot is over controls marked `data-ask-pill-avoid`. */
export interface AskThreadScroll { above: boolean; below: boolean; unseen: boolean; covers: boolean }

const ABOVE_PX = 8;
const BELOW_PX = 48;
/** A thread that overflows by less than this is read with a nudge; the pill would only cover one of its lines. */
const SHORT_THREAD_PX = 96;
const NEW_ROW = '[data-ask-row-id], [data-ask-reply]';
const IDLE: AskThreadScroll = { above: false, below: false, unseen: false, covers: false };
/** Controls the pill must never sit on (the Send card's action row): the pill hides while one crosses its band. */
const PILL_AVOID = '[data-ask-pill-avoid]';
/** The band the pill occupies above the scroller's bottom edge: its 8 px offset, its 24 px height and a 4 px margin. */
const PILL_BAND_PX = 36;

function pillCovers(scroller: HTMLElement): boolean {
  const avoid = scroller.querySelectorAll<HTMLElement>(PILL_AVOID);
  if (avoid.length === 0) return false;
  const edge = scroller.getBoundingClientRect().bottom;
  for (const element of avoid) {
    const rect = element.getBoundingClientRect();
    if (rect.height > 0 && rect.top < edge && rect.bottom > edge - PILL_BAND_PX) return true;
  }
  return false;
}

function addedRow(nodes: NodeList): boolean {
  for (const node of nodes) {
    if (node instanceof HTMLElement && (node.matches(NEW_ROW) || node.querySelector(NEW_ROW))) return true;
  }
  return false;
}

/**
 * What the thread's scroller has out of sight, from its own metrics. `unseen` is true only for a row or reply added
 * while the reader was away from the bottom; reaching the bottom clears it. A passive listener and a resize observer
 * keep it current without reading layout anywhere else.
 *
 * A reader at the bottom stays there when the scroller itself shrinks (a mark's chip or a longer draft grows the
 * composer under it): without that, the newest row's controls slid under the composer's edge and the Latest pill sat
 * on the row above. Someone who scrolled up is left where they are.
 */
export function useAskThreadScroll(scroller: HTMLElement | null): AskThreadScroll {
  const [state, setState] = useState<AskThreadScroll>(IDLE);
  useEffect(() => {
    if (!scroller) { setState(IDLE); return; }
    let unseen = false;
    /** Whether the newest turn is far enough away, in a thread long enough, to offer a way to it. */
    const newestAway = () => distance() > BELOW_PX && scroller.scrollHeight - scroller.clientHeight > SHORT_THREAD_PX;
    const distance = () => scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    let atBottom = distance() <= BELOW_PX;
    const measure = () => {
      const above = scroller.scrollTop > ABOVE_PX;
      const below = newestAway();
      if (!below) unseen = false;
      const covers = below && pillCovers(scroller);
      setState(prev => prev.above === above && prev.below === below && prev.unseen === unseen && prev.covers === covers ? prev
        : { above, below, unseen, covers });
    };
    // Rows glide into place by transform, which no observer reports: what was measured under way is measured again at rest.
    let settling = false;
    const measureAtRest = () => {
      if (settling || typeof scroller.getAnimations !== 'function') return;
      const moving = scroller.getAnimations({ subtree: true }).filter(animation => animation.effect?.getComputedTiming().endTime !== Infinity);
      if (moving.length === 0) return;
      settling = true;
      void Promise.allSettled(moving.map(animation => animation.finished)).then(() => {
        settling = false;
        if (scroller.isConnected && !stopped) measure();
      });
    };
    let stopped = false;
    // The rows can shrink (a card closes, a note folds away) with no scroll and no change of the scroller's own size.
    const content = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    const watchContent = () => {
      content?.disconnect();
      for (const child of scroller.children) content?.observe(child);
    };
    const mutations = new MutationObserver(records => {
      const below = distance() > BELOW_PX;
      if (below && records.some(record => addedRow(record.addedNodes))) unseen = true;
      // Rows that arrive under a reader end their stay at the bottom, so a later resize does not pull them down.
      atBottom = !below;
      watchContent();
      measure();
      measureAtRest();
    });
    mutations.observe(scroller, { childList: true, subtree: true });
    const resized = () => {
      if (atBottom && distance() > 0) scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight;
      measure();
    };
    const scrolled = () => { atBottom = distance() <= BELOW_PX; measure(); };
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(resized) : null;
    resize?.observe(scroller);
    watchContent();
    scroller.addEventListener('scroll', scrolled, { passive: true });
    measure();
    return () => {
      stopped = true;
      scroller.removeEventListener('scroll', scrolled);
      mutations.disconnect();
      resize?.disconnect();
      content?.disconnect();
    };
  }, [scroller]);
  return state;
}
