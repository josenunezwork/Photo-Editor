import { useCallback, useRef, useState } from 'react';

import { readCullZoomPosition, type CullZoomPointerState, type CullZoomPosition } from './CullPreviewCanvas';

const CENTER_POSITION: CullZoomPosition = { normX: 0.5, normY: 0.5 };

export function useCullPaneZoom(documentId: string | null) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<CullZoomPointerState>({ hover: null, click: null });
  const [zoom, setZoom] = useState<{ documentId: string; position: CullZoomPosition | null } | null>(null);
  const zoomed = zoom !== null && zoom.documentId === documentId;
  const position = zoomed ? zoom.position : null;
  const toggle = useCallback(() => {
    if (documentId !== null) {
      setZoom((previous) => previous?.documentId === documentId ? null : { documentId, position: null });
    }
  }, [documentId]);
  const setZoomed = useCallback((on: boolean) => {
    if (documentId !== null) {
      setZoom((previous) => !on ? null : previous?.documentId === documentId ? previous : { documentId, position: null });
    }
  }, [documentId]);
  const capture = useCallback((showingDisplayFallback: boolean) => {
    if (!zoomed) return null;
    // A scaled proxy can clamp a carried view before the native pixels arrive.
    if (showingDisplayFallback && position) return position;
    return readCullZoomPosition(viewportRef.current) ?? position ?? CENTER_POSITION;
  }, [position, zoomed]);
  const moveTo = useCallback((nextId: string | null, nextPosition: CullZoomPosition | null) => {
    pointerRef.current.click = null;
    setZoom(nextId !== null && nextPosition !== null ? { documentId: nextId, position: nextPosition } : null);
  }, []);

  return { viewportRef, pointerRef, capture, moveTo, position, setZoomed, toggle, zoomed };
}
