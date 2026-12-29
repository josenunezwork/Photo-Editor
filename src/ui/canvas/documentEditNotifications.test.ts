import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useCanvasDraftHistoryStore } from '@/lib/shell/canvasDraftHistory';
import type { NotificationAction, NotificationPolicy, ShowNotification } from '@/lib/platform/notifications';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { hasPendingRasterCommit, registerPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { isLetGo } from '@/test/isLetGo';
import { DOCUMENT_EDIT_UNDO_LABEL, showDocumentEditSuccess } from './documentEditNotifications';

function seed(): Document {
  const layer = createRasterLayer({ name: 'Product', width: 8, height: 8 });
  const document = createDocument({ name: 'Scene', width: 8, height: 8, layers: [layer], activeLayerId: layer.id });
  useEditorStore.getState().setDocument(document);
  return useEditorStore.getState().document!;
}

function rename(name: string) {
  const state = useEditorStore.getState();
  const before = state.document!;
  return state.commitDocumentChange('Rename layer', before, { ...before, layers: before.layers.map(layer => ({ ...layer, name })) });
}

function lastAction(notify: ReturnType<typeof vi.fn>): NotificationAction {
  expect(notify).toHaveBeenCalledTimes(1);
  const [, tone, action, , policy] = notify.mock.lastCall! as Parameters<ShowNotification>;
  expect(tone).toBe('success');
  expect((policy as NotificationPolicy).undoCommand?.deref()).toBe(useEditorStore.getState().history.undoStack.at(-1));
  expect(action?.label).toBe(DOCUMENT_EDIT_UNDO_LABEL);
  return action!;
}

/** In a function of its own, so that the test's own variables hold neither. */
function newestStepAndPhoto(): WeakRef<object>[] {
  const { document, history } = useEditorStore.getState();
  return [new WeakRef(document!), new WeakRef(history.undoStack.at(-1)!)];
}

const lastActionOf = (notify: ReturnType<typeof vi.fn>) => (notify.mock.lastCall! as Parameters<ShowNotification>)[2]!;

beforeEach(() => { useEditorStore.setState({ hubOpen: false }); });
afterEach(() => { useEditorStore.getState().setDocument(null); });

describe('document edit success toasts offer Undo of the exact command', () => {
  it('shows nothing for an edit that has no message', () => {
    seed();
    const notify = vi.fn();
    showDocumentEditSuccess(notify, null, rename('First'));
    expect(notify).not.toHaveBeenCalled();
  });

  it('witness branch: Undo removes exactly the published command', () => {
    seed();
    const witness = rename('First');
    expect(witness).not.toBeNull();
    const notify = vi.fn();
    showDocumentEditSuccess(notify, 'Renamed', witness);
    const action = lastAction(notify);
    const command = useEditorStore.getState().history.undoStack.at(-1);
    action.run();
    const { history, document } = useEditorStore.getState();
    expect(history.undoStack).toHaveLength(0);
    expect(history.redoStack.at(-1)).toBe(command);
    expect(document!.layers[0].name).toBe('Product');
  });

  it('leaves the photo alone while text is being edited on it, and works again once that ends', () => {
    seed();
    const notify = vi.fn(), refuseDocumentUndo = vi.fn();
    showDocumentEditSuccess(notify, 'Renamed', rename('First'));
    const action = lastAction(notify);
    useCanvasDraftHistoryStore.setState({ draft: { stepLabel: 'Text edit', canUndo: false, canRedo: false, step: vi.fn(), refuseDocumentUndo } });
    action.run();
    expect(refuseDocumentUndo).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().document!.layers[0].name).toBe('First');
    useCanvasDraftHistoryStore.setState({ draft: null });
    action.run();
    expect(useEditorStore.getState().document!.layers[0].name).toBe('Product');
  });

  it('predecessor branch: Undo removes exactly the published command', () => {
    seed();
    const before = useEditorStore.getState();
    rename('First');
    const notify = vi.fn();
    showDocumentEditSuccess(notify, 'Renamed', before);
    lastAction(notify).run();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().document!.layers[0].name).toBe('Product');
  });

  it('still undoes its edit after a layer was hidden, and leaves the layer hidden', () => {
    const layerId = seed().layers[0].id;
    const notify = vi.fn();
    showDocumentEditSuccess(notify, 'Renamed', rename('First'));
    useEditorStore.getState().setLayerVisibility(layerId, false);
    lastAction(notify).run();
    const { history, document } = useEditorStore.getState();
    expect(history.undoStack).toHaveLength(0);
    expect(document!.layers[0]).toMatchObject({ name: 'Product', visible: false });
  });

  it('does nothing once another edit landed on top', () => {
    seed();
    const notify = vi.fn();
    showDocumentEditSuccess(notify, 'Renamed', rename('First'));
    const stale = lastAction(notify);
    rename('Second');
    stale.run();
    const { history, document } = useEditorStore.getState();
    expect(history.undoStack).toHaveLength(2);
    expect(history.redoStack).toHaveLength(0);
    expect(document!.layers[0].name).toBe('Second');
  });

  it('does nothing while the project hub is open', () => {
    seed();
    const notify = vi.fn();
    showDocumentEditSuccess(notify, 'Renamed', rename('First'));
    const action = lastAction(notify);
    useEditorStore.setState({ hubOpen: true });
    action.run();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });
  it('never undoes a later pending stroke in place of the toasted edit', () => {
    seed();
    const notify = vi.fn();
    showDocumentEditSuccess(notify, 'Renamed', rename('First'));
    const action = lastAction(notify);
    const toastCommand = useEditorStore.getState().history.undoStack.at(-1)!;
    const unregister = registerPendingRasterCommit(() => { rename('Stroke'); });
    action.run();
    const { history, document } = useEditorStore.getState();
    expect(history.redoStack.some(command => command.label === 'Rename layer')).toBe(false);
    expect(history.undoStack.at(-1)).toBe(toastCommand);
    expect(document!.layers[0].name).toBe('First');
    expect(hasPendingRasterCommit()).toBe(true);
    unregister();
  });

  it('lets the step and its photo go with the History of a closed photo, although the notice is still listed', async () => {
    seed();
    const notify = vi.fn();
    showDocumentEditSuccess(notify, 'Renamed', rename('First'));
    const held = newestStepAndPhoto();
    seed();
    for (const target of held) expect(await isLetGo(target)).toBe(true);
    lastActionOf(notify).run();
    expect(useEditorStore.getState().document!.layers[0].name).toBe('Product');
  });
});
