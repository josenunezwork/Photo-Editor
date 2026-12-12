import { expect, it } from 'vitest';
import { createBlankDocument, type Document } from '@/model/Document';
import { observeRecordedTransitionV1, recordedContextsOfV1, startRecordedContextCaptureV1 } from './recordedContextCapture';
const doc = (width: number): Document => ({ ...createBlankDocument(width, width), id: 'd1' });

it('a push that trims the oldest entry does not leave the old first context on the new first entry', () => {
  const capture = startRecordedContextCaptureV1('d1');
  observeRecordedTransitionV1(capture, { document: doc(16), length: 0 }, { document: doc(32), length: 1 });
  observeRecordedTransitionV1(capture, { document: doc(32), length: 1 }, { document: doc(64), length: 2 });
  const second = recordedContextsOfV1(capture).get(1);
  observeRecordedTransitionV1(capture, { document: doc(64), length: 2 }, { document: doc(128), length: 2 });
  const first = recordedContextsOfV1(capture).get(0);
  expect(first === undefined || first === second).toBe(true);
});
