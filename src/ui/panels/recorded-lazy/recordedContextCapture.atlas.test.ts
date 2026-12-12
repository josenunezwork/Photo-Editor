import { describe, expect, it } from 'vitest';

import { recordedRoleAtlasFromMasksV1 } from '@/lib/automation/recorded/recordedRoleAtlas';
import { createBlankDocument, type Document } from '@/model/Document';

import { observeRecordedTransitionV1, recordedContextsOfV1, setRecordedStepAtlasV1, startRecordedContextCaptureV1 } from './recordedContextCapture';

function doc(revision: number): Document {
  return { ...createBlankDocument(8, 8), id: 'd1', revision };
}

function centreAtlas() {
  const alpha = new Uint8Array(64);
  for (let y = 2; y < 6; y += 1) for (let x = 2; x < 6; x += 1) alpha[y * 8 + x] = 255;
  return recordedRoleAtlasFromMasksV1(8, 8, [{ id: 'subject', alpha, reliable: true }, { id: 'backdrop', alpha: alpha.map((v) => 255 - v), reliable: true }]);
}

describe('role atlas per recorded step', () => {
  it('gives a step the atlas of its own before-document', () => {
    const capture = startRecordedContextCaptureV1('d1');
    observeRecordedTransitionV1(capture, { document: doc(7), length: 0 }, { document: doc(8), length: 1 });
    observeRecordedTransitionV1(capture, { document: doc(8), length: 1 }, { document: doc(9), length: 2 });
    setRecordedStepAtlasV1(capture, 'd1', 7, centreAtlas());
    const contexts = recordedContextsOfV1(capture);
    expect(contexts.get(0)!.roles.map((role) => role.role)).toEqual(expect.arrayContaining(['subject', 'backdrop']));
    expect(contexts.get(1)!.roles).toEqual([]);
  });

  it('ignores an atlas read from another document or a revision no step starts from', () => {
    const capture = startRecordedContextCaptureV1('d1');
    observeRecordedTransitionV1(capture, { document: doc(7), length: 0 }, { document: doc(8), length: 1 });
    setRecordedStepAtlasV1(capture, 'd2', 7, centreAtlas());
    setRecordedStepAtlasV1(capture, 'd1', 8, centreAtlas());
    expect(recordedContextsOfV1(capture).get(0)!.roles).toEqual([]);
  });
});
