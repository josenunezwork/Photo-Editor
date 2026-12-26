import { expect, it } from 'vitest';
import { layeredExportLosses, lossLayersText } from './layeredExportLosses';

it('says each change once, with the layers it happens to', () => {
  const lossy = { severity: 'lossy' as const };
  const levels = { layerId: 'a', layerName: 'Levels' }, curves = { layerId: 'b', layerName: 'Curves' }, photo = { layerId: 'c', layerName: 'Photo' };
  expect(layeredExportLosses([
    { ...lossy, code: 'guides-not-exported', message: 'raw' },
    { ...lossy, ...levels, code: 'clipping-not-exported', message: 'raw' },
    { ...lossy, ...levels, code: 'adjustment-layer-omitted', message: 'raw' },
    { ...lossy, ...curves, code: 'adjustment-layer-omitted', message: 'raw' },
    { ...lossy, ...photo, code: 'offset-rounded', message: 'raw x' },
    { ...lossy, ...photo, code: 'offset-rounded', message: 'raw y' },
    { ...lossy, ...photo, code: 'some-later-code', message: 'Something else changes.' },
    { ...lossy, layerName: 'Logo', code: 'layer-as-picture', message: '“Logo” becomes a picture.' },
    { ...lossy, code: 'saved-selections-not-exported', message: 'raw' },
  ])).toEqual([
    { text: 'Adjustment layers are left out.', layers: ['Levels', 'Curves'] },
    { text: 'The position is rounded to whole pixels.', layers: ['Photo'] },
    { text: 'Something else changes.', layers: ['Photo'] },
    { text: '“Logo” becomes a picture.', layers: [] },
    { text: 'Not in the file: saved selections and guides.', layers: [] },
  ]);
  expect(lossLayersText(['1', '2', '3', '4', '5', '6', '7', '8'])).toBe('1, 2, 3, 4, 5, 6 and 2 more');
});
