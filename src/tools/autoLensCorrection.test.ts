import { describe, expect, it } from 'vitest';
import { minLensCorrectionZoom, proposeAutoLensCorrection, type LensCorrectionSample } from './autoLensCorrection';

/** Renders a synthetic scene with radial distortion matching `lensCorrectionFragmentShader` in reverse. */
function renderScene(width: number, height: number, draw: (x: number, y: number) => number, distortion: { main?: number; edge?: number } = {}): LensCorrectionSample {
  const data = new Uint8ClampedArray(width * height * 4);
  const k1 = (distortion.main ?? 0) / 200, k2 = (distortion.edge ?? 0) / 200;
  const cx = width / 2, cy = height / 2, sn = Math.sqrt(4 / (width * width + height * height));
  for (let py = 0; py < height; py += 1) for (let px = 0; px < width; px += 1) {
    const dx = px + 0.5 - cx, dy = py + 0.5 - cy;
    let ux = dx, uy = dy;
    if (k1 !== 0 || k2 !== 0) {
      const rs = Math.hypot(dx, dy) * sn;
      if (rs > 1e-9) {
        let rd = rs;
        for (let iter = 0; iter < 8; iter += 1) { const r2 = rd * rd; rd -= (rd * (1 + r2 * (k1 + k2 * r2)) - rs) / (1 + r2 * (3 * k1 + 5 * k2 * r2)); }
        ux = dx * rd / rs; uy = dy * rd / rs;
      }
    }
    const shade = Math.max(0, Math.min(255, Math.round(draw(ux + cx, uy + cy)))), at = (py * width + px) * 4;
    data[at] = data[at + 1] = data[at + 2] = shade; data[at + 3] = 255;
  }
  return { width, height, data };
}

const roomFrame = (w: number, h: number) => (x: number, y: number) =>
  y < h * 0.18 || y > h * 0.82 ? 45 : x < w * 0.14 || x > w * 0.86 ? 70 : 215;

describe('proposeAutoLensCorrection', () => {
  it('measures barrel distortion (including strong -50) with zero zoom', () => {
    const mild = proposeAutoLensCorrection(renderScene(480, 320, roomFrame(480, 320), { main: -22 }));
    expect(mild).not.toBeNull();
    expect(mild!.main).toBeLessThan(-18);
    expect(mild!.main).toBeGreaterThan(-26);
    expect(mild!.zoom).toBe(0);

    const strong = proposeAutoLensCorrection(renderScene(480, 320, roomFrame(480, 320), { main: -50 }));
    expect(strong).not.toBeNull();
    expect(strong!.main).toBeLessThan(-47);
    expect(strong!.zoom).toBe(0);
  });

  it('measures pincushion distortion and sets minimum zoom so borders stay inside the frame', () => {
    const found = proposeAutoLensCorrection(renderScene(480, 320, roomFrame(480, 320), { main: 18 }));
    expect(found).not.toBeNull();
    expect(found!.main).toBeGreaterThan(14);
    expect(found!.main).toBeLessThan(22);
    expect(found!.zoom).toBe(minLensCorrectionZoom(found!.main, found!.edge, 480, 320));
    expect(Math.pow(2, -found!.zoom / 100) * (1 + (found!.main + found!.edge) / 200)).toBeLessThanOrEqual(1);
  });

  it('uses edge too when a strong quartic bend makes the edges clearly straighter', () => {
    const grid = (x: number, y: number) =>
      y < 32 || y > 288 || (y > 80 && y < 90) || (y > 230 && y < 240) ? 45 : x < 48 || x > 432 ? 70 : 215;
    const found = proposeAutoLensCorrection(renderScene(480, 320, grid, { main: -30, edge: 14 }));
    expect(found).not.toBeNull();
    expect(found!.main).toBeLessThan(-25);
    expect(found!.edge).toBeGreaterThan(8);
  });

  it('measures barrel distortion on a small 300px photo and leaves a straight 300px photo untouched', () => {
    const small = proposeAutoLensCorrection(renderScene(300, 200, roomFrame(300, 200), { main: -22 }));
    expect(small).not.toBeNull();
    expect(small!.main).toBeLessThan(-17);
    expect(small!.main).toBeGreaterThan(-27);
    expect(proposeAutoLensCorrection(renderScene(300, 200, roomFrame(300, 200)))).toBeNull();
  });

  it('returns null on a straight photo, round plates, wide ovals, curved vessels and a single edge', () => {
    expect(proposeAutoLensCorrection(renderScene(480, 320, roomFrame(480, 320)))).toBeNull();
    expect(proposeAutoLensCorrection(renderScene(480, 320, (x, y) => (Math.hypot(x - 240, y - 160) < 120 ? 235 : 55)))).toBeNull();
    expect(proposeAutoLensCorrection(renderScene(480, 320, (x, y) => (Math.hypot(x - 275, y - 175) < 115 ? 235 : 55)))).toBeNull();
    expect(proposeAutoLensCorrection(renderScene(480, 320, (x, y) => (((x - 240) / 450) ** 2 + ((y - 160) / 110) ** 2 < 1 ? 235 : 45)))).toBeNull();
    expect(proposeAutoLensCorrection(renderScene(480, 320, (x, y) => (((x - 240) / 500) ** 2 + ((y - 160) / 120) ** 2 < 1 ? 235 : 45)))).toBeNull();
    expect(proposeAutoLensCorrection(renderScene(480, 320, (x, y) => (Math.abs(x - 240) < 140 + 12 * (1 - ((y - 160) / 160) ** 2) ? 235 : 45)))).toBeNull();
    expect(proposeAutoLensCorrection(renderScene(480, 320, (x, y) => (Math.abs(x - 240) < 160 - 10 * (1 - ((y - 160) / 160) ** 2) ? 235 : 45)))).toBeNull();
    expect(proposeAutoLensCorrection(renderScene(480, 320, (_x, y) => (y > 250 ? 45 : 215), { main: -22 }))).toBeNull();
  });
});
