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
  expect(result!.axis).toBe('horizontal');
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
  expect(result!.axis).toBe('vertical');
  expect(Math.abs(result!.angle * 180 / Math.PI + degrees)).toBeLessThan(1);
});
it.each([0, -4, 4])('prefers plumb verticals over receding perspective horizontals at roll %s degrees', rollDegrees => {
  const width = 360, height = 240, data = new Uint8Array(width * height * 4);
  const rad = rollDegrees * Math.PI / 180;
  const c = Math.cos(rad), s = Math.sin(rad);
  const slope = Math.tan(2.5 * Math.PI / 180);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dx = x - width / 2, dy = y - height / 2;
    const ux = dx * c + dy * s + width / 2;
    const uy = -dx * s + dy * c + height / 2;
    // Strong receding hallway ceiling and floor rails (slope +2.5 deg) plus architectural vertical locker panels (0 deg).
    const railTop = height * 0.25 + slope * (ux - width / 2);
    const railBot = height * 0.75 + slope * (ux - width / 2);
    let value = Math.floor((ux + 1000) / 45) % 2 ? 195 : 115;
    if (uy < railTop) value = 245;
    else if (uy > railBot) value = 35;
    const i = (y * width + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = value; data[i + 3] = 255;
  }
  const auto = proposeStraighten({ width, height, data });
  expect(auto).not.toBeNull();
  expect(auto!.axis).toBe('vertical');
  expect(Math.abs(auto!.angle * 180 / Math.PI + rollDegrees)).toBeLessThan(1);
  // Explicit axis query still measures the perspective horizontal slope separately.
  const horiz = proposeStraighten({ width, height, data }, 'horizontal');
  expect(horiz).not.toBeNull();
  expect(horiz!.axis).toBe('horizontal');
  expect(Math.abs((horiz!.angle - auto!.angle) * 180 / Math.PI)).toBeGreaterThan(1.5);
});
it('declines a flat image', () => {
  expect(proposeStraighten({ width: 100, height: 100, data: new Uint8Array(40000).fill(255) })).toBeNull();
});
