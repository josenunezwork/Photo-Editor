import { describe, expect, it } from 'vitest';

import { embedJpegExportMetadata, embedJpegPixelDensity } from '@/lib/export/metadata';
import { createOpenRasterThumbnailPixels } from '@/lib/project/openRaster';

import { detectTextAndPlates } from './findPrivateDetails';
import type { HidePrivateRegion } from './hidePrivateTypes';
import {
  blockSizeForRegion,
  freshRedactionSeed,
  renderHiddenDetailsPatch,
  renderHiddenDetailsTiles,
  renderRedactedComposite,
  type RgbaImageBuffer,
} from './redactPixels';

function makeSolidBuffer(width: number, height: number, r: number, g: number, b: number): RgbaImageBuffer {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function fillRectRgba(
  buf: RgbaImageBuffer,
  x0: number,
  y0: number,
  w: number,
  h: number,
  r: number,
  g: number,
  b: number,
): void {
  for (let y = Math.max(0, y0); y < Math.min(buf.height, y0 + h); y += 1) {
    for (let x = Math.max(0, x0); x < Math.min(buf.width, x0 + w); x += 1) {
      const off = (y * buf.width + x) * 4;
      buf.data[off] = r;
      buf.data[off + 1] = g;
      buf.data[off + 2] = b;
      buf.data[off + 3] = 255;
    }
  }
}

function makeRegion(overrides: Partial<HidePrivateRegion> = {}): HidePrivateRegion {
  return {
    id: 'r1',
    kind: 'box',
    status: 'hidden',
    rect: { x: 16, y: 16, w: 64, h: 64 },
    seed: 0x12345678,
    ...overrides,
  };
}

describe('hidePrivate/redactPixels', () => {
  it('gives the exact same picture after Blocks (and Blur) for two photos differing inside one block with the same average', () => {
    const W = 96;
    const H = 96;
    const photoA = makeSolidBuffer(W, H, 128, 128, 128);
    const photoB = makeSolidBuffer(W, H, 128, 128, 128);

    // Inside block (bx=2, by=3) -> x in [32..40), y in [40..48), put completely different high-contrast
    // patterns in photoA and photoB that have the EXACT same per-channel average (128, 128, 128).
    for (let y = 40; y < 48; y += 1) {
      for (let x = 32; x < 40; x += 1) {
        const off = (y * W + x) * 4;
        const valA = (x & 1) === 0 ? 28 : 228;
        photoA.data[off] = valA;
        photoA.data[off + 1] = valA;
        photoA.data[off + 2] = valA;

        const topHalf = y < 44;
        photoB.data[off] = topHalf ? 8 : 248;
        photoB.data[off + 1] = ((x + y) & 1) === 0 ? 200 : 56;
        photoB.data[off + 2] = x < 36 ? 250 : 6;
      }
    }

    let diffPixels = 0;
    let sumAR = 0, sumAG = 0, sumAB = 0;
    let sumBR = 0, sumBG = 0, sumBB = 0;
    for (let y = 40; y < 48; y += 1) {
      for (let x = 32; x < 40; x += 1) {
        const off = (y * W + x) * 4;
        if (photoA.data[off] !== photoB.data[off]) diffPixels += 1;
        sumAR += photoA.data[off]!; sumAG += photoA.data[off + 1]!; sumAB += photoA.data[off + 2]!;
        sumBR += photoB.data[off]!; sumBG += photoB.data[off + 1]!; sumBB += photoB.data[off + 2]!;
      }
    }
    expect(diffPixels).toBe(64);
    expect([sumAR, sumAG, sumAB]).toEqual([sumBR, sumBG, sumBB]);

    const region = makeRegion({ kind: 'face', rect: { x: 16, y: 16, w: 64, h: 64 }, seed: 0x9e3779b9 });

    const blocksA = renderRedactedComposite(photoA, [region], 'blocks', W, H);
    const blocksB = renderRedactedComposite(photoB, [region], 'blocks', W, H);
    expect(blocksA).toEqual(blocksB);

    // Blur is laid strictly over blocks, never over the original photo pixels, so the same invariance holds.
    const blurA = renderRedactedComposite(photoA, [region], 'blur', W, H);
    const blurB = renderRedactedComposite(photoB, [region], 'blur', W, H);
    expect(blurA).toEqual(blurB);

    // Solid leaks zero bits of either photo.
    const solidA = renderRedactedComposite(photoA, [region], 'solid', W, H);
    const solidB = renderRedactedComposite(photoB, [region], 'solid', W, H);
    expect(solidA).toEqual(solidB);
  });

  it('keeps faces at most 8 blocks wide and writing, plates, and compact manual boxes at most 2 blocks high', () => {
    for (const width of [20, 64, 81, 199, 640]) {
      const bs = blockSizeForRegion({ x: 0, y: 0, w: width, h: Math.round(width * 1.2) }, 'face');
      expect(Math.ceil(width / bs)).toBeLessThanOrEqual(8);
    }
    for (const height of [8, 15, 24, 41, 110]) {
      for (const kind of ['text', 'plate'] as const) {
        const bs = blockSizeForRegion({ x: 0, y: 0, w: height * 4, h: height }, kind);
        expect(Math.ceil(height / bs)).toBeLessThanOrEqual(2);
      }
    }
    // Dragged boxes around short writing or house numbers (e.g. 60x40 or 90x60) must also stay <= 2 blocks high.
    for (const [w, h] of [[60, 40], [90, 60], [180, 50]] as const) {
      const bs = blockSizeForRegion({ x: 0, y: 0, w, h }, 'box');
      expect(Math.ceil(h / bs)).toBeLessThanOrEqual(2);
      expect(Math.ceil(w / bs)).toBeLessThanOrEqual(8);
    }
  });

  it('adds fresh random disorder per hide so repeated runs do not produce identical block values', () => {
    const photo = makeSolidBuffer(96, 96, 120, 140, 160);
    const seedA = freshRedactionSeed();
    let seedB = freshRedactionSeed();
    if (seedB === seedA) seedB = (seedA ^ 0x55555555) >>> 0;

    const patchA = renderHiddenDetailsPatch(photo, [makeRegion({ seed: seedA })], 'blocks');
    const patchB = renderHiddenDetailsPatch(photo, [makeRegion({ seed: seedB })], 'blocks');
    expect(patchA).not.toBeNull();
    expect(patchB).not.toBeNull();
    expect(patchA!.rgba).not.toEqual(patchB!.rgba);
  });

  it('keeps neutral gray labels neutral under block disorder and matches block grids between preview and 24 MP full size', () => {
    const neutral = makeSolidBuffer(120, 60, 220, 220, 220);
    const patch = renderHiddenDetailsPatch(neutral, [makeRegion({ kind: 'text', rect: { x: 10, y: 10, w: 100, h: 40 }, seed: 77 })], 'blocks');
    expect(patch).not.toBeNull();
    for (let i = 0; i < patch!.rgba.length; i += 4) {
      if (patch!.rgba[i + 3] === 0) continue;
      expect(patch!.rgba[i]).toBe(patch!.rgba[i + 1]);
      expect(patch!.rgba[i + 1]).toBe(patch!.rgba[i + 2]);
    }

    // 480x300 box on a 6000x4000 (24 MP) photo must have the same column/row transitions at 1600px preview and full size.
    const docW = 6000;
    const docH = 4000;
    const region = makeRegion({ kind: 'box', rect: { x: 200, y: 200, w: 480, h: 300 }, seed: 123 });
    const countTransitions = (patchImg: { width: number; height: number; rgba: Uint8Array }) => {
      let cols = 1;
      let rows = 1;
      const midY = Math.floor(patchImg.height / 2);
      for (let x = 1; x < patchImg.width; x += 1) {
        if (patchImg.rgba[(midY * patchImg.width + x) * 4] !== patchImg.rgba[(midY * patchImg.width + x - 1) * 4]) cols += 1;
      }
      const midX = Math.floor(patchImg.width / 2);
      for (let y = 1; y < patchImg.height; y += 1) {
        if (patchImg.rgba[(y * patchImg.width + midX) * 4] !== patchImg.rgba[((y - 1) * patchImg.width + midX) * 4]) rows += 1;
      }
      return { cols, rows };
    };
    const makeGradient = (w: number, h: number): RgbaImageBuffer => {
      const data = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const off = (y * w + x) * 4;
          data[off] = Math.round((x / w) * 255);
          data[off + 1] = Math.round((y / h) * 255);
          data[off + 2] = 128;
          data[off + 3] = 255;
        }
      }
      return { width: w, height: h, data };
    };
    const prevPatch = renderHiddenDetailsPatch(makeGradient(1600, 1067), [region], 'blocks', docW, docH)!;
    const fullPatch = renderHiddenDetailsPatch(makeGradient(docW, docH), [region], 'blocks', docW, docH)!;
    expect(countTransitions(prevPatch)).toEqual(countTransitions(fullPatch));
  });

  it('emits compact disjoint tiles for opposite-corner regions on a 24 MP photo instead of a giant dense union buffer', () => {
    const W = 6000;
    const H = 4000;
    const photo = { width: W, height: H, data: new Uint8Array(W * H * 4) };
    const tileSet = renderHiddenDetailsTiles(
      photo,
      [
        makeRegion({ id: 'tl', kind: 'face', rect: { x: 100, y: 100, w: 300, h: 300 }, seed: 11 }),
        makeRegion({ id: 'br', kind: 'plate', rect: { x: 5100, y: 3400, w: 400, h: 120 }, seed: 22 }),
      ],
      'blocks',
      W,
      H,
    );
    expect(tileSet).not.toBeNull();
    expect(tileSet!.tiles).toHaveLength(2);
    const totalBytes = tileSet!.tiles.reduce((sum, tile) => sum + tile.rgba.byteLength + tile.mask.byteLength, 0);
    // 300x300 + 400x120 = 138,000 px -> ~690 KB total (vs ~88 MB for a dense 5400x3420 union buffer).
    expect(totalBytes).toBeLessThan(1_000_000);
  });

  it('detects narrow leading capital I glyphs and 2-character framed house numbers ("42")', () => {
    const photo = makeSolidBuffer(320, 200, 40, 44, 48);
    // Bright white plaque in the top half with crisp 2-character house number "42" (dark strokes on bright plaque).
    fillRectRgba(photo, 40, 24, 96, 48, 245, 245, 245);
    // Draw "4" at x=62..78, y=36..60
    fillRectRgba(photo, 62, 36, 3, 14, 20, 20, 20);
    fillRectRgba(photo, 62, 48, 16, 3, 20, 20, 20);
    fillRectRgba(photo, 74, 36, 3, 24, 20, 20, 20);
    // Draw "2" at x=86..102, y=36..60
    fillRectRgba(photo, 86, 36, 16, 3, 20, 20, 20);
    fillRectRgba(photo, 99, 36, 3, 13, 20, 20, 20);
    fillRectRgba(photo, 86, 47, 16, 3, 20, 20, 20);
    fillRectRgba(photo, 86, 47, 3, 13, 20, 20, 20);
    fillRectRgba(photo, 86, 57, 16, 3, 20, 20, 20);

    // Bright screen strip in the bottom half with a narrow solid vertical bar "I" (fill = 1.0) followed by "nbox".
    fillRectRgba(photo, 24, 110, 260, 64, 248, 248, 248);
    // Leading "I" at x=46..48, y=130..150 (3x20 solid bar -> fill = 1.0)
    fillRectRgba(photo, 46, 130, 3, 20, 18, 18, 18);
    // "n", "b", "o", "x" starting at x=56
    for (let i = 0; i < 4; i += 1) {
      const gx = 56 + i * 18;
      fillRectRgba(photo, gx, 134, 3, 16, 18, 18, 18);
      fillRectRgba(photo, gx + 10, 134, 3, 16, 18, 18, 18);
      fillRectRgba(photo, gx, 134, 13, 3, 18, 18, 18);
      if (i >= 1) fillRectRgba(photo, gx, 147, 13, 3, 18, 18, 18);
    }

    const found = detectTextAndPlates(photo.data, photo.width, photo.height, photo.width, photo.height, []);
    // Framed 2-character house number "42" is detected covering [62..102, 36..60].
    const houseHit = found.find((d) => d.rect.y < 85 && d.rect.x <= 62 && d.rect.x + d.rect.w >= 102);
    expect(houseHit).toBeDefined();
    // Bottom line includes the leading solid vertical bar "I" at x=46.
    const lineHit = found.find((d) => d.rect.y >= 110 && d.rect.x <= 46 && d.rect.x + d.rect.w >= 118);
    expect(lineHit).toBeDefined();
  });

  it('keeps hidden pixels redacted inside derived file thumbnails and leaves zero EXIF/JFIF thumbnail in JPEGs', () => {
    const W = 512;
    const H = 512;
    const photo = makeSolidBuffer(W, H, 18, 22, 26);
    fillRectRgba(photo, 128, 128, 256, 256, 250, 20, 20);
    const redacted = renderRedactedComposite(
      photo,
      [makeRegion({ rect: { x: 128, y: 128, w: 256, h: 256 } })],
      'solid',
      W,
      H,
    );
    const thumb = createOpenRasterThumbnailPixels({ width: W, height: H, data: redacted });
    const center = (Math.floor(thumb.height / 2) * thumb.width + Math.floor(thumb.width / 2)) * 4;
    expect(thumb.data[center]).toBeLessThan(40);
    expect(thumb.data[center + 1]).toBeLessThan(40);
    expect(thumb.data[center + 2]).toBeLessThan(40);

    const minimalJpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0xff, 0xd9]);
    const withDensity = embedJpegPixelDensity(minimalJpeg, 300);
    const tagged = embedJpegExportMetadata(withDensity, { description: 'Redacted copy' });
    expect(tagged[2]).toBe(0xff);
    expect(tagged[3]).toBe(0xe0);
    expect(tagged[18]).toBe(0);
    expect(tagged[19]).toBe(0);
    const text = new TextDecoder('latin1').decode(tagged);
    expect(text).not.toContain('Exif\0\0');
  });
});
