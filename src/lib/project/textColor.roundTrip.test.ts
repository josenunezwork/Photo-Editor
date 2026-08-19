/**
 * PSD text colour conversion.
 *
 * ag-psd's text `decodeColor` produces exactly three shapes and scales all of them to 0..255:
 * grayscale `{k}`, RGB(A) `{r,g,b[,a]}`, and CMYK `{c,m,y,k}`. It throws on anything else, so those
 * three are the whole production surface — and CMYK is the one that used to be read as grayscale,
 * because a CMYK colour also carries a `k`.
 *
 * These go through real PSD bytes rather than a hand-built parsed object, because the bug lived in
 * the dispatch order and only a genuine `{c,m,y,k}` payload exercises it.
 */

import { initializeCanvas, writePsdUint8Array, type Psd } from 'ag-psd';
import { beforeAll, describe, expect, it } from 'vitest';

import type { ReadbackPixels } from '@/engine/Compositor';

import { parsePhotoshopBuffer } from './photoshop';

beforeAll(() => {
  initializeCanvas(
    () => {
      throw new Error('Unexpected canvas request in text colour test.');
    },
    (width, height) => ({
      colorSpace: 'srgb',
      data: new Uint8ClampedArray(width * height * 4),
      height,
      width,
    } as ImageData),
  );
});

function pixels(width: number, height: number): ReadbackPixels {
  const data = new Uint8Array(width * height * 4);
  data.fill(255);
  return { data, height, width };
}

function importTextColor(fillColor: unknown) {
  const psd: Psd = {
    children: [{
      id: 1,
      imageData: pixels(2, 2) as unknown as ImageData,
      left: 0,
      name: 'Caption',
      text: { style: { fillColor, font: { name: 'Inter' }, fontSize: 24 }, text: 'Hello' },
      top: 0,
    }] as Psd['children'],
    height: 2,
    width: 2,
  };
  const parsed = parsePhotoshopBuffer(writePsdUint8Array(psd, { generateThumbnail: false }), {
    sourceName: 'Caption.psd',
  });

  return {
    codes: parsed.warnings.map((warning) => warning.code),
    color: parsed.document.layers.find((layer) => layer.name === 'Caption')?.text?.color,
  };
}

describe('PSD text colour', () => {
  it('converts RGB exactly', () => {
    expect(importTextColor({ r: 255, g: 32, b: 16 }).color).toBe('#ff2010');
  });

  it('converts grayscale as a neutral', () => {
    expect(importTextColor({ k: 42 }).color).toBe('#2a2a2a');
  });

  it('converts CMYK as CMYK, not as a near-black grey', () => {
    // Regression. `{ c: 0, m: 255, y: 255, k: 0 }` is pure red ink. Testing `'k' in color` before
    // CMYK turned this into rgbHex(0, 0, 0) — black, silently and with no warning at all.
    const red = importTextColor({ c: 0, m: 255, y: 255, k: 0 });
    expect(red.color).toBe('#ff0000');
    expect(red.codes).toContain('text-color-approximated');

    expect(importTextColor({ c: 255, m: 0, y: 255, k: 0 }).color).toBe('#00ff00');
    expect(importTextColor({ c: 255, m: 255, y: 0, k: 0 }).color).toBe('#0000ff');
    expect(importTextColor({ c: 0, m: 0, y: 0, k: 0 }).color).toBe('#ffffff');
  });

  it('reads the black plate as ink, not as a grey level — the two are inverted', () => {
    // The sharp edge of the old bug. Grayscale `k` is a LUMINANCE (255 = white) while CMYK `k` is
    // INK COVERAGE (255 = black), so reading one as the other inverted the axis: 100% black ink
    // imported as pure white. Plain black CMYK text — the most ordinary case there is — came in
    // white, not "approximately right".
    expect(importTextColor({ c: 0, m: 0, y: 0, k: 255 }).color).toBe('#000000');
    expect(importTextColor({ c: 0, m: 255, y: 255, k: 255 }).color).toBe('#000000');
    expect(importTextColor({ c: 0, m: 0, y: 0, k: 128 }).color).toBe('#7f7f7f');
  });

  it('reports every CMYK conversion as approximate, because there is no ICC transform', () => {
    // ADR 0017 puts colour-managed output out of scope, so this conversion is profile-free by
    // design. Saying so beats implying the colour is exact.
    expect(importTextColor({ c: 20, m: 40, y: 60, k: 10 }).codes).toContain('text-color-approximated');
    expect(importTextColor({ r: 1, g: 2, b: 3 }).codes).not.toContain('text-color-approximated');
    expect(importTextColor({ k: 10 }).codes).not.toContain('text-color-approximated');
  });
});
