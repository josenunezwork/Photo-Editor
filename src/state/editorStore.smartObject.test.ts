import { beforeEach, describe, expect, it } from 'vitest';

import type { Layer } from '@/model/Layer';

import { useEditorStore } from './editorStore';

function activeLayer(): Layer {
  const document = useEditorStore.getState().document;
  const layer = document?.layers.find((candidate) => candidate.id === document.activeLayerId);

  if (!layer) {
    throw new Error('Expected an active layer');
  }

  return layer;
}

function historyLabels(): string[] {
  return useEditorStore.getState().history.undoStack.map((command) => command.label);
}

beforeEach(() => {
  useEditorStore.setState({ resourceBridge: null, documentStartContext: null });
  useEditorStore.getState().newDocument(40, 30, 'transparent');
  useEditorStore.getState().clearHistory();
});

describe('editorStore.convertToSmartObject', () => {
  it('marks the active raster layer under its own history command', () => {
    useEditorStore.getState().convertToSmartObject();

    expect(activeLayer().smartObject).toEqual({ version: 1, name: expect.any(String) });
    expect(historyLabels()).toEqual(['Convert to Smart Object']);
  });

  it('leaves the pixels alone — this is a model-only marker', () => {
    const before = activeLayer();
    useEditorStore.getState().convertToSmartObject();
    const after = activeLayer();

    expect(after.sourceSize).toEqual(before.sourceSize);
    expect(after.size).toEqual(before.size);
    expect(after.offset).toEqual(before.offset);
  });

  it('restores an unmarked layer on undo', () => {
    useEditorStore.getState().convertToSmartObject();
    useEditorStore.getState().undo();

    expect(activeLayer()).not.toHaveProperty('smartObject');
  });

  it('is a no-op on a layer that is already a Smart Object', () => {
    useEditorStore.getState().convertToSmartObject();
    useEditorStore.getState().convertToSmartObject();

    expect(historyLabels()).toEqual(['Convert to Smart Object']);
  });

  it('refuses a locked layer', () => {
    const id = activeLayer().id;
    useEditorStore.getState().setLayerLocked(id, true);
    useEditorStore.getState().convertToSmartObject(id);

    expect(activeLayer()).not.toHaveProperty('smartObject');
  });
});

describe('editorStore.rasterizeSmartObject', () => {
  it('drops the marker under its own command and restores it on undo', () => {
    useEditorStore.getState().convertToSmartObject();
    useEditorStore.getState().rasterizeSmartObject();

    expect(activeLayer()).not.toHaveProperty('smartObject');
    expect(historyLabels()).toEqual(['Convert to Smart Object', 'Rasterize Smart Object']);

    useEditorStore.getState().undo();
    expect(activeLayer().smartObject).toBeDefined();
  });

  it('is a no-op on a layer that is not a Smart Object', () => {
    useEditorStore.getState().rasterizeSmartObject();
    expect(historyLabels()).toEqual([]);
  });
});
