import { useEffect, useState } from 'react';

export interface AskThreadScroll { above: boolean; below: boolean; unseen: boolean }

const ABOVE_PX = 8;
const BELOW_PX = 48;
const NEW_ROW = '[data-ask-row-id], [data-ask-reply]';
const IDLE: AskThreadScroll = { above: false, below: false, unseen: false };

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
    const distance = () => scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    let atBottom = distance() <= BELOW_PX;
    const measure = () => {
      const above = scroller.scrollTop > ABOVE_PX;
      const below = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > BELOW_PX;
      if (!below) unseen = false;
      setState(prev => prev.above === above && prev.below === below && prev.unseen === unseen ? prev : { above, below, unseen });
    };
    const mutations = new MutationObserver(records => {
      const below = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > BELOW_PX;
      if (below && records.some(record => addedRow(record.addedNodes))) unseen = true;
      // Rows that arrive under a reader end their stay at the bottom, so a later resize does not pull them down.
      atBottom = !below;
      measure();
    });
    mutations.observe(scroller, { childList: true, subtree: true });
    const resized = () => {
      if (atBottom && distance() > 0) scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight;
      measure();
    };
    const scrolled = () => { atBottom = distance() <= BELOW_PX; measure(); };
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(resized) : null;
    resize?.observe(scroller);
    scroller.addEventListener('scroll', scrolled, { passive: true });
    measure();
    return () => {
      scroller.removeEventListener('scroll', scrolled);
      mutations.disconnect();
      resize?.disconnect();
    };
  }, [scroller]);
  return state;
}
