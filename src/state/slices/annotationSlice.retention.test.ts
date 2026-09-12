import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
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

function editAndClose(harness: ReturnType<typeof createHarness>): WeakRef<Document>[] {
  const id = harness.slice.addAnnotation(10, 20, 'Initial')!;
  const probes = [new WeakRef(harness.get().document!)];
  harness.slice.moveAnnotation(id, 30, 40);
  probes.push(new WeakRef(harness.get().document!));
  harness.slice.updateAnnotationText(id, 'Changed');
  harness.close();
  return probes;
}

function forceGc(): () => void {
  try {
    setFlagsFromString('--expose-gc');
    const collector: unknown = runInNewContext('gc');
    if (typeof collector !== 'function') throw new Error('The retention guard requires a real garbage collector.');
    return collector as () => void;
  } finally {
    setFlagsFromString('--no-expose-gc');
  }
}

describe('annotation coalescing ownership', () => {
  it('releases retired undo documents while the slice remains alive and no further gesture occurs', async () => {
    const gc = forceGc();
    const harness = createHarness();
    const probes = editAndClose(harness);
    const control = createDocument({ name: 'Strong control', width: 1, height: 1 });
    const retained = new WeakRef(control);

    // Do not dereference the probes between collections: deref itself keeps a
    // target alive for the current job. The same pattern guards publication
    // witnesses in agentRunDocumentWitness.retention.test.ts.
    for (let pass = 0; pass < 8; pass += 1) {
      gc();
      await new Promise((resolve) => setTimeout(resolve, 1));
    }

    expect(retained.deref()).toBe(control);
    expect(harness.get().document).toBeNull();
    expect(probes.map((probe) => probe.deref()), 'retired gestures must not pin document graphs until another annotation event').toEqual([undefined, undefined]);
    expect(harness.slice.moveAnnotation).toBeTypeOf('function');
  });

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
