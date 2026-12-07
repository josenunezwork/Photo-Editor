import { useCallback, useEffect, useRef, useState } from 'react';

export const REVIEW_SEEN_RATIO = 0.6;
export const REVIEW_SEEN_DWELL_MS = 500;

/**
 * Tracks Ready cards a person has scrolled past in Review (at least 60% inside the
 * scroll viewport for 500 ms), focused, or opened in the inspector.
 *
 * Seen means scrolled past in the Review list, never full-size inspection, and never
 * restricts what Keep All Ready keeps.
 */
export function useProjectMethodReviewSeen() {
  const [seen, setSeen] = useState<ReadonlySet<number>>(() => new Set());
  const seenRef = useRef(new Set<number>());
  const elementsRef = useRef(new Map<Element, number>());
  const timersRef = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const observerRef = useRef<IntersectionObserver | null>(null);

  const clearTimer = useCallback((ordinal: number) => {
    const timer = timersRef.current.get(ordinal);
    if (timer === undefined) return;
    clearTimeout(timer);
    timersRef.current.delete(ordinal);
  }, []);

  const markSeen = useCallback((ordinal: number) => {
    clearTimer(ordinal);
    if (seenRef.current.has(ordinal)) return;
    seenRef.current.add(ordinal);
    setSeen(new Set(seenRef.current));
  }, [clearTimer]);

  const observe = useCallback((ordinal: number, element: HTMLElement): (() => void) | void => {
    if (typeof IntersectionObserver === 'undefined') return undefined;
    observerRef.current ??= new IntersectionObserver(entries => {
      for (const entry of entries) {
        const entryOrdinal = elementsRef.current.get(entry.target);
        if (entryOrdinal === undefined || seenRef.current.has(entryOrdinal)) continue;
        if (entry.isIntersecting && entry.intersectionRatio >= REVIEW_SEEN_RATIO) {
          if (!timersRef.current.has(entryOrdinal)) {
            timersRef.current.set(entryOrdinal, setTimeout(() => {
              timersRef.current.delete(entryOrdinal);
              markSeen(entryOrdinal);
            }, REVIEW_SEEN_DWELL_MS));
          }
        } else {
          clearTimer(entryOrdinal);
        }
      }
    }, { threshold: [REVIEW_SEEN_RATIO] });
    const observer = observerRef.current;
    elementsRef.current.set(element, ordinal);
    observer.observe(element);
    return () => {
      clearTimer(ordinal);
      if (elementsRef.current.get(element) === ordinal) elementsRef.current.delete(element);
      observer.unobserve(element);
    };
  }, [clearTimer, markSeen]);

  useEffect(() => () => {
    for (const timer of timersRef.current.values()) clearTimeout(timer);
    timersRef.current.clear();
    elementsRef.current.clear();
    observerRef.current?.disconnect();
    observerRef.current = null;
  }, []);

  return { seen, markSeen, observe };
}
