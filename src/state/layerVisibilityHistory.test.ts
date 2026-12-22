import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer, findLayerById } from '@/model/Layer';
import { useEditorStore } from './editorStore';
import { showsSameLayers } from './layerVisibilityHistory';

const state = () => useEditorStore.getState();
const size = { width: 4, height: 4 };
const visible = (id: string) => findLayerById(state().document!.layers, id)?.visible;
const nameOf = (id: string) => findLayerById(state().document!.layers, id)?.name;
const labels = () => state().history.undoStack.map((command) => command.label);
const hide = (id: string) => state().setLayerVisibility(id, false, false);
const show = (id: string) => state().setLayerVisibility(id, true, false);

function openDocument(): void {
  state().setDocument(createDocument({
    ...size, name: 'Eyes', activeLayerId: 'paint',
    layers: [
      createRasterLayer({ ...size, id: 'base', name: 'Base' }),
      createGroupLayer({ ...size, id: 'group', name: 'Group' }),
      createRasterLayer({ ...size, id: 'inside', name: 'Inside', parentId: 'group' }),
      createRasterLayer({ ...size, id: 'paint', name: 'Paint' }),
    ],
  }));
}

/** A brush stroke as the canvas commits one: pixels only, the document's layers untouched. */
function paint(options?: Parameters<ReturnType<typeof state>['commitCompletedResourceCommand']>[5]) {
  const redo = vi.fn(), undo = vi.fn();
  state().commitCompletedResourceCommand('Brush stroke', redo, undo, undefined, 64, options);
  return { redo, undo };
}

describe('showing or hiding a layer is not a History step', () => {
  beforeEach(openDocument);
  afterEach(() => state().setDocument(null));

  it.each<[string, () => void, string[]]>([
    ['one eye', () => hide('base'), ['base']],
    ['a group', () => hide('group'), ['group']],
    ['a drag across eyes', () => state().setLayerVisibility('base', false, ['base', 'inside']), ['base', 'inside']],
    ['Show Only This Layer', () => state().isolateLayerVisibility('paint'), ['base', 'group', 'inside']],
  ])('%s: no step, Redo kept, a new revision, unsaved', (_name, change, hidden) => {
    state().setLayerName('base', 'Renamed');
    state().undo();
    const before = state();
    expect(before.dirty).toBe(false);

    change();

    expect(state().document!.layers.filter((layer) => !layer.visible).map((layer) => layer.id)).toEqual(hidden);
    expect(state().history).toBe(before.history);
    expect(state().document!.revision).toBe(before.document!.revision + 1);
    expect(state().dirty).toBe(true);
    expect(state().selectedLayerIds).toBe(before.selectedLayerIds);

    state().redo();
    expect(nameOf('base')).toBe('Renamed');
    expect(state().document!.layers.filter((layer) => !layer.visible).map((layer) => layer.id)).toEqual(hidden);
  });

  it('Show All and a change that changes nothing add no step either', () => {
    const untouched = state().document;
    show('base');
    expect(state().document).toBe(untouched);
    expect(state().dirty).toBe(false);
    hide('base');
    state().showAllLayers();
    expect(visible('base')).toBe(true);
    expect(labels()).toEqual([]);
  });

  it('hide, paint on another layer, undo the paint: still hidden, and still hidden after Redo', () => {
    hide('base');
    const { redo, undo } = paint();
    state().undo();
    expect(undo).toHaveBeenCalledTimes(1);
    expect(visible('base')).toBe(false);
    state().redo();
    expect(redo).toHaveBeenCalledTimes(1);
    expect(visible('base')).toBe(false);
    expect(labels()).toEqual(['Brush stroke']);
  });

  it('paint, hide, undo the paint: still hidden, for strokes and for steps that store the whole document', () => {
    const { undo } = paint();
    state().setLayerName('base', 'Renamed');
    hide('base');
    state().undo();
    expect([visible('base'), nameOf('base')]).toEqual([false, 'Base']);
    state().undo();
    expect(undo).toHaveBeenCalledTimes(1);
    expect(visible('base')).toBe(false);
    state().redo();
    state().redo();
    expect([visible('base'), nameOf('base')]).toEqual([false, 'Renamed']);
    show('base');
    state().jumpToHistory(-1);
    expect(visible('base')).toBe(true);
    hide('inside');
    state().jumpToHistory(1);
    expect([visible('base'), visible('inside'), nameOf('base')]).toEqual([true, false, 'Renamed']);
  });

  it('never publishes a revision twice for two different sets of shown layers', () => {
    const published: Document[] = [];
    const stop = useEditorStore.subscribe(({ document }) => { if (document && published.at(-1) !== document) published.push(document); });
    state().setLayerName('base', 'One');
    hide('base');
    state().undo();
    state().redo();
    show('base');
    state().undo();
    stop();
    const settled = published.filter((document, index) => published.findIndex((other) => other.revision === document.revision) !== index);
    for (const document of settled) {
      const first = published.find((other) => other.revision === document.revision)!;
      expect(showsSameLayers(first, document)).toBe(true);
    }
  });

  it('undoes and redoes a retained-pixel edit that guards its own source, with a layer hidden in between', () => {
    const before = state().document!;
    const install = vi.fn(), remove = vi.fn();
    state().commitCompletedDocumentResourceCommand('Place', before, {
      ...before, layers: [...before.layers, createRasterLayer({ ...size, id: 'placed', name: 'Placed' })],
    }, install, remove, undefined, 64, {
      resourceReplayRecovery: { compensateRedo: vi.fn(), compensateUndo: vi.fn(), verifyPublishedRedo: () => true, verifyPublishedUndo: () => true },
    } as never);
    hide('base');
    for (let round = 1; round <= 2; round += 1) {
      state().undo();
      expect([visible('base'), visible('placed')]).toEqual([false, undefined]);
      state().redo();
      expect([visible('base'), visible('placed')]).toEqual([false, true]);
      expect([install.mock.calls.length, remove.mock.calls.length]).toEqual([round, round]);
    }
  });

  it('a step that itself hid a layer still puts back that layer, and only that one', () => {
    const before = state().document!;
    state().commitDocumentChange('Replace', before, {
      ...before, layers: before.layers.map((layer) => (layer.id === 'inside' ? { ...layer, visible: false } : layer)),
    });
    hide('base');
    state().undo();
    expect([visible('base'), visible('inside')]).toEqual([false, true]);
    state().redo();
    expect([visible('base'), visible('inside')]).toEqual([false, false]);
  });

  it('keeps how a layer was left when Undo takes it away and Redo brings it back', () => {
    state().addLayer({ name: 'Added' });
    const added = state().activeLayerId!;
    hide(added);
    state().undo();
    expect(visible(added)).toBeUndefined();
    state().redo();
    expect(visible(added)).toBe(false);

    state().deleteActiveLayer();
    hide('base');
    state().undo();
    expect([visible(added), visible('base')]).toEqual([false, false]);
  });

  it('is unsaved while the shown layers differ from the saved ones, wherever History stands', () => {
    state().setLayerName('base', 'One');
    hide('base');
    state().undo();
    // The opened position, but with a layer hidden since.
    expect(state().dirty).toBe(true);
    state().redo();
    state().markDocumentSaved('Eyes');
    expect(state().dirty).toBe(false);

    const marks: boolean[] = [];
    state().setLayerName('base', 'Two');
    show('base');
    const stop = useEditorStore.subscribe(({ dirty }) => { marks.push(dirty); });
    state().undo();
    stop();
    // The saved position with other layers shown is never, even for a moment, marked saved.
    expect(marks).not.toContain(false);
    state().redo();
    hide('base');
    state().undo();
    expect(state().dirty).toBe(false);
    state().undo();
    expect(state().dirty).toBe(true);
  });

  it('Revert to Saved is still one step: Undo brings back the layers as they were left', () => {
    hide('base');
    const before = state().document!;
    const saved = createDocument({ ...size, name: 'Eyes', activeLayerId: 'new-base', layers: [createRasterLayer({ ...size, id: 'new-base', name: 'Base' })] });
    const result = state().commitDocumentRevert(before, { ...saved, id: before.id }, { memoryBytes: 0, disposeBeforeLayer: () => {}, disposeReloaded: () => {} });
    expect(result.status).toBe('committed');
    expect([visible('new-base'), state().dirty]).toEqual([true, false]);
    state().undo();
    expect([visible('base'), visible('new-base'), state().dirty]).toEqual([false, undefined, true]);
    state().redo();
    expect([visible('new-base'), state().dirty]).toEqual([true, false]);
    hide('new-base');
    expect(state().dirty).toBe(true);
  });

  it('goes with the document into a retained tab and back, and into what is saved', () => {
    state().setLayerName('base', 'One');
    hide('base');
    const session = state().captureDocumentSession();
    state().setDocument(null);
    state().restoreDocumentSession(session);
    expect([visible('base'), state().dirty]).toEqual([false, true]);
    state().undo();
    expect([visible('base'), nameOf('base')]).toEqual([false, 'Base']);
  });
});
