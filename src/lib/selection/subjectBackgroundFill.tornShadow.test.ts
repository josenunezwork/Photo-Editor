import { expect, it } from 'vitest';
import { localMethodWorkingSource, resampleAlphaArea } from '@/lib/automation/generalImage/methodLocalSubject';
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

it('gives a reduced draft and the full-size picture one answer about the same shadow', () => {
  const size = 960, subjectAlpha = new Uint8Array(size * size);
  // Grain one pixel wide tears the shade in the photo's own pixels and is gone from the draft's; blocks tear both.
  for (const [grain, torn] of [[1, false], [12, true]] as const) {
    const rgba = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, across = x >= 200 && x < 760, box = across && y >= 180 && y < 720;
      if (box) subjectAlpha[i] = 255;
      const shade = across && y >= 720 ? Math.round(70 * Math.max(0, 1 - (y - 720) / 90)) : 0, v = 246 - shade;
      const bounced = shade > 0 && (Math.floor(x / grain) + Math.floor(y / grain)) % 2 === 0;
      rgba.set(box ? [150, 100, 30, 255] : bounced ? [v + 24, v, v - 48, 255] : [v, v, v, 255], i * 4);
    }
    const working = localMethodWorkingSource({ width: size, height: size, rgba }), sweep = estimateStudioSweepField(working);
    const draft = { width: working.width, height: working.height, rgba: working.data, subjectAlpha: resampleAlphaArea(subjectAlpha, size, size, working.width, working.height) };
    const answers = ([[draft, 480], [{ width: size, height: size, rgba, subjectAlpha }, 960]] as const).map(([source, edge]) =>
      !!frameSubjectOnBackground({ ...source, sweep, targetSize: { width: edge, height: edge }, targetFill: 0.6, shadow: 'keep', filterStudioShadowStrokes: true }, false).shadowLeftOut);
    expect(answers, `grain ${grain}`).toEqual([torn, torn]);
  }
});

it('leaves no light seam where a shadow is too dark or too tinted at the contact to read as shade', () => {
  const size = 320, rgba = new Uint8Array(size * size * 4), subjectAlpha = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, across = x >= 80 && x < 240, depth = y - 240;
    if (across && y >= 60 && depth < 0) subjectAlpha[i] = 255;
    const v = across && depth >= 0 ? Math.round(246 - 70 * Math.max(0, 1 - depth / 40)) : 246;
    // In the middle of the foot, four rows of light that came through a yellow bottle, as dark as the shade beside them.
    rgba.set(subjectAlpha[i] ? [40, 40, 45, 255] : x >= 140 && x < 180 && depth >= 0 && depth < 4 ? [170, 160, 70, 255] : [v, v, v, 255], i * 4);
  }
  const sweep = estimateStudioSweepField({ width: size, height: size, data: rgba });
  const frame = frameSubjectOnBackground({ width: size, height: size, rgba, subjectAlpha, sweep, targetSize: { width: size, height: size },
    targetFill: 180 / 320, shadow: 'keep', filterStudioShadowStrokes: true });
  // Down from the product's foot, past its own soft edge, the shade only gets lighter.
  const below = Array.from({ length: 10 }, (_, k) => frame.rgba[((251 + k) * size + 160) * 4]!);
  expect(frame.shadowLeftOut).toBeUndefined();
  expect(below[0]).toBeLessThan(235);
  for (let k = 1; k < below.length; k++) expect(below[k]!).toBeGreaterThanOrEqual(below[k - 1]! - 2);
});

it('lets a faint shadow saved in blocks run out evenly, and leaves a crisp one its hard edge', () => {
  const size = 320, rgba = new Uint8Array(size * size * 4), subjectAlpha = new Uint8Array(size * size);
  const frame = (shade: (x: number, depth: number) => number) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, on = x >= 80 && x < 240 && y >= 60 && y < 240, v = Math.round(246 - (y >= 240 ? shade(x, y - 240) : 0));
      subjectAlpha[i] = on ? 255 : 0;
      rgba.set(on ? [40, 40, 45, 255] : [v, v, v, 255], i * 4);
    }
    const sweep = estimateStudioSweepField({ width: size, height: size, data: rgba });
    const { rgba: out, shadowLeftOut } = frameSubjectOnBackground({ width: size, height: size, rgba, subjectAlpha, sweep, targetSize: { width: 640, height: 640 },
      targetFill: 360 / 640, shadow: 'keep', filterStudioShadowStrokes: true });
    expect(shadowLeftOut).toBeUndefined();
    const at = (x: number, y: number) => out[(y * 640 + x) * 4]!;
    let across = 0, down = 0;
    for (let y = 503; y < 530; y++) for (let x = 200; x < 440; x++) {
      across = Math.max(across, Math.abs(at(x, y) - at(x + 1, y)));
      down = Math.max(down, Math.abs(at(x, y) - at(x, y + 1)));
    }
    return { across, down };
  };
  // Saved in squares of eight pixels, each a few levels off the next: left as they are, the steps are 7 levels high.
  const blocks = frame((x, depth) => x < 80 || x >= 240 ? 0 : Math.max(0, ([12, 9, 6, 3][depth >> 3] ?? 0) + ((x >> 3) + (depth >> 3)) % 2 * 3 - 1));
  expect(Math.max(blocks.across, blocks.down)).toBeLessThanOrEqual(4);
  expect(frame((x, depth) => x < 80 || x >= 240 || depth >= 5 ? 0 : 70).down).toBeGreaterThan(20);
});
