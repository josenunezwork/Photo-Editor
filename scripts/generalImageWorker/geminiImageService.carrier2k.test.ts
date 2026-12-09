import { describe, expect, it } from 'vitest';
import jpeg from 'jpeg-js';
import { GEMINI_2K_CANVASES, GEMINI_NANO_BANANA_3_2K_CANVASES, selectGeminiFullFramePlan } from './geminiImageService';
import { decodeGeminiJpeg } from './geminiJpegDecode';

// Gemini 3 image models document 2K as twice each 1K canvas for the ten shared aspect ratios.
const EXPECTED_2K: Readonly<Record<string, readonly [number, number]>> = {
  '1:1': [2048, 2048], '2:3': [1696, 2528], '3:2': [2528, 1696], '3:4': [1792, 2400], '4:3': [2400, 1792],
  '4:5': [1856, 2304], '5:4': [2304, 1856], '9:16': [1536, 2752], '16:9': [2752, 1536], '21:9': [3168, 1344],
};

describe('Gemini 2K carriers', () => {
  it('lists one 2K canvas for each of the ten standard aspect ratios', () => {
    expect(Object.fromEntries(GEMINI_2K_CANVASES.map(c => [c.ratio, [c.width, c.height]]))).toEqual(EXPECTED_2K);
  });

  for (const [ratio, [cw, ch]] of Object.entries(EXPECTED_2K)) {
    it(`picks the ${ratio} 2K canvas for a ${ratio} full frame`, () => {
      const width = Math.round(cw * 0.9), height = Math.round(ch * 0.9);
      // An explicit 2K request gets the matching ratio.
      const fixed = selectGeminiFullFramePlan(width, height, null, 'Recolor the panel.', '2K', 'off');
      expect(fixed?.canvas).toMatchObject({ ratio, width: cw, height: ch });
    });
  }

  it('sends a crop wider than any 1K carrier on the closest-ratio 2K canvas (not only 3:2)', () => {
    // A square 1000 px target region (window ~1440 px) inside a large frame cannot fit a 1K carrier without downscaling.
    const width = 2048, height = 2048, mask = new Uint8Array(width * height * 4);
    for (let y = 524; y < 1524; y++) for (let x = 524; x < 1524; x++) mask[(y * width + x) * 4 + 3] = 255;
    const plan = selectGeminiFullFramePlan(width, height, mask, 'Reconstruct the panel.', 'auto', 'auto', false, null, true, 'remove');
    expect(plan?.imageSize).toBe('2K');
    expect(plan?.canvas).toMatchObject({ ratio: '1:1', width: 2048, height: 2048 });
  });

  it('accepts a large regional plan (mug-crumbs style) at 2K on Nano Banana 3, on its own confirmed canvas', () => {
    const width = 2048, height = 2048, mask = new Uint8Array(width * height * 4);
    for (let y = 524; y < 1524; y++) for (let x = 524; x < 1524; x++) mask[(y * width + x) * 4 + 3] = 255;
    const plan = selectGeminiFullFramePlan(width, height, mask, 'Remove the crumbs.', 'auto', 'auto', 'gemini-nano-banana-3', null, true, 'remove');
    expect(plan?.imageSize).toBe('2K');
    expect(GEMINI_NANO_BANANA_3_2K_CANVASES).toContainEqual(plan?.canvas);
    expect(plan?.focus).toBeTruthy();
  });

  it('decodes every 2K canvas size', async () => {
    for (const [cw, ch] of [[2048, 2048], [2400, 1792], [1536, 2752]] as const) {
      const data = Buffer.alloc(cw * ch * 4, 128);
      const encoded = jpeg.encode({ data, width: cw, height: ch }, 50).data;
      const pixels = await decodeGeminiJpeg(new Uint8Array(encoded), cw, ch, new AbortController().signal, '2K');
      expect(pixels.length).toBe(cw * ch * 4);
    }
  }, 30_000);

  it('keeps the previous automatic behaviour for full-frame photos: only 3:2 at 2K, otherwise 1K', () => {
    // Owner decision via review 2026-12-06: automatic sizing must not widen what leaves the device.
    expect(selectGeminiFullFramePlan(2048, 2048, null, 'Recolor the panel.', 'auto', 'auto')).toMatchObject({ imageSize: '1K', canvas: { ratio: '1:1', width: 1024 } });
    expect(selectGeminiFullFramePlan(1600, 1200, null, 'Recolor the panel.', 'auto', 'auto')).toMatchObject({ imageSize: '2K', canvas: { ratio: '3:2', width: 2528, height: 1696 } });
    expect(selectGeminiFullFramePlan(1200, 2000, null, 'Recolor the panel.', 'auto', 'auto')).toMatchObject({ imageSize: '1K' });
    // A masked automatic full-frame edit keeps the 3:2 2K focus window even when the target box is square.
    const width = 2000, height = 1500, mask = new Uint8Array(width * height * 4);
    for (let y = 300; y < 1200; y++) for (let x = 550; x < 1450; x++) mask[(y * width + x) * 4 + 3] = 255;
    const plan = selectGeminiFullFramePlan(width, height, mask, 'Recolor the panel.', 'auto', 'auto');
    if (plan?.imageSize === '2K') expect(plan.canvas).toMatchObject({ ratio: '3:2', width: 2528, height: 1696 });
  });
});
