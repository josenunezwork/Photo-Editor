import { describe, expect, it } from 'vitest';
import { assessCutout, chooseMarketplaceCutout, plainBackgroundCutout } from './plainBackgroundCutout';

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
});
