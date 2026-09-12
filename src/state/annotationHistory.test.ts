import { beforeEach, describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { useEditorStore } from './editorStore';

describe('annotation history integration', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(createBlankDocument(100, 80, 'Annotation history'));
    useEditorStore.setState({ showAnnotations: true });
  });

  it('coalesces uninterrupted text edits and keeps add, edit, move, and delete undoable', () => {
    const id = useEditorStore.getState().addAnnotation(10, 20, '');
    expect(id).not.toBeNull();

    useEditorStore.getState().updateAnnotationText(id!, 'A');
    useEditorStore.getState().updateAnnotationText(id!, 'An');
    useEditorStore.getState().updateAnnotationText(id!, 'Annotate');
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual([
      'Add annotation', 'Edit annotation',
    ]);

    useEditorStore.getState().moveAnnotation(id!, 40, 50);
    useEditorStore.getState().moveAnnotation(id!, 45, 55);
    useEditorStore.getState().deleteAnnotation(id!);
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual([
      'Add annotation', 'Edit annotation', 'Move annotation', 'Delete annotation',
    ]);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.annotations[0]).toMatchObject({ x: 45, y: 55, text: 'Annotate' });
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.annotations[0]).toMatchObject({ x: 10, y: 20, text: 'Annotate' });
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.annotations[0]?.text).toBe('');
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.annotations).toEqual([]);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.annotations).toHaveLength(1);
  });

  it('treats annotation visibility as view state, without changing history or dirty state', () => {
    const before = useEditorStore.getState();
    const undoCount = before.history.undoStack.length;
    const dirty = before.dirty;

    before.toggleAnnotations();
    const after = useEditorStore.getState();

    expect(after.showAnnotations).toBe(false);
    expect(after.history.undoStack).toHaveLength(undoCount);
    expect(after.dirty).toBe(dirty);
  });

  it('keeps the original gesture undo after undoing an intervening edit', () => {
    const id = useEditorStore.getState().addAnnotation(10, 20, 'Initial')!;
    useEditorStore.getState().moveAnnotation(id, 30, 40);
    useEditorStore.getState().moveAnnotation(id, 45, 55);
    useEditorStore.getState().updateAnnotationText(id, 'Changed');
    useEditorStore.getState().undo();
    useEditorStore.getState().moveAnnotation(id, 60, 70);

    expect(useEditorStore.getState().history.redoStack).toEqual([]);
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual([
      'Add annotation', 'Move annotation',
    ]);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.annotations[0]).toMatchObject({ x: 10, y: 20, text: 'Initial' });
  });
});
