import { describe, expect, it, vi } from 'vitest';

import { convolveKernel } from '@/tools/paint/convolve';
import { GpuPaintEvaluator, type GpuPaintHost } from './gpuPaint';
import type { Program } from './gl/program';
import type { Texture } from './gl/texture';
import { readFileSync } from 'node:fs';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { Compositor } from './Compositor';
import { paintImageFragmentShader } from './Compositor.shaders';
import { createDocument } from '@/model/Document';
import { ALL_CHANNELS_TARGETED } from '@/model/EditorValueTypes';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { createAdjustmentNode } from './ops/registry';

function createFakeGl() {
  const shaderSources: string[] = [];
  const uniformInts = new Map<string, number>();
  const uniformFloats = new Map<string, number>();
  let nextId = 1;
  let activeProgram = 0;
  const programUniformNames = new Map<object, string>();

  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    NEAREST: 0x2600,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    R16F: 0x822d,
    RED: 0x1903,
    HALF_FLOAT: 0x140b,
    RGBA8: 0x8058,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    FRAMEBUFFER: 0x8d40,
    FRAMEBUFFER_BINDING: 0x8ca6,
    READ_FRAMEBUFFER: 0x8ca8,
    DRAW_FRAMEBUFFER: 0x8ca9,
    COLOR_ATTACHMENT0: 0x8ce0,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    COLOR_BUFFER_BIT: 0x4000,
    SCISSOR_TEST: 0x0c11,
    BLEND: 0x0be2,
    FUNC_ADD: 0x8006,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    NO_ERROR: 0,
    createShader: vi.fn(() => ({ id: nextId++ })),
    shaderSource: vi.fn((_shader: unknown, src: string) => { shaderSources.push(src); }),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    getShaderInfoLog: vi.fn(() => ''),
    deleteShader: vi.fn(),
    createProgram: vi.fn(() => ({ id: nextId++ })),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    getProgramInfoLog: vi.fn(() => ''),
    deleteProgram: vi.fn(),
    useProgram: vi.fn((p: { id: number } | null) => { activeProgram = p?.id ?? 0; }),
    getUniformLocation: vi.fn((_p: unknown, name: string) => {
      const loc = { name, program: activeProgram };
      programUniformNames.set(loc, name);
      return loc;
    }),
    uniform1i: vi.fn((loc: object, v: number) => {
      const name = programUniformNames.get(loc);
      if (name) uniformInts.set(name, v);
    }),
    uniform1f: vi.fn((loc: object, v: number) => {
      const name = programUniformNames.get(loc);
      if (name) uniformFloats.set(name, v);
    }),
    uniform2f: vi.fn(),
    uniform2i: vi.fn(),
    uniform4f: vi.fn(),
    uniform4fv: vi.fn(),
    createTexture: vi.fn(() => ({ id: nextId++ })),
    bindTexture: vi.fn(),
    activeTexture: vi.fn(),
    texParameteri: vi.fn(),
    texImage2D: vi.fn(),
    deleteTexture: vi.fn(),
    createFramebuffer: vi.fn(() => ({ id: nextId++ })),
    bindFramebuffer: vi.fn(),
    framebufferTexture2D: vi.fn(),
    checkFramebufferStatus: vi.fn(() => 0x8cd5),
    deleteFramebuffer: vi.fn(),
    viewport: vi.fn(),
    enable: vi.fn(),
    disable: vi.fn(),
    scissor: vi.fn(),
    clearColor: vi.fn(),
    clear: vi.fn(),
    blendEquation: vi.fn(),
    blendFunc: vi.fn(),
    blitFramebuffer: vi.fn(),
    getParameter: vi.fn(() => null),
    getError: vi.fn(() => 0),
    isContextLost: vi.fn(() => false),
  } as unknown as WebGL2RenderingContext;

  return { gl, shaderSources, uniformInts, uniformFloats };
}

function createFakeTexture(width: number, height: number): Texture {
  return {
    width,
    height,
    handle: {} as WebGLTexture,
    bind: vi.fn(),
    setFilter: vi.fn(),
    destroy: vi.fn(),
  } as unknown as Texture;
}

function createEvaluator(width: number, height: number, options?: { selectionTexture?: Texture | null }) {
  const { gl, shaderSources, uniformInts, uniformFloats } = createFakeGl();
  const dest = createFakeTexture(width, height);
  const backup = createFakeTexture(width, height);
  const ensureLazyBackupBeforeRegionWrite = vi.fn();
  const bumpLayerSourceRevisionRegion = vi.fn();
  const selectionTexture = vi.fn(() => options?.selectionTexture ?? null);
  const setPaintCoverageUniforms = vi.fn((_kind, _erase, _effect, program: Program) => {
    program.setUniform('uMode', { kind: 'int', value: 0 });
    program.setUniform('uExposure', 0);
    program.setUniform('uTransferRange', { kind: 'int', value: 1 });
    program.setUniform('uSpongeMode', { kind: 'int', value: 0 });
    program.setUniform('uSpongeRate', 0);
    program.setUniform('uChannelWrite', [1, 1, 1, 1]);
  });

  const host: GpuPaintHost = {
    gl,
    caps: { colorBufferFloat: true } as GpuPaintHost['caps'],
    formats: { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT } as GpuPaintHost['formats'],
    quad: { drawFullscreen: vi.fn() } as unknown as GpuPaintHost['quad'],
    unavailable: () => false,
    withGlState: (op) => op(),
    sourceTexture: (id) => (id === 'backup-1' ? backup : null),
    drawableTexture: (layerId) => (layerId === 'layer-1' ? dest : null),
    materializeLayerPreviewTexture: vi.fn(),
    ensureLazyBackupBeforeRegionWrite,
    setPaintCoverageUniforms,
    paintChannelWrite: () => [1, 1, 1, 1],
    paintKeepsAlpha: () => false,
    bumpLayerSourceRevisionRegion,
    mergedSampleTexture: vi.fn(),
    captureMergedWitness: vi.fn(() => null),
    mergedWitnessMatches: vi.fn(() => false),
    copyTexture: vi.fn(),
    selectionTexture,
  };

  return {
    evaluator: new GpuPaintEvaluator(host),
    gl,
    shaderSources,
    uniformInts,
    uniformFloats,
    ensureLazyBackupBeforeRegionWrite,
    bumpLayerSourceRevisionRegion,
    selectionTexture,
  };
}

describe('GpuPaintEvaluator convolve mode (uMode == 5)', () => {
  it('sets uMode=5 and the kernel, and pads the lazy-backup read rect by its reach', () => {
    const width = 600;
    const height = 400;
    const { evaluator, shaderSources, uniformInts, uniformFloats, ensureLazyBackupBeforeRegionWrite } = createEvaluator(width, height);
    const kernel = convolveKernel('blur', 50, width, height);

    const applied = evaluator.applyBrushDabs(
      'layer-1', 'layer', 'backup-1', 'stroke-1', width, height,
      { x: 256, y: 128, w: 64, h: 64 },
      [{ x: 288, y: 160, radiusX: 32, radiusY: 32, flow: 0.6, buildUp: 0, hardness: 0.5, pencil: false }],
      true,
      [0, 0, 0, 1],
      1,
      false,
      'normal',
      { type: 'convolve', mode: 'blur', ...kernel },
    );

    expect(applied).toBe(true);
    expect(ensureLazyBackupBeforeRegionWrite).toHaveBeenCalledWith(
      'backup-1',
      'layer-1',
      'layer',
      { x: 256, y: 128, w: 64, h: 64 },
      { x: 252, y: 124, w: 72, h: 72 },
    );
    expect(uniformInts.get('uMode')).toBe(5);
    expect(uniformInts.get('uConvolveRadius')).toBe(kernel.radius);
    expect(uniformFloats.get('uConvolveSigma')).toBeCloseTo(kernel.sigma, 6);

    const paintShader = shaderSources.find((src) => src.includes('uConvolveGain'));
    expect(paintShader).toBeDefined();
    expect(paintShader).toContain('else if (uMode == 5)');
    expect(paintShader).toContain('texelFetch(uSource');
    // Guard against GLSL ES 3.00 reserved identifiers in the new shader block.
    const mode5Block = paintShader!.slice(paintShader!.indexOf('uMode == 5'));
    expect(mode5Block).not.toMatch(/\b(sample|filter)\b/);
  });

  it('clamps the lazy-backup extraReadRect at drawable edges and sharpens by a negative gain', () => {
    const width = 512;
    const height = 512;
    const { evaluator, uniformInts, uniformFloats, ensureLazyBackupBeforeRegionWrite } = createEvaluator(width, height);
    const kernel = convolveKernel('sharpen', 75, width, height);

    evaluator.applyBrushDabs(
      'layer-1', 'layer', 'backup-1', 'stroke-edge', width, height,
      { x: 0, y: 0, w: 20, h: 20 },
      [{ x: 8, y: 8, radiusX: 10, radiusY: 10, flow: 1, buildUp: 0, hardness: 1, pencil: false }],
      true,
      [0, 0, 0, 1],
      1,
      false,
      'normal',
      { type: 'convolve', mode: 'sharpen', ...kernel },
    );

    expect(ensureLazyBackupBeforeRegionWrite).toHaveBeenLastCalledWith(
      'backup-1',
      'layer-1',
      'layer',
      { x: 0, y: 0, w: 20, h: 20 },
      { x: 0, y: 0, w: 23, h: 23 },
    );
    expect(uniformInts.get('uMode')).toBe(5);
    expect(uniformFloats.get('uConvolveGain')).toBeCloseTo(kernel.gain, 6);

    evaluator.applyBrushDabs(
      'layer-1', 'layer', 'backup-1', 'stroke-edge', width, height,
      { x: 500, y: 500, w: 12, h: 12 },
      [{ x: 506, y: 506, radiusX: 6, radiusY: 6, flow: 1, buildUp: 0, hardness: 1, pencil: false }],
      false,
      [0, 0, 0, 1],
      1,
      false,
      'normal',
      { type: 'convolve', mode: 'sharpen', ...kernel },
    );

    expect(ensureLazyBackupBeforeRegionWrite).toHaveBeenLastCalledWith(
      'backup-1',
      'layer-1',
      'layer',
      { x: 500, y: 500, w: 12, h: 12 },
      { x: 497, y: 497, w: 15, h: 15 },
    );
  });

  it('does not pad the lazy-backup read rect for non-convolve paint effects', () => {
    const width = 512;
    const height = 512;
    const { evaluator, uniformInts, ensureLazyBackupBeforeRegionWrite } = createEvaluator(width, height);

    evaluator.applyBrushDabs(
      'layer-1', 'layer', 'backup-1', 'stroke-brush', width, height,
      { x: 100, y: 100, w: 40, h: 40 },
      [{ x: 120, y: 120, radiusX: 20, radiusY: 20, flow: 0.5, buildUp: 0, hardness: 0.5, pencil: false }],
      true,
      [1, 0, 0, 1],
      1,
    );

    expect(ensureLazyBackupBeforeRegionWrite).toHaveBeenCalledWith(
      'backup-1',
      'layer-1',
      'layer',
      { x: 100, y: 100, w: 40, h: 40 },
    );
    expect(uniformInts.get('uConvolveRadius')).toBe(0);
  });
});

describe('GpuPaintEvaluator.applyCloneDabs selection clipping', () => {
  const selection = {
    id: 'sel-clone-test',
    width: 512,
    height: 512,
    data: new Float32Array(512 * 512),
    feather: 0,
    bounds: { x: 100, y: 100, w: 120, h: 120 },
  };
  const geometry = { offset: { x: 0, y: 0 }, rotation: 0, size: { w: 512, h: 512 } };

  it('compiles and binds the clipped dab shader and uSelection when selectionClip resolves', () => {
    const selTex = createFakeTexture(512, 512);
    const { evaluator, gl, shaderSources, uniformInts, selectionTexture, ensureLazyBackupBeforeRegionWrite } = createEvaluator(512, 512, { selectionTexture: selTex });

    const applied = evaluator.applyCloneDabs(
      'layer-1', 'backup-1', 'clone-1', 512, 512,
      { x: 100, y: 100, w: 64, h: 64 },
      [{ x: 132, y: 132, radiusX: 20, radiusY: 20, flow: 0.8, buildUp: 0, hardness: 0.6, pencil: false }],
      true,
      0.75,
      false,
      { x: -40, y: -30 },
      geometry,
      { selection, shiftX: 12, shiftY: -8 },
    );

    expect(applied).toBe(true);
    expect(selectionTexture).toHaveBeenCalledWith(selection);
    expect(selTex.bind).toHaveBeenCalledWith(0);
    expect(uniformInts.get('uSelection')).toBe(0);
    expect(gl.uniform2f).toHaveBeenCalledWith(expect.objectContaining({ name: 'uSelectionShift' }), 12, -8);
    expect(shaderSources.some((src) => src.includes('uniform sampler2D uSelection;') && src.includes('uSelectionShift'))).toBe(true);
    expect(ensureLazyBackupBeforeRegionWrite).toHaveBeenCalledTimes(1);
  });

  it('returns false without touching lazy backup when the selection texture cannot be resolved', () => {
    const { evaluator, selectionTexture, ensureLazyBackupBeforeRegionWrite } = createEvaluator(512, 512, { selectionTexture: null });

    const applied = evaluator.applyCloneDabs(
      'layer-1', 'backup-1', 'clone-2', 512, 512,
      { x: 100, y: 100, w: 64, h: 64 },
      [{ x: 132, y: 132, radiusX: 20, radiusY: 20, flow: 0.8, buildUp: 0, hardness: 0.6, pencil: false }],
      true,
      1,
      false,
      { x: -20, y: -20 },
      geometry,
      { selection, shiftX: 0, shiftY: 0 },
    );

    expect(applied).toBe(false);
    expect(selectionTexture).toHaveBeenCalledWith(selection);
    expect(ensureLazyBackupBeforeRegionWrite).not.toHaveBeenCalled();
  });
});

describe('GpuPaintEvaluator stroke coverage ownership', () => {
  it('frees the coverage of a disposed layer and keeps the coverage another layer painted last', () => {
    const { evaluator } = createEvaluator(600, 400);
    expect(evaluator.applyBrushDabs(
      'layer-1', 'layer', 'backup-1', 'stroke-1', 600, 400, { x: 256, y: 128, w: 64, h: 64 },
      [{ x: 288, y: 160, radiusX: 32, radiusY: 32, flow: 1, hardness: 1, pencil: false, buildUp: 0 }], true, [0, 0, 0, 1], 1,
    )).toBe(true);
    const painted = evaluator.stagingBytes();
    expect(painted).toBeGreaterThan(0);
    evaluator.releaseCoverageFor(new Set(['layer-2']));
    expect(evaluator.stagingBytes()).toBe(painted);
    evaluator.releaseCoverageFor(new Set(['layer-1']));
    expect(evaluator.stagingBytes()).toBe(0);
  });
});

describe('Compositor.cloneColour', () => {
function makePaintImageHarness() {
  const recordedUniforms: Array<{ name: string; value: unknown }> = [];
  const uploadedPixels: Uint8Array[] = [];

  const paintImageProgram = {
    use: vi.fn(),
    setUniform: vi.fn((name: string, value: unknown) => {
      recordedUniforms.push({ name, value });
    }),
  };
  const replaceImageProgram = {
    use: vi.fn(),
    setUniform: vi.fn(),
  };

  const width = 4;
  const height = 4;
  const destination = { width, height, handle: { id: 'dst' }, bind: vi.fn() };
  const source = { width, height, handle: { id: 'src' }, bind: vi.fn() };
  const tempTexture = { width, height, handle: { id: 'tmp' }, bind: vi.fn() };
  const tempFbo = { bind: vi.fn(), texture: tempTexture };
  const paintTexture = {
    width,
    height,
    bind: vi.fn(),
    destroy: vi.fn(),
    uploadPixels: vi.fn((pixels: Uint8Array) => { uploadedPixels.push(pixels.slice()); }),
    uploadSubPixels: vi.fn((_x: number, _y: number, _w: number, _h: number, pixels: Uint8Array) => {
      uploadedPixels.push(pixels.slice());
    }),
    resize: vi.fn(),
  };

  const gl = {
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    SCISSOR_TEST: 0x0c11,
    FRAMEBUFFER: 0x8d40,
    FRAMEBUFFER_BINDING: 0x8ca6,
    COLOR_ATTACHMENT0: 0x8ce0,
    TEXTURE_2D: 0x0de1,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    getParameter: vi.fn(() => null),
    createFramebuffer: vi.fn(() => ({ id: 'fbo' })),
    bindFramebuffer: vi.fn(),
    framebufferTexture2D: vi.fn(),
    checkFramebufferStatus: vi.fn(() => 0x8cd5),
    isContextLost: () => false,
    viewport: vi.fn(),
    deleteFramebuffer: vi.fn(),
    enable: vi.fn(),
    scissor: vi.fn(),
  };

  const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
    gl,
    channelTarget: ALL_CHANNELS_TARGETED,
    paintImageProgram,
    replaceImageProgram,
    imageRegionTexture: paintTexture,
    quad: { drawFullscreen: vi.fn() },
    pool: { acquire: vi.fn(() => tempFbo), release: vi.fn() },
    resources: { getTexture: vi.fn(() => source) },
    drawableTexture: vi.fn(() => destination),
    createRgba8Texture: vi.fn(() => paintTexture),
    copyTexture: vi.fn(),
    materializeLazyBackupsForSource: vi.fn(),
    materializeLayerPreviewTexture: vi.fn(),
    ensureLazyBackupBeforeRegionWrite: vi.fn(),
    withGlState: vi.fn((op: () => void) => op()),
    bumpLayerSourceRevision: vi.fn(),
    bumpLayerSourceRevisionRegion: vi.fn(),
  }) as unknown as Compositor;

  const lastMode = () => {
    const entry = [...recordedUniforms].reverse().find((u) => u.name === 'uMode');
    return (entry?.value as { kind: string; value: number } | undefined)?.value;
  };

  return { compositor, lastMode, recordedUniforms, uploadedPixels };
}

/** Evaluates `paintImageFragmentShader`'s `uMode == 0` vs `uMode == 1` branch on one opaque pixel. */
function evalPaintImageMode(mode: 0 | 1, dstLinear: readonly [number, number, number, number], paintBytes: readonly [number, number, number, number], opacity: number): number {
  const rawR = paintBytes[0] / 255;
  const srcR = mode === 1 ? srgbToLinearChannel(rawR) : rawR;
  const srcA = (paintBytes[3] / 255) * opacity;
  const outA = srcA + dstLinear[3] * (1 - srcA);
  const premulR = srcR * srcA + dstLinear[0] * dstLinear[3] * (1 - srcA);
  const outLinearR = outA > 1e-6 ? premulR / outA : 0;
  return Math.round(linearToSrgbChannel(outLinearR) * 255);
}

describe('CPU Clone sRGB paint encoding (Finding 1)', () => {
  it('defines uMode == 1 in paintImageFragmentShader to decode srgb_to_linear before srcOver while keeping linear uMode == 0', () => {
    const mode1Idx = paintImageFragmentShader.indexOf('} else if (uMode == 1) {');
    expect(mode1Idx).toBeGreaterThan(-1);
    const mode1Body = paintImageFragmentShader.slice(mode1Idx, paintImageFragmentShader.indexOf('} else {', mode1Idx));
    expect(mode1Body).toContain('srgb_to_linear(clamp(paint.rgb, 0.0, 1.0))');
    expect(mode1Body).toContain('srcOver(dst,');

    const mode0Body = paintImageFragmentShader.slice(paintImageFragmentShader.indexOf('} else {', mode1Idx));
    expect(mode0Body).toContain('srcOver(dst, paint, alpha)');
    expect(mode0Body).not.toContain('srgb_to_linear');
  });

  it('sets uMode = 1 for srgb encoding and preserves uMode = 0 (linear default) and uMode = 2 (mask) on applyImageToDrawable', () => {
    const { compositor, lastMode } = makePaintImageHarness();
    const pixels = new Uint8Array(4 * 4 * 4).fill(128);

    // Default remains linear (mode 0) so Gradient's CPU fallback is byte-identical.
    compositor.applyImageToDrawable('layer-1', 'layer', 4, 4, pixels, 1, false);
    expect(lastMode()).toBe(0);

    // Explicit sRGB (CPU Clone) selects mode 1.
    compositor.applyImageToDrawable('layer-1', 'layer', 4, 4, pixels, 1, false, 'srgb');
    expect(lastMode()).toBe(1);

    // Mask path keeps mode 2 regardless of encoding.
    compositor.applyImageToDrawable('layer-1', 'mask', 4, 4, pixels, 1, false, 'srgb');
    expect(lastMode()).toBe(2);
  });

  it('sets uMode = 1 for srgb encoding and preserves uMode = 0 (linear default) and uMode = 2 (mask) on applyImageRegionToDrawable', () => {
    const { compositor, lastMode } = makePaintImageHarness();
    const rect = { x: 1, y: 1, w: 2, h: 2 };
    const pixels = new Uint8Array(rect.w * rect.h * 4).fill(128);

    expect(compositor.applyImageRegionToDrawable('layer-1', 'layer', 'backup-1', 4, 4, rect, pixels, 1, false)).toBe(true);
    expect(lastMode()).toBe(0);

    expect(compositor.applyImageRegionToDrawable('layer-1', 'layer', 'backup-1', 4, 4, rect, pixels, 1, false, 'srgb')).toBe(true);
    expect(lastMode()).toBe(1);

    expect(compositor.applyImageRegionToDrawable('layer-1', 'mask', 'backup-1', 4, 4, rect, pixels, 1, false, 'srgb')).toBe(true);
    expect(lastMode()).toBe(2);
  });

  it('preserves mid-grey sRGB 128 on uMode == 1 (matching GPU Clone) instead of brightening to 188 on uMode == 0', () => {
    const darkDst: readonly [number, number, number, number] = [0, 0, 0, 1];
    const midGreySrgb: readonly [number, number, number, number] = [128, 128, 128, 255];

    const fixedSrgb = evalPaintImageMode(1, darkDst, midGreySrgb, 1);
    const buggyLinear = evalPaintImageMode(0, darkDst, midGreySrgb, 1);

    expect(Math.abs(fixedSrgb - 128)).toBeLessThanOrEqual(1);
    expect(buggyLinear).toBeGreaterThanOrEqual(186);
  });

  it('forwards paintEncoding through the CanvasView bridge without guessing from the active tool', () => {
    const source = readFileSync(new URL('../ui/canvas/CanvasView.tsx', import.meta.url), 'utf8');
    expect(source).toContain('compositor.applyImageToDrawable(layerId, kind, width, height, pixels, opacity, replace, paintEncoding)');
    expect(source).toContain('compositor.applyImageRegionToDrawable(layerId, kind, sourceId, width, height, rect, pixels, opacity, replace, paintEncoding)');
  });
});

type Rgba = readonly [number, number, number, number];

/** JS model of the `srcOver` both paint shaders share (asserted textually identical below). */
function srcOver(dst: Rgba, src: Rgba, opacity: number): Rgba {
  const srcA = Math.min(1, Math.max(0, src[3] * opacity));
  const outA = srcA + dst[3] * (1 - srcA);
  const channel = (i: 0 | 1 | 2) => (outA > 1e-6 ? (src[i] * srcA + dst[i] * dst[3] * (1 - srcA)) / outA : 0);
  return [channel(0), channel(1), channel(2), outA];
}

const toSrgbByte = (linear: number) => Math.round(linearToSrgbChannel(linear) * 255);

/** GPU Clone (`paintCloneCoverageFragmentShader`): linear storage sample, alpha scaled by coverage. */
function gpuClone(dst: Rgba, sampleLinear: Rgba, cov: number, opacity: number): Rgba {
  return srcOver(dst, [sampleLinear[0], sampleLinear[1], sampleLinear[2], sampleLinear[3] * cov], opacity);
}

/**
 * CPU Clone: the source is read back as sRGB bytes (`readLayerPixelsSrgb`), `cloneWalk` scales the
 * alpha byte by coverage, and `paintImageFragmentShader` composites in `uMode` 1 (decode) or 0 (before).
 */
function cpuClone(dst: Rgba, sampleLinear: Rgba, cov: number, opacity: number, mode: 0 | 1): Rgba {
  const bytes = [toSrgbByte(sampleLinear[0]), toSrgbByte(sampleLinear[1]), toSrgbByte(sampleLinear[2])];
  const alphaByte = Math.round(Math.round(sampleLinear[3] * 255) * cov);
  const decode = (byte: number) => (mode === 1 ? srgbToLinearChannel(byte / 255) : byte / 255);
  return srcOver(dst, [decode(bytes[0]!), decode(bytes[1]!), decode(bytes[2]!), alphaByte / 255], opacity);
}

function maxSrgbCodeDifference(a: Rgba, b: Rgba): number {
  return Math.max(...[0, 1, 2].map((i) => Math.abs(toSrgbByte(a[i]!) - toSrgbByte(b[i]!))));
}

describe('CPU Clone matches GPU Clone numerically', () => {
  it('shares one srcOver between the GPU clone shader and the paint-image shader, and the GPU clone composite is untouched', () => {
    const gpuSource = readFileSync(new URL('./gpuPaint.ts', import.meta.url), 'utf8');
    const srcOverLines = (text: string) => {
      const start = text.indexOf("'vec4 srcOver(vec4 dst, vec4 src, float alpha) {',");
      return text.slice(start, text.indexOf("'}',", start));
    };
    const paintSource = readFileSync(new URL('./Compositor.shaders.ts', import.meta.url), 'utf8');
    expect(srcOverLines(gpuSource).length).toBeGreaterThan(50);
    expect(srcOverLines(gpuSource)).toBe(srcOverLines(paintSource.slice(paintSource.indexOf('export const paintImageFragmentShader'))));
    expect(gpuSource).toContain("'  outColor = srcOver(paintedUnder(dst), vec4(cloneSample.rgb, cloneAlpha), opacity);',");
  });

  const cases: Array<{ dst: Rgba; cov: number; opacity: number }> = [
    { dst: [0, 0, 0, 1], cov: 1, opacity: 1 },
    { dst: [0.8, 0.2, 0.05, 1], cov: 0.5, opacity: 0.7 },
    { dst: [0.3, 0.6, 0.9, 0.4], cov: 0.25, opacity: 1 },
    { dst: [0, 0, 0, 0], cov: 1, opacity: 0.5 },
  ];

  it('agrees within one sRGB code on mid-grey, where the old linear mode brightened it', () => {
    const midGrey = srgbToLinearChannel(128 / 255);
    const sample: Rgba = [midGrey, midGrey, midGrey, 1];
    for (const { dst, cov, opacity } of cases) {
      expect(maxSrgbCodeDifference(cpuClone(dst, sample, cov, opacity, 1), gpuClone(dst, sample, cov, opacity))).toBeLessThanOrEqual(1);
    }
    const before = cpuClone([0, 0, 0, 1], sample, 1, 1, 0);
    expect(toSrgbByte(before[0])).toBeGreaterThanOrEqual(186);
    expect(toSrgbByte(gpuClone([0, 0, 0, 1], sample, 1, 1)[0])).toBe(128);
  });

  it('agrees within one sRGB code across a full 0..255 gradient with partial source alpha', () => {
    let worstBefore = 0;
    for (let code = 0; code <= 255; code += 1) {
      const value = srgbToLinearChannel(code / 255);
      const sample: Rgba = [value, srgbToLinearChannel((255 - code) / 255), value, 0.5 + (code % 2) * 0.5];
      for (const { dst, cov, opacity } of cases) {
        expect(maxSrgbCodeDifference(cpuClone(dst, sample, cov, opacity, 1), gpuClone(dst, sample, cov, opacity))).toBeLessThanOrEqual(1);
        worstBefore = Math.max(worstBefore, maxSrgbCodeDifference(cpuClone(dst, sample, cov, opacity, 0), gpuClone(dst, sample, cov, opacity)));
      }
    }
    expect(worstBefore).toBeGreaterThan(40);
  });
});
});

describe('Compositor.curveInput', () => {
  function harness() {
    const sample = { width: 1, height: 1, data: new Uint8Array([20, 70, 140, 255]) };
    const raster = vi.fn(() => sample);
    const rasterAsync = vi.fn(async () => sample);
    const composite = vi.fn(() => sample);
    const fullComposite = vi.fn();
    const samplerSample = vi.fn(() => sample);
    const samplerSampleAsync = vi.fn(async () => sample);
    const samplerDispose = vi.fn();
    const createDraftThumbnailSampler = vi.fn(() => ({
      scale: 512 / 6000,
      width: 512,
      height: 341,
      sample: samplerSample,
      sampleAsync: samplerSampleAsync,
      setMask: vi.fn(),
      dispose: samplerDispose,
    }));
    const sentinelComposite = { texture: {} };
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      captureLayerEffectSample: raster,
      captureLayerEffectSampleAsync: rasterAsync,
      captureCompositeSample: composite,
      composite: fullComposite,
      createDraftThumbnailSampler,
      cachedComposite: sentinelComposite,
      cachedDocumentId: 'doc-cached',
      cachedRevision: 42,
    }) as unknown as Compositor;
    return {
      compositor,
      raster,
      rasterAsync,
      composite,
      fullComposite,
      createDraftThumbnailSampler,
      samplerSample,
      samplerSampleAsync,
      samplerDispose,
      sentinelComposite,
      sample,
    };
  }

  describe('Curves input source', () => {
    it('samples a raster before the selected curve, keeping preceding effects only', () => {
      const h = harness();
      const before = createAdjustmentNode('exposure');
      const curve = createAdjustmentNode('curves');
      const after = createAdjustmentNode('levels');
      const layer = { ...createRasterLayer({ name: 'Photo', width: 6000, height: 4000 }), effects: [before, curve, after] };
      const document = createDocument({ name: 'Sample', width: 6000, height: 4000, layers: [layer] });
      expect(h.compositor.captureCurveInput(document, layer.id, curve.id)).toBe(h.sample);
      expect(h.raster).toHaveBeenCalledWith({ ...layer, effects: [before] }, 512);
      expect(h.composite).not.toHaveBeenCalled();
      expect(h.createDraftThumbnailSampler).not.toHaveBeenCalled();
      expect(layer.effects).toEqual([before, curve, after]);
    });
    it('samples the backdrop below an adjustment on a 512 px draft sampler without calling full-res composite or evicting cachedComposite', () => {
      const h = harness();
      const group = { ...createGroupLayer({ name: 'Below', width: 6000, height: 4000 }), collapsed: true };
      const photo = { ...createRasterLayer({ name: 'Photo', width: 6000, height: 4000 }), parentId: group.id };
      const curve = createAdjustmentNode('curves');
      const before = createAdjustmentNode('exposure');
      const layer = { ...createAdjustmentLayer({ name: 'Curves', width: 6000, height: 4000, effects: [] }), effects: [before, curve] };
      const above = createRasterLayer({ name: 'Photo', width: 6000, height: 4000 });
      const document = createDocument({ name: 'Sample', width: 6000, height: 4000, layers: [group, photo, layer, above] });
      const expectedInput = { ...document, layers: [group, photo, { ...layer, effects: [before] }] };

      expect(h.compositor.captureCurveInput(document, layer.id, curve.id)).toBe(h.sample);
      expect(h.createDraftThumbnailSampler).toHaveBeenCalledWith(expectedInput, 512);
      expect(h.samplerSample).toHaveBeenCalledWith(expectedInput);
      expect(h.samplerDispose).toHaveBeenCalledTimes(1);
      expect(h.composite).not.toHaveBeenCalled();
      expect(h.fullComposite).not.toHaveBeenCalled();
      expect((h.compositor as unknown as { cachedComposite: unknown }).cachedComposite).toBe(h.sentinelComposite);
      expect((h.compositor as unknown as { cachedDocumentId: string }).cachedDocumentId).toBe('doc-cached');
      expect((h.compositor as unknown as { cachedRevision: number }).cachedRevision).toBe(42);
    });
    it('routes captureCurveInputAsync through isolated draft sampleAsync / raster async and disposes the sampler even on rejection', async () => {
      const h = harness();
      const photo = createRasterLayer({ name: 'Photo', width: 6000, height: 4000 });
      const curve = createAdjustmentNode('curves');
      const adj = { ...createAdjustmentLayer({ name: 'Curves', width: 6000, height: 4000, effects: [] }), effects: [curve] };
      const document = createDocument({ name: 'Sample', width: 6000, height: 4000, layers: [photo, adj] });
      const controller = new AbortController();

      expect(await h.compositor.captureCurveInputAsync(document, adj.id, curve.id, controller.signal)).toBe(h.sample);
      expect(h.samplerSampleAsync).toHaveBeenCalledWith(
        { ...document, layers: [photo, { ...adj, effects: [] }] },
        controller.signal,
      );
      expect(h.samplerDispose).toHaveBeenCalledTimes(1);
      expect(h.composite).not.toHaveBeenCalled();
      expect(h.fullComposite).not.toHaveBeenCalled();
      expect((h.compositor as unknown as { cachedComposite: unknown }).cachedComposite).toBe(h.sentinelComposite);

      h.samplerSampleAsync.mockRejectedValueOnce(new Error('readback failed'));
      await expect(h.compositor.captureCurveInputAsync(document, adj.id, curve.id, controller.signal)).rejects.toThrow('readback failed');
      expect(h.samplerDispose).toHaveBeenCalledTimes(2);

      const rasterCurve = createAdjustmentNode('curves');
      const rasterLayer = { ...photo, effects: [rasterCurve] };
      const rasterDoc = createDocument({ name: 'Sample', width: 6000, height: 4000, layers: [rasterLayer] });
      expect(await h.compositor.captureCurveInputAsync(rasterDoc, rasterLayer.id, rasterCurve.id, controller.signal)).toBe(h.sample);
      expect(h.rasterAsync).toHaveBeenCalledWith({ ...rasterLayer, effects: [] }, 512, controller.signal);

      controller.abort();
      expect(await h.compositor.captureCurveInputAsync(document, adj.id, curve.id, controller.signal)).toBeNull();
    });
    const isolatedBase = (base: Layer): Layer => ({
      ...base, parentId: null, clipToBelow: false, adjustmentScope: 'backdrop', blendMode: 'normal', opacity: 1, blendIf: undefined,
    });

    it('samples only the clipping base under a clipped Curves layer, not the backdrop below the base', () => {
      const h = harness();
      const backdrop = createRasterLayer({ name: 'Studio', width: 600, height: 400 });
      const subject = { ...createRasterLayer({ name: 'Subject', width: 600, height: 400 }), opacity: 0.6, blendMode: 'multiply' as const };
      const curve = createAdjustmentNode('curves');
      const layer = { ...createAdjustmentLayer({ name: 'Curves', width: 600, height: 400, effects: [], clipToBelow: true }), effects: [curve] };
      const document = createDocument({ name: 'Sample', width: 600, height: 400, layers: [backdrop, subject, layer] });
      const snapshot = structuredClone(document);

      h.compositor.captureCurveInput(document, layer.id, curve.id);
      const expectedInput = { ...document, layers: [isolatedBase(subject), { ...layer, effects: [], parentId: null }] };
      expect(h.createDraftThumbnailSampler).toHaveBeenCalledWith(expectedInput, 512);
      expect(document).toEqual(snapshot);
    });

    it('keeps earlier clipped siblings and a group base with its nested children, and nothing above', () => {
      const h = harness();
      const backdrop = createRasterLayer({ name: 'Studio', width: 600, height: 400 });
      const base = createGroupLayer({ name: 'Subject group', width: 600, height: 400 });
      const child = { ...createRasterLayer({ name: 'Subject', width: 600, height: 400 }), parentId: base.id };
      const nested = { ...createGroupLayer({ name: 'Nested', width: 600, height: 400 }), parentId: base.id };
      const nestedChild = { ...createRasterLayer({ name: 'Hair', width: 600, height: 400 }), parentId: nested.id };
      const levels = createAdjustmentLayer({ name: 'Levels', width: 600, height: 400, effects: [createAdjustmentNode('levels')], clipToBelow: true });
      const curve = createAdjustmentNode('curves');
      const layer = { ...createAdjustmentLayer({ name: 'Curves', width: 600, height: 400, effects: [], clipToBelow: true }), effects: [curve] };
      const above = createRasterLayer({ name: 'Above', width: 600, height: 400 });
      const document = createDocument({ name: 'Sample', width: 600, height: 400, layers: [backdrop, base, child, nested, nestedChild, levels, layer, above] });

      void h.compositor.captureCurveInputAsync(document, layer.id, curve.id);
      const expectedInput = {
        ...document,
        layers: [isolatedBase(base), child, nested, nestedChild, { ...levels, parentId: null }, { ...layer, effects: [], parentId: null }],
      };
      expect(h.createDraftThumbnailSampler).toHaveBeenCalledWith(expectedInput, 512);
    });

    it('samples only the layers below a group-scoped Curves layer inside its group', () => {
      const h = harness();
      const backdrop = createRasterLayer({ name: 'Studio', width: 600, height: 400 });
      const outer = createGroupLayer({ name: 'Outer', width: 600, height: 400 });
      const group = { ...createGroupLayer({ name: 'Product', width: 600, height: 400 }), parentId: outer.id, blendMode: 'pass-through' as const, opacity: 0.5 };
      const photo = { ...createRasterLayer({ name: 'Photo', width: 600, height: 400 }), parentId: group.id };
      const nested = { ...createGroupLayer({ name: 'Nested', width: 600, height: 400 }), parentId: group.id };
      const nestedChild = { ...createRasterLayer({ name: 'Label', width: 600, height: 400 }), parentId: nested.id };
      const curve = createAdjustmentNode('curves');
      const layer = { ...createAdjustmentLayer({ name: 'Curves', width: 600, height: 400, effects: [], parentId: group.id, adjustmentScope: 'group' }), effects: [curve] };
      const aboveInGroup = { ...createRasterLayer({ name: 'Above', width: 600, height: 400 }), parentId: group.id };
      const document = createDocument({ name: 'Sample', width: 600, height: 400, layers: [backdrop, outer, group, photo, nested, nestedChild, layer, aboveInGroup] });

      h.compositor.captureCurveInput(document, layer.id, curve.id);
      const isolatedGroup = { ...group, parentId: null, clipToBelow: false, blendMode: 'normal', opacity: 1, blendIf: undefined, hasMask: false, effects: [], styles: [] };
      const expectedInput = { ...document, layers: [isolatedGroup, photo, nested, nestedChild, { ...layer, effects: [] }] };
      expect(h.createDraftThumbnailSampler).toHaveBeenCalledWith(expectedInput, 512);
    });

    it('keeps a clear clipping base or group clear, as the composite skips it', () => {
      const h = harness();
      const subject = { ...createRasterLayer({ name: 'Subject', width: 600, height: 400 }), opacity: 0 };
      const curve = createAdjustmentNode('curves');
      const clipped = { ...createAdjustmentLayer({ name: 'Curves', width: 600, height: 400, effects: [], clipToBelow: true }), effects: [curve] };
      h.compositor.captureCurveInput(createDocument({ name: 'Sample', width: 600, height: 400, layers: [subject, clipped] }), clipped.id, curve.id);
      const group = { ...createGroupLayer({ name: 'Product', width: 600, height: 400 }), opacity: 0 };
      const photo = { ...createRasterLayer({ name: 'Photo', width: 600, height: 400 }), parentId: group.id };
      const scoped = { ...createAdjustmentLayer({ name: 'Curves', width: 600, height: 400, effects: [], parentId: group.id, adjustmentScope: 'group' }), effects: [curve] };
      h.compositor.captureCurveInput(createDocument({ name: 'Sample', width: 600, height: 400, layers: [group, photo, scoped] }), scoped.id, curve.id);
      const inputs = h.createDraftThumbnailSampler.mock.calls.map(call => (call as unknown as [{ layers: Layer[] }])[0].layers[0]!.opacity);
      expect(inputs).toEqual([0, 0]);
    });

    it('refuses a missing target without a composite readback', () => {
      const h = harness();
      h.compositor.captureCurveInput(createDocument({ name: 'Sample', width: 40, height: 30 }), 'missing', 'missing');
      expect(h.raster).not.toHaveBeenCalled();
      expect(h.composite).not.toHaveBeenCalled();
      expect(h.createDraftThumbnailSampler).not.toHaveBeenCalled();
    });
  });

  describe('Compositor.captureMatchingDraftPreviewSample', () => {
    it('reuses an uncropped warm draft preview only when the source document matches and covers maxEdge', () => {
      const draftPixels = { width: 256, height: 170, data: new Uint8Array(256 * 170 * 4) };
      const childCapture = vi.fn(() => draftPixels);
      const doc = createDocument({ name: 'Photo', width: 6000, height: 4000 });
      const draftDoc = createDocument({ name: 'Draft', width: 900, height: 600 });
      const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
        askDraftSourceDocument: doc,
        askDraftDocument: draftDoc,
        askDraftRenderer: { captureCompositeSample: childCapture },
        askDraftWindow: { cropped: false, x: 0, y: 0, width: 900, height: 600 },
      }) as unknown as Compositor;

      expect(compositor.captureMatchingDraftPreviewSample(doc, 256)).toBe(draftPixels);
      expect(childCapture).toHaveBeenCalledWith(draftDoc, 256);

      // Different document object or cropped window returns null so callers fall back cleanly.
      expect(compositor.captureMatchingDraftPreviewSample({ ...doc }, 256)).toBeNull();
      expect(compositor.captureMatchingDraftPreviewSample(doc, 1200)).toBeNull();
      (compositor as unknown as { askDraftWindow: { cropped: boolean } }).askDraftWindow = { cropped: true };
      expect(compositor.captureMatchingDraftPreviewSample(doc, 256)).toBeNull();
    });
  });
});
