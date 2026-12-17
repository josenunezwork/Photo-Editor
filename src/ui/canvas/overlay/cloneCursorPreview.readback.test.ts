// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CompositorReadback, type RegionReadbackRect } from '@/engine/CompositorReadback';
import { FullscreenQuad } from '@/engine/gl/quad';
import { Texture } from '@/engine/gl/texture';
import { CloneCursorPreview, cloneCursorPreviewResolution } from './cloneCursorPreview';

interface MockGlCounters {
  syncReadPixels: number;
  pboReadPixels: number;
  bytesReadBack: number;
  getParameter: number;
  createFramebuffer: number;
  checkFramebufferStatus: number;
  deleteFramebuffer: number;
  fenceSync: number;
  getBufferSubData: number;
  uResampleValues: number[];
  filterHistory: number[];
}

function linearToSrgb(c: number): number {
  const clamped = c <= 0 ? 0 : c >= 1 ? 1 : c;
  return clamped > 0.003130804954 ? 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055 : 12.92 * clamped;
}

/**
 * Software-evaluating WebGL2 mock for CompositorReadback: records exact GL call
 * counters and executes the `regionSampleFragmentShader` math (both exact
 * texelFetch and linear-filtered UV resampling) on a synthetic RGBA float raster.
 */
function createInstrumentedReadbackGl(options: {
  withPbo?: boolean;
  sourceRaster?: { width: number; height: number; linearRgba: Float32Array };
} = {}) {
  const withPbo = options.withPbo ?? true;
  const counters: MockGlCounters = {
    syncReadPixels: 0,
    pboReadPixels: 0,
    bytesReadBack: 0,
    getParameter: 0,
    createFramebuffer: 0,
    checkFramebufferStatus: 0,
    deleteFramebuffer: 0,
    fenceSync: 0,
    getBufferSubData: 0,
    uResampleValues: [],
    filterHistory: [],
  };

  let nextId = 1;
  let packBuffer = null as object | null;
  let viewport = [0, 0, 1440, 900];
  let currentTexFilter = 0x2600;
  const uniforms = new Map<string, unknown>();
  const pboStore = new WeakMap<object, Uint8Array>();
  let lastRenderedBytes = new Uint8Array(0);
  let lastRenderedW = 0;
  let lastRenderedH = 0;

  const evaluateRegionDraw = () => {
    const resample = Number(uniforms.get('uResample') ?? 0);
    counters.uResampleValues.push(resample);
    if (!options.sourceRaster) return;
    const { width: srcW, height: srcH, linearRgba } = options.sourceRaster;
    const origin = (uniforms.get('uOrigin') as number[] | undefined) ?? [0, 0];
    const regionSize = (uniforms.get('uRegionSize') as number[] | undefined) ?? [1, 1];
    const outW = viewport[2] ?? 1;
    const outH = viewport[3] ?? 1;
    const out = new Uint8Array(outW * outH * 4);

    const fetchTexel = (tx: number, glY: number) => {
      const cx = Math.max(0, Math.min(srcW - 1, tx));
      const cy = Math.max(0, Math.min(srcH - 1, glY));
      const topDownY = srcH - 1 - cy;
      const idx = (topDownY * srcW + cx) * 4;
      return [linearRgba[idx]!, linearRgba[idx + 1]!, linearRgba[idx + 2]!, linearRgba[idx + 3]!];
    };

    for (let py = 0; py < outH; py += 1) {
      for (let px = 0; px < outW; px += 1) {
        let r: number;
        let g: number;
        let b: number;
        let a: number;
        if (resample === 1) {
          const vUvX = (px + 0.5) / outW;
          const vUvY = (py + 0.5) / outH;
          const srcTopDownX = origin[0]! + vUvX * regionSize[0]!;
          const srcTopDownY = origin[1]! + vUvY * regionSize[1]!;
          const u = srcTopDownX / srcW;
          const v = 1 - srcTopDownY / srcH;
          const fx = u * srcW - 0.5;
          const fy = v * srcH - 0.5;
          const x0 = Math.floor(fx);
          const y0 = Math.floor(fy);
          const tx = fx - x0;
          const ty = fy - y0;
          if (currentTexFilter === 0x2601) {
            const c00 = fetchTexel(x0, y0);
            const c10 = fetchTexel(x0 + 1, y0);
            const c01 = fetchTexel(x0, y0 + 1);
            const c11 = fetchTexel(x0 + 1, y0 + 1);
            r = (c00[0]! * (1 - tx) + c10[0]! * tx) * (1 - ty) + (c01[0]! * (1 - tx) + c11[0]! * tx) * ty;
            g = (c00[1]! * (1 - tx) + c10[1]! * tx) * (1 - ty) + (c01[1]! * (1 - tx) + c11[1]! * tx) * ty;
            b = (c00[2]! * (1 - tx) + c10[2]! * tx) * (1 - ty) + (c01[2]! * (1 - tx) + c11[2]! * tx) * ty;
            a = (c00[3]! * (1 - tx) + c10[3]! * tx) * (1 - ty) + (c01[3]! * (1 - tx) + c11[3]! * tx) * ty;
          } else {
            const c = fetchTexel(Math.round(fx), Math.round(fy));
            [r, g, b, a] = [c[0]!, c[1]!, c[2]!, c[3]!];
          }
        } else {
          const tx = Math.trunc(origin[0]!) + px;
          const glY = srcH - 1 - (Math.trunc(origin[1]!) + py);
          const c = fetchTexel(tx, glY);
          [r, g, b, a] = [c[0]!, c[1]!, c[2]!, c[3]!];
        }
        const o = (py * outW + px) * 4;
        out[o] = Math.round(linearToSrgb(r) * 255);
        out[o + 1] = Math.round(linearToSrgb(g) * 255);
        out[o + 2] = Math.round(linearToSrgb(b) * 255);
        out[o + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
      }
    }
    lastRenderedBytes = out;
    lastRenderedW = outW;
    lastRenderedH = outH;
  };

  const gl: Record<string, unknown> = {
    RGBA: 0x1908,
    RGBA8: 0x8058,
    RGBA16F: 0x881a,
    UNSIGNED_BYTE: 0x1401,
    HALF_FLOAT: 0x140b,
    FLOAT: 0x1406,
    NEAREST: 0x2600,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    FRAMEBUFFER: 0x8d40,
    COLOR_ATTACHMENT0: 0x8ce0,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    FRAMEBUFFER_BINDING: 0x8ca6,
    CURRENT_PROGRAM: 0x8b8d,
    ACTIVE_TEXTURE: 0x84e0,
    TEXTURE_BINDING_2D: 0x8069,
    VIEWPORT: 0x0ba2,
    SCISSOR_BOX: 0x0c10,
    SCISSOR_TEST: 0x0c11,
    BLEND: 0x0be2,
    DITHER: 0x0bd0,
    PIXEL_PACK_BUFFER: 0x88eb,
    PIXEL_PACK_BUFFER_BINDING: 0x88ed,
    STREAM_READ: 0x88e1,
    SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
    ALREADY_SIGNALED: 0x911a,
    CONDITION_SATISFIED: 0x911c,
    WAIT_FAILED: 0x911d,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    TRIANGLE_STRIP: 0x0005,
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    NO_ERROR: 0,

    isContextLost: () => false,
    getError: () => 0,
    createShader: () => ({ id: nextId++ }),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    deleteShader: () => {},
    createProgram: () => ({ id: nextId++ }),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    deleteProgram: () => {},
    useProgram: () => {},
    getUniformLocation: (_p: unknown, name: string) => ({ name }),
    uniform1i: (loc: { name: string } | null, value: number) => {
      if (loc) uniforms.set(loc.name, value);
    },
    uniform1f: (loc: { name: string } | null, value: number) => {
      if (loc) uniforms.set(loc.name, value);
    },
    uniform2f: (loc: { name: string } | null, x: number, y: number) => {
      if (loc) uniforms.set(loc.name, [x, y]);
    },
    uniform2fv: (loc: { name: string } | null, v: ArrayLike<number>) => {
      if (loc) uniforms.set(loc.name, [v[0], v[1]]);
    },
    createVertexArray: () => ({ id: nextId++ }),
    bindVertexArray: () => {},
    deleteVertexArray: () => {},
    createBuffer: () => ({ id: nextId++ }),
    bindBuffer: (target: number, buf: object | null) => {
      if (target === 0x88eb) packBuffer = buf;
    },
    bufferData: (target: number, sizeOrData: number | ArrayBufferView) => {
      if (target === 0x88eb && packBuffer && typeof sizeOrData === 'number') {
        pboStore.set(packBuffer, new Uint8Array(sizeOrData));
      }
    },
    deleteBuffer: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    drawArrays: () => evaluateRegionDraw(),
    createTexture: () => ({ id: nextId++ }),
    deleteTexture: () => {},
    activeTexture: () => {},
    bindTexture: () => {},
    texParameteri: (_target: number, pname: number, param: number) => {
      if (pname === 0x2801) {
        currentTexFilter = param;
        counters.filterHistory.push(param);
      }
    },
    texImage2D: () => {},
    texSubImage2D: () => {},
    pixelStorei: () => {},
    createFramebuffer: () => {
      counters.createFramebuffer += 1;
      return { id: nextId++ };
    },
    deleteFramebuffer: () => {
      counters.deleteFramebuffer += 1;
    },
    bindFramebuffer: () => {},
    framebufferTexture2D: () => {},
    checkFramebufferStatus: () => {
      counters.checkFramebufferStatus += 1;
      return 0x8cd5;
    },
    viewport: (x: number, y: number, w: number, h: number) => {
      viewport = [x, y, w, h];
    },
    scissor: () => {},
    disable: () => {},
    enable: () => {},
    isEnabled: () => false,
    getParameter: (pname: number) => {
      counters.getParameter += 1;
      if (pname === 0x0ba2 || pname === 0x0c10) return new Int32Array(viewport);
      if (pname === 0x84e0) return 0x84c0;
      if (pname === 0x88ed) return packBuffer;
      return null;
    },
    readPixels: (_x: number, _y: number, w: number, h: number, _fmt: number, _type: number, dstOrOffset: ArrayBufferView | number) => {
      const bytes = w * h * 4;
      counters.bytesReadBack += bytes;
      if (typeof dstOrOffset === 'number') {
        counters.pboReadPixels += 1;
        const pboBuf = packBuffer ? pboStore.get(packBuffer) : undefined;
        if (pboBuf && lastRenderedW === w && lastRenderedH === h && lastRenderedBytes.byteLength === bytes) {
          pboBuf.set(lastRenderedBytes);
        } else if (pboBuf) {
          pboBuf.fill(180);
        }
      } else {
        counters.syncReadPixels += 1;
        const dst = new Uint8Array(dstOrOffset.buffer, dstOrOffset.byteOffset, dstOrOffset.byteLength);
        if (lastRenderedW === w && lastRenderedH === h && lastRenderedBytes.byteLength === bytes) {
          dst.set(lastRenderedBytes);
        } else {
          dst.fill(180);
        }
      }
    },
    flush: () => {},
  };

  if (withPbo) {
    gl.fenceSync = () => {
      counters.fenceSync += 1;
      return { id: nextId++ };
    };
    gl.clientWaitSync = () => 0x911a;
    gl.deleteSync = () => {};
    gl.getBufferSubData = (_target: number, _offset: number, dst: ArrayBufferView) => {
      counters.getBufferSubData += 1;
      const pboBuf = packBuffer ? pboStore.get(packBuffer) : undefined;
      const out = new Uint8Array(dst.buffer, dst.byteOffset, dst.byteLength);
      if (pboBuf) out.set(pboBuf.subarray(0, out.byteLength));
    };
  }

  const resetCounters = () => {
    counters.syncReadPixels = 0;
    counters.pboReadPixels = 0;
    counters.bytesReadBack = 0;
    counters.getParameter = 0;
    counters.createFramebuffer = 0;
    counters.checkFramebufferStatus = 0;
    counters.deleteFramebuffer = 0;
    counters.fenceSync = 0;
    counters.getBufferSubData = 0;
    counters.uResampleValues.length = 0;
    counters.filterHistory.length = 0;
  };

  return { gl: gl as unknown as WebGL2RenderingContext, counters, resetCounters };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('CloneCursorPreview + CompositorReadback async capped path', () => {
  it.each([
    { diameter: 128, screenRadius: 64, dpr: 1, expectedSwatch: 128, expectedResample: 0, maxKb: 64 },
    { diameter: 400, screenRadius: 200, dpr: 1, expectedSwatch: 256, expectedResample: 1, maxKb: 256 },
    { diameter: 1200, screenRadius: 600, dpr: 1, expectedSwatch: 256, expectedResample: 1, maxKb: 256 },
  ])('issues 0 sync readPixels, 0 FBO churn, 0 canvas allocs and <= 256 KB PBO DMA at $diameter px', async ({
    diameter, screenRadius, dpr, expectedSwatch, expectedResample, maxKb,
  }) => {
    const putImageData = vi.fn();
    const origCreateElement = globalThis.document.createElement.bind(globalThis.document);
    let canvasAllocs = 0;
    vi.spyOn(globalThis.document, 'createElement').mockImplementation((tag: string, options?: ElementCreationOptions) => {
      if (tag === 'canvas') canvasAllocs += 1;
      return origCreateElement(tag, options);
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData } as unknown as CanvasRenderingContext2D);
    let imageDataAllocs = 0;
    vi.stubGlobal('ImageData', class {
      constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {
        imageDataAllocs += 1;
      }
    });

    const drawContext = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      clip: vi.fn(),
      drawImage: vi.fn(),
      globalAlpha: 1,
    } as unknown as CanvasRenderingContext2D;

    const { gl, counters, resetCounters } = createInstrumentedReadbackGl();
    const quad = new FullscreenQuad(gl);
    const readback = new CompositorReadback(gl, quad);
    const source = new Texture(gl, {
      width: 6000,
      height: 4000,
      internalFormat: gl.RGBA16F,
      format: gl.RGBA,
      type: gl.HALF_FLOAT,
    });
    readback.warm(source);

    const preview = new CloneCursorPreview();
    const swatchSize = cloneCursorPreviewResolution(diameter, screenRadius, dpr);
    expect(swatchSize).toBe(expectedSwatch);

    const runMove = async (sx: number, sy: number) => {
      const requestRect: RegionReadbackRect = {
        x: sx,
        y: sy,
        w: diameter,
        h: diameter,
        outputWidth: swatchSize,
        outputHeight: swatchSize,
      };
      preview.draw(
        drawContext,
        `${sx}:${sy}:${diameter}:${swatchSize}`,
        (signal) => readback.readTextureRegionSrgbAsync(source, 6000, 4000, requestRect, false, signal),
        400,
        300,
        screenRadius,
        'doc:1:layer:false',
      );
      await Promise.resolve();
      await Promise.resolve();
    };

    // First hover warms the reused regionReadbackTarget and offscreen canvas/ImageData.
    await runMove(100, 100);
    expect(preview.consumeDirty()).toBe(true);

    resetCounters();
    canvasAllocs = 0;
    imageDataAllocs = 0;

    const moves = 10;
    for (let i = 0; i < moves; i += 1) {
      await runMove(200 + i * 5, 200 + i * 3);
      expect(preview.consumeDirty()).toBe(true);
    }

    expect(counters.syncReadPixels).toBe(0);
    expect(counters.pboReadPixels).toBe(moves);
    expect(counters.fenceSync).toBe(moves);
    expect(counters.getBufferSubData).toBe(moves);
    expect(counters.createFramebuffer).toBe(0);
    expect(counters.checkFramebufferStatus).toBe(0);
    expect(counters.deleteFramebuffer).toBe(0);
    expect(counters.bytesReadBack / moves / 1024).toBe(maxKb);
    expect(canvasAllocs).toBe(0);
    expect(imageDataAllocs).toBe(0);
    expect(counters.uResampleValues).toEqual(Array(moves).fill(expectedResample));
    if (expectedResample === 1) {
      // Every linear downsample restores the source texture filter back to NEAREST.
      expect(counters.filterHistory[counters.filterHistory.length - 1]).toBe(gl.NEAREST);
    }

    readback.dispose();
    source.destroy();
    quad.destroy();
  });

  it('falls back cleanly to synchronous readTextureRegionSrgb when PBO/fenceSync are unavailable', async () => {
    const { gl, counters } = createInstrumentedReadbackGl({ withPbo: false });
    const quad = new FullscreenQuad(gl);
    const readback = new CompositorReadback(gl, quad);
    const source = new Texture(gl, {
      width: 512,
      height: 512,
      internalFormat: gl.RGBA16F,
      format: gl.RGBA,
      type: gl.HALF_FLOAT,
    });

    const result = await readback.readTextureRegionSrgbAsync(
      source,
      512,
      512,
      { x: 32, y: 48, w: 256, h: 256, outputWidth: 64, outputHeight: 64 },
    );

    expect(result).not.toBeNull();
    expect(result?.width).toBe(64);
    expect(result?.height).toBe(64);
    expect(result?.data.byteLength).toBe(64 * 64 * 4);
    expect(counters.syncReadPixels).toBe(1);
    expect(counters.pboReadPixels).toBe(0);

    readback.dispose();
    source.destroy();
    quad.destroy();
  });

  it('matches JS linear-light bilinear reference on synthetic raster downsampling', async () => {
    const srcW = 96;
    const srcH = 80;
    const linearRgba = new Float32Array(srcW * srcH * 4);
    for (let y = 0; y < srcH; y += 1) {
      for (let x = 0; x < srcW; x += 1) {
        const idx = (y * srcW + x) * 4;
        linearRgba[idx] = x / (srcW - 1);
        linearRgba[idx + 1] = y / (srcH - 1);
        linearRgba[idx + 2] = ((x + y) % 32) / 31;
        linearRgba[idx + 3] = y < srcH / 2 ? 1.0 : 0.6;
      }
    }

    const { gl } = createInstrumentedReadbackGl({
      withPbo: true,
      sourceRaster: { width: srcW, height: srcH, linearRgba },
    });
    const quad = new FullscreenQuad(gl);
    const readback = new CompositorReadback(gl, quad);
    const source = new Texture(gl, {
      width: srcW,
      height: srcH,
      internalFormat: gl.RGBA16F,
      format: gl.RGBA,
      type: gl.HALF_FLOAT,
    });

    const rect: RegionReadbackRect = { x: 16, y: 12, w: 64, h: 64, outputWidth: 16, outputHeight: 16 };
    const asyncOut = await readback.readTextureRegionSrgbAsync(source, srcW, srcH, rect);
    const syncOut = readback.readTextureRegionSrgb(source, srcW, srcH, rect);

    expect(asyncOut).not.toBeNull();
    expect(syncOut).not.toBeNull();
    expect(asyncOut!.width).toBe(16);
    expect(asyncOut!.height).toBe(16);
    // Async PBO path is bit-identical to sync downsampled readback.
    expect(asyncOut!.data).toEqual(syncOut!.data);

    // Independent JS reference downsample of top-down region [16..80) x [12..76) -> 16x16.
    let maxDiff = 0;
    for (let py = 0; py < 16; py += 1) {
      for (let px = 0; px < 16; px += 1) {
        const sx = rect.x + ((px + 0.5) / 16) * rect.w - 0.5;
        const sy = rect.y + ((py + 0.5) / 16) * rect.h - 0.5;
        const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)));
        const x1 = Math.max(0, Math.min(srcW - 1, x0 + 1));
        const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)));
        const y1 = Math.max(0, Math.min(srcH - 1, y0 + 1));
        const fx = sx - Math.floor(sx);
        const fy = sy - Math.floor(sy);
        const o = (py * 16 + px) * 4;
        for (let c = 0; c < 4; c += 1) {
          const v00 = linearRgba[(y0 * srcW + x0) * 4 + c]!;
          const v10 = linearRgba[(y0 * srcW + x1) * 4 + c]!;
          const v01 = linearRgba[(y1 * srcW + x0) * 4 + c]!;
          const v11 = linearRgba[(y1 * srcW + x1) * 4 + c]!;
          const lin = (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
          const expected = c < 3
            ? Math.round(linearToSrgb(lin) * 255)
            : Math.round(Math.max(0, Math.min(1, lin)) * 255);
          maxDiff = Math.max(maxDiff, Math.abs(asyncOut!.data[o + c]! - expected));
        }
      }
    }
    expect(maxDiff).toBe(0);

    // Top-left of region is brighter in R as x increases and brighter in G as y increases
    // (proving top-down orientation is preserved without Y-flip inversion).
    const topLeft = [asyncOut!.data[0]!, asyncOut!.data[1]!, asyncOut!.data[3]!];
    const bottomRightOff = (15 * 16 + 15) * 4;
    const bottomRight = [asyncOut!.data[bottomRightOff]!, asyncOut!.data[bottomRightOff + 1]!, asyncOut!.data[bottomRightOff + 3]!];
    expect(bottomRight[0]!).toBeGreaterThan(topLeft[0]!);
    expect(bottomRight[1]!).toBeGreaterThan(topLeft[1]!);
    expect(topLeft[2]!).toBe(255);
    expect(bottomRight[2]!).toBe(Math.round(0.6 * 255));

    readback.dispose();
    source.destroy();
    quad.destroy();
  });

  it('wires CanvasView clone preview through capped async PBO readers and dirty wake-up (no sync hover readback)', () => {
    const canvasView = readFileSync(resolve(process.cwd(), 'src/ui/canvas/CanvasView.tsx'), 'utf8');
    const callSite = canvasView.indexOf('cloneCursorPreviewRef.current.draw(');
    expect(callSite).toBeGreaterThan(-1);
    const snippet = canvasView.slice(callSite - 1200, callSite + 800);
    expect(snippet).toContain('cloneCursorPreviewResolution(');
    expect(snippet).toContain('outputWidth: swatchSize');
    expect(snippet).toContain('outputHeight: swatchSize');
    expect(snippet).toContain('readCompositeRegionPixelsSrgbAsync(');
    expect(snippet).toContain('readLayerRegionPixelsSrgbAsync(');
    expect(snippet).not.toContain('readCompositeRegionPixelsSrgb(');
    expect(snippet).not.toContain('readLayerRegionPixelsSrgb(');
    expect(canvasView).toContain('cloneCursorPreviewRef.current.consumeDirty()');
  });
});
