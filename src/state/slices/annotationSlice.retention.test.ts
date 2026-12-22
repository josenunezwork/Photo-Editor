
import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createHistoryState, pushCommand, undoCommand } from '@/state/history';

import { createAnnotationSlice, type AnnotationSliceState } from './annotationSlice';

function createHarness() {
  let state: AnnotationSliceState = {
    document: createDocument({ name: 'Notes', width: 100, height: 80 }),
    history: createHistoryState(),
  };
  const slice = createAnnotationSlice({
    get: () => state,
    commitDocumentChange: (label, buildNext, options) => {
      const before = state.document;
      if (!before) return;
      const after = buildNext(before);
      if (after === before) return;
      const undoDocument = options?.undoDocument ?? before;
      const command = {
        label,
        coalesceKey: options?.coalesceKey,
        do: () => { state.document = after; },
        undo: () => { state.document = undoDocument; },
      };
      command.do();
      state.history = pushCommand(state.history!, command);
    },
  });
  return {
    slice,
    get: () => state,
    close: () => { state = { document: null, history: createHistoryState() }; },
    undo: () => {
      const result = undoCommand(state.history!);
      state.history = result.history;
      result.command?.undo();
    },
  };
}

describe('annotation coalescing ownership', () => {

  it('preserves the original undo document when Undo returns to an earlier gesture key', () => {
    const harness = createHarness();
    const id = harness.slice.addAnnotation(10, 20, 'Initial')!;
    harness.slice.moveAnnotation(id, 30, 40);
    harness.slice.updateAnnotationText(id, 'Changed');
    harness.undo();
    harness.slice.moveAnnotation(id, 50, 60);
    harness.undo();
    expect(harness.get().document?.annotations[0]).toMatchObject({ x: 10, y: 20, text: 'Initial' });
  });
});
