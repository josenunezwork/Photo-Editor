import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import * as pixelLockModule from '@/lib/automation/generalImage/pixelLock';
import {
  compositeWithInwardMaskLock,
  createCanonicalApprovedRegion,
  deriveWorkingMaskFromCanonicalRegion,
  generalImageResultScopeSentence,
  verifyCanonicalApprovedRegion,
} from '@/lib/automation/generalImage/pixelLock';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { forgetFullResolutionUpgrade, registerPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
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
    layerResourceAbsent: vi.fn((id: string) => !layerBuffers.has(id)),
  };

  const bridge: LayerResourceBridge = {
    installLayerPixelsChecked: vi.fn((layer, width, height, data) => {
      layerBuffers.set(layer.id, { width, height, offset: { ...layer.offset }, data: data.slice() });
      return true;
    }),
    createMask: vi.fn(),
    uploadMask: vi.fn(),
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

  /** A canvas view makes one port for as long as it is mounted; mounting again makes another over the same editor. */
  const mountPort = () => createGeneralImageCanvasPort({
    compositor: () => compositor as unknown as import('@/engine/Compositor').Compositor,
    generation: () => 1,
  });
  const port = mountPort();

  return { port, mountPort, layerBuffers, readRect, doc };
}

describe('GeneralImageCanvasHost Keep pixel lock', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('captures the decoded original instead of the progressive opening preview', async () => {
    const base = Uint8Array.of(10, 20, 30, 255);
    const { port, doc } = createTestHost(1, 1, base);
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    registerPendingFullResolutionUpgrade(doc.id, pending);
    try {
      const result = port.capture(new AbortController().signal);
      base.set([91, 93, 95, 255]);
      finish();
      const capture = await result;
      expect(decodeGeneralImagePixels(capture!.asset)).toEqual(base);
      expect(capture?.binding).toMatchObject({ documentId: doc.id, revision: doc.revision });
    } finally {
      finish();
      forgetFullResolutionUpgrade(doc.id);
    }
  });

  it('restores the exact canonical mask across a fresh binding and refuses another source', async () => {
    const width = 32, height = 32;
    const base = new Uint8Array(width * height * 4);
    for (let offset = 0; offset < base.length; offset += 4) base.set([90, 100, 110, 255], offset);
    const { port, doc } = createTestHost(width, height, base);
    const signal = new AbortController().signal;
    const captured = (await port.capture(signal))!;
    const alpha = new Uint8Array(width * height);
    const candidate = base.slice();
    for (let y = 8; y < 24; y++) for (let x = 8; x < 24; x++) {
      alpha[y * width + x] = 255;
      candidate[(y * width + x) * 4] = 190;
    }
    const region = await createCanonicalApprovedRegion(alpha, width, height);
    const key = (await port.registerCanonicalRegion!({ binding: captured.binding, region }))!;
    const restore = (await port.deferCanonicalRegion!(captured.binding, key))!;
    useEditorStore.setState({ document: { ...doc, id: 'other', layers: [] } });
    const other = (await port.capture(signal))!;
    await expect(restore(other.binding, signal)).resolves.toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    const reopened = { ...doc, id: 'reopened' };
    useEditorStore.setState({ document: reopened });
    const fresh = (await port.capture(signal))!;
    const liveKey = await restore(fresh.binding, signal);
    expect(liveKey).toBeTruthy();
    expect(liveKey).not.toBe(key);
    const pub = await port.publish({ binding: fresh.binding, pixels: encodeGeneralImagePixels(width, height, candidate)!,
      name: 'Retouched panel', form: 'replacement', areaEdit: true, canonicalRegionKey: liveKey, signal });
    expect(pub).toMatchObject({ status: 'published', pixelLockVerdict: { canonicalRegionSha256: region.sha256, outsideChangedPixels: 0 } });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(reopened);
  });

  it('restores a deferred region into the port that captures the photo for Keep after the canvas mounted again', async () => {
    const width = 32, height = 32;
    const base = new Uint8Array(width * height * 4);
    for (let offset = 0; offset < base.length; offset += 4) base.set([90, 100, 110, 255], offset);
    const { port, mountPort, doc } = createTestHost(width, height, base);
    const signal = new AbortController().signal;
    const captured = (await port.capture(signal))!;
    const alpha = new Uint8Array(width * height);
    const candidate = base.slice();
    for (let y = 8; y < 24; y++) for (let x = 8; x < 24; x++) {
      alpha[y * width + x] = 255;
      candidate[(y * width + x) * 4] = 190;
    }
    const region = await createCanonicalApprovedRegion(alpha, width, height);
    const key = (await port.registerCanonicalRegion!({ binding: captured.binding, region }))!;
    const restore = (await port.deferCanonicalRegion!(captured.binding, key))!;
    const verify = vi.spyOn(pixelLockModule, 'verifyCanonicalApprovedRegion');

    // The remounted canvas checks the same things: another source is refused, and so is a binding no port issued.
    const remounted = mountPort();
    useEditorStore.setState({ document: { ...doc, id: 'other', layers: [] } });
    await expect(restore((await remounted.capture(signal))!.binding, signal)).resolves.toBeNull();
    await expect(restore({ documentId: doc.id, revision: doc.revision, generation: 1 }, signal)).resolves.toBeNull();

    const reopened = { ...doc, id: 'reopened' };
    useEditorStore.setState({ document: reopened });
    const fresh = (await remounted.capture(signal))!;
    verify.mockClear();
    const liveKey = (await restore(fresh.binding, signal))!;
    expect(liveKey).toBeTruthy();
    // The region's own bytes are verified again on the way into the live port.
    expect(verify).toHaveBeenCalledWith(region);
    // The key belongs to the port Keep runs on; the port that deferred it never learns it.
    const pixels = encodeGeneralImagePixels(width, height, candidate)!;
    const keep = { binding: fresh.binding, pixels, name: 'Retouched panel', form: 'replacement' as const, areaEdit: true, canonicalRegionKey: liveKey, signal };
    await expect(port.publish(keep)).resolves.not.toMatchObject({ status: 'published' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    await expect(remounted.publish(keep)).resolves.toMatchObject({
      status: 'published', pixelLockVerdict: { canonicalRegionSha256: region.sha256, outsideChangedPixels: 0 } });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(reopened);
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

    const canonical = await createCanonicalApprovedRegion(docMaskAlpha8, docW, docH);
    expect(await verifyCanonicalApprovedRegion(canonical)).toBe(true);
    const workingSource = decodeGeneralImagePixels(captured!.asset)!;
    const workingMaskRgba = deriveWorkingMaskFromCanonicalRegion(canonical, reqW, reqH);
    const rawCandidate = new Uint8Array(workingSource);
    for (let i = 0; i < reqW * reqH; i += 1) {
      if (workingMaskRgba[i * 4 + 3]! > 0) {
        rawCandidate[i * 4] = 170;
        rawCandidate[i * 4 + 1] = 135;
        rawCandidate[i * 4 + 2] = 95;
      }
    }
    const lockedWorking = compositeWithInwardMaskLock(workingSource, rawCandidate, workingMaskRgba, reqW, reqH);
    const candidatePixels = encodeGeneralImagePixels(reqW, reqH, lockedWorking.pixels)!;
    const canonicalKey = await port.registerCanonicalRegion!({ binding: captured!.binding, region: canonical });
    expect(canonicalKey).toBeTruthy();

    const pub = await port.publish({
      binding: captured!.binding,
      pixels: candidatePixels,
      name: 'Locked pane edit',
      form: 'replacement',
      areaEdit: true,
      canonicalRegionKey: canonicalKey,
      signal,
    });
    expect(pub.status).toBe('published');
    if (pub.status !== 'published') return;
    expect(pub.pixelLockVerdict?.ok).toBe(true);
    expect(pub.pixelLockVerdict?.canonicalRegionSha256).toBe(canonical.sha256);
    expect(pub.pixelLockVerdict?.summarySentence).toBe(PIXEL_LOCK_COPY.zeroOutsideSentence);

    const installed = layerBuffers.get(pub.layerId)!;
    expect(installed).toBeDefined();

    // Independent verification over the installed layer pixels: 0 pixels changed outside ORIGINAL docMaskAlpha8.
    let outsideChanged = 0;
    let insideChanged = 0;
    for (let y = 0; y < installed.height; y += 1) {
      const docY = installed.offset.y + y;
      for (let x = 0; x < installed.width; x += 1) {
        const docX = installed.offset.x + x;
        const localOff = (y * installed.width + x) * 4;
        const inside = docMaskAlpha8[docY * docW + docX]! > 0;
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

    const canonical = await createCanonicalApprovedRegion(maskRgba, docW, docH);
    const canonicalKey = await port.registerCanonicalRegion!({ binding: captured!.binding, region: canonical });
    expect(canonicalKey).toBeTruthy();

    const pub = await port.publish({
      binding: captured!.binding,
      pixels: encodeGeneralImagePixels(docW, docH, tampered)!,
      name: 'Tampered edit',
      form: 'replacement',
      areaEdit: true,
      canonicalRegionKey: canonicalKey,
      signal,
    });
    expect(pub).toEqual({ status: 'invalid', reason: PIXEL_LOCK_COPY.keepOutsideViolation });
    expect(layerBuffers.size).toBe(0);
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('writes 0 pixels outside the ORIGINAL 12 MP (4000x3000) mask on a 12 MP -> 1194x896 scaled Keep without mask round-trip drift', async () => {
    const docW = 4000;
    const docH = 3000;
    const base = new Uint8Array(docW * docH * 4);
    const originalDocMaskAlpha8 = new Uint8Array(docW * docH);
    const selectionData = new Float32Array(docW * docH);
    for (let y = 0; y < docH; y += 1) {
      const row = y * docW;
      for (let x = 0; x < docW; x += 1) {
        const off = (row + x) * 4;
        base[off] = 75 + (x & 31);
        base[off + 1] = 80 + (y & 31);
        base[off + 2] = 85;
        base[off + 3] = 255;
      }
    }
    // Non-multiple-of-scale pane rectangles at full 12 MP document coordinates.
    for (let y = 413; y < 987; y += 1) {
      const row = y * docW;
      for (let x = 517; x < 1423; x += 1) {
        if ((x - 517) % 137 < 83 && (y - 413) % 179 < 111) {
          originalDocMaskAlpha8[row + x] = 255;
          selectionData[row + x] = 1;
          const off = (row + x) * 4;
          base[off] = 42;
          base[off + 1] = 48;
          base[off + 2] = 56;
        }
      }
    }

    const { port, layerBuffers } = createTestHost(docW, docH, base);
    const currentDoc = useEditorStore.getState().document!;
    useEditorStore.getState().setDocument({
      ...currentDoc,
      selection: { id: 'sel-12mp', width: docW, height: docH, data: selectionData, feather: 0, bounds: { x: 517, y: 413, w: 906, h: 574 } },
    });

    const signal = new AbortController().signal;
    const captured = await port.capture(signal, {
      selection: 'editable',
      areaEdit: false,
      providerTarget: { provider: 'gemini', model: 'gemini-nano-banana-2.1', executionRevision: 'gemini-image-jpeg-v4' },
    });
    expect(captured).not.toBeNull();
    expect(captured!.scaledPhoto?.downscaled).toBe(true);
    const reqW = captured!.asset.width;
    const reqH = captured!.asset.height;
    expect(reqW).toBeLessThan(docW);
    expect(reqH).toBeLessThan(docH);

    // Derive a working-size mask for the send only (e.g. from captured.selectionMask).
    const workingSource = decodeGeneralImagePixels(captured!.asset)!;
    const workingMaskRgba = decodeGeneralImagePixels(captured!.selectionMask!)!;
    const rawCandidate = new Uint8Array(workingSource);
    for (let i = 0; i < reqW * reqH; i += 1) {
      if (workingMaskRgba[i * 4 + 3]! > 0) {
        rawCandidate[i * 4] = 195;
        rawCandidate[i * 4 + 1] = 145;
        rawCandidate[i * 4 + 2] = 85;
      }
    }
    const lockedWorking = compositeWithInwardMaskLock(workingSource, rawCandidate, workingMaskRgba, reqW, reqH);
    const candidatePixels = encodeGeneralImagePixels(reqW, reqH, lockedWorking.pixels)!;

    // Publish by canonicalRegionKey only; Keep MUST lock to the canonical 4000x3000 mask, never a round-tripped copy.
    expect(captured!.canonicalRegionKey).toBeTruthy();
    const pub = await port.publish({
      binding: captured!.binding,
      pixels: candidatePixels,
      name: '12MP locked edit',
      form: 'replacement',
      areaEdit: true,
      canonicalRegionKey: captured!.canonicalRegionKey,
      signal,
    });
    expect(pub.status).toBe('published');
    if (pub.status !== 'published') return;

    const installed = layerBuffers.get(pub.layerId)!;
    expect(installed).toBeDefined();
    let outsideOriginalChanged = 0;
    let insideOriginalChanged = 0;
    for (let y = 0; y < installed.height; y += 1) {
      const docY = installed.offset.y + y;
      for (let x = 0; x < installed.width; x += 1) {
        const docX = installed.offset.x + x;
        const localOff = (y * installed.width + x) * 4;
        const insideOriginal = originalDocMaskAlpha8[docY * docW + docX]! > 0;
        if (!insideOriginal) {
          if (pub.form === 'overlay') {
            if (installed.data[localOff + 3]! !== 0) outsideOriginalChanged += 1;
          } else {
            const origOff = (docY * docW + docX) * 4;
            if (
              installed.data[localOff] !== base[origOff]
              || installed.data[localOff + 1] !== base[origOff + 1]
              || installed.data[localOff + 2] !== base[origOff + 2]
              || installed.data[localOff + 3] !== base[origOff + 3]
            ) {
              outsideOriginalChanged += 1;
            }
          }
        } else if (pub.form === 'overlay' && installed.data[localOff + 3]! > 0) {
          insideOriginalChanged += 1;
        }
      }
    }
    expect(outsideOriginalChanged).toBe(0);
    expect(insideOriginalChanged).toBeGreaterThan(10_000);
  }, 30000);

  it('writes 0 opaque or changed pixels outside the approved region on an area crop candidate (binary selection and narrower region)', async () => {
    const docW = 1600;
    const docH = 1200;
    const base = new Uint8Array(docW * docH * 4);
    const originalSelectionMask = new Uint8Array(docW * docH);
    const selectionData = new Float32Array(docW * docH);
    for (let y = 0; y < docH; y += 1) {
      const row = y * docW;
      for (let x = 0; x < docW; x += 1) {
        const off = (row + x) * 4;
        base[off] = 90 + (x & 15);
        base[off + 1] = 95 + (y & 15);
        base[off + 2] = 100;
        base[off + 3] = 255;
      }
    }
    // Sharp binary selection (feather: 0) that triggers the area crop path (~1113x928 working crop).
    for (let y = 200; y < 860; y += 1) {
      const row = y * docW;
      for (let x = 250; x < 1050; x += 1) {
        originalSelectionMask[row + x] = 255;
        selectionData[row + x] = 1;
      }
    }

    const { port, layerBuffers } = createTestHost(docW, docH, base);
    const currentDoc = useEditorStore.getState().document!;
    useEditorStore.getState().setDocument({
      ...currentDoc,
      selection: { id: 'sel-crop', width: docW, height: docH, data: selectionData, feather: 0, bounds: { x: 250, y: 200, w: 800, h: 660 } },
    });

    const signal = new AbortController().signal;
    const captured = await port.capture(signal, {
      selection: 'editable',
      areaEdit: true,
      providerTarget: { provider: 'gemini', model: 'gemini-nano-banana-2.1', executionRevision: 'gemini-image-jpeg-v4' },
    });
    expect(captured).not.toBeNull();
    expect(captured!.areaEdit).toBeDefined();
    const reqW = captured!.asset.width;
    const reqH = captured!.asset.height;

    // Suppose a narrower approved sub-region inside the crop is passed as permissionMask (at full document resolution).
    const approvedDocMask = new Uint8Array(docW * docH);
    const approvedDocMaskRgba = new Uint8Array(docW * docH * 4);
    for (let y = 300; y < 700; y += 1) {
      const row = y * docW;
      for (let x = 350; x < 850; x += 1) {
        approvedDocMask[row + x] = 255;
        const off = (row + x) * 4;
        approvedDocMaskRgba[off] = 255;
        approvedDocMaskRgba[off + 1] = 255;
        approvedDocMaskRgba[off + 2] = 255;
        approvedDocMaskRgba[off + 3] = 255;
      }
    }

    // Build a clean working candidate edited across the crop.
    const workingSource = decodeGeneralImagePixels(captured!.asset)!;
    const edited = workingSource.slice();
    for (let i = 0; i < reqW * reqH; i += 1) {
      edited[i * 4] = 210;
      edited[i * 4 + 1] = 120;
      edited[i * 4 + 2] = 60;
      edited[i * 4 + 3] = 255;
    }

    const narrowedCanonical = await createCanonicalApprovedRegion(approvedDocMask, docW, docH);
    const narrowedKey = await port.registerCanonicalRegion!({
      binding: captured!.binding,
      region: narrowedCanonical,
      baseRegionKey: captured!.canonicalRegionKey,
    });
    expect(narrowedKey).toBeTruthy();

    const pub = await port.publish({
      binding: captured!.binding,
      pixels: encodeGeneralImagePixels(reqW, reqH, edited)!,
      name: 'Crop locked edit',
      form: 'replacement',
      areaEdit: true,
      canonicalRegionKey: narrowedKey,
      signal,
    });
    expect(pub.status).toBe('published');
    if (pub.status !== 'published') return;

    const installed = layerBuffers.get(pub.layerId)!;
    expect(installed).toBeDefined();
    let outsideApprovedOpaque = 0;
    let outsideSelectionOpaque = 0;
    let insideApprovedChanged = 0;
    for (let y = 0; y < installed.height; y += 1) {
      const docY = installed.offset.y + y;
      for (let x = 0; x < installed.width; x += 1) {
        const docX = installed.offset.x + x;
        const localOff = (y * installed.width + x) * 4;
        const origOff = (docY * docW + docX) * 4;
        const alpha = installed.data[localOff + 3]!;
        const inApproved = approvedDocMask[docY * docW + docX]! > 0;
        const inSelection = originalSelectionMask[docY * docW + docX]! > 0;
        if (!inSelection && (pub.form === 'overlay' ? alpha !== 0 : installed.data[localOff] !== base[origOff])) {
          outsideSelectionOpaque += 1;
        }
        if (!inApproved) {
          if (pub.form === 'overlay') {
            if (alpha !== 0) outsideApprovedOpaque += 1;
          } else if (
            installed.data[localOff] !== base[origOff]
            || installed.data[localOff + 1] !== base[origOff + 1]
            || installed.data[localOff + 2] !== base[origOff + 2]
            || installed.data[localOff + 3] !== base[origOff + 3]
          ) {
            outsideApprovedOpaque += 1;
          }
        } else if (pub.form === 'overlay' && alpha > 0) {
          insideApprovedChanged += 1;
        }
      }
    }
    expect(outsideSelectionOpaque).toBe(0);
    expect(outsideApprovedOpaque).toBe(0);
    expect(insideApprovedChanged).toBeGreaterThan(10_000);
    expect(pub.pixelLockVerdict?.ok).toBe(true);
    expect(pub.pixelLockVerdict?.outsideChangedPixels).toBe(0);
    expect(pub.pixelLockVerdict?.summarySentence).toBe(PIXEL_LOCK_COPY.zeroOutsideSentence);
    // Post-Keep sentence comes ONLY from the shared verifier's verdict, never from a pre-Keep summary.
    expect(generalImageResultScopeSentence(
      { pixelLock: { changedAreaMaskAlpha8Base64: btoa('a'), width: 1, height: 1, inwardFeatherPx: 2, outsideAreaMaxDelta: 0, outsideAreaChangedPixels: 0, insideAreaChangedPixels: 1, editableAreaPixels: 1, summarySentence: PIXEL_LOCK_COPY.zeroOutsideSentence } },
      { kept: true, keepVerdict: pub.pixelLockVerdict },
    )).toEqual({ kind: 'locked', text: PIXEL_LOCK_COPY.zeroOutsideSentence });
    expect(generalImageResultScopeSentence(
      { pixelLock: { changedAreaMaskAlpha8Base64: btoa('a'), width: 1, height: 1, inwardFeatherPx: 2, outsideAreaMaxDelta: 0, outsideAreaChangedPixels: 0, insideAreaChangedPixels: 1, editableAreaPixels: 1, summarySentence: PIXEL_LOCK_COPY.zeroOutsideSentence } },
      { kept: true, keepVerdict: null },
    )).toBeNull();
    expect(generalImageResultScopeSentence(
      { pixelLock: { changedAreaMaskAlpha8Base64: btoa('a'), width: 1, height: 1, inwardFeatherPx: 2, outsideAreaMaxDelta: 0, outsideAreaChangedPixels: 0, insideAreaChangedPixels: 1, editableAreaPixels: 1, summarySentence: PIXEL_LOCK_COPY.zeroOutsideSentence } },
      { kept: true, keepVerdict: { ...pub.pixelLockVerdict!, ok: false, outsideChangedPixels: 1, outsideMaxDelta: 1, summarySentence: null } },
    )).toBeNull();
  });

  it('structural guard: enumerates every canvas host publish path and proves each calls the shared canonical-region verifier', async () => {
    const docW = 64;
    const docH = 64;
    const base = new Uint8Array(docW * docH * 4);
    for (let i = 0; i < docW * docH; i += 1) {
      base.set([70, 80, 90, 255], i * 4);
    }
    const { port } = createTestHost(docW, docH, base);

    // 1) Enumerate every publish method on the canvas port — fails if a new publish path is added unregistered.
    const publishMethods = Object.keys(port).filter(name => /publish/i.test(name)).sort();
    expect(publishMethods).toEqual(['publish', 'publishComposition']);

    // 2) Inspect canvas host source: ONE commitCompletedDocumentResourceCommand site inside commitKeepDocument,
    //    and every publish path calls commitKeepDocument plus the shared verifier.
    const hostPath = fileURLToPath(new URL('./generalImageCanvasHost.ts', import.meta.url));
    const hostSource = readFileSync(hostPath, 'utf8');
    const commitCalls = [...hostSource.matchAll(/commitCompletedDocumentResourceCommand\s*\(/g)];
    expect(commitCalls).toHaveLength(1);
    const publishSectionStart = hostSource.indexOf('publish: async');
    const stageSectionStart = hostSource.indexOf('stageComposition: async');
    const publishCompStart = hostSource.indexOf('publishComposition: async');
    expect(publishSectionStart).toBeGreaterThan(-1);
    expect(stageSectionStart).toBeGreaterThan(publishSectionStart);
    expect(publishCompStart).toBeGreaterThan(stageSectionStart);
    const publishBody = hostSource.slice(publishSectionStart, stageSectionStart);
    const publishCompBody = hostSource.slice(publishCompStart);
    expect(publishBody).toContain('verifyDocumentStripsAgainstCanonicalRegion(');
    expect(publishCompBody).toContain('verifyDocumentPixelsAgainstCanonicalRegion(');
    expect(publishBody).toContain('commitKeepDocument(');
    expect(publishCompBody).toContain('commitKeepDocument(');

    // 3) Dynamically verify every publish path invokes verifyDocumentPixelsAgainstCanonicalRegion on before/after pixels.
    const verifySpy = vi.spyOn(pixelLockModule, 'verifyDocumentPixelsAgainstCanonicalRegion');
    const signal = new AbortController().signal;

    // 3a) Full-frame publish
    const fullCapture = await port.capture(signal, { selection: 'ignore' });
    expect(fullCapture).not.toBeNull();
    const fullMaskRgba = new Uint8Array(docW * docH * 4);
    const fullEdited = base.slice();
    for (let y = 16; y < 48; y += 1) {
      for (let x = 16; x < 48; x += 1) {
        const off = (y * docW + x) * 4;
        fullMaskRgba[off + 3] = 255;
        fullEdited[off] = 190;
      }
    }
    const fullCanonical = await createCanonicalApprovedRegion(fullMaskRgba, docW, docH);
    const fullKey = await port.registerCanonicalRegion!({ binding: fullCapture!.binding, region: fullCanonical });
    expect(fullKey).toBeTruthy();
    const fullPub = await port.publish({
      binding: fullCapture!.binding,
      pixels: encodeGeneralImagePixels(docW, docH, fullEdited)!,
      name: 'Full-frame locked',
      form: 'replacement',
      areaEdit: true,
      canonicalRegionKey: fullKey,
      signal,
    });
    expect(fullPub.status).toBe('published');
    expect(verifySpy).toHaveBeenCalled();

    // 3b) Staged composition publishComposition
    useEditorStore.getState().undo();
    verifySpy.mockClear();
    const compCapture = await port.capture(signal, { selection: 'ignore' });
    expect(compCapture).not.toBeNull();
    const sourceBytes = decodeGeneralImagePixels(compCapture!.asset)!;
    const sourceSha256 = await sha256Bytes(sourceBytes);
    const regionAlpha = new Uint8Array(docW * docH);
    for (let y = 20; y < 44; y += 1) {
      for (let x = 20; x < 44; x += 1) {
        regionAlpha[y * docW + x] = 255;
      }
    }
    const maskSha256 = await sha256Bytes(regionAlpha);
    const staged = await port.stageComposition!({
      binding: compCapture!.binding,
      source: compCapture!.asset,
      plan: { kind: 'source-cutout', regionId: 'r1', name: 'Cutout' },
      regions: [{
        id: 'r1',
        taskId: 't1',
        intentEpoch: 0,
        sourceAssetId: compCapture!.asset.id,
        sourceSha256,
        maskSha256,
        width: docW,
        height: docH,
        provenance: 'model',
        modelId: 'sam31',
        checkpointSha256: 'a'.repeat(64),
        version: 1,
        bounds: { x: 20, y: 20, width: 24, height: 24 },
        coverage: 0.14,
        score: 0.9,
        scoreKind: 'predicted-iou',
        parentIds: [],
        overlayPreviewId: null,
        alpha8Base64: Buffer.from(regionAlpha).toString('base64'),
      }],
      protectionMask: { id: 'mask', name: 'Mask', role: 'mask', ...encodeGeneralImagePixels(docW, docH, fullMaskRgba)! },
      signal,
    });
    expect(staged).not.toBeNull();
    expect(staged && 'stagedId' in staged).toBe(true);
    if (!staged || !('stagedId' in staged)) return;
    verifySpy.mockClear();
    const compPub = await port.publishComposition!({ stagedId: staged.stagedId, signal });
    expect(compPub.status).toBe('published');
    expect(verifySpy).toHaveBeenCalledTimes(1);
    if (compPub.status === 'published') {
      expect(compPub.pixelLockVerdict?.ok).toBe(true);
      expect(compPub.pixelLockVerdict?.summarySentence).toBe(PIXEL_LOCK_COPY.zeroOutsideSentence);
    }
  });

  it('parks editable cutout layers without writing history and restores the reviewed composition for one exact Keep', async () => {
    const width = 16, height = 16;
    const base = new Uint8Array(width * height * 4);
    for (let offset = 0; offset < base.length; offset += 4) base.set([70, 80, 90, 255], offset);
    const { port, doc, layerBuffers } = createTestHost(width, height, base);
    const signal = new AbortController().signal;
    const captured = (await port.capture(signal))!;
    const alpha = new Uint8Array(width * height);
    for (let y = 4; y < 12; y++) alpha.fill(255, y * width + 4, y * width + 12);
    const stage = await port.stageComposition!({ binding: captured.binding, source: captured.asset,
      plan: { kind: 'source-cutout', regionId: 'subject', name: 'Editable cutout' }, protectionMask: null, signal,
      regions: [{ id: 'subject', taskId: 'task', intentEpoch: 0, sourceAssetId: captured.asset.id,
        sourceSha256: await sha256Bytes(base), maskSha256: await sha256Bytes(alpha), width, height,
        provenance: 'model', modelId: 'sam31', checkpointSha256: 'a'.repeat(64), version: 1, coverage: 0.25,
        score: 0.9, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null,
        bounds: { x: 4, y: 4, width: 8, height: 8 }, alpha8Base64: Buffer.from(alpha).toString('base64') }],
    });
    if (!stage || 'kind' in stage) throw new Error('Expected editable cutout');
    expect(layerBuffers.size).toBe(1);
    const restore = (await port.deferComposition!(stage.stagedId, signal))!;
    expect(layerBuffers.size).toBe(0);
    expect(useEditorStore.getState().document).toBe(doc);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    await expect(port.publishComposition!({ stagedId: stage.stagedId, signal })).resolves.toMatchObject({ status: 'stale' });
    const reopened = { ...doc, id: 'reopened' };
    useEditorStore.setState({ document: reopened });
    const fresh = (await port.capture(signal))!;
    const liveId = (await restore(fresh.binding, signal))!;
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    const result = await port.publishComposition!({ stagedId: liveId, signal });
    expect(result).toMatchObject({ status: 'published', binding: fresh.binding, pixelLockVerdict: { outsideChangedPixels: 0 } });
    expect(useEditorStore.getState().document?.layers.at(-1)).toMatchObject({ name: 'Editable cutout', hasMask: true });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(reopened);
    expect(layerBuffers.size).toBe(0);
  });

  it('restores a deferred draft into the port that captures the photo for Keep after the canvas mounted again', async () => {
    const width = 16, height = 16;
    const base = new Uint8Array(width * height * 4);
    for (let offset = 0; offset < base.length; offset += 4) base.set([70, 80, 90, 255], offset);
    const { port, doc, layerBuffers, mountPort } = createTestHost(width, height, base);
    const signal = new AbortController().signal;
    const captured = (await port.capture(signal))!;
    const alpha = new Uint8Array(width * height);
    for (let y = 4; y < 12; y++) alpha.fill(255, y * width + 4, y * width + 12);
    const stage = await port.stageComposition!({ binding: captured.binding, source: captured.asset,
      plan: { kind: 'source-cutout', regionId: 'subject', name: 'Editable cutout' }, protectionMask: null, signal,
      regions: [{ id: 'subject', taskId: 'task', intentEpoch: 0, sourceAssetId: captured.asset.id,
        sourceSha256: await sha256Bytes(base), maskSha256: await sha256Bytes(alpha), width, height,
        provenance: 'model', modelId: 'sam31', checkpointSha256: 'a'.repeat(64), version: 1, coverage: 0.25,
        score: 0.9, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null,
        bounds: { x: 4, y: 4, width: 8, height: 8 }, alpha8Base64: Buffer.from(alpha).toString('base64') }],
    });
    if (!stage || 'kind' in stage) throw new Error('Expected editable cutout');
    expect(layerBuffers.size).toBe(1);
    const restore = (await port.deferComposition!(stage.stagedId, signal))!;
    expect(layerBuffers.size).toBe(0);
    expect(useEditorStore.getState().document).toBe(doc);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    await expect(port.publishComposition!({ stagedId: stage.stagedId, signal })).resolves.toMatchObject({ status: 'stale' });
    const reopened = { ...doc, id: 'reopened' };
    useEditorStore.setState({ document: reopened });
    const remounted = mountPort();
    const fresh = (await remounted.capture(signal))!;
    const liveId = (await restore(fresh.binding, signal))!;
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    // The draft is staged on the port Keep runs on; the port that deferred it cannot publish it.
    await expect(port.publishComposition!({ stagedId: liveId, signal })).resolves.toMatchObject({ status: 'stale' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    const result = await remounted.publishComposition!({ stagedId: liveId, signal });
    expect(result).toMatchObject({ status: 'published', binding: fresh.binding, pixelLockVerdict: { outsideChangedPixels: 0 } });
    expect(useEditorStore.getState().document?.layers.at(-1)).toMatchObject({ name: 'Editable cutout', hasMask: true });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(reopened);
    expect(layerBuffers.size).toBe(0);
  });
});
