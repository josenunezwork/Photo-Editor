import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { useEditorStore, type LayerResourceBridge } from './editorStore';

function commitAgentResourceCommand(
  label: string,
  onRetire: (() => void) | undefined,
): void {
  const before = useEditorStore.getState().document;
  if (!before) throw new Error('Expected a source document.');

  useEditorStore.getState().commitCompletedDocumentResourceCommand(
    label,
    before,
    { ...before, name: label },
    () => undefined,
    () => undefined,
    undefined,
    0,
    { disposeRetainedSnapshots: onRetire },
  );
}

describe('completed Agent resource command retirement', () => {
  beforeEach(() => {
    useEditorStore.getState().setResourceBridge(null);
    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Agent resource source'));
  });

  it('keeps retained Agent snapshots through commit, undo, and redo, then releases them once on clear', () => {
    const retire = vi.fn();

    commitAgentResourceCommand('Retained Agent edit', retire);
    expect(retire).not.toHaveBeenCalled();

    useEditorStore.getState().undo();
    expect(retire).not.toHaveBeenCalled();

    useEditorStore.getState().redo();
    expect(retire).not.toHaveBeenCalled();

    useEditorStore.getState().clearHistory();
    useEditorStore.getState().clearHistory();
    expect(retire).toHaveBeenCalledOnce();
  });

  it('retires a divergent redo command but leaves the new retained command alive', () => {
    const retiredRedo = vi.fn();
    const retained = vi.fn();

    commitAgentResourceCommand('First Agent edit', retiredRedo);
    useEditorStore.getState().undo();
    commitAgentResourceCommand('Divergent Agent edit', retained);

    expect(retiredRedo).toHaveBeenCalledOnce();
    expect(retained).not.toHaveBeenCalled();

    useEditorStore.getState().clearHistory();
    expect(retiredRedo).toHaveBeenCalledOnce();
    expect(retained).toHaveBeenCalledOnce();
  });

  it('releases retained snapshots when a detached document session is disposed', () => {
    const retire = vi.fn();

    commitAgentResourceCommand('Disposable Agent session edit', retire);
    const session = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Replacement document'));

    useEditorStore.getState().disposeDocumentSession(session);
    expect(retire).toHaveBeenCalledOnce();
  });

  it('runs backup and retained-snapshot cleanup even when backup cleanup fails', () => {
    const disposeBackup = vi.fn(() => { throw new Error('backup release failed'); });
    const retire = vi.fn();
    useEditorStore.getState().setResourceBridge({ disposeBackup } as unknown as LayerResourceBridge);

    const before = useEditorStore.getState().document;
    if (!before) throw new Error('Expected a source document.');
    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Backup plus Agent snapshots',
      before,
      { ...before, name: 'Backup plus Agent snapshots' },
      () => undefined,
      () => undefined,
      ['agent-backup'],
      0,
      { onRetire: retire },
    );

    expect(() => useEditorStore.getState().clearHistory()).toThrow();
    expect(disposeBackup).toHaveBeenCalledWith('agent-backup');
    expect(disposeBackup).toHaveBeenCalledOnce();
    expect(retire).toHaveBeenCalledOnce();
  });
});
