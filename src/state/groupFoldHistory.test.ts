import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, findLayerById } from '@/model/Layer';

import { documentMatchesHistoryCheckpoint, useEditorStore, verifiedUndoCommandForDocument } from './editorStore';
import { createGroupFoldHistory } from './groupFoldHistory';
import { createHistoryState } from './history';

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

  it('keeps the receipt Ask restores its draft by when a Keep is undone after a fold', () => {
    const before = state().document!;
    const install = vi.fn(), remove = vi.fn();
    state().commitCompletedDocumentResourceCommand('Ask edit', before, {
      ...before, layers: [...before.layers, createRasterLayer({ ...size, id: 'kept', name: 'Kept' })],
    }, install, remove, undefined, 64);
    const keep = state().history.undoStack.at(-1)!;
    state().toggleGroupCollapsed('a');

    for (let round = 1; round <= 2; round += 1) {
      state().undo();
      expect(collapsed('a')).toBe(true);
      expect(findLayerById(state().document!.layers, 'kept')).toBeUndefined();
      expect(state().history.redoStack).toEqual([keep]);
      expect(state().dirty).toBe(false);
      expect(verifiedUndoCommandForDocument(state().document, state().history)).toBe(keep);
      state().redo();
      expect(collapsed('a')).toBe(true);
      expect(findLayerById(state().document!.layers, 'kept')).toBeTruthy();
      expect(state().history.undoStack).toEqual([keep]);
      expect([install.mock.calls.length, remove.mock.calls.length]).toEqual([round, round]);
    }
  });

  it('puts a deleted group back as it was folded, and ignores folds of a group that is gone', () => {
    state().setLayerName('base', 'One');
    state().toggleGroupCollapsed('b');
    state().setActiveLayer('b');
    state().deleteActiveLayer();
    expect(findLayerById(state().document!.layers, 'b')).toBeUndefined();
    state().undo();
    expect(collapsed('b')).toBe(true);
    state().undo();
    expect(collapsed('b')).toBe(true);
    state().redo();
    state().redo();
    expect(findLayerById(state().document!.layers, 'b')).toBeUndefined();
    expect(state().history.redoStack).toHaveLength(0);
  });

  it('forgets the folds of a closed document and no other', () => {
    const memory = createGroupFoldHistory();
    const open = state().document!;
    const folded = { ...open, layers: open.layers.map((layer) => (layer.id === 'a' ? { ...layer, collapsed: true } : layer)) };
    const other = { ...folded, id: 'other' };
    const command = { label: 'Rename', do: () => {}, undo: () => {} };
    memory.record(createHistoryState(), command);
    memory.fold(open, folded);
    memory.fold({ ...open, id: 'other' }, other);
    memory.forget(open.id);
    expect(memory.keep(command, open)).toBe(open);
    expect(findLayerById(memory.keep(command, { ...open, id: 'other' }).layers, 'a')!.collapsed).toBe(true);
  });
});
