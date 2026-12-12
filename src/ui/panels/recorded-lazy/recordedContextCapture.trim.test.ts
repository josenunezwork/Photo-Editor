import { expect, it } from 'vitest';
import { createBlankDocument, type Document } from '@/model/Document';
import { createHistoryState, planPushCommand, type Command } from '@/state/history';
import { observeRecordedTransitionV1, recordedContextsOfV1, startRecordedContextCaptureV1 } from './recordedContextCapture';
const doc = (width: number): Document => ({ ...createBlankDocument(width, width), id: 'd1' });
const cmd = (label: string): Command => ({ label, do: () => {}, undo: () => {}, memoryBytes: 80 });
const side = (document: Document, stack: readonly Command[]) => ({ document, length: stack.length, entries: stack });

it('memory trim at stack length 1 does not leave the evicted entry context on the new entry', () => {
  const h0 = createHistoryState(2000, 100);
  const h1 = planPushCommand(h0, cmd('a')).history;
  const h2 = planPushCommand(h1, cmd('b')).history; // a evicted for memory: [a] -> [b]
  expect(h2.undoStack.map((c) => c.label)).toEqual(['b']);
  const capture = startRecordedContextCaptureV1('d1');
  observeRecordedTransitionV1(capture, side(doc(16), h0.undoStack), side(doc(32), h1.undoStack));
  observeRecordedTransitionV1(capture, side(doc(32), h1.undoStack), side(doc(64), h2.undoStack));
  const expected = startRecordedContextCaptureV1('d1');
  observeRecordedTransitionV1(expected, { document: doc(32), length: 0 }, { document: doc(64), length: 1 });
  expect(recordedContextsOfV1(capture).get(0)).toEqual(recordedContextsOfV1(expected).get(0));
});

it('mid-stack eviction behind a cheap entry keeps every surviving entry on its own context', () => {
  const cheap = (label: string): Command => ({ label, do: () => {}, undo: () => {}, memoryBytes: 0 });
  const a = cheap('a');
  const b = cmd('b');
  const c = cheap('c');
  const d = cmd('d');
  const before = [a, b, c];
  const after = [a, c, d]; // b evicted mid-stack, d pushed: same length, entries[0] unchanged
  const probe = startRecordedContextCaptureV1('d1');
  observeRecordedTransitionV1(probe, { document: doc(16), length: 0 }, { document: doc(32), length: 1 });
  observeRecordedTransitionV1(probe, { document: doc(32), length: 1 }, { document: doc(48), length: 2 });
  observeRecordedTransitionV1(probe, { document: doc(48), length: 2 }, { document: doc(64), length: 3 });
  const widthAt = (cap: typeof probe, i: number) => JSON.stringify(recordedContextsOfV1(cap).get(i));
  const ctx = [widthAt(probe, 0), widthAt(probe, 1), widthAt(probe, 2)];
  observeRecordedTransitionV1(probe, side(doc(64), before), side(doc(80), after));
  expect(widthAt(probe, 0)).toBe(ctx[0]);
  expect(widthAt(probe, 1)).toBe(ctx[2]); // c now at index 1 carries c's context
  const fresh = startRecordedContextCaptureV1('d1');
  observeRecordedTransitionV1(fresh, { document: doc(64), length: 0 }, { document: doc(80), length: 1 });
  expect(widthAt(probe, 2)).toBe(widthAt(fresh, 0)); // d gets the document before it
});
