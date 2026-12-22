import { useCallback, useEffect, useRef, useState } from 'react';

/** How long a dragged layer rests on a closed group before the group opens, as folders do in a file list. */
export const SPRING_OPEN_MS = 600;
const NONE: ReadonlySet<string> = new Set();

/**
 * Groups a drag holds open. This is only how the panel draws them: writing `collapsed` would add a History step and,
 * being a change to the document, end the drag.
 */
export function useSpringOpenGroups() {
  const [openIds, setOpenIds] = useState(NONE);
  const waiting = useRef<{ id: string; timer: number } | null>(null);
  const hover = useCallback((groupId: string | null) => {
    if (waiting.current?.id === groupId) return;
    if (waiting.current) window.clearTimeout(waiting.current.timer);
    waiting.current = groupId === null ? null : {
      id: groupId,
      timer: window.setTimeout(() => {
        waiting.current = null;
        setOpenIds((current) => new Set(current).add(groupId));
      }, SPRING_OPEN_MS),
    };
  }, []);
  const close = useCallback(() => { hover(null); setOpenIds(NONE); }, [hover]);
  useEffect(() => () => hover(null), [hover]);
  return { openIds, hover, close };
}

export type SpringOpenGroups = ReturnType<typeof useSpringOpenGroups>;
