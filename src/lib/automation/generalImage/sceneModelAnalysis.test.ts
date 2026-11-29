import { describe, expect, it } from 'vitest';
import { extractSurroundContrastMarkMask } from './sceneModelAnalysis';

describe('extractSurroundContrastMarkMask', () => {
  it('includes an acute chromatic tip one pixel beyond the matte without growing onto hardware or outside near', () => {
    const width = 30;
    const height = 26;
    const data = new Uint8Array(width * height * 4);
    const at = (x: number, y: number) => y * width + x;
    const set = (x: number, y: number, r: number, g: number, b: number) =>
      data.set([r, g, b, 255], 4 * at(x, y));
    const near = { x: 7, y: 7, width: 14, height: 12 };
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const shade = (x < 7 || y < 7) && (x + y) % 3 === 0 ? 180 : 100;
        set(x, y, shade, shade, shade);
      }
    }
    const mark: number[] = [];
    for (let y = 9; y <= 15; y++) {
      for (let x = 9; x <= 17 - Math.abs(12 - y); x++) {
        set(x, y, 65, 160, 75);
        mark.push(at(x, y));
      }
    }
    for (const x of [18, 19, 20]) {
      set(x, 12, 75, 148, 76);
      mark.push(at(x, 12));
    }
    set(21, 12, 75, 148, 76);
    set(20, 13, 145, 150, 151);
    const result = extractSurroundContrastMarkMask({ width, height, data }, near);
    expect(result).not.toBeNull();
    expect(mark.filter(index => result?.mask[index] === 255)).toEqual(mark);
    expect(result?.mask[at(20, 13)]).toBe(0);
    expect(result?.mask[at(21, 12)]).toBe(0);
  });
});
