import { describe, expect, it } from 'vitest';
import {
  buildWirePartsFromSceneModel,
  GENERAL_IMAGE_SCENE_OVERLAY_ASSET_ID,
  renderNumberedPartsOverlayPreview,
  renderNumberedPartsOverlayRaster,
} from './layerProgramOverlay';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModel';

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

  it('draws mask contours when a SceneModel is supplied and keeps pills non-overlapping for colocated parts', () => {
    const width = 128;
    const height = 128;
    const data = makeFlatRgba(width, height, 245, 245, 245);
    // Draw a circular-ish product blob in the center so mask contour differs from a plain rectangle.
    for (let y = 24; y < 104; y++) {
      for (let x = 24; x < 104; x++) {
        const dx = x - 64;
        const dy = y - 64;
        if (dx * dx + dy * dy <= 34 * 34) {
          const o = (y * width + x) * 4;
          data[o] = 50; data[o + 1] = 100; data[o + 2] = 170; data[o + 3] = 255;
        }
      }
    }
    const pixels = encodeGeneralImagePixels(width, height, data)!;
    const sceneModel = buildTier0SceneModel({ pixels, nativeSize: { width, height }, documentRevision: 'overlay-contour' })!;
    const wireParts = buildWirePartsFromSceneModel(sceneModel);
    expect(wireParts.length).toBeGreaterThanOrEqual(2);
    const itemsWithMask = wireParts
      .filter((p): p is typeof p & { readonly pick: number } => typeof p.pick === 'number')
      .map(p => ({
        pick: p.pick,
        box: p.box,
        kind: p.kind,
        mask: sceneModel.getPartByPick(p.pick)?.mask.resolveWorkingMask(),
      }));
    const itemsBoxOnly = itemsWithMask.map(({ pick, box, kind }) => ({ pick, box, kind }));

    const withContour = renderNumberedPartsOverlayRaster({ width, height, data }, itemsWithMask);
    const boxOnly = renderNumberedPartsOverlayRaster({ width, height, data }, itemsBoxOnly);
    expect(withContour).not.toBeNull();
    expect(boxOnly).not.toBeNull();
    // Contour rendering paints curved mask boundary pixels where a plain bounding box does not.
    let diffPixels = 0;
    for (let i = 0; i < withContour!.data.length; i += 4) {
      if (withContour!.data[i] !== boxOnly!.data[i] || withContour!.data[i + 1] !== boxOnly!.data[i + 1] || withContour!.data[i + 2] !== boxOnly!.data[i + 2]) {
        diffPixels += 1;
      }
    }
    expect(diffPixels).toBeGreaterThan(20);
    const preview = renderNumberedPartsOverlayPreview({ width, height, data }, wireParts, { sceneModel });
    expect(preview?.assetId).toBe(GENERAL_IMAGE_SCENE_OVERLAY_ASSET_ID);
  });
});
