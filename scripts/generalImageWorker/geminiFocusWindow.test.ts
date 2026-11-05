import { describe, expect, it } from 'vitest';
import { createGeminiFrameMapping, cropGeminiFocusWindow, geminiFocusWindowMeasurements, geminiPasteWeights, mapGeminiFullFrame, pasteGeminiFocusWindow, planGeminiFocusWindow, prepareGeminiFullFrame, type GeminiFocusWindow } from './geminiFrameMapping';

function boxMask(width: number, height: number, x0: number, y0: number, x1: number, y1: number, alpha = 255): Uint8Array {
  const mask = new Uint8Array(width * height * 4);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) mask[(y * width + x) * 4 + 3] = alpha;
  return mask;
}
const contains = (window: GeminiFocusWindow, x0: number, y0: number, x1: number, y1: number) => window.x <= x0 && window.y <= y0 && window.x + window.width >= x1 && window.y + window.height >= y1;

describe('Gemini focus window planning', () => {
  it('keeps the full frame for no mask, an empty mask, a large box or a long thin box', () => {
    expect(planGeminiFocusWindow(null, 1000, 800, 1024, 1024)).toBeNull();
    expect(planGeminiFocusWindow(new Uint8Array(1000 * 800 * 4), 1000, 800, 1024, 1024)).toBeNull();
    // 500 x 400 is exactly a quarter of the frame.
    expect(planGeminiFocusWindow(boxMask(1000, 800, 100, 100, 600, 500), 1000, 800, 1024, 1024)).toBeNull();
    // A compact box over a quarter of the frame whose long side is still under half the frame's.
    expect(planGeminiFocusWindow(boxMask(1000, 800, 100, 100, 599, 520), 1000, 800, 1024, 1024)).toBeNull();
    expect(planGeminiFocusWindow(boxMask(1000, 800, 100, 100, 599, 500), 1000, 800, 1024, 1024)).not.toBeNull();
    // Small area, but the long side is half the frame's long side.
    expect(planGeminiFocusWindow(boxMask(1000, 800, 100, 100, 600, 104), 1000, 800, 1024, 1024)).toBeNull();
    expect(planGeminiFocusWindow(boxMask(1000, 800, 100, 100, 599, 104), 1000, 800, 1024, 1024)).not.toBeNull();
  });
  it('adds the minimum 64-pixel margin and snaps a square carrier about the box centre', () => {
    const window = planGeminiFocusWindow(boxMask(1000, 800, 400, 300, 420, 310), 1000, 800, 1024, 1024)!;
    expect({ x: window.x, y: window.y, width: window.width, height: window.height }).toEqual({ x: 336, y: 231, width: 148, height: 148 });
    expect(window.mapping).toEqual(createGeminiFrameMapping(148, 148, 1024, 1024));
  });
  it('uses three quarters of the long side as margin and clamps at the frame edge', () => {
    const window = planGeminiFocusWindow(boxMask(1000, 800, 100, 100, 300, 200), 1000, 800, 1024, 1024)!;
    expect({ x: window.x, y: window.y, width: window.width, height: window.height }).toEqual({ x: 0, y: 0, width: 450, height: 450 });
    const corner = planGeminiFocusWindow(boxMask(1000, 800, 960, 770, 990, 790), 1000, 800, 1024, 1024)!;
    expect(corner.x + corner.width).toBe(1000);
    expect(corner.y + corner.height).toBe(800);
    expect(contains(corner, 960 - 64, 770 - 64, 1000, 800)).toBe(true);
  });
  it('matches a non-square carrier aspect ratio', () => {
    const window = planGeminiFocusWindow(boxMask(1920, 1080, 900, 500, 960, 540), 1920, 1080, 1376, 768)!;
    expect(Math.abs(window.width / window.height - 1376 / 768)).toBeLessThan(0.01);
    expect(contains(window, 900 - 64, 500 - 64, 960 + 64, 540 + 64)).toBe(true);
  });
  it('always contains the box plus its clamped margin inside the frame', () => {
    let seed = 11;
    const random = (limit: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % limit;
    for (let trial = 0; trial < 200; trial++) {
      const width = 300 + random(1400), height = Math.round(width * (0.85 + random(30) / 100));
      const boxWidth = 1 + random(Math.floor(width / 3)), boxHeight = 1 + random(Math.floor(height / 3));
      const x0 = random(width - boxWidth + 1), y0 = random(height - boxHeight + 1);
      const window = planGeminiFocusWindow(boxMask(width, height, x0, y0, x0 + boxWidth, y0 + boxHeight), width, height, 1024, 1024);
      const qualifies = boxWidth * boxHeight < 0.25 * width * height && Math.max(boxWidth, boxHeight) * 2 < Math.max(width, height);
      expect(window !== null || !qualifies).toBe(true);
      if (!window) continue;
      expect(qualifies).toBe(true);
      const margin = Math.max(64, Math.ceil(0.75 * Math.max(boxWidth, boxHeight)));
      expect(window.x >= 0 && window.y >= 0 && window.x + window.width <= width && window.y + window.height <= height).toBe(true);
      expect(contains(window, Math.max(0, x0 - margin), Math.max(0, y0 - margin), Math.min(width, x0 + boxWidth + margin), Math.min(height, y0 + boxHeight + margin))).toBe(true);
      expect(window.width < width || window.height < height).toBe(true);
    }
  });
});

describe('Gemini focus window transport', () => {
  const width = 400, height = 300;
  const source = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) source.set([40 + Math.round(x / 3), 60 + Math.round(y / 2), 90 + Math.round((x + y) / 6), x % 13 === 0 ? 0 : 128 + (y % 7)], (y * width + x) * 4);
  const mask = boxMask(width, height, 180, 140, 220, 143, 200);
  const window = planGeminiFocusWindow(mask, width, height, 1024, 1024)!;

  it('round-trips the window through its carrier within one JPEG-free resampling step', () => {
    const crop = cropGeminiFocusWindow(source, window);
    for (let row = 0; row < window.height; row++) expect(Buffer.from(crop.subarray(row * window.width * 4, (row + 1) * window.width * 4)).equals(Buffer.from(source.subarray(((row + window.y) * width + window.x) * 4, ((row + window.y) * width + window.x + window.width) * 4)))).toBe(true);
    const opaque = crop.map((value, index) => index % 4 === 3 ? 255 : value);
    const back = mapGeminiFullFrame(prepareGeminiFullFrame(opaque, window.mapping), window.mapping);
    let worst = 0;
    for (let index = 0; index < back.length; index++) worst = Math.max(worst, Math.abs(back[index]! - opaque[index]!));
    expect(worst).toBeLessThanOrEqual(2);
  });
  it('pastes only under (mask ∩ window) and visible alpha, never moving alpha or bytes outside the window', () => {
    const edited = new Uint8Array(window.width * window.height * 4).fill(7);
    const result = pasteGeminiFocusWindow(edited, source, mask, window);
    const weights = geminiPasteWeights(mask, width, height);
    let pasted = 0, ramped = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4, inside = x >= window.x && x < window.x + window.width && y >= window.y && y < window.y + window.height;
      expect(result[offset + 3]).toBe(source[offset + 3]);
      if (!inside || mask[offset + 3] === 0 || source[offset + 3] === 0) expect(Buffer.from(result.subarray(offset, offset + 4)).equals(Buffer.from(source.subarray(offset, offset + 4)))).toBe(true);
      else {
        const weight = weights[y * width + x]!;
        expect(Array.from(result.subarray(offset, offset + 3))).toEqual([0, 1, 2].map(channel => weight >= 1 ? 7 : Math.round(source[offset + channel]! + weight * (7 - source[offset + channel]!))));
        pasted++; if (weight < 1) ramped++;
      }
    }
    expect(pasted).toBeGreaterThan(100);
    expect(ramped).toBeGreaterThan(0);
  });
  it('feathers the window paste over 2 px inside the native mask edge, like the full-frame paste', () => {
    const block = boxMask(width, height, 180, 140, 220, 200), blockWindow = planGeminiFocusWindow(block, width, height, 1024, 1024)!;
    const edited = new Uint8Array(blockWindow.width * blockWindow.height * 4).fill(7);
    const result = pasteGeminiFocusWindow(edited, source, block, blockWindow);
    // Row 170 crosses the mask's left edge at x 180: x 180 and 181 ramp, x 182 is fully pasted, x 179 is the source's.
    const at = (x: number) => Array.from(result.subarray((170 * width + x) * 4, (170 * width + x) * 4 + 4));
    const src = (x: number) => Array.from(source.subarray((170 * width + x) * 4, (170 * width + x) * 4 + 4));
    const toward = (x: number, weight: number) => src(x).map((value, channel) => channel === 3 ? value : Math.round(value + weight * (7 - value)));
    expect(at(179)).toEqual(src(179));
    expect(at(180)).toEqual(toward(180, 1 / 3));
    expect(at(181)).toEqual(toward(181, 2 / 3));
    expect(at(183)).toEqual([7, 7, 7, src(183)[3]]);
  });
  it('refuses windows outside the frame or with a mapping that is not the window geometry', () => {
    expect(() => cropGeminiFocusWindow(source, { ...window, x: width - window.width + 1 })).toThrow('not admitted');
    expect(() => cropGeminiFocusWindow(source, { ...window, mapping: createGeminiFrameMapping(window.width + 1, window.height, 1024, 1024)! })).toThrow('not admitted');
    expect(() => pasteGeminiFocusWindow(new Uint8Array(4), source, mask, window)).toThrow('dimensions');
  });
  it('reports the window through the existing mapping keys', () => {
    expect(geminiFocusWindowMeasurements(window)).toEqual({ frameMappingVersion: 2, sourceToCarrierScaleX: 1024 / window.width, sourceToCarrierScaleY: 1024 / window.height,
      carrierSourceX: window.x, carrierSourceY: window.y, carrierSourceAreaFraction: window.width * window.height / (width * height), transportResampled: 1 });
  });
});
