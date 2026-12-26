import { useEffect, type RefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { registerPhotoColorSource } from '@/lib/color/photoColorSource';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import { useEditorStore } from '@/state/editorStore';
import { lendSeenPixelsAsync } from '@/ui/canvas/pixelOps/seenPixels';

import { documentPhotoThumbnail, documentUsedColors, photoMainColors } from './documentColors';

const loadPick = () => import('./photoColorPick');

/** Lets any color picker sample the photo and offer the document's own colors. */
export function usePhotoColorSource(compositorRef: RefObject<Compositor | null>, loupeRef: RefObject<HTMLElement | null>): void {
  useEffect(() => lendSeenPixelsAsync(
    (photo, rect, signal) => compositorRef.current?.readCompositeRegionPixelsSrgbAsync(photo, rect, signal) ?? Promise.resolve(null),
    (photo, maxEdge, signal) => compositorRef.current?.captureCompositeSampleAsync(photo, maxEdge, signal, undefined, true) ?? Promise.resolve(null),
  ), [compositorRef]);

  useEffect(() => registerPhotoColorSource({
    readColors: async () => {
      // A picker just opened: have its eyedropper ready for the first press.
      void loadPick();
      const { document, layerThumbnails } = useEditorStore.getState();
      const used = documentUsedColors(document);
      const thumbnail = documentPhotoThumbnail(document, layerThumbnails);
      return [...new Set([...used, ...(thumbnail ? await photoMainColors(thumbnail) : [])])];
    },
    canPick: () => {
      const state = useEditorStore.getState();
      return Boolean(state.document && !state.hubOpen && compositorRef.current && loupeRef.current
        && !window.document.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR));
    },
    pick: async (before, signal) => {
      const { pickPhotoColor } = await loadPick();
      const compositor = compositorRef.current, loupe = loupeRef.current;
      return compositor && loupe && !signal.aborted ? pickPhotoColor(compositor, loupe, before, signal) : null;
    },
  }), [compositorRef, loupeRef]);
}
