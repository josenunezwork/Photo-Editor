import { describe, expect, it } from 'vitest';
import { limitChromaticMarkFringe } from './markCollarRepair';
import { completeOverlayStrokes, inferRequestedTextBadgeColour, overlayStrokeFootprint } from './overlayStrokeFootprint';

function makeRgba(width: number, height: number, fill: readonly [number, number, number, number]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) data.set(fill, i * 4);
  return data;
}

function paintRect(
  data: Uint8Array,
  width: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): void {
  for (let y = y0; y < y0 + h; y += 1) {
    for (let x = x0; x < x0 + w; x += 1) data.set(rgba, (y * width + x) * 4);
  }
}

it.each([
  ['sticker', 'stickers'], ['badge', 'badges'], ['logo', 'logos'], ['seal', 'seals'],
  ['emblem', 'emblems'], ['mark', 'marks'], ['text', 'texts'], ['watermark', 'watermarks'],
  ['overlay', 'overlays'], ['label', 'labels'], ['stamp', 'stamps'], ['caption', 'captions'],
])('recognizes the same scoped colour for %s and %s', (singular, plural) => {
  for (const noun of [singular, plural]) {
    expect(inferRequestedTextBadgeColour([`red ${noun}`], { isText: true, isBadge: true })).toBe('red');
  }
});

it('vetoes a same-pigment continuation beyond a grounded outline', () => {
  const width = 20, height = 12;
  const data = new Uint8Array(width * height * 4).fill(255);
  const core = new Uint8Array(width * height);
  const grown = core.slice();
  for (let y = 3; y < 9; y++) {
    for (let x = 4; x < 13; x++) {
      const i = y * width + x;
      data.set([170, 52, 44, 255], i * 4);
      if (x < 8) core[i] = 255;
      if (x < 10) grown[i] = 255;
    }
  }
  expect(limitChromaticMarkFringe(data, core, grown, width, height)).toBe(true);
  expect(grown).toEqual(core);
});

describe('completeOverlayStrokes closed-envelope <= 4 px gap completion', () => {
  it('bridges a <= 4 px JPEG-desaturated chroma break strictly between verified ink anchors', () => {
    const width = 64, height = 40;
    const data = makeRgba(width, height, [150, 150, 150, 255]);
    const core = new Uint8Array(width * height);
    // Two halves of a red horizontal stroke (with a vertical serif so the core bbox includes exterior pixels)
    // separated by a 3 px desaturated translucent gap.
    paintRect(data, width, 12, 16, 12, 6, [220, 32, 36, 255]);
    paintRect(data, width, 12, 12, 4, 14, [220, 32, 36, 255]);
    paintRect(data, width, 24, 16, 3, 6, [178, 124, 126, 255]);
    paintRect(data, width, 27, 16, 12, 6, [220, 32, 36, 255]);
    for (let y = 16; y < 22; y += 1) {
      for (let x = 12; x < 24; x += 1) core[y * width + x] = 255;
      for (let x = 27; x < 39; x += 1) core[y * width + x] = 255;
    }
    for (let y = 12; y < 26; y += 1) {
      for (let x = 12; x < 16; x += 1) core[y * width + x] = 255;
    }

    const res = completeOverlayStrokes(data, core, width, height, { colour: 'red', maxGapPx: 4 });
    expect(res.stats.candidatesEvaluated).toBeGreaterThan(0);
    expect(res.stats.bridgedPixels).toBe(18);
    expect(res.stats.outwardRejected).toBeGreaterThan(0);
    for (let y = 16; y < 22; y += 1) {
      for (let x = 24; x < 27; x += 1) expect(res.core[y * width + x]).toBe(255);
    }
    // Exterior collar pixels remain untouched (ADR 0180: never blind outward expansion).
    expect(res.core[15 * width + 18]).toBe(0);
    expect(res.core[22 * width + 25]).toBe(0);
  });

  it('completes a <= 4 px bright interior of an outlined character while leaving wider > 4 px gaps untouched', () => {
    const width = 64, height = 48;
    const data = makeRgba(width, height, [130, 132, 134, 255]);
    const core = new Uint8Array(width * height);
    // Closed red outline (2 px thick) enclosing a 4x4 white interior.
    paintRect(data, width, 16, 14, 8, 8, [222, 28, 34, 255]);
    paintRect(data, width, 18, 16, 4, 4, [246, 246, 246, 255]);
    for (let y = 14; y < 22; y += 1) {
      for (let x = 16; x < 24; x += 1) {
        if (x < 18 || x >= 22 || y < 16 || y >= 20) core[y * width + x] = 255;
      }
    }
    // Second outline enclosing a 6x6 white interior (> 4 px gap: must NOT bridge center).
    paintRect(data, width, 36, 14, 10, 10, [222, 28, 34, 255]);
    paintRect(data, width, 38, 16, 6, 6, [246, 246, 246, 255]);
    for (let y = 14; y < 24; y += 1) {
      for (let x = 36; x < 46; x += 1) {
        if (x < 38 || x >= 44 || y < 16 || y >= 22) core[y * width + x] = 255;
      }
    }

    const res = completeOverlayStrokes(data, core, width, height, { colour: 'red', maxGapPx: 4 });
    expect(res.stats.bridgedPixels).toBe(16);
    for (let y = 16; y < 20; y += 1) {
      for (let x = 18; x < 22; x += 1) expect(res.core[y * width + x]).toBe(255);
    }
    // Center of 6x6 hole (> 4 px span) remains unbridged.
    expect(res.core[19 * width + 41]).toBe(0);
  });

  it('excludes dark stamped hardware/locks spanned between ink strokes and leaves clean inter-letter gaps byte-identical', () => {
    const width = 80, height = 48;
    const data = makeRgba(width, height, [155, 155, 155, 255]);
    const core = new Uint8Array(width * height);
    // Two red strokes flanking a 3 px dark stamped lock/keyhole recess.
    paintRect(data, width, 16, 16, 8, 12, [220, 28, 32, 255]);
    paintRect(data, width, 24, 16, 3, 12, [22, 22, 22, 255]);
    paintRect(data, width, 27, 16, 8, 12, [220, 28, 32, 255]);
    // Adjacent clean 3 px gray gap between two red letters beside a contrasting blue brand logo.
    paintRect(data, width, 38, 16, 6, 12, [220, 28, 32, 255]);
    paintRect(data, width, 44, 16, 18, 12, [20, 65, 220, 255]);
    for (let y = 16; y < 28; y += 1) {
      for (let x = 16; x < 24; x += 1) core[y * width + x] = 255;
      for (let x = 27; x < 35; x += 1) core[y * width + x] = 255;
      for (let x = 38; x < 44; x += 1) core[y * width + x] = 255;
    }

    const res = completeOverlayStrokes(data, core, width, height, { colour: 'red', maxGapPx: 4 });
    expect(res.stats.hardwareRejected).toBe(36);
    expect(res.stats.bridgedPixels).toBe(0);
    expect(res.core).toEqual(core);
  });

  it('preserves byte-identity on solid marks and protects adversarial same-colour product neighbours in overlayStrokeFootprint', () => {
    const width = 120, height = 80;
    const data = makeRgba(width, height, [150, 150, 150, 255]);
    const permission = new Uint8Array(width * height);
    // Red target mark inside permission [20..56], adversarial same-colour product stripe outside permission at [56..96].
    paintRect(data, width, 24, 30, 32, 16, [220, 32, 36, 255]);
    paintRect(data, width, 56, 30, 40, 16, [220, 32, 36, 255]);
    for (let y = 20; y < 56; y += 1) permission.fill(255, y * width + 18, y * width + 56);

    const fp = overlayStrokeFootprint(data, width, height, 'red', undefined, permission);
    expect(fp).not.toBeNull();
    expect(fp!.completionStats?.bridgedPixels).toBe(0);
    // Zero adversarial product pixels (x >= 56) written in core or alpha.
    let productWrites = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 56; x < width; x += 1) {
        if (fp!.core[y * width + x]! > 0 || fp!.alpha[y * width + x]! > 0) productWrites += 1;
      }
    }
    expect(productWrites).toBe(0);
  });
});
