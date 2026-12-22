import { describe, expect, it } from 'vitest';
import { parseCubeLut3D } from './lutCube';
import { createLutAsset } from '@/model/LutAsset';
import { sampleLut3d } from './lut3d';

const identity2 = 'TITLE "Identity"\nLUT_3D_SIZE 2\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n';

describe('parseCubeLut3D', () => {
  it('parses a bounded identity cube in canonical sample order', () => {
    const lut = parseCubeLut3D(identity2);
    expect(lut.title).toBe('Identity');
    expect(lut.size).toBe(2);
    expect(Array.from(lut.data.slice(0, 6))).toEqual([0, 0, 0, 1, 0, 0]);
  });
  it.each(['LUT_1D_SIZE 2\n0\n1', 'LUT_3D_SIZE 2\n0 0 0', 'LUT_3D_SIZE 65', 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\nNaN 1 1'])('rejects malformed or unsupported cubes', (text) => {
    expect(() => parseCubeLut3D(text)).toThrow();
  });

  it.each([
    '0 0 0\nLUT_3D_SIZE 2',
    'LUT_3D_SIZE 2\n0 0 0\nDOMAIN_MIN 0 0 0',
    'LUT_3D_SIZE 2\nDOMAIN_MIN 0 0 0\nDOMAIN_MIN 0 0 0',
    'LUT_3D_SIZE 2\n0 0 0\nTITLE "Late"',
    'TITLE ""\nTITLE ""\nLUT_3D_SIZE 2\n0 0 0',
    'LUT_3D_SIZE 2\nDOMAIN_MIN 0x0 0 0',
  ])('rejects unordered or duplicate cube declarations', (text) => {
    expect(() => parseCubeLut3D(text)).toThrow();
  });
});

describe('lut3d', () => {
  describe('3D LUT CPU oracle', () => {
    it('preserves every linear RGB value through a 2³ identity cube', async () => {
      const data = new Float32Array(24);
      for (let b = 0; b < 2; b += 1) for (let g = 0; g < 2; g += 1) for (let r = 0; r < 2; r += 1) {
        const offset = ((b * 2 + g) * 2 + r) * 3;
        data.set([r, g, b], offset);
      }
      const asset = await createLutAsset('identity', { title: null, size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data });
      expect(sampleLut3d(asset, [0.2, 0.4, 0.8])).toEqual([0.2, 0.4, 0.8]);
    });
  });
});
