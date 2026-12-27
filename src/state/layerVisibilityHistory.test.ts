import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer, findLayerById } from '@/model/Layer';
import { deferProjectPhotoKeepHistory } from './projectPhotoKeepHistory';
import { documentStandsAtCommandResult, newestCommandForDocument, recoveryCopyHoldsDocument, useEditorStore } from './editorStore';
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
    const redoable = state().document!.revision;
    state().undo();
    const before = state();
    expect(before.dirty).toBe(false);

    change();

    expect(state().document!.layers.filter((layer) => !layer.visible).map((layer) => layer.id)).toEqual(hidden);
    expect(state().history).toBe(before.history);
    // Past the step still in Redo as well, or two different documents would carry one revision.
    expect(state().document!.revision).toBe(redoable + 1);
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

  it('gives a step redone under other shown layers a revision of its own', () => {
    state().setActiveLayer('paint');
    state().deleteActiveLayer();
    const deleted = state().document!;
    state().undo();
    hide('base');
    state().redo();
    expect([visible('base'), visible('paint')]).toEqual([false, undefined]);
    expect(state().document!.revision).toBeGreaterThan(deleted.revision);
  });

  it('keeps the eyes, and puts back everything else, for add, delete, reorder, group, ungroup and a crop', () => {
    const order = () => state().document!.layers.map((layer) => [layer.id, layer.parentId ?? null]);
    const crop = () => {
      const before = state().document!;
      state().commitDocumentChange('Crop', before, { ...before, width: 2, layers: before.layers.map((layer) => ({ ...layer, sourceSize: { w: 2, h: 4 } })) });
    };
    const steps: (() => void)[] = [
      () => state().addLayer({ name: 'Added' }),
      () => { state().setActiveLayer('paint'); state().deleteActiveLayer(); },
      () => state().reorderLayer('paint', 'base', 'below'),
      () => { state().setActiveLayer('base'); state().groupActiveLayer(false); },
      () => state().ungroupLayer('group'),
      crop,
    ];
    for (const step of steps) {
      openDocument();
      const before = order(), width = state().document!.width;
      step();
      expect(labels()).toHaveLength(1);
      const after = order(), widthAfter = state().document!.width;
      hide('base');
      hide('inside');
      state().undo();
      expect([order(), state().document!.width, visible('base'), visible('inside')]).toEqual([before, width, false, false]);
      show('base');
      state().redo();
      expect([order(), state().document!.width, visible('base'), visible('inside')]).toEqual([after, widthAfter, true, false]);
    }
  });

  it('a merge made with a layer hidden comes back as it was made, whatever is shown when it is redone', () => {
    hide('base');
    const before = state().document!;
    const upload = vi.fn();
    // Merge Visible: the shown layers become one new layer whose pixels were read at the time.
    state().commitCompletedDocumentResourceCommand('Merge visible', before, {
      ...before, activeLayerId: 'merged', layers: [before.layers[0]!, createRasterLayer({ ...size, id: 'merged', name: 'Merged' })],
    }, upload, vi.fn(), undefined, 64);
    state().undo();
    show('base');
    hide('paint');
    state().redo();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(state().document!.layers.map((layer) => [layer.id, layer.visible])).toEqual([['base', true], ['merged', true]]);
    state().undo();
    expect([visible('base'), visible('paint'), visible('inside')]).toEqual([true, false, true]);
  });

  it('showing or hiding a mask, an effect or a layer style is still a step that Undo puts back', () => {
    const layer = () => findLayerById(state().document!.layers, 'paint')!;
    const plain = state().document!;
    state().commitDocumentChange('Add mask', plain, { ...plain,
      layers: plain.layers.map((item) => (item.id === 'paint' ? { ...item, hasMask: true, maskEnabled: true } : item)) });
    state().addEffectToActiveLayer('brightness-contrast');
    state().addLayerStyle('drop-shadow');
    const effect = layer().effects.find((node) => node.type === 'brightness-contrast')!.id;
    const steps: [() => void, () => unknown][] = [
      [() => state().toggleLayerMaskEnabled('paint'), () => layer().maskEnabled],
      [() => state().toggleEffect('paint', effect), () => layer().effects.find((node) => node.id === effect)!.enabled],
      [() => state().setLayerStylesEnabled('paint', false), () => layer().styles.map((style) => style.enabled)],
    ];
    for (const [toggle, read] of steps) {
      const before = read(), depth = labels().length;
      toggle();
      expect(read()).not.toEqual(before);
      expect(labels()).toHaveLength(depth + 1);
      hide('base');
      state().undo();
      expect([read(), visible('base')]).toEqual([before, false]);
      show('base');
    }
  });

  it('an isolated Undo publishes its exact document to its owner, then keeps the layers as they were left', () => {
    const before = state().document!;
    const keeping = state().acquireDocumentIsolation(before.id);
    state().commitCompletedDocumentResourceCommand('Keep', before, { ...before, name: 'Kept' }, () => {}, () => {}, undefined, 0,
      deferProjectPhotoKeepHistory(keeping).options);
    const kept = state().document;
    state().releaseDocumentIsolation(keeping, () => state().document === kept);
    const command = state().history.undoStack.at(-1)!;
    hide('base');
    const seen = state();
    expect(newestCommandForDocument(seen.document)).toBe(command);
    expect(documentStandsAtCommandResult(seen.document!, command)).toBe(true);

    const refused = seen.acquireDocumentIsolation(before.id);
    const keep = deferProjectPhotoKeepHistory(refused);
    state().undo({ token: refused, command });
    expect(state().document).toBe(before);
    keep.rollbackUndo(command);
    state().releaseDocumentIsolation(refused, () => state().document === seen.document);
    expect([state().document, state().history]).toEqual([seen.document, seen.history]);

    const token = state().acquireDocumentIsolation(before.id);
    state().undo({ token, command });
    state().releaseDocumentIsolation(token, () => state().document === before);
    expect([state().document!.name, visible('base'), state().dirty]).toEqual(['Eyes', false, true]);
    expect(state().history.redoStack).toEqual([command]);
    state().redo();
    expect([state().document!.name, visible('base')]).toEqual(['Kept', false]);
    state().setLayerName('base', 'Later');
    expect(newestCommandForDocument(state().document)).not.toBe(command);
    expect(documentStandsAtCommandResult(state().document!, command)).toBe(false);
  });

  it('a recovery copy from before a layer was hidden does not stand for the document on closing', () => {
    const captured = state().document!;
    expect(recoveryCopyHoldsDocument(state().document!, captured)).toBe(true);
    hide('base');
    expect(recoveryCopyHoldsDocument(state().document!, captured)).toBe(false);
    show('base');
    expect(recoveryCopyHoldsDocument(state().document!, captured)).toBe(true);
    state().setLayerName('base', 'Renamed');
    expect(recoveryCopyHoldsDocument(state().document!, captured)).toBe(false);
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

  it('documentStandsAtCommandResult tracks resource-only commands across Undo, Redo and layer toggles', () => {
    state().commitCompletedResourceCommand('Spot', () => {}, () => {});
    const command = state().history.undoStack.at(-1)!;
    expect(documentStandsAtCommandResult(state().document!, command)).toBe(true);
    hide('base');
    expect(documentStandsAtCommandResult(state().document!, command)).toBe(true);
    state().undo();
    expect(documentStandsAtCommandResult(state().document!, command)).toBe(false);
    state().redo();
    expect(documentStandsAtCommandResult(state().document!, command)).toBe(true);
    show('base');
    expect(documentStandsAtCommandResult(state().document!, command)).toBe(true);
    state().setLayerName('base', 'After');
    expect(documentStandsAtCommandResult(state().document!, command)).toBe(false);
  });
});
