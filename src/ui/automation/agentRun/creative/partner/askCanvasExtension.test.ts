import { afterEach, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { LayerResourceBridge } from '@/state/editorStore';
import { useEditorStore } from '@/state/editorStore';

import { extendAskCanvas } from './askCanvasExtension';

const initial = useEditorStore.getState();
afterEach(() => useEditorStore.setState(initial, true));

it('takes saved selections along when Ask makes the canvas larger to the left', () => {
  const store = useEditorStore.getState;
  store().setDocument(createDocument({ id: 'photo', name: 'Photo', width: 40, height: 20, layers: [createRasterLayer({ name: 'Photo', width: 40, height: 20 })] }));
  store().selectAll();
  store().saveActiveSelection('All');
  store().selectNone();
  useEditorStore.setState({ resourceBridge: {
    readLayerPixels: () => ({ width: 40, height: 20, data: new Uint8ClampedArray(40 * 20 * 4) }),
    installLayerPixelsChecked: () => true, disposeLayer: vi.fn(),
  } as unknown as LayerResourceBridge });
  expect(extendAskCanvas({ aspect: null, side: 'left' })).toBe('extended');
  const { width } = store().document!;
  expect(width).toBeGreaterThan(40);
  expect(store().savedSelections.photo![0]).toMatchObject({ width, bounds: { x: width - 40, y: 0, w: 40, h: 20 } });
  store().undo();
  expect(store().savedSelections.photo![0]).toMatchObject({ width: 40, bounds: { x: 0 } });
});
