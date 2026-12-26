import { describe, expect, it } from 'vitest';

import { tracePicture } from './tracePicture';

type Rgb = readonly [number, number, number];

/** A picture with soft edges: each pixel is the mean of 16 points. */
function painted(width: number, height: number, colorAt: (x: number, y: number) => Rgb): Uint8Array {
  const data = new Uint8Array(width * height * 4).fill(255);
  for (let at = 0; at < width * height; at += 1) for (let channel = 0; channel < 3; channel += 1) {
    let sum = 0;
    for (let point = 0; point < 16; point += 1) sum += colorAt((at % width) + ((point % 4) + 0.5) / 4, Math.floor(at / width) + (Math.floor(point / 4) + 0.5) / 4)[channel]!;
    data[at * 4 + channel] = Math.round(sum / 16);
  }
  return data;
}

const WHITE: Rgb = [255, 255, 255];
const anchorsOf = (layer: ReturnType<typeof tracePicture>['layers'][number] | undefined) => layer?.content.shapes.flatMap(({ path }) => path.subpaths.flatMap(({ anchors }) => anchors)) ?? [];

describe('tracePicture', () => {
  it('makes a real circle on a real square of a logo, without its white ground', () => {
    const { analysis, layers } = tracePicture(painted(120, 120, (x, y) => (
      Math.hypot(x - 60, y - 60) <= 24 ? [220, 48, 48] : x >= 16 && x <= 104 && y >= 16 && y <= 104 ? [30, 86, 180] : WHITE)), 120, 120);
    expect(analysis.recommended).toMatchObject({ preset: 'logo', leaveBackgroundOut: true });
    expect(layers).toHaveLength(2);
    const [square, circle] = layers.map(anchorsOf);
    expect(square).toHaveLength(4);
    expect(square!.every(({ hIn, hOut }) => !hIn && !hOut)).toBe(true);
    expect(circle).toHaveLength(4);
    for (const { x, y } of circle!) expect(Math.abs(Math.hypot(x - 60, y - 60) - 24)).toBeLessThan(0.75);
  });

  it('lets neighbors overlap a little, so that nothing shines through between them', () => {
    const { layers } = tracePicture(painted(100, 100, (x, y) => (y < 16 || y > 84 || x < 12 || x > 88 ? WHITE : x < 54 ? [28, 60, 120] : [230, 82, 68])), 100, 100);
    const [below, above] = layers.map((layer) => anchorsOf(layer).map(({ x }) => x));
    expect(Math.max(...below!)).toBeGreaterThan(Math.min(...above!));
    expect(Math.abs(Math.min(...above!) - 54)).toBeLessThan(0.75);
  });

  it('finds a thin signature on unevenly lit paper, no thicker than it is', () => {
    const { analysis, layers, workingWidth } = tracePicture(painted(160, 90, (x, y) => (
      x >= 16 && x <= 144 && Math.abs(y - 45 - 16 * Math.sin((x - 18) / 14)) <= 1.2 ? [24, 48, 128] : [242 - 0.57 * x, 238 - 0.59 * x, 228 - 0.57 * x])), 160, 90);
    expect(analysis.recommended.preset).toBe('line-art');
    expect(layers).toHaveLength(1);
    const xs = anchorsOf(layers[0]).map(({ x }) => x);
    expect(Math.min(...xs)).toBeLessThan(24);
    expect(Math.max(...xs)).toBeGreaterThan(136);
    const area = layers[0]!.pixelArea * (160 / workingWidth) ** 2;
    expect(area).toBeGreaterThan(260);
    expect(area).toBeLessThan(480);
  });
});
