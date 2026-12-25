import { useEffect, useState } from 'react';

import { hasOp } from '@/engine/ops/registry';
import { effectName } from '@/lib/effect/effectName';
import { INITIAL_TRANSIENT_RENDER_REVISION } from '@/lib/layer/layerBlendPreview';
import { isLocalShortcutBoundary, shouldIgnoreGlobalEditorKeymapEvent } from '@/lib/shell/keymap';
import { isStandardEditableTarget } from '@/lib/shell/shortcutBoundaries';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';

export interface AdjustmentBeforePeek {
  source: Document;
  before: Document;
  label: string;
  nodeId: string;
}

/** This projection is display-only; the stored node and its enabled flag keep their identity. */
export function adjustmentBeforePeek(source: Document, nodeId: string): AdjustmentBeforePeek | null {
  const layer = source.layers.find(layer => layer.id === source.activeLayerId);
  const node = layer?.effects.find(node => node.id === nodeId && node.enabled);
  if (!layer || !node || !hasOp(node.type)) return null;
  return {
    source, nodeId, label: effectName(node),
    before: { ...source, revision: INITIAL_TRANSIENT_RENDER_REVISION,
      layers: source.layers.map(entry => entry === layer
        ? { ...entry, effects: entry.effects.map(effect => effect === node ? { ...effect, enabled: false } : effect) }
        : entry) },
  };
}

/** Shift+Backslash complements the global all-effects peek without borrowing document authority. */
export function useAdjustmentBeforePeek(document: Document | null, selectedEffectId: string | null, peeking: boolean): AdjustmentBeforePeek | null {
  const [peek, setPeek] = useState<AdjustmentBeforePeek | null>(null);
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.code !== 'Backslash' || !event.shiftKey || event.repeat || event.ctrlKey || event.metaKey || event.altKey
        || event.defaultPrevented || event.isComposing || isStandardEditableTarget(event.target)
        || isLocalShortcutBoundary(event.target) || shouldIgnoreGlobalEditorKeymapEvent(event)) return;
      const state = useEditorStore.getState();
      if (!state.document || !state.selectedEffectId || state.compareEffectsPeek) return;
      const next = adjustmentBeforePeek(state.document, state.selectedEffectId);
      if (!next) return;
      state.setCompareEffectsPeek(true);
      if (!useEditorStore.getState().compareEffectsPeek) return;
      setPeek(next);
      event.preventDefault();
    };
    const clear = () => setPeek(null);
    const up = (event: KeyboardEvent) => { if (event.code === 'Backslash') clear(); };
    const removeDown = addCanvasKeyListener(window, 'keydown', down);
    const removeUp = addCanvasKeyListener(window, 'keyup', up, { runsBehindHub: 'ends a peek when Backslash is let go; changes nothing' });
    window.addEventListener('blur', clear);
    return () => {
      removeDown();
      removeUp();
      window.removeEventListener('blur', clear);
    };
  }, []);
  useEffect(() => {
    if (!peek) return;
    if (!peeking || peek.source !== document || peek.nodeId !== selectedEffectId) {
      setPeek(null);
      if (peeking) useEditorStore.getState().setCompareEffectsPeek(false);
    }
  }, [document, peeking, peek, selectedEffectId]);
  return peeking && peek?.source === document && peek.nodeId === selectedEffectId ? peek : null;
}
