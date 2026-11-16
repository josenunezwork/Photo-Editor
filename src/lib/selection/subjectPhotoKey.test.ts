import { expect, it, vi } from 'vitest';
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

it('versions a paged photo without asking a cold texture for pixels', () => {
  const photo = createBlankDocument(6000, 4000);
  const getTexture = vi.fn(() => { throw new Error('cold resource'); });
  const renderer = { getSourceRevision: () => 1, resources: {
    isLayerResourcePaged: () => true, getTexture, getMaskGeneration: () => 0,
  } };
  expect(subjectPhotoContentKey(photo, renderer)).toContain('paged');
  expect(getTexture).not.toHaveBeenCalled();
});

it('invalidates subject and Ask photo caches when live mask properties change', () => {
  const document = createBlankDocument(30, 20, 'white');
  const renderer = { getSourceRevision: () => 0, resources: { getTexture: () => true, getMaskGeneration: () => 0 } };
  const key = subjectPhotoContentKey(document, renderer);
  const adjusted = { ...document, layers: document.layers.map(layer => ({ ...layer, maskProperties: { density: 0.5 } })) };
  expect(subjectPhotoContentKey(adjusted, renderer)).not.toBe(key);
});
