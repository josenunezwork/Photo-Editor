import { useEffect, useRef, useState } from 'react';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';

/** Long enough that holding Shift and an arrow, or ticking a run of photos, is spoken once at the end. */
export const SELECTION_SPOKEN_AFTER_MS = 600;

/**
 * Speaks how many photos are selected, once the selection holds still. One photo picked alone is not spoken: its tile
 * already says it is pressed. Mounted while nothing is selected, since a live region that arrives with its words is
 * often not read, and the selection bar comes and goes.
 */
export function ProjectSelectionAnnouncer({ total, hidden }: { total: number; hidden: number }) {
  const [spoken, setSpoken] = useState('');
  const settled = useRef(total);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const before = settled.current;
      settled.current = total;
      if (total > 1 || (total === 1 && before > 1)) setSpoken(COPY.selected(total, hidden));
      else setSpoken(total === 0 && before > 1 ? COPY.selectionCleared : '');
    }, SELECTION_SPOKEN_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [total, hidden]);
  return <span aria-atomic="true" aria-live="polite" className="sr-only" data-project-selection-spoken="true" role="status">{spoken}</span>;
}
