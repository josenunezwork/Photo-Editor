import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useEditorStore } from './editorStore';

const store = () => useEditorStore.getState();
const effects = () => store().document!.layers[0]!.effects;

beforeEach(() => {
  store().newDocument(40, 30, 'white');
  store().addEffectToActiveLayer('exposure');
  store().addEffectToActiveLayer('vibrance');
  store().clearHistory();
});
afterEach(() => store().setDocument(null));

describe('setEffectsOpacity', () => {
  it('does nothing without a document', () => {
    store().setDocument(null);
    expect(() => store().setEffectsOpacity('missing', [{ nodeId: 'missing', opacity: 0.5 }])).not.toThrow();
    expect(store().document).toBeNull();
    expect(store().history.undoStack).toHaveLength(0);
  });

  it('clamps all requested values in one reversible command per press without coalescing', () => {
    const before = store().document;
    const [first, second] = effects();
    store().setEffectsOpacity(store().activeLayerId!, [{ nodeId: first!.id, opacity: -1 }, { nodeId: second!.id, opacity: 2 }]);
    expect(effects().map((effect) => effect.opacity)).toEqual([0, 1]);
    expect(store().history.undoStack.map((command) => command.label)).toEqual(['Change opacity of 2 effects']);
    store().setEffectsOpacity(store().activeLayerId!, [{ nodeId: first!.id, opacity: 0.3 }, { nodeId: second!.id, opacity: 0.4 }]);
    expect(store().history.undoStack).toHaveLength(2);
    store().undo();
    expect(effects().map((effect) => effect.opacity)).toEqual([0, 1]);
    store().undo();
    expect(store().document!.layers).toEqual(before!.layers);
    store().redo();
    expect(effects().map((effect) => effect.opacity)).toEqual([0, 1]);
  });

  it.each(['missing', 'duplicate', 'nan', 'empty', 'layer'] as const)('refuses %s targets atomically', (kind) => {
    const before = store().document;
    const id = effects()[0]!.id;
    const values = kind === 'empty' ? [] : [{ nodeId: id, opacity: 0.5 }, {
      nodeId: kind === 'missing' ? 'missing' : kind === 'duplicate' ? id : effects()[1]!.id,
      opacity: kind === 'nan' ? NaN : 0.2,
    }];
    store().setEffectsOpacity(kind === 'layer' ? 'missing' : store().activeLayerId!, values);
    expect(store().document).toBe(before);
    expect(store().history.undoStack).toHaveLength(0);
  });

});
