import { describe, expect, it, vi } from 'vitest';
import { createSelectionFromMask, selectionValueAt } from '@/model/Selection';
import { sourceToDocumentPoint, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import { srgbToLinearChannel } from '@/lib/color/color';

const hexCalls = vi.hoisted(() => ({ count: 0 }));

vi.mock('@/lib/color/color', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/color/color')>();
  return {
    ...actual,
    hexToRgba: (hex: string) => {
      hexCalls.count += 1;
      return actual.hexToRgba(hex);
    },
  };
});

import { createGradientPixels, sampleGradientStops, normalizeGradientStops, type GradientOptions, type GradientStop } from './gradient';

const STOPS: GradientStop[] = [
  { id: 'c', offset: 1, color: '#3366cc', opacity: 0.8 },
  { id: 'a', offset: 0, color: '#ff5e7a', opacity: 1 },
  { id: 'b', offset: 0.4, color: '#22c55e', opacity: 0.5 },
  { id: 'd', offset: 0.4, color: '#ffffff', opacity: 0.9 },
];

/** Straight-from-the-definition reference: per pixel, everything recomputed. */
function reference(
  width: number,
  height: number,
  line: { start: { x: number; y: number }; end: { x: number; y: number } },
  fg: string,
  bg: string,
  options: GradientOptions,
  selection: ReturnType<typeof createSelectionFromMask> | null,
  geometry: RasterLayerGeometry,
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const vx = line.end.x - line.start.x;
  const vy = line.end.y - line.start.y;
  const dist = Math.max(0.0001, Math.hypot(vx, vy));
  const dist2 = Math.max(0.0001, vx * vx + vy * vy);
  const axis = Math.atan2(vy, vx);
  const stops: GradientStop[] = options.colorMode === 'custom'
    ? STOPS
    : [
        { id: 'f', offset: 0, color: fg, opacity: options.colorMode === 'fg-transparent' ? 0 : 1 },
        { id: 'g', offset: 1, color: options.colorMode === 'fg-transparent' ? fg : bg, opacity: options.colorMode === 'fg-transparent' ? 0 : 1 },
      ];
  if (options.colorMode === 'fg-transparent') stops[0]!.opacity = 1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      const doc = sourceToDocumentPoint(geometry, { x: px, y: py });
      const sel = selectionValueAt(selection, doc.x, doc.y);
      const rx = px - line.start.x;
      const ry = py - line.start.y;
      let ratio: number;
      if (options.shape === 'radial') ratio = Math.hypot(rx, ry) / dist;
      else if (options.shape === 'conical') {
        let angle = Math.atan2(ry, rx) - axis;
        while (angle < 0) angle += Math.PI * 2;
        ratio = angle / (Math.PI * 2);
      } else {
        const lin = (rx * vx + ry * vy) / dist2;
        ratio = options.shape === 'reflected' ? Math.abs(lin) : lin;
      }
      if (options.reverse) ratio = 1 - ratio;
      const c = sampleGradientStops(stops, Math.min(1, Math.max(0, ratio)), options.blendSpace);
      let noise = 0;
      if (options.dither) {
        const hash = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
        noise = (hash - Math.floor(hash) - 0.5) / 256;
      }
      const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
      const o = (y * width + x) * 4;
      out[o] = byte(c.r + noise);
      out[o + 1] = byte(c.g + noise);
      out[o + 2] = byte(c.b + noise);
      out[o + 3] = byte(c.a * sel);
    }
  }
  return out;
}

describe('createGradientPixels parity with the per-pixel definition', () => {
  const W = 23;
  const H = 17;
  const mask = new Float32Array(40 * 40);
  for (let i = 0; i < mask.length; i += 1) mask[i] = ((i * 7) % 11) / 10;
  const selection = createSelectionFromMask(40, 40, mask);
  const geometry: RasterLayerGeometry = { offset: { x: 5, y: 4 }, rotation: 0.37, size: { w: W * 1.2, h: H * 0.9 }, sourceSize: { w: W, h: H } };
  const line = { start: { x: 3, y: 2 }, end: { x: 19, y: 13 } };

  for (const shape of ['linear', 'radial', 'conical', 'reflected'] as const) {
    for (const blendSpace of ['linear', 'perceptual'] as const) {
      for (const colorMode of ['fg-bg', 'fg-transparent', 'custom'] as const) {
        it(`${shape}/${blendSpace}/${colorMode} matches byte for byte`, () => {
          const options: GradientOptions = { shape, blendSpace, colorMode, reverse: shape === 'radial', dither: true, stops: STOPS };
          for (const sel of [null, selection]) {
            const expected = reference(W, H, line, '#aa3311', '#2244ee', options, sel, geometry);
            const actual = createGradientPixels(W, H, { x: 5, y: 4 }, line, '#aa3311', '#2244ee', options, sel, geometry);
            expect(Array.from(actual)).toEqual(Array.from(expected));
          }
        });
      }
    }
  }

  it('decodes colours once, not once per pixel', () => {
    const options: GradientOptions = { shape: 'linear', blendSpace: 'linear', colorMode: 'custom', reverse: false, dither: false, stops: STOPS };
    hexCalls.count = 0;
    createGradientPixels(64, 64, { x: 0, y: 0 }, line, '#000000', '#ffffff', options, null, 0.2);
    // fg + bg + 4 stops; the old loop parsed hex at least once per pixel (4096).
    expect(hexCalls.count).toBeLessThanOrEqual(8);
    expect(normalizeGradientStops(STOPS)).toHaveLength(4);
    expect(srgbToLinearChannel(0)).toBe(0);
  });
});
