import { useEffect } from 'react';

import { editorSurfaceKeysSuspended } from '@/lib/shell/keymap';

import { addCanvasKeyListener } from './canvasKeyListener';

interface PlacementState {
  readonly annotationPlacementActive: boolean;
  readonly pixelProvenancePlacementActive: boolean;
  readonly setAnnotationPlacementActive: (active: boolean) => void;
  readonly setPixelProvenancePlacementActive: (active: boolean) => void;
}

/** Escape ends placing a note or asking about a pixel. */
export function useEscapeCancelsPlacement({
  annotationPlacementActive,
  pixelProvenancePlacementActive,
  setAnnotationPlacementActive,
  setPixelProvenancePlacementActive,
}: PlacementState): void {
  useEffect(() => {
    if (!annotationPlacementActive && !pixelProvenancePlacementActive) {
      return undefined;
    }

    const cancelPlacement = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !editorSurfaceKeysSuspended()) {
        setAnnotationPlacementActive(false);
        setPixelProvenancePlacementActive(false);
      }
    };
    return addCanvasKeyListener(window, 'keydown', cancelPlacement);
  }, [annotationPlacementActive, pixelProvenancePlacementActive, setAnnotationPlacementActive, setPixelProvenancePlacementActive]);
}
