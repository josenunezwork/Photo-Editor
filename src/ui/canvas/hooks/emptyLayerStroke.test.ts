import { expect, it } from 'vitest';

import { createBlankDocument, replaceLayers } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { emptyLayerRefusal } from './emptyLayerStroke';

it('empty layer refusal offers the nearest editable non-empty pixel layer and switches to it', () => {
  const photo = createRasterLayer({ name: 'Photo', width: 64, height: 64 });
  const hidden = createRasterLayer({ name: 'Hidden', width: 64, height: 64, visible: false });
  const emptyMiddle = createRasterLayer({ name: 'Middle', width: 64, height: 64 });
  const top = createRasterLayer({ name: 'Layer 1', width: 64, height: 64 });
  const document = replaceLayers(createBlankDocument(64, 64, 'a'), [photo, hidden, emptyMiddle, top], top.id);
  useEditorStore.getState().setDocument(document);
  const refusal = emptyLayerRefusal(document, top, (candidate) => candidate.id === emptyMiddle.id || candidate.id === top.id);
  expect(refusal.action?.label).toBe('Select “Photo”');
  refusal.action!.run();
  expect(useEditorStore.getState().document!.activeLayerId).toBe(photo.id);
  // A notice that outlives its layer does nothing.
  refusal.action!.run();
  expect(useEditorStore.getState().document!.activeLayerId).toBe(photo.id);
  // Without another editable pixel layer, no button is offered.
  const alone = replaceLayers(createBlankDocument(64, 64, 'b'), [top], top.id);
  expect(emptyLayerRefusal(alone, top, () => true).action).toBeUndefined();
});
