import { useEffect, useRef } from 'react';

/**
 * The status told a screen reader until when the plan is out. The panel renders again at that moment (`useClockUntil`), and
 * this says once that it is over, in the words then on the card.
 */
export function useLimitOverAnnouncement(resetAt: number | null, overWords: string | null, announce: (words: string) => void): void {
  const waits = resetAt !== null && resetAt > Date.now();
  const waited = useRef(false);
  useEffect(() => {
    if (waits) { waited.current = true; return; }
    if (!waited.current) return;
    waited.current = false;
    if (resetAt !== null && overWords !== null) announce(overWords);
  }, [waits, resetAt, overWords, announce]);
}
