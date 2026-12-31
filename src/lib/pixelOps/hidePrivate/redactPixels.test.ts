import { describe, expect, it } from 'vitest';

import { embedJpegExportMetadata } from '@/lib/export/metadata';
import { embedJpegPixelDensity } from '@/lib/export/fileTags';
import { createOpenRasterThumbnailPixels } from '@/lib/project/openRaster';

import { detectTextAndPlatesWithSeeds } from './findPrivateDetails';
import { extractFacesFromTileLogits } from './findPrivateFaces';
import type { HidePrivateRect, HidePrivateRegion, HidePrivateStyle } from './hidePrivateTypes';
import {
  blockSizeForRegion,
  freshRedactionSeed,
  renderHiddenDetailsTiles,
  renderRedactedComposite,
  type RenderedRedactionPatch,
  type RgbaImageBuffer,
} from './redactPixels';

const detectTextAndPlates = (
  rgba: Uint8Array,
  width: number,
  height: number,
  docWidth = width,
  docHeight = height,
  faceRects: readonly HidePrivateRect[] = [],
) => detectTextAndPlatesWithSeeds(rgba, width, height, docWidth, docHeight, faceRects).items;

function renderHiddenDetailsPatch(
  source: RgbaImageBuffer,
  regions: readonly HidePrivateRegion[],
  style: HidePrivateStyle,
  docWidth = source.width,
  docHeight = source.height,
): RenderedRedactionPatch | null {
  const tileSet = renderHiddenDetailsTiles(source, regions, style, docWidth, docHeight);
  if (!tileSet) return null;
  const { unionRect, tiles } = tileSet;
  if (tiles.length === 1 && tiles[0]!.x === unionRect.x && tiles[0]!.y === unionRect.y
    && tiles[0]!.width === unionRect.w && tiles[0]!.height === unionRect.h) {
    return tiles[0]!;
  }
  const rgba = new Uint8Array(unionRect.w * unionRect.h * 4);
  const mask = new Uint8Array(unionRect.w * unionRect.h);
  for (const tile of tiles) {
    const dx = tile.x - unionRect.x;
    const dy = tile.y - unionRect.y;
    for (let y = 0; y < tile.height; y += 1) {
      rgba.set(tile.rgba.subarray(y * tile.width * 4, (y + 1) * tile.width * 4), ((dy + y) * unionRect.w + dx) * 4);
      mask.set(tile.mask.subarray(y * tile.width, (y + 1) * tile.width), (dy + y) * unionRect.w + dx);
    }
  }
  return { x: unionRect.x, y: unionRect.y, width: unionRect.w, height: unionRect.h, rgba, mask };
}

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

  it('gives the same blocks for writing with its ink in other places, so that no digit can be told from another', () => {
    const [W, H] = [240, 80];
    const written = (letters: readonly number[]) => {
      const photo = makeSolidBuffer(W, H, 255, 255, 255);
      for (const x0 of letters) for (let y = 10; y < 40; y += 1) for (let x = x0; x < x0 + 20; x += 1) photo.data.fill(0, (y * W + x) * 4, (y * W + x) * 4 + 3);
      return photo;
    };
    for (const kind of ['text', 'plate', 'box', 'object'] as const) {
      const region = makeRegion({ kind, rect: { x: 0, y: 0, w: W, h: H }, seed: 7 });
      const [one, other] = [[10, 130], [90, 210]].map((ink) => renderRedactedComposite(written(ink), [region], 'blocks', W, H));
      expect(one).toEqual(other);
    }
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

  it('detects 22-degree tilted multi-line writing without the upper line suppressing the lower line', () => {
    const W = 420;
    const H = 300;
    const photo = makeSolidBuffer(W, H, 240, 238, 232);
    const slope = 0.404; // tan(22 deg)
    const drawTiltedLine = (baseY: number, count: number, h: number) => {
      for (let i = 0; i < count; i += 1) {
        const gx = 72 + i * 24;
        const gy = Math.round(baseY + (gx - 72) * slope);
        fillRectRgba(photo, gx, gy, 3, h, 24, 24, 24);
        fillRectRgba(photo, gx + 11, gy, 3, h, 24, 24, 24);
        fillRectRgba(photo, gx, gy, 14, 3, 24, 24, 24);
        if (i % 2 === 1) fillRectRgba(photo, gx, gy + h - 3, 14, 3, 24, 24, 24);
      }
    };
    drawTiltedLine(64, 9, 18);
    drawTiltedLine(104, 7, 15);

    const found = detectTextAndPlates(photo.data, W, H, W, H, []);
    // Both stacked 22-degree tilted lines must be covered from first glyph to last glyph.
    const coversPoint = (x: number, y: number) => found.some(
      (d) => x >= d.rect.x && x <= d.rect.x + d.rect.w && y >= d.rect.y && y <= d.rect.y + d.rect.h,
    );
    expect(coversPoint(74, 72)).toBe(true);
    expect(coversPoint(272, 152)).toBe(true);
    expect(coversPoint(74, 110)).toBe(true);
    expect(coversPoint(224, 170)).toBe(true);

    // Tilted lines must carry an oriented mask + 4-corner contour so off-diagonal corners stay untouched.
    const upper = found.find((d) => d.mask && d.contours && d.rect.y <= 72);
    expect(upper).toBeDefined();
    expect(upper!.contours![0]).toHaveLength(4);
    const patch = renderHiddenDetailsPatch(photo, [{
      id: 'tilted-1',
      kind: upper!.kind,
      status: 'hidden',
      rect: upper!.rect,
      mask: upper!.mask!,
      seed: 42,
    }], 'solid', W, H)!;
    // Top-right corner of the axis-aligned rect is far off-diagonal above the downward-sloping line -> must stay transparent.
    expect(patch.rgba[(patch.width - 2) * 4 + 3]).toBe(0);
    // Bottom-left corner is far off-diagonal below the downward-sloping line -> must stay transparent.
    expect(patch.rgba[((patch.height - 2) * patch.width + 1) * 4 + 3]).toBe(0);
  });

  it('detects 18-degree tilted 3-character framed house plaques ("74B")', () => {
    const W = 360;
    const H = 260;
    const photo = makeSolidBuffer(W, H, 52, 50, 48);
    const cx = 180;
    const cy = 126;
    const angle = (18 * Math.PI) / 180;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    // Paint tilted white plaque 124x56 centered at (cx, cy)
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const u = (x - cx) * cosA + (y - cy) * sinA;
        const v = -(x - cx) * sinA + (y - cy) * cosA;
        if (Math.abs(u) <= 62 && Math.abs(v) <= 28) {
          const off = (y * W + x) * 4;
          photo.data[off] = 244;
          photo.data[off + 1] = 244;
          photo.data[off + 2] = 242;
        }
      }
    }
    // Paint 3 dark glyphs tilted along the same 18 deg baseline inside the plaque
    const paintLocalRect = (u0: number, v0: number, uw: number, vh: number) => {
      for (let y = 0; y < H; y += 1) {
        for (let x = 0; x < W; x += 1) {
          const u = (x - cx) * cosA + (y - cy) * sinA;
          const v = -(x - cx) * sinA + (y - cy) * cosA;
          if (u >= u0 && u <= u0 + uw && v >= v0 && v <= v0 + vh) {
            const off = (y * W + x) * 4;
            photo.data[off] = 22;
            photo.data[off + 1] = 22;
            photo.data[off + 2] = 22;
          }
        }
      }
    };
    for (let i = 0; i < 3; i += 1) {
      const u0 = -44 + i * 32;
      paintLocalRect(u0, -14, 22, 4);
      paintLocalRect(u0 + 18, -14, 4, 28);
      if (i > 0) paintLocalRect(u0, -2, 22, 4);
      if (i === 2) {
        paintLocalRect(u0, -14, 4, 28);
        paintLocalRect(u0, 10, 22, 4);
      }
    }
    const found = detectTextAndPlates(photo.data, W, H, W, H, []);
    const hit = found.find((d) => d.rect.x <= cx - 30 && d.rect.x + d.rect.w >= cx + 30 && d.rect.y <= cy && d.rect.y + d.rect.h >= cy);
    expect(hit).toBeDefined();
    expect(hit!.score).toBeGreaterThanOrEqual(1.5);
    expect(hit!.mask).toBeDefined();
  });

  it('keeps high-certainty small oval faces on fine tiles in shade while rejecting context-free low-certainty blobs', () => {
    const logits = new Float32Array(256 * 256 * 6);
    for (let i = 0; i < 256 * 256; i += 1) logits[i * 6] = 4.0; // background
    // High-certainty oval face (22x30, ~500 cells) with minimal hair above on a fineness-3 tile.
    for (let y = 90; y <= 120; y += 1) {
      for (let x = 110; x <= 132; x += 1) {
        const dx = (x - 121) / 11;
        const dy = (y - 105) / 15;
        if (dx * dx + dy * dy <= 1) {
          const off = (y * 256 + x) * 6;
          logits[off] = 0;
          logits[off + 3] = 4.0; // face-skin ~0.92 across 6 classes
        }
      }
    }
    for (let y = 84; y < 90; y += 1) {
      for (let x = 114; x <= 128; x += 1) {
        const off = (y * 256 + x) * 6;
        logits[off] = 0;
        logits[off + 1] = 2.6; // sparse hair above (~0.73)
      }
    }
    // Separate low-certainty context-free warm blob on the right (must be rejected).
    for (let y = 140; y <= 162; y += 1) {
      for (let x = 180; x <= 198; x += 1) {
        const off = (y * 256 + x) * 6;
        logits[off] = 0;
        logits[off + 3] = 2.0; // weak ~0.60, zero hair/body context
      }
    }
    const found = extractFacesFromTileLogits(
      logits,
      { padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 },
      { x: 0, y: 0, w: 800, h: 800, fineness: 3 },
      2400,
      2400,
      2400,
      2400,
    );
    expect(found).toHaveLength(1);
    expect(found[0]!.score).toBeGreaterThanOrEqual(1);
  });

  it('detects distant blurred plates on >1660px previews, stacked dense-over-wide lines, and wide tracked glyphs', () => {
    // 1. Distant blurred 48x13 plate on an 1800x120 preview (> ONE_LOOK_EDGE=1660 so half-res shrinks it below 28x10).
    const wide = makeSolidBuffer(1800, 120, 32, 34, 38);
    fillRectRgba(wide, 860, 52, 48, 13, 236, 236, 236);
    for (let k = 0; k < 7; k += 1) {
      fillRectRgba(wide, 865 + k * 6, 56, 2, 5, 72, 72, 72);
    }
    const plates = detectTextAndPlates(wide.data, wide.width, wide.height, 6000, 400, []);
    const plateHit = plates.find((d) => d.kind === 'plate');
    expect(plateHit).toBeDefined();
    expect(plateHit!.score).toBeGreaterThanOrEqual(1);

    // 2. Dense upper line (14px step) above a wider 3-glyph lower line (28px step) must not poison the lower line.
    const stacked = makeSolidBuffer(320, 200, 242, 240, 236);
    for (let i = 0; i < 10; i += 1) {
      const gx = 44 + i * 14;
      fillRectRgba(stacked, gx, 70, 2, 14, 22, 22, 22);
      fillRectRgba(stacked, gx + 7, 70, 2, 14, 22, 22, 22);
      fillRectRgba(stacked, gx, 70, 9, 2, 22, 22, 22);
    }
    for (let i = 0; i < 3; i += 1) {
      const gx = 54 + i * 28;
      fillRectRgba(stacked, gx, 94, 2, 14, 22, 22, 22);
      fillRectRgba(stacked, gx + 10, 94, 2, 14, 22, 22, 22);
      fillRectRgba(stacked, gx, 94, 12, 2, 22, 22, 22);
      fillRectRgba(stacked, gx, 106, 12, 2, 22, 22, 22);
    }
    const stackedFound = detectTextAndPlates(stacked.data, stacked.width, stacked.height, stacked.width, stacked.height, []);
    expect(stackedFound.some((d) => d.rect.y <= 74 && d.rect.y + d.rect.h >= 82)).toBe(true);
    expect(stackedFound.some((d) => d.rect.y <= 98 && d.rect.y + d.rect.h >= 106 && d.rect.x <= 56 && d.rect.x + d.rect.w >= 120)).toBe(true);

    // 3. Wide tracked-out 6-glyph line (w=20, h=14, gap=13 -> dx=33 > 14*2.15=30.1).
    const tracked = makeSolidBuffer(360, 120, 242, 240, 236);
    for (let i = 0; i < 6; i += 1) {
      const gx = 40 + i * 33;
      fillRectRgba(tracked, gx, 52, 3, 14, 20, 20, 20);
      fillRectRgba(tracked, gx + 8, 52, 3, 14, 20, 20, 20);
      fillRectRgba(tracked, gx + 17, 52, 3, 14, 20, 20, 20);
      fillRectRgba(tracked, gx, 52, 20, 3, 20, 20, 20);
      if (i % 2 === 0) fillRectRgba(tracked, gx, 63, 20, 3, 20, 20, 20);
    }
    const trackedFound = detectTextAndPlates(tracked.data, tracked.width, tracked.height, tracked.width, tracked.height, []);
    expect(trackedFound.some((d) => d.rect.x <= 42 && d.rect.x + d.rect.w >= 222)).toBe(true);
  });

  it('rejects context-free fine-tile ovals and seam-grown fragments, and keeps partial-shadow face masks tight', () => {
    const makeBg = () => {
      const l = new Float32Array(256 * 256 * 6);
      for (let i = 0; i < 256 * 256; i += 1) l[i * 6] = 4.0;
      return l;
    };

    // 1. Context-free warm oval on fineness=3 tile with zero hair/body logits must be rejected.
    const noCtx = makeBg();
    for (let y = 90; y <= 120; y += 1) {
      for (let x = 110; x <= 132; x += 1) {
        const dx = (x - 121) / 11;
        const dy = (y - 105) / 15;
        if (dx * dx + dy * dy <= 1) {
          const off = (y * 256 + x) * 6;
          noCtx[off] = 0;
          noCtx[off + 3] = 6.0; // peak/mean > 0.96, zero hair/body
        }
      }
    }
    expect(extractFacesFromTileLogits(
      noCtx,
      { padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 },
      { x: 400, y: 400, w: 800, h: 800, fineness: 3 },
      2400, 2400, 2400, 2400,
    )).toHaveLength(0);

    // 2. Partial-shadow/sunglasses face (40x50, fill ~0.42) must not bloat mask onto collar below chin.
    const shaded = makeBg();
    for (let y = 60; y < 80; y += 1) {
      for (let x = 100; x <= 140; x += 1) {
        const off = (y * 256 + x) * 6;
        shaded[off] = 0;
        shaded[off + 1] = 4.5; // hair above
      }
    }
    for (let y = 132; y <= 175; y += 1) {
      for (let x = 85; x <= 155; x += 1) {
        const off = (y * 256 + x) * 6;
        shaded[off] = 0;
        shaded[off + 4] = 4.5; // clothes/collar below
      }
    }
    for (let y = 80; y < 130; y += 1) {
      for (let x = 100; x < 140; x += 1) {
        const dx = (x - 119.5) / 20;
        const dy = (y - 104.5) / 25;
        if (dx * dx + dy * dy > 1) continue;
        // Sunglasses band (y=94..104) and shadowed lower-right cheek reduce fill to ~0.42.
        if ((y >= 94 && y <= 104) || (y >= 112 && x >= 118)) continue;
        const off = (y * 256 + x) * 6;
        shaded[off] = 0;
        shaded[off + 3] = 4.5;
      }
    }
    const shadedFound = extractFacesFromTileLogits(
      shaded,
      { padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 },
      { x: 0, y: 0, w: 256, h: 256, fineness: 1 },
      256, 256, 256, 256,
    );
    expect(shadedFound).toHaveLength(1);
    const mask = shadedFound[0]!.mask;
    const opaquePx = mask.alpha.reduce((n, v) => n + (v >= 64 ? 1 : 0), 0);
    // 40x50 ellipse is ~1570 px; tight mask stays well under 2100 px (previously bloated to ~3676 px).
    expect(opaquePx).toBeLessThan(2100);
    expect(shadedFound[0]!.rect.y + shadedFound[0]!.rect.h).toBeLessThanOrEqual(140);

    // 3. Seed starting at x=6 whose hysteresis BFS grows into the interior left seam (x=0) must be discarded.
    const seam = makeBg();
    for (let y = 70; y < 82; y += 1) {
      for (let x = 4; x <= 28; x += 1) {
        const off = (y * 256 + x) * 6;
        seam[off] = 0;
        seam[off + 1] = 4.5;
      }
    }
    for (let y = 116; y <= 145; y += 1) {
      for (let x = 4; x <= 32; x += 1) {
        const off = (y * 256 + x) * 6;
        seam[off] = 0;
        seam[off + 4] = 4.5;
      }
    }
    for (let y = 82; y <= 114; y += 1) {
      for (let x = 6; x <= 26; x += 1) {
        const off = (y * 256 + x) * 6;
        seam[off] = 0;
        seam[off + 3] = 4.5; // seed >= 0.44 starting at x=6
      }
      for (let x = 0; x < 6; x += 1) {
        const off = (y * 256 + x) * 6;
        seam[off] = 2.0;
        seam[off + 3] = 1.4; // soft skin (~0.30) reaching x=0 interior seam
      }
    }
    expect(extractFacesFromTileLogits(
      seam,
      { padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 },
      { x: 400, y: 0, w: 800, h: 800, fineness: 2 },
      1600, 1600, 1600, 1600,
    )).toHaveLength(0);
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

  it('detects tilted 3-char plaques touching a bright wall, attaches 4px lowercase tails, and rejects dark-fabric zipper ticks', () => {
    // 1. 18-degree tilted white plaque "74B" with thin dark inner border touching a bright wall on top and right.
    const W = 380;
    const H = 260;
    const plaque = makeSolidBuffer(W, H, 64, 62, 60);
    // Bright pale wall on top-right half (luma ~215 -> outer drop < 24 on top & right sides).
    fillRectRgba(plaque, 120, 0, W - 120, 140, 218, 216, 214);
    const cx = 190;
    const cy = 128;
    const angle = (18 * Math.PI) / 180;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const u = (x - cx) * cosA + (y - cy) * sinA;
        const v = -(x - cx) * sinA + (y - cy) * cosA;
        if (Math.abs(u) <= 64 && Math.abs(v) <= 30) {
          const onBorder = Math.abs(u) >= 59 || Math.abs(v) >= 26;
          const vCol = onBorder ? 44 : 244;
          const off = (y * W + x) * 4;
          plaque.data[off] = vCol;
          plaque.data[off + 1] = vCol;
          plaque.data[off + 2] = vCol;
        }
      }
    }
    const paintGlyph = (u0: number, v0: number, uw: number, vh: number) => {
      for (let y = 0; y < H; y += 1) {
        for (let x = 0; x < W; x += 1) {
          const u = (x - cx) * cosA + (y - cy) * sinA;
          const v = -(x - cx) * sinA + (y - cy) * cosA;
          if (u >= u0 && u <= u0 + uw && v >= v0 && v <= v0 + vh) {
            const off = (y * W + x) * 4;
            plaque.data[off] = 20;
            plaque.data[off + 1] = 20;
            plaque.data[off + 2] = 20;
          }
        }
      }
    };
    for (let i = 0; i < 3; i += 1) {
      const u0 = -44 + i * 32;
      paintGlyph(u0, -14, 22, 4);
      paintGlyph(u0 + 18, -14, 4, 28);
      if (i > 0) paintGlyph(u0, -2, 22, 4);
      if (i === 2) {
        paintGlyph(u0, -14, 4, 28);
        paintGlyph(u0, 10, 22, 4);
      }
    }
    const plaqueFound = detectTextAndPlates(plaque.data, W, H, W, H, []);
    expect(plaqueFound.some((d) => d.rect.x <= cx - 28 && d.rect.x + d.rect.w >= cx + 28 && d.score >= 1.5)).toBe(true);

    // 2. 4px trailing lowercase letters attach along a confirmed small-print line (Order 01).
    const small = makeSolidBuffer(260, 100, 240, 238, 234);
    for (let i = 0; i < 6; i += 1) {
      const gx = 32 + i * 12;
      fillRectRgba(small, gx, 44, 2, 8, 24, 24, 24);
      fillRectRgba(small, gx + 5, 44, 2, 8, 24, 24, 24);
      fillRectRgba(small, gx, 44, 7, 2, 24, 24, 24);
    }
    // Trailing 4px-tall lowercase "al" at x=104..116
    fillRectRgba(small, 104, 48, 5, 4, 24, 24, 24);
    fillRectRgba(small, 112, 48, 2, 4, 24, 24, 24);
    const smallFound = detectTextAndPlates(small.data, small.width, small.height, small.width, small.height, []);
    expect(smallFound.some((d) => d.rect.x <= 34 && d.rect.x + d.rect.w >= 114)).toBe(true);

    // 3. Low-contrast tiny zipper ticks on dark navy fabric (bg < 105) must not produce a false detection (Order 05).
    const zipper = makeSolidBuffer(320, 120, 56, 60, 74);
    for (let i = 0; i < 16; i += 1) {
      const gx = 30 + i * 9;
      fillRectRgba(zipper, gx, 54, 4, 7, 108, 112, 122);
    }
    expect(detectTextAndPlates(zipper.data, zipper.width, zipper.height, zipper.width, zipper.height, [])).toHaveLength(0);
  });

  it('bridges forehead skin across thick dark sunglasses and requires strong person context on fineness=4 zoom tiles', () => {
    const makeBg = () => {
      const l = new Float32Array(256 * 256 * 6);
      for (let i = 0; i < 256 * 256; i += 1) l[i * 6] = 4.0;
      return l;
    };

    // 1. Face split into forehead (y=76..86) and lower face (y=102..132) by thick black sunglasses (y=87..101).
    const shades = makeBg();
    for (let y = 56; y < 76; y += 1) {
      for (let x = 96; x <= 144; x += 1) {
        const off = (y * 256 + x) * 6;
        shades[off] = 0;
        shades[off + 1] = 4.5; // hair
      }
    }
    for (let y = 134; y <= 178; y += 1) {
      for (let x = 84; x <= 156; x += 1) {
        const off = (y * 256 + x) * 6;
        shades[off] = 0;
        shades[off + 4] = 4.5; // clothes
      }
    }
    for (let y = 76; y <= 86; y += 1) {
      for (let x = 104; x <= 136; x += 1) {
        const off = (y * 256 + x) * 6;
        shades[off] = 0;
        shades[off + 3] = 3.2; // forehead skin above sunglasses
      }
    }
    for (let y = 87; y <= 101; y += 1) {
      for (let x = 100; x <= 140; x += 1) {
        const off = (y * 256 + x) * 6;
        shades[off] = 0;
        shades[off + 5] = 4.0; // dark sunglasses accessory (part of subject, faceProb ~0)
      }
    }
    for (let y = 102; y <= 132; y += 1) {
      for (let x = 102; x <= 138; x += 1) {
        const off = (y * 256 + x) * 6;
        shades[off] = 0;
        shades[off + 3] = 4.5; // cheeks/nose/chin below sunglasses
      }
    }
    const foundShades = extractFacesFromTileLogits(
      shades,
      { padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 },
      { x: 0, y: 0, w: 256, h: 256, fineness: 4 },
      256, 256, 256, 256,
    );
    expect(foundShades).toHaveLength(1);
    // Forehead + sunglasses + lower face must all be covered (rect top <= 78, bottom >= 130).
    expect(foundShades[0]!.rect.y).toBeLessThanOrEqual(78);
    expect(foundShades[0]!.rect.y + foundShades[0]!.rect.h).toBeGreaterThanOrEqual(130);

    // 2. Zoomed fineness=4 warm blob with only fur/hair above and zero clothes/body below (beach-dog class) is rejected.
    const dogZoom = makeBg();
    for (let y = 70; y < 90; y += 1) {
      for (let x = 100; x <= 140; x += 1) {
        const off = (y * 256 + x) * 6;
        dogZoom[off] = 0;
        dogZoom[off + 1] = 4.2; // fur only
      }
    }
    for (let y = 90; y <= 124; y += 1) {
      for (let x = 106; x <= 134; x += 1) {
        const off = (y * 256 + x) * 6;
        dogZoom[off] = 0;
        dogZoom[off + 3] = 4.2;
      }
    }
    expect(extractFacesFromTileLogits(
      dogZoom,
      { padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 },
      { x: 200, y: 200, w: 400, h: 400, fineness: 4 },
      1600, 1600, 1600, 1600,
    )).toHaveLength(0);
  });
});
