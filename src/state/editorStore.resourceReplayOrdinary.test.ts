import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore, type CompletedDocumentResourceReplayRecovery } from './editorStore';
import type { Command } from './history';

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
