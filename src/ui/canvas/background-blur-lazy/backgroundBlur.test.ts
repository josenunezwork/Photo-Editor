import { beforeEach, describe, expect, it } from 'vitest';

import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { createGimpshopArchive, parseGimpshopProject } from '@/lib/project/gimpshop';
import {
  closeBackgroundBlur,
  isBackgroundBlurEditActive,
  registerBackgroundBlurCloseSync,
  requestBackgroundBlur,
  setBackgroundBlurEditActive,
} from '@/lib/shell/backgroundBlurRequest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

import { renderBackgroundBlurCpu, renderBackgroundBlurCpuAsync } from './backgroundBlurCpu';
import {
  SUBJECT_FOCUS_DEFAULT,
  buildDepthMap,
  detectSceneGround,
  type BackgroundBlurParams,
} from './backgroundBlurDepth';
import {
  BACKGROUND_BLUR_LAYER_NAME,
  clearCachedBackgroundBlurMattes,
  commitBackgroundBlurLayer,
  extractLayerMatteBytes,
  resolveBackgroundBlurTarget,
} from './backgroundBlurSession';

function makePhotoWithGroundAndWall(width: number, height: number, feetY: number, wallBaseY: number): {
  rgba: Uint8Array;
  matte: Uint8Array;
} {
  const rgba = new Uint8Array(width * height * 4);
  const matte = new Uint8Array(width * height);
  const wallRow = Math.round(wallBaseY * height);
  const feetRow = Math.round(feetY * height);
  const subjLeft = Math.round(width * 0.38);
  const subjRight = Math.round(width * 0.62);
  const subjTop = Math.round(height * 0.18);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const inSubj = x >= subjLeft && x <= subjRight && y >= subjTop && y <= feetRow;
      if (inSubj) {
        matte[y * width + x] = 255;
        rgba[p] = 240;
        rgba[p + 1] = 230;
        rgba[p + 2] = 220;
        rgba[p + 3] = 255;
      } else if (y >= wallRow) {
        const grain = ((x * 7 + y * 13) & 15) - 8;
        rgba[p] = 115 + grain;
        rgba[p + 1] = 112 + grain;
        rgba[p + 2] = 108 + grain;
        rgba[p + 3] = 255;
      } else {
        const mortar = y % 8 === 0 || (x + (Math.floor(y / 8) % 2) * 6) % 12 === 0;
        rgba[p] = mortar ? 150 : 120;
        rgba[p + 1] = mortar ? 140 : 58;
        rgba[p + 2] = mortar ? 130 : 48;
        rgba[p + 3] = 255;
      }
    }
  }
  return { rgba, matte };
}

function createMockBridge(initialLayers: ReadonlyArray<[string, Uint8Array]>, initialMasks: ReadonlyArray<[string, Uint8Array]> = []) {
  const layerStore = new Map<string, Uint8Array>(initialLayers.map(([id, px]) => [id, px.slice()]));
  const maskStore = new Map<string, Uint8Array>(initialMasks.map(([id, m]) => [id, m.slice()]));
  const backups = new Map<string, Uint8Array>();
  let failRestore = false;

  const bridge = {
    copyLayer: (layerId: string, backupId: string) => {
      const px = layerStore.get(layerId);
      if (px) backups.set(backupId, px.slice());
    },
    copyLayerChecked: (layerId: string, backupId: string) => {
      const px = layerStore.get(layerId);
      if (!px) return false;
      backups.set(backupId, px.slice());
      return true;
    },
    createLayer: (layer: { id: string; sourceSize?: { w: number; h: number }; size: { w: number; h: number } }) => {
      const w = layer.sourceSize?.w ?? layer.size.w;
      const h = layer.sourceSize?.h ?? layer.size.h;
      layerStore.set(layer.id, new Uint8Array(w * h * 4));
    },
    disposeLayer: (layerId: string) => {
      layerStore.delete(layerId);
      maskStore.delete(layerId);
    },
    disposeBackup: (backupId: string) => {
      backups.delete(backupId);
      layerStore.delete(backupId);
    },
    installLayerPixelsChecked: (layer: { id: string }, _w: number, _h: number, pixels: Uint8Array) => {
      layerStore.set(layer.id, pixels.slice());
      return true;
    },
    installLayerPixelsCheckedAsync: async (layer: { id: string }, _w: number, _h: number, pixels: Uint8Array) => {
      layerStore.set(layer.id, pixels.slice());
      return true;
    },
    replaceLayerPixelsChecked: (layer: { id: string }, _w: number, _h: number, pixels: Uint8Array) => {
      layerStore.set(layer.id, pixels.slice());
      return true;
    },
    replaceLayer: (sourceId: string, targetId: string, maskSourceId?: string) => {
      const px = backups.get(sourceId) ?? layerStore.get(sourceId);
      if (px) layerStore.set(targetId, px.slice());
      if (maskSourceId) {
        const m = backups.get(maskSourceId);
        if (m) maskStore.set(targetId, m.slice());
      }
    },
    restoreLayer: (backupId: string, layerId: string) => {
      const px = backups.get(backupId) ?? layerStore.get(backupId);
      if (px) layerStore.set(layerId, px.slice());
    },
    restoreLayerChecked: (backupId: string, layerId: string) => {
      if (failRestore) return false;
      const px = backups.get(backupId) ?? layerStore.get(backupId);
      if (!px) return false;
      layerStore.set(layerId, px.slice());
      return true;
    },
    copyMask: (layerId: string, targetId: string) => {
      const m = maskStore.get(layerId);
      if (m) backups.set(targetId, m.slice());
    },
    restoreMask: (sourceId: string, layerId: string) => {
      const m = backups.get(sourceId);
      if (m) maskStore.set(layerId, m.slice());
    },
    setFailRestore: (next: boolean) => { failRestore = next; },
  };
  return { bridge, layerStore, maskStore };
}

describe('Background Blur depth and optics', () => {
  it('detects the ground line for a standing subject and falls back to flat blur for headshots and plain walls', () => {
    const W = 128;
    const H = 96;

    const standing = makePhotoWithGroundAndWall(W, H, 0.8, 0.56);
    const estStanding = detectSceneGround(standing.rgba, standing.matte, W, H);
    expect(estStanding.hasGround).toBe(true);
    expect(estStanding.reason).toBe('standing');
    expect(estStanding.groundY).toBeGreaterThan(0.74);
    expect(estStanding.groundY).toBeLessThan(0.86);

    const cropMatte = new Uint8Array(W * H);
    for (let y = Math.round(H * 0.2); y < H; y += 1) {
      for (let x = Math.round(W * 0.25); x < Math.round(W * 0.75); x += 1) {
        cropMatte[y * W + x] = 255;
      }
    }
    const estCrop = detectSceneGround(standing.rgba, cropMatte, W, H);
    expect(estCrop.hasGround).toBe(false);
    expect(estCrop.reason).toBe('bottom-cropped');

    const plainRgba = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i += 1) {
      plainRgba[i * 4] = 228;
      plainRgba[i * 4 + 1] = 226;
      plainRgba[i * 4 + 2] = 222;
      plainRgba[i * 4 + 3] = 255;
    }
    const estPlain = detectSceneGround(plainRgba, standing.matte, W, H);
    expect(estPlain.hasGround).toBe(false);
    expect(estPlain.reason).toBe('plain-backdrop');
  });

  it('keeps the floor sharp at the feet, softens forward and back, and holds upright walls at their standing depth', () => {
    const W = 160;
    const H = 120;
    const { rgba, matte } = makePhotoWithGroundAndWall(W, H, 0.8, 0.56);
    const depth = buildDepthMap(rgba, matte, W, H, 0.8, true);

    const sampleAt = (u: number, v: number) => {
      const x = Math.min(depth.width - 1, Math.max(0, Math.round(u * (depth.width - 1))));
      const y = Math.min(depth.height - 1, Math.max(0, Math.round(v * (depth.height - 1))));
      return depth.invZ[y * depth.width + x]!;
    };

    const atFeet = sampleAt(0.2, 0.8);
    const frontFloor = sampleAt(0.2, 0.96);
    const midFloor = sampleAt(0.2, 0.66);
    const wallLow = sampleAt(0.2, 0.45);
    const wallHigh = sampleAt(0.2, 0.14);
    const wallAboveHead = sampleAt(0.5, 0.08);

    expect(atFeet).toBeCloseTo(1.0, 1);
    expect(frontFloor).toBeGreaterThan(1.18);
    expect(midFloor).toBeLessThan(atFeet - 0.15);
    expect(Math.abs(wallLow - wallHigh)).toBeLessThan(0.18);
    expect(wallAboveHead).toBeLessThan(0.8);
  });

  it('renders bright lights into round discs, leaks zero subject color, avoids dark edge spikes, and softens defocused subjects', () => {
    const W = 128;
    const H = 96;
    const rgba = new Uint8Array(W * H * 4);
    const matte = new Uint8Array(W * H);

    // High-contrast scene: dark background with point light, bright white strip right beside a
    // feathered red subject edge to test bounded decontamination against dark clipping.
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const p = (y * W + x) * 4;
        const inCore = x >= 64 && x <= 104 && y >= 18 && y <= 78;
        const inFeather = x >= 61 && x <= 63 && y >= 18 && y <= 78;
        if (inCore) {
          matte[y * W + x] = 255;
          rgba[p] = 235;
          rgba[p + 1] = 40;
          rgba[p + 2] = 40;
          rgba[p + 3] = 255;
        } else if (inFeather) {
          const m = (x - 60) / 4; // 0.25, 0.50, 0.75
          matte[y * W + x] = Math.round(m * 255);
          // Feathered mix of red subject over dark background.
          rgba[p] = Math.round(235 * m + 16 * (1 - m));
          rgba[p + 1] = Math.round(40 * m + 18 * (1 - m));
          rgba[p + 2] = Math.round(40 * m + 22 * (1 - m));
          rgba[p + 3] = 255;
        } else {
          const isBrightGap = x >= 56 && x <= 60 && y >= 18 && y <= 78;
          const isLight = Math.hypot(x - 24, y - 24) <= 1.6;
          rgba[p] = isLight ? 255 : isBrightGap ? 245 : 14;
          rgba[p + 1] = isLight ? 245 : isBrightGap ? 245 : 16;
          rgba[p + 2] = isLight ? 210 : isBrightGap ? 245 : 20;
          rgba[p + 3] = 255;
        }
      }
    }

    const params: BackgroundBlurParams = {
      aperture: 0.95,
      focus: SUBJECT_FOCUS_DEFAULT,
      groundY: 0.8,
      hasGround: false,
    };
    const depth = buildDepthMap(rgba, matte, W, H, params.groundY, params.hasGround);
    const out = renderBackgroundBlurCpu(rgba, matte, W, H, depth, params, { taps: 64 });
    expect(out).not.toBeNull();
    if (!out) return;

    // 1. Round bokeh disc around point light at (24, 24).
    const lum = (buf: Uint8Array, x: number, y: number) => {
      const p = (y * W + x) * 4;
      return buf[p]! * 0.299 + buf[p + 1]! * 0.587 + buf[p + 2]! * 0.114;
    };
    const rightL = lum(out, 26, 24);
    const downL = lum(out, 24, 26);
    expect(rightL).toBeGreaterThan(40);
    expect(Math.abs(rightL - downL)).toBeLessThan(15);

    // 2. Feathered red edge next to bright gap must NOT clip dark (G/B never drop below background ~16).
    for (const fx of [61, 62, 63]) {
      const ep = (48 * W + fx) * 4;
      expect(out[ep]!).toBeGreaterThan(100);
      expect(out[ep + 1]!).toBeGreaterThanOrEqual(20);
      expect(out[ep + 2]!).toBeGreaterThanOrEqual(20);
    }

    // 3. Pure background pixels outside the subject carry no red subject bleed.
    const outsideP = (48 * W + 108) * 4;
    expect(out[outsideP]!).toBeLessThan(30);

    // 4. Soft low-alpha matte rim over high-frequency background must blur smoothly (no sharp origLin island).
    const rimRgba = new Uint8Array(W * H * 4);
    const rimMatte = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const p = (y * W + x) * 4;
        const stripe = (y % 4 < 2) ? 230 : 30;
        rimRgba[p] = stripe;
        rimRgba[p + 1] = stripe;
        rimRgba[p + 2] = stripe;
        rimRgba[p + 3] = 255;
        if (x >= 70 && x <= 110 && y >= 16 && y <= 80) rimMatte[y * W + x] = 255;
        else if (x >= 60 && x < 70 && y >= 16 && y <= 80) rimMatte[y * W + x] = Math.round(((x - 59) / 10) * 40);
      }
    }
    const rimOut = renderBackgroundBlurCpu(rimRgba, rimMatte, W, H, depth, params, { taps: 48 });
    expect(rimOut).not.toBeNull();
    if (rimOut) {
      // At x = 62 (m ≈ 0.05 over alternating 30/230 stripes), blurred background must stay smooth, not 200-level sharp stripes.
      const rowA = rimOut[(40 * W + 62) * 4]!;
      const rowB = rimOut[(42 * W + 62) * 4]!;
      expect(Math.abs(rowA - rowB)).toBeLessThan(25);
    }

    // 5. Focus shifted to Background (focus = 1.0) blurs subject AND its matte smoothly into the background.
    const farOut = renderBackgroundBlurCpu(rgba, matte, W, H, depth, { ...params, focus: 1.0 }, { taps: 48 });
    expect(farOut).not.toBeNull();
    if (farOut) {
      // Just outside the sharp subject boundary (x = 106), blurred subject color feathers smoothly outward.
      const spillP = (48 * W + 106) * 4;
      expect(farOut[spillP]!).toBeGreaterThan(40);
      expect(farOut[spillP]!).toBeLessThan(220);
    }

    // 6. Synchronous close hook lets tab switching abort an open session immediately.
    let aborted = false;
    registerBackgroundBlurCloseSync(() => { aborted = true; });
    requestBackgroundBlur();
    setBackgroundBlurEditActive(true);
    closeBackgroundBlur();
    expect(aborted).toBe(true);
    expect(isBackgroundBlurEditActive()).toBe(false);
    registerBackgroundBlurCloseSync(null);
  });

  it('aborts async CPU rendering immediately when cancelled', async () => {
    const W = 96;
    const H = 96;
    const rgba = new Uint8Array(W * H * 4).fill(140);
    const depth = buildDepthMap(rgba, null, W, H, 0.75, false);
    const cancelled = await renderBackgroundBlurCpuAsync(
      rgba,
      null,
      W,
      H,
      depth,
      { aperture: 0.85, focus: SUBJECT_FOCUS_DEFAULT, groundY: 0.75, hasGround: false },
      { taps: 32, isCancelled: () => true },
    );
    expect(cancelled).toBeNull();
  });

  it('extracts rotated-layer selection mattes via canonical documentSelectionToSource', () => {
    // 10x10 layer rotated 90 degrees clockwise around (5, 5):
    // local top-left (0, 0) maps to document top-right (10, 0), and local bottom-left (0, 10) maps to doc top-left (0, 0).
    const layer = createRasterLayer({ name: 'Photo', width: 10, height: 10, rotation: Math.PI / 2 });
    const selData = new Float32Array(10 * 10);
    for (let y = 0; y < 4; y += 1) {
      for (let x = 0; x < 4; x += 1) {
        selData[y * 10 + x] = 1; // top-left quadrant in document space
      }
    }
    const selection = createSelectionFromNormalizedMask(10, 10, selData);
    const matte = extractLayerMatteBytes(selection, layer, 10, 10);
    // Under +90° rotation, document top-left corresponds to source bottom-left, NOT source top-left.
    expect(matte[1 * 10 + 1]).toBe(0);
    expect(matte[8 * 10 + 1]).toBe(255);
  });
});

describe('Background Blur non-destructive layer, persistence, and Undo', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    clearCachedBackgroundBlurMattes();
  });

  it('carries over adjustments, mask, opacity, and blend mode, persists params across Undo/Redo & .gimpshop, and throws on failed restore', async () => {
    const bw = createNewAdjustmentNode('desaturate');
    const base = createRasterLayer({
      name: 'Photo',
      width: 8,
      height: 8,
      opacity: 0.75,
      blendMode: 'multiply',
      hasMask: true,
      maskEnabled: true,
    });
    base.effects = [bw];
    const doc = createDocument({ name: 'Portrait', width: 8, height: 8, layers: [base] });

    const { bridge, layerStore, maskStore } = createMockBridge(
      [[base.id, new Uint8Array(8 * 8 * 4).fill(120)]],
      [[base.id, new Uint8Array(8 * 8 * 4).fill(200)]],
    );

    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().setResourceBridge(bridge as never);

    const params1: BackgroundBlurParams = {
      aperture: 0.55,
      focus: SUBJECT_FOCUS_DEFAULT,
      groundY: 0.78,
      hasGround: true,
    };
    const ok1 = await commitBackgroundBlurLayer({
      documentId: doc.id,
      sourceLayerId: base.id,
      existingBlurLayerId: null,
      width: 8,
      height: 8,
      pixels: new Uint8Array(8 * 8 * 4).fill(180),
      params: params1,
      matteAlpha8: null,
      signal: new AbortController().signal,
    });
    expect(ok1).toBe(true);

    const after1 = useEditorStore.getState().document!;
    expect(after1.layers).toHaveLength(2);
    const sourceAfter1 = after1.layers[0]!;
    const blurAfter1 = after1.layers[1]!;
    // Source stays untouched & hidden to avoid double-compositing; Background Blur inherits effects, opacity, blendMode, mask.
    expect(sourceAfter1.visible).toBe(false);
    expect(layerStore.get(base.id)![0]).toBe(120);
    expect(blurAfter1.name).toBe(BACKGROUND_BLUR_LAYER_NAME);
    expect(blurAfter1.visible).toBe(true);
    expect(blurAfter1.opacity).toBe(0.75);
    expect(blurAfter1.blendMode).toBe('multiply');
    expect(blurAfter1.hasMask).toBe(true);
    expect(maskStore.get(blurAfter1.id)![0]).toBe(200);
    expect(blurAfter1.effects).toHaveLength(1);
    expect(blurAfter1.effects[0]!.type).toBe('desaturate');
    expect(blurAfter1.backgroundBlur).toEqual({
      version: 1,
      sourceLayerId: base.id,
      ...params1,
    });

    // Save & reload `.gimpshop` archive preserves `layer.backgroundBlur` without losing parameters.
    const archive = await createGimpshopArchive({
      document: after1,
      readLayerPixels: (layer) => ({ width: 8, height: 8, data: layerStore.get(layer.id)! }),
      readMaskPixels: (layer) => ({ width: 8, height: 8, data: maskStore.get(layer.id)! }),
      encodePixels: async (px) => new Uint8Array(px.data),
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const reopened = await parseGimpshopProject(new File([new Uint8Array(archive)], 'portrait.gimpshop'));
    expect(reopened.document.layers[1]!.backgroundBlur).toEqual(blurAfter1.backgroundBlur);

    // Re-edit to aperture 0.95 (even after hiding the blur layer and shifting source offset).
    const hiddenDoc = {
      ...after1,
      layers: after1.layers.map((l) => (
        l.id === blurAfter1.id
          ? { ...l, visible: false }
          : l.id === base.id
            ? { ...l, offset: { x: 12, y: 6 } }
            : l
      )),
    };
    useEditorStore.getState().setDocument(hiddenDoc);
    const params2: BackgroundBlurParams = { ...params1, aperture: 0.95 };
    const ok2 = await commitBackgroundBlurLayer({
      documentId: hiddenDoc.id,
      sourceLayerId: base.id,
      existingBlurLayerId: blurAfter1.id,
      width: 8,
      height: 8,
      pixels: new Uint8Array(8 * 8 * 4).fill(210),
      params: params2,
      matteAlpha8: null,
      signal: new AbortController().signal,
    });
    expect(ok2).toBe(true);
    const after2 = useEditorStore.getState().document!;
    expect(after2.layers[1]!.visible).toBe(true);
    expect(after2.layers[1]!.offset).toEqual({ x: 12, y: 6 });
    expect(resolveBackgroundBlurTarget(after2)?.savedParams).toEqual(params2);

    // Undo after re-edit reverts pixels AND persisted parameters back to params1 (not stale params2).
    useEditorStore.getState().undo();
    const afterUndoReedit = useEditorStore.getState().document!;
    expect(layerStore.get(blurAfter1.id)![0]).toBe(180);
    expect(resolveBackgroundBlurTarget(afterUndoReedit)?.savedParams).toEqual(params1);

    // Failed restoreLayerChecked must throw (so History rolls back instead of silently leaving stale pixels).
    bridge.setFailRestore(true);
    expect(() => useEditorStore.getState().redo()).toThrow('Background Blur pixels could not be restored.');
    expect(useEditorStore.getState().document!.layers[1]!.backgroundBlur?.aperture).toBe(params1.aperture);
    bridge.setFailRestore(false);

    // Redo succeeds again once restore works.
    useEditorStore.getState().redo();
    expect(resolveBackgroundBlurTarget(useEditorStore.getState().document!)?.savedParams).toEqual(params2);
  });
});
