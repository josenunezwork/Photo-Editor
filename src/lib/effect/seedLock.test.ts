import { afterEach, describe, expect, it } from 'vitest';

import { useEditorStore } from '@/state/editorStore';

import { isSeedLocked, setSeedLocked } from './seedLock';

afterEach(() => useEditorStore.getState().setDocument(null));

function noiseNode() {
  useEditorStore.getState().newDocument(40, 30, 'transparent');
  useEditorStore.getState().addEffectToActiveLayer('noise-rgb');
  const layerId = useEditorStore.getState().document!.activeLayerId!;
  const nodeId = useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.id;
  const params = () => useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.params;
  return { layerId, nodeId, params };
}

describe('a locked seed through Reset', () => {
  it('keeps the seed while locked, resets everything else, and returns to the default once unlocked', () => {
    const { layerId, nodeId, params } = noiseNode();
    useEditorStore.getState().setEffectParam(layerId, nodeId, 'seed', 7777);
    useEditorStore.getState().setEffectParam(layerId, nodeId, 'red', 0.9);
    setSeedLocked(nodeId, true);
    expect(isSeedLocked(nodeId)).toBe(true);
    useEditorStore.getState().resetEffectParams(layerId, nodeId);
    expect(params().seed).toBe(7777);
    expect(params().red).toBe(0.2);
    setSeedLocked(nodeId, false);
    useEditorStore.getState().resetEffectParams(layerId, nodeId);
    expect(params().seed).toBe(1531);
  });

  it('spends no history entry when only a locked seed differs from the defaults', () => {
    const { layerId, nodeId } = noiseNode();
    useEditorStore.getState().setEffectParam(layerId, nodeId, 'seed', 7777);
    setSeedLocked(nodeId, true);
    useEditorStore.getState().clearHistory();
    useEditorStore.getState().resetEffectParams(layerId, nodeId);
    expect(useEditorStore.getState().history.undoStack.length).toBe(0);
    setSeedLocked(nodeId, false);
  });
});
