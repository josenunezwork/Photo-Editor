import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { createAdjustmentNode } from './ops/registry';
import {
  ASK_STARTER_THUMBNAIL_CSS_PX,
  askDraftPreviewScale,
  askStarterThumbnailScale,
  isWindowCroppedLayer,
  resolveAskDraftPreviewWindow,
  scaleAskDraftDocument,
  shouldPreviewAtViewport,
  windowAskDraftDocument,
  type AskDraftSelectionCache,
} from './askDraftPreview';

describe('Ask preview graph', () => {
  it('uses physical display resolution and grows with zoom without exceeding the device', () => {
    const doc = { width: 6000, height: 4000 };
    const canvas = { width: 1200, height: 800, dpr: 2 };
    expect(askDraftPreviewScale(doc, { zoom: 0.2, panX: 0, panY: 0 }, canvas, 16384)).toBe(0.4);
    expect(askDraftPreviewScale(doc, { zoom: 1, panX: 0, panY: 0 }, canvas, 4096)).toBe(4096 / 6000);
  });

  it('scales pixel-space values and geometry while retaining normalized values and the original graph', () => {
    const layer = createRasterLayer({ name: 'photo', width: 6000, height: 4000, offset: { x: 40, y: 80 } });
    layer.effects = [
      { ...createAdjustmentNode('gaussian-blur'), params: { stdDevX: 40, stdDevY: 20 } },
      { ...createAdjustmentNode('vignette'), params: { feather: 0.5, midpoint: 0.6 } },
    ];
    const document = createDocument({ name: 'photo', width: 6000, height: 4000, layers: [layer] });
    const preview = scaleAskDraftDocument(document, 0.25);
    expect(preview.width).toBe(1500);
    expect(preview.layers[0]?.offset).toEqual({ x: 10, y: 20 });
    expect(preview.layers[0]?.effects[0]?.params).toEqual({ stdDevX: 10, stdDevY: 5 });
    expect(preview.layers[0]?.effects[1]?.params).toEqual({ feather: 0.5, midpoint: 0.6 });
    expect(document.layers[0]?.effects[0]?.params.stdDevX).toBe(40);
  });

  it('gives the on-screen draft whole-pixel layers that cover the photo, and leaves measured callers exact', () => {
    const photo = createRasterLayer({ name: 'photo', width: 2449, height: 1633 });
    const placed = createRasterLayer({ name: 'placed', width: 400, height: 300, offset: { x: 10, y: 20 } });
    const document = createDocument({ name: 'fit', width: 2449, height: 1633, layers: [photo, placed] });
    const scale = 0.69;
    const window = resolveAskDraftPreviewWindow(document, scale, { zoom: scale, panX: 0, panY: 0 }, { width: 1440, height: 900, dpr: 1 });
    expect(window.cropped).toBe(false);
    const screen = windowAskDraftDocument(document, window, undefined, true);
    // 1690 x 1127 texels drawn over 1690 x 1127 draft pixels: one texel per pixel, no second resample.
    expect(screen.layers[0]?.size).toEqual({ w: 1690, h: 1127 });
    expect(screen.layers[0]?.sourceSize).toEqual({ w: 1690, h: 1127 });
    // A layer that does not cover the photo keeps its exact place and size.
    expect(screen.layers[1]?.size).toEqual({ w: 400 * scale, h: 300 * scale });
    expect(screen.layers[1]?.offset).toEqual({ x: 10 * scale, y: 20 * scale });
    expect(windowAskDraftDocument(document, window).layers[0]?.size).toEqual({ w: 2449 * scale, h: 1633 * scale });
    expect(scaleAskDraftDocument(document, scale).layers[0]?.size).toEqual({ w: 2449 * scale, h: 1633 * scale });
  });

  it('sizes the filters of an enlarged layer to the texture the on-screen draft keeps for it', () => {
    const draftOf = (size: { w: number; h: number }, wholePixelLayers = true) => {
      const logo = createRasterLayer({ name: 'logo', width: 400, height: 400, offset: { x: 100, y: 100 } });
      logo.size = size;
      logo.effects = [
        { ...createAdjustmentNode('gaussian-blur'), params: { stdDevX: 20, stdDevY: 20 } },
        { ...createAdjustmentNode('high-pass'), params: { radius: 16 } },
      ];
      const document = createDocument({ name: 'placed', width: 4000, height: 3000, layers: [logo] });
      const window = { scale: 0.25, x: 0, y: 0, width: 1000, height: 750, fullWidth: 1000, fullHeight: 750, cropped: false };
      const layer = windowAskDraftDocument(document, window, undefined, wholePixelLayers).layers[0]!;
      return { source: layer.sourceSize, blur: layer.effects[0]!.params, radius: layer.effects[1]!.params.radius };
    };
    // The draft keeps all 400 texels, so the filter is the settled one.
    expect(draftOf({ w: 1600, h: 1600 })).toEqual({ source: { w: 400, h: 400 }, blur: { stdDevX: 20, stdDevY: 20 }, radius: 16 });
    expect(draftOf({ w: 1200, h: 1200 })).toEqual({ source: { w: 300, h: 300 }, blur: { stdDevX: 15, stdDevY: 15 }, radius: 12 });
    // Stretched one way only: each axis follows its own texture.
    expect(draftOf({ w: 1600, h: 400 })).toEqual({ source: { w: 400, h: 100 }, blur: { stdDevX: 20, stdDevY: 5 }, radius: 8 });
    // At or below its own size the draft scale is the texture scale, as before.
    expect(draftOf({ w: 400, h: 400 })).toEqual({ source: { w: 100, h: 100 }, blur: { stdDevX: 5, stdDevY: 5 }, radius: 4 });
    expect(draftOf({ w: 200, h: 200 }).blur).toEqual({ stdDevX: 5, stdDevY: 5 });
    // Measured callers build the texture at the draft scale whatever the layer's size, so their filters keep it.
    expect(draftOf({ w: 1600, h: 1600 }, false).blur).toEqual({ stdDevX: 5, stdDevY: 5 });
  });

  it('retains selected-area coverage in the scaled graph without modifying the selection', () => {
    const document = createDocument({ name: 'selection', width: 4, height: 4 });
    document.selection = { id: 'selection', width: 4, height: 4,
      data: new Float32Array([0, 0, 1, 1, 0, 0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0]),
      bounds: { x: 0, y: 0, w: 4, h: 4 }, feather: 2 };
    const preview = scaleAskDraftDocument(document, 0.5);
    expect([...preview.selection!.data]).toEqual([0, 1, 1, 0]);
    expect(preview.selection!.feather).toBe(1);
    expect(document.selection.data).toHaveLength(16);
  });

  it('caps starter thumbnail scale at the requested device long edge without upscaling small photos', () => {
    expect(ASK_STARTER_THUMBNAIL_CSS_PX).toBe(160);
    expect(askStarterThumbnailScale({ width: 4000, height: 3000 }, 320, 16384)).toBeCloseTo(320 / 4000, 8);
    expect(askStarterThumbnailScale({ width: 120, height: 90 }, 320, 16384)).toBe(1);
    expect(askStarterThumbnailScale({ width: 8000, height: 6000 }, 2048, 1024)).toBeCloseTo(1024 / 8000, 8);
  });

  it('renders fit zoom whole at screen resolution and refines only the visible region at 100% zoom on a 48 MP photo', () => {
    const base = createRasterLayer({ name: 'photo', width: 8000, height: 6000 });
    base.effects = [
      { ...createAdjustmentNode('gaussian-blur'), params: { stdDevX: 12, stdDevY: 12 } },
      { ...createAdjustmentNode('shadows-highlights'), params: { shadows: 0.35, highlights: -0.2, radius: 0 } },
    ];
    const doc = createDocument({ name: 'landscape-48mp', width: 8000, height: 6000, layers: [base] });
    doc.selection = {
      id: 'sel-48mp',
      width: 8000,
      height: 6000,
      data: new Float32Array(8000 * 6000).fill(1),
      bounds: { x: 0, y: 0, w: 8000, h: 6000 },
      feather: 4,
    };
    const canvas = { width: 972, height: 760, dpr: 1 };

    const fitScale = askDraftPreviewScale(doc, { zoom: 0.1075, panX: 56, panY: 57 }, canvas, 16384);
    const fitWindow = resolveAskDraftPreviewWindow(doc, fitScale, { zoom: 0.1075, panX: 56, panY: 57 }, canvas);
    expect(fitWindow.cropped).toBe(false);
    expect(fitWindow.width * fitWindow.height).toBeLessThan(600_000);

    const zoom100Viewport = { zoom: 1, panX: -3200, panY: -2400 };
    const zoomScale = askDraftPreviewScale(doc, zoom100Viewport, canvas, 16384);
    expect(zoomScale).toBe(1);
    const zoomWindow = resolveAskDraftPreviewWindow(doc, zoomScale, zoom100Viewport, canvas);
    expect(zoomWindow.cropped).toBe(true);
    expect(zoomWindow.width * zoomWindow.height).toBeLessThan(doc.width * doc.height * 0.25);
    expect(zoomWindow.x).toBeGreaterThan(0);
    expect(zoomWindow.y).toBeGreaterThan(0);

    // Small pans inside the overscan margin reuse the exact same window.
    const smallPanWindow = resolveAskDraftPreviewWindow(
      doc,
      zoomScale,
      { zoom: 1, panX: zoom100Viewport.panX - 40, panY: zoom100Viewport.panY - 30 },
      canvas,
      zoomWindow,
    );
    expect(smallPanWindow).toBe(zoomWindow);

    // Large pans shift to a new visible window.
    const largePanWindow = resolveAskDraftPreviewWindow(
      doc,
      zoomScale,
      { zoom: 1, panX: -500, panY: -400 },
      canvas,
      zoomWindow,
    );
    expect(largePanWindow.cropped).toBe(true);
    expect(largePanWindow.x).toBeLessThan(zoomWindow.x);

    // Windowed preview preserves full-document shadows-highlights radius and caches selection resampling.
    const selectionCache: { current: AskDraftSelectionCache | null } = { current: null };
    const windowedA = windowAskDraftDocument(doc, zoomWindow, selectionCache);
    const windowedB = windowAskDraftDocument(doc, zoomWindow, selectionCache);
    expect(windowedA.layers[0]?.effects[1]?.params.radius).toBe(300);
    expect(windowedB.selection).toBe(windowedA.selection);
    expect(windowedA.selection?.width).toBe(zoomWindow.width);
    expect(windowedA.selection?.height).toBe(zoomWindow.height);

    // Pre-downsampled draft layers (such as draft-resolution denoise) keep viewport resolution instead of double-downscaling.
    const draftBackingDoc = {
      ...doc,
      layers: [{ ...doc.layers[0]!, sourceSize: { w: 896, h: 672 } }],
    };
    const fitScaled = windowAskDraftDocument(draftBackingDoc, {
      scale: 0.2,
      x: 0,
      y: 0,
      width: Math.round(doc.width * 0.2),
      height: Math.round(doc.height * 0.2),
      fullWidth: Math.round(doc.width * 0.2),
      fullHeight: Math.round(doc.height * 0.2),
      cropped: false,
    });
    expect(fitScaled.layers[0]?.sourceSize.w).toBeGreaterThanOrEqual(896);
  });

  it('keeps 100% zoomed preview windowed with a Contact Shadow, repositioned cutout, or hidden off-size layer', () => {
    const W = 6000;
    const H = 4000;
    const canvas = { width: 1440, height: 900, dpr: 1 };
    const viewport = { zoom: 1, panX: -2280, panY: -1550 };

    const photo = createRasterLayer({ id: 'photo', name: 'Photo', width: W, height: H });
    photo.effects = [
      { ...createAdjustmentNode('exposure'), id: 'exp', params: { exposure: 0.4, blackLevel: 0 } },
      { ...createAdjustmentNode('sharpen'), id: 'shp', params: { stdDev: 2, scale: 0.5 } },
    ];
    const shadow = createRasterLayer({
      id: 'shadow',
      name: 'Contact Shadow',
      width: 1200,
      height: 300,
      offset: { x: 2400, y: 2100 },
      opacity: 0.35,
    });
    shadow.effects = [{ ...createAdjustmentNode('gaussian-blur'), id: 'blur', params: { stdDevX: 12, stdDevY: 12 } }];
    const cutout = createRasterLayer({
      id: 'cutout',
      name: 'Cutout',
      width: 2000,
      height: 2500,
      offset: { x: 2000, y: 750 },
    });
    cutout.effects = [{ ...createAdjustmentNode('shadows-highlights'), id: 'sh', params: { shadows: 0.2, highlights: 0, radius: 0 } }];
    const hiddenRotated = createRasterLayer({
      id: 'hidden-ref',
      name: 'Hidden Ref',
      width: 1200,
      height: 900,
      offset: { x: 40, y: 60 },
      rotation: 0.25,
      visible: false,
    });

    // Hidden rotated/off-size layer must not disable windowing or inflate the window.
    const controlDoc = createDocument({ name: 'control', width: W, height: H, layers: [photo] });
    const hiddenDoc = createDocument({ name: 'hidden', width: W, height: H, layers: [photo, hiddenRotated] });
    const controlWindow = resolveAskDraftPreviewWindow(controlDoc, 1, viewport, canvas);
    const hiddenWindow = resolveAskDraftPreviewWindow(hiddenDoc, 1, viewport, canvas);
    expect(hiddenWindow).toEqual(controlWindow);
    expect(hiddenWindow.cropped).toBe(true);
    expect(shouldPreviewAtViewport(hiddenDoc, viewport, canvas, 16384)).toBe(true);

    // Visible Contact Shadow + repositioned cutout stays windowed with translated offsets and own sourceSize.
    const shadowDoc = createDocument({ name: 'shadow-doc', width: W, height: H, layers: [photo, shadow, cutout, hiddenRotated] });
    const shadowWindow = resolveAskDraftPreviewWindow(shadowDoc, 1, viewport, canvas);
    expect(shadowWindow.cropped).toBe(true);
    expect(shadowWindow.width * shadowWindow.height).toBeLessThan(W * H * 0.2);
    expect(shouldPreviewAtViewport(shadowDoc, viewport, canvas, 16384)).toBe(true);
    expect(isWindowCroppedLayer(photo, shadowDoc)).toBe(true);
    expect(isWindowCroppedLayer(shadow, shadowDoc)).toBe(false);
    expect(isWindowCroppedLayer(cutout, shadowDoc)).toBe(false);

    const windowed = windowAskDraftDocument(shadowDoc, shadowWindow, undefined, true);
    expect(windowed.layers[0]?.offset).toEqual({ x: 0, y: 0 });
    expect(windowed.layers[0]?.size).toEqual({ w: shadowWindow.width, h: shadowWindow.height });
    expect(windowed.layers[0]?.sourceSize).toEqual({ w: shadowWindow.width, h: shadowWindow.height });

    expect(windowed.layers[1]?.offset).toEqual({ x: 2400 - shadowWindow.x, y: 2100 - shadowWindow.y });
    expect(windowed.layers[1]?.size).toEqual({ w: 1200, h: 300 });
    expect(windowed.layers[1]?.sourceSize).toEqual({ w: 1200, h: 300 });

    expect(windowed.layers[2]?.offset).toEqual({ x: 2000 - shadowWindow.x, y: 750 - shadowWindow.y });
    expect(windowed.layers[2]?.size).toEqual({ w: 2000, h: 2500 });
    expect(windowed.layers[2]?.sourceSize).toEqual({ w: 2000, h: 2500 });
    // Non-cropped layer keeps its own auto-radius (0), not the 6000x4000 document's radius.
    expect(windowed.layers[2]?.effects[0]?.params.radius).toBe(0);

    // Visible rotated layers and offset masked adjustment layers still fall back conservatively to full frame.
    const rotatedDoc = createDocument({
      name: 'rotated',
      width: W,
      height: H,
      layers: [photo, { ...cutout, rotation: 0.1 }],
    });
    expect(resolveAskDraftPreviewWindow(rotatedDoc, 1, viewport, canvas).cropped).toBe(false);

    const offsetMaskedAdj = {
      ...createAdjustmentLayer({
        id: 'adj-masked',
        name: 'Masked Adj',
        width: W,
        height: H,
        effects: [],
      }),
      offset: { x: 20, y: 0 },
      hasMask: true,
      maskEnabled: true,
    };
    const maskedAdjDoc = createDocument({ name: 'adj-masked', width: W, height: H, layers: [photo, offsetMaskedAdj] });
    expect(resolveAskDraftPreviewWindow(maskedAdjDoc, 1, viewport, canvas).cropped).toBe(false);
  });
});
