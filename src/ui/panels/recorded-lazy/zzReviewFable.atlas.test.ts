import { describe, expect, it } from 'vitest';
import { recordedRoleAtlasFromMasksV1 } from '@/lib/automation/recorded/recordedRoleAtlas';
import { createBlankDocument, type Document } from '@/model/Document';
import { observeRecordedTransitionV1, recordedContextsOfV1, setRecordedStepAtlasV1, startRecordedContextCaptureV1 } from './recordedContextCapture';

const doc = (revision: number): Document => ({ ...createBlankDocument(8, 8), id: 'd1', revision });
function atlas() {
  const alpha = new Uint8Array(64);
  for (let y = 2; y < 6; y += 1) for (let x = 2; x < 6; x += 1) alpha[y * 8 + x] = 255;
  return recordedRoleAtlasFromMasksV1(8, 8, [{ id: 'subject', alpha, reliable: true }, { id: 'backdrop', alpha: alpha.map((v) => 255 - v), reliable: true }]);
}
describe('review: a revision number reused after undo', () => {
  it('does not give a step the atlas read from an undone state with the same revision', () => {
    const capture = startRecordedContextCaptureV1('d1');
    const a = { label: 'A' }; const b = { label: 'B' }; const c = { label: 'C' };
    const d7 = doc(7);
    observeRecordedTransitionV1(capture, { document: d7, length: 0, entries: [] }, { document: doc(8), length: 1, entries: [a] });
    setRecordedStepAtlasV1(capture, 'd1', 8, atlas()); // pixels of state 8 after step A
    observeRecordedTransitionV1(capture, { document: doc(8), length: 1, entries: [a] }, { document: d7, length: 0, entries: [] }); // undo A
    const other8 = doc(8); // step B, a different edit, same revision number
    observeRecordedTransitionV1(capture, { document: d7, length: 0, entries: [] }, { document: other8, length: 1, entries: [b] });
    observeRecordedTransitionV1(capture, { document: other8, length: 1, entries: [b] }, { document: doc(9), length: 2, entries: [b, c] }); // C before the re-read
    expect(recordedContextsOfV1(capture).get(1)!.roles).toEqual([]);
  });
});
