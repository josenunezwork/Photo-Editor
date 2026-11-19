import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { compositeWithInwardMaskLock } from '@/lib/automation/generalImage/pixelLock';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { resamplePermissionMaskAlpha8 } from '@/lib/automation/generalImage/wholePhotoScale';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createGeneralImageCanvasPort } from './generalImageCanvasHost';

function createTestHost(docWidth: number, docHeight: number, baseRgba: Uint8Array) {
  const layerBuffers = new Map<string, { width: number; height: number; offset: { x: number; y: number }; data: Uint8Array }>();
  const docWitness = Object.freeze(Object.create(null));

  const readRect = (
    doc: { width: number; height: number; layers: readonly Layer[] },
    rect: { x: number; y: number; w: number; h: number },
  ): Uint8Array => {
    const out = new Uint8Array(rect.w * rect.h * 4);
    if (doc.layers.some(layer => layer.id === 'base' && layer.visible)) {
      for (let ry = 0; ry < rect.h; ry += 1) {
        const srcStart = ((rect.y + ry) * docWidth + rect.x) * 4;
        out.set(baseRgba.subarray(srcStart, srcStart + rect.w * 4), ry * rect.w * 4);
      }
    }
    for (const layer of doc.layers) {
      if (!layer.visible || layer.id === 'base' || layer.type !== 'raster') continue;
      const buf = layerBuffers.get(layer.id);
      if (!buf) continue;
      const ox = Math.round(layer.offset.x);
      const oy = Math.round(layer.offset.y);
      const ix0 = Math.max(rect.x, ox);
      const iy0 = Math.max(rect.y, oy);
      const ix1 = Math.min(rect.x + rect.w, ox + buf.width);
      const iy1 = Math.min(rect.y + rect.h, oy + buf.height);
      for (let y = iy0; y < iy1; y += 1) {
        for (let x = ix0; x < ix1; x += 1) {
          const sIdx = ((y - oy) * buf.width + (x - ox)) * 4;
          const sA = buf.data[sIdx + 3]!;
          if (sA === 0) continue;
          const dIdx = ((y - rect.y) * rect.w + (x - rect.x)) * 4;
          out[dIdx] = buf.data[sIdx]!;
          out[dIdx + 1] = buf.data[sIdx + 1]!;
          out[dIdx + 2] = buf.data[sIdx + 2]!;
          out[dIdx + 3] = sA;
        }
      }
    }
    return out;
  };

  const compositor = {
    readCompositePixelsSrgb: vi.fn((doc: { width: number; height: number; layers: readonly Layer[] }) => ({
      width: docWidth,
      height: docHeight,
      data: readRect(doc, { x: 0, y: 0, w: docWidth, h: docHeight }),
    })),
    readCompositeRegionPixelsSrgb: vi.fn((doc: { width: number; height: number; layers: readonly Layer[] }, rect: { x: number; y: number; w: number; h: number }) => ({
      width: rect.w,
      height: rect.h,
      data: readRect(doc, rect),
    })),
    captureDocumentResourceWitness: vi.fn(() => docWitness),
    documentResourceWitnessMatches: vi.fn(() => true),
    captureLayerResourceWitness: vi.fn((layerId: string) =>
      layerId === 'base' || layerBuffers.has(layerId) ? Object.freeze({ layerId }) : null,
    ),
    layerResourceWitnessMatches: vi.fn((witness: { layerId: string }) =>
      witness.layerId === 'base' || layerBuffers.has(witness.layerId),
    ),
  };

  const bridge: LayerResourceBridge = {
    installLayerPixelsChecked: vi.fn((layer, width, height, data) => {
      layerBuffers.set(layer.id, { width, height, offset: { ...layer.offset }, data: data.slice() });
      return true;
    }),
    disposeLayer: vi.fn((layerId) => {
      layerBuffers.delete(layerId);
    }),
  } as unknown as LayerResourceBridge;

  const baseLayer = createRasterLayer({ id: 'base', name: 'Background', width: docWidth, height: docHeight });
  const doc = createDocument({
    id: 'doc-lock',
    name: 'Lockers',
    width: docWidth,
    height: docHeight,
    layers: [baseLayer],
    activeLayerId: 'base',
  });
  useEditorStore.getState().setDocument(doc);
  useEditorStore.setState({ resourceBridge: bridge });

  const port = createGeneralImageCanvasPort({
    compositor: () => compositor as unknown as import('@/engine/Compositor').Compositor,
    generation: () => 1,
  });

  return { port, layerBuffers, readRect, doc };
}

describe('GeneralImageCanvasHost Keep pixel lock', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('writes 0 pixels outside the approved mask on a downscaled 1380x698 -> 1376x695 -> 1380x698 Keep', async () => {
    const docW = 1380;
    const docH = 698;
    const base = new Uint8Array(docW * docH * 4);
    const docMaskAlpha8 = new Uint8Array(docW * docH);
    for (let y = 0; y < docH; y += 1) {
      for (let x = 0; x < docW; x += 1) {
        const off = (y * docW + x) * 4;
        base[off] = 80 + (x % 20);
        base[off + 1] = 82 + (y % 20);
        base[off + 2] = 78;
        base[off + 3] = 255;
      }
    }
    for (let y = 120; y < 560; y += 1) {
      for (let x = 200; x < 1100; x += 1) {
        if ((x - 200) % 90 < 60 && (y - 120) % 110 < 80) {
          docMaskAlpha8[y * docW + x] = 255;
          const off = (y * docW + x) * 4;
          base[off] = 40;
          base[off + 1] = 45;
          base[off + 2] = 52;
        }
      }
    }

    const { port, layerBuffers } = createTestHost(docW, docH, base);
    const signal = new AbortController().signal;
    const captured = await port.capture(signal, {
      selection: 'ignore',
      providerTarget: { provider: 'gemini', model: 'gemini-nano-banana-2.1', executionRevision: 'gemini-image-jpeg-v4' },
    });
    expect(captured).not.toBeNull();
    expect(captured!.scaledPhoto?.downscaled).toBe(true);
    const reqW = captured!.asset.width;
    const reqH = captured!.asset.height;
    expect(reqW).toBe(1376);
    expect(reqH).toBe(695);

    const workingSource = decodeGeneralImagePixels(captured!.asset)!;
    const workingMaskAlpha8 = resamplePermissionMaskAlpha8(docMaskAlpha8, docW, docH, reqW, reqH);
    const workingMaskRgba = new Uint8Array(reqW * reqH * 4);
    const rawCandidate = new Uint8Array(workingSource);
    for (let i = 0; i < reqW * reqH; i += 1) {
      if (workingMaskAlpha8[i]! > 0) {
        workingMaskRgba[i * 4 + 3] = 255;
        rawCandidate[i * 4] = 170;
        rawCandidate[i * 4 + 1] = 135;
        rawCandidate[i * 4 + 2] = 95;
      }
    }
    const lockedWorking = compositeWithInwardMaskLock(workingSource, rawCandidate, workingMaskRgba, reqW, reqH);
    const candidatePixels = encodeGeneralImagePixels(reqW, reqH, lockedWorking.pixels)!;
    const permissionMaskPixels = encodeGeneralImagePixels(reqW, reqH, workingMaskRgba)!;

    // Resample working mask back to full document resolution to independently verify what Keep wrote.
    const expectedDocMask = resamplePermissionMaskAlpha8(workingMaskAlpha8, reqW, reqH, docW, docH);

    const pub = await port.publish({
      binding: captured!.binding,
      pixels: candidatePixels,
      name: 'Locked pane edit',
      form: 'replacement',
      permissionMask: permissionMaskPixels,
      signal,
    });
    expect(pub.status).toBe('published');
    if (pub.status !== 'published') return;

    const installed = layerBuffers.get(pub.layerId)!;
    expect(installed).toBeDefined();

    // Independent verification over the installed layer pixels: 0 pixels changed outside expectedDocMask.
    let outsideChanged = 0;
    let insideChanged = 0;
    for (let y = 0; y < installed.height; y += 1) {
      const docY = installed.offset.y + y;
      for (let x = 0; x < installed.width; x += 1) {
        const docX = installed.offset.x + x;
        const localOff = (y * installed.width + x) * 4;
        const inside = expectedDocMask[docY * docW + docX]! > 0;
        if (!inside) {
          if (pub.form === 'overlay') {
            if (installed.data[localOff + 3]! !== 0) outsideChanged += 1;
          } else {
            const origOff = (docY * docW + docX) * 4;
            if (
              installed.data[localOff] !== base[origOff]
              || installed.data[localOff + 1] !== base[origOff + 1]
              || installed.data[localOff + 2] !== base[origOff + 2]
              || installed.data[localOff + 3] !== base[origOff + 3]
            ) {
              outsideChanged += 1;
            }
          }
        } else if (pub.form === 'overlay' && installed.data[localOff + 3]! > 0) {
          insideChanged += 1;
        }
      }
    }
    expect(outsideChanged).toBe(0);
    expect(insideChanged).toBeGreaterThan(1000);
  });

  it('refuses Keep with a plain reason and writes nothing to document or History when outside pixels are modified', async () => {
    const docW = 32;
    const docH = 32;
    const base = new Uint8Array(docW * docH * 4);
    for (let i = 0; i < docW * docH; i += 1) {
      base.set([90, 100, 110, 255], i * 4);
    }
    const { port, layerBuffers } = createTestHost(docW, docH, base);
    const signal = new AbortController().signal;
    const captured = await port.capture(signal, { selection: 'ignore' });
    expect(captured).not.toBeNull();

    const maskRgba = new Uint8Array(docW * docH * 4);
    for (let y = 8; y < 24; y += 1) {
      for (let x = 8; x < 24; x += 1) {
        maskRgba[(y * docW + x) * 4 + 3] = 255;
      }
    }

    // Tampered candidate changes (2, 2) strictly OUTSIDE the mask by 1/255.
    const tampered = new Uint8Array(base);
    tampered[(12 * docW + 12) * 4] = 200; // valid inside edit
    tampered[(2 * docW + 2) * 4] = 91; // 1/255 outside violation

    const pub = await port.publish({
      binding: captured!.binding,
      pixels: encodeGeneralImagePixels(docW, docH, tampered)!,
      name: 'Tampered edit',
      form: 'replacement',
      permissionMask: encodeGeneralImagePixels(docW, docH, maskRgba)!,
      signal,
    });
    expect(pub).toEqual({ status: 'invalid', reason: PIXEL_LOCK_COPY.keepOutsideViolation });
    expect(layerBuffers.size).toBe(0);
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});
