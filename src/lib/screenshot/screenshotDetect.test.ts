import { describe, expect, it } from 'vitest';

import { analyzeScreenshotPixels, detectEmptyRim, looksLikeScreenshot } from './screenshotDetect';
import { renderIrreversibleHidePixels, renderMagnifyLoupePixels } from './screenshotPatches';
import { findFeltUiBox, normalizeUiBoxes, snapDragRectToUiBoxes } from './screenshotSnap';
import type { HideAnnotation, ScreenshotPixelBuffer } from './screenshotTypes';

function fillRect(
  data: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): void {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(width, Math.ceil(x + w));
  const y1 = Math.min(height, Math.ceil(y + h));
  for (let py = y0; py < y1; py += 1) {
    for (let px = x0; px < x1; px += 1) {
      const at = (py * width + px) * 4;
      data[at] = rgba[0];
      data[at + 1] = rgba[1];
      data[at + 2] = rgba[2];
      data[at + 3] = rgba[3];
    }
  }
}

function drawTextStripes(
  data: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  w: number,
  h: number,
  ink: readonly [number, number, number, number],
): void {
  for (let py = y; py < y + h && py < height; py += 1) {
    for (let px = x; px < x + w && px < width; px += 1) {
      if (((px - x) % 5 < 2) && ((px - x) % 23 < 19)) {
        const at = (py * width + px) * 4;
        data[at] = ink[0];
        data[at + 1] = ink[1];
        data[at + 2] = ink[2];
        data[at + 3] = ink[3];
      }
    }
  }
}

function makeSyntheticAppScreenshot(w = 480, h = 320, rim = 0): ScreenshotPixelBuffer {
  const data = new Uint8Array(w * h * 4);
  fillRect(data, w, h, 0, 0, w, h, [245, 245, 247, 255]);
  const bx = rim;
  const by = rim;
  const bw = w - rim * 2;
  const bh = h - rim * 2;
  // App frame background + top bar + sidebar + card + button + input field + crisp text rows.
  fillRect(data, w, h, bx, by, bw, bh, [252, 252, 253, 255]);
  fillRect(data, w, h, bx, by, bw, 32, [236, 236, 240, 255]);
  fillRect(data, w, h, bx, by + 32, bw, 1, [200, 200, 206, 255]);
  fillRect(data, w, h, bx, by + 33, 96, bh - 33, [242, 242, 246, 255]);
  fillRect(data, w, h, bx + 96, by + 33, 1, bh - 33, [202, 202, 208, 255]);

  // Primary button and outlined input field inside the content area.
  fillRect(data, w, h, bx + 124, by + 62, 120, 32, [36, 36, 40, 255]);
  fillRect(data, w, h, bx + 124, by + 112, 210, 30, [255, 255, 255, 255]);
  fillRect(data, w, h, bx + 124, by + 112, 210, 1, [160, 160, 168, 255]);
  fillRect(data, w, h, bx + 124, by + 141, 210, 1, [160, 160, 168, 255]);
  fillRect(data, w, h, bx + 124, by + 112, 1, 30, [160, 160, 168, 255]);
  fillRect(data, w, h, bx + 333, by + 112, 1, 30, [160, 160, 168, 255]);

  // Several crisp text lines on flat background.
  for (let row = 0; row < 5; row += 1) {
    drawTextStripes(data, w, h, bx + 124, by + 162 + row * 22, 180, 9, [28, 28, 32, 255]);
  }
  return { width: w, height: h, data };
}

function makeSyntheticNaturalPhoto(w = 480, h = 320): ScreenshotPixelBuffer {
  const data = new Uint8Array(w * h * 4);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed & 0xff) / 255;
  };
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const at = (y * w + x) * 4;
      const wave = Math.sin(x * 0.045 + y * 0.025) * 40 + Math.cos(y * 0.06 - x * 0.02) * 35;
      data[at] = Math.max(0, Math.min(255, Math.round(115 + wave + (rand() - 0.5) * 28)));
      data[at + 1] = Math.max(0, Math.min(255, Math.round(125 + wave * 0.8 + (rand() - 0.5) * 28)));
      data[at + 2] = Math.max(0, Math.min(255, Math.round(108 - wave * 0.5 + (rand() - 0.5) * 28)));
      data[at + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

function makeSyntheticWhiteProductPhoto(w = 480, h = 320): ScreenshotPixelBuffer {
  const data = new Uint8Array(w * h * 4);
  fillRect(data, w, h, 0, 0, w, h, [246, 246, 244, 255]);
  const cx = w / 2;
  const cy = h / 2;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const d = Math.hypot((x - cx) / 70, (y - cy) / 95);
      if (d <= 1) {
        const at = (y * w + x) * 4;
        const shade = Math.round(140 * Math.sqrt(Math.max(0, 1 - d * d)));
        data[at] = 75 + shade;
        data[at + 1] = 88 + Math.round(shade * 0.7);
        data[at + 2] = 95 + Math.round(shade * 0.5);
        data[at + 3] = 255;
      }
    }
  }
  return { width: w, height: h, data };
}

describe('screenshot detection, rim trim, UI snapping, and irreversible Hide', () => {
  it('detects screenshots reliably and stays quiet on photographs and white-backdrop product photos', () => {
    const shot = makeSyntheticAppScreenshot(480, 320);
    const photo = makeSyntheticNaturalPhoto(480, 320);
    const product = makeSyntheticWhiteProductPhoto(480, 320);

    expect(looksLikeScreenshot(shot, { width: 1440, height: 960 }).isScreenshot).toBe(true);
    expect(looksLikeScreenshot(photo, { width: 1440, height: 960 }).isScreenshot).toBe(false);
    expect(looksLikeScreenshot(product, { width: 1440, height: 960 }).isScreenshot).toBe(false);
    expect(looksLikeScreenshot(shot, { width: 180, height: 120 }).isScreenshot).toBe(false);
  });

  it('trims uniform empty rims and finds button/field edges for magnetic pointer snapping', () => {
    const shot = makeSyntheticAppScreenshot(480, 320, 36);
    const rim = detectEmptyRim(shot.data, shot.width, shot.height);
    expect(rim.trimmed).toBe(true);
    expect(rim.rect.x).toBeGreaterThanOrEqual(32);
    expect(rim.rect.y).toBeGreaterThanOrEqual(32);
    expect(rim.rect.w).toBeLessThanOrEqual(416);

    // A tall portrait mobile capture with small top/side padding and a blank lower screen half
    // must keep its full viewport height instead of cropping into a square.
    const mobileW = 410;
    const mobileH = 820;
    const mobile = new Uint8Array(mobileW * mobileH * 4);
    fillRect(mobile, mobileW, mobileH, 0, 0, mobileW, mobileH, [244, 244, 246, 255]);
    drawTextStripes(mobile, mobileW, mobileH, 24, 24, 160, 12, [28, 28, 32, 255]);
    fillRect(mobile, mobileW, mobileH, 22, 64, 366, 380, [255, 255, 255, 255]);
    fillRect(mobile, mobileW, mobileH, 22, 460, 366, 44, [28, 28, 32, 255]);
    const mobileRim = detectEmptyRim(mobile, mobileW, mobileH);
    expect(mobileRim.trimmed).toBe(false);
    expect(mobileRim.rect).toEqual({ x: 0, y: 0, w: mobileW, h: mobileH });

    const analysis = analyzeScreenshotPixels(shot.data, shot.width, shot.height);
    expect(analysis.uiBoxesSource.length).toBeGreaterThan(0);

    const normalized = normalizeUiBoxes(analysis.uiBoxesSource, analysis.trimRect);
    const buttonU = (124 + 40) / analysis.trimRect.w;
    const buttonV = (62 + 16) / analysis.trimRect.h;
    const felt = findFeltUiBox(buttonU, buttonV, normalized, 0.05, 0.05);
    expect(felt).not.toBeNull();

    const snapped = snapDragRectToUiBoxes(
      { x: felt!.x + 0.008, y: felt!.y + 0.006, w: felt!.w, h: felt!.h },
      normalized,
      0.03,
      0.03,
    );
    expect(Math.abs(snapped.rect.x - felt!.x)).toBeLessThan(0.005);
  });

  it('makes Hide pixels irreversible for Solid and Strong Blur and prevents Magnify from leaking hidden regions', () => {
    const w = 160;
    const h = 80;
    const secretA = new Uint8Array(w * h * 4);
    const secretB = new Uint8Array(w * h * 4);
    fillRect(secretA, w, h, 0, 0, w, h, [255, 255, 255, 255]);
    fillRect(secretB, w, h, 0, 0, w, h, [255, 255, 255, 255]);
    // Two completely different high-contrast secret patterns in the exact same box.
    drawTextStripes(secretA, w, h, 20, 26, 110, 18, [10, 10, 10, 255]);
    fillRect(secretB, w, h, 24, 28, 30, 16, [10, 10, 10, 255]);
    fillRect(secretB, w, h, 86, 28, 34, 16, [10, 10, 10, 255]);

    const box = { x: 16, y: 20, w: 120, h: 32 };
    const solidA = renderIrreversibleHidePixels({ width: w, height: h, data: secretA }, box, 120, 32, 'solid', '#1c1c1e');
    const solidB = renderIrreversibleHidePixels({ width: w, height: h, data: secretB }, box, 120, 32, 'solid', '#1c1c1e');
    expect(solidA.data).toEqual(solidB.data);
    for (let i = 3; i < solidA.data.length; i += 4) expect(solidA.data[i]).toBe(255);

    const blurA = renderIrreversibleHidePixels({ width: w, height: h, data: secretA }, box, 120, 32, 'blur', '#1c1c1e');
    // Measure max adjacent horizontal pixel jump: sharp glyphs have jumps >200; irreversible blur destroys crisp glyph strokes.
    let maxStep = 0;
    for (let y = 0; y < blurA.height; y += 1) {
      for (let x = 1; x < blurA.width; x += 1) {
        const a = (y * blurA.width + x) * 4;
        const b = a - 4;
        maxStep = Math.max(maxStep, Math.abs(blurA.data[a]! - blurA.data[b]!));
      }
    }
    expect(maxStep).toBeLessThan(8);

    // Magnify over a solid-hidden region must show the solid redaction, never the underlying black stripes.
    const hide: HideAnnotation = {
      id: 'hide-1',
      kind: 'hide',
      x: box.x / w,
      y: box.y / h,
      w: box.w / w,
      h: box.h / h,
      style: 'solid',
      color: '#ff6a5c',
    };
    const loupe = renderMagnifyLoupePixels(
      { width: w, height: h, data: secretA },
      { x: 0, y: 0, w, h },
      (box.x + box.w / 2) / w,
      (box.y + box.h / 2) / h,
      10,
      64,
      [hide],
      'light',
    );
    const center = (32 * 64 + 32) * 4;
    expect(loupe.data[center]).toBeGreaterThan(240);
    expect(loupe.data[center + 1]).toBeLessThan(120);
  });
});
