import { expect, it } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createFullSelection } from '@/model/Selection';
import { creativePartnerDocumentWithoutSelectionV1 } from '@/ui/canvas/agent/creativePartnerSelectionContext';
import { askStarterPhotoContentKey } from '@/ui/canvas/agent/partner/askStarterThumbnails';
import { subjectPhotoContentKey } from './subjectPhotoKey';

it('uses exactly the same visual version for ordinary selections and Ask, including after selection-only Undo', () => {
  const plain = createBlankDocument(30, 20, 'white');
  let revision = 0, mask = 0;
  const renderer = { getSourceRevision: () => revision, resources: { getTexture: () => true, getMaskGeneration: () => mask } };
  const key = subjectPhotoContentKey(plain, renderer);
  const selected = { ...plain, selection: createFullSelection(30, 20), revision: plain.revision + 1 };
  expect(subjectPhotoContentKey(selected, renderer)).toBe(key);
  expect(askStarterPhotoContentKey(creativePartnerDocumentWithoutSelectionV1(selected), renderer)).toBe(key);
  expect(subjectPhotoContentKey({ ...selected, selection: null, revision: selected.revision + 1 }, renderer)).toBe(key);
  revision++;
  expect(subjectPhotoContentKey(selected, renderer)).not.toBe(key);
  const changed = subjectPhotoContentKey(selected, renderer);
  mask++;
  expect(subjectPhotoContentKey(selected, renderer)).not.toBe(changed);
});
