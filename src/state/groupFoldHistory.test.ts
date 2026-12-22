import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, findLayerById } from '@/model/Layer';

import { documentMatchesHistoryCheckpoint, useEditorStore } from './editorStore';

const state = () => useEditorStore.getState();
const size = { width: 4, height: 4 };
const collapsed = (id: string) => findLayerById(state().document!.layers, id)!.collapsed;
const labels = () => state().history.undoStack.map((command) => command.label);

describe('folding a layer group is view state', () => {
  beforeEach(() => {
    state().setDocument(createDocument({
      ...size, name: 'Groups', activeLayerId: 'base',
      layers: [
        createRasterLayer({ ...size, id: 'base', name: 'Base' }),
        createGroupLayer({ ...size, id: 'a', name: 'A', collapsed: false }),
        createRasterLayer({ ...size, id: 'in-a', name: 'In A', parentId: 'a' }),
        createGroupLayer({ ...size, id: 'b', name: 'B', collapsed: false }),
        createRasterLayer({ ...size, id: 'in-b', name: 'In B', parentId: 'b' }),
      ],
    }));
  });
  afterEach(() => state().setDocument(null));

  it.each([
    ['one group', () => state().toggleGroupCollapsed('a')],
    ['every group', () => state().setAllGroupsCollapsed(true)],
  ])('folds %s without a History step, and leaves Redo and the saved mark alone', (_name, fold) => {
    state().setLayerName('base', 'Renamed');
    state().undo();
    const before = state();
    expect(before.dirty).toBe(false);
    expect(before.history.redoStack).toHaveLength(1);

    fold();

    expect(collapsed('a')).toBe(true);
    expect(state().history).toBe(before.history);
    expect(state().dirty).toBe(false);
    expect(state().document!.revision).toBe(before.document!.revision);
    expect(state().selectedLayerIds).toBe(before.selectedLayerIds);
    expect(documentMatchesHistoryCheckpoint(state().document, before.document)).toBe(true);

    state().redo();
    expect(findLayerById(state().document!.layers, 'base')!.name).toBe('Renamed');
    expect(state().history.redoStack).toHaveLength(0);
    expect(collapsed('a')).toBe(true);
  });

  it('keeps an unsaved document unsaved', () => {
    state().setLayerName('base', 'Renamed');
    state().toggleGroupCollapsed('a');
    expect(state().dirty).toBe(true);
    state().undo();
    expect(state().dirty).toBe(false);
  });

  it('keeps the folds the person sees through Undo, Redo and a History jump', () => {
    state().setLayerName('base', 'One');
    state().setLayerName('base', 'Two');
    state().toggleGroupCollapsed('a');
    state().setLayerName('base', 'Three');
    state().toggleGroupCollapsed('b');

    for (const step of ['undo', 'undo', 'undo', 'redo', 'redo', 'redo'] as const) {
      state()[step]();
      expect([collapsed('a'), collapsed('b')]).toEqual([true, true]);
    }
    expect(findLayerById(state().document!.layers, 'base')!.name).toBe('Three');
    state().jumpToHistory(-1);
    expect([collapsed('a'), collapsed('b')]).toEqual([true, true]);
    state().toggleGroupCollapsed('a');
    state().jumpToHistory(2);
    expect([collapsed('a'), collapsed('b')]).toEqual([false, true]);
    expect(labels()).toEqual(['Rename layer', 'Rename layer', 'Rename layer']);
  });

  it('still lets a layer added into a folded group open it, close it on Undo and open it again on Redo', () => {
    state().toggleGroupCollapsed('a');
    state().setActiveLayer('in-a');
    state().addLayer({ name: 'Added' });
    expect(collapsed('a')).toBe(false);
    state().undo();
    expect(collapsed('a')).toBe(true);
    state().redo();
    expect(collapsed('a')).toBe(false);
  });

  it('goes with the document into a retained tab and back', () => {
    state().toggleGroupCollapsed('a');
    const session = state().captureDocumentSession();
    state().setDocument(null);
    state().restoreDocumentSession(session);
    expect(collapsed('a')).toBe(true);
    expect(state().dirty).toBe(false);
  });
});
