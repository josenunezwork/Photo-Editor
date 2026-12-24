import { useEffect } from 'react';

import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

/** Presentation selection waits for native admission and never crosses its captured document. */
export function useInspectorEffectSelection(document: Document | null, layer: Layer | null, selectedId: string | null) {
  useEffect(() => {
    const node = layer?.effects[0];
    if (!document || !layer || selectedId || !node) return;
    const epoch = useEditorStore.getState().documentReplacementEpoch;
    let frame: number | null = null;
    const select = () => {
      const state = useEditorStore.getState();
      if (state.document !== document || state.documentReplacementEpoch !== epoch || state.activeLayerId !== layer.id
        || state.document.layers.find((entry) => entry.id === layer.id) !== layer
        || layer.effects[0] !== node || state.selectedEffectId !== null) return;
      try {
        state.assertDocumentTransitionIdle();
        state.assertDocumentMutationAuthority();
      } catch {
        frame = window.requestAnimationFrame(select);
        return;
      }
      state.selectEffect(node.id);
    };
    select();
    return () => { if (frame !== null) window.cancelAnimationFrame(frame); };
  }, [document, layer, selectedId]);
}
