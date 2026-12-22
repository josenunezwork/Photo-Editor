import { describe, expect, it, vi } from 'vitest';

import { convolveCenterWeight } from '@/tools/paint/convolve';
import { GpuPaintEvaluator, type GpuPaintHost } from './gpuPaint';
import type { Program } from './gl/program';
import type { Texture } from './gl/texture';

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
  it('sets uMode=5, uConvolveCenterWeight, and pads the lazy-backup read rect by 1 px', () => {
    const width = 600;
    const height = 400;
    const { evaluator, shaderSources, uniformInts, uniformFloats, ensureLazyBackupBeforeRegionWrite } = createEvaluator(width, height);
    const centerWeight = convolveCenterWeight('blur', 50);

    const applied = evaluator.applyBrushDabs(
      'layer-1', 'layer', 'backup-1', 'stroke-1', width, height,
      { x: 256, y: 128, w: 64, h: 64 },
      [{ x: 288, y: 160, radiusX: 32, radiusY: 32, flow: 0.6, buildUp: 0, hardness: 0.5, pencil: false }],
      true,
      [0, 0, 0, 1],
      1,
      false,
      'normal',
      { type: 'convolve', mode: 'blur', centerWeight },
    );

    expect(applied).toBe(true);
    expect(ensureLazyBackupBeforeRegionWrite).toHaveBeenCalledWith(
      'backup-1',
      'layer-1',
      'layer',
      { x: 256, y: 128, w: 64, h: 64 },
      { x: 255, y: 127, w: 66, h: 66 },
    );
    expect(uniformInts.get('uMode')).toBe(5);
    expect(uniformFloats.get('uConvolveCenterWeight')).toBeCloseTo(centerWeight, 6);

    const paintShader = shaderSources.find((src) => src.includes('uConvolveCenterWeight'));
    expect(paintShader).toBeDefined();
    expect(paintShader).toContain('else if (uMode == 5)');
    expect(paintShader).toContain('texelFetch(uSource');
    // Guard against GLSL ES 3.00 reserved identifiers in the new shader block.
    const mode5Block = paintShader!.slice(paintShader!.indexOf('uMode == 5'));
    expect(mode5Block).not.toMatch(/\b(sample|filter)\b/);
  });

  it('clamps the 1-px lazy-backup extraReadRect at drawable edges and supports sharpen weights', () => {
    const width = 512;
    const height = 512;
    const { evaluator, uniformInts, uniformFloats, ensureLazyBackupBeforeRegionWrite } = createEvaluator(width, height);
    const sharpenWeight = convolveCenterWeight('sharpen', 75);

    evaluator.applyBrushDabs(
      'layer-1', 'layer', 'backup-1', 'stroke-edge', width, height,
      { x: 0, y: 0, w: 20, h: 20 },
      [{ x: 8, y: 8, radiusX: 10, radiusY: 10, flow: 1, buildUp: 0, hardness: 1, pencil: false }],
      true,
      [0, 0, 0, 1],
      1,
      false,
      'normal',
      { type: 'convolve', mode: 'sharpen', centerWeight: sharpenWeight },
    );

    expect(ensureLazyBackupBeforeRegionWrite).toHaveBeenLastCalledWith(
      'backup-1',
      'layer-1',
      'layer',
      { x: 0, y: 0, w: 20, h: 20 },
      { x: 0, y: 0, w: 21, h: 21 },
    );
    expect(uniformInts.get('uMode')).toBe(5);
    expect(uniformFloats.get('uConvolveCenterWeight')).toBeCloseTo(sharpenWeight, 6);

    evaluator.applyBrushDabs(
      'layer-1', 'layer', 'backup-1', 'stroke-edge', width, height,
      { x: 500, y: 500, w: 12, h: 12 },
      [{ x: 506, y: 506, radiusX: 6, radiusY: 6, flow: 1, buildUp: 0, hardness: 1, pencil: false }],
      false,
      [0, 0, 0, 1],
      1,
      false,
      'normal',
      { type: 'convolve', mode: 'sharpen', centerWeight: sharpenWeight },
    );

    expect(ensureLazyBackupBeforeRegionWrite).toHaveBeenLastCalledWith(
      'backup-1',
      'layer-1',
      'layer',
      { x: 500, y: 500, w: 12, h: 12 },
      { x: 499, y: 499, w: 13, h: 13 },
    );
  });

  it('does not pad the lazy-backup read rect for non-convolve paint effects', () => {
    const width = 512;
    const height = 512;
    const { evaluator, uniformFloats, ensureLazyBackupBeforeRegionWrite } = createEvaluator(width, height);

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
    expect(uniformFloats.get('uConvolveCenterWeight')).toBe(0);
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
