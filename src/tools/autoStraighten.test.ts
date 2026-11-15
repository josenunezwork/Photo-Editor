import { expect, it } from 'vitest';
import { proposeStraighten } from './autoStraighten';

it.each([-12, -5, 0, 3, 10])('finds a synthetic horizon tilted %s degrees', degrees => {
  const width = 320, height = 240, data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const value = y > height / 2 + Math.tan(degrees * Math.PI / 180) * (x - width / 2) ? 220 : 40;
    const i = (y * width + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = value; data[i + 3] = 255;
  }
  const result = proposeStraighten({ width, height, data });
  expect(result).not.toBeNull();
  expect(Math.abs(result!.angle * 180 / Math.PI + degrees)).toBeLessThan(1);
});
it.each([-10, 0, 8])('finds strong synthetic verticals tilted %s degrees', degrees => {
  const width = 320, height = 240, data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const across = x + Math.tan(degrees * Math.PI / 180) * (y - height / 2);
    const value = Math.floor(across / 50) % 2 ? 210 : 30;
    const i = (y * width + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = value; data[i + 3] = 255;
  }
  const result = proposeStraighten({ width, height, data });
  expect(result).not.toBeNull();
  expect(Math.abs(result!.angle * 180 / Math.PI + degrees)).toBeLessThan(1);
});
it('declines a flat image', () => {
  expect(proposeStraighten({ width: 100, height: 100, data: new Uint8Array(40000).fill(255) })).toBeNull();
});
