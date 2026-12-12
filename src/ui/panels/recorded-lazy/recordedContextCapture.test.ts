import { describe, expect, it } from 'vitest';

import { createBlankDocument, type Document } from '@/model/Document';

import { observeRecordedTransitionV1, recordedContextsOfV1, startRecordedContextCaptureV1 } from './recordedContextCapture';
import { RECORDED_ASK_SEND_COPY, askModelResultCopyV1 } from './recordedSheetModel';

function doc(id: string, width = 16): Document {
  return { ...createBlankDocument(width, width), id };
}

describe('recorded context capture', () => {
  it('records the before-document at the pushed index', () => {
    const capture = startRecordedContextCaptureV1('d1');
    const before = doc('d1', 16);
    observeRecordedTransitionV1(capture, { document: before, length: 3 }, { document: doc('d1', 16), length: 4 });
    const contexts = recordedContextsOfV1(capture);
    expect([...contexts.keys()]).toEqual([3]);
    expect(contexts.get(3)).toBeTruthy();
  });

  it('drops contexts past the new length on undo, and ignores other documents', () => {
    const capture = startRecordedContextCaptureV1('d1');
    observeRecordedTransitionV1(capture, { document: doc('d1'), length: 0 }, { document: doc('d1'), length: 1 });
    observeRecordedTransitionV1(capture, { document: doc('d1'), length: 1 }, { document: doc('d1'), length: 2 });
    observeRecordedTransitionV1(capture, { document: doc('d1'), length: 2 }, { document: doc('d1'), length: 1 });
    expect([...recordedContextsOfV1(capture).keys()]).toEqual([0]);
    observeRecordedTransitionV1(capture, { document: doc('d2'), length: 1 }, { document: doc('d2'), length: 2 });
    expect([...recordedContextsOfV1(capture).keys()]).toEqual([0]);
  });

  it('returns a copy, so later transitions do not change a stopped recording', () => {
    const capture = startRecordedContextCaptureV1('d1');
    observeRecordedTransitionV1(capture, { document: doc('d1'), length: 0 }, { document: doc('d1'), length: 1 });
    const stopped = recordedContextsOfV1(capture);
    observeRecordedTransitionV1(capture, { document: doc('d1'), length: 1 }, { document: doc('d1'), length: 0 });
    expect(stopped.size).toBe(1);
  });
});

describe('ask-model send copy', () => {
  it('says no photo is sent, and every non-answer leaves the steps as recorded', () => {
    expect(RECORDED_ASK_SEND_COPY.whatIsSent).toContain('No photo is sent');
    expect(askModelResultCopyV1({ status: 'answered', turns: 1 }, 2)).toContain('decided 2 steps');
    expect(askModelResultCopyV1({ status: 'refused', turns: 0, reason: 'consent-required' }, 0)).toContain('Nothing was sent');
    expect(askModelResultCopyV1({ status: 'gave-up', turns: 2, reason: 'invalid-response' }, 0)).toContain('stay as recorded');
  });
});
