import { describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import {
  buildBeforeAfterOverviewSheet,
  buildMultiCandidateOverviewSheet,
  buildRegionOverviewSheet,
  decodePngDataUrlSync,
  downsampleOverviewPng,
  GENERAL_IMAGE_OVERVIEW_DIVIDER_PX,
  GENERAL_IMAGE_OVERVIEW_LABEL_BAND_PX,
  GENERAL_IMAGE_OVERVIEW_PANEL_MAX_EDGE,
  GENERAL_IMAGE_OVERVIEW_SINGLE_MAX_EDGE,
} from './overviewSheet';

function makePngDataUrl(width: number, height: number, fill: readonly [number, number, number, number]): string {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = fill[0];
    data[i + 1] = fill[1];
    data[i + 2] = fill[2];
    data[i + 3] = fill[3];
  }
  const png = encodeRgba8Png({ width, height, data });
  return `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
}

describe('overviewSheet compact overview builders', () => {
  it('downsamples large PNG overviews to at most 384 px and leaves smaller PNGs untouched', () => {
    const big = makePngDataUrl(512, 256, [20, 80, 140, 255]);
    const compact = downsampleOverviewPng(big);
    expect(compact).not.toBeNull();
    expect(compact!.width).toBe(GENERAL_IMAGE_OVERVIEW_SINGLE_MAX_EDGE);
    expect(compact!.height).toBe(192);
    const decoded = decodePngDataUrlSync(compact!.dataUrl)!;
    expect(decoded.width).toBe(384);
    expect(decoded.height).toBe(192);
    expect([decoded.data[0], decoded.data[1], decoded.data[2], decoded.data[3]]).toEqual([20, 80, 140, 255]);

    // Memoization produces byte-identical output for prompt caching.
    expect(downsampleOverviewPng(big)).toBe(compact);
    // Already small previews are not re-encoded.
    expect(downsampleOverviewPng(makePngDataUrl(320, 320, [10, 20, 30, 255]))).toBeNull();
    // Non-PNG synthetic fixtures return null cleanly.
    expect(downsampleOverviewPng('data:image/png;base64,c291cmNl')).toBeNull();
  });

  it('builds a single side-by-side BEFORE/AFTER overview sheet fitting within 512 px width for downsampled photos', () => {
    const before = makePngDataUrl(512, 512, [200, 40, 40, 255]);
    const after = makePngDataUrl(512, 512, [40, 60, 210, 255]);
    const sheet = buildBeforeAfterOverviewSheet(before, after);
    expect(sheet).not.toBeNull();
    expect(sheet!.native).toBe(false);
    expect(sheet!.panelWidth).toBe(GENERAL_IMAGE_OVERVIEW_PANEL_MAX_EDGE);
    expect(sheet!.panelHeight).toBe(GENERAL_IMAGE_OVERVIEW_PANEL_MAX_EDGE);
    expect(sheet!.width).toBe(GENERAL_IMAGE_OVERVIEW_PANEL_MAX_EDGE * 2 + GENERAL_IMAGE_OVERVIEW_DIVIDER_PX);
    expect(sheet!.width).toBeLessThanOrEqual(512);
    expect(sheet!.height).toBe(GENERAL_IMAGE_OVERVIEW_PANEL_MAX_EDGE + GENERAL_IMAGE_OVERVIEW_LABEL_BAND_PX);
    // Verify left panel carries BEFORE color and right panel carries AFTER color.
    const decoded = decodePngDataUrlSync(sheet!.dataUrl)!;
    const leftPixelOffset = ((GENERAL_IMAGE_OVERVIEW_LABEL_BAND_PX + 10) * decoded.width + 10) * 4;
    const rightPixelOffset = ((GENERAL_IMAGE_OVERVIEW_LABEL_BAND_PX + 10) * decoded.width + sheet!.panelWidth + GENERAL_IMAGE_OVERVIEW_DIVIDER_PX + 10) * 4;
    expect(Array.from(decoded.data.subarray(leftPixelOffset, leftPixelOffset + 4))).toEqual([200, 40, 40, 255]);
    expect(Array.from(decoded.data.subarray(rightPixelOffset, rightPixelOffset + 4))).toEqual([40, 60, 210, 255]);
    // Byte-identical across repeated calls for prompt caching.
    expect(buildBeforeAfterOverviewSheet(before, after)).toBe(sheet);
  });

  it('centers different aspect ratios in their own panels without stretching', () => {
    const before = makePngDataUrl(120, 40, [200, 40, 40, 255]);
    const after = makePngDataUrl(40, 120, [40, 60, 210, 255]);
    const sheet = buildBeforeAfterOverviewSheet(before, after)!;
    const { data, width } = decodePngDataUrlSync(sheet.dataUrl)!;
    const right = sheet.panelWidth + GENERAL_IMAGE_OVERVIEW_DIVIDER_PX;
    const pixel = (x: number, y: number) => Array.from(data.subarray(4 * (y * width + x), 4 * (y * width + x) + 4));
    expect(pixel(15, GENERAL_IMAGE_OVERVIEW_LABEL_BAND_PX + 5)).toEqual([28, 28, 32, 255]);
    expect(pixel(15, GENERAL_IMAGE_OVERVIEW_LABEL_BAND_PX + 55)).toEqual([200, 40, 40, 255]);
    expect(pixel(right + 15, GENERAL_IMAGE_OVERVIEW_LABEL_BAND_PX + 55)).toEqual([28, 28, 32, 255]);
    expect(pixel(right + 55, GENERAL_IMAGE_OVERVIEW_LABEL_BAND_PX + 55)).toEqual([40, 60, 210, 255]);
  });

  it('keeps small images at 100% native pixels in a single side-by-side sheet when keepNative is true', () => {
    const before = makePngDataUrl(320, 320, [100, 100, 100, 255]);
    const after = makePngDataUrl(320, 320, [150, 150, 150, 255]);
    const sheet = buildBeforeAfterOverviewSheet(before, after, { keepNative: true });
    expect(sheet).not.toBeNull();
    expect(sheet!.native).toBe(true);
    expect(sheet!.panelWidth).toBe(320);
    expect(sheet!.panelHeight).toBe(320);
    expect(sheet!.width).toBe(320 * 2 + GENERAL_IMAGE_OVERVIEW_DIVIDER_PX);
  });

  it('packs 2..4 region overlays into one compact labeled grid sheet', () => {
    const overlays = [
      { assetId: 'region_1_1', dataUrl: makePngDataUrl(512, 256, [255, 0, 0, 255]) },
      { assetId: 'region_1_2', dataUrl: makePngDataUrl(512, 256, [0, 255, 0, 255]) },
      { assetId: 'region_1_3', dataUrl: makePngDataUrl(512, 256, [0, 0, 255, 255]) },
      { assetId: 'region_1_4', dataUrl: makePngDataUrl(512, 256, [255, 255, 0, 255]) },
    ];
    const sheet = buildRegionOverviewSheet(overlays);
    expect(sheet).not.toBeNull();
    expect(sheet!.columns).toBe(2);
    expect(sheet!.rows).toBe(2);
    expect(sheet!.width).toBeLessThanOrEqual(512);
    expect(sheet!.overlayIds).toEqual(['region_1_1', 'region_1_2', 'region_1_3', 'region_1_4']);
    expect(buildRegionOverviewSheet(overlays.slice(0, 1))).toBeNull();
  });

  it('packs ORIG plus 2..3 labelled candidates (A/B/C) into one compact contact sheet <= 512 px wide', () => {
    const source = { assetId: 'source', dataUrl: makePngDataUrl(512, 384, [30, 30, 30, 255]) };
    const candidates = [
      { label: 'A' as const, assetId: 'candidate-1', dataUrl: makePngDataUrl(512, 384, [210, 40, 40, 255]) },
      { label: 'B' as const, assetId: 'candidate-2', dataUrl: makePngDataUrl(512, 384, [40, 200, 50, 255]) },
      { label: 'C' as const, assetId: 'candidate-3', dataUrl: makePngDataUrl(512, 384, [40, 70, 220, 255]) },
    ];
    const sheet = buildMultiCandidateOverviewSheet(source, candidates);
    expect(sheet).not.toBeNull();
    expect(sheet!.columns).toBe(2);
    expect(sheet!.rows).toBe(2);
    expect(sheet!.width).toBeLessThanOrEqual(512);
    expect(sheet!.panels.map(panel => `${panel.label}:${panel.assetId}`)).toEqual([
      'ORIG:source',
      'A:candidate-1',
      'B:candidate-2',
      'C:candidate-3',
    ]);
    // Verify each quadrant carries its own pixels.
    const decoded = decodePngDataUrlSync(sheet!.dataUrl)!;
    const cellFullHeight = sheet!.cellHeight + GENERAL_IMAGE_OVERVIEW_LABEL_BAND_PX;
    const sampleCell = (col: number, row: number) => {
      const x = col * (sheet!.cellWidth + GENERAL_IMAGE_OVERVIEW_DIVIDER_PX) + 12;
      const y = row * (cellFullHeight + GENERAL_IMAGE_OVERVIEW_DIVIDER_PX) + GENERAL_IMAGE_OVERVIEW_LABEL_BAND_PX + 12;
      const off = (y * decoded.width + x) * 4;
      return Array.from(decoded.data.subarray(off, off + 4));
    };
    expect(sampleCell(0, 0)).toEqual([30, 30, 30, 255]);
    expect(sampleCell(1, 0)).toEqual([210, 40, 40, 255]);
    expect(sampleCell(0, 1)).toEqual([40, 200, 50, 255]);
    expect(sampleCell(1, 1)).toEqual([40, 70, 220, 255]);
    // Memoized output is byte-identical for prompt caching.
    expect(buildMultiCandidateOverviewSheet(source, candidates)).toBe(sheet);
    // Rejects < 2 candidates.
    expect(buildMultiCandidateOverviewSheet(source, candidates.slice(0, 1))).toBeNull();
  });
});
