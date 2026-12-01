import { vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createGeneralImageCanvasPort } from '@/ui/canvas/agent/generalImage/generalImageCanvasHost';

export function createLargeDocumentHost(docWidth: number, docHeight: number, baseRgba: Uint8Array) {
  const installedRasters = new Map<string, { width: number; height: number; data: Uint8Array }>();
  const uploadedMasks = new Map<string, Float32Array>();
  const maskSizes = new Map<string, { width: number; height: number }>();
  const disposedLayers: string[] = [];
  const docWitness = Object.freeze(Object.create(null));

  const readRect = (rect: { x: number; y: number; w: number; h: number }): Uint8Array => {
    const out = new Uint8Array(rect.w * rect.h * 4);
    const rowBytes = rect.w * 4;
    for (let ry = 0; ry < rect.h; ry += 1) {
      const srcOff = ((rect.y + ry) * docWidth + rect.x) * 4;
      out.set(baseRgba.subarray(srcOff, srcOff + rowBytes), ry * rowBytes);
    }
    return out;
  };

  const compositor = {
    caps: { maxTextureSize: 16_384 },
    readCompositePixelsSrgb: vi.fn(() => ({ width: docWidth, height: docHeight, data: baseRgba })),
    readCompositeRegionPixelsSrgb: vi.fn((_doc: unknown, rect: { x: number; y: number; w: number; h: number }) => ({
      width: rect.w,
      height: rect.h,
      data: readRect(rect),
    })),
    readCompositeRegionPixelsSrgbAsync: vi.fn(async (_doc: unknown, rect: { x: number; y: number; w: number; h: number }) => ({
      width: rect.w,
      height: rect.h,
      data: readRect(rect),
    })),
    captureDocumentResourceWitness: vi.fn(() => docWitness),
    documentResourceWitnessMatches: vi.fn(() => true),
    captureLayerResourceWitness: vi.fn((layerId: string) =>
      layerId === 'base' || installedRasters.has(layerId) || uploadedMasks.has(layerId)
        ? Object.freeze({ layerId })
        : null,
    ),
    layerResourceWitnessMatches: vi.fn((witness: { layerId: string }) =>
      witness.layerId === 'base' || installedRasters.has(witness.layerId) || uploadedMasks.has(witness.layerId),
    ),
    layerResourceAbsent: vi.fn((id: string) => !installedRasters.has(id) && !uploadedMasks.has(id)),
  };

  const bridge: LayerResourceBridge = {
    installLayerPixelsChecked: vi.fn((layer, width, height, data) => {
      installedRasters.set(layer.id, { width, height, data: data.slice() });
      return true;
    }),
    installLayerPixelsCheckedAsync: vi.fn(async (layer, width, height, data) => {
      installedRasters.set(layer.id, { width, height, data: data.slice() });
      return true;
    }),
    createMask: vi.fn(),
    uploadMask: vi.fn((layerId: string, width: number, height: number, mask: Float32Array) => {
      maskSizes.set(layerId, { width, height });
      uploadedMasks.set(layerId, mask.slice());
    }),
    captureDrawableTiles: vi.fn((layerId: string, _kind: string, _owner: string,
      rects: readonly { x: number; y: number; width: number; height: number }[]) => {
      const mask = uploadedMasks.get(layerId);
      const size = maskSizes.get(layerId);
      if (!mask || !size) return [];
      return rects.map(rect => {
        const glY = size.height - rect.y - rect.height;
        const data = new Uint8Array(rect.width * rect.height * 4);
        for (let y = 0; y < rect.height; y += 1) {
          const srcRow = (glY + y) * size.width + rect.x;
          const dstRow = y * rect.width;
          for (let x = 0; x < rect.width; x += 1) {
            const v = Math.round(mask[srcRow + x]! * 255);
            const p = (dstRow + x) * 4;
            data[p] = v;
            data[p + 1] = v;
            data[p + 2] = v;
            data[p + 3] = 255;
          }
        }
        return { ...rect, glY, storage: 'rgba8', role: 'resource-mask', data };
      });
    }),
    disposeLayer: vi.fn((layerId: string) => {
      disposedLayers.push(layerId);
      installedRasters.delete(layerId);
      uploadedMasks.delete(layerId);
      maskSizes.delete(layerId);
    }),
  } as unknown as LayerResourceBridge;

  const baseLayer = createRasterLayer({ id: 'base', name: 'Source', width: docWidth, height: docHeight });
  const originalDoc = createDocument({
    id: `doc-${docWidth}x${docHeight}`,
    name: 'HighMP',
    width: docWidth,
    height: docHeight,
    layers: [baseLayer],
    activeLayerId: 'base',
  });
  useEditorStore.getState().setDocument(originalDoc);
  useEditorStore.setState({ resourceBridge: bridge });

  const port = createGeneralImageCanvasPort({
    compositor: () => compositor as unknown as import('@/engine/Compositor').Compositor,
    generation: () => 1,
  });

  return { port, compositor, originalDoc, installedRasters, uploadedMasks, disposedLayers };
}

export function makeLargeRgba(width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const row = y * width * 4;
    const g = 90 + (y & 63);
    for (let x = 0; x < width; x += 1) {
      const p = row + x * 4;
      data[p] = 110 + (x & 63);
      data[p + 1] = g;
      data[p + 2] = 130;
      data[p + 3] = 255;
    }
  }
  return data;
}
