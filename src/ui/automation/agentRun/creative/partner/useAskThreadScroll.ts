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
 */
export function useAskThreadScroll(scroller: HTMLElement | null): AskThreadScroll {
  const [state, setState] = useState<AskThreadScroll>(IDLE);
  useEffect(() => {
    if (!scroller) { setState(IDLE); return; }
    let unseen = false;
    const measure = () => {
      const above = scroller.scrollTop > ABOVE_PX;
      const below = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > BELOW_PX;
      if (!below) unseen = false;
      setState(prev => prev.above === above && prev.below === below && prev.unseen === unseen ? prev : { above, below, unseen });
    };
    const mutations = new MutationObserver(records => {
      const below = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > BELOW_PX;
      if (below && records.some(record => addedRow(record.addedNodes))) unseen = true;
      measure();
    });
    mutations.observe(scroller, { childList: true, subtree: true });
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    resize?.observe(scroller);
    scroller.addEventListener('scroll', measure, { passive: true });
    measure();
    return () => {
      scroller.removeEventListener('scroll', measure);
      mutations.disconnect();
      resize?.disconnect();
    };
  }, [scroller]);
  return state;
}
