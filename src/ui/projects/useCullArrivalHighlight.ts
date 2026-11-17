import { useEffect, useRef, useState } from 'react';

/** A steady, brief outline makes a changed photo visible without animating its pixels. */
export function useCullArrivalHighlight(documentId: string | null): boolean {
  const previous = useRef(documentId);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  useEffect(() => {
    if (previous.current === documentId) return;
    previous.current = documentId;
    setHighlightedId(documentId);
    const timer = setTimeout(() => setHighlightedId(null), 700);
    return () => clearTimeout(timer);
  }, [documentId]);
  return documentId !== null && highlightedId === documentId;
}
