import { describe, expect, it } from 'vitest';
import { parseCubeLut3D } from './lutCube';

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
