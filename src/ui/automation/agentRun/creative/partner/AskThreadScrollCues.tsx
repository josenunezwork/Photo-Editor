import { useCallback, useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import './askThread.css';
import { ASK_THREAD_SCROLL_COPY } from './askThreadScrollCopy';
import { useAskThreadScroll } from './useAskThreadScroll';
import { MOTION_MS } from '@/ui/primitives/motion';

const MO = { exit: MOTION_MS.exit } as const;

/**
 * Mounted as the last child of the thread's scroller: it fades the top edge while more lies above and offers a
 * "Latest" pill while the newest turn is out of sight, except over controls marked `data-ask-pill-avoid`. It takes no room (a zero-height sticky strip), never moves
 * focus, and finds its scroller as its parent.
 */
export function AskThreadScrollCues({ active }: { active: boolean }) {
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const ref = useCallback((node: HTMLElement | null) => { setScroller(node?.parentElement ?? null); }, []);
  const reduced = usePrefersReducedMotion();
  const { above, below, unseen, covers } = useAskThreadScroll(active ? scroller : null);
  // Over a marked action row (the Send card's buttons) the pill stands aside; scrolling on brings it back.
  const visible = active && below && !covers;
  const [present, setPresent] = useState(false);

  useEffect(() => {
    if (!scroller) return;
    if (active && above) scroller.setAttribute('data-ask-thread-above', 'true');
    else scroller.removeAttribute('data-ask-thread-above');
    return () => scroller.removeAttribute('data-ask-thread-above');
  }, [scroller, active, above]);

  useEffect(() => {
    if (visible) { setPresent(true); return; }
    if (reduced) { setPresent(false); return; }
    const timer = window.setTimeout(() => setPresent(false), MO.exit);
    return () => window.clearTimeout(timer);
  }, [visible, reduced]);

  const toLatest = () => {
    if (!scroller) return;
    const top = scroller.scrollHeight;
    if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ top, behavior: reduced ? 'auto' : 'smooth' });
    else scroller.scrollTop = top;
  };

  return <div ref={ref} data-ask-thread-cues="true" className="pointer-events-none sticky bottom-0 z-10 h-0 shrink-0">
    {present || visible ? <div className="absolute inset-x-0 bottom-2 flex justify-center">
      <button type="button" data-ask-latest-pill="true" data-state={visible ? 'open' : 'closed'} tabIndex={visible ? 0 : -1} aria-hidden={visible ? undefined : true}
        aria-label={unseen ? ASK_THREAD_SCROLL_COPY.latestUnseen : ASK_THREAD_SCROLL_COPY.latest} onClick={toLatest}
        className="btn focus-ring mo-press floating-material pointer-events-auto inline-flex h-6 items-center gap-1.5 rounded-full border border-border px-2 text-secondary hover:text-primary">
        {unseen ? <span data-ask-latest-dot="true" aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--ask)' }} /> : null}
        <ChevronDown aria-hidden="true" size={12} strokeWidth={1.5} absoluteStrokeWidth />
      </button>
    </div> : null}
  </div>;
}
