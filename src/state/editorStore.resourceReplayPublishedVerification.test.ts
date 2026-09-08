import { createBlankDocument } from '@/model/Document';
import { describe, expect, it, vi } from 'vitest';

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
