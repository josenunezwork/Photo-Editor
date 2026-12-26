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
import { hexToRgba, rgbaToLinearTuple } from '@/lib/color/color';
import { documentSelectionToSource } from '@/lib/layer/layerTransform';
import type { Selection } from '@/model/Selection';
import {
  BACKDROP_PREVIEW_LAYER_ID,
  buildBackdropReplacementPreview,
  topDownMaskToRgba8,
} from './backdropReplacementPreview';
import { Compositor } from './Compositor';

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

  it('keeps a mask as soft and in the same place as the settled photo', () => {
    const maskOf = (size: { w: number; h: number }, wholePixelLayers = true) => {
      const logo = { ...createRasterLayer({ name: 'logo', width: 400, height: 400 }), size, hasMask: true,
        maskProperties: { feather: 20, density: 0.5, offset: { x: 40, y: -80 } } };
      const document = createDocument({ name: 'placed', width: 4000, height: 3000, layers: [logo] });
      const window = { scale: 0.25, x: 0, y: 0, width: 1000, height: 750, fullWidth: 1000, fullHeight: 750, cropped: false };
      return windowAskDraftDocument(document, window, undefined, wholePixelLayers).layers[0]!.maskProperties;
    };
    expect(maskOf({ w: 400, h: 400 })).toEqual({ feather: 5, density: 0.5, offset: { x: 10, y: -20 } });
    // Enlarged, the on-screen draft keeps all 400 texels of the layer and of its mask, so the feather is the settled one.
    expect(maskOf({ w: 1600, h: 1600 })).toEqual({ feather: 20, density: 0.5, offset: { x: 10, y: -20 } });
    expect(maskOf({ w: 1600, h: 1600 }, false)?.feather).toBe(5);
  });

  it('reads past a cropped window for a feathered or moved mask, and lays a smaller picture over the whole photo', () => {
    const photo = { ...createRasterLayer({ name: 'photo', width: 6000, height: 4000 }), hasMask: true };
    const documentOf = (...layers: (typeof photo)[]) => createDocument({ name: 'zoomed', width: 6000, height: 4000, layers });
    const windowFor = (...masks: (typeof photo)['maskProperties'][]) => resolveAskDraftPreviewWindow(
      documentOf(...masks.map((maskProperties, at) => ({ ...photo, id: `photo-${at}`, maskProperties }))), 1,
      { zoom: 1, panX: -2000, panY: -1500 }, { width: 1000, height: 700, dpr: 1 });
    const plain = windowFor(undefined);
    expect(plain.cropped).toBe(true);
    expect(windowFor({ feather: 40 }).x).toBe(plain.x - 134);
    expect(windowFor({ offset: { x: -300, y: 90 } }).x).toBe(plain.x - 300);
    // Many masks reach no further than the widest of them.
    expect(windowFor({ feather: 40 }, { feather: 30 }, { feather: 20 }).x).toBe(plain.x - 134);

    const half = { ...photo, sourceSize: { w: 3000, h: 2000 } };
    expect(windowAskDraftDocument(documentOf(half), plain, undefined, true).layers[0])
      .toMatchObject({ offset: { x: -plain.x, y: -plain.y }, size: { w: 6000, h: 4000 }, sourceSize: { w: 3000, h: 2000 } });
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

describe('backdropReplacementPreview', () => {
  function createSubjectSelection(width: number, height: number, rect: { x: number; y: number; w: number; h: number }): Selection {
    const data = new Float32Array(width * height);
    for (let y = rect.y; y < rect.y + rect.h; y += 1) {
      for (let x = rect.x; x < rect.x + rect.w; x += 1) {
        data[y * width + x] = 1;
      }
    }
    return { id: 'sel-subject', width, height, data, bounds: rect, feather: 0 };
  }

  function createMockWebGL2Canvas(width = 640, height = 480) {
    let nextId = 1;
    let activeUnit = 0;
    let scissorEnabled = false;
    let scissorRect: [number, number, number, number] = [0, 0, 0, 0];
    let viewportRect: [number, number, number, number] = [0, 0, width, height];
    let boundFbo: object | null = null;
    let currentProgram: object | null = null;
    const boundTextures = new Map<number, object | null>();
    const liveTextures = new Set<object>();
    let textureCreates = 0;
    let textureDeletes = 0;
    const clearColors: Array<readonly [number, number, number, number]> = [];
    let pendingClearColor: readonly [number, number, number, number] = [0, 0, 0, 0];

    const GL = {
      ARRAY_BUFFER: 0x8892,
      ACTIVE_TEXTURE: 0x84e0,
      BLEND: 0x0be2,
      CLAMP_TO_EDGE: 0x812f,
      COLOR_ATTACHMENT0: 0x8ce0,
      COLOR_BUFFER_BIT: 0x4000,
      COMPILE_STATUS: 0x8b81,
      CURRENT_PROGRAM: 0x8b8d,
      DEPTH_TEST: 0x0b71,
      FLOAT: 0x1406,
      FRAGMENT_SHADER: 0x8b30,
      FRAMEBUFFER: 0x8d40,
      FRAMEBUFFER_BINDING: 0x8ca6,
      FRAMEBUFFER_COMPLETE: 0x8cd5,
      HALF_FLOAT: 0x140b,
      LINEAR: 0x2601,
      LINK_STATUS: 0x8b82,
      MAX_TEXTURE_SIZE: 0x0d33,
      NEAREST: 0x2600,
      NO_ERROR: 0,
      NONE: 0,
      R16F: 0x822d,
      R8: 0x8229,
      READ_FRAMEBUFFER: 0x8ca8,
      RED: 0x1903,
      RGBA: 0x1908,
      RGBA16F: 0x881a,
      RGBA32F: 0x8814,
      RGBA8: 0x8058,
      SCISSOR_BOX: 0x0c10,
      SCISSOR_TEST: 0x0c11,
      STATIC_DRAW: 0x88e4,
      STENCIL_TEST: 0x0b90,
      TEXTURE0: 0x84c0,
      TEXTURE_2D: 0x0de1,
      TEXTURE_BINDING_2D: 0x8069,
      TEXTURE_MAG_FILTER: 0x2800,
      TEXTURE_MIN_FILTER: 0x2801,
      TEXTURE_WRAP_S: 0x2802,
      TEXTURE_WRAP_T: 0x2803,
      TRIANGLES: 0x0004,
      TRIANGLE_STRIP: 0x0005,
      UNPACK_ALIGNMENT: 0x0cf5,
      UNPACK_FLIP_Y_WEBGL: 0x9240,
      UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
      UNSIGNED_BYTE: 0x1401,
      VERTEX_SHADER: 0x8b31,
      VIEWPORT: 0x0ba2,
    };

    const gl = {
      ...GL,
      drawingBufferWidth: width,
      drawingBufferHeight: height,
      getExtension: (name: string) => (name === 'EXT_color_buffer_float' ? {} : null),
      getParameter: (param: number) => {
        if (param === GL.MAX_TEXTURE_SIZE) return 16384;
        if (param === GL.ACTIVE_TEXTURE) return GL.TEXTURE0 + activeUnit;
        if (param === GL.FRAMEBUFFER_BINDING) return boundFbo;
        if (param === GL.CURRENT_PROGRAM) return currentProgram;
        if (param === GL.TEXTURE_BINDING_2D) return boundTextures.get(activeUnit) ?? null;
        if (param === GL.VIEWPORT) return new Int32Array(viewportRect);
        if (param === GL.SCISSOR_BOX) return new Int32Array(scissorRect);
        return 0;
      },
      isContextLost: () => false,
      getError: () => GL.NO_ERROR,
      enable: (cap: number) => { if (cap === GL.SCISSOR_TEST) scissorEnabled = true; },
      disable: (cap: number) => { if (cap === GL.SCISSOR_TEST) scissorEnabled = false; },
      isEnabled: (cap: number) => cap === GL.SCISSOR_TEST && scissorEnabled,
      scissor: (x: number, y: number, w: number, h: number) => { scissorRect = [x, y, w, h]; },
      viewport: (x: number, y: number, w: number, h: number) => { viewportRect = [x, y, w, h]; },
      pixelStorei: () => undefined,
      clearColor: (r: number, g: number, b: number, a: number) => { pendingClearColor = [r, g, b, a]; },
      clear: () => { clearColors.push(pendingClearColor); },
      createShader: () => ({ id: nextId++ }),
      shaderSource: () => undefined,
      compileShader: () => undefined,
      getShaderParameter: () => true,
      getShaderInfoLog: () => '',
      deleteShader: () => undefined,
      createProgram: () => ({ id: nextId++ }),
      attachShader: () => undefined,
      linkProgram: () => undefined,
      getProgramParameter: () => true,
      getProgramInfoLog: () => '',
      deleteProgram: () => undefined,
      useProgram: (program: object | null) => { currentProgram = program; },
      getUniformLocation: (_program: object, name: string) => ({ name }),
      uniform1i: () => undefined,
      uniform1f: () => undefined,
      uniform2f: () => undefined,
      uniform2fv: () => undefined,
      uniform3f: () => undefined,
      uniform3fv: () => undefined,
      uniform4f: () => undefined,
      uniform4fv: () => undefined,
      uniform1fv: () => undefined,
      uniformMatrix3fv: () => undefined,
      uniformMatrix4fv: () => undefined,
      getAttribLocation: () => 0,
      createBuffer: () => ({ id: nextId++ }),
      bindBuffer: () => undefined,
      bufferData: () => undefined,
      deleteBuffer: () => undefined,
      createVertexArray: () => ({ id: nextId++ }),
      bindVertexArray: () => undefined,
      deleteVertexArray: () => undefined,
      enableVertexAttribArray: () => undefined,
      vertexAttribPointer: () => undefined,
      createTexture: () => {
        const tex = { id: nextId++ };
        liveTextures.add(tex);
        textureCreates += 1;
        return tex;
      },
      deleteTexture: (tex: object | null) => {
        if (tex && liveTextures.delete(tex)) textureDeletes += 1;
      },
      activeTexture: (unit: number) => { activeUnit = unit - GL.TEXTURE0; },
      bindTexture: (_target: number, tex: object | null) => { boundTextures.set(activeUnit, tex); },
      texParameteri: () => undefined,
      texImage2D: () => undefined,
      texSubImage2D: () => undefined,
      createFramebuffer: () => ({ id: nextId++ }),
      deleteFramebuffer: () => undefined,
      bindFramebuffer: (_target: number, fbo: object | null) => { boundFbo = fbo; },
      framebufferTexture2D: () => undefined,
      checkFramebufferStatus: () => GL.FRAMEBUFFER_COMPLETE,
      drawArrays: () => undefined,
      flush: () => undefined,
      finish: () => undefined,
      blendFunc: () => undefined,
      blendFuncSeparate: () => undefined,
      blendEquation: () => undefined,
      blendEquationSeparate: () => undefined,
      colorMask: () => undefined,
      readPixels: () => undefined,
    };

    const canvas = {
      width,
      height,
      getContext: (kind: string) => (kind === 'webgl2' ? gl : null),
    } as unknown as HTMLCanvasElement;

    return {
      canvas,
      clearColors,
      liveTextures,
      stats: () => ({ textureCreates, textureDeletes, live: liveTextures.size }),
    };
  }

  describe('buildBackdropReplacementPreview', () => {
    it('matches replaceLayerBackground layer order, linear fill, and documentSelectionToSource mapping on offset/scaled layers', () => {
      const base = {
        ...createRasterLayer({ name: 'Product', width: 20, height: 10 }),
        offset: { x: 4, y: 2 },
        size: { w: 12, h: 8 },
        sourceSize: { w: 20, h: 10 },
      };
      const doc = createDocument({ name: 'Shot', width: 20, height: 10, layers: [base] });
      const subject = createSubjectSelection(20, 10, { x: 6, y: 3, w: 6, h: 4 });

      const white = buildBackdropReplacementPreview(doc, {
        layerId: base.id,
        subjectSelection: subject,
        color: '#ffffff',
      });
      expect(white).not.toBeNull();
      expect(white!.plan.document.layers.map(layer => layer.id)).toEqual([BACKDROP_PREVIEW_LAYER_ID, base.id]);
      expect(white!.plan.targetLayer.hasMask).toBe(true);
      expect(white!.plan.targetLayer.maskEnabled).toBe(true);
      expect(white!.plan.backdropFill).toEqual(rgbaToLinearTuple(hexToRgba('#ffffff')));
      expect(Array.from(white!.plan.pendingMaskSource!.data)).toEqual(
        Array.from(documentSelectionToSource(subject, base).data),
      );
      // Original document is untouched.
      expect(doc.layers).toHaveLength(1);
      expect(doc.layers[0]!.hasMask).toBe(false);

      // Switching to custom color reuses the cached source-mapped mask.
      const custom = buildBackdropReplacementPreview(doc, {
        layerId: base.id,
        subjectSelection: subject,
        color: '#22aa66',
      }, white!.maskCache);
      expect(custom!.plan.pendingMaskSource).toBe(white!.plan.pendingMaskSource);
      expect(custom!.plan.backdropFill).toEqual(rgbaToLinearTuple(hexToRgba('#22aa66')));

      // Transparent omits the synthetic backdrop layer while keeping the pending mask.
      const transparent = buildBackdropReplacementPreview(doc, {
        layerId: base.id,
        subjectSelection: subject,
        color: null,
      }, custom!.maskCache);
      expect(transparent!.plan.document.layers.map(layer => layer.id)).toEqual([base.id]);
      expect(transparent!.plan.backdropLayerId).toBeNull();
      expect(transparent!.plan.backdropFill).toBeNull();
      expect(transparent!.plan.pendingMaskSource).toBe(white!.plan.pendingMaskSource);
    });

    it('keeps an existing mask intact and refuses transparent mode when existingMask is true', () => {
      const masked = {
        ...createRasterLayer({ name: 'Cutout', width: 20, height: 10 }),
        hasMask: true,
        maskEnabled: true,
      };
      const doc = createDocument({ name: 'Masked', width: 20, height: 10, layers: [masked] });

      const white = buildBackdropReplacementPreview(doc, {
        layerId: masked.id,
        subjectSelection: null,
        color: '#ffffff',
      });
      expect(white).not.toBeNull();
      expect(white!.plan.pendingMaskSource).toBeNull();
      expect(white!.plan.document.layers.map(layer => layer.id)).toEqual([BACKDROP_PREVIEW_LAYER_ID, masked.id]);

      expect(buildBackdropReplacementPreview(doc, {
        layerId: masked.id,
        subjectSelection: null,
        color: null,
      })).toBeNull();
    });

    it('flips top-down selection coverage to bottom-up RGBA8 rows', () => {
      const data = new Float32Array([1, 0, 0, 0.5]);
      const rgba = topDownMaskToRgba8(data, 2, 2);
      // Bottom-up row 0 comes from top-down row 1 ([0, 0.5]); row 1 comes from row 0 ([1, 0]).
      expect(Array.from(rgba)).toEqual([
        0, 0, 0, 255,
        128, 128, 128, 255,
        255, 255, 255, 255,
        0, 0, 0, 255,
      ]);
    });
  });

  describe('Compositor.renderBackdropPreview', () => {
    it('previews White, Custom, and Transparent on the draft child compositor without touching canonical textures or masks', () => {
      const mock = createMockWebGL2Canvas(640, 480);
      const compositor = new Compositor(mock.canvas);
      const layer = createRasterLayer({ name: 'Photo', width: 200, height: 120 });
      const doc = createDocument({ name: 'Product', width: 200, height: 120, layers: [layer] });
      compositor.createLayerTexture(layer, [0.5, 0.4, 0.3, 1]);

      const canonicalTextureBefore = compositor.resources.getTexture(layer.id);
      const canonicalMaskBefore = compositor.resources.getMask(layer.id);
      const canonicalRevBefore = compositor.getSourceRevision(layer.id);
      expect(canonicalTextureBefore).not.toBeNull();
      expect(canonicalMaskBefore).toBeNull();

      const subject = createSubjectSelection(200, 120, { x: 40, y: 20, w: 100, h: 80 });
      const viewport = { zoom: 1, panX: 0, panY: 0 };
      const canvasSize = { width: 640, height: 480, dpr: 1 };

      // 1. White preview
      compositor.renderBackdropPreview(doc, viewport, canvasSize, {
        layerId: layer.id,
        subjectSelection: subject,
        color: '#ffffff',
      });
      expect(compositor.resources.getTexture(layer.id)).toBe(canonicalTextureBefore);
      expect(compositor.resources.getMask(layer.id)).toBeNull();
      expect(compositor.resources.getTexture(BACKDROP_PREVIEW_LAYER_ID)).toBeNull();
      expect(compositor.getSourceRevision(layer.id)).toBe(canonicalRevBefore);

      // Child compositor holds both the synthetic backdrop layer and the pending cutout mask.
      const child = (compositor as unknown as { askDraftRenderer: Compositor | null }).askDraftRenderer;
      expect(child).not.toBeNull();
      expect(child!.resources.getTexture(BACKDROP_PREVIEW_LAYER_ID)).not.toBeNull();
      expect(child!.resources.getMask(layer.id)).not.toBeNull();

      // 2. Custom color preview updates the synthetic backdrop fill without mutating canonical state.
      mock.clearColors.length = 0;
      const expectedCustom = rgbaToLinearTuple(hexToRgba('#22aa66'));
      compositor.renderBackdropPreview(doc, viewport, canvasSize, {
        layerId: layer.id,
        subjectSelection: subject,
        color: '#22aa66',
      });
      expect(mock.clearColors.some(c =>
        Math.abs(c[0] - expectedCustom[0]) < 1e-4
        && Math.abs(c[1] - expectedCustom[1]) < 1e-4
        && Math.abs(c[2] - expectedCustom[2]) < 1e-4
        && c[3] === 1,
      )).toBe(true);
      expect(compositor.resources.getMask(layer.id)).toBeNull();

      // 3. Transparent preview removes the synthetic backdrop layer while keeping the cutout mask on the child.
      compositor.renderBackdropPreview(doc, viewport, canvasSize, {
        layerId: layer.id,
        subjectSelection: subject,
        color: null,
      });
      expect(child!.resources.getTexture(BACKDROP_PREVIEW_LAYER_ID)).toBeNull();
      expect(child!.resources.getMask(layer.id)).not.toBeNull();
      expect(compositor.resources.getMask(layer.id)).toBeNull();

      // 4. Settling back to full-res render (Cancel/Escape) clears transient preview mask & backdrop from child.
      compositor.render(doc, viewport, canvasSize);
      expect(child!.resources.getTexture(BACKDROP_PREVIEW_LAYER_ID)).toBeNull();
      expect(child!.resources.getMask(layer.id)).toBeNull();
      expect(compositor.resources.getTexture(layer.id)).toBe(canonicalTextureBefore);
      expect(compositor.resources.getMask(layer.id)).toBeNull();

      compositor.dispose();
      expect(mock.stats().live).toBe(0);
    });
  });
});
