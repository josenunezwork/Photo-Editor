// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskAreaComposerBar } from './AskAreaComposerBar';
import { ASK_AREA_COPY } from './askAreaCopy';
import { rebindAskMarkedAreaAfterKeep, resetAskAreaState, resetMarkedAskAreaMemory, setAskMarkedArea } from './askAreaState';
import { setAskAreaPickWarning } from './askAreaSegmentation';
import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';

beforeEach(() => {
  resetAskAreaState();
  resetMarkedAskAreaMemory();
  act(() => useEditorStore.getState().setDocument(null));
});
afterEach(() => {
  cleanup();
  resetAskAreaState();
  act(() => useEditorStore.getState().setDocument(null));
});

describe('AskAreaComposerBar after a Keep that changed the photo size', () => {
  it('says the marked area was cleared, not the first-run hint', () => {
    const doc = createBlankDocument(16, 8, 'Product');
    act(() => useEditorStore.getState().setDocument(doc));
    const mask = new Float32Array(16 * 8);
    mask.fill(1, 0, 40);
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 16, height: 8 }, mask));
    const kept = createBlankDocument(12, 8, 'Product');
    const narrower = { ...kept, id: doc.id, revision: doc.revision + 1 };
    act(() => {
      useEditorStore.getState().setDocument(narrower);
      rebindAskMarkedAreaAfterKeep(doc, narrower);
    });
    render(<AskAreaComposerBar />);
    expect(screen.getByText(ASK_AREA_COPY.clearedBySize)).toBeTruthy();
    expect(document.querySelector('[data-ask-area-chip]')).toBeNull();
  });
});

describe('AskAreaComposerBar after a Point pick whose model could not start', () => {
  it('says the model needs a connection once, in the line where pick warnings go', () => {
    const doc = createBlankDocument(16, 8, 'Product');
    act(() => useEditorStore.getState().setDocument(doc));
    act(() => setAskAreaPickWarning('needs-connection', null, doc.id));
    render(<AskAreaComposerBar />);
    expect(screen.getByText(MODEL_START_COPY.message)).toBeTruthy();
    act(() => setAskAreaPickWarning(null));
  });
});
