import { describe, expect, it, vi } from 'vitest';

import { presentFragmentShader } from '@/engine/Compositor.shaders';
import {
  DISPLAY_PYRAMID_FOOTPRINT_THRESHOLD,
  DISPLAY_PYRAMID_MIN_EDGE,
  DisplayPyramid,
  displayPyramidDownsampleFragmentShader,
  downsamplePremultipliedBoxCpu,
  nextDisplayPyramidLevelSize,
  projectDisplayPyramidDirtyRect,
  selectDisplayPyramidLevelCount,
} from './displayPyramid';
import type { FullscreenQuad } from './quad';
import type { Texture } from './texture';

const GL_CONST = {
  TEXTURE_2D: 0x0de1,
  TEXTURE0: 0x84c0,
  ACTIVE_TEXTURE: 0x84e0,
  TEXTURE_BINDING_2D: 0x8069,
  FRAMEBUFFER: 0x8d40,
  FRAMEBUFFER_BINDING: 0x8ca6,
  COLOR_ATTACHMENT0: 0x8ce0,
  FRAMEBUFFER_COMPLETE: 0x8cd5,
  RGBA: 0x1908,
  RGBA16F: 0x881a,
  HALF_FLOAT: 0x140b,
  UNSIGNED_BYTE: 0x1401,
  NEAREST: 0x2600,
  LINEAR: 0x2601,
  CLAMP_TO_EDGE: 0x812f,
  TEXTURE_MIN_FILTER: 0x2801,
  TEXTURE_MAG_FILTER: 0x2800,
  TEXTURE_WRAP_S: 0x2802,
  TEXTURE_WRAP_T: 0x2803,
  VERTEX_SHADER: 0x8b31,
  FRAGMENT_SHADER: 0x8b30,
  COMPILE_STATUS: 0x8b81,
  LINK_STATUS: 0x8b82,
  SCISSOR_TEST: 0x0c11,
  SCISSOR_BOX: 0x0c10,
  BLEND: 0x0be2,
} as const;

function createMockGl() {
  let nextTexId = 1;
  let nextFboId = 1;
  let nextProgramId = 1;
  let nextShaderId = 1;
  const createdTextures = new Set<number>();
  const deletedTextures = new Set<number>();
  const createdFbos = new Set<number>();
  const deletedFbos = new Set<number>();
  const deletedPrograms = new Set<number>();
  let activeTexture: number = GL_CONST.TEXTURE0;
  let boundTexture: unknown = null;
  let boundFbo: unknown = null;
  let scissorEnabled = false;
  let scissorBox: [number, number, number, number] = [0, 0, 0, 0];
  let blendEnabled = false;
  let contextLost = false;
  const drawCalls: Array<{
    dstW: number;
    dstH: number;
    premul: number;
    scissorEnabled: boolean;
    scissorBox: readonly [number, number, number, number];
  }> = [];
  let lastDstSize: [number, number] = [0, 0];
  let lastPremul = -1;

  const uniformNames = new Map<object, string>();
  const gl = {
    ...GL_CONST,
    isContextLost: () => contextLost,
    setContextLost: (lost: boolean) => { contextLost = lost; },
    getExtension: vi.fn(() => null),
    isEnabled: vi.fn((cap: number) => (cap === GL_CONST.SCISSOR_TEST ? scissorEnabled : cap === GL_CONST.BLEND ? blendEnabled : false)),
    enable: vi.fn((cap: number) => {
      if (cap === GL_CONST.SCISSOR_TEST) scissorEnabled = true;
      if (cap === GL_CONST.BLEND) blendEnabled = true;
    }),
    disable: vi.fn((cap: number) => {
      if (cap === GL_CONST.SCISSOR_TEST) scissorEnabled = false;
      if (cap === GL_CONST.BLEND) blendEnabled = false;
    }),
    getParameter: vi.fn((pname: number) => {
      if (pname === GL_CONST.ACTIVE_TEXTURE) return activeTexture;
      if (pname === GL_CONST.TEXTURE_BINDING_2D) return boundTexture;
      if (pname === GL_CONST.FRAMEBUFFER_BINDING) return boundFbo;
      if (pname === GL_CONST.SCISSOR_BOX) return new Int32Array(scissorBox);
      return null;
    }),
    scissor: vi.fn((x: number, y: number, w: number, h: number) => {
      scissorBox = [x, y, w, h];
    }),
    activeTexture: vi.fn((unit: number) => { activeTexture = unit; }),
    createTexture: vi.fn(() => {
      const id = nextTexId++;
      createdTextures.add(id);
      return { __texId: id };
    }),
    deleteTexture: vi.fn((tex: { __texId?: number } | null) => {
      if (tex?.__texId !== undefined) deletedTextures.add(tex.__texId);
    }),
    bindTexture: vi.fn((_target: number, tex: unknown) => { boundTexture = tex; }),
    texParameteri: vi.fn(),
    texImage2D: vi.fn(),
    createFramebuffer: vi.fn(() => {
      const id = nextFboId++;
      createdFbos.add(id);
      return { __fboId: id };
    }),
    deleteFramebuffer: vi.fn((fbo: { __fboId?: number } | null) => {
      if (fbo?.__fboId !== undefined) deletedFbos.add(fbo.__fboId);
    }),
    bindFramebuffer: vi.fn((_target: number, fbo: unknown) => { boundFbo = fbo; }),
    framebufferTexture2D: vi.fn(),
    checkFramebufferStatus: vi.fn(() => GL_CONST.FRAMEBUFFER_COMPLETE),
    viewport: vi.fn(),
    createShader: vi.fn(() => ({ __shaderId: nextShaderId++ })),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    getShaderInfoLog: vi.fn(() => ''),
    deleteShader: vi.fn(),
    createProgram: vi.fn(() => ({ __programId: nextProgramId++ })),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    getProgramInfoLog: vi.fn(() => ''),
    deleteProgram: vi.fn((prog: { __programId?: number } | null) => {
      if (prog?.__programId !== undefined) deletedPrograms.add(prog.__programId);
    }),
    useProgram: vi.fn(),
    getUniformLocation: vi.fn((_prog: unknown, name: string) => {
      const loc = { name };
      uniformNames.set(loc, name);
      return loc;
    }),
    uniform1i: vi.fn((loc: object, value: number) => {
      if (uniformNames.get(loc) === 'uPremultiplyInput') lastPremul = value;
    }),
    uniform2f: vi.fn((loc: object, x: number, y: number) => {
      if (uniformNames.get(loc) === 'uDstSize') lastDstSize = [x, y];
    }),
  };

  const quad = {
    drawFullscreen: vi.fn(() => {
      drawCalls.push({
        dstW: lastDstSize[0],
        dstH: lastDstSize[1],
        premul: lastPremul,
        scissorEnabled,
        scissorBox: [...scissorBox] as [number, number, number, number],
      });
    }),
  } as unknown as FullscreenQuad;

  return {
    gl: gl as unknown as WebGL2RenderingContext & { setContextLost: (lost: boolean) => void },
    quad,
    createdTextures,
    deletedTextures,
    createdFbos,
    deletedFbos,
    deletedPrograms,
    drawCalls,
    setScissor: (v: boolean) => { scissorEnabled = v; },
    setBlend: (v: boolean) => { blendEnabled = v; },
    getScissor: () => scissorEnabled,
    getBlend: () => blendEnabled,
  };
}

function mockSourceTexture(width: number, height: number, storageMutationGeneration = 0): Texture {
  return {
    width,
    height,
    storageMutationGeneration,
    bind: vi.fn(),
    setFilter: vi.fn(),
  } as unknown as Texture;
}

/** Exact CPU mirror of presentFragmentShader's documentColor() for parity testing. */
function presentDocumentColorCpu(
  source: Float32Array,
  width: number,
  height: number,
  uvX: number,
  uvY: number,
  footprintX: number,
  footprintY: number,
  premultiplied: boolean,
): [number, number, number, number] {
  const lastX = width - 1;
  const lastY = height - 1;
  const centreX = uvX * width;
  const centreY = uvY * height;
  const narrowX = 0.8 + 0.2 * Math.min(1, Math.max(0, (footprintX - 1.5) / 1.5));
  const narrowY = 0.8 + 0.2 * Math.min(1, Math.max(0, (footprintY - 1.5) / 1.5));
  const reachX = Math.max(footprintX * narrowX, 1.0) * 0.5;
  const reachY = Math.max(footprintY * narrowY, 1.0) * 0.5;
  const fromX = Math.max(0, Math.floor(centreX - reachX));
  const toX = Math.min(lastX, Math.ceil(centreX + reachX) - 1);
  const fromY = Math.max(0, Math.floor(centreY - reachY));
  const toY = Math.min(lastY, Math.ceil(centreY + reachY) - 1);

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumA = 0;
  let total = 0;

  for (let y = fromY; y <= toY; y += 1) {
    const wy = Math.min(centreY + reachY, y + 1) - Math.max(centreY - reachY, y);
    for (let x = fromX; x <= toX; x += 1) {
      const wx = Math.min(centreX + reachX, x + 1) - Math.max(centreX - reachX, x);
      const w = wx * wy;
      const idx = (y * width + x) * 4;
      let r = source[idx] ?? 0;
      let g = source[idx + 1] ?? 0;
      let b = source[idx + 2] ?? 0;
      let a = source[idx + 3] ?? 0;
      if (!premultiplied) {
        r = Math.min(1, Math.max(0, r));
        g = Math.min(1, Math.max(0, g));
        b = Math.min(1, Math.max(0, b));
        a = Math.min(1, Math.max(0, a));
        r *= a;
        g *= a;
        b *= a;
      }
      sumR += r * w;
      sumG += g * w;
      sumB += b * w;
      sumA += a * w;
      total += w;
    }
  }

  return sumA > 0 ? [sumR / sumA, sumG / sumA, sumB / sumA, sumA / total] : [0, 0, 0, 0];
}

describe('DisplayPyramid', () => {
  it('bounds zoomed-out fetch footprints to <= 2.0 on 50 MP and 100 MP photos from Fit zoom to MIN_ZOOM=0.02', () => {
    expect(DISPLAY_PYRAMID_FOOTPRINT_THRESHOLD).toBe(2.0);
    expect(DISPLAY_PYRAMID_MIN_EDGE).toBe(256);

    // 100 MP (11648x8736) at Fit zoom (~0.09 -> footprint 11.11) and MIN_ZOOM=0.02 (footprint 50)
    const levelsFit100Mp = selectDisplayPyramidLevelCount(11648, 8736, 11.11, 11.11);
    expect(levelsFit100Mp).toBe(3); // 5824 -> 2912 -> 1456 (footprint 1.39 <= 2.0)

    const levelsMin100Mp = selectDisplayPyramidLevelCount(11648, 8736, 50, 50);
    expect(levelsMin100Mp).toBe(5); // 5824 -> 2912 -> 1456 -> 728 -> 364 (footprint 1.56 <= 2.0)

    // 50 MP (8688x5792) at Fit zoom (~0.14 -> footprint 7.14)
    const levelsFit50Mp = selectDisplayPyramidLevelCount(8688, 5792, 7.14, 7.14);
    expect(levelsFit50Mp).toBe(2); // 4344 -> 2172 (footprint 1.79 <= 2.0)

    // At or below footprint 2.0 (including 100% zoom), zero pyramid levels are needed.
    expect(selectDisplayPyramidLevelCount(11648, 8736, 2.0, 2.0)).toBe(0);
    expect(selectDisplayPyramidLevelCount(11648, 8736, 1.0, 1.0)).toBe(0);
    // Small documents already <= 256 px skip pyramid allocation.
    expect(selectDisplayPyramidLevelCount(256, 256, 8.0, 8.0)).toBe(0);
  });

  it('builds levels lazily only when max(uFootprint) > 2.0 and reuses them across pan/zoom frames', () => {
    const mock = createMockGl();
    const pyramid = new DisplayPyramid(mock.gl, mock.quad, GL_CONST.RGBA16F, GL_CONST.RGBA, GL_CONST.HALF_FLOAT);
    const source = mockSourceTexture(8688, 5792, 1);
    const key = {
      source,
      documentId: 'doc-50mp',
      revision: 1,
      contentGeneration: 1,
      storageMutationGeneration: 1,
      width: 8688,
      height: 5792,
    };

    // Footprint <= 2.0 allocates nothing and returns null (exact base path).
    expect(pyramid.resolve(key, 1.0, 1.0)).toBeNull();
    expect(pyramid.resolve(key, 2.0, 1.8)).toBeNull();
    expect(mock.createdFbos.size).toBe(0);
    expect(pyramid.retainedBytes()).toBe(0);
    expect(mock.drawCalls).toHaveLength(0);

    // Zoom out to Fit zoom (footprint ~7.14): lazily builds levels 1 and 2 only.
    // Level 0 -> 1 premultiplies input (uPremultiplyInput = 1); level 1 -> 2 averages premul (0).
    mock.setScissor(true);
    mock.setBlend(true);
    const level2 = pyramid.resolve(key, 7.14, 7.14);
    expect(level2).not.toBeNull();
    expect(level2?.width).toBe(2172);
    expect(level2?.height).toBe(1448);
    expect(mock.getScissor()).toBe(true);
    expect(mock.getBlend()).toBe(true);
    expect(mock.drawCalls.map(({ dstW, dstH, premul }) => ({ dstW, dstH, premul }))).toEqual([
      { dstW: 4344, dstH: 2896, premul: 1 },
      { dstW: 2172, dstH: 1448, premul: 0 },
    ]);
    const expectedLevel1And2Bytes = (4344 * 2896 + 2172 * 1448) * 8;
    expect(pyramid.retainedBytes()).toBe(expectedLevel1And2Bytes);

    // Pan/zoom frames at the same or shallower footprint reuse existing levels with zero draws/allocs.
    expect(pyramid.resolve(key, 7.14, 7.14)).toBe(level2);
    const level1 = pyramid.resolve(key, 3.5, 3.5);
    expect(level1?.width).toBe(4344);
    expect(level1?.height).toBe(2896);
    expect(mock.drawCalls).toHaveLength(2);
    expect(mock.createdFbos.size).toBe(2);

    // Zooming further out extends from level 2 -> level 3 without rebuilding levels 1 and 2.
    const level3 = pyramid.resolve(key, 14.0, 14.0);
    expect(level3?.width).toBe(1086);
    expect(level3?.height).toBe(724);
    expect(mock.drawCalls).toHaveLength(3);
    expect(mock.drawCalls[2]).toMatchObject({ dstW: 1086, dstH: 724, premul: 0, scissorEnabled: false });
    expect(pyramid.retainedBytes()).toBe(expectedLevel1And2Bytes + 1086 * 724 * 8);

    // Incremental dirty-region edit updates cached levels under a tight GL scissor with 0 FBO reallocs.
    const fbosBeforeDirty = mock.createdFbos.size;
    pyramid.noteDirtyRegion(source, { x: 400, y: 200, w: 160, h: 120 }, 8688, 5792, 2);
    const dirtyLevel = pyramid.resolve({ ...key, contentGeneration: 2 }, 14.0, 14.0);
    expect(dirtyLevel).toBe(level3);
    expect(mock.createdFbos.size).toBe(fbosBeforeDirty);
    expect(mock.drawCalls).toHaveLength(6);
    expect(mock.drawCalls[3]).toMatchObject({
      dstW: 4344,
      dstH: 2896,
      premul: 1,
      scissorEnabled: true,
      scissorBox: [200, 2736, 80, 60],
    });
    expect(mock.drawCalls[4]).toMatchObject({
      dstW: 2172,
      dstH: 1448,
      premul: 0,
      scissorEnabled: true,
      scissorBox: [100, 1368, 40, 30],
    });
    expect(mock.drawCalls[5]).toMatchObject({
      dstW: 1086,
      dstH: 724,
      premul: 0,
      scissorEnabled: true,
      scissorBox: [50, 684, 20, 15],
    });

    // Changing revision with the same dimensions reuses level 1 FBO in-place and trims surplus deeper levels.
    const nextKey = { ...key, revision: 2 };
    const rebuilt = pyramid.resolve(nextKey, 3.5, 3.5);
    expect(rebuilt?.width).toBe(4344);
    expect(mock.createdFbos.size).toBe(fbosBeforeDirty);
    expect(mock.deletedFbos.size).toBe(2);
    expect(mock.deletedTextures.size).toBe(2);
    expect(pyramid.levelCount).toBe(1);
    expect(pyramid.retainedBytes()).toBe(4344 * 2896 * 8);

    // Resizing the document releases the old FBO immediately; at moderate footprint <= 6.0 it
    // defers building until a second present of the same composite (pan/zoom), then allocates cleanly.
    const resizedSource = mockSourceTexture(4000, 3000, 1);
    const resizedKey = { ...nextKey, source: resizedSource, width: 4000, height: 3000 };
    expect(pyramid.resolve(resizedKey, 3.5, 3.5)).toBeNull();
    expect(mock.deletedFbos.size).toBe(3);
    expect(mock.deletedTextures.size).toBe(3);
    expect(pyramid.retainedBytes()).toBe(0);
    const resized = pyramid.resolve(resizedKey, 3.5, 3.5);
    expect(resized?.width).toBe(2000);
    expect(resized?.height).toBe(1500);

    // releaseLevels() and dispose() free all GPU targets and shader program.
    pyramid.releaseLevels();
    expect(pyramid.retainedBytes()).toBe(0);
    expect(pyramid.levelCount).toBe(0);
    expect(mock.deletedFbos.size).toBe(4);
    expect(mock.deletedTextures.size).toBe(4);

    pyramid.dispose();
    expect(mock.deletedPrograms.size).toBe(1);
    expect(pyramid.resolve(resizedKey, 8.0, 8.0)).toBeNull();
  });

  it('defers allocation on one-shot moderate footprints (2.0 < fp <= 6.0) and builds on the second pan/zoom frame', () => {
    const mock = createMockGl();
    const pyramid = new DisplayPyramid(mock.gl, mock.quad, GL_CONST.RGBA16F, GL_CONST.RGBA, GL_CONST.HALF_FLOAT);
    const source = mockSourceTexture(6000, 4000, 1);
    const key1 = {
      source,
      documentId: 'doc-24mp',
      revision: 1,
      contentGeneration: 1,
      storageMutationGeneration: 1,
      width: 6000,
      height: 4000,
    };

    // Single-shot present at 4.44x footprint (e.g. 24 MP comparison or settle) skips pyramid build.
    expect(pyramid.resolve(key1, 4.44, 4.44)).toBeNull();
    expect(mock.drawCalls).toHaveLength(0);
    expect(mock.createdFbos.size).toBe(0);

    // A different revision (another one-shot settle) also skips pyramid build.
    const key2 = { ...key1, revision: 2 };
    expect(pyramid.resolve(key2, 4.44, 4.44)).toBeNull();
    expect(mock.drawCalls).toHaveLength(0);

    // Second present of the same composite (panning/zooming) builds and caches the pyramid.
    const level2 = pyramid.resolve(key2, 4.44, 4.44);
    expect(level2?.width).toBe(1500);
    expect(level2?.height).toBe(1000);
    expect(mock.drawCalls).toHaveLength(2);
    // Subsequent pan frames reuse the cached pyramid with zero draws.
    expect(pyramid.resolve(key2, 4.44, 4.44)).toBe(level2);
    expect(mock.drawCalls).toHaveLength(2);
  });

  it('projects odd-dimension dirty regions conservatively so every affected output cell is redrawn', () => {
    const projected = projectDisplayPyramidDirtyRect({ x0: 200, y0: 101, x1: 210, y1: 111 }, 513, 513, 256, 256);
    expect(projected).toEqual({ x0: 99, y0: 50, x1: 105, y1: 56 });
  });

  it('matches premultiplied linear-light averaging on transparent cutouts without hidden-RGB halos', () => {
    // 8x8 linear texture: left half opaque warm ivory (0.9, 0.85, 0.7, 1.0),
    // right half fully transparent with hidden neon magenta (1.0, 0.0, 1.0, 0.0) and out-of-range values.
    const w = 8;
    const h = 8;
    const src = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        if (x < 4) {
          src[i] = 0.9;
          src[i + 1] = 0.85;
          src[i + 2] = 0.7;
          src[i + 3] = 1.0;
        } else {
          // Hidden magenta + out-of-range HDR garbage behind zero alpha
          src[i] = 2.5;
          src[i + 1] = -0.5;
          src[i + 2] = 3.0;
          src[i + 3] = 0.0;
        }
      }
    }

    // Build level 1 (4x4, premultiplyInput=true) then level 2 (2x2, premultiplyInput=false)
    const l1 = downsamplePremultipliedBoxCpu(src, w, h, 4, 4, true);
    const l2 = downsamplePremultipliedBoxCpu(l1, 4, 4, 2, 2, false);

    // Sample right at the center seam (uv = 0.5, 0.5) where half the footprint is opaque ivory
    // and half is transparent hidden-magenta.
    const direct = presentDocumentColorCpu(src, w, h, 0.5, 0.5, 8.0, 8.0, false);
    const viaPyramid = presentDocumentColorCpu(l2, 2, 2, 0.5, 0.5, 2.0, 2.0, true);

    expect(viaPyramid[0]).toBeCloseTo(0.9, 5);
    expect(viaPyramid[1]).toBeCloseTo(0.85, 5);
    expect(viaPyramid[2]).toBeCloseTo(0.7, 5);
    expect(viaPyramid[3]).toBeCloseTo(0.5, 5);
    for (let c = 0; c < 4; c += 1) {
      expect(viaPyramid[c]).toBeCloseTo(direct[c]!, 5);
    }
  });

  it('preserves uniform edge luminance and total weight on odd-dimensioned documents without border darkening or shift', () => {
    const w = 13;
    const h = 9;
    const src = new Float32Array(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      src[i * 4] = 0.6;
      src[i * 4 + 1] = 0.4;
      src[i * 4 + 2] = 0.2;
      src[i * 4 + 3] = 0.8;
    }

    const s1 = nextDisplayPyramidLevelSize(w, h);
    expect(s1).toEqual({ width: 6, height: 4 });
    const l1 = downsamplePremultipliedBoxCpu(src, w, h, s1.width, s1.height, true);

    // Every single level-1 texel (including right/bottom border) must have exact premultiplied value.
    for (let i = 0; i < s1.width * s1.height; i += 1) {
      expect(l1[i * 4]).toBeCloseTo(0.6 * 0.8, 5);
      expect(l1[i * 4 + 1]).toBeCloseTo(0.4 * 0.8, 5);
      expect(l1[i * 4 + 2]).toBeCloseTo(0.2 * 0.8, 5);
      expect(l1[i * 4 + 3]).toBeCloseTo(0.8, 5);
    }

    // Non-uniform test: bright stripe on the exact odd last column (x = 12) must not be dropped.
    const oddStripe = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      const idx = (y * w + (w - 1)) * 4;
      oddStripe[idx] = 1.0;
      oddStripe[idx + 1] = 1.0;
      oddStripe[idx + 2] = 1.0;
      oddStripe[idx + 3] = 1.0;
    }
    const l1Stripe = downsamplePremultipliedBoxCpu(oddStripe, w, h, s1.width, s1.height, true);
    // Conservation of energy: sum of alpha across all dst pixels * (srcArea / dstArea) == h (9.0).
    let dstAlphaSum = 0;
    for (let i = 0; i < s1.width * s1.height; i += 1) {
      dstAlphaSum += l1Stripe[i * 4 + 3] ?? 0;
    }
    expect(dstAlphaSum * ((w * h) / (s1.width * s1.height))).toBeCloseTo(h, 4);
    // Rightmost column in level 1 carries the odd border stripe.
    expect(l1Stripe[(0 * s1.width + (s1.width - 1)) * 4 + 3]).toBeGreaterThan(0.4);
  });

  it('wires uAccumulatorPremul into presentFragmentShader and displayPyramidDownsampleFragmentShader', () => {
    expect(presentFragmentShader).toContain('uniform int uAccumulatorPremul;');
    expect(presentFragmentShader).toContain('if (uAccumulatorPremul == 1)');
    expect(displayPyramidDownsampleFragmentShader).toContain('uniform int uPremultiplyInput;');
    expect(displayPyramidDownsampleFragmentShader).toContain('texel = clamp(texel, 0.0, 1.0);');
    expect(displayPyramidDownsampleFragmentShader).toContain('texel = vec4(texel.rgb * texel.a, texel.a);');
  });
});
