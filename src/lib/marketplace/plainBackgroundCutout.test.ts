import { describe, expect, it } from 'vitest';
import { assessCutout, chooseMarketplaceCutout, estimateStudioSweepField, plainBackgroundCutout, studioGlassContour, studioSweepCutout } from './plainBackgroundCutout';

const kinds = ['portrait', 'white', 'colour', 'busy', 'empty', 'full'] as const;
function fixture(kind: typeof kinds[number]) {
  const width = 80, height = 80, data = new Uint8Array(width * height * 4), truth = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const subject = kind === 'full' || (kind !== 'empty' && (kind === 'portrait'
      ? (x - 40) ** 2 + (y - 24) ** 2 < 11 ** 2 || (x >= 25 && x < 55 && y >= 32 && y < 68)
      : x >= 22 && x < 58 && y >= 15 && y < 65));
    truth[i] = subject ? 255 : 0;
    const background = kind === 'busy' ? ((x + y) % 2 ? [40, 170, 80] : [170, 40, 150]) : kind === 'colour' ? [50, 180, 170] : [255, 255, 255];
    data.set([...(subject ? [160, 35, 25] : background), 255], i * 4);
  }
  return { width, height, data, truth };
}
function iou(a: Uint8Array, b: Uint8Array) {
  let intersection = 0, union = 0;
  for (let i = 0; i < a.length; i++) { if (a[i]! >= 128 && b[i]! >= 128) intersection++; if (a[i]! >= 128 || b[i]! >= 128) union++; }
  return union ? intersection / union : 1;
}
describe('cutout admission and plain backgrounds', () => {
  it.each(kinds)('measures the %s synthetic image', kind => {
    const input = fixture(kind), alpha = plainBackgroundCutout(input);
    const accepted = kind === 'portrait' || kind === 'white' || kind === 'colour';
    expect(alpha !== null).toBe(accepted);
    expect(assessCutout(input.truth, input.width, input.height).valid).toBe(kind !== 'empty' && kind !== 'full');
    if (alpha) {
      expect(iou(alpha, input.truth)).toBeGreaterThan(0.99);
      console.info(`plain-background ${kind}: IoU=${iou(alpha, input.truth).toFixed(4)}`);
    }
  });
  it('rejects a fragmented mask with plausible coverage, but keeps small disconnected specks', () => {
    const { truth, width, height } = fixture('white');
    const scatter = Uint8Array.from(truth, (_, i) => i % 3 === 0 ? 255 : 0);
    expect(assessCutout(scatter, width, height).valid).toBe(false);
    truth[0] = 255;
    expect(assessCutout(truth, width, height).valid).toBe(true);
  });
  it('rejects a connected but ragged busy-background mask while keeping a solid product body', () => {
    const source = fixture('busy');
    const ragged = new Uint8Array(6400);
    for (let y = 10; y < 70; y++) for (let x = 10; x < 70; x++) ragged[y * 80 + x] = (x + y) % 2 ? 255 : 0;
    expect(assessCutout(ragged, 80, 80).mainBodyShare).toBe(1);
    expect(assessCutout(ragged, 80, 80).valid).toBe(false);
    expect(chooseMarketplaceCutout(source, ragged)).toBeNull();
    expect(assessCutout(source.truth, 80, 80).valid).toBe(true);
  });
  it('admits a thin ring by its outer contour rather than counting its enclosed hole as raggedness', () => {
    const size = 160, alpha = new Uint8Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const radius = Math.hypot(x - 80, y - 80);
      if (radius >= 52 && radius <= 60) alpha[y * size + x] = 255;
    }
    expect(assessCutout(alpha, size, size).valid).toBe(true);
  });
  it('rejects tiny coverage and mismatched dimensions', () => {
    const alpha = new Uint8Array(6400); alpha[20] = 255;
    expect(assessCutout(alpha, 80, 80).valid).toBe(false);
    expect(assessCutout(fixture('white').truth, 80, 81).valid).toBe(false);
    expect(plainBackgroundCutout({ width: 80, height: 80, data: new Uint8Array(3) })).toBeNull();
  });
  it('prefers a valid portrait mask, falls back for invalid masks, and refuses a busy source', () => {
    const plain = fixture('white'), busy = fixture('busy');
    expect(chooseMarketplaceCutout(plain, plain.truth)).toEqual({ alpha: plain.truth, method: 'portrait' });
    for (const alpha of [null, new Uint8Array(6400), new Uint8Array(6400).fill(255), Uint8Array.from(plain.truth, (_, i) => i % 3 === 0 ? 255 : 0)]) {
      expect(chooseMarketplaceCutout(plain, alpha)?.method).toBe('plain-background');
      expect(chooseMarketplaceCutout(busy, alpha)).toBeNull();
    }
    expect(chooseMarketplaceCutout(busy, busy.truth)?.method).toBe('portrait');
  });
  it('rejects high edge variance even without a large outlier', () => {
    const input = fixture('colour');
    for (let x = 0; x < 80; x++) input.data[x * 4] = x % 2 ? 65 : 35;
    for (let x = 0; x < 80; x++) input.data[((79 * 80) + x) * 4] = x % 2 ? 65 : 35;
    expect(plainBackgroundCutout(input)).toBeNull();
  });
  it('adapts to small border noise, closes a pinhole, feathers one pixel and preserves source bytes', () => {
    const input = fixture('colour');
    for (let i = 0; i < 80; i++) input.data[i * 4] = 50 + i % 5;
    const hole = (40 * 80 + 40) * 4;
    input.data.set([50, 180, 170, 255], hole);
    const before = input.data.slice();
    const alpha = plainBackgroundCutout(input)!;
    expect(alpha[40 * 80 + 40]).toBe(255);
    expect(alpha[15 * 80 + 30]).toBeLessThan(255);
    expect(alpha[14 * 80 + 30]).toBeGreaterThan(0);
    expect(alpha[0]).toBe(0);
    expect(input.data).toEqual(before);
    input.data[3] = 0;
    expect(plainBackgroundCutout(input)).toBeNull();
    input.data[3] = 255;
    input.data[0] = 85;
    expect(plainBackgroundCutout(input)).toBeNull();
  });
  it('encloses a clear-glass bottle with cap and label on an uneven studio sweep without eating the glass walls', () => {
    const width = 200, height = 280, data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        // Uneven grey-white studio lighting gradient (246 at top-left down to 214 at bottom-right).
        const bgR = Math.round(244 - 24 * (y / height) - 6 * (x / width));
        const bgG = Math.round(245 - 24 * (y / height) - 6 * (x / width));
        const bgB = Math.round(250 - 22 * (y / height) - 6 * (x / width));
        let r = bgR, g = bgG, b = bgB;
        const inCap = y >= 24 && y < 56 && x >= 86 && x < 114;
        const inNeck = y >= 56 && y < 100 && x >= 88 && x < 112;
        const inBody = y >= 100 && y < 252 && x >= 60 && x < 140;
        const inLabel = y >= 145 && y < 205 && x >= 62 && x < 138;
        if (inCap || inLabel) {
          r = 185; g = 28; b = 32;
        } else if (inNeck) {
          const rim = x <= 90 || x >= 109;
          r = rim ? bgR - 18 : bgR - 3; g = rim ? bgG - 18 : bgG - 3; b = rim ? bgB - 16 : bgB - 2;
        } else if (inBody) {
          const rim = x <= 63 || x >= 136 || y >= 246;
          r = rim ? bgR - 16 : bgR - 2; g = rim ? bgG - 16 : bgG - 2; b = rim ? bgB - 15 : bgB - 2;
        }
        data.set([r, g, b, 255], (y * width + x) * 4);
      }
    }
    const alpha = plainBackgroundCutout({ width, height, data });
    expect(alpha).not.toBeNull();
    // Cap, clear neck, clear glass shoulder, label and glass base are all retained in one bottle matte.
    expect(alpha![35 * width + 100]).toBe(255);
    expect(alpha![120 * width + 100]).toBe(255);
    expect(alpha![175 * width + 100]).toBe(255);
    expect(alpha![235 * width + 100]).toBe(255);
    expect(alpha![5 * width + 5]).toBe(0);

    // A partial portrait mask that only selected a graphic inside the label falls back to the full container.
    const labelOnly = new Uint8Array(width * height);
    for (let y = 152; y < 198; y++) for (let x = 72; x < 128; x++) labelOnly[y * width + x] = 255;
    const chosen = chooseMarketplaceCutout({ width, height, data }, labelOnly);
    expect(chosen?.method).toBe('plain-background');
    expect(chosen?.alpha[40 * width + 100]).toBe(255);
  });

  it.each(['dark', 'coloured'] as const)('finds one product on a smooth %s sweep but refuses a second product', kind => {
    const makeSweep = (split: boolean) => {
      const width = 200, height = 260, data = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) {
        const t = y / height;
        const bg = kind === 'coloured'
          ? [Math.round(228 - 34 * t), Math.round(168 - 32 * t), Math.round(152 - 30 * t)]
          : [Math.round(48 - 34 * t), Math.round(48 - 34 * t), Math.round(54 - 36 * t)];
        for (let x = 0; x < width; x++) {
          const inProduct = y >= 55 && y < 205 && (split
            ? (x >= 28 && x < 82) || (x >= 118 && x < 172)
            : x >= 58 && x < 142);
          data.set([...(inProduct ? [225, 215, 200] : bg), 255], (y * width + x) * 4);
        }
      }
      return { width, height, data };
    };
    const source = makeSweep(false);
    const single = studioSweepCutout(source);
    expect(single?.alpha[130 * 200 + 100]).toBe(255);
    expect(single?.alpha[10 * 200 + 10]).toBe(0);
    const split = makeSweep(true);
    expect(estimateStudioSweepField(split)).not.toBeNull();
    expect(studioSweepCutout(split)).toBeNull();
  });

  function narrowSweep(width: number, height: number) {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      const bg = Math.round(244 - 28 * y / height);
      for (let x = 0; x < width; x++) {
        const inBottle = x >= width * 0.31 && x < width * 0.69 && y >= height * 0.1 && y < height * 0.9;
        data.set(inBottle ? [62, 44, 36, 255] : [bg, bg, bg + 4, 255], (y * width + x) * 4);
      }
    }
    return { width, height, data };
  }

  it('admits portrait studio-sweep previews at the short-edge minimum and refuses undersized frames', () => {
    expect(studioSweepCutout(narrowSweep(150, 240))?.alpha[120 * 150 + 75]).toBe(255);
    expect(estimateStudioSweepField(narrowSweep(96, 240))).not.toBeNull();
    expect(estimateStudioSweepField(narrowSweep(95, 240))).toBeNull();
    expect(estimateStudioSweepField(narrowSweep(96, 159))).toBeNull();
  });

  it('fits lighting with a few perimeter outliers but refuses a bar crossing the frame', () => {
    const source = narrowSweep(150, 240);
    for (let x = 0; x < 15; x++) source.data.set([60, 85, 110, 255], x * 4);
    expect(estimateStudioSweepField(source)).not.toBeNull();
    source.data.set([60, 85, 110, 255], 15 * 4);
    expect(estimateStudioSweepField(source)).toBeNull();
  });

  it('keeps the proportional shadow flood away from a dark sweep product', () => {
    const withNeutralProduct = (topLevel: number) => {
      const { width, height, data } = narrowSweep(150, 240);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const background = Math.round(topLevel - 35 * y / height);
        const product = x >= 48 && x < 102 && y >= 36 && y < 202;
        const value = product ? Math.round(background * 0.63) : background;
        data.set([value, value, value, 255], (y * width + x) * 4);
      }
      return { width, height, data };
    };
    const dark = withNeutralProduct(95), light = withNeutralProduct(101);
    const centre = 120 * dark.width + 75;
    const darkSweep = estimateStudioSweepField(dark)!;
    const lightSweep = estimateStudioSweepField(light)!;
    expect(darkSweep.borderRgb[0]).toBeLessThan(80);
    expect(darkSweep.sweepShadow[centre]).toBe(0);
    expect(studioSweepCutout(dark, darkSweep)?.alpha[centre]).toBe(255);
    expect(lightSweep.borderRgb[0]).toBeGreaterThanOrEqual(80);
    expect(lightSweep.sweepShadow[centre]).toBe(1);
  });

  function glassSweep(clear: (x: number, row: number) => boolean) {
    const width = 150, height = 240, data = new Uint8Array(width * height * 4), seed = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const row = y - 26;
      const halfWidth = row < 42 ? 17 : 35;
      const inside = row >= 0 && row < 180 && x >= 75 - halfWidth && x < 75 + halfWidth;
      const bg = Math.round(240 - 26 * y / height);
      const value = inside ? bg - (clear(x, row) ? 5 : 42) : bg;
      data.set([value, value, value, 255], (y * width + x) * 4);
      seed[y * width + x] = inside ? 255 : 0;
    }
    const source = { width, height, data };
    const sweep = estimateStudioSweepField(source)!;
    return { source, matte: { alpha: seed, unfeathered: seed, sweep } };
  }

  it('recognizes glass with thumbnail ringing up to the sweep noise limit', () => {
    const { source, matte } = glassSweep(() => true);
    const withNoise = (noiseSigma: number) => ({ ...matte, sweep: { ...matte.sweep, noiseSigma } });
    expect(studioGlassContour(source, withNoise(4.5))?.alpha[130 * 150 + 75]).toBe(255);
    expect(studioGlassContour(source, withNoise(4.51))).toBeNull();
  });

  it('recognizes glass showing beside a wide label while refusing a nearly opaque body', () => {
    const visibleSides = (x: number, innerLeft: number) => x < innerLeft || x >= 150 - innerLeft;
    const clean = glassSweep(x => visibleSides(x, 52));
    const opaque = glassSweep(x => visibleSides(x, 49));
    expect(studioGlassContour(clean.source, clean.matte)).not.toBeNull();
    expect(studioGlassContour(opaque.source, opaque.matte)).toBeNull();
  });

  it('counts transmission at the shoulder but still requires enough clear glass', () => {
    const clean = glassSweep((_x, row) => row >= 54 && row < 84);
    const opaque = glassSweep((_x, row) => row >= 54 && row < 78);
    expect(studioGlassContour(clean.source, clean.matte)).not.toBeNull();
    expect(studioGlassContour(opaque.source, opaque.matte)).toBeNull();
  });
});
