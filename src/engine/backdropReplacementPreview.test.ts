import { describe, expect, it } from 'vitest';

import { hexToRgba, rgbaToLinearTuple } from '@/lib/color/color';
import { documentSelectionToSource } from '@/lib/layer/layerTransform';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';

import {
  BACKDROP_PREVIEW_LAYER_ID,
  buildBackdropReplacementPreview,
  topDownMaskToRgba8,
} from './backdropReplacementPreview';
import { Compositor } from './Compositor';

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
