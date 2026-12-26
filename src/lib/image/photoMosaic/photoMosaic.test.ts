import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import {
  analyzeSourceThumbnail, applyPhotographicTileTint, applyTilePhotoSwap, buildMosaicGrid,
  columnsForLongEdge, descriptorDistanceSq, extractTargetTileDescriptors, findAlternativePhotosForTile,
  findSmartCropFocus, hitTestMosaicTile, insetTilePixelBox, matchMosaicTiles,
  type MosaicPhotoDescriptor, type MosaicTileShape,
} from './photoMosaicCore';
import { computeMosaicPdfLayout, StreamingRgbPngWriter, streamTiledMosaicPdf } from './photoMosaicPrint';

function makeImg(w: number, h: number, fn: (x: number, y: number) => readonly [number, number, number]): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const [r, g, b] = fn(x, y), o = (y * w + x) * 4;
      rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = 255;
    }
  }
  return rgba;
}

function makePool(count: number): MosaicPhotoDescriptor[] {
  return Array.from({ length: count }, (_, i) => {
    const oklab3x3 = new Float32Array(27);
    const baseL = 0.15 + 0.75 * ((i * 37) % count) / Math.max(1, count - 1);
    const baseA = -0.18 + 0.36 * ((i * 73) % count) / Math.max(1, count - 1);
    const baseB = -0.18 + 0.36 * ((i * 131) % count) / Math.max(1, count - 1);
    const gx = (((i * 19) % 11) - 5) * 0.03, gy = (((i * 29) % 11) - 5) * 0.03;
    for (let ry = 0; ry < 3; ry += 1) {
      for (let rx = 0; rx < 3; rx += 1) {
        const o = (ry * 3 + rx) * 3;
        oklab3x3[o] = Math.max(0.05, Math.min(0.98, baseL + (rx - 1) * gx + (ry - 1) * gy));
        oklab3x3[o + 1] = baseA; oklab3x3[o + 2] = baseB;
      }
    }
    return { photoId: `p-${i.toString()}`, name: `photo-${i.toString()}.jpg`, width: 600, height: 400, cropX: 0.5, cropY: 0.5, oklab3x3 };
  });
}

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((a, c) => a + c.byteLength, 0));
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.byteLength; }
  return out;
}

describe('photoMosaic core matching, geometry, tint, and streaming print writers', () => {
  it('distinguishes 3x3 spatial light gradients, focuses smart crop on detail, and mattes transparent PNGs', () => {
    const left = analyzeSourceThumbnail(makeImg(24, 24, (x) => (x < 12 ? [230, 230, 230] : [25, 25, 25])), 24, 24, 4, 'square');
    const right = analyzeSourceThumbnail(makeImg(24, 24, (x) => (x < 12 ? [25, 25, 25] : [230, 230, 230])), 24, 24, 4, 'square');
    const target = analyzeSourceThumbnail(makeImg(24, 24, (x) => (x < 12 ? [225, 225, 225] : [30, 30, 30])), 24, 24, 4, 'square');
    expect(descriptorDistanceSq(target.oklab3x3, left.oklab3x3)).toBeLessThan(0.01);
    expect(descriptorDistanceSq(target.oklab3x3, right.oklab3x3)).toBeGreaterThan(1.0);

    const wide = makeImg(80, 40, (x, y) => (x >= 56 && x <= 74 && y >= 8 && y <= 32 ? (((x + y) & 1) === 0 ? [220, 70, 50] : [30, 25, 20]) : [140, 140, 140]));
    expect(findSmartCropFocus(wide, 80, 40, 4, 1).cropX).toBeGreaterThan(0.62);

    const dClear = analyzeSourceThumbnail(new Uint8Array(24 * 24 * 4), 24, 24, 4, 'square');
    const dGray = analyzeSourceThumbnail(makeImg(24, 24, () => [128, 128, 128]), 24, 24, 4, 'square');
    expect(descriptorDistanceSq(dClear.oklab3x3, dGray.oklab3x3)).toBeLessThan(0.001);
  });

  it.each<MosaicTileShape>(['square', '3:2', 'hexagon'])('enforces 5-tile spacing, full coverage, non-adjacency at 30 photos, and hit test on %s', (shape) => {
    const targetRgba = makeImg(180, 120, (x, y) => [Math.round((x / 179) * 235) + 10, Math.round((y / 119) * 210) + 20, 130]);
    const { cells, columns, rows } = buildMosaicGrid(1200, 800, shape, 30);
    const tiles = extractTargetTileDescriptors(targetRgba, 180, 120, cells, shape);

    const plan50 = matchMosaicTiles(1200, 800, shape, columns, rows, 0.02, tiles, makePool(50));
    expect(plan50.usedUniqueCount).toBe(50);
    expect(plan50.minSamePhotoDistance).toBeGreaterThanOrEqual(5);

    const plan30 = matchMosaicTiles(1200, 800, shape, columns, rows, 0.02, tiles, makePool(30));
    expect(plan30.usedUniqueCount).toBe(30);
    expect(plan30.minSamePhotoDistance).toBeGreaterThan(1.45);

    const mid = Math.floor(cells.length / 2);
    expect(hitTestMosaicTile(cells, cells[mid]!.cx, cells[mid]!.cy, shape)).toBe(mid);
  });

  it('aligns square and 3:2 tiles to whole pixels without uneven seams at fit and print widths', () => {
    const { cells } = buildMosaicGrid(760, 507, 'square', 46);
    const firstRow = cells.filter((c) => c.row === 0);
    const covered = new Int32Array(760);
    for (const c of firstRow) {
      const box = insetTilePixelBox(c, 760, 507, 0.02);
      expect(Number.isInteger(box.x) && Number.isInteger(box.w)).toBe(true);
      for (let x = box.x; x < box.x + box.w; x += 1) covered[x]! += 1;
    }
    expect(Array.from(covered).every((n) => n === 1)).toBe(true);

    const printBoxes = firstRow.map((c) => insetTilePixelBox(c, 12_000, 8_000, 0.02));
    const gaps = printBoxes.slice(1).map((b, i) => b.x - (printBoxes[i]!.x + printBoxes[i]!.w));
    expect(gaps[0]).toBeGreaterThan(0);
    expect(gaps.every((g) => g === gaps[0])).toBe(true);
  });

  it('swaps tiles safely, keeps tall photos bounded, and tints smoothly from 0', () => {
    const targetRgba = makeImg(120, 90, (x, y) => [x * 2, y * 2, 140]);
    const { cells, columns, rows } = buildMosaicGrid(800, 600, 'square', 24);
    const photos = makePool(180);
    const plan = matchMosaicTiles(800, 600, 'square', columns, rows, 0, extractTargetTileDescriptors(targetRgba, 120, 90, cells, 'square'), photos);
    const tileIdx = Math.floor(cells.length / 2);
    const alts = findAlternativePhotosForTile(plan, photos, tileIdx, 6);
    expect(alts[0]!.respectsSpacing).toBe(true);
    const swapped = applyTilePhotoSwap(plan, photos, tileIdx, alts[0]!.photoIndex, true);
    expect(swapped.assignments[tileIdx]!.manual).toBe(true);
    expect(swapped.minSamePhotoDistance).toBeGreaterThanOrEqual(5);

    for (const shape of ['square', '3:2', 'hexagon'] as const) {
      expect(buildMosaicGrid(649, 4381, shape, columnsForLongEdge(649, 4381, 46, shape)).cells.length).toBeLessThan(650);
    }

    const src = new Uint8Array([80, 90, 100, 255, 140, 130, 120, 255, 60, 70, 80, 255, 190, 180, 170, 255]);
    const t3x3 = Uint8Array.from({ length: 27 }, (_, i) => [230, 110, 60][i % 3]!);
    const untouched = new Uint8Array(src);
    applyPhotographicTileTint(untouched, 2, 2, t3x3, 0);
    expect(Array.from(untouched)).toEqual(Array.from(src));
    const tinted = new Uint8Array(src);
    applyPhotographicTileTint(tinted, 2, 2, t3x3, 0.25);
    expect(tinted[0]!).toBeGreaterThan(src[0]!);
    expect(tinted[2]!).toBeLessThan(src[2]!);
  });

  it('streams multi-strip 300 DPI PNG pixel-exact and enforces the 20,000 px ceiling', async () => {
    expect(() => new StreamingRgbPngWriter({ width: 20_001, height: 100, onChunk: () => undefined })).toThrow();
    const width = 48, height = 36, chunks: Uint8Array[] = [];
    const writer = new StreamingRgbPngWriter({ width, height, dpi: 300, onChunk: (c) => { chunks.push(c); } });
    await writer.init();
    const expected = new Uint8Array(width * height * 4);
    for (let sy = 0; sy < height; sy += 12) {
      const strip = new Uint8Array(width * 12 * 4);
      for (let y = 0; y < 12; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const gy = sy + y, s = (y * width + x) * 4, e = (gy * width + x) * 4;
          const r = (x * 5 + gy * 3) & 0xff, g = (gy * 7 + 19) & 0xff, b = ((x ^ gy) * 9) & 0xff;
          strip[s] = expected[e] = r; strip[s + 1] = expected[e + 1] = g; strip[s + 2] = expected[e + 2] = b; strip[s + 3] = expected[e + 3] = 255;
        }
      }
      await writer.pushRgbaStrip(strip, 12);
    }
    await writer.finish();
    const bytes = concat(chunks);
    const decoded = PNG.sync.read(Buffer.from(bytes));
    expect(Buffer.compare(decoded.data, Buffer.from(expected))).toBe(0);
    expect(new TextDecoder('latin1').decode(bytes)).toContain('pHYs');
  });

  it('streams ISO A2/A1 300 DPI tiled PDFs immediately and aborts cleanly', async () => {
    const a2 = computeMosaicPdfLayout('a2', 2000, 3000, 300, 10);
    expect(a2.pageWidthMm).toBe(420); expect(a2.pageHeightMm).toBe(594); expect(a2.artworkHeightPx).toBeGreaterThan(6000);
    const a1 = computeMosaicPdfLayout('a1', 3000, 2000, 300, 10);
    expect(a1.pageWidthMm).toBe(841); expect(a1.pageHeightMm).toBe(594);

    const layout = computeMosaicPdfLayout('a2', 1200, 900, 72, 10);
    const fakeJpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);
    const chunks: Uint8Array[] = [];
    let chunksAtStrip1 = 0;
    await streamTiledMosaicPdf({
      layout, stripHeightPx: 300, onChunk: (c) => { chunks.push(c); },
      renderStripJpeg: async (idx) => { if (idx === 1) chunksAtStrip1 = chunks.length; return fakeJpeg; },
    });
    expect(chunksAtStrip1).toBeGreaterThan(5);
    const pdf = new TextDecoder('latin1').decode(concat(chunks));
    expect(pdf.startsWith('%PDF-1.7\n')).toBe(true);
    expect(pdf).toContain('/ICCBased 5 0 R');
    expect(pdf).toContain('/Im1 7 0 R');
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);

    const ctrl = new AbortController();
    await expect(streamTiledMosaicPdf({
      layout, stripHeightPx: 256, signal: ctrl.signal, onChunk: () => undefined,
      renderStripJpeg: async () => { ctrl.abort(); return fakeJpeg; },
    })).rejects.toThrow();
  });
});
