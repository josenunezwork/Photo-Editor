import { expect, it } from 'vitest';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { frameSubjectOnBackground } from './subjectBackgroundFill';

it('leaves a torn kept shadow out whole, keeps a whole one, and still reports lettering in one it leaves out', () => {
  const width = 320, height = 320;
  const render = (tint: boolean, lettering: boolean) => {
    const rgba = new Uint8Array(width * height * 4), subjectAlpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x, p = i * 4;
      if (x >= 60 && x < 260 && y >= 60 && y < 250) {
        rgba.set([150, 100, 30, 255], p);
        subjectAlpha[i] = 255;
        continue;
      }
      const shade = y >= 250 && x >= 60 && x < 260 ? Math.round(70 * Math.max(0, 1 - (y - 250) / 30)) : 0;
      // Light bounced off the product colours the shade in blocks: as dark as the rest, but not neutral.
      const bounced = tint && shade > 0 && ((x >> 3) + (y >> 2)) % 2 === 0;
      rgba.set(bounced ? [246 - shade + 24, 246 - shade, 246 - shade - 48, 255] : [246 - shade, 246 - shade, 246 - shade, 255], p);
    }
    // Eight upright strokes in a row: a line of lettering printed under the product.
    if (lettering) for (let k = 0; k < 8; k++) for (let y = 256; y < 270; y++) for (let x = 0; x < 3; x++) {
      rgba.set([60, 60, 60, 255], (y * width + 112 + k * 12 + x) * 4);
    }
    const sweep = estimateStudioSweepField({ width, height, data: rgba });
    expect(sweep).not.toBeNull();
    return frameSubjectOnBackground({ width, height, rgba, subjectAlpha, sweep, targetSize: { width, height },
      targetFill: 0.62, shadow: 'keep', filterStudioShadowStrokes: true });
  };
  const drawn = (frame: ReturnType<typeof render>) => frame.shadowFootprint.reduce((sum, on) => sum + on, 0);
  const whole = render(false, false), torn = render(true, false), lettered = render(false, true);
  expect(whole.shadowLeftOut).toBeUndefined();
  expect(drawn(whole)).toBeGreaterThan(1000);
  expect(torn.shadowLeftOut).toBe(true);
  expect(drawn(torn)).toBe(0);
  expect(torn.shadowStrokeDetected).toBeUndefined();
  expect(lettered.shadowLeftOut).toBe(true);
  expect(lettered.shadowStrokeDetected).toBe(true);
});
