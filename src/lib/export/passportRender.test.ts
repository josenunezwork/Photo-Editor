import { describe, expect, it } from 'vitest';

import { encodePixelsToBlob } from './exportEncoders';
import type { PixelBuffer } from './exportFormats';
import { renderPassportOutputPixels } from './passportRender';
import { PASSPORT_PPI, PASSPORT_RULES } from './passportRules';
import { dpiFromPixelsPerMeter } from './resolution';

function makeColorGradientBuffer(width: number, height: number): PixelBuffer {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      data[off] = Math.round((x / Math.max(1, width - 1)) * 220) + 20;
      data[off + 1] = Math.round((y / Math.max(1, height - 1)) * 180) + 40;
      data[off + 2] = 150;
      data[off + 3] = 255;
    }
  }
  return { width, height, data };
}

function readPngPhysDpi(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  while (offset + 12 <= bytes.byteLength) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(bytes[offset + 4]!, bytes[offset + 5]!, bytes[offset + 6]!, bytes[offset + 7]!);
    if (type === 'pHYs' && length === 9 && bytes[offset + 16] === 1) {
      return dpiFromPixelsPerMeter(view.getUint32(offset + 8, false));
    }
    if (type === 'IDAT' || type === 'IEND') break;
    offset += 12 + length;
  }
  return null;
}

function readJpegJfifDpi(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 4 <= bytes.byteLength) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1]!;
    if (marker === 0xda || marker === 0xd9) break;
    const len = view.getUint16(offset + 2, false);
    if (marker === 0xe0 && len >= 16
      && bytes[offset + 4] === 0x4a && bytes[offset + 5] === 0x46
      && bytes[offset + 6] === 0x49 && bytes[offset + 7] === 0x46
      && bytes[offset + 8] === 0x00 && bytes[offset + 11] === 1) {
      return view.getUint16(offset + 12, false);
    }
    offset += 2 + len;
  }
  return null;
}

describe('passportRender', () => {
  it('renders exact 300 ppi single photos and print sheets with cutting lines and writes real PPI into PNG and JPEG', async () => {
    const source = makeColorGradientBuffer(800, 800);

    // Straight single US photo (50.8x50.8 mm -> 600x600 px at 300 ppi).
    const single = await renderPassportOutputPixels(source, {
      sourceOffsetX: 0,
      sourceOffsetY: 0,
      fullSourceWidth: 800,
      fullSourceHeight: 800,
      quarterTurns: 0,
      straightenDeg: 0,
      crop: { x: 100, y: 100, width: 600, height: 600 },
      widthMm: PASSPORT_RULES.us.widthMm,
      heightMm: PASSPORT_RULES.us.heightMm,
      ppi: PASSPORT_PPI,
    });
    expect(single.width).toBe(600);
    expect(single.height).toBe(600);

    // Real 300 ppi written into both PNG pHYs and JPEG JFIF APP0.
    const pngBlob = await encodePixelsToBlob(single, { format: 'png', resolution: PASSPORT_PPI });
    expect(readPngPhysDpi(new Uint8Array(await pngBlob.arrayBuffer()))).toBe(300);

    const jpgBlob = await encodePixelsToBlob(single, { format: 'jpeg', quality: 0.95, resolution: PASSPORT_PPI });
    expect(readJpegJfifDpi(new Uint8Array(await jpgBlob.arrayBuffer()))).toBe(300);

    // Rotated UK photo + 10x15 cm sheet (1772x1181 px landscape at 300 ppi) with cutting lines.
    const sheet = await renderPassportOutputPixels(source, {
      sourceOffsetX: 0,
      sourceOffsetY: 0,
      fullSourceWidth: 800,
      fullSourceHeight: 800,
      quarterTurns: 0,
      straightenDeg: 3.5,
      crop: { x: 150, y: 80, width: 420, height: 540 },
      widthMm: PASSPORT_RULES.uk.widthMm,
      heightMm: PASSPORT_RULES.uk.heightMm,
      ppi: PASSPORT_PPI,
      sheet: { paper: 'photo-10-15', cutLines: true },
    });
    expect(sheet.width).toBe(1772);
    expect(sheet.height).toBe(1181);
    // Outer margin starts white (255, 255, 255), while cells hold rendered photo pixels.
    expect(sheet.data[0]).toBe(255);
    expect(sheet.data[1]).toBe(255);
    expect(sheet.data[2]).toBe(255);
    const centerOff = (Math.floor(sheet.height / 2) * sheet.width + Math.floor(sheet.width / 2)) * 4;
    expect(sheet.data[centerOff + 3]).toBe(255);
  });

  it('rotates straight 90-degree crops accurately, flattens transparency over white, and pre-downscales tilted high-ratio crops', async () => {
    // Transparent canvas with a bright red square in the original top-left corner.
    const width = 400;
    const height = 200;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < 80; y += 1) {
      for (let x = 0; x < 80; x += 1) {
        const off = (y * width + x) * 4;
        data[off] = 220;
        data[off + 1] = 30;
        data[off + 2] = 30;
        data[off + 3] = 255;
      }
    }

    // 90° CW straight crop: original top-left (0..80, 0..80) moves to upright top-right (120..200, 0..80).
    const turned = await renderPassportOutputPixels(
      { width, height, data },
      {
        sourceOffsetX: 0,
        sourceOffsetY: 0,
        fullSourceWidth: width,
        fullSourceHeight: height,
        quarterTurns: 1,
        straightenDeg: 0,
        crop: { x: 0, y: 0, width: 200, height: 200 },
        widthMm: PASSPORT_RULES.us.widthMm,
        heightMm: PASSPORT_RULES.us.heightMm,
        ppi: 100,
      },
    );
    // Transparent corner (top-left of upright) flattens to opaque white, never black or alpha 0.
    expect(turned.data[0]).toBe(255);
    expect(turned.data[1]).toBe(255);
    expect(turned.data[2]).toBe(255);
    expect(turned.data[3]).toBe(255);
    // Rotated red marker lands at top-right of upright output.
    const trOff = (10 * turned.width + (turned.width - 10)) * 4;
    expect(turned.data[trOff]).toBeGreaterThan(200);
    expect(turned.data[trOff + 1]).toBeLessThan(50);
    expect(turned.data[trOff + 3]).toBe(255);

    // Tilted high-downscale crop (scaleRatio > 3) produces opaque white-flattened output.
    const big = new Uint8Array(1200 * 1200 * 4);
    const tilted = await renderPassportOutputPixels(
      { width: 1200, height: 1200, data: big },
      {
        sourceOffsetX: 0,
        sourceOffsetY: 0,
        fullSourceWidth: 1200,
        fullSourceHeight: 1200,
        quarterTurns: 0,
        straightenDeg: 4,
        crop: { x: 100, y: 100, width: 1000, height: 1000 },
        widthMm: PASSPORT_RULES.us.widthMm,
        heightMm: PASSPORT_RULES.us.heightMm,
        ppi: 150,
      },
    );
    expect(tilted.width).toBe(300);
    expect(tilted.height).toBe(300);
    expect(tilted.data[0]).toBe(255);
    expect(tilted.data[1]).toBe(255);
    expect(tilted.data[2]).toBe(255);
    expect(tilted.data[3]).toBe(255);
  });
});
