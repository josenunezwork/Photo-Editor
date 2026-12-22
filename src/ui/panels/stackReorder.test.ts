import { describe, expect, it } from 'vitest';

import { useEditorStore } from '@/state/editorStore';

import { stackMoveTarget } from './stackReorder';

function activeLayer() {
  const document = useEditorStore.getState().document;
  const layer = document?.layers.find((candidate) => candidate.id === document.activeLayerId);

  if (!layer) {
    throw new Error('Expected an active layer');
  }

  return layer;
}

describe('stackMoveTarget', () => {
  const ids = ['a', 'b', 'c'];

  it('targets the previous sibling above when moving up', () => {
    expect(stackMoveTarget(ids, 1, 'up')).toEqual({ targetId: 'a', position: 'above' });
    expect(stackMoveTarget(ids, 2, 'up')).toEqual({ targetId: 'b', position: 'above' });
  });

  it('targets the next sibling below when moving down', () => {
    expect(stackMoveTarget(ids, 0, 'down')).toEqual({ targetId: 'b', position: 'below' });
    expect(stackMoveTarget(ids, 1, 'down')).toEqual({ targetId: 'c', position: 'below' });
  });

  it('returns null at the stack boundaries so the button disables', () => {
    expect(stackMoveTarget(ids, 0, 'up')).toBeNull();
    expect(stackMoveTarget(ids, 2, 'down')).toBeNull();
  });

  it('returns null for out-of-range indices', () => {
    expect(stackMoveTarget(ids, -1, 'up')).toBeNull();
    expect(stackMoveTarget(ids, 3, 'down')).toBeNull();
    expect(stackMoveTarget([], 0, 'up')).toBeNull();
  });
});

describe('stackMoveTarget drives effect-stack keyboard reorder', () => {
  it('moves an effect up and down one step through the real store action', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().addEffectToActiveLayer('levels');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    const [first, second, third] = activeLayer().effects;

    if (!first || !second || !third) {
      throw new Error('Expected three effects');
    }

    // Move the middle effect up (as the Move Up button does): targets the previous sibling.
    const upIds = activeLayer().effects.map((effect) => effect.id);
    const up = stackMoveTarget(upIds, 1, 'up');
    expect(up).toEqual({ targetId: first.id, position: 'above' });
    useEditorStore.getState().reorderEffect(layerId, second.id, up!.targetId, up!.position);
    expect(activeLayer().effects.map((effect) => effect.id)).toEqual([second.id, first.id, third.id]);

    // Move the same effect (now at index 0) down one step via the Move Down button path.
    const downIds = activeLayer().effects.map((effect) => effect.id);
    const down = stackMoveTarget(downIds, 0, 'down');
    expect(down).toEqual({ targetId: first.id, position: 'below' });
    useEditorStore.getState().reorderEffect(layerId, second.id, down!.targetId, down!.position);
    expect(activeLayer().effects.map((effect) => effect.id)).toEqual([first.id, second.id, third.id]);

    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Reorder adjustments');
  });
});

describe('stackMoveTarget drives layer-style keyboard reorder', () => {
  it('moves a layer style up one step through the real store action', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addLayerStyle('drop-shadow');
    useEditorStore.getState().addLayerStyle('stroke');
    const [shadow, stroke] = activeLayer().styles;

    if (!shadow || !stroke) {
      throw new Error('Expected two layer styles');
    }

    const ids = activeLayer().styles.map((style) => style.id);
    // Move Up is disabled for the top style; the second style can move up.
    expect(stackMoveTarget(ids, 0, 'up')).toBeNull();
    const up = stackMoveTarget(ids, 1, 'up');
    expect(up).toEqual({ targetId: shadow.id, position: 'above' });
    useEditorStore.getState().reorderLayerStyle(layerId, stroke.id, up!.targetId, up!.position);

    expect(activeLayer().styles.map((style) => style.id)).toEqual([stroke.id, shadow.id]);
  });
});
