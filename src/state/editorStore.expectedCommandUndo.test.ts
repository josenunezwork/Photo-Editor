import { createBlankDocument } from '@/model/Document';
import { describe, expect, it, vi } from 'vitest';
import type { CommandSpillController } from './history';

/** A structural checkpoint on disk: hydration waits until the test resolves it, and beginSpill releases the tiles again. */
function checkpointSpill() {
  let resident = false;
  let finish: ((ok: boolean) => void) | null = null;
  const beginSpill = vi.fn(async () => { resident = false; return true; });
  const spill: CommandSpillController = {
    prefetch: false,
    canSpill: () => resident,
    residentMemoryBytes: () => (resident ? 1024 : 0),
    needsHydration: () => !resident,
    beginSpill,
    hydrate: () => new Promise<boolean>((resolve) => { finish = (ok) => { resident = ok; resolve(ok); }; }),
  };
  return {
    spill,
    beginSpill,
    resident: () => resident,
    finishHydration: (ok = true) => { if (!finish) throw new Error('No hydration was requested.'); finish(ok); },
  };
}

async function loadStore() {
  vi.resetModules();
  return import('./editorStore');
}

it('replays an ordinary edit without retaining an extra preimage for expected-command Undo', async () => {
  const { useEditorStore, verifiedUndoCommandForDocument } = await loadStore();
  const before = createBlankDocument(4, 4, 'Photo');
  useEditorStore.getState().setDocument(before);
  useEditorStore.getState().setLayerName(before.activeLayerId!, 'Ordinary edit');
  const after = useEditorStore.getState().document;
  const command = useEditorStore.getState().history.undoStack.at(-1)!;
  expect(useEditorStore.getState().undoExpectedCommand(command)).toEqual({ code: 'undone', preimage: null });
  expect(useEditorStore.getState().document).toBe(before);
  expect(verifiedUndoCommandForDocument(before, useEditorStore.getState().history)).toBeNull();
  useEditorStore.getState().redo();
  expect(useEditorStore.getState().document).toBe(after);
});

it('takes back a step that was undone and redone meanwhile', async () => {
  const { useEditorStore } = await loadStore();
  const before = createBlankDocument(4, 4, 'Photo');
  useEditorStore.getState().setDocument(before);
  useEditorStore.getState().commitCompletedDocumentResourceCommand('Crop', before, { ...before, width: 2, height: 2 }, () => {}, () => {}, undefined, 1024);
  const command = useEditorStore.getState().history.undoStack.at(-1)!;
  useEditorStore.getState().undo();
  useEditorStore.getState().redo();
  expect(useEditorStore.getState().undoExpectedCommand(command).code).toBe('undone');
  expect(useEditorStore.getState().document).toBe(before);
});

it('exposes a native Undo receipt only at its exact published preimage and cursor', async () => {
  const { useEditorStore, verifiedUndoCommandForDocument } = await loadStore();
  const before = createBlankDocument(4, 4, 'Uncropped');
  useEditorStore.getState().setDocument(before);
  const undoResources = vi.fn();
  useEditorStore.getState().commitCompletedDocumentResourceCommand(
    'Crop', before, { ...before, width: 2, height: 2 }, () => {}, undoResources, undefined, 1024,
  );
  const published = useEditorStore.getState();
  const keep = published.history.undoStack.at(-1);
  expect(verifiedUndoCommandForDocument(published.document, published.history)).toBeNull();
  published.undo();
  const settled = useEditorStore.getState();
  expect(undoResources).toHaveBeenCalledOnce();
  expect(settled.document).toBe(before);
  expect(verifiedUndoCommandForDocument(before, settled.history)).toBe(keep);
  expect(verifiedUndoCommandForDocument({ ...before }, settled.history)).toBeNull();
  settled.setLayerName(before.activeLayerId!, 'Another edit');
  useEditorStore.getState().undo();
  expect(useEditorStore.getState().document).toBe(before);
  expect(verifiedUndoCommandForDocument(before, useEditorStore.getState().history)).toBeNull();
});

describe('expected-command Undo of a disk-backed command', () => {
  it.each(['failed', 'rejected'])('reports a %s disk read as unavailable without moving History', async (readResult) => {
    const { useEditorStore } = await loadStore();
    const before = createBlankDocument(4, 4, 'Uncropped');
    useEditorStore.getState().setDocument(before);
    const disk = checkpointSpill();
    const undo = vi.fn();
    const spill = readResult === 'rejected'
      ? { ...disk.spill, hydrate: () => Promise.reject(new Error('Disk read failed.')) }
      : disk.spill;
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Crop', before, { ...before, width: 2, height: 2 }, () => {}, undo, undefined, 1024, { spillController: spill },
    );
    const { document, history } = useEditorStore.getState();
    const outcome = useEditorStore.getState().undoExpectedCommand(history.undoStack.at(-1)!);
    if (outcome.code !== 'hydrating') throw new Error('Expected hydration.');
    if (readResult === 'failed') disk.finishHydration(false);
    await expect(outcome.settled).resolves.toEqual({ code: 'refused', reason: 'unavailable' });
    expect(undo).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history).toBe(history);
  });

  it('releases a loaded checkpoint again when an edit lands while it hydrates', async () => {
    const { useEditorStore } = await loadStore();
    const before = createBlankDocument(4, 4, 'Uncropped');
    useEditorStore.getState().setDocument(before);
    const disk = checkpointSpill();
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Crop', before, { ...createBlankDocument(2, 2, 'Cropped'), id: before.id }, () => {}, () => {}, undefined, 1024,
      { spillController: disk.spill },
    );
    const keep = useEditorStore.getState().history.undoStack.at(-1)!;
    const outcome = useEditorStore.getState().undoExpectedCommand(keep);
    expect(outcome.code).toBe('hydrating');
    // Another edit lands before the tiles arrive, so this Undo can no longer replay.
    useEditorStore.getState().addLayer({ name: 'Later edit' });
    disk.finishHydration();
    if (outcome.code !== 'hydrating') throw new Error('Expected hydration.');
    await expect(outcome.settled).resolves.toEqual({ code: 'refused', reason: 'not-top' });
    expect(disk.beginSpill).toHaveBeenCalledOnce();
    expect(disk.resident()).toBe(false);
    expect(useEditorStore.getState().history.undoStack.at(-2)).toBe(keep);
  });

  it('can refuse a pending raster edit even when it starts during checkpoint hydration', async () => {
    const { registerPendingRasterCommit, useEditorStore } = await loadStore();
    const before = createBlankDocument(4, 4, 'Uncropped');
    useEditorStore.getState().setDocument(before);
    const disk = checkpointSpill();
    const undo = vi.fn();
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Crop', before, { ...before, width: 2, height: 2 }, () => {}, undo, undefined, 1024,
      { spillController: disk.spill },
    );
    const state = useEditorStore.getState();
    const keep = state.history.undoStack.at(-1)!;
    const outcome = state.undoExpectedCommand(keep, { refusePendingEdits: true });
    if (outcome.code !== 'hydrating') throw new Error('Expected hydration.');
    const flush = vi.fn(() => { useEditorStore.getState().addLayer({ name: 'Pending paint' }); });
    const unregister = registerPendingRasterCommit(flush);
    try {
      expect(state.undoExpectedCommand(keep, { refusePendingEdits: true })).toEqual({ code: 'refused', reason: 'unavailable' });
      disk.finishHydration();
      await expect(outcome.settled).resolves.toEqual({ code: 'refused', reason: 'unavailable' });
      expect(flush).not.toHaveBeenCalled();
      expect(undo).not.toHaveBeenCalled();
      expect(useEditorStore.getState().document).toBe(state.document);
      expect(useEditorStore.getState().history).toBe(state.history);
      expect(disk.beginSpill).toHaveBeenCalledOnce();
    } finally { unregister(); }
  });

  it('leaves the checkpoint loaded for a newer Undo that still wants it', async () => {
    const { useEditorStore } = await loadStore();
    const before = createBlankDocument(4, 4, 'Uncropped');
    useEditorStore.getState().setDocument(before);
    const disk = checkpointSpill();
    let hydrations = 0;
    const hydrate = disk.spill.hydrate;
    const shared = { ...disk.spill, hydrate: () => { hydrations += 1; return hydrations === 1 ? hydrate() : new Promise<boolean>(() => {}); } };
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Crop', before, { ...createBlankDocument(2, 2, 'Cropped'), id: before.id }, () => {}, () => {}, undefined, 1024,
      { spillController: shared },
    );
    const keep = useEditorStore.getState().history.undoStack.at(-1)!;
    const first = useEditorStore.getState().undoExpectedCommand(keep);
    // A second request supersedes the first while both wait on the same tiles.
    const second = useEditorStore.getState().undoExpectedCommand(keep);
    expect(first.code).toBe('hydrating');
    expect(second.code).toBe('hydrating');
    disk.finishHydration();
    if (first.code !== 'hydrating') throw new Error('Expected hydration.');
    await first.settled;
    expect(disk.beginSpill).not.toHaveBeenCalled();
    expect(disk.resident()).toBe(true);
  });

  it('reports a hydrated replay whose resources fail verification after the cursor moved as that failure, not a refusal', async () => {
    const { useEditorStore } = await loadStore();
    const before = createBlankDocument(2, 2, 'Before');
    useEditorStore.getState().setDocument(before);
    const token = useEditorStore.getState().acquireDocumentIsolation(before.id);
    let resources: 'after' | 'before' | 'corrupt' = 'after';
    const disk = checkpointSpill();
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Kept change', before, { ...before, name: 'After' }, () => { resources = 'after'; }, () => { resources = 'before'; }, undefined, 1024,
      {
        isolationToken: token,
        spillController: disk.spill,
        resourceReplayRecovery: {
          compensateRedo: vi.fn(),
          compensateUndo: vi.fn(),
          verifyPublishedRedo: vi.fn(),
          verifyPublishedUndo: () => { if (resources !== 'before') throw new Error('published Undo resources are not exact'); },
        },
      },
    );
    const postimage = useEditorStore.getState().document;
    const keep = useEditorStore.getState().history.undoStack.at(-1)!;
    useEditorStore.getState().releaseDocumentIsolation(token, () => useEditorStore.getState().document === postimage);
    const outcome = useEditorStore.getState().undoExpectedCommand(keep);
    if (outcome.code !== 'hydrating') throw new Error('Expected hydration.');
    let corrupted = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (corrupted || state.history === previous.history) return;
      corrupted = true;
      resources = 'corrupt';
    });
    try {
      disk.finishHydration();
      await expect(outcome.settled).rejects.toMatchObject({
        name: 'AggregateError',
        message: 'Document resource replay was published, but resource verification failed.',
      });
    } finally {
      unsubscribe();
    }
    expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({ documentId: before.id, reason: 'restore-integrity-failed' });
    expect(useEditorStore.getState().history.redoStack).toEqual([keep]);
  });
});

describe('expected-command Undo after a pending edit is saved first', () => {
  it('names the saved edit and whether Redo changed, instead of a bare refusal', async () => {
    const { registerPendingRasterCommit, useEditorStore } = await loadStore();
    useEditorStore.getState().setDocument(createBlankDocument(4, 4, 'Photo'));
    useEditorStore.getState().addLayer({ name: 'Kept' });
    const keep = useEditorStore.getState().history.undoStack.at(-1)!;
    const layerId = useEditorStore.getState().activeLayerId!;
    const unregister = registerPendingRasterCommit(() => { useEditorStore.getState().setLayerName(layerId, 'Stroke'); });
    try {
      expect(useEditorStore.getState().undoExpectedCommand(keep)).toEqual({ code: 'refused', reason: 'pending-edit-saved', redoChanged: false });
    } finally {
      unregister();
    }
    expect(useEditorStore.getState().history.undoStack.at(-2)).toBe(keep);
  });

  it('says Redo changed when the saved edit cleared it', async () => {
    const { registerPendingRasterCommit, useEditorStore } = await loadStore();
    useEditorStore.getState().setDocument(createBlankDocument(4, 4, 'Photo'));
    useEditorStore.getState().addLayer({ name: 'Kept' });
    const keep = useEditorStore.getState().history.undoStack.at(-1)!;
    const layerId = useEditorStore.getState().activeLayerId!;
    useEditorStore.getState().addLayer({ name: 'Later' });
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(keep);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
    const unregister = registerPendingRasterCommit(() => { useEditorStore.getState().setLayerName(layerId, 'Stroke'); });
    try {
      expect(useEditorStore.getState().undoExpectedCommand(keep)).toEqual({ code: 'refused', reason: 'pending-edit-saved', redoChanged: true });
    } finally {
      unregister();
    }
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
  });
});

it.each(['editor', 'expected'] as const)('notifies an exact Keep observer once after %s Undo', async kind => {
  const { useEditorStore } = await loadStore();
  const { observeHistoryCommandUndo } = await import('./history');
  const before = createBlankDocument(4, 4, 'Photo');
  useEditorStore.getState().setDocument(before);
  useEditorStore.getState().commitCompletedDocumentResourceCommand(
    'Keep', before, { ...before, width: 2, height: 2 }, () => {}, () => {}, undefined, 1024,
  );
  const command = useEditorStore.getState().history.undoStack.at(-1)!;
  const onUndo = vi.fn(() => expect(useEditorStore.getState().history.redoStack.at(-1)).toBe(command));
  observeHistoryCommandUndo(command, onUndo);
  useEditorStore.getState().setLayerName(before.activeLayerId!, 'Other edit');
  useEditorStore.getState().undo();
  expect(onUndo).not.toHaveBeenCalled();
  if (kind === 'editor') useEditorStore.getState().undo();
  else expect(useEditorStore.getState().undoExpectedCommand(command).code).toBe('undone');
  expect(onUndo).toHaveBeenCalledOnce();
  useEditorStore.getState().redo();
  useEditorStore.getState().undo();
  expect(onUndo).toHaveBeenCalledOnce();
});
