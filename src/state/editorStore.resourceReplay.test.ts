import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument, createBlankDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { pushCommand, type Command } from './history';
import {
  documentMatchesHistoryCheckpoint,
  useEditorStore,
  type DocumentIsolationToken,
  type CompletedDocumentResourceReplayRecovery,
} from './editorStore';

beforeEach(() => useEditorStore.getState().setDocument(null));

function source() {
  return createDocument({
    id: 'replay-document',
    name: 'Before',
    width: 2,
    height: 2,
    layers: [createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 2 })],
    activeLayerId: 'base',
  });
}

function latestUndoCommand(): Command {
  const command = useEditorStore.getState().history.undoStack.at(-1);
  if (!command) throw new Error('Expected a completed resource command.');
  return command;
}

describe('completed document resource command replay publication proof', () => {
  it('uses a live strict token for initial publication and current History authority after release', () => {
    const before = source();
    useEditorStore.getState().setDocument(before);
    const token = useEditorStore.getState().acquireDocumentIsolation(before.id);
    const redo = vi.fn();
    const undo = vi.fn();

    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Resource edit',
      before,
      { ...before, name: 'After' },
      redo,
      undo,
      undefined,
      undefined,
      { isolationToken: token },
    );

    const initiallyPublished = useEditorStore.getState().document;
    expect(initiallyPublished?.name).toBe('After');
    expect(redo).not.toHaveBeenCalled();
    expect(undo).not.toHaveBeenCalled();
    useEditorStore.getState().releaseDocumentIsolation(token, () => (
      useEditorStore.getState().document === initiallyPublished
    ));

    useEditorStore.getState().undo();
    expect(undo).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().document).toBe(before);
    useEditorStore.getState().redo();
    expect(redo).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().document?.name).toBe('After');
  });

  it('rejects saved command calls before resource callbacks both during publication and after token expiry', () => {
    const before = source();
    useEditorStore.getState().setDocument(before);
    const token = useEditorStore.getState().acquireDocumentIsolation(before.id);
    const redo = vi.fn();
    const undo = vi.fn();
    const publicationErrors: unknown[] = [];
    let observedCommand: Command | null = null;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (observedCommand || state.history === previous.history) return;
      observedCommand = state.history.undoStack.at(-1) ?? null;
      try {
        observedCommand?.undo();
      } catch (error) {
        publicationErrors.push(error);
      }
    });

    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Resource edit',
      before,
      { ...before, name: 'After' },
      redo,
      undo,
      undefined,
      undefined,
      { isolationToken: token },
    );
    unsubscribe();
    const initiallyPublished = useEditorStore.getState().document;
    useEditorStore.getState().releaseDocumentIsolation(token, () => (
      useEditorStore.getState().document === initiallyPublished
    ));

    const command = observedCommand ?? latestUndoCommand();
    expect(publicationErrors).toHaveLength(1);
    expect(() => command.undo()).toThrow('capability is not active');
    expect(() => command.do()).toThrow('capability is not active');
    expect(redo).not.toHaveBeenCalled();
    expect(undo).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(initiallyPublished);
    expect(useEditorStore.getState().history.undoStack).toEqual([command]);
  });

  it('rejects a same-command recursive call before a second resource callback', () => {
    const before = source();
    useEditorStore.getState().setDocument(before);
    const token = useEditorStore.getState().acquireDocumentIsolation(before.id);
    let command: Command | null = null;
    let resourceWrites = 0;
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Resource edit',
      before,
      { ...before, name: 'After' },
      () => undefined,
      () => {
        command?.undo();
        resourceWrites += 1;
      },
      undefined,
      undefined,
      { isolationToken: token },
    );
    command = latestUndoCommand();
    const initiallyPublished = useEditorStore.getState().document;
    useEditorStore.getState().releaseDocumentIsolation(token, () => (
      useEditorStore.getState().document === initiallyPublished
    ));
    const history = useEditorStore.getState().history;
    const document = useEditorStore.getState().document;

    expect(() => useEditorStore.getState().undo()).toThrow('already running');
    expect(resourceWrites).toBe(0);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history).toBe(history);
  });

  it('rejects a subscriber recursive call after model publication and still reconciles the cursor', () => {
    const before = source();
    useEditorStore.getState().setDocument(before);
    const token = useEditorStore.getState().acquireDocumentIsolation(before.id);
    const undo = vi.fn();
    const compensateUndo = vi.fn();
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Resource edit',
      before,
      { ...before, name: 'After' },
      () => undefined,
      undo,
      undefined,
      undefined,
      {
        isolationToken: token,
        resourceReplayRecovery: {
          compensateRedo: vi.fn(),
          compensateUndo,
          verifyPublishedRedo: vi.fn(),
          verifyPublishedUndo: vi.fn(),
        },
      },
    );
    const command = latestUndoCommand();
    const initiallyPublished = useEditorStore.getState().document;
    useEditorStore.getState().releaseDocumentIsolation(token, () => (
      useEditorStore.getState().document === initiallyPublished
    ));
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (state.document === before && state.document !== previous.document) command.undo();
    });

    try {
      expect(() => useEditorStore.getState().undo()).not.toThrow();
    } finally {
      unsubscribe();
    }
    expect(undo).toHaveBeenCalledOnce();
    expect(compensateUndo).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().history.redoStack).toEqual([command]);
  });

  it('keeps a synchronous initial follow-up while retaining the exact first postimage for later Undo', () => {
    const before = source();
    useEditorStore.getState().setDocument(before);
    const token = useEditorStore.getState().acquireDocumentIsolation(before.id, { mode: 'permissive' });
    const undo = vi.fn();
    let initialPostimage: typeof before | null = null;
    let followUpDocument: typeof before | null = null;
    let followUpCommand: Command | null = null;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (followUpCommand || state.history === previous.history || state.history.undoStack.length !== 1 || !state.document) return;
      initialPostimage = state.document;
      const followUp = { ...state.document, name: 'Subscriber follow-up', revision: state.document.revision + 1 };
      followUpDocument = followUp;
      followUpCommand = {
        label: 'Subscriber follow-up',
        do: () => useEditorStore.setState({ document: followUp }),
        undo: () => useEditorStore.setState({ document: initialPostimage }),
      };
      useEditorStore.setState({
        document: followUp,
        history: pushCommand(state.history, followUpCommand),
      });
    });

    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Resource edit',
      before,
      { ...before, name: 'After' },
      () => undefined,
      undo,
      undefined,
      undefined,
      { isolationToken: token },
    );
    unsubscribe();
    expect(useEditorStore.getState().document?.name).toBe('Subscriber follow-up');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(2);
    useEditorStore.getState().releaseDocumentIsolation(token, () => (
      useEditorStore.getState().document === followUpDocument
    ));

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(initialPostimage);
    useEditorStore.getState().undo();
    expect(undo).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().document).toBe(before);
  });

  it('refuses a same-id revision clone before the resource callback and retains the History cursor', () => {
    const before = source();
    useEditorStore.getState().setDocument(before);
    const token = useEditorStore.getState().acquireDocumentIsolation(before.id);
    const undo = vi.fn();
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Resource edit',
      before,
      { ...before, name: 'After' },
      () => undefined,
      undo,
      undefined,
      undefined,
      { isolationToken: token },
    );
    const history = useEditorStore.getState().history;
    const postimage = useEditorStore.getState().document;
    if (!postimage) throw new Error('Expected an initial postimage.');
    useEditorStore.getState().releaseDocumentIsolation(token, () => (
      useEditorStore.getState().document === postimage
    ));
    const clone = { ...postimage, layers: [...postimage.layers] };
    useEditorStore.setState({ document: clone });

    expect(() => useEditorStore.getState().undo()).toThrow('already running');
    expect(undo).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(clone);
    expect(useEditorStore.getState().history).toBe(history);
  });

  it('refuses to publish if a resource callback replaces the admitted document with a linked wrapper', () => {
    const store = useEditorStore.getState;
    const before = source();
    store().setDocument(before);
    const token = store().acquireDocumentIsolation(before.id);
    const undo = vi.fn();
    store().commitCompletedDocumentResourceCommand('Resource edit', before, { ...before, name: 'After' },
      vi.fn(), undo, undefined, undefined, { isolationToken: token });
    const postimage = store().document;
    store().releaseDocumentIsolation(token, () => store().document === postimage);

    store().commitCompletedResourceCommand('Pixel change', vi.fn(), vi.fn());
    store().undo();
    const linkedWrapper = store().document;
    expect(linkedWrapper).not.toBe(postimage);
    expect(documentMatchesHistoryCheckpoint(linkedWrapper, postimage)).toBe(true);
    useEditorStore.setState({ document: postimage });
    const history = store().history;
    undo.mockImplementationOnce(() => useEditorStore.setState({ document: linkedWrapper }));

    expect(() => store().undo()).toThrow('already running');
    expect(undo).toHaveBeenCalledOnce();
    expect(store().document).toBe(linkedWrapper);
    expect(store().history).toBe(history);
  });

  it('replays through the fresh-canvas wrapper and restores its launch context', () => {
    const before = source();
    useEditorStore.getState().setDocument(before, { startContext: 'blank-canvas' });
    const token = useEditorStore.getState().acquireDocumentIsolation(before.id);
    const redo = vi.fn();
    const undo = vi.fn();
    const verifyPublishedRedo = vi.fn();
    const verifyPublishedUndo = vi.fn();
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'First resource edit',
      before,
      { ...before, name: 'After' },
      redo,
      undo,
      undefined,
      undefined,
      {
        consumesFreshCanvas: true,
        isolationToken: token,
        resourceReplayRecovery: {
          compensateRedo: vi.fn(),
          compensateUndo: vi.fn(),
          verifyPublishedRedo,
          verifyPublishedUndo,
        },
      },
    );
    const wrapper = latestUndoCommand();
    const initiallyPublished = useEditorStore.getState().document;

    expect(useEditorStore.getState().documentStartContext).toBeNull();
    useEditorStore.getState().releaseDocumentIsolation(token, () => (
      useEditorStore.getState().document === initiallyPublished
    ));
    expect(() => wrapper.undo()).toThrow('only be replayed by History');
    useEditorStore.getState().undo();
    expect(undo).toHaveBeenCalledOnce();
    expect(verifyPublishedUndo).toHaveBeenCalledTimes(2);
    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');
    useEditorStore.getState().redo();
    expect(redo).toHaveBeenCalledOnce();
    expect(verifyPublishedRedo).toHaveBeenCalledTimes(2);
    expect(useEditorStore.getState().documentStartContext).toBeNull();
  });

  it('does not enter a resource callback while another strict isolation owns the document', () => {
    const before = source();
    useEditorStore.getState().setDocument(before);
    const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
    const undo = vi.fn();
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Resource edit',
      before,
      { ...before, name: 'After' },
      () => undefined,
      undo,
      undefined,
      undefined,
      { isolationToken: publicationToken },
    );
    const postimage = useEditorStore.getState().document;
    if (!postimage) throw new Error('Expected an initial postimage.');
    useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
      useEditorStore.getState().document === postimage
    ));
    const history = useEditorStore.getState().history;
    const otherToken = useEditorStore.getState().acquireDocumentIsolation(postimage.id);

    expect(() => useEditorStore.getState().undo()).toThrow('owns the active document');
    expect(undo).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(history);
    useEditorStore.getState().releaseDocumentIsolation(otherToken, () => (
      useEditorStore.getState().document === postimage
    ));
  });

  it('allows an admitted History callback to own and release a fresh strict isolation', () => {
    const before = source();
    useEditorStore.getState().setDocument(before);
    const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
    let replayTokensReleased = 0;
    const withFreshReplayIsolation = (): void => {
      const replayPredecessor = useEditorStore.getState().document;
      if (!replayPredecessor) throw new Error('Expected a replay predecessor.');
      const replayToken = useEditorStore.getState().acquireDocumentIsolation(replayPredecessor.id);
      useEditorStore.getState().releaseDocumentIsolation(replayToken, () => (
        useEditorStore.getState().document === replayPredecessor
      ));
      replayTokensReleased += 1;
    };
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Resource edit',
      before,
      { ...before, name: 'After' },
      withFreshReplayIsolation,
      withFreshReplayIsolation,
      undefined,
      undefined,
      { isolationToken: publicationToken },
    );
    const postimage = useEditorStore.getState().document;
    useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
      useEditorStore.getState().document === postimage
    ));

    useEditorStore.getState().undo();
    expect(replayTokensReleased).toBe(1);
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
    useEditorStore.getState().redo();
    expect(replayTokensReleased).toBe(2);
    expect(useEditorStore.getState().document?.name).toBe('After');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(false);
  });

  it('preserves established replay behavior for token-bound commands without recovery hooks', () => {
    const before = source();
    useEditorStore.getState().setDocument(before);
    const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
    const undo = vi.fn(async () => undefined);
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Resource edit without recovery',
      before,
      { ...before, name: 'After' },
      () => undefined,
      undo,
      undefined,
      undefined,
      { isolationToken: publicationToken },
    );
    const postimage = useEditorStore.getState().document;
    useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
      useEditorStore.getState().document === postimage
    ));

    useEditorStore.getState().undo();
    expect(undo).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
    expect(useEditorStore.getState().automationIsolationQuarantine).toBeNull();
  });

  it('compensates failed Undo and Redo resource attempts while retaining the cursor for retry', () => {
    const before = source();
    useEditorStore.getState().setDocument(before);
    const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
    let failUndo = true;
    let failRedo = true;
    const compensateRedo = vi.fn();
    const compensateUndo = vi.fn();
    let undoAttempts = 0;
    let redoAttempts = 0;
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Recoverable resource edit',
      before,
      { ...before, name: 'After' },
      () => {
        redoAttempts += 1;
        if (failRedo) throw new Error('redo resources failed');
      },
      () => {
        undoAttempts += 1;
        if (failUndo) throw new Error('undo resources failed');
      },
      undefined,
      undefined,
      {
        isolationToken: publicationToken,
        resourceReplayRecovery: {
          compensateRedo,
          compensateUndo,
          verifyPublishedRedo: vi.fn(),
          verifyPublishedUndo: vi.fn(),
        },
      },
    );
    const command = latestUndoCommand();
    const postimage = useEditorStore.getState().document;
    const historyAfterCommit = useEditorStore.getState().history;

    expect(() => command.undo()).toThrow('only be replayed by History');
    expect(undoAttempts).toBe(0);
    useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
      useEditorStore.getState().document === postimage
    ));

    expect(() => useEditorStore.getState().undo()).toThrow('undo resources failed');
    expect(undoAttempts).toBe(1);
    expect(compensateUndo).toHaveBeenCalledOnce();
    expect(compensateRedo).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(postimage);
    expect(useEditorStore.getState().history).toBe(historyAfterCommit);

    failUndo = false;
    useEditorStore.getState().undo();
    const historyAfterUndo = useEditorStore.getState().history;
    expect(useEditorStore.getState().document).toBe(before);
    expect(historyAfterUndo.redoStack).toEqual([command]);

    expect(() => useEditorStore.getState().redo()).toThrow('redo resources failed');
    expect(redoAttempts).toBe(1);
    expect(compensateRedo).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history).toBe(historyAfterUndo);

    failRedo = false;
    useEditorStore.getState().redo();
    expect(redoAttempts).toBe(2);
    expect(useEditorStore.getState().document?.name).toBe('After');
    expect(useEditorStore.getState().history.undoStack).toEqual([command]);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
  });

  it('retains the model and History cursor when a replay callback leaves strict isolation active', () => {
    const before = source();
    useEditorStore.getState().setDocument(before);
    const publicationToken = useEditorStore.getState().acquireDocumentIsolation(before.id);
    let replayToken: DocumentIsolationToken | null = null;
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Resource edit',
      before,
      { ...before, name: 'After' },
      () => undefined,
      () => {
        const replayPredecessor = useEditorStore.getState().document;
        if (!replayPredecessor) throw new Error('Expected a replay predecessor.');
        replayToken = useEditorStore.getState().acquireDocumentIsolation(replayPredecessor.id);
      },
      undefined,
      undefined,
      { isolationToken: publicationToken },
    );
    const postimage = useEditorStore.getState().document;
    useEditorStore.getState().releaseDocumentIsolation(publicationToken, () => (
      useEditorStore.getState().document === postimage
    ));
    const history = useEditorStore.getState().history;

    expect(() => useEditorStore.getState().undo()).toThrow('already running');
    expect(useEditorStore.getState().document).toBe(postimage);
    expect(useEditorStore.getState().history).toBe(history);
    if (!replayToken) throw new Error('Expected replay isolation to remain active.');
    useEditorStore.getState().releaseDocumentIsolation(replayToken, () => (
      useEditorStore.getState().document === postimage
    ));
  });

  it('preserves direct replay behavior for commands that were never token-bound', () => {
    const before = source();
    useEditorStore.getState().setDocument(before);
    const redo = vi.fn();
    const undo = vi.fn();
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Resource edit',
      before,
      { ...before, name: 'After' },
      redo,
      undo,
    );
    const command = latestUndoCommand();

    expect(() => command.undo()).not.toThrow();
    expect(undo).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().document).toBe(before);
    expect(() => command.do()).not.toThrow();
    expect(redo).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().document?.name).toBe('After');
  });

  it('does not move Undo after a compensated resource failure before model publication', () => {
    const before = source(); useEditorStore.getState().setDocument(before);
    let fail = true;
    useEditorStore.getState().commitCompletedDocumentResourceCommand('Resource edit', before, { ...before, name: 'After' },
      () => undefined, () => { if (fail) throw new Error('resource rollback compensated'); });
    const after = useEditorStore.getState().document; const history = useEditorStore.getState().history;
    expect(() => useEditorStore.getState().undo()).toThrow('resource rollback compensated');
    expect(useEditorStore.getState().document).toBe(after); expect(useEditorStore.getState().history).toBe(history);
    fail = false; useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before); expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
  });

  it('does not move Redo after a compensated resource failure before model publication', () => {
    const before = source(); useEditorStore.getState().setDocument(before);
    let fail = true;
    useEditorStore.getState().commitCompletedDocumentResourceCommand('Resource edit', before, { ...before, name: 'After' },
      () => { if (fail) throw new Error('resource install compensated'); }, () => undefined);
    useEditorStore.getState().undo(); const history = useEditorStore.getState().history;
    expect(() => useEditorStore.getState().redo()).toThrow('resource install compensated');
    expect(useEditorStore.getState().document).toBe(before); expect(useEditorStore.getState().history).toBe(history);
    fail = false; useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.name).toBe('After'); expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it.each(['document-resource', 'resource-only'] as const)('still reconciles %s replay whose model published before a subscriber threw', kind => {
    const before = source(); useEditorStore.getState().setDocument(before);
    let redos = 0; let undos = 0;
    if (kind === 'document-resource') {
      useEditorStore.getState().commitCompletedDocumentResourceCommand('Resource edit', before, { ...before, name: 'After' },
        () => { redos++; }, () => { undos++; });
    } else useEditorStore.getState().commitCompletedResourceCommand('Resource edit', () => { redos++; }, () => { undos++; });
    const unsubscribe = useEditorStore.subscribe((state, previous) => { if (state.document !== previous.document) throw new Error('subscriber after publication'); });
    try {
      expect(() => useEditorStore.getState().undo()).not.toThrow();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0); expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
      expect(() => useEditorStore.getState().redo()).not.toThrow();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1); expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
      expect(undos).toBe(1); expect(redos).toBe(1);
    } finally { unsubscribe(); }
  });
});

describe('editorStore.resourceReplayOrdinary', () => {
  beforeEach(() => useEditorStore.getState().setDocument(null));

  function latest(): Command {
    const command = useEditorStore.getState().history.undoStack.at(-1);
    if (!command) throw new Error('Expected a retained resource command.');
    return command;
  }

  function recovery(): CompletedDocumentResourceReplayRecovery {
    return { compensateRedo: vi.fn(), compensateUndo: vi.fn(), verifyPublishedRedo: vi.fn(), verifyPublishedUndo: vi.fn() };
  }

  describe('ordinary opted-in resource History replay', () => {
    it('compensates partial Undo and Redo failures, retains each predecessor cursor, and permits proven retries', () => {
      const before = createBlankDocument(2, 2, 'Ordinary predecessor');
      useEditorStore.getState().setDocument(before);
      let pixels = 'after';
      let failUndo = true;
      let failRedo = true;
      const compensateUndo = vi.fn(() => { pixels = 'after'; expect(pixels).toBe('after'); });
      const compensateRedo = vi.fn(() => { pixels = 'before'; expect(pixels).toBe('before'); });
      const verifyPublishedUndo = vi.fn(() => { expect(pixels).toBe('before'); });
      const verifyPublishedRedo = vi.fn(() => { expect(pixels).toBe('after'); });
      useEditorStore.getState().commitCompletedDocumentResourceCommand('Ordinary resource edit', before, { ...before, name: 'After' },
        () => { pixels = failRedo ? 'partial-redo' : 'after'; if (failRedo) throw new Error('Redo write failed'); },
        () => { pixels = failUndo ? 'partial-undo' : 'before'; if (failUndo) throw new Error('Undo write failed'); },
        undefined, undefined, { resourceReplayRecovery: { compensateUndo, compensateRedo, verifyPublishedUndo, verifyPublishedRedo } });
      const postimage = useEditorStore.getState().document;
      const historyAfterCommit = useEditorStore.getState().history;
      const command = latest();

      expect(() => useEditorStore.getState().undo()).toThrow('Undo write failed');
      expect(pixels).toBe('after');
      expect(useEditorStore.getState().document).toBe(postimage);
      expect(useEditorStore.getState().history).toBe(historyAfterCommit);
      expect(useEditorStore.getState().automationIsolationQuarantine).toBeNull();
      failUndo = false;
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document).toBe(before);
      expect(useEditorStore.getState().history.redoStack).toEqual([command]);
      const historyAfterUndo = useEditorStore.getState().history;

      expect(() => useEditorStore.getState().redo()).toThrow('Redo write failed');
      expect(pixels).toBe('before');
      expect(useEditorStore.getState().document).toBe(before);
      expect(useEditorStore.getState().history).toBe(historyAfterUndo);
      failRedo = false;
      useEditorStore.getState().redo();
      expect(pixels).toBe('after');
      expect(useEditorStore.getState().history.undoStack).toEqual([command]);
      expect(compensateUndo).toHaveBeenCalledOnce(); expect(compensateRedo).toHaveBeenCalledOnce();
      expect(verifyPublishedUndo).toHaveBeenCalledTimes(2); expect(verifyPublishedRedo).toHaveBeenCalledTimes(2);
      expect(() => useEditorStore.getState().previewDocument({ ...useEditorStore.getState().document!, name: 'Allowed edit' })).not.toThrow();
    });

    it('refuses direct, copied and retired callbacks before any resource write', () => {
      const before = createBlankDocument(2, 2, 'Direct replay');
      useEditorStore.getState().setDocument(before);
      const redo = vi.fn(); const undo = vi.fn(); const dispose = vi.fn();
      useEditorStore.getState().commitCompletedDocumentResourceCommand('History-only resources', before, { ...before, name: 'After' }, redo, undo,
        undefined, undefined, { resourceReplayRecovery: recovery(), disposeRetainedSnapshots: dispose });
      const command = latest();
      expect(() => command.undo()).toThrow('only be replayed by History');
      expect(() => ({ ...command }).do()).toThrow('only be replayed by History');
      useEditorStore.getState().clearHistory();
      expect(dispose).toHaveBeenCalledOnce();
      expect(() => command.undo()).toThrow('only be replayed by History');
      const emptyHistory = useEditorStore.getState().history;
      useEditorStore.setState({ history: { ...emptyHistory, undoStack: [command] } });
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(redo).not.toHaveBeenCalled(); expect(undo).not.toHaveBeenCalled();
    });

    it('refuses another command and recursive entry while a genuine History transaction is active', () => {
      const before = createBlankDocument(2, 2, 'Wrong command');
      useEditorStore.getState().setDocument(before);
      const oldUndo = vi.fn();
      useEditorStore.getState().commitCompletedDocumentResourceCommand('First', before, { ...before, name: 'First after' }, vi.fn(), oldUndo,
        undefined, undefined, { resourceReplayRecovery: recovery() });
      const first = latest();
      const secondBefore = useEditorStore.getState().document!;
      let recursive = false;
      let writes = 0;
      const compensation = recovery();
      useEditorStore.getState().commitCompletedDocumentResourceCommand('Second', secondBefore, { ...secondBefore, name: 'Second after' }, vi.fn(),
        () => { if (recursive) second.undo(); else first.undo(); writes += 1; }, undefined, undefined, { resourceReplayRecovery: compensation });
      const second = latest();
      const predecessor = useEditorStore.getState().document;
      const history = useEditorStore.getState().history;
      expect(() => useEditorStore.getState().undo()).toThrow('already running');
      recursive = true;
      expect(() => useEditorStore.getState().undo()).toThrow('already running');
      expect(oldUndo).not.toHaveBeenCalled(); expect(writes).toBe(0);
      expect(compensation.compensateUndo).toHaveBeenCalledTimes(2);
      expect(useEditorStore.getState().document).toBe(predecessor);
      expect(useEditorStore.getState().history).toBe(history);
      expect(useEditorStore.getState().automationIsolationQuarantine).toBeNull();
    });
  });
});
