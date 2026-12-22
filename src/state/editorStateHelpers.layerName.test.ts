import { expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { layerName } from './editorStateHelpers';

it('numbers a new layer or group from the first free number, whatever else the photo holds', () => {
  const named = (...names: string[]) => ({
    ...createDocument({ name: 'Doc', width: 8, height: 8 }),
    layers: names.map((name) => createRasterLayer({ name, width: 8, height: 8 })),
  });
  expect(layerName(named('grp copy', 'grp'), 'Group')).toBe('Group 1');
  expect(layerName(named('Photo', 'Layer 1'), 'Layer')).toBe('Layer 2');
  expect(layerName(named('Layer 1', 'Layer 3'), 'Layer')).toBe('Layer 2');
});
