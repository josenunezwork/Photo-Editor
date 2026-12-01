import { describe, expect, it } from 'vitest';
import { sourceSelectionToDocument, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import { combineSelections, createSelectionFromMask } from '@/model/Selection';
import { ensureSelectionBlockSummary } from '@/model/selectionBlockSummary';
import { buildMaskSelection } from './maskSelection';

const pixels = {
  width: 3,
  height: 2,
  data: Uint8Array.from([0, 41, 179, 252, 104, 0].flatMap(red => [red, 0, 0, 255])),
};
const source = createSelectionFromMask(3, 2, Float32Array.of(0, 41 / 255, 179 / 255, 252 / 255, 104 / 255, 0));
const nativeGeometry: RasterLayerGeometry = {
  offset: { x: 0, y: 0 }, size: { w: 3, h: 2 }, sourceSize: { w: 3, h: 2 }, rotation: 0,
};

describe('mask readback selection preparation', () => {
  it.each([
    { name: 'identity', geometry: nativeGeometry, width: 3, height: 2 },
    { name: 'clipped offset', geometry: { ...nativeGeometry, offset: { x: -1, y: 2 } }, width: 6, height: 5 },
    { name: 'scale and rotation', geometry: { ...nativeGeometry, offset: { x: 0.75, y: 1 }, size: { w: 5, h: 3 }, rotation: 0.44 }, width: 6, height: 5 },
    { name: 'perspective', geometry: { ...nativeGeometry, quad: { corners: [{ x: 0, y: 0 }, { x: 5, y: 1 }, { x: 4, y: 4 }, { x: 1, y: 2 }] as const } }, width: 6, height: 5 },
  ])('matches the previous mapping and combine coverage for $name', ({ geometry, width, height }) => {
    const current = createSelectionFromMask(width, height, new Float32Array(width * height).fill(0.25));
    const mapped = sourceSelectionToDocument(source, geometry, { width, height });
    expect(mapped.bounds).not.toBeNull();
    for (const mode of [undefined, 'replace', 'add', 'subtract', 'intersect'] as const) {
      const expected = combineSelections(current, mapped, mode ?? 'replace', width, height);
      const actual = buildMaskSelection({ pixels, geometry, width, height, current, mode });
      if (actual === 'empty' || !actual.selection || !expected) throw new Error('Expected selection coverage');
      expect(actual.selection.bounds).toEqual(expected.bounds);
      expect(actual.selection.data).toEqual(expected.data);
      expect(actual.summary).toEqual(ensureSelectionBlockSummary(expected));
    }
  });
});
