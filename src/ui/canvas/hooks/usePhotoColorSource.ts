import { useEffect, type RefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { registerPhotoColorSource } from '@/lib/color/photoColorSource';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import { useEditorStore } from '@/state/editorStore';

import { documentPhotoThumbnail, documentUsedColors, photoMainColors } from './documentColors';

/** Lets any color picker sample the photo and offer the document's own colors. */
export function usePhotoColorSource(compositorRef: RefObject<Compositor | null>, loupeRef: RefObject<HTMLElement | null>): void {
  useEffect(() => registerPhotoColorSource({
    readColors: async () => {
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
      const { pickPhotoColor } = await import('./photoColorPick');
      const compositor = compositorRef.current, loupe = loupeRef.current;
      return compositor && loupe && !signal.aborted ? pickPhotoColor(compositor, loupe, before, signal) : null;
    },
  }), [compositorRef, loupeRef]);
}
