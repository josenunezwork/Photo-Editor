import { afterEach, expect, it, vi } from 'vitest';

import { registerShopReadyPort } from '@/lib/shell/shopReadyState';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { openPhotoHere, THING_REFUSAL_COPY } from './liftThing';
import { moveSelectedThing } from './moveSelectedThing';

afterEach(() => { useEditorStore.setState({ document: null }); });

it('says that the photo layer is hidden, and changes nothing', async () => {
  const off = registerShopReadyPort({ editIsActive: () => false, find: async () => null, markDirty: () => {}, mend: async () => {}, notify: vi.fn() as never, renderer: () => ({}) as never });
  const base = createDocument({ name: 'x', width: 8, height: 8 }), photo = createRasterLayer({ name: 'Photo', width: 8, height: 8 });
  const document: Document = { ...base, layers: [{ ...photo, visible: false }], activeLayerId: photo.id,
    selection: { id: 's', feather: 0, data: new Float32Array(64).fill(1), bounds: { x: 0, y: 0, w: 8, h: 8 }, width: 8, height: 8 } };
  useEditorStore.setState({ document });
  const { signal } = new AbortController();
  expect(await openPhotoHere(signal)).toEqual({ refused: 'no-photo-showing' });
  expect(await moveSelectedThing(document, { x: 5, y: 0 }, signal)).toEqual({ wrong: THING_REFUSAL_COPY['no-photo-showing'] });
  expect(useEditorStore.getState().document).toBe(document);
  off();
});
