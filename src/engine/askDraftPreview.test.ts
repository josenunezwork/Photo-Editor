import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createAdjustmentNode } from './ops/registry';
import {
  ASK_STARTER_THUMBNAIL_CSS_PX,
  askDraftPreviewScale,
  askStarterThumbnailScale,
  resolveAskDraftPreviewWindow,
  scaleAskDraftDocument,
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
});
