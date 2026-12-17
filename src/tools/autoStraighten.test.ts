import { expect, it } from 'vitest';
import { proposeStraighten, straightenAbstentions } from './autoStraighten';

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

// A product placed at an angle (a pen or key lying diagonally on a plain sweep) is not camera roll. Its edges
// are outside the +-15 degree vote window, but the alignment gate still lets them vote at the window's last
// step, so the score maximum lands on the boundary. A boundary maximum is not a peak: abstain.
type Paint = (ux: number, uy: number) => number;
function render(width: number, height: number, rollDegrees: number, paint: Paint) {
  const data = new Uint8Array(width * height * 4);
  const rad = rollDegrees * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let sum = 0;
    // 3x3 supersampling gives anti-aliased edges like a resampled photo.
    for (let sy = 0; sy < 3; sy++) for (let sx = 0; sx < 3; sx++) {
      const dx = x + (sx + .5) / 3 - width / 2, dy = y + (sy + .5) / 3 - height / 2;
      sum += paint(dx * c + dy * s, -dx * s + dy * c);
    }
    const i = (y * width + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = Math.round(sum / 9); data[i + 3] = 255;
  }
  return { width, height, data };
}
/** Long thin dark bar through the centre, its long axis `degrees` from horizontal (screen, y down). */
const bar = (degrees: number, length = 300, thickness = 22): Paint => {
  const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return (ux, uy) => Math.abs(ux * c + uy * s) < length / 2 && Math.abs(-ux * s + uy * c) < thickness / 2 ? 60 : -1;
};
const backdrop = (paint: Paint): Paint => (ux, uy) => { const v = paint(ux, uy); return v >= 0 ? v : 240; };
const degreesOf = (result: { angle: number } | null) => result === null ? null : result.angle * 180 / Math.PI;

it.each([20, 30, 45, -30, 60, 70, -70])('abstains on one thin bar at %s degrees on a flat backdrop', degrees => {
  const before = Object.values(straightenAbstentions).reduce((a, b) => a + b, 0);
  expect(proposeStraighten(render(400, 400, 0, backdrop(bar(degrees))))).toBeNull();
  // The null comes from the angled-product guard, not from the older confidence floor.
  expect(Object.values(straightenAbstentions).reduce((a, b) => a + b, 0)).toBe(before + 1);
});
it.each([30, 60])('still finds a 5 degree roll from a level horizon beside a bar at %s degrees', degrees => {
  const horizon: Paint = (ux, uy) => { const v = bar(degrees)(ux - 40, uy - 30); return v >= 0 ? v : uy > 70 ? 150 : 235; };
  expect(degreesOf(proposeStraighten(render(400, 400, 5, horizon)))).toBeCloseTo(-5, 0);
});
it.each([30, 60])('still finds a 5 degree roll from box edges beside a bar at %s degrees', degrees => {
  const scene: Paint = (ux, uy) => {
    const v = bar(degrees, 220, 18)(ux + 90, uy + 60); if (v >= 0) return v;
    return Math.abs(ux - 70) < 90 && Math.abs(uy - 40) < 110 ? 130 : 240;
  };
  expect(degreesOf(proposeStraighten(render(420, 420, 5, scene)))).toBeCloseTo(-5, 0);
});
it.each([3, 8, 12, -3, -8, -12])('still straightens an upright box rolled %s degrees on a flat backdrop', degrees => {
  const box: Paint = (ux, uy) => Math.abs(ux) < 80 && Math.abs(uy) < 110 ? 120 : 240;
  const result = degreesOf(proposeStraighten(render(400, 400, degrees, box)));
  expect(result).not.toBeNull();
  expect(Math.abs(result! + degrees)).toBeLessThan(.5);
});
