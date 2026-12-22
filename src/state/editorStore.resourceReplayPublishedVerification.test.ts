import { createBlankDocument, createDocument } from '@/model/Document';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import type { LayerResourceBridge } from './editorStore';
import { createSelectionFromMask } from '@/model/Selection';

describe.each(['undo', 'redo'] as const)('%s resource replay publication verification', (direction) => {
  describe.each(['model', 'cursor'] as const)('%s boundary', (boundary) => {
    it.each([false, true])('quarantines subscriberThrows=%s resource corruption without compensation', async (subscriberThrows) => {
      vi.resetModules();
      const { useEditorStore } = await import('./editorStore');
      const before = createBlankDocument(2, 2, `Before ${direction} ${boundary}`);
      useEditorStore.getState().setDocument(before);
      const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
      let resources: 'after' | 'before' | 'corrupt' = 'after';
      const compensateRedo = vi.fn(() => { resources = 'before'; });
      const compensateUndo = vi.fn(() => { resources = 'after'; });
      const verifyPublishedRedo = vi.fn(() => {
        if (resources !== 'after') throw new Error('published Redo resources are not exact');
      });
      const verifyPublishedUndo = vi.fn(() => {
        if (resources !== 'before') throw new Error('published Undo resources are not exact');
      });
      useEditorStore.getState().commitCompletedDocumentResourceCommand(
        `Verified ${direction} ${boundary}`,
        before,
        { ...before, name: 'After verified replay' },
        () => { resources = 'after'; },
        () => { resources = 'before'; },
        undefined,
        undefined,
        {
          isolationToken: publicationToken,
          resourceReplayRecovery: {
            compensateRedo,
            compensateUndo,
            verifyPublishedRedo,
            verifyPublishedUndo,
          },
        },
      );
      const initialPostimage = useEditorStore.getState().document;
      const command = useEditorStore.getState().history.undoStack.at(-1);
      if (!command) throw new Error('Expected a retained resource command.');
      useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
        useEditorStore.getState().document === initialPostimage
      ));

      if (direction === 'redo') {
        useEditorStore.getState().undo();
        expect(resources).toBe('before');
        verifyPublishedRedo.mockClear();
        verifyPublishedUndo.mockClear();
      }
      const sourceHistory = useEditorStore.getState().history;
      let corrupted = false;
      const unsubscribe = useEditorStore.subscribe((state, previous) => {
        const reachedBoundary = boundary === 'model'
          ? state.document !== previous.document
          : state.history !== previous.history;
        if (corrupted || !reachedBoundary) return;
        corrupted = true;
        resources = 'corrupt';
        if (subscriberThrows) throw new Error(`${boundary} subscriber corrupted resources`);
      });

      let replayError: unknown = null;
      try {
        useEditorStore.getState()[direction]();
      } catch (error) {
        replayError = error;
      } finally {
        unsubscribe();
      }

      expect(replayError).toMatchObject({
        name: 'AggregateError',
        message: 'Document resource replay was published, but resource verification failed.',
      });
      const errors = (replayError as { errors: Error[] }).errors.map((error) => error.message);
      expect(errors).toContain(`published ${direction === 'redo' ? 'Redo' : 'Undo'} resources are not exact`);
      if (subscriberThrows) expect(errors[0]).toBe(`${boundary} subscriber corrupted resources`);
      expect(direction === 'redo' ? verifyPublishedRedo : verifyPublishedUndo)
        .toHaveBeenCalledTimes(boundary === 'model' ? 1 : 2);
      expect(direction === 'redo' ? verifyPublishedUndo : verifyPublishedRedo).not.toHaveBeenCalled();
      expect(compensateRedo).not.toHaveBeenCalled();
      expect(compensateUndo).not.toHaveBeenCalled();
      expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
        documentId: before.id,
        reason: 'restore-integrity-failed',
      });

      const history = useEditorStore.getState().history;
      if (boundary === 'model') {
        expect(history).toBe(sourceHistory);
      } else if (direction === 'undo') {
        expect(history).not.toBe(sourceHistory);
        expect(history.undoStack).toHaveLength(0);
        expect(history.redoStack).toEqual([command]);
      } else {
        expect(history).not.toBe(sourceHistory);
        expect(history.undoStack).toEqual([command]);
        expect(history.redoStack).toHaveLength(0);
      }
    });
  });
});

it('quarantines a thenable publication verifier before History cursor publication', async () => {
  vi.resetModules();
  const { useEditorStore } = await import('./editorStore');
  const before = createBlankDocument(2, 2, 'Before async published verification');
  useEditorStore.getState().setDocument(before);
  const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
  const compensateUndo = vi.fn();
  const verifyPublishedUndo = vi.fn(async () => undefined);
  useEditorStore.getState().commitCompletedDocumentResourceCommand(
    'Async published verification',
    before,
    { ...before, name: 'After async published verification' },
    () => undefined,
    () => undefined,
    undefined,
    undefined,
    {
      isolationToken: publicationToken,
      resourceReplayRecovery: {
        compensateRedo: vi.fn(),
        compensateUndo,
        verifyPublishedRedo: vi.fn(),
        verifyPublishedUndo,
      },
    },
  );
  const initialPostimage = useEditorStore.getState().document;
  const sourceHistory = useEditorStore.getState().history;
  useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
    useEditorStore.getState().document === initialPostimage
  ));

  expect(() => useEditorStore.getState().undo()).toThrow(
    'Document resource replay was published, but resource verification failed.',
  );
  expect(verifyPublishedUndo).toHaveBeenCalledOnce();
  expect(compensateUndo).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(before);
  expect(useEditorStore.getState().history).toBe(sourceHistory);
  expect(useEditorStore.getState().automationIsolationQuarantine).toMatchObject({
    documentId: before.id,
    reason: 'restore-integrity-failed',
  });
});

it.each(['source', 'unrelated'] as const)('retains a known cursor when History publication is replaced by %s state', async (replacement) => {
  vi.resetModules();
  const { useEditorStore } = await import('./editorStore');
  const before = createBlankDocument(2, 2, 'Before reversed cursor');
  useEditorStore.getState().setDocument(before);
  const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
  const verifyPublishedUndo = vi.fn();
  const compensateUndo = vi.fn();
  useEditorStore.getState().commitCompletedDocumentResourceCommand(
    'Reversed History cursor',
    before,
    { ...before, name: 'After reversed cursor' },
    () => undefined,
    () => undefined,
    undefined,
    undefined,
    {
      isolationToken: publicationToken,
      resourceReplayRecovery: {
        compensateRedo: vi.fn(),
        compensateUndo,
        verifyPublishedRedo: vi.fn(),
        verifyPublishedUndo,
      },
    },
  );
  const initialPostimage = useEditorStore.getState().document;
  const sourceHistory = useEditorStore.getState().history;
  const unrelatedHistory = {
    ...sourceHistory,
    undoStack: [],
    redoStack: [],
    estimatedMemoryBytes: 0,
  };
  useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
    useEditorStore.getState().document === initialPostimage
  ));
  let reversed = false;
  let attemptedHistory: typeof sourceHistory | null = null;
  const unsubscribe = useEditorStore.subscribe((state, previous) => {
    if (!reversed && state.history !== previous.history) {
      reversed = true;
      attemptedHistory = state.history;
      useEditorStore.setState({
        history: replacement === 'source' ? sourceHistory : unrelatedHistory,
      });
    }
  });

  try {
    expect(() => useEditorStore.getState().undo()).toThrow(
      'Document resource replay was published, but resource verification failed.',
    );
  } finally {
    unsubscribe();
  }
  expect(verifyPublishedUndo).toHaveBeenCalledTimes(replacement === 'source' ? 2 : 1);
  expect(compensateUndo).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(before);
  expect(useEditorStore.getState().history).toBe(
    replacement === 'source' ? sourceHistory : attemptedHistory,
  );
  expect(useEditorStore.getState().automationIsolationQuarantine).toMatchObject({
    documentId: before.id,
    reason: 'restore-integrity-failed',
  });
});

it.each(['undo', 'redo'] as const)('rejects a saved %s command restored by a cursor subscriber before a second resource write', async (direction) => {
  vi.resetModules();
  const { useEditorStore } = await import('./editorStore');
  const before = createBlankDocument(2, 2, `Before ${direction} cursor reentry`);
  useEditorStore.getState().setDocument(before);
  const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
  const resourceRedo = vi.fn();
  const resourceUndo = vi.fn();
  const verifyPublishedRedo = vi.fn();
  const verifyPublishedUndo = vi.fn();
  useEditorStore.getState().commitCompletedDocumentResourceCommand(
    `Cursor ${direction} reentry`,
    before,
    { ...before, name: 'After cursor reentry' },
    resourceRedo,
    resourceUndo,
    undefined,
    undefined,
    {
      isolationToken: publicationToken,
      resourceReplayRecovery: {
        compensateRedo: vi.fn(),
        compensateUndo: vi.fn(),
        verifyPublishedRedo,
        verifyPublishedUndo,
      },
    },
  );
  const command = useEditorStore.getState().history.undoStack.at(-1);
  const initialPostimage = useEditorStore.getState().document;
  if (!command || !initialPostimage) throw new Error('Expected a retained resource command.');
  useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
    useEditorStore.getState().document === initialPostimage
  ));
  if (direction === 'redo') {
    useEditorStore.getState().undo();
    resourceRedo.mockClear();
    resourceUndo.mockClear();
    verifyPublishedRedo.mockClear();
    verifyPublishedUndo.mockClear();
  }
  const sourceDocument = useEditorStore.getState().document;
  const sourceHistory = useEditorStore.getState().history;
  let directError: unknown = null;
  let restored = false;
  const unsubscribe = useEditorStore.subscribe((state, previous) => {
    if (restored || state.history === previous.history) return;
    restored = true;
    useEditorStore.setState({ document: sourceDocument, history: sourceHistory });
    try {
      command[direction === 'redo' ? 'do' : 'undo']();
    } catch (error) {
      directError = error;
    }
  });

  try {
    expect(() => useEditorStore.getState()[direction]()).toThrow(
      'Document resource replay was published, but resource verification failed.',
    );
  } finally {
    unsubscribe();
  }
  expect(directError).toMatchObject({ message: expect.stringContaining('already running') });
  expect(direction === 'redo' ? resourceRedo : resourceUndo).toHaveBeenCalledOnce();
  expect(direction === 'redo' ? resourceUndo : resourceRedo).not.toHaveBeenCalled();
  expect(direction === 'redo' ? verifyPublishedRedo : verifyPublishedUndo).toHaveBeenCalledOnce();
  expect(useEditorStore.getState().document).toBe(sourceDocument);
  expect(useEditorStore.getState().history).toBe(sourceHistory);
  expect(useEditorStore.getState().automationIsolationQuarantine).toMatchObject({
    documentId: before.id,
    reason: 'restore-integrity-failed',
  });
});

it.each(['undo', 'redo'] as const)('retains %s replay quarantine when a cursor subscriber poisons its History stacks', async (direction) => {
  vi.resetModules();
  const { useEditorStore } = await import('./editorStore');
  const before = createBlankDocument(2, 2, `Before ${direction} poisoned History`);
  useEditorStore.getState().setDocument(before);
  const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
  let resources: 'after' | 'before' | 'corrupt' = 'after';
  const disposeRetainedSnapshots = vi.fn();
  const verifyPublishedRedo = vi.fn(() => {
    if (resources !== 'after') throw new Error('published Redo resources are not exact');
  });
  const verifyPublishedUndo = vi.fn(() => {
    if (resources !== 'before') throw new Error('published Undo resources are not exact');
  });
  useEditorStore.getState().commitCompletedDocumentResourceCommand(
    `Poisoned ${direction} History`,
    before,
    { ...before, name: 'After poisoned History' },
    () => { resources = 'after'; },
    () => { resources = 'before'; },
    undefined,
    undefined,
    {
      isolationToken: publicationToken,
      disposeRetainedSnapshots,
      resourceReplayRecovery: {
        compensateRedo: vi.fn(),
        compensateUndo: vi.fn(),
        verifyPublishedRedo,
        verifyPublishedUndo,
      },
    },
  );
  const initialPostimage = useEditorStore.getState().document;
  useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
    useEditorStore.getState().document === initialPostimage
  ));
  if (direction === 'redo') {
    useEditorStore.getState().undo();
    verifyPublishedRedo.mockClear();
    verifyPublishedUndo.mockClear();
  }

  let poisoned = false;
  const unsubscribe = useEditorStore.subscribe((state, previous) => {
    if (poisoned || state.history === previous.history) return;
    poisoned = true;
    resources = 'corrupt';
    Object.defineProperty(state.history, 'undoStack', {
      configurable: true,
      get: () => {
        throw new Error('History stack inspection failed');
      },
    });
  });

  let replayError: unknown = null;
  try {
    useEditorStore.getState()[direction]();
  } catch (error) {
    replayError = error;
  } finally {
    unsubscribe();
  }

  expect(replayError).toMatchObject({
    name: 'AggregateError',
    message: 'Document resource replay was published, but resource verification failed.',
  });
  expect((replayError as { errors: Error[] }).errors.map((error) => error.message)).toEqual(
    expect.arrayContaining([
      `published ${direction === 'redo' ? 'Redo' : 'Undo'} resources are not exact`,
      'History stack inspection failed',
    ]),
  );
  expect(direction === 'redo' ? verifyPublishedRedo : verifyPublishedUndo).toHaveBeenCalledTimes(2);
  expect(disposeRetainedSnapshots).not.toHaveBeenCalled();
  expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(true);
  expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
    documentId: before.id,
    reason: 'restore-integrity-failed',
  });
  expect(() => useEditorStore.getState().previewDocument({ ...before, name: 'Blocked edit' }))
    .toThrow('recovery is required');
});

it('verifies both boundaries once and preserves reconciliation for valid throwing subscribers', async () => {
  vi.resetModules();
  const { useEditorStore } = await import('./editorStore');
  const before = createBlankDocument(2, 2, 'Before valid verifier');
  useEditorStore.getState().setDocument(before);
  const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
  const verifyPublishedRedo = vi.fn();
  const verifyPublishedUndo = vi.fn();
  useEditorStore.getState().commitCompletedDocumentResourceCommand(
    'Valid verified replay',
    before,
    { ...before, name: 'After valid verifier' },
    () => undefined,
    () => undefined,
    undefined,
    undefined,
    {
      isolationToken: publicationToken,
      resourceReplayRecovery: {
        compensateRedo: vi.fn(),
        compensateUndo: vi.fn(),
        verifyPublishedRedo,
        verifyPublishedUndo,
      },
    },
  );
  const initialPostimage = useEditorStore.getState().document;
  useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
    useEditorStore.getState().document === initialPostimage
  ));
  const unsubscribe = useEditorStore.subscribe((state, previous) => {
    if (state.document !== previous.document) throw new Error('valid subscriber notification failed');
  });

  try {
    expect(() => useEditorStore.getState().undo()).not.toThrow();
    expect(() => useEditorStore.getState().redo()).not.toThrow();
    expect(() => useEditorStore.getState().undo()).not.toThrow();
    expect(() => useEditorStore.getState().redo()).not.toThrow();
  } finally {
    unsubscribe();
  }
  expect(verifyPublishedUndo).toHaveBeenCalledTimes(4);
  expect(verifyPublishedRedo).toHaveBeenCalledTimes(4);
  expect(useEditorStore.getState().automationIsolationQuarantine).toBeNull();
});

describe('editorStore.resourceReplayOrdinaryPublishedQuarantine', () => {
  describe('ordinary resource publication verification', () => {
    it.each(['undo', 'redo'] as const)('quarantines %s resource corruption observed after model publication', async direction => {
      vi.resetModules();
      const { useEditorStore } = await import('./editorStore');
      const before = createBlankDocument(2, 2, 'Ordinary publication');
      useEditorStore.getState().setDocument(before);
      let pixels = 'after';
      const compensateUndo = vi.fn(); const compensateRedo = vi.fn();
      useEditorStore.getState().commitCompletedDocumentResourceCommand('Verified ordinary resources', before, { ...before, name: 'After' },
        () => { pixels = 'after'; }, () => { pixels = 'before'; }, undefined, undefined,
        { resourceReplayRecovery: { compensateUndo, compensateRedo,
          verifyPublishedUndo: () => { if (pixels !== 'before') throw new Error('Undo verification failed'); },
          verifyPublishedRedo: () => { if (pixels !== 'after') throw new Error('Redo verification failed'); } } });
      if (direction === 'redo') {
        useEditorStore.getState().markDocumentSaved();
        useEditorStore.getState().undo();
      }
      const sourceHistory = useEditorStore.getState().history;
      const unsubscribe = useEditorStore.subscribe((state, previous) => {
        if (state.document !== previous.document) pixels = 'corrupt';
      });
      try { expect(() => useEditorStore.getState()[direction]()).toThrow('resource verification failed'); } finally { unsubscribe(); }
      expect(useEditorStore.getState().document?.name).toBe(direction === 'undo' ? before.name : 'After');
      expect(useEditorStore.getState().history).toBe(sourceHistory);
      expect(useEditorStore.getState().dirty).toBe(true);
      expect(compensateUndo).not.toHaveBeenCalled(); expect(compensateRedo).not.toHaveBeenCalled();
      expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({ documentId: before.id, reason: 'restore-integrity-failed' });
      expect(() => useEditorStore.getState().previewDocument({ ...before, name: 'Blocked' })).toThrow('recovery is required');
    });

    it('quarantines an asynchronous compensation instead of releasing ordinary edit permission', async () => {
      vi.resetModules();
      const { useEditorStore } = await import('./editorStore');
      const before = createBlankDocument(2, 2, 'Ordinary async compensation');
      useEditorStore.getState().setDocument(before);
      const compensateUndo = vi.fn(async () => undefined);
      useEditorStore.getState().commitCompletedDocumentResourceCommand('Async compensation', before, { ...before, name: 'After' }, vi.fn(),
        () => { throw new Error('Partial write failed'); }, undefined, undefined,
        { resourceReplayRecovery: { compensateUndo, compensateRedo: vi.fn(), verifyPublishedUndo: vi.fn(), verifyPublishedRedo: vi.fn() } });
      const predecessor = useEditorStore.getState().document;
      const history = useEditorStore.getState().history;
      expect(() => useEditorStore.getState().undo()).toThrow('recovery is required');
      expect(compensateUndo).toHaveBeenCalledOnce();
      expect(useEditorStore.getState().document).toBe(predecessor);
      expect(useEditorStore.getState().history).toBe(history);
      expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({ documentId: before.id, reason: 'restore-integrity-failed' });
    });
  });
});

describe('editorStore.ungroupMaskRecovery', () => {
  function resourceBridge(overrides: Partial<LayerResourceBridge>): LayerResourceBridge {
    return {
      applyCoverage: () => {}, applyCoverageRegion: () => {}, applyDisplacementWarp: () => {},
      applyImage: () => {}, applyMask: () => {}, captureCompositeSample: () => null,
      captureHistogram: () => null, clearLayer: () => {}, copyLayer: () => {}, copyMask: () => {},
      createLayer: () => {}, createMask: () => {}, deleteMask: () => {}, disposeBackup: () => {},
      disposeLayer: () => {}, duplicateLayer: () => {}, flipLayer: () => {}, getPerfStats: () => null,
      invalidateEffectCache: () => {}, invalidateEffectCaches: () => {}, replaceLayer: () => {},
      replaceMask: () => {}, resampleDrawable: () => {}, restoreLayer: () => {}, restoreMask: () => {},
      rotateLayer: () => {}, runBenchmark: () => null, uploadMask: () => {}, ...overrides,
    };
  }

  type RestorationFailure = 'before-allocation' | 'after-drawable' | 'after-mask' | 'replace-mask';

  async function maskedUngroupFixture() {
    vi.resetModules();
    const { useEditorStore } = await import('./editorStore');
    const group = createGroupLayer({ id: 'group', name: 'Masked group', width: 10, height: 10, hasMask: true });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 10, height: 10, parentId: group.id });
    const before = createDocument({ name: 'Masked Ungroup', width: 10, height: 10, layers: [child, group], activeLayerId: group.id });
    const originalMask = Float32Array.from({ length: 100 }, (_, index) => index / 99);
    const drawables = new Set([group.id]);
    const masks = new Map([[group.id, originalMask.slice()]]);
    const restorationError = new Error('Mask restoration failed');
    const cleanupError = new Error('Partial group cleanup failed');
    const failures: { restoration: RestorationFailure | null; cleanup: 'before-release' | 'after-release' | null } = {
      restoration: null,
      cleanup: null,
    };
    const transferMask = (sourceId: string, targetId: string) => {
      const source = masks.get(sourceId);
      if (!source) throw new Error('Required mask backup is absent');
      masks.set(targetId, source.slice());
    };
    const copyMask = vi.fn(transferMask);
    const createMask = vi.fn<LayerResourceBridge['createMask']>((layer, fill) => {
      if (failures.restoration === 'before-allocation') throw restorationError;
      drawables.add(layer.id);
      if (failures.restoration === 'after-drawable') throw restorationError;
      masks.set(layer.id, new Float32Array(100).fill(fill));
      if (failures.restoration === 'after-mask') throw restorationError;
    });
    const replaceMask = vi.fn((sourceId: string, targetId: string) => {
      transferMask(sourceId, targetId);
      if (failures.restoration === 'replace-mask') throw restorationError;
    });
    const disposeLayer = vi.fn((id: string) => {
      if (failures.cleanup === 'before-release') throw cleanupError;
      drawables.delete(id);
      masks.delete(id);
      if (failures.cleanup === 'after-release') throw cleanupError;
    });
    const disposeBackup = vi.fn((id: string) => { masks.delete(id); });
    useEditorStore.getState().setResourceBridge(resourceBridge({
      copyMask, createMask, replaceMask, disposeLayer, disposeBackup,
    }));
    useEditorStore.getState().setDocument(before);
    useEditorStore.getState().setActiveEditTarget({ kind: 'mask', layerId: group.id });
    useEditorStore.getState().ungroupLayer(group.id);
    const backup = copyMask.mock.calls[0]?.[1];
    if (!backup) throw new Error('Expected a retained mask backup');
    const after = useEditorStore.getState().document;
    const history = useEditorStore.getState().history;
    const command = history.undoStack.at(-1);
    if (!command) throw new Error('Expected a retained Ungroup command');
    return {
      useEditorStore, before, after, history, command, group, backup, originalMask, drawables, masks,
      failures, restorationError, cleanupError, copyMask, createMask, replaceMask, disposeLayer, disposeBackup,
    };
  }

  describe('masked Ungroup Undo failure cleanup', () => {
    it.each<RestorationFailure>(['before-allocation', 'after-drawable', 'after-mask', 'replace-mask'])(
      'releases %s restoration resources and retains the exact retry checkpoint', async (failure) => {
        const fixture = await maskedUngroupFixture();
        const { useEditorStore, group, failures, drawables, masks, backup, originalMask } = fixture;
        failures.restoration = failure;

        for (let attempt = 0; attempt < 2; attempt++) {
          expect(() => useEditorStore.getState().undo()).toThrow(fixture.restorationError);
          expect(useEditorStore.getState().document).toBe(fixture.after);
          expect(useEditorStore.getState().history).toBe(fixture.history);
          expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(fixture.command);
          expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
          expect(useEditorStore.getState().automationIsolationQuarantine).toBeNull();
          expect(drawables.has(group.id)).toBe(false);
          expect(masks.has(group.id)).toBe(false);
          expect(masks.get(backup)).toEqual(originalMask);
          expect(fixture.disposeBackup).not.toHaveBeenCalled();
        }
        expect(fixture.disposeLayer).toHaveBeenCalledTimes(3);
        failures.restoration = null;
        useEditorStore.getState().undo();
        expect(useEditorStore.getState().document).toBe(fixture.before);
        expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId: group.id });
        expect(drawables.has(group.id)).toBe(true);
        expect(masks.get(group.id)).toEqual(originalMask);
        useEditorStore.getState().redo();
        expect(useEditorStore.getState().document).toBe(fixture.after);
        expect(fixture.copyMask).toHaveBeenCalledOnce();
        expect(drawables.has(group.id)).toBe(false);
        expect(masks.has(group.id)).toBe(false);
        useEditorStore.getState().clearHistory();
        expect(fixture.disposeBackup).toHaveBeenCalledExactlyOnceWith(backup);
        expect(masks.has(backup)).toBe(false);
      },
    );

    describe.each(['before-release', 'after-release'] as const)('%s cleanup failure', (cleanupFailure) => {
      it.each([false, true])('quarantines the retained checkpoint when subscriberThrows=%s', async (subscriberThrows) => {
        const fixture = await maskedUngroupFixture();
        const { useEditorStore, failures, group, masks, backup, originalMask } = fixture;
        failures.restoration = 'after-mask';
        failures.cleanup = cleanupFailure;
        const subscriberError = new Error('Quarantine notification failed');
        const unsubscribe = useEditorStore.subscribe((state) => {
          if (subscriberThrows && state.automationIsolationQuarantine) throw subscriberError;
        });
        let replayError: unknown;
        try { useEditorStore.getState().undo(); }
        catch (error) { replayError = error; }
        finally { unsubscribe(); }

        expect(replayError).toMatchObject({
          name: 'AggregateError', message: 'Document resource replay failed and recovery is required.',
        });
        const errors = (replayError as { errors: readonly unknown[] }).errors;
        expect(errors).toContain(fixture.restorationError);
        expect(errors).toContain(fixture.cleanupError);
        if (subscriberThrows) expect(errors).toContain(subscriberError);
        expect(useEditorStore.getState().document).toBe(fixture.after);
        expect(useEditorStore.getState().history).toBe(fixture.history);
        expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(fixture.command);
        expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
        expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(true);
        expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
          documentId: fixture.before.id, reason: 'restore-integrity-failed',
        });
        expect(fixture.drawables.has(group.id)).toBe(cleanupFailure === 'before-release');
        expect(masks.has(group.id)).toBe(cleanupFailure === 'before-release');
        expect(masks.get(backup)).toEqual(originalMask);

        for (const action of [
          () => useEditorStore.getState().undo(),
          () => useEditorStore.getState().redo(),
          () => useEditorStore.getState().clearHistory(),
          () => useEditorStore.getState().setDocument(null),
          () => useEditorStore.getState().setLayerOpacity('child', 0.5),
        ]) expect(action).toThrow();
        expect(fixture.createMask).toHaveBeenCalledOnce();
        expect(fixture.replaceMask).not.toHaveBeenCalled();
        expect(fixture.disposeLayer).toHaveBeenCalledTimes(2);
        expect(fixture.copyMask).toHaveBeenCalledOnce();
        expect(fixture.disposeBackup).not.toHaveBeenCalled();
        expect(useEditorStore.getState().document).toBe(fixture.after);
        expect(useEditorStore.getState().history).toBe(fixture.history);
      });
    });
  });
});

describe('editorStore.acquisitionSafety', () => {
  let useEditorStore: typeof import('./editorStore').useEditorStore;
  beforeEach(async () => {
    vi.resetModules();
    ({ useEditorStore } = await import('./editorStore'));
  });


  describe('document isolation acquisition safety', () => {
    it('fails closed and quarantines when a subscriber drops the public guard during acquisition', () => {
      const source = createBlankDocument(20, 20, 'Acquisition guard source');
      useEditorStore.getState().setDocument(source);
      let dropped = false;
      const unsubscribe = useEditorStore.subscribe((state) => {
        if (!dropped && state.automationDocumentIsolationActive) {
          dropped = true;
          useEditorStore.setState({ automationDocumentIsolationActive: false });
        }
      });

      expect(() => useEditorStore.getState().acquireDocumentIsolation(source.id, { mode: 'permissive' }))
        .toThrow('was not published');
      unsubscribe();

      const state = useEditorStore.getState();
      expect(dropped).toBe(true);
      expect(state.automationDocumentIsolationActive).toBe(true);
      expect(state.automationIsolationQuarantine).toEqual({ documentId: source.id, reason: 'restore-integrity-failed' });
      expect(() => state.previewDocument({ ...source, name: 'Must stay blocked' })).toThrow('recovery is required');
    });
  });
});

describe('editorStore.ownershipLaundering', () => {
  let useEditorStore: typeof import('./editorStore').useEditorStore;
  beforeEach(async () => {
    vi.resetModules();
    ({ useEditorStore } = await import('./editorStore'));
  });


  describe('permissive ownership advancement', () => {
    it('rejects every official preview/settlement path after a raw same-id clone and never runs the release finalizer', () => {
      const source = createBlankDocument(20, 20, 'Ownership laundering source');
      useEditorStore.getState().setDocument(source);
      const token = useEditorStore.getState().acquireDocumentIsolation(source.id, { mode: 'permissive' });
      const layerId = source.activeLayerId;
      if (!layerId) throw new Error('Expected a layer.');
      const opacity = useEditorStore.getState().beginLayerOpacityChange(layerId);
      if (opacity.status !== 'started') throw new Error('Expected an opacity token.');
      expect(useEditorStore.getState().cancelLayerOpacityChange(opacity.token).status).toBe('cancelled');
      useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
      const owned = useEditorStore.getState().document!;
      const effect = owned.layers.find((layer) => layer.id === layerId)?.effects[0];
      if (!effect) throw new Error('Expected an effect.');
      const draft = useEditorStore.getState().beginEffectParamChange(layerId, effect.id);
      if (draft.status !== 'started') throw new Error('Expected an effect draft.');
      const rawClone = { ...owned, layers: [...owned.layers] };
      useEditorStore.setState({ document: rawClone });
      expect(useEditorStore.getState().isolationOwnsDocument(token, rawClone)).toBe(false);

      const mutators = [
        () => useEditorStore.getState().previewDocument({ ...rawClone, name: 'Foreign preview' }),
        () => useEditorStore.getState().setActiveLayer(layerId),
      ];
      for (const [index, mutate] of mutators.entries()) {
        expect(mutate, `mutator ${index}`).toThrow('lost ownership');
        expect(useEditorStore.getState().document).toBe(rawClone);
        expect(useEditorStore.getState().isolationOwnsDocument(token, rawClone)).toBe(false);
      }

      expect(useEditorStore.getState().beginLayerOpacityChange(layerId).status).toBe('refused');
      expect(useEditorStore.getState().previewLayerOpacity(opacity.token, 0.5).status).toBe('refused');
      expect(useEditorStore.getState().commitLayerOpacityChange(opacity.token).status).toBe('refused');
      expect(useEditorStore.getState().cancelLayerOpacityChange(opacity.token).status).toBe('refused');
      expect(useEditorStore.getState().keepLayerOpacityCurrentState(opacity.token).status).toBe('refused');

      expect(useEditorStore.getState().previewEffectOpacity(draft.token, 0.5).status).toBe('refused');
      expect(useEditorStore.getState().previewEffectParam(draft.token, 'brightness', 0.1).status).toBe('refused');
      expect(useEditorStore.getState().commitEffectParamChange(draft.token).status).toBe('refused');
      expect(useEditorStore.getState().document).toBe(rawClone);
      expect(useEditorStore.getState().isolationOwnsDocument(token, rawClone)).toBe(false);

      const finalize = vi.fn();
      expect(() => useEditorStore.getState().releaseDocumentIsolation(token, () => false, finalize)).toThrow('postcondition failed');
      expect(finalize).not.toHaveBeenCalled();
      expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({ documentId: source.id, reason: 'restore-integrity-failed' });
    });
  });
});

describe('editorStore.permissiveOwnership', () => {
  let useEditorStore: typeof import('./editorStore').useEditorStore;
  beforeEach(async () => {
    vi.resetModules();
    ({ useEditorStore } = await import('./editorStore'));
  });


  describe('permissive document isolation ownership', () => {
    it('treats a raw same-id clone as foreign and retains recovery instead of releasing over it', () => {
      const source = createBlankDocument(20, 20, 'Raw clone source');
      useEditorStore.getState().setDocument(source);
      const token = useEditorStore.getState().acquireDocumentIsolation(source.id, { mode: 'permissive' });
      const rawSameIdClone = { ...source, layers: [...source.layers] };

      useEditorStore.setState({ document: rawSameIdClone });
      expect(useEditorStore.getState().isolationOwnsDocument(token, rawSameIdClone)).toBe(false);
      expect(() => useEditorStore.getState().releaseDocumentIsolation(token, () => {
        return useEditorStore.getState().isolationOwnsDocument(token, useEditorStore.getState().document!);
      })).toThrow('postcondition failed');
      expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
        documentId: source.id,
        reason: 'restore-integrity-failed',
      });
    });
  });
});

describe('editorStore.releasePostcondition', () => {
  let useEditorStore: typeof import('./editorStore').useEditorStore;
  beforeEach(async () => {
    vi.resetModules();
    ({ useEditorStore } = await import('./editorStore'));
  });


  describe('document isolation release postconditions', () => {
    it('tracks official tokenless permissive mutations by exact object', () => {
      const source = createBlankDocument(20, 20, 'Permissive ownership source');
      useEditorStore.getState().setDocument(source);
      const token = useEditorStore.getState().acquireDocumentIsolation(source.id, { mode: 'permissive' });

      const officialMutation = { ...source, name: 'Official permissive preview' };
      useEditorStore.getState().previewDocument(officialMutation);
      expect(useEditorStore.getState().isolationOwnsDocument(token, officialMutation)).toBe(true);

      const layerId = officialMutation.activeLayerId;
      if (!layerId) throw new Error('Expected a permissive ownership layer.');
      useEditorStore.getState().setActiveLayer(layerId);
      const layerOpacity = useEditorStore.getState().beginLayerOpacityChange(layerId);
      if (layerOpacity.status !== 'started') throw new Error('Expected a layer opacity token.');
      expect(useEditorStore.getState().previewLayerOpacity(layerOpacity.token, 0.6).status).toBe('previewed');
      const opacityPreview = useEditorStore.getState().document;
      expect(opacityPreview).not.toBeNull();
      expect(useEditorStore.getState().isolationOwnsDocument(token, opacityPreview!)).toBe(true);

      expect(useEditorStore.getState().commitLayerOpacityChange(layerOpacity.token)).toEqual({ status: 'committed', undoReady: true });
      useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
      const effect = useEditorStore.getState().document?.layers.find((layer) => layer.id === layerId)?.effects[0];
      if (!effect) throw new Error('Expected a permissive ownership effect.');
      const opacityDraft = useEditorStore.getState().beginEffectParamChange(layerId, effect.id, 'opacity');
      if (opacityDraft.status !== 'started') throw new Error('Expected an opacity draft.');
      useEditorStore.getState().previewEffectOpacity(opacityDraft.token, 0.6);
      const effectOpacityPreview = useEditorStore.getState().document;
      expect(effectOpacityPreview).not.toBeNull();
      expect(useEditorStore.getState().isolationOwnsDocument(token, effectOpacityPreview!)).toBe(true);
      expect(useEditorStore.getState().commitEffectParamChange(opacityDraft.token).status).toBe('committed');
      const paramDraft = useEditorStore.getState().beginEffectParamChange(layerId, effect.id);
      if (paramDraft.status !== 'started') throw new Error('Expected a parameter draft.');
      useEditorStore.getState().previewEffectParam(paramDraft.token, 'brightness', 0.1);
      const effectParamPreview = useEditorStore.getState().document;
      expect(effectParamPreview).not.toBeNull();
      expect(useEditorStore.getState().isolationOwnsDocument(token, effectParamPreview!)).toBe(true);
      useEditorStore.getState().commitEffectParamChange(paramDraft.token);
      const settledPreview = useEditorStore.getState().document;
      expect(settledPreview).not.toBeNull();
      expect(useEditorStore.getState().isolationOwnsDocument(token, settledPreview!)).toBe(true);

      const finalize = vi.fn();
      expect(() => useEditorStore.getState().releaseDocumentIsolation(token, () => {
        return useEditorStore.getState().document === settledPreview;
      }, finalize)).not.toThrow();
      expect(finalize).toHaveBeenCalledOnce();
    });

    it('quarantines when a raw same-id clone is injected during the public release falling edge', () => {
      const source = createBlankDocument(20, 20, 'Release postcondition source');
      useEditorStore.getState().setDocument(source);
      const sourceSession = useEditorStore.getState().captureDocumentSession();
      const token = useEditorStore.getState().acquireDocumentIsolation(source.id);

      let tampered = false;
      const unsubscribe = useEditorStore.subscribe((state, previousState) => {
        if (!tampered && previousState.automationDocumentIsolationActive && !state.automationDocumentIsolationActive) {
          tampered = true;
          useEditorStore.setState({ document: { ...source, layers: [...source.layers] } });
        }
      });

      expect(() => useEditorStore.getState().releaseDocumentIsolation(token, () => {
        const current = useEditorStore.getState().captureDocumentSession();
        return current.document === sourceSession.document && current.viewport === sourceSession.viewport;
      })).toThrow('postcondition failed');
      unsubscribe();

      const quarantined = useEditorStore.getState();
      expect(tampered).toBe(true);
      expect(quarantined.automationDocumentIsolationActive).toBe(true);
      expect(quarantined.automationIsolationQuarantine).toEqual({
        documentId: source.id,
        reason: 'restore-integrity-failed',
      });
      expect(() => quarantined.releaseDocumentIsolation(token, () => true)).toThrow('recovery is required');
      expect(() => quarantined.restoreDocumentSession(sourceSession, token)).toThrow('recovery is required');
    });

  });
});

describe('editorStore.variantRollbackReentrancy', () => {
  let useEditorStore: typeof import('./editorStore').useEditorStore;
  beforeEach(async () => {
    vi.resetModules();
    ({ useEditorStore } = await import('./editorStore'));
  });

  describe('automation variant rollback reentrancy', () => {
    it('rejects a synchronous completed-resource commit during an inverse revision publication', async () => {
      const source = createBlankDocument(20, 20, 'Rollback reentrancy source');
      const inverse = vi.fn();
      useEditorStore.getState().setDocument(source);
      const sourceSession = useEditorStore.getState().captureDocumentSession();
      let attempted = false;
      let injectionError: unknown;
      const unsubscribe = useEditorStore.subscribe((state, previous) => {
        if (!attempted && state.automationDocumentIsolationActive && state.document !== previous.document) {
          attempted = true;
          try {
            useEditorStore.getState().commitCompletedResourceCommand(
              'Subscriber rollback injection',
              () => undefined,
              () => undefined,
            );
          } catch (error) {
            injectionError = error;
          }
        }
      });

      try {
        await useEditorStore.getState().withRevertedDocumentState(async () => {
          useEditorStore.getState().commitCompletedResourceCommand(
            'Variant resource command',
            () => undefined,
            inverse,
          );
        });
      } finally {
        unsubscribe();
      }

      expect(attempted).toBe(true);
      expect(injectionError).toBeInstanceOf(Error);
      expect((injectionError as Error).message).toBe('An undo or redo transition is already running.');
      expect(inverse).toHaveBeenCalledOnce();
      expect(useEditorStore.getState().document).toBe(sourceSession.document);
      expect(useEditorStore.getState().history).toBe(sourceSession.history);
      expect(useEditorStore.getState().history.undoStack).toEqual([]);
      expect(useEditorStore.getState().history.redoStack).toEqual([]);
      expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(false);
      expect(useEditorStore.getState().automationIsolationQuarantine).toBeNull();
    });

    it('quarantines when the resource runtime disappears after a variant command commits', async () => {
      const source = createBlankDocument(20, 20, 'Rollback bridge-loss source');
      const inverse = vi.fn();
      const disposeBackup = vi.fn();
      const bridge = { disposeBackup } as unknown as LayerResourceBridge;
      useEditorStore.getState().setResourceBridge(bridge);
      useEditorStore.getState().setDocument(source);

      await expect(useEditorStore.getState().withRevertedDocumentState(async () => {
        useEditorStore.getState().commitCompletedResourceCommand(
          'Variant command before context loss',
          () => undefined,
          inverse,
          ['variant-backup'],
        );
        await Promise.resolve();
        useEditorStore.getState().setResourceBridge(null);
      })).rejects.toThrow('Automation variant cleanup was incomplete.');

      // The inverse and backup disposal would silently no-op through their
      // optional current-bridge lookups. Rollback must retain the branch instead.
      expect(inverse).not.toHaveBeenCalled();
      expect(disposeBackup).not.toHaveBeenCalled();
      expect(useEditorStore.getState().document).not.toBe(source);
      expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual([
        'Variant command before context loss',
      ]);
      expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(true);
      expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
        documentId: source.id,
        reason: 'restore-integrity-failed',
      });
    });
  });
});

describe('editorStore.resourceReplayAsyncApplyQuarantine', () => {
  let useEditorStore: typeof import('./editorStore').useEditorStore;
  beforeEach(async () => {
    vi.resetModules();
    ({ useEditorStore } = await import('./editorStore'));
  });


  it('quarantines an async resource replay callback before model or cursor publication', () => {
    const before = createBlankDocument(2, 2, 'Before async replay');
    useEditorStore.getState().setDocument(before);
    const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
    const compensateUndo = vi.fn();
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Async resource replay',
      before,
      { ...before, name: 'After async replay' },
      () => undefined,
      async () => {
        // Exact target identity is not publication proof when it came from the
        // untrusted callback before the host's synchronous model publication.
        useEditorStore.setState({ document: before });
      },
      undefined,
      undefined,
      {
        isolationToken: publicationToken,
        resourceReplayRecovery: {
          compensateRedo: vi.fn(),
          compensateUndo,
          verifyPublishedRedo: vi.fn(),
          verifyPublishedUndo: vi.fn(),
        },
      },
    );
    const postimage = useEditorStore.getState().document;
    const history = useEditorStore.getState().history;
    useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
      useEditorStore.getState().document === postimage
    ));

    expect(() => useEditorStore.getState().undo()).toThrow(
      'Document resource replay failed and recovery is required.',
    );
    expect(compensateUndo).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history).toBe(history);
    expect(useEditorStore.getState().automationIsolationQuarantine).toMatchObject({
      documentId: before.id,
      reason: 'restore-integrity-failed',
    });
  });
});

describe('editorStore.resourceReplayAsyncCompensationQuarantine', () => {
  let useEditorStore: typeof import('./editorStore').useEditorStore;
  beforeEach(async () => {
    vi.resetModules();
    ({ useEditorStore } = await import('./editorStore'));
  });


  it('quarantines an async resource compensation instead of treating it as restored', () => {
    const before = createBlankDocument(2, 2, 'Before async compensation');
    useEditorStore.getState().setDocument(before);
    const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
    const compensateUndo = vi.fn(async () => undefined);
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Async resource compensation',
      before,
      { ...before, name: 'After async compensation' },
      () => undefined,
      () => {
        throw new Error('resource replay failed');
      },
      undefined,
      undefined,
      {
        isolationToken: publicationToken,
        resourceReplayRecovery: {
          compensateRedo: vi.fn(),
          compensateUndo,
          verifyPublishedRedo: vi.fn(),
          verifyPublishedUndo: vi.fn(),
        },
      },
    );
    const postimage = useEditorStore.getState().document;
    const history = useEditorStore.getState().history;
    useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
      useEditorStore.getState().document === postimage
    ));

    let replayError: unknown = null;
    try {
      useEditorStore.getState().undo();
    } catch (error) {
      replayError = error;
    }

    expect((replayError as { errors: Error[] }).errors.map((error) => error.message)).toEqual([
      'resource replay failed',
      'Document resource replay callbacks must complete synchronously.',
    ]);
    expect(compensateUndo).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().document).toBe(postimage);
    expect(useEditorStore.getState().history).toBe(history);
    expect(useEditorStore.getState().automationIsolationQuarantine).toMatchObject({
      documentId: before.id,
      reason: 'restore-integrity-failed',
    });
  });
});

describe('editorStore.resourceReplayIdentityQuarantine', () => {
  let useEditorStore: typeof import('./editorStore').useEditorStore;
  beforeEach(async () => {
    vi.resetModules();
    ({ useEditorStore } = await import('./editorStore'));
  });


  it('quarantines without compensation after resource replay loses the exact model predecessor', () => {
    const before = createBlankDocument(2, 2, 'Before replay identity drift');
    useEditorStore.getState().setDocument(before);
    const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
    const compensateUndo = vi.fn();
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Identity-drift resource edit',
      before,
      { ...before, name: 'After replay identity drift' },
      () => undefined,
      () => {
        const current = useEditorStore.getState().document;
        if (!current) throw new Error('Expected a replay predecessor.');
        useEditorStore.setState({ document: { ...current, layers: [...current.layers] } });
      },
      undefined,
      undefined,
      {
        isolationToken: publicationToken,
        resourceReplayRecovery: {
          compensateRedo: vi.fn(),
          compensateUndo,
          verifyPublishedRedo: vi.fn(),
          verifyPublishedUndo: vi.fn(),
        },
      },
    );
    const history = useEditorStore.getState().history;
    const postimage = useEditorStore.getState().document;
    useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
      useEditorStore.getState().document === postimage
    ));

    expect(() => useEditorStore.getState().undo()).toThrow(
      'Document resource replay failed and recovery is required.',
    );
    expect(compensateUndo).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).not.toBe(postimage);
    expect(useEditorStore.getState().document).toMatchObject({
      id: postimage?.id,
      revision: postimage?.revision,
    });
    expect(useEditorStore.getState().history).toBe(history);
    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(true);
    expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
      documentId: before.id,
      reason: 'restore-integrity-failed',
    });
  });
});

describe('editorStore.resourceReplayOrdinaryAsyncQuarantine', () => {
  let useEditorStore: typeof import('./editorStore').useEditorStore;
  beforeEach(async () => {
    vi.resetModules();
    ({ useEditorStore } = await import('./editorStore'));
  });

  it('quarantines an ordinary asynchronous replay callback without treating compensation as synchronous proof', () => {
    const before = createBlankDocument(2, 2, 'Ordinary async replay');
    useEditorStore.getState().setDocument(before);
    const compensateUndo = vi.fn();
    useEditorStore.getState().commitCompletedDocumentResourceCommand('Ordinary async resources', before, { ...before, name: 'After' }, vi.fn(),
      async () => undefined, undefined, undefined,
      { resourceReplayRecovery: { compensateUndo, compensateRedo: vi.fn(), verifyPublishedUndo: vi.fn(), verifyPublishedRedo: vi.fn() } });
    const predecessor = useEditorStore.getState().document;
    const history = useEditorStore.getState().history;
    expect(() => useEditorStore.getState().undo()).toThrow('recovery is required');
    expect(compensateUndo).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(predecessor);
    expect(useEditorStore.getState().history).toBe(history);
    expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({ documentId: before.id, reason: 'restore-integrity-failed' });
    expect(() => useEditorStore.getState().previewDocument({ ...before, name: 'Unrelated edit' })).toThrow('recovery is required');
  });
});

describe('editorStore.resourceReplayOrdinaryRedoQuarantine', () => {
  let useEditorStore: typeof import('./editorStore').useEditorStore;
  beforeEach(async () => {
    vi.resetModules();
    ({ useEditorStore } = await import('./editorStore'));
  });

  it('quarantines an ordinary Redo after bridge loss defeats whole-predecessor compensation', () => {
    const before = createBlankDocument(2, 2, 'Ordinary Redo quarantine');
    useEditorStore.getState().setDocument(before);
    let bridgeAvailable = true;
    let pixels = 'after';
    const dispose = vi.fn();
    const compensateRedo = vi.fn(() => { if (!bridgeAvailable) throw new Error('Backing bridge lost'); pixels = 'before'; });
    useEditorStore.getState().commitCompletedDocumentResourceCommand('Ordinary partial Redo', before, { ...before, name: 'After' },
      () => { pixels = 'partial'; bridgeAvailable = false; throw new Error('Redo write failed'); }, () => { pixels = 'before'; }, undefined, undefined,
      { disposeRetainedSnapshots: dispose, resourceReplayRecovery: { compensateRedo, compensateUndo: vi.fn(),
        verifyPublishedUndo: () => { expect(pixels).toBe('before'); }, verifyPublishedRedo: vi.fn() } });
    useEditorStore.getState().undo();
    const history = useEditorStore.getState().history;
    const command = history.redoStack.at(-1)!;
    expect(() => useEditorStore.getState().redo()).toThrow('recovery is required');
    expect(compensateRedo).toHaveBeenCalledOnce(); expect(pixels).toBe('partial');
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history).toBe(history);
    expect(history.redoStack).toEqual([command]);
    expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({ documentId: before.id, reason: 'restore-integrity-failed' });
    expect(() => useEditorStore.getState().previewDocument({ ...before, name: 'Unrelated edit' })).toThrow('recovery is required');
    expect(() => useEditorStore.getState().setDocument(null)).toThrow('recovery is required');
    expect(() => useEditorStore.getState().undo()).toThrow();
    expect(() => useEditorStore.getState().redo()).toThrow();
    expect(dispose).not.toHaveBeenCalled();
  });
});

describe('editorStore.resourceReplayOrdinaryUndoQuarantine', () => {
  let useEditorStore: typeof import('./editorStore').useEditorStore;
  beforeEach(async () => {
    vi.resetModules();
    ({ useEditorStore } = await import('./editorStore'));
  });

  it('quarantines an ordinary partial Undo with failed compensation and retains its exact predecessor after observer errors', () => {
    const before = createBlankDocument(2, 2, 'Ordinary Undo quarantine');
    useEditorStore.getState().setDocument(before);
    let pixels = 'after';
    const dispose = vi.fn();
    const compensateUndo = vi.fn(() => { throw new Error('Undo compensation failed'); });
    useEditorStore.getState().commitCompletedDocumentResourceCommand('Ordinary partial Undo', before, { ...before, name: 'After' }, vi.fn(),
      () => { pixels = 'partial'; throw new Error('Undo write failed'); }, undefined, undefined,
      { disposeRetainedSnapshots: dispose, resourceReplayRecovery: { compensateUndo, compensateRedo: vi.fn(), verifyPublishedUndo: vi.fn(), verifyPublishedRedo: vi.fn() } });
    const predecessor = useEditorStore.getState().document;
    const history = useEditorStore.getState().history;
    const command = history.undoStack.at(-1)!;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (state.automationIsolationQuarantine !== previous.automationIsolationQuarantine) {
        expect(() => state.previewDocument({ ...before, name: 'Observer edit' })).toThrow('recovery is required');
        throw new Error('Quarantine observer failed');
      }
    });
    try { expect(() => useEditorStore.getState().undo()).toThrow('recovery is required'); } finally { unsubscribe(); }
    expect(pixels).toBe('partial'); expect(compensateUndo).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().document).toBe(predecessor);
    expect(useEditorStore.getState().history).toBe(history);
    expect(history.undoStack).toEqual([command]);
    expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({ documentId: before.id, reason: 'restore-integrity-failed' });
    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(true);
    expect(() => useEditorStore.getState().previewDocument({ ...before, name: 'Unrelated edit' })).toThrow('recovery is required');
    expect(() => useEditorStore.getState().setDocument(createBlankDocument(2, 2, 'Replacement'))).toThrow('recovery is required');
    expect(() => useEditorStore.getState().undo()).toThrow();
    expect(() => useEditorStore.getState().redo()).toThrow();
    expect(dispose).not.toHaveBeenCalled();
  });
});

describe('editorStore.resourceReplayPromiseObserverQuarantine', () => {
  let useEditorStore: typeof import('./editorStore').useEditorStore;
  beforeEach(async () => {
    vi.resetModules();
    ({ useEditorStore } = await import('./editorStore'));
  });


  it('quarantines when a pending replay Promise prevents rejection observation', () => {
    const before = createBlankDocument(2, 2, 'Before throwing Promise observer');
    useEditorStore.getState().setDocument(before);
    const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
    const compensateUndo = vi.fn();
    const pending = new Promise<void>(() => undefined);
    Object.defineProperty(pending, 'constructor', {
      get: () => {
        throw new Error('Promise constructor probe failed');
      },
    });
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Throwing Promise observer',
      before,
      { ...before, name: 'After throwing Promise observer' },
      () => undefined,
      () => pending,
      undefined,
      undefined,
      {
        isolationToken: publicationToken,
        resourceReplayRecovery: {
          compensateRedo: vi.fn(),
          compensateUndo,
          verifyPublishedRedo: vi.fn(),
          verifyPublishedUndo: vi.fn(),
        },
      },
    );
    const postimage = useEditorStore.getState().document;
    const history = useEditorStore.getState().history;
    useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
      useEditorStore.getState().document === postimage
    ));

    expect(() => useEditorStore.getState().undo()).toThrow(
      'Document resource replay failed and recovery is required.',
    );
    expect(compensateUndo).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(postimage);
    expect(useEditorStore.getState().history).toBe(history);
    expect(useEditorStore.getState().automationIsolationQuarantine).toMatchObject({
      documentId: before.id,
      reason: 'restore-integrity-failed',
    });
  });
});

describe('editorStore.resourceReplayQuarantine', () => {
  let useEditorStore: typeof import('./editorStore').useEditorStore;
  beforeEach(async () => {
    vi.resetModules();
    ({ useEditorStore } = await import('./editorStore'));
  });


  it('retains a terminal replay quarantine when compensation and its subscriber notification fail', () => {
    const before = createBlankDocument(2, 2, 'Before replay quarantine');
    useEditorStore.getState().setDocument(before);
    const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
    const compensateUndo = vi.fn(() => {
      throw new Error('resource compensation failed');
    });
    const disposeRetainedSnapshots = vi.fn();
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Uncertain resource edit',
      before,
      { ...before, name: 'After replay quarantine' },
      () => undefined,
      () => {
        throw new Error('resource replay failed');
      },
      undefined,
      undefined,
      {
        isolationToken: publicationToken,
        disposeRetainedSnapshots,
        resourceReplayRecovery: {
          compensateRedo: vi.fn(),
          compensateUndo,
          verifyPublishedRedo: vi.fn(),
          verifyPublishedUndo: vi.fn(),
        },
      },
    );
    const postimage = useEditorStore.getState().document;
    const history = useEditorStore.getState().history;
    useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
      useEditorStore.getState().document === postimage
    ));
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (state.automationIsolationQuarantine !== previous.automationIsolationQuarantine) {
        useEditorStore.setState({
          document: before,
          history: {
            ...state.history,
            undoStack: [],
            redoStack: [],
            estimatedMemoryBytes: 0,
          },
        });
        throw new Error('quarantine subscriber failed');
      }
    });

    let replayError: unknown = null;
    try {
      useEditorStore.getState().undo();
    } catch (error) {
      replayError = error;
    } finally {
      unsubscribe();
    }

    expect(replayError).toMatchObject({
      name: 'AggregateError',
      message: 'Document resource replay failed and recovery is required.',
    });
    expect((replayError as { errors: Error[] }).errors.map((error) => error.message)).toEqual([
      'resource replay failed',
      'resource compensation failed',
      'quarantine subscriber failed',
    ]);
    expect(compensateUndo).toHaveBeenCalledOnce();
    expect(disposeRetainedSnapshots).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history).toBe(history);
    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(true);
    expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
      documentId: before.id,
      reason: 'restore-integrity-failed',
    });
    expect(() => useEditorStore.getState().previewDocument({ ...before, name: 'Blocked edit' }))
      .toThrow('recovery is required');
  });
});

describe('editorStore.resourceReplayRedoQuarantine', () => {
  let useEditorStore: typeof import('./editorStore').useEditorStore;
  beforeEach(async () => {
    vi.resetModules();
    ({ useEditorStore } = await import('./editorStore'));
  });


  it('does not reconcile Redo when a quarantine subscriber substitutes the exact target', () => {
    const before = createBlankDocument(2, 2, 'Before redo quarantine');
    useEditorStore.getState().setDocument(before);
    const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
    let failRedo = false;
    const compensateRedo = vi.fn(() => {
      throw new Error('redo compensation failed');
    });
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Uncertain redo resource edit',
      before,
      { ...before, name: 'After redo quarantine' },
      () => {
        if (failRedo) throw new Error('redo resource replay failed');
      },
      () => undefined,
      undefined,
      undefined,
      {
        isolationToken: publicationToken,
        resourceReplayRecovery: {
          compensateRedo,
          compensateUndo: vi.fn(),
          verifyPublishedRedo: vi.fn(),
          verifyPublishedUndo: vi.fn(),
        },
      },
    );
    const initialPostimage = useEditorStore.getState().document;
    useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
      useEditorStore.getState().document === initialPostimage
    ));

    useEditorStore.getState().undo();
    useEditorStore.getState().redo();
    const exactRedoTarget = useEditorStore.getState().document;
    useEditorStore.getState().undo();
    const historyBeforeFailedRedo = useEditorStore.getState().history;
    failRedo = true;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (state.automationIsolationQuarantine !== previous.automationIsolationQuarantine) {
        useEditorStore.setState({ document: exactRedoTarget });
        throw new Error('redo quarantine subscriber failed');
      }
    });

    let replayError: unknown = null;
    try {
      useEditorStore.getState().redo();
    } catch (error) {
      replayError = error;
    } finally {
      unsubscribe();
    }

    expect((replayError as { errors: Error[] }).errors.map((error) => error.message)).toEqual([
      'redo resource replay failed',
      'redo compensation failed',
      'redo quarantine subscriber failed',
    ]);
    expect(compensateRedo).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().document).toBe(exactRedoTarget);
    expect(useEditorStore.getState().history).toBe(historyBeforeFailedRedo);
    expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
      documentId: before.id,
      reason: 'restore-integrity-failed',
    });
  });
});

describe('editorStore.resourceReplayThenProbeQuarantine', () => {
  let useEditorStore: typeof import('./editorStore').useEditorStore;
  beforeEach(async () => {
    vi.resetModules();
    ({ useEditorStore } = await import('./editorStore'));
  });


  it('quarantines when inspecting a replay callback result cannot prove synchronous completion', () => {
    const before = createBlankDocument(2, 2, 'Before throwing then probe');
    useEditorStore.getState().setDocument(before);
    const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
    const compensateUndo = vi.fn();
    const uncertainResult = Object.defineProperty({}, 'then', {
      get: () => {
        throw new Error('then probe failed');
      },
    });
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Throwing then probe',
      before,
      { ...before, name: 'After throwing then probe' },
      () => undefined,
      () => uncertainResult,
      undefined,
      undefined,
      {
        isolationToken: publicationToken,
        resourceReplayRecovery: {
          compensateRedo: vi.fn(),
          compensateUndo,
          verifyPublishedRedo: vi.fn(),
          verifyPublishedUndo: vi.fn(),
        },
      },
    );
    const postimage = useEditorStore.getState().document;
    const history = useEditorStore.getState().history;
    useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
      useEditorStore.getState().document === postimage
    ));

    expect(() => useEditorStore.getState().undo()).toThrow(
      'Document resource replay failed and recovery is required.',
    );
    expect(compensateUndo).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(postimage);
    expect(useEditorStore.getState().history).toBe(history);
    expect(useEditorStore.getState().automationIsolationQuarantine).toMatchObject({
      documentId: before.id,
      reason: 'restore-integrity-failed',
    });
  });
});

describe('editorStore.revertedGuard', () => {
  let useEditorStore: typeof import('./editorStore').useEditorStore;
  beforeEach(async () => {
    vi.resetModules();
    ({ useEditorStore } = await import('./editorStore'));
  });


  describe('reverted document isolation public guard coherence', () => {
    it('quarantines when a subscriber drops the public guard during a reverted variant', async () => {
      const source = createBlankDocument(20, 20, 'Reverted guard source');
      useEditorStore.getState().setDocument(source);
      let flipped = false;
      const unsubscribe = useEditorStore.subscribe((state) => {
        if (!flipped && state.automationDocumentIsolationActive) {
          flipped = true;
          useEditorStore.setState({ automationDocumentIsolationActive: false });
        }
      });

      await expect(useEditorStore.getState().withRevertedDocumentState(async () => undefined)).rejects.toThrow();
      unsubscribe();
      expect(flipped).toBe(true);
      expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(true);
      expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({ documentId: source.id, reason: 'restore-integrity-failed' });
    });
  });
});

describe('editorStore.documentTransition', () => {
  let useEditorStore: typeof import('./editorStore').useEditorStore;
  beforeEach(async () => {
    vi.resetModules();
    ({ useEditorStore } = await import('./editorStore'));
  });


  describe('document transition mutation barrier', () => {
    it('blocks unowned document mutations until the exact transition capability is released', () => {
      const source = createBlankDocument(20, 20, 'Transition source');
      const opened = createBlankDocument(24, 24, 'Transition opened');
      useEditorStore.getState().setDocument(source);
      const token = useEditorStore.getState().acquireDocumentTransition();

      try {
        expect(() => useEditorStore.getState().assertDocumentTransitionIdle()).toThrow('document tab is still loading');
        expect(() => useEditorStore.getState().acquireDocumentTransition()).toThrow('Another document tab is still loading');
        expect(() => useEditorStore.getState().previewDocument({
          ...source,
          name: 'Programmatic mutation',
        })).toThrow('document tab is still loading');
        expect(() => useEditorStore.getState().setDocument(opened)).toThrow('document tab is still loading');

        useEditorStore.getState().setDocument(opened, { transitionToken: token });
        expect(useEditorStore.getState().document).toBe(opened);
      } finally {
        useEditorStore.getState().releaseDocumentTransition(token);
      }

      expect(() => useEditorStore.getState().assertDocumentTransitionIdle()).not.toThrow();
      expect(() => useEditorStore.getState().releaseDocumentTransition(token)).toThrow('capability is not active');
      const after = { ...opened, name: 'Normal mutation after release' };
      useEditorStore.getState().previewDocument(after);
      expect(useEditorStore.getState().document).toBe(after);
    });
  });
});

describe('editorStore.quickMaskRestoreIntegrity', () => {
  let useEditorStore: typeof import('./editorStore').useEditorStore;
  beforeEach(async () => {
    vi.resetModules();
    ({ useEditorStore } = await import('./editorStore'));
  });


  describe('Quick Mask source restoration integrity', () => {
    it('keeps isolation published when a restore listener changes only the Quick Mask route', async () => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Quick Mask isolated source'));
      useEditorStore.getState().toggleQuickMask();
      const source = useEditorStore.getState().captureDocumentSession();
      let tampered = false;
      const releasedRoutes: boolean[] = [];
      const unsubscribe = useEditorStore.subscribe((state, previous) => {
        if (!tampered && state.document === source.document
          && state.history === source.history && previous.history !== source.history) {
          tampered = true;
          // Deliberately bypass supported actions to emulate an untrusted listener.
          useEditorStore.setState({ quickMaskActive: false });
        }
        if (previous.automationDocumentIsolationActive && !state.automationDocumentIsolationActive) {
          releasedRoutes.push(state.quickMaskActive);
        }
      });

      try {
        await expect(useEditorStore.getState().withRevertedDocumentState(() => {
          const selection = createSelectionFromMask(8, 8, new Float32Array(64).fill(0.5));
          useEditorStore.getState().setSelectionDirect(selection, 'Variant selection');
        })).rejects.toThrow('Automation variant cleanup was incomplete.');
      } finally {
        unsubscribe();
      }

      expect(tampered).toBe(true);
      expect(useEditorStore.getState().document).toBe(source.document);
      expect(useEditorStore.getState().history).toBe(source.history);
      expect(useEditorStore.getState().quickMaskActive).toBe(false);
      expect(releasedRoutes).toEqual([]);
      expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(true);
      expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
        documentId: source.document!.id,
        reason: 'restore-integrity-failed',
      });
      // The private quarantine intentionally survives this test; file isolation
      // keeps subsequent test files from inheriting its blocked store instance.
    });
  });
});
