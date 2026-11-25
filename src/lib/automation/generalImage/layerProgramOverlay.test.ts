import { describe, expect, it } from 'vitest';
import {
  GENERAL_IMAGE_SCENE_OVERLAY_ASSET_ID,
  renderNumberedPartsOverlayPreview,
  renderNumberedPartsOverlayRaster,
} from './layerProgramOverlay';

function makeFlatRgba(width: number, height: number, r: number, g: number, b: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return data;
}

describe('layerProgramOverlay', () => {
  it('draws numbered bounding boxes and pills onto a copy without mutating source pixels', () => {
    const sourceData = makeFlatRgba(128, 96, 240, 240, 240);
    const snapshot = sourceData.slice();
    const raster = renderNumberedPartsOverlayRaster(
      { width: 128, height: 96, data: sourceData },
      [
        { pick: 1, box: { left: 1000, top: 1000, right: 5000, bottom: 8000 } },
        { pick: 2, box: { left: 6000, top: 2000, right: 9000, bottom: 7000 } },
      ],
    );
    expect(raster).not.toBeNull();
    expect(sourceData).toEqual(snapshot);
    let changed = 0;
    for (let i = 0; i < raster!.data.length; i += 4) {
      if (raster!.data[i] !== snapshot[i] || raster!.data[i + 1] !== snapshot[i + 1] || raster!.data[i + 2] !== snapshot[i + 2]) {
        changed += 1;
      }
    }
    expect(changed).toBeGreaterThan(80);
  });

  it('produces a valid PNG preview with assetId scene-numbered-parts and skips full-frame-only fallbacks', () => {
    const source = { width: 96, height: 96, data: makeFlatRgba(96, 96, 200, 200, 200) };
    expect(
      renderNumberedPartsOverlayPreview(source, [
        { pick: 1, id: 'whole-photo', kind: 'backdrop', label: 'Whole photo', box: { left: 0, top: 0, right: 10_000, bottom: 10_000 }, reliable: true },
      ]),
    ).toBeNull();

    const preview = renderNumberedPartsOverlayPreview(source, [
      { pick: 1, id: 'product', kind: 'product', label: 'Product', box: { left: 2000, top: 1500, right: 8000, bottom: 8500 }, reliable: true },
      { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Backdrop', box: { left: 0, top: 0, right: 10_000, bottom: 10_000 }, reliable: true },
    ]);
    expect(preview).not.toBeNull();
    expect(preview!.assetId).toBe(GENERAL_IMAGE_SCENE_OVERLAY_ASSET_ID);
    expect(preview!.role).toBe('source');
    expect(preview!.dataUrl.startsWith('data:image/png;base64,')).toBe(true);
  });
});
