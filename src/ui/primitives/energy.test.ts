import { describe, expect, it } from 'vitest';

import { energyIsLit, energyView } from './energy';
import {
  ENERGY_MIN_CONTRAST,
  energyContrast,
  energyLuminance,
  energySample,
  energyTints,
} from './energyTints';
import { energyOutline, energySampleBase64Rgba } from '@/ui/automation/agentRun/creative/partner/askEnergyPixels';
import { energyArc, energyEdgeStyle } from './energyEdge';

const fill = (count: number, rgba: readonly [number, number, number, number]) => Uint8Array.from({ length: count * 4 }, (_, i) => rgba[i % 4]!);
const luminanceOf = (css: string) => { const [r, g, b] = css.match(/\d+/g)!.map(Number); return energyLuminance(r!, g!, b!); };

describe('energy state', () => {
  it('lights nothing at rest or when drained, and more as the phase advances', () => {
    expect(energyIsLit(energyView('rest'))).toBe(false);
    expect(energyIsLit(energyView('drained'))).toBe(false);
    expect(energyView('drained', 0.5)).toEqual({ state: 'drained', level: 0, progress: null });
    const levels = (['listening', 'reading', 'planning', 'working', 'proving'] as const).map(state => energyView(state).level);
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
    expect(new Set(levels).size).toBe(levels.length);
    expect(energyView('proving').level).toBe(1);
  });

  it('keeps known and unknown progress apart: zero, NaN and null are unknown, a fraction is clamped', () => {
    expect(energyView('keeping').progress).toBeNull();
    expect(energyView('keeping', 0).progress).toBeNull();
    expect(energyView('keeping', Number.NaN).progress).toBeNull();
    expect(energyView('keeping', 0.4).progress).toBe(0.4);
    expect(energyView('keeping', 3).progress).toBe(1);
    // Unknown: the arc is the phase and never a full turn. Known: the arc is the measured fraction itself.
    expect(energyArc(energyView('reading'))).toBeLessThan(energyArc(energyView('proving')));
    expect(energyArc(energyView('proving'))).toBeLessThan(0.5);
    expect(energyArc(energyView('keeping', 0.4))).toBe(0.4);
    expect(energyEdgeStyle(energyView('keeping', 0.4), null)).toEqual({ '--energy-level': '1', '--energy-arc': '0.4' });
  });
});

describe('energy tones from the photo', () => {
  it('takes the dominant hue by chroma, not by area, and a second hue that is clearly different', () => {
    const rgba = Uint8Array.from([...fill(90, [128, 128, 128, 255]), ...fill(30, [20, 60, 230, 255]), ...fill(12, [240, 40, 40, 255])]);
    const sample = energySample(rgba);
    expect(sample.hueA).toBeGreaterThan(210);
    expect(sample.hueA).toBeLessThan(250);
    expect(sample.hueB! < 30 || sample.hueB! > 330).toBe(true);
  });

  it('ignores transparent samples and falls back to the theme for grey or empty photos, always with a neutral line', () => {
    expect(energyTints(fill(40, [255, 0, 0, 0]))).toBeNull();
    const grey = energyTints(fill(40, [200, 200, 200, 255]))!;
    expect(grey).toMatchObject({ source: 'accent', a: '', b: '', key: 'rgb(0 0 0 / 0.8)' });
    expect(energyTints(fill(40, [20, 20, 20, 255]))!.key).toBe('rgb(255 255 255 / 0.85)');
    // An absent tone leaves the theme's own `--energy-a`; the neutral line is still set.
    expect(energyEdgeStyle(energyView('working'), grey)).toEqual({ '--energy-level': '0.75', '--energy-arc': String(0.12 + 0.33 * 0.75), '--energy-key': 'rgb(0 0 0 / 0.8)' });
  });

  it('clears 3:1 against the backdrop with tone alone, or adds the neutral line when tone cannot', () => {
    const teal = fill(60, [10, 110, 120, 255]);
    const onSurround = energyTints(teal, { backdrop: 0.03 })!;
    expect(onSurround.source).toBe('photo');
    expect(onSurround.key).toBe('transparent');
    expect(energyContrast(luminanceOf(onSurround.a), 0.03)).toBeGreaterThanOrEqual(ENERGY_MIN_CONTRAST);
    expect(energyContrast(luminanceOf(onSurround.b), 0.03)).toBeGreaterThanOrEqual(ENERGY_MIN_CONTRAST);
    expect(onSurround.contrast).toBeCloseTo(energyContrast(luminanceOf(onSurround.a), 0.03), 5);
    // A mid-grey backdrop defeats every luminous step of the hue, so the line is not optional there.
    const onMid = energyTints(teal, { backdrop: 0.36 })!;
    expect(energyContrast(luminanceOf(onMid.a), 0.36)).toBeLessThan(ENERGY_MIN_CONTRAST);
    expect(onMid.key).toBe('rgb(0 0 0 / 0.8)');
    // Without a stated backdrop the samples' own luminance is used, darkened by the track the light rides on.
    const bright = fill(60, [250, 235, 120, 255]);
    const onItself = energyTints(bright)!, onTrack = energyTints(bright, { veil: 0.4 })!;
    expect(luminanceOf(onItself.a)).toBeLessThan(energyLuminance(250, 235, 120));
    expect(energyContrast(luminanceOf(onItself.a), energyLuminance(250, 235, 120))).toBeGreaterThanOrEqual(ENERGY_MIN_CONTRAST);
    expect(luminanceOf(onTrack.a)).toBeGreaterThan(0.4);
  });
});

describe('sampling base64 RGBA without decoding it all', () => {
  it('reads the same pixels a full decode would, inside the rectangle only', () => {
    const width = 7, height = 5;
    const bytes = Uint8Array.from({ length: width * height * 4 }, (_, i) => (i * 37 + 11) % 256);
    const rgbaBase64 = btoa(String.fromCharCode(...bytes));
    const all = energySampleBase64Rgba({ width, height, rgbaBase64 }, null, 5);
    expect(all).toHaveLength(5 * 5 * 4);
    for (let row = 0; row < 5; row += 1) for (let column = 0; column < 5; column += 1) {
      const x = Math.floor((column + 0.5) * width / 5), y = Math.floor((row + 0.5) * height / 5);
      expect([...all.subarray((row * 5 + column) * 4, (row * 5 + column) * 4 + 4)]).toEqual([...bytes.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)]);
    }
    const corner = energySampleBase64Rgba({ width, height, rgbaBase64 }, { x: 6, y: 4, width: 1, height: 1 }, 2);
    expect([...corner.subarray(0, 4)]).toEqual([...bytes.subarray((4 * width + 6) * 4)]);
  });

  it('yields no samples for an empty image, a rectangle outside it, or unreadable input', () => {
    expect(energySampleBase64Rgba({ width: 0, height: 0, rgbaBase64: '' })).toHaveLength(0);
    expect(energySampleBase64Rgba({ width: 2, height: 2, rgbaBase64: btoa('x'.repeat(16)) }, { x: 5, y: 5, width: 2, height: 2 })).toHaveLength(0);
    expect(energySampleBase64Rgba({ width: 2, height: 2, rgbaBase64: '!!!!not base64!!' })).toHaveLength(0);
    expect(energyTints(energySampleBase64Rgba({ width: 2, height: 2, rgbaBase64: '' }))).toBeNull();
  });
});

describe('a marked shape\'s outline', () => {
  const mask = (width: number, height: number, inside: (x: number, y: number) => boolean) =>
    Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 && inside((i >> 2) % width, Math.floor((i >> 2) / width)) ? 255 : 0);

  it('draws white just inside the edge, near-black just outside it, and nothing anywhere else', () => {
    const outline = energyOutline(mask(12, 12, (x, y) => x >= 3 && x <= 8 && y >= 3 && y <= 8), 12, 12)!;
    const cell = (x: number, y: number) => [...outline.data.subarray((y * 12 + x) * 4, (y * 12 + x) * 4 + 4)];
    expect([outline.width, outline.height]).toEqual([12, 12]);
    expect(cell(3, 5)).toEqual([255, 255, 255, 255]);
    expect(cell(4, 5)).toEqual([255, 255, 255, 255]);
    expect(cell(2, 5)).toEqual([17, 17, 17, 255]);
    expect(cell(5, 5)[3]).toBe(0);
    expect(cell(0, 0)[3]).toBe(0);
    expect(cell(1, 5)[3]).toBe(0);
  });

  it('works on a reduced grid for a large mask and refuses an empty or malformed one', () => {
    const big = energyOutline(mask(2000, 1000, (x, y) => (x - 1000) ** 2 + (y - 500) ** 2 < 300 ** 2), 2000, 1000)!;
    expect([big.width, big.height]).toEqual([640, 320]);
    expect(big.data.some((value, index) => index % 4 === 3 && value === 255)).toBe(true);
    expect(energyOutline(mask(8, 8, () => false), 8, 8)).toBeNull();
    expect(energyOutline(new Uint8Array(4), 8, 8)).toBeNull();
    expect(energyOutline(new Uint8Array(0), 0, 0)).toBeNull();
  });
});
