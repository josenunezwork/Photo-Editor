import { describe, expect, it } from 'vitest';
import jpeg from 'jpeg-js';
import { GEMINI_2K_CANVASES, selectGeminiFullFramePlan } from './geminiImageService';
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
      const fixed = selectGeminiFullFramePlan(width, height, null, 'Recolor the panel.', '2K', 'off');
      expect(fixed?.canvas).toMatchObject({ ratio, width: cw, height: ch });
      const auto = selectGeminiFullFramePlan(width, height, null, 'Recolor the panel.', 'auto', 'off');
      expect(auto?.imageSize).toBe('2K');
      expect(auto?.canvas).toMatchObject({ ratio, width: cw, height: ch });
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

  it('decodes every 2K canvas size', async () => {
    for (const [cw, ch] of [[2048, 2048], [2400, 1792], [1536, 2752]] as const) {
      const data = Buffer.alloc(cw * ch * 4, 128);
      const encoded = jpeg.encode({ data, width: cw, height: ch }, 50).data;
      const pixels = await decodeGeminiJpeg(new Uint8Array(encoded), cw, ch, new AbortController().signal, '2K');
      expect(pixels.length).toBe(cw * ch * 4);
    }
  }, 30_000);
});
