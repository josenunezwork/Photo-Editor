import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

import { createQuickMaskSlice, type QuickMaskSliceState } from './quickMaskSlice';

function harness(document: QuickMaskSliceState['document'], assertImpl?: () => void) {
  let state: QuickMaskSliceState = { document, quickMaskActive: false };
  const assertDocumentMutationAllowed = vi.fn(assertImpl ?? (() => undefined));
  const slice = createQuickMaskSlice({
    set: (partial) => {
      state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) };
    },
    get: () => state,
    assertDocumentMutationAllowed,
  });
  state = { ...state, ...slice };

  return { assertDocumentMutationAllowed, slice, state: () => state };
}

describe('quick mask slice', () => {
  it('starts inactive', () => {
    expect(harness(null).state().quickMaskActive).toBe(false);
  });

  it('fails closed without a document', () => {
    const test = harness(null);

    expect(test.slice.toggleQuickMask()).toBe('no-document');
    expect(test.state().quickMaskActive).toBe(false);
  });

  it('reports entered and exited as it toggles', () => {
    const test = harness(createBlankDocument(8, 8));

    expect(test.slice.toggleQuickMask()).toBe('entered');
    expect(test.state().quickMaskActive).toBe(true);
    expect(test.slice.toggleQuickMask()).toBe('exited');
    expect(test.state().quickMaskActive).toBe(false);
  });

  it('calls the document-mutation isolation assert on every toggle', () => {
    const test = harness(createBlankDocument(8, 8));

    test.slice.toggleQuickMask();
    test.slice.toggleQuickMask();
    expect(test.assertDocumentMutationAllowed).toHaveBeenCalledTimes(2);
  });

  it('propagates an isolation refusal without flipping the flag', () => {
    const test = harness(createBlankDocument(8, 8), () => {
      throw new Error('Automation owns the active document until the variant is restored.');
    });

    expect(() => test.slice.toggleQuickMask()).toThrowError(/Automation owns the active document/);
    expect(test.state().quickMaskActive).toBe(false);
  });
});

describe('quick mask store wiring', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
  });

  function installSelection(width: number, height: number) {
    const data = new Float32Array(width * height);

    for (let index = 0; index < data.length; index += 1) {
      data[index] = index % 3 === 0 ? 0.25 : 0;
    }

    const selection = createSelectionFromMask(width, height, data);
    useEditorStore.getState().setSelectionDirect(selection, 'Quick mask wiring selection');
    return selection;
  }

  it('pushes no history entry for the toggle itself', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Quick mask history probe'));
    const depthBefore = useEditorStore.getState().history.undoStack.length;

    expect(useEditorStore.getState().toggleQuickMask()).toBe('entered');
    expect(useEditorStore.getState().toggleQuickMask()).toBe('exited');
    expect(useEditorStore.getState().history.undoStack.length).toBe(depthBefore);
  });

  it('leaves the committed selection reference-identical across an enter/exit round trip', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Quick mask identity probe'));
    const selection = installSelection(8, 8);

    expect(useEditorStore.getState().document?.selection).toBe(selection);
    useEditorStore.getState().toggleQuickMask();
    useEditorStore.getState().toggleQuickMask();
    expect(useEditorStore.getState().document?.selection).toBe(selection);
  });

  it('resets when the user switches to a different document', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Quick mask first document'));
    useEditorStore.getState().toggleQuickMask();
    expect(useEditorStore.getState().quickMaskActive).toBe(true);

    useEditorStore.getState().setDocument(createBlankDocument(4, 4, 'Quick mask second document'));
    expect(useEditorStore.getState().quickMaskActive).toBe(false);
  });

  it('resets when the user creates a new document', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Quick mask before new'));
    useEditorStore.getState().toggleQuickMask();
    expect(useEditorStore.getState().quickMaskActive).toBe(true);

    useEditorStore.getState().newDocument(4, 4, 'transparent');
    expect(useEditorStore.getState().quickMaskActive).toBe(false);
  });

  it('is not flipped by undo or redo of a selection command', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Quick mask undo probe'));
    useEditorStore.getState().toggleQuickMask();
    expect(useEditorStore.getState().quickMaskActive).toBe(true);

    const selection = installSelection(8, 8);
    expect(useEditorStore.getState().document?.selection).toBe(selection);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.selection).toBeNull();
    expect(useEditorStore.getState().quickMaskActive).toBe(true);

    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.selection?.id).toBe(selection.id);
    expect(useEditorStore.getState().quickMaskActive).toBe(true);
  });
});
