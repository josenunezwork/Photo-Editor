import { describe, expect, it } from 'vitest';
import { GEMINI_FOCUS_WINDOW_LIMITS, createGeminiFrameMapping, cropGeminiFocusWindow, focusWindowFrameCutSides, geminiFocusWindowMeasurements, geminiPasteWeights, mapGeminiFullFrame, pasteGeminiFocusWindow, planGeminiFocusWindow, prepareGeminiFullFrame, type GeminiFocusWindow } from './geminiFrameMapping';

function boxMask(width: number, height: number, x0: number, y0: number, x1: number, y1: number, alpha = 255): Uint8Array {
  const mask = new Uint8Array(width * height * 4);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) mask[(y * width + x) * 4 + 3] = alpha;
  return mask;
}
const contains = (window: GeminiFocusWindow, x0: number, y0: number, x1: number, y1: number) => window.x <= x0 && window.y <= y0 && window.x + window.width >= x1 && window.y + window.height >= y1;

describe('Gemini focus window planning', () => {
  it('keeps the full frame for no mask, an empty mask, an oversized box or a window under 1.25x gain', () => {
    expect(planGeminiFocusWindow(null, 1000, 800, 1024, 1024)).toBeNull();
    expect(planGeminiFocusWindow(new Uint8Array(1000 * 800 * 4), 1000, 800, 1024, 1024)).toBeNull();
    // 850 x 640 is exactly 68% of the 1000 x 800 frame (at maxBoxAreaFraction).
    expect(planGeminiFocusWindow(boxMask(1000, 800, 50, 50, 900, 690), 1000, 800, 1024, 1024)).toBeNull();
    // 500 x 400 (25% of frame) is under 68% and gains 1000 / 720 = 1.39x linear over full frame.
    expect(planGeminiFocusWindow(boxMask(1000, 800, 100, 100, 600, 500), 1000, 800, 1024, 1024)).not.toBeNull();
    // Long thin box whose 24%-padded span (820 px) falls under the 1.25x linear scale gain gate.
    expect(planGeminiFocusWindow(boxMask(1000, 800, 100, 100, 680, 104), 1000, 800, 1024, 1024)).toBeNull();
    // Narrower thin box whose 24%-padded span (770 px) clears 1.25x linear scale gain.
    expect(planGeminiFocusWindow(boxMask(1000, 800, 100, 100, 640, 104), 1000, 800, 1024, 1024)).not.toBeNull();
  });
  it('adds the minimum 64-pixel margin and snaps a square carrier about the box centre', () => {
    const window = planGeminiFocusWindow(boxMask(1000, 800, 400, 300, 420, 310), 1000, 800, 1024, 1024)!;
    expect({ x: window.x, y: window.y, width: window.width, height: window.height }).toEqual({ x: 336, y: 231, width: 148, height: 148 });
    expect(window.mapping).toEqual(createGeminiFrameMapping(148, 148, 1024, 1024));
  });
  it('adds 24% per-axis context margin (minimum 64 px) and clamps at the frame edge', () => {
    const small = planGeminiFocusWindow(boxMask(1000, 800, 100, 100, 300, 200), 1000, 800, 1024, 1024)!;
    expect({ x: small.x, y: small.y, width: small.width, height: small.height }).toEqual({ x: 36, y: 0, width: 328, height: 328 });
    // 300 px wide -> ceil(0.24 * 300) = 72 px margin (> 64 px floor), clamped at x = 0 and y = 0.
    const wider = planGeminiFocusWindow(boxMask(1000, 800, 50, 50, 350, 150), 1000, 800, 1024, 1024)!;
    expect({ x: wider.x, y: wider.y, width: wider.width, height: wider.height }).toEqual({ x: 0, y: 0, width: 422, height: 422 });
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
  it('always contains the mask box inside the frame and enforces area, margin and 1.25x gain limits', () => {
    let seed = 11;
    let admitted = 0;
    const random = (limit: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % limit;
    for (let trial = 0; trial < 200; trial++) {
      const width = 300 + random(1400), height = Math.round(width * (0.85 + random(30) / 100));
      const boxWidth = 1 + random(Math.floor(width / 2)), boxHeight = 1 + random(Math.floor(height / 2));
      const x0 = random(width - boxWidth + 1), y0 = random(height - boxHeight + 1);
      const window = planGeminiFocusWindow(boxMask(width, height, x0, y0, x0 + boxWidth, y0 + boxHeight), width, height, 1024, 1024);
      if (!window) continue;
      admitted += 1;
      expect(boxWidth * boxHeight < GEMINI_FOCUS_WINDOW_LIMITS.maxBoxAreaFraction * width * height).toBe(true);
      expect(window.x >= 0 && window.y >= 0 && window.x + window.width <= width && window.y + window.height <= height).toBe(true);
      expect(contains(window, x0, y0, x0 + boxWidth, y0 + boxHeight)).toBe(true);
      if (window.width < width && window.height < height) {
        const marginX = Math.max(GEMINI_FOCUS_WINDOW_LIMITS.minMarginPixels, Math.ceil(GEMINI_FOCUS_WINDOW_LIMITS.marginOfLongSide * boxWidth));
        const marginY = Math.max(GEMINI_FOCUS_WINDOW_LIMITS.minMarginPixels, Math.ceil(GEMINI_FOCUS_WINDOW_LIMITS.marginOfLongSide * boxHeight));
        expect(contains(window, Math.max(0, x0 - marginX), Math.max(0, y0 - marginY), Math.min(width, x0 + boxWidth + marginX), Math.min(height, y0 + boxHeight + marginY))).toBe(true);
      }
      const fullFrameLinearScale = Math.min(1024 / width, 1024 / height);
      const carrierLinearScale = Math.min(window.mapping.scaleX, window.mapping.scaleY);
      expect(carrierLinearScale / fullFrameLinearScale).toBeGreaterThanOrEqual(GEMINI_FOCUS_WINDOW_LIMITS.minLinearScaleGain);
      expect(window.width < width || window.height < height).toBe(true);
    }
    expect(admitted).toBeGreaterThan(50);
  });

  it('rejects focus windows that introduce severe anamorphic stretch or strip minimum context margin (T2 repair 2-rect regression)', () => {
    // Exact T2-composite repair IE1 finding-scoped mask: two padded rects inside 1376x695 spanning x=147..776, y=173..646 (629x473).
    const width = 1376, height = 695;
    const mask = new Uint8Array(width * height * 4);
    const fillRect = (x: number, y: number, w: number, h: number) => {
      for (let py = y; py < y + h; py++) for (let px = x; px < x + w; px++) mask[(py * width + px) * 4 + 3] = 255;
    };
    fillRect(625, 580, 151, 66);
    fillRect(147, 173, 76, 74);

    // Portrait 3:4 (896x1200) and 4:5 (928x1152) carriers would stretch this landscape repair box by ~24% and crush left/right margins to 7 px.
    expect(planGeminiFocusWindow(mask, width, height, 896, 1200, { width: 1376, height: 768 })).toBeNull();
    expect(planGeminiFocusWindow(mask, width, height, 928, 1152, { width: 1376, height: 768 })).toBeNull();

    // Landscape 3:2 (1264x848) fits with near-1:1 aspect ratio and full context margins on both axes.
    const landscape = planGeminiFocusWindow(mask, width, height, 1264, 848, { width: 1376, height: 768 })!;
    expect(landscape).not.toBeNull();
    const distortion = Math.max(landscape.mapping.scaleX / landscape.mapping.scaleY, landscape.mapping.scaleY / landscape.mapping.scaleX);
    expect(distortion).toBeLessThanOrEqual(GEMINI_FOCUS_WINDOW_LIMITS.maxAspectDistortion);
    expect(landscape.x).toBeLessThanOrEqual(147 - GEMINI_FOCUS_WINDOW_LIMITS.minMarginPixels);
    expect(landscape.x + landscape.width).toBeGreaterThanOrEqual(776 + GEMINI_FOCUS_WINDOW_LIMITS.minMarginPixels);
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
  it('widens small regional focus windows to ~2x context when the source frame has room', () => {
    const smallMask = boxMask(1024, 1024, 500, 500, 524, 508, 255);
    const regional = planGeminiFocusWindow(smallMask, 1024, 1024, 1024, 1024, { width: 1024, height: 1024 }, true)!;
    expect(regional).not.toBeNull();
    expect(regional.width).toBe(512);
    expect(regional.height).toBe(512);
    expect(regional.mapping.scaleX).toBeLessThanOrEqual(2);
    expect(regional.mapping.scaleY).toBeLessThanOrEqual(2);
  });
});

describe('paid crop sides cut by the photo frame', () => {
  const window = (x: number, y: number, w: number, h: number) => ({ x, y, width: w, height: h });
  it('names the frame-clamped sides the edit zone runs into, where no crop shift can keep a cut neighbour whole', () => {
    // The cable case: a 986 px crop clamped to the top and right of a 1536 x 1024 photo, the zone touching the top
    // row and ending 16-31 px from the right edge.
    const mask = boxMask(1536, 1024, 630, 0, 1505, 696);
    expect(focusWindowFrameCutSides(mask, 1536, 1024, window(550, 0, 986, 986))).toEqual(['top', 'right']);
  });
  it('names nothing when the zone keeps the planned margin from a clamped side, or the side is inside the photo', () => {
    // The sneaker case: a 512 px crop clamped to the right edge, the zone 93 px from it.
    expect(focusWindowFrameCutSides(boxMask(1536, 1024, 1176, 178, 1443, 435), 1536, 1024, window(1024, 51, 512, 512))).toEqual([]);
    // A zone touching the crop's bottom edge where the crop ends inside the photo: the crop can still move.
    expect(focusWindowFrameCutSides(boxMask(1536, 1024, 700, 300, 900, 600), 1536, 1024, window(500, 100, 500, 500))).toEqual([]);
    expect(focusWindowFrameCutSides(new Uint8Array(1536 * 1024 * 4), 1536, 1024, window(0, 0, 500, 500))).toEqual([]);
  });
});
