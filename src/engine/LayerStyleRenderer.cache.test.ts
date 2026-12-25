import { describe, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import {
  createLayerStyle,
  createRasterLayer,
  type Layer,
} from '@/model/Layer';

import { Compositor } from './Compositor';
import { Framebuffer } from './gl/framebuffer';
import type { Texture } from './gl/texture';
import {
  DEFAULT_MAX_STYLE_CACHE_BYTES,
  LayerStyleRenderer,
} from './LayerStyleRenderer';

interface GlCounters {
  draws: number;
  shadedPixels: number;
  createFramebuffer: number;
  checkFramebufferStatus: number;
  getParameter: number;
  createTexture: number;
  deleteFramebuffer: number;
  deleteTexture: number;
  drawsByProgram: Map<string, number>;
}

interface MockTex {
  id: number;
  width: number;
  height: number;
  internalFormat: number;
  format: number;
  type: number;
  pixels: Float32Array | null;
}

interface MockFbo {
  id: number;
  colorTex: MockTex | null;
}

interface MockProgram {
  id: number;
  kind: string;
  uniforms: Map<string, unknown>;
}

function classifyFragmentShader(src: string): string {
  if (src.includes('uRedChannel') && src.includes('uSourceWidth')) return 'style-bounds-block';
  if (src.includes('uBoxes') && src.includes('uSourceWidth')) return 'style-bounds-fold';
  if (src.includes('uStyleRedChannel') && src.includes('uColor1')) return 'style-gradient-over';
  if (src.includes('uColor1') && src.includes('uColor2') && src.includes('uStyle')) return 'style-gradient-over';
  if (src.includes('uBevel') && src.includes('uHi')) return 'style-bevel-over';
  if (src.includes('uStyle') && src.includes('uColor')) return 'style-over';
  if (src.includes('uPlacement') && src.includes('uWidth')) return 'style-stroke';
  if (src.includes('uRadius') && src.includes('nearOut')) return 'style-stroke-columns';
  if (src.includes('uLight') && src.includes('uDepth')) return 'style-bevel';
  if (src.includes('uBackdrop') && src.includes('uStyled')) return 'style-fade';
  if (src.includes('uOffset') && src.includes('uSize') && src.includes('uTexel')) return 'style-inner-shadow';
  if (src.includes('uSize') && src.includes('uTexel') && src.includes('mn = min')) return 'style-inner-glow';
  if (src.includes('uOffset') && src.includes('sampleAt(uSource, uv).a')) return 'style-alpha';
  if (src.includes('texelFetch(uSource, ivec2(gl_FragCoord.xy), 0).a') && !src.includes('uOffset') && !src.includes('uTexel') && !src.includes('uBase')) {
    return 'style-overlay-alpha';
  }
  if (src.includes('uFIndex') && src.includes('uLayerIsDocument')) return 'composite';
  if (src.includes('uDirection') && src.includes('uSigma')) return 'gaussian-blur';
  if (src.includes('uHalfTexel') || src.includes('uPremultiply')) return 'blur-pyramid';
  if (src.includes('uSource') && src.includes('outColor = texture(uSource, vUv)')) return 'copy';
  return 'other';
}

function createCountingMockWebGL2(opts: { simulatePixels?: boolean; rgba8Only?: boolean } = {}) {
  const simulatePixels = opts.simulatePixels ?? false;
  const rgba8Only = opts.rgba8Only ?? false;
  const counters: GlCounters = {
    draws: 0,
    shadedPixels: 0,
    createFramebuffer: 0,
    checkFramebufferStatus: 0,
    getParameter: 0,
    createTexture: 0,
    deleteFramebuffer: 0,
    deleteTexture: 0,
    drawsByProgram: new Map(),
  };

  const resetCounters = () => {
    counters.draws = 0;
    counters.shadedPixels = 0;
    counters.createFramebuffer = 0;
    counters.checkFramebufferStatus = 0;
    counters.getParameter = 0;
    counters.createTexture = 0;
    counters.deleteFramebuffer = 0;
    counters.deleteTexture = 0;
    counters.drawsByProgram.clear();
  };

  let nextId = 1;
  let activeUnit = 0;
  const boundTextures = new Map<number, MockTex | null>();
  let boundFbo: MockFbo | null = null;
  let currentProgram: MockProgram | null = null;
  let clearColorVal: [number, number, number, number] = [0, 0, 0, 0];
  let viewportRect: [number, number, number, number] = [0, 0, 1, 1];
  let scissorEnabled = false;
  let scissorRect: [number, number, number, number] = [0, 0, 0, 0];
  const shaderSources = new Map<object, string>();
  const programShaders = new Map<MockProgram, string[]>();
  const uniformLocations = new Map<object, { program: MockProgram; name: string }>();
  const createdTextures: MockTex[] = [];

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
    RG: 0x8227,
    RG8: 0x822b,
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
    UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9240,
    UNSIGNED_BYTE: 0x1401,
    VERTEX_SHADER: 0x8b31,
    VIEWPORT: 0x0ba2,
  } as const;

  const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const quantize8 = (v: number) => Math.round(clamp01(v) * 255) / 255;

  function sampleTex(tex: MockTex | null, u: number, v: number): [number, number, number, number] {
    if (!tex || !tex.pixels || tex.width <= 0 || tex.height <= 0) return [0, 0, 0, 0];
    const cx = Math.min(tex.width - 1, Math.max(0, Math.floor(clamp01(u) * tex.width)));
    const cy = Math.min(tex.height - 1, Math.max(0, Math.floor(clamp01(v) * tex.height)));
    const i = (cy * tex.width + cx) * 4;
    if (tex.internalFormat === GL.R8) {
      return [tex.pixels[i]!, 0, 0, 1];
    }
    if (tex.internalFormat === GL.RG8) {
      return [tex.pixels[i]!, tex.pixels[i + 1]!, 0, 1];
    }
    return [tex.pixels[i]!, tex.pixels[i + 1]!, tex.pixels[i + 2]!, tex.pixels[i + 3]!];
  }

  function writePixel(dst: MockTex, idx: number, r: number, g: number, b: number, a: number): void {
    if (!dst.pixels) return;
    if (dst.internalFormat === GL.R8) {
      dst.pixels[idx] = quantize8(r);
      dst.pixels[idx + 1] = 0;
      dst.pixels[idx + 2] = 0;
      dst.pixels[idx + 3] = 1;
    } else if (dst.internalFormat === GL.RG8) {
      dst.pixels[idx] = quantize8(r);
      dst.pixels[idx + 1] = quantize8(g);
      dst.pixels[idx + 2] = 0;
      dst.pixels[idx + 3] = 1;
    } else if (dst.internalFormat === GL.RGBA8) {
      dst.pixels[idx] = quantize8(r);
      dst.pixels[idx + 1] = quantize8(g);
      dst.pixels[idx + 2] = quantize8(b);
      dst.pixels[idx + 3] = quantize8(a);
    } else {
      dst.pixels[idx] = r;
      dst.pixels[idx + 1] = g;
      dst.pixels[idx + 2] = b;
      dst.pixels[idx + 3] = a;
    }
  }

  function simulateDraw(): void {
    if (!simulatePixels || !boundFbo || !boundFbo.colorTex || !boundFbo.colorTex.pixels || !currentProgram) return;
    const dst = boundFbo.colorTex;
    const w = dst.width;
    const h = dst.height;
    const u = currentProgram.uniforms;
    const texAt = (name: string) => boundTextures.get(Number(u.get(name) ?? 0)) ?? null;
    const out = new Float32Array(w * h * 4);
    const kind = currentProgram.kind;

    for (let y = 0; y < h; y += 1) {
      const vUvY = (y + 0.5) / h;
      for (let x = 0; x < w; x += 1) {
        const vUvX = (x + 0.5) / w;
        const idx = (y * w + x) * 4;
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;

        if (kind === 'copy') {
          [r, g, b, a] = sampleTex(texAt('uSource'), vUvX, vUvY);
        } else if (kind === 'style-alpha') {
          const offset = (u.get('uOffset') as number[] | undefined) ?? [0, 0];
          const ux = vUvX - offset[0]!;
          const uy = vUvY - offset[1]!;
          a = ux < 0 || uy < 0 || ux > 1 || uy > 1 ? 0 : sampleTex(texAt('uSource'), ux, uy)[3];
        } else if (kind === 'style-bounds-block' || kind === 'style-bounds-fold') {
          // Visible-bounds reduction: (min x, min y, max x + 1, max y + 1) of covered texels; block pass strided 8,
          // fold pass blocked 16. Raw (unquantized) values stand in for the RGBA16UI target.
          const src = texAt(kind === 'style-bounds-block' ? 'uSource' : 'uBoxes');
          const sw = Number(u.get('uSourceWidth') ?? 0);
          const sh = Number(u.get('uSourceHeight') ?? 0);
          const fetch = (fx: number, fy: number) => sampleTex(src, (fx + 0.5) / sw, (fy + 0.5) / sh);
          let box = [65535, 65535, 0, 0];
          if (kind === 'style-bounds-block') {
            const useRed = Number(u.get('uRedChannel') ?? 0) === 1;
            const strideX = Math.ceil(sw / 8);
            const strideY = Math.ceil(sh / 8);
            for (let j = 0; j < 8; j += 1) {
              for (let i = 0; i < 8; i += 1) {
                const px = Math.min(x + i * strideX, sw - 1);
                const py = Math.min(y + j * strideY, sh - 1);
                const sample = fetch(px, py);
                if ((useRed ? sample[0] : sample[3]) > 0.5 / 255) {
                  box = [Math.min(box[0]!, px), Math.min(box[1]!, py), Math.max(box[2]!, px + 1), Math.max(box[3]!, py + 1)];
                }
              }
            }
          } else {
            for (let j = 0; j < 16 && y * 16 + j < sh; j += 1) {
              for (let i = 0; i < 16 && x * 16 + i < sw; i += 1) {
                const part = fetch(x * 16 + i, y * 16 + j);
                box = [Math.min(box[0]!, part[0]), Math.min(box[1]!, part[1]), Math.max(box[2]!, part[2]), Math.max(box[3]!, part[3])];
              }
            }
          }
          [r, g, b, a] = box as [number, number, number, number];
        } else if (kind === 'style-overlay-alpha') {
          const sa = sampleTex(texAt('uSource'), vUvX, vUvY)[3];
          r = sa;
          a = sa;
        } else if (kind === 'style-stroke-columns') {
          const src = texAt('uSource');
          const radius = Number(u.get('uRadius') ?? 0);
          let nearIn = 255;
          let nearOut = 255;
          for (let k = 0; k <= radius && (nearIn === 255 || nearOut === 255); k += 1) {
            for (const sy of [y - k, y + k]) {
              if (sy < 0 || sy >= h) continue;
              const sa = sampleTex(src, vUvX, (sy + 0.5) / h)[3];
              if (nearIn === 255 && sa >= 0.5) nearIn = k;
              if (nearOut === 255 && sa < 0.5) nearOut = k;
            }
          }
          r = nearIn / 255;
          g = nearOut / 255;
          a = 1;
        } else if (kind === 'style-stroke') {
          const src = texAt('uSource');
          const columns = texAt('uColumns');
          const width = Number(u.get('uWidth') ?? 3);
          const placement = Number(u.get('uPlacement') ?? 1);
          const radius = Number(u.get('uRadius') ?? 0);
          const here = sampleTex(src, vUvX, vUvY)[3];
          let bestIn = 1e9;
          let bestOut = 1e9;
          for (let k = -radius; k <= radius; k += 1) {
            const sx = x + k;
            if (sx < 0 || sx >= w) continue;
            const column = sampleTex(columns, (sx + 0.5) / w, vUvY);
            const colIn = Math.round(column[0] * 255);
            const colOut = Math.round(column[1] * 255);
            if (colIn < 255) bestIn = Math.min(bestIn, k * k + colIn * colIn);
            if (colOut < 255) bestOut = Math.min(bestOut, k * k + colOut * colOut);
          }
          const reach = placement === 2 ? width * 0.5 : width;
          const outsideCov = (1 - here) * clamp01(reach + 1 - Math.sqrt(bestIn));
          const insideCov = here * clamp01(reach + 1 - Math.sqrt(bestOut));
          const c = clamp01(placement === 0 ? insideCov : placement === 1 ? outsideCov : insideCov + outsideCov);
          r = c;
          a = c;
        } else if (kind === 'style-inner-shadow') {
          const src = texAt('uSource');
          const texel = (u.get('uTexel') as number[] | undefined) ?? [1 / w, 1 / h];
          const offset = (u.get('uOffset') as number[] | undefined) ?? [0, 0];
          const size = Number(u.get('uSize') ?? 6);
          const here = sampleTex(src, vUvX, vUvY)[3];
          let s = 0;
          for (let i = 0; i < 8; i += 1) {
            const ang = (i / 8) * Math.PI * 2;
            s += sampleTex(src, vUvX + offset[0]! + Math.cos(ang) * texel[0]! * size, vUvY + offset[1]! + Math.sin(ang) * texel[1]! * size)[3];
          }
          const c = clamp01(here - s / 8);
          r = c;
          a = c;
        } else if (kind === 'style-inner-glow') {
          const src = texAt('uSource');
          const texel = (u.get('uTexel') as number[] | undefined) ?? [1 / w, 1 / h];
          const size = Number(u.get('uSize') ?? 14);
          const here = sampleTex(src, vUvX, vUvY)[3];
          let mn = 1;
          for (let i = 0; i < 12; i += 1) {
            const ang = (i / 12) * Math.PI * 2;
            const s = sampleTex(src, vUvX + Math.cos(ang) * texel[0]! * size, vUvY + Math.sin(ang) * texel[1]! * size)[3];
            if (s < mn) mn = s;
          }
          const c = clamp01(here * (1 - mn));
          r = c;
          a = c;
        } else if (kind === 'style-bevel') {
          const src = texAt('uSource');
          const texel = (u.get('uTexel') as number[] | undefined) ?? [1 / w, 1 / h];
          const size = Math.max(0.5, Number(u.get('uSize') ?? 8));
          const depth = Math.max(0, Number(u.get('uDepth') ?? 1));
          const light = (u.get('uLight') as number[] | undefined) ?? [-0.7071, -0.7071];
          const here = sampleTex(src, vUvX, vUvY)[3];
          const sx = texel[0]! * size;
          const sy = texel[1]! * size;
          const aL = sampleTex(src, vUvX - sx, vUvY)[3];
          const aR = sampleTex(src, vUvX + sx, vUvY)[3];
          const aT = sampleTex(src, vUvX, vUvY - sy)[3];
          const aB = sampleTex(src, vUvX, vUvY + sy)[3];
          const gx = aR - aL;
          const gy = aB - aT;
          const mag = Math.hypot(gx, gy);
          if (mag > 0.001) {
            const nx = gx / mag;
            const ny = gy / mag;
            const lit = -(nx * light[0]! + ny * light[1]!);
            const edge = clamp01(mag) * depth;
            r = clamp01(lit) * edge * here;
            g = clamp01(-lit) * edge * here;
          }
          a = here;
        } else if (kind === 'style-over') {
          const base = sampleTex(texAt('uBase'), vUvX, vUvY);
          const styleSample = sampleTex(texAt('uStyle'), vUvX, vUvY);
          const useRed = Number(u.get('uStyleRedChannel') ?? 0) === 1;
          const styleCov = useRed ? styleSample[0] : styleSample[3];
          const clipBase = Number(u.get('uHasClipBase') ?? 0) === 1 ? sampleTex(texAt('uClipBase'), vUvX, vUvY)[3] : 1;
          const color = (u.get('uColor') as number[] | undefined) ?? [0, 0, 0];
          const opacity = Number(u.get('uOpacity') ?? 1);
          const sa = clamp01(styleCov * opacity * clipBase);
          a = sa + base[3] * (1 - sa);
          if (a > 1e-6) {
            r = (color[0]! * sa + base[0] * base[3] * (1 - sa)) / a;
            g = (color[1]! * sa + base[1] * base[3] * (1 - sa)) / a;
            b = (color[2]! * sa + base[2] * base[3] * (1 - sa)) / a;
          }
        } else if (kind === 'style-gradient-over') {
          const base = sampleTex(texAt('uBase'), vUvX, vUvY);
          const styleSample = sampleTex(texAt('uStyle'), vUvX, vUvY);
          const useRed = Number(u.get('uStyleRedChannel') ?? 0) === 1;
          const styleCov = useRed ? styleSample[0] : styleSample[3];
          const clipBase = Number(u.get('uHasClipBase') ?? 0) === 1 ? sampleTex(texAt('uClipBase'), vUvX, vUvY)[3] : 1;
          const c1 = (u.get('uColor1') as number[] | undefined) ?? [1, 0, 0];
          const c2 = (u.get('uColor2') as number[] | undefined) ?? [0, 0, 1];
          const angle = Number(u.get('uAngle') ?? 90);
          const opacity = Number(u.get('uOpacity') ?? 1);
          const sa = clamp01(styleCov * opacity * clipBase);
          const rad = (angle * Math.PI) / 180;
          let bounds = (u.get('uBoundsUv') as number[] | undefined) ?? [0, 0, 1, 1];
          if (Number(u.get('uHasVisibleBounds') ?? 0) === 1) {
            const visible = texAt('uVisibleBounds')?.pixels;
            const size = (u.get('uDocumentSize') as number[] | undefined) ?? [w, h];
            if (visible && visible[2]! > visible[0]! && visible[3]! > visible[1]!) {
              bounds = [
                visible[0]! / size[0]!, visible[1]! / size[1]!,
                (visible[2]! - visible[0]!) / size[0]!, (visible[3]! - visible[1]!) / size[1]!,
              ];
            }
          }
          const localX = (vUvX - bounds[0]!) / bounds[2]!;
          const localY = (vUvY - bounds[1]!) / bounds[3]!;
          const t = clamp01((localX - 0.5) * Math.cos(rad) + (localY - 0.5) * Math.sin(rad) + 0.5);
          const cr = c1[0]! + (c2[0]! - c1[0]!) * t;
          const cg = c1[1]! + (c2[1]! - c1[1]!) * t;
          const cb = c1[2]! + (c2[2]! - c1[2]!) * t;
          a = sa + base[3] * (1 - sa);
          if (a > 1e-6) {
            r = (cr * sa + base[0] * base[3] * (1 - sa)) / a;
            g = (cg * sa + base[1] * base[3] * (1 - sa)) / a;
            b = (cb * sa + base[2] * base[3] * (1 - sa)) / a;
          }
        } else if (kind === 'style-bevel-over') {
          const base = sampleTex(texAt('uBase'), vUvX, vUvY);
          const bev = sampleTex(texAt('uBevel'), vUvX, vUvY);
          const clipBase = Number(u.get('uHasClipBase') ?? 0) === 1 ? sampleTex(texAt('uClipBase'), vUvX, vUvY)[3] : 1;
          const hiCol = (u.get('uHi') as number[] | undefined) ?? [1, 1, 1];
          const shCol = (u.get('uSh') as number[] | undefined) ?? [0, 0, 0];
          const op = clamp01(Number(u.get('uOpacity') ?? 1) * clipBase);
          const hi = clamp01(bev[0]) * op;
          const sh = clamp01(bev[1]) * op;
          const apply = (c: number, hc: number, sc: number) => {
            const screened = 1 - (1 - c) * (1 - hc);
            const c1 = c + (screened - c) * hi;
            return c1 + (c1 * sc - c1) * sh;
          };
          r = apply(base[0], hiCol[0]!, shCol[0]!);
          g = apply(base[1], hiCol[1]!, shCol[1]!);
          b = apply(base[2], hiCol[2]!, shCol[2]!);
          a = base[3];
        } else if (kind === 'style-fade') {
          const backdrop = sampleTex(texAt('uBackdrop'), vUvX, vUvY);
          const styled = sampleTex(texAt('uStyled'), vUvX, vUvY);
          const op = Number(u.get('uOpacity') ?? 1);
          const fa = backdrop[3] * (1 - op) + styled[3] * op;
          a = fa;
          if (fa > 0) {
            r = (backdrop[0] * backdrop[3] * (1 - op) + styled[0] * styled[3] * op) / fa;
            g = (backdrop[1] * backdrop[3] * (1 - op) + styled[1] * styled[3] * op) / fa;
            b = (backdrop[2] * backdrop[3] * (1 - op) + styled[2] * styled[3] * op) / fa;
          }
        } else if (kind === 'gaussian-blur') {
          // Simple deterministic 3-tap box approximation along uDirection so blur actually diffuses alpha
          const src = texAt('uSource');
          const dir = (u.get('uDirection') as number[] | undefined) ?? [1, 0];
          const stepX = dir[0]! / w;
          const stepY = dir[1]! / h;
          const p0 = sampleTex(src, vUvX - stepX, vUvY - stepY);
          const p1 = sampleTex(src, vUvX, vUvY);
          const p2 = sampleTex(src, vUvX + stepX, vUvY + stepY);
          a = p0[3] * 0.25 + p1[3] * 0.5 + p2[3] * 0.25;
          // Mirror real premultiplied RGB behavior to catch premultiplied-alpha bugs!
          const premul = Number(u.get('uPremultiply') ?? 1) === 1;
          const unpremul = Number(u.get('uUnpremultiply') ?? 1) === 1;
          const w0 = premul ? p0[3] : 1;
          const w1 = premul ? p1[3] : 1;
          const w2 = premul ? p2[3] : 1;
          const br = p0[0] * w0 * 0.25 + p1[0] * w1 * 0.5 + p2[0] * w2 * 0.25;
          const bg = p0[1] * w0 * 0.25 + p1[1] * w1 * 0.5 + p2[1] * w2 * 0.25;
          const bb = p0[2] * w0 * 0.25 + p1[2] * w1 * 0.5 + p2[2] * w2 * 0.25;
          if (unpremul && a > 1e-6) {
            r = br / a;
            g = bg / a;
            b = bb / a;
          } else {
            r = br;
            g = bg;
            b = bb;
          }
        } else if (kind === 'composite') {
          const base = sampleTex(texAt('uBase'), vUvX, vUvY);
          const layerTex = texAt('uLayer');
          const docSize = (u.get('uDocumentSize') as number[] | undefined) ?? [w, h];
          const layerOffset = (u.get('uLayerOffset') as number[] | undefined) ?? [0, 0];
          const layerSize = (u.get('uLayerSize') as number[] | undefined) ?? [w, h];
          const opacity = Number(u.get('uOpacity') ?? 1);
          const hasMask = Number(u.get('uHasMask') ?? 0) === 1;
          const lx = (vUvX * docSize[0]! - layerOffset[0]!) / layerSize[0]!;
          const ly = (vUvY * docSize[1]! - layerOffset[1]!) / layerSize[1]!;
          let lr = 0;
          let lg = 0;
          let lb = 0;
          let la = 0;
          if (lx >= 0 && ly >= 0 && lx <= 1 && ly <= 1) {
            [lr, lg, lb, la] = sampleTex(layerTex, lx, ly);
            if (hasMask) {
              la *= sampleTex(texAt('uMask'), lx, ly)[0];
            }
          }
          const sa = clamp01(la * opacity);
          a = sa + base[3] * (1 - sa);
          if (a > 1e-6) {
            r = (lr * sa + base[0] * base[3] * (1 - sa)) / a;
            g = (lg * sa + base[1] * base[3] * (1 - sa)) / a;
            b = (lb * sa + base[2] * base[3] * (1 - sa)) / a;
          }
        } else {
          const src = texAt('uSource');
          [r, g, b, a] = sampleTex(src, vUvX, vUvY);
        }

        out[idx] = r;
        out[idx + 1] = g;
        out[idx + 2] = b;
        out[idx + 3] = a;
      }
    }

    for (let i = 0; i < w * h * 4; i += 4) {
      writePixel(dst, i, out[i]!, out[i + 1]!, out[i + 2]!, out[i + 3]!);
    }
  }

  const gl: Record<string, unknown> = {
    ...GL,
    getExtension: (name: string) => {
      if (rgba8Only && name === 'EXT_color_buffer_float') return null;
      return {};
    },
    getParameter: (pname: number) => {
      counters.getParameter += 1;
      if (pname === GL.MAX_TEXTURE_SIZE) return 16384;
      if (pname === GL.ACTIVE_TEXTURE) return GL.TEXTURE0 + activeUnit;
      if (pname === GL.FRAMEBUFFER_BINDING) return boundFbo;
      if (pname === GL.CURRENT_PROGRAM) return currentProgram;
      if (pname === GL.TEXTURE_BINDING_2D) return boundTextures.get(activeUnit) ?? null;
      if (pname === GL.VIEWPORT) return new Int32Array(viewportRect);
      if (pname === GL.SCISSOR_BOX) return new Int32Array(scissorRect);
      if (pname === GL.UNPACK_ALIGNMENT) return 4;
      return 0;
    },
    getError: () => GL.NO_ERROR,
    isContextLost: () => false,
    isEnabled: (cap: number) => cap === GL.SCISSOR_TEST && scissorEnabled,
    enable: (cap: number) => { if (cap === GL.SCISSOR_TEST) scissorEnabled = true; },
    disable: (cap: number) => { if (cap === GL.SCISSOR_TEST) scissorEnabled = false; },
    scissor: (x: number, y: number, w: number, h: number) => { scissorRect = [x, y, w, h]; },
    viewport: (x: number, y: number, w: number, h: number) => { viewportRect = [x, y, w, h]; },
    clearColor: (r: number, g: number, b: number, a: number) => { clearColorVal = [r, g, b, a]; },
    clear: () => {
      if (simulatePixels && boundFbo?.colorTex?.pixels) {
        const dst = boundFbo.colorTex;
        for (let i = 0; i < dst.width * dst.height * 4; i += 4) {
          writePixel(dst, i, clearColorVal[0], clearColorVal[1], clearColorVal[2], clearColorVal[3]);
        }
      }
    },
    createShader: () => ({ id: nextId++ }),
    shaderSource: (shader: object, src: string) => { shaderSources.set(shader, src); },
    compileShader: () => {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    deleteShader: () => {},
    createProgram: () => {
      const prog: MockProgram = { id: nextId++, kind: 'other', uniforms: new Map() };
      programShaders.set(prog, []);
      return prog;
    },
    attachShader: (program: MockProgram, shader: object) => {
      const src = shaderSources.get(shader) ?? '';
      programShaders.get(program)?.push(src);
    },
    linkProgram: (program: MockProgram) => {
      const joined = (programShaders.get(program) ?? []).join('\n');
      program.kind = classifyFragmentShader(joined);
    },
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    deleteProgram: () => {},
    useProgram: (program: MockProgram | null) => { currentProgram = program; },
    getUniformLocation: (program: MockProgram, name: string) => {
      const loc = { program, name };
      uniformLocations.set(loc, loc);
      return loc;
    },
    getAttribLocation: () => 0,
    uniform1i: (loc: object | null, v: number) => {
      const meta = loc ? uniformLocations.get(loc) : undefined;
      meta?.program.uniforms.set(meta.name, v);
    },
    uniform1f: (loc: object | null, v: number) => {
      const meta = loc ? uniformLocations.get(loc) : undefined;
      meta?.program.uniforms.set(meta.name, v);
    },
    uniform2f: (loc: object | null, a: number, b: number) => {
      const meta = loc ? uniformLocations.get(loc) : undefined;
      meta?.program.uniforms.set(meta.name, [a, b]);
    },
    uniform3f: (loc: object | null, a: number, b: number, c: number) => {
      const meta = loc ? uniformLocations.get(loc) : undefined;
      meta?.program.uniforms.set(meta.name, [a, b, c]);
    },
    uniform4f: (loc: object | null, a: number, b: number, c: number, d: number) => {
      const meta = loc ? uniformLocations.get(loc) : undefined;
      meta?.program.uniforms.set(meta.name, [a, b, c, d]);
    },
    uniform1fv: (loc: object | null, v: Float32Array | number[]) => {
      const meta = loc ? uniformLocations.get(loc) : undefined;
      meta?.program.uniforms.set(meta.name, Array.from(v));
    },
    uniformMatrix3fv: (loc: object | null, _transpose: boolean, v: Float32Array | number[]) => {
      const meta = loc ? uniformLocations.get(loc) : undefined;
      meta?.program.uniforms.set(meta.name, Array.from(v));
    },
    createBuffer: () => ({ id: nextId++ }),
    bindBuffer: () => {},
    bufferData: () => {},
    deleteBuffer: () => {},
    createVertexArray: () => ({ id: nextId++ }),
    bindVertexArray: () => {},
    deleteVertexArray: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    createTexture: () => {
      counters.createTexture += 1;
      const tex: MockTex = { id: nextId++, width: 0, height: 0, internalFormat: GL.RGBA8, format: GL.RGBA, type: GL.UNSIGNED_BYTE, pixels: null };
      createdTextures.push(tex);
      return tex;
    },
    deleteTexture: () => { counters.deleteTexture += 1; },
    activeTexture: (unit: number) => { activeUnit = unit - GL.TEXTURE0; },
    bindTexture: (_target: number, tex: MockTex | null) => { boundTextures.set(activeUnit, tex); },
    texParameteri: () => {},
    pixelStorei: () => {},
    texImage2D: (
      _target: number,
      _level: number,
      internalFormat: number,
      width: number,
      height: number,
      _border: number,
      format: number,
      type: number,
      pixels: ArrayBufferView | null,
    ) => {
      const tex = boundTextures.get(activeUnit);
      if (!tex) return;
      tex.width = width;
      tex.height = height;
      tex.internalFormat = internalFormat;
      tex.format = format;
      tex.type = type;
      if (simulatePixels && width * height <= 256 * 256) {
        tex.pixels = new Float32Array(width * height * 4);
        if (pixels instanceof Uint8Array || pixels instanceof Uint8ClampedArray) {
          for (let i = 0; i < Math.min(pixels.length, tex.pixels.length); i += 1) {
            tex.pixels[i] = pixels[i]! / 255;
          }
        } else if (pixels instanceof Float32Array) {
          if (format === GL.RED) {
            for (let p = 0; p < width * height; p += 1) {
              const v = pixels[p] ?? 0;
              tex.pixels[p * 4] = v;
              tex.pixels[p * 4 + 1] = 0;
              tex.pixels[p * 4 + 2] = 0;
              tex.pixels[p * 4 + 3] = 1;
            }
          } else {
            tex.pixels.set(pixels.subarray(0, tex.pixels.length));
          }
        }
      }
    },
    texSubImage2D: () => {},
    createFramebuffer: () => {
      counters.createFramebuffer += 1;
      return { id: nextId++, colorTex: null } satisfies MockFbo;
    },
    deleteFramebuffer: () => { counters.deleteFramebuffer += 1; },
    bindFramebuffer: (_target: number, fbo: MockFbo | null) => { boundFbo = fbo; },
    readPixels: () => {},
    framebufferTexture2D: (_target: number, _attachment: number, _texTarget: number, tex: MockTex | null) => {
      if (boundFbo) boundFbo.colorTex = tex;
    },
    checkFramebufferStatus: () => {
      counters.checkFramebufferStatus += 1;
      return GL.FRAMEBUFFER_COMPLETE;
    },
    drawArrays: () => {
      counters.draws += 1;
      // A viewport may be larger than its target, which cuts it off.
      const pw = Math.min(scissorEnabled ? scissorRect[2] : viewportRect[2], boundFbo?.colorTex?.width ?? Infinity);
      const ph = Math.min(scissorEnabled ? scissorRect[3] : viewportRect[3], boundFbo?.colorTex?.height ?? Infinity);
      counters.shadedPixels += Math.max(0, pw) * Math.max(0, ph);
      const kind = currentProgram?.kind ?? 'other';
      counters.drawsByProgram.set(kind, (counters.drawsByProgram.get(kind) ?? 0) + 1);
      simulateDraw();
    },
    finish: () => {},
    flush: () => {},
  };

  const canvas = {
    width: 1440,
    height: 900,
    getContext: (id: string) => (id === 'webgl2' ? gl : null),
  } as unknown as HTMLCanvasElement;

  return {
    gl: gl as unknown as WebGL2RenderingContext,
    canvas,
    counters,
    resetCounters,
    createdTextures,
    readPixelsOf: (fb: Framebuffer) => {
      const tex = fb.texture.handle as unknown as MockTex;
      return tex.pixels ? new Float32Array(tex.pixels) : null;
    },
  };
}

function makeThreeLayerStyledDoc(width: number, height: number, bgOpacity = 1, midOverrides: Partial<Layer> = {}): Document {
  const dropShadow = createLayerStyle('drop-shadow');
  dropShadow.id = 'style-shadow';
  dropShadow.params = { ...dropShadow.params, distance: 8, angle: 135, size: 24, opacity: 0.65, color: '#000000' };

  const stroke = createLayerStyle('stroke');
  stroke.id = 'style-stroke';
  stroke.params = { ...stroke.params, width: 4, placement: 'outside', opacity: 1, color: '#ffffff' };

  const bg = createRasterLayer({ id: 'bg', name: 'BG', width, height, opacity: bgOpacity });
  const mid: Layer = {
    ...createRasterLayer({
      id: 'mid',
      name: 'MID',
      width: Math.min(width, 2000),
      height: Math.min(height, 1500),
      offset: { x: 10, y: 10 },
    }),
    styles: [dropShadow, stroke],
    ...midOverrides,
  };
  const top = createRasterLayer({ id: 'top', name: 'TOP', width, height });

  return createDocument({ id: 'doc-style-bench', name: 'Styled 3-layer', width, height, layers: [bg, mid, top] });
}

describe('LayerStyleRenderer cache & direct-to-target rendering', () => {
  it('draws and keeps the styles of a smaller layer on the part of a 24 MP photo they reach, and redraws none of them on a BG edit', () => {
    const mock = createCountingMockWebGL2();
    const compositor = new Compositor(mock.canvas);
    try {
      const W = 6000;
      const H = 4000;
      const doc1 = makeThreeLayerStyledDoc(W, H, 1);
      for (const layer of doc1.layers) {
        compositor.resources.ensureLayerTexture(layer.id, layer.size.w, layer.size.h);
      }

      // Cold frame warms the style cache for MID (Drop Shadow size 24 + Stroke width 4)
      compositor.composite(doc1);

      // One R8 picture a style, as large as MID and the reach of its styles.
      const r8Textures = mock.createdTextures.filter((t) => t.internalFormat === mock.gl.R8);
      expect(r8Textures.length).toBe(2);
      const part = r8Textures[0]!.width * r8Textures[0]!.height;
      expect(part).toBeGreaterThan(2000 * 1500);
      expect(part).toBeLessThan(1.2 * 2000 * 1500);
      expect(compositor.creativeNativeAllocationStats().styleCacheBytes).toBe(2 * part);
      // Photo-sized: the two accumulators, BG and TOP. No style pass adds one.
      expect(mock.createdTextures.filter((t) => t.width === W && t.height === H).length).toBe(4);

      // Warm frame: edit BG opacity; MID is completely unchanged
      mock.resetCounters();
      const doc2 = makeThreeLayerStyledDoc(W, H, 0.75);
      doc2.revision = doc1.revision + 1;
      compositor.composite(doc2);

      // On the whole photo BG, TOP and MID put back; on the part the backdrop cut out, shadow, layer and stroke.
      expect(mock.counters.draws).toBe(7);
      expect(mock.counters.shadedPixels).toBe(3 * W * H + 4 * part);
      expect(mock.counters.createFramebuffer).toBe(0);
      expect(mock.counters.checkFramebufferStatus).toBe(0);
      expect(mock.counters.getParameter).toBe(0);
      expect(mock.counters.drawsByProgram.get('style-alpha') ?? 0).toBe(0);
      expect(mock.counters.drawsByProgram.get('gaussian-blur') ?? 0).toBe(0);
      expect(mock.counters.drawsByProgram.get('style-stroke') ?? 0).toBe(0);
      expect(mock.counters.drawsByProgram.get('copy') ?? 0).toBe(0);

      // Editing MID's own opacity (1 -> 0.5) also hits the cache (no blur, no stroke, no styleSource).
      // The first MID edit promotes BG into Compositor's prefixComposite; the second MID edit is 0 FBOs / 0 getParameter!
      const doc3 = makeThreeLayerStyledDoc(W, H, 0.75, { opacity: 0.5 });
      doc3.revision = doc2.revision + 1;
      compositor.composite(doc3);

      mock.resetCounters();
      const doc3b = makeThreeLayerStyledDoc(W, H, 0.75, { opacity: 0.35 });
      doc3b.revision = doc3.revision + 1;
      compositor.composite(doc3b);

      expect(mock.counters.draws).toBe(7); // cut out + shadowOver + layer + strokeOver + fade + put back + TOP (BG skipped via prefixComposite)
      expect(mock.counters.createFramebuffer).toBe(0);
      expect(mock.counters.checkFramebufferStatus).toBe(0);
      expect(mock.counters.getParameter).toBe(0);
      expect(mock.counters.drawsByProgram.get('style-alpha') ?? 0).toBe(0);
      expect(mock.counters.drawsByProgram.get('gaussian-blur') ?? 0).toBe(0);
      expect(mock.counters.drawsByProgram.get('style-stroke') ?? 0).toBe(0);
      expect(mock.counters.drawsByProgram.get('style-fade')).toBe(3);

      // Editing Drop Shadow color/opacity STILL hits the cache
      mock.resetCounters();
      const doc4 = makeThreeLayerStyledDoc(W, H, 0.75);
      doc4.layers[1]!.styles[0]!.params = {
        ...doc4.layers[1]!.styles[0]!.params,
        color: '#ff2244',
        opacity: 0.9,
      };
      doc4.revision = doc3b.revision + 1;
      compositor.composite(doc4);

      expect(mock.counters.drawsByProgram.get('style-alpha') ?? 0).toBe(0);
      expect(mock.counters.drawsByProgram.get('gaussian-blur') ?? 0).toBe(0);
      expect(mock.counters.drawsByProgram.get('style-stroke') ?? 0).toBe(0);

      // Editing Drop Shadow size (24 -> 18) rebuilds ONLY Drop Shadow (reusing its R8 FBO in place!)
      // while Stroke STILL hits the cache
      mock.resetCounters();
      const doc5 = makeThreeLayerStyledDoc(W, H, 0.75);
      doc5.layers[1]!.styles[0]!.params = {
        ...doc5.layers[1]!.styles[0]!.params,
        size: 18,
      };
      doc5.revision = doc4.revision + 1;
      compositor.composite(doc5);

      expect(mock.counters.drawsByProgram.get('style-alpha')).toBe(1);
      expect(mock.counters.drawsByProgram.get('style-stroke') ?? 0).toBe(0);
      expect(mock.counters.createFramebuffer).toBe(0);
      expect(mock.counters.checkFramebufferStatus).toBe(0);
    } finally {
      compositor.dispose();
    }
  });

  it('invalidates cached styles on source revision, layer disposal, mask edits, effect edits, transform edits, clear, paging, and style removal', () => {
    const mock = createCountingMockWebGL2();
    const compositor = new Compositor(mock.canvas);
    try {
      const W = 256;
      const H = 192;
      const baseDoc = makeThreeLayerStyledDoc(W, H, 1);
      for (const layer of baseDoc.layers) {
        compositor.resources.ensureLayerTexture(layer.id, layer.size.w, layer.size.h);
      }

      compositor.composite(baseDoc);
      expect(compositor.creativeNativeAllocationStats().styleCacheBytes).toBe(2 * W * H);

      // Bumping TOP's source revision must NOT clear MID's style cache
      compositor.clearLayer('top', [0, 0, 0, 0]);
      expect(compositor.creativeNativeAllocationStats().styleCacheBytes).toBe(2 * W * H);

      // Bumping MID's source revision clears MID's style cache immediately
      compositor.clearLayer('mid', [0, 0, 0, 0]);
      expect(compositor.creativeNativeAllocationStats().styleCacheBytes).toBe(0);

      // Re-warm
      const doc2 = makeThreeLayerStyledDoc(W, H, 1);
      doc2.revision = 2;
      compositor.composite(doc2);
      expect(compositor.creativeNativeAllocationStats().styleCacheBytes).toBe(2 * W * H);

      // Effect change on MID (even when OpExecutor reuses its cached texture handle) must miss & rebuild
      mock.resetCounters();
      const docWithEffect = makeThreeLayerStyledDoc(W, H, 1, {
        effects: [{ id: 'fx-1', type: 'gaussian-blur', enabled: true, params: { stdDevX: 2, stdDevY: 2 } }],
      });
      docWithEffect.revision = 3;
      compositor.composite(docWithEffect);
      expect(mock.counters.drawsByProgram.get('style-stroke')).toBe(1);

      mock.resetCounters();
      const docWithEffect2 = makeThreeLayerStyledDoc(W, H, 1, {
        effects: [{ id: 'fx-1', type: 'gaussian-blur', enabled: true, params: { stdDevX: 5, stdDevY: 5 } }],
      });
      docWithEffect2.revision = 4;
      compositor.composite(docWithEffect2);
      expect(mock.counters.drawsByProgram.get('style-stroke')).toBe(1);

      // Direct mask upload via resources.uploadMaskData (advancing storageMutationGeneration without sourceRevision) must miss
      compositor.resources.uploadMaskData('mid', doc2.layers[1]!.size.w, doc2.layers[1]!.size.h, new Float32Array(doc2.layers[1]!.size.w * doc2.layers[1]!.size.h).fill(1));
      const docMasked = makeThreeLayerStyledDoc(W, H, 1, { hasMask: true, maskEnabled: true });
      docMasked.revision = 5;
      compositor.composite(docMasked);
      mock.resetCounters();
      compositor.resources.uploadMaskData('mid', doc2.layers[1]!.size.w, doc2.layers[1]!.size.h, new Float32Array(doc2.layers[1]!.size.w * doc2.layers[1]!.size.h).fill(0.5));
      const docMasked2 = makeThreeLayerStyledDoc(W, H, 1, { hasMask: true, maskEnabled: true });
      docMasked2.revision = 6;
      compositor.composite(docMasked2);
      expect(mock.counters.drawsByProgram.get('style-stroke')).toBe(1);

      // Mask properties edit must miss
      mock.resetCounters();
      const docMaskProp = makeThreeLayerStyledDoc(W, H, 1, { hasMask: true, maskEnabled: true, maskProperties: { inverted: true } });
      docMaskProp.revision = 7;
      compositor.composite(docMaskProp);
      expect(mock.counters.drawsByProgram.get('style-stroke')).toBe(1);

      // Transform edit (offset) must miss and reuse FBOs in place (0 createFramebuffer)
      mock.resetCounters();
      const docMoved = makeThreeLayerStyledDoc(W, H, 1, { hasMask: true, maskEnabled: true, maskProperties: { inverted: true }, offset: { x: 25, y: 12 } });
      docMoved.revision = 8;
      compositor.composite(docMoved);
      expect(mock.counters.drawsByProgram.get('style-stroke')).toBe(1);
      expect(mock.counters.createFramebuffer).toBe(0);

      // exactSpatialOps bypasses the R8 cache
      mock.resetCounters();
      compositor.withExactSpatialOps(() => {
        compositor.composite(docMoved);
      });
      expect(mock.counters.drawsByProgram.get('style-alpha')).toBe(1);
      expect(mock.counters.drawsByProgram.get('style-stroke')).toBe(1);

      // deleteMaskResource clears style cache for that layer
      compositor.deleteMaskResource('mid');
      expect(compositor.creativeNativeAllocationStats().styleCacheBytes).toBe(0);

      // Re-warm and verify disabling all styles releases VRAM on next composite
      const docNoStylesWarm = makeThreeLayerStyledDoc(W, H, 1);
      docNoStylesWarm.revision = 9;
      compositor.composite(docNoStylesWarm);
      expect(compositor.creativeNativeAllocationStats().styleCacheBytes).toBe(2 * W * H);
      const docNoStyles = makeThreeLayerStyledDoc(W, H, 1, { styles: [] });
      docNoStyles.revision = 10;
      compositor.composite(docNoStyles);
      expect(compositor.creativeNativeAllocationStats().styleCacheBytes).toBe(0);

      // Re-warm and verify releaseDocumentPagingResources, clear, and disposeLayerResource
      const docWarm2 = makeThreeLayerStyledDoc(W, H, 1);
      docWarm2.revision = 11;
      compositor.composite(docWarm2);
      expect(compositor.creativeNativeAllocationStats().styleCacheBytes).toBe(2 * W * H);
      compositor.releaseDocumentPagingResources(docWarm2.id, ['mid'], false);
      expect(compositor.creativeNativeAllocationStats().styleCacheBytes).toBe(0);

      compositor.invalidate();
      docWarm2.revision = 12;
      compositor.composite(docWarm2);
      expect(compositor.creativeNativeAllocationStats().styleCacheBytes).toBe(2 * W * H);
      compositor.clear({ width: 100, height: 100, dpr: 1 });
      expect(compositor.creativeNativeAllocationStats().styleCacheBytes).toBe(0);

      compositor.invalidate();
      docWarm2.revision = 13;
      compositor.composite(docWarm2);
      expect(compositor.creativeNativeAllocationStats().styleCacheBytes).toBe(2 * W * H);
      compositor.disposeLayerResource('mid');
      expect(compositor.creativeNativeAllocationStats().styleCacheBytes).toBe(0);
    } finally {
      compositor.dispose();
    }
    expect(compositor.creativeNativeAllocationStats().styleCacheBytes).toBe(0);
  });

  it('evicts under VRAM cap, bypasses oversized entries, and never releases target when direct rendering succeeds or throws', () => {
    const mock = createCountingMockWebGL2();
    const acquired = new Set<Framebuffer>();
    const releaseSpy = vi.fn((fb: Framebuffer) => {
      if (!acquired.delete(fb)) {
        throw new Error('Released a framebuffer that was not acquired from pool!');
      }
      fb.destroy();
    });
    const pool = {
      acquire: (width: number, height: number) => {
        const fb = Framebuffer.create(mock.gl, {
          width,
          height,
          internalFormat: mock.gl.RGBA16F,
          format: mock.gl.RGBA,
          type: mock.gl.HALF_FLOAT,
          filter: mock.gl.NEAREST,
          wrap: mock.gl.CLAMP_TO_EDGE,
        });
        acquired.add(fb);
        return fb;
      },
      release: releaseSpy,
    };
    const quad = { drawFullscreen: vi.fn() };
    const ops = {
      blurTexture: (_src: Texture, w: number, h: number) => pool.acquire(w, h),
      isExactSpatialOps: () => false,
    };
    let shouldThrowOnDraw = false;
    const drawTextureLayer = vi.fn((_base: Framebuffer, _target: Pick<Framebuffer, 'bind'>) => {
      if (shouldThrowOnDraw) throw new Error('draw failure');
      return true;
    });
    const copyTexture = vi.fn();

    // Budget = 200 bytes (fits two 10x10 R8 textures = 200 B, not three)
    const renderer = new LayerStyleRenderer(
      mock.gl,
      pool as never,
      quad as never,
      ops as never,
      drawTextureLayer,
      copyTexture,
      200,
    );

    const base = Framebuffer.create(mock.gl, {
      width: 10,
      height: 10,
      internalFormat: mock.gl.RGBA16F,
      format: mock.gl.RGBA,
      type: mock.gl.HALF_FLOAT,
    });
    const target = Framebuffer.create(mock.gl, {
      width: 10,
      height: 10,
      internalFormat: mock.gl.RGBA16F,
      format: mock.gl.RGBA,
      type: mock.gl.HALF_FLOAT,
    });
    const effected = Framebuffer.create(mock.gl, {
      width: 10,
      height: 10,
      internalFormat: mock.gl.RGBA16F,
      format: mock.gl.RGBA,
      type: mock.gl.HALF_FLOAT,
    }).texture;

    try {
      const doc = createDocument({ id: 'd', name: 'd', width: 10, height: 10, layers: [] });
      const s1 = createLayerStyle('drop-shadow');
      s1.id = 's1';
      const s2 = createLayerStyle('stroke');
      s2.id = 's2';

      // Case A: above.length === 0, opacity === 1 -> drawTextureLayer writes straight to target, no copyTexture
      const layerShadowOnly: Layer = { ...createRasterLayer({ id: 'L1', name: 'L1', width: 10, height: 10, opacity: 1 }), styles: [s1] };
      renderer.render(base, target, layerShadowOnly, effected, doc, null);
      expect(copyTexture).not.toHaveBeenCalled();
      expect(drawTextureLayer).toHaveBeenLastCalledWith(
        expect.anything(),
        target,
        effected,
        layerShadowOnly,
        doc,
        false,
        null,
      );
      expect(releaseSpy).not.toHaveBeenCalledWith(target);
      expect(releaseSpy).not.toHaveBeenCalledWith(base);
      expect(acquired.size).toBe(0);
      expect(renderer.retainedBytes()).toBe(100);

      // Case B: throw on direct-to-target drawTextureLayer must NOT release target or leak pooled acc
      shouldThrowOnDraw = true;
      expect(() => renderer.render(base, target, layerShadowOnly, effected, doc, null)).toThrow('draw failure');
      shouldThrowOnDraw = false;
      expect(releaseSpy).not.toHaveBeenCalledWith(target);
      expect(acquired.size).toBe(0);

      // Case C: above.length > 0, opacity === 1 -> last above pass renders into target, no copyTexture
      const layerBoth: Layer = { ...createRasterLayer({ id: 'L2', name: 'L2', width: 10, height: 10, opacity: 1 }), styles: [s1, s2] };
      renderer.render(base, target, layerBoth, effected, doc, null);
      expect(copyTexture).not.toHaveBeenCalled();
      expect(releaseSpy).not.toHaveBeenCalledWith(target);
      expect(acquired.size).toBe(0);
      // L1 (100 B) was evicted to make room for L2 (200 B <= 200 B cap)
      expect(renderer.retainedBytes()).toBe(200);

      // Case D: same-layer overflow (3 styles = 300 B > 200 B cap) caches first 2 and runs 3rd via pool without thrashing
      const s3 = createLayerStyle('inner-glow');
      s3.id = 's3';
      const layerThreeStyles: Layer = { ...createRasterLayer({ id: 'L2', name: 'L2', width: 10, height: 10, opacity: 1 }), styles: [s1, s2, s3] };
      renderer.render(base, target, layerThreeStyles, effected, doc, null);
      expect(copyTexture).not.toHaveBeenCalled();
      expect(acquired.size).toBe(0);
      expect(renderer.retainedBytes()).toBe(200);

      // Case E: oversized document (20x20 = 400 B > 200 B cap) bypasses cache without error
      const bigDoc = createDocument({ id: 'big', name: 'big', width: 20, height: 20, layers: [] });
      const bigBase = Framebuffer.create(mock.gl, { width: 20, height: 20, internalFormat: mock.gl.RGBA16F, format: mock.gl.RGBA, type: mock.gl.HALF_FLOAT });
      const bigTarget = Framebuffer.create(mock.gl, { width: 20, height: 20, internalFormat: mock.gl.RGBA16F, format: mock.gl.RGBA, type: mock.gl.HALF_FLOAT });
      try {
        const layerBig: Layer = { ...createRasterLayer({ id: 'L3', name: 'L3', width: 20, height: 20, opacity: 1 }), styles: [s1, s2] };
        renderer.render(bigBase, bigTarget, layerBig, effected, bigDoc, null);
        expect(copyTexture).not.toHaveBeenCalled();
        expect(acquired.size).toBe(0);
        // L2 stays cached since L3 couldn't fit anyway
        expect(renderer.retainedBytes()).toBeLessThanOrEqual(200);
      } finally {
        bigBase.destroy();
        bigTarget.destroy();
      }
    } finally {
      renderer.dispose();
      base.destroy();
      target.destroy();
    }
    expect(renderer.retainedBytes()).toBe(0);
    expect(DEFAULT_MAX_STYLE_CACHE_BYTES).toBeGreaterThanOrEqual(64 * 1024 * 1024);
  });

  it('keeps cached pixel output bit-identical across all 8 style types between cold miss, warm hit, and opacity fade', () => {
    const mock = createCountingMockWebGL2({ simulatePixels: true, rgba8Only: true });
    const compositor = new Compositor(mock.canvas);
    try {
      const W = 24;
      const H = 20;
      const bg = createRasterLayer({ id: 'bg', name: 'BG', width: W, height: H });
      const mid = createRasterLayer({ id: 'mid', name: 'MID', width: 10, height: 10, offset: { x: 7, y: 5 } });
      compositor.uploadPixelsToLayer(
        bg.id,
        W,
        H,
        Uint8Array.from({ length: W * H * 4 }, (_, i) => (i % 4 === 3 ? 255 : [90, 120, 180][i % 4]!)),
      );
      compositor.uploadPixelsToLayer(
        mid.id,
        10,
        10,
        Uint8Array.from({ length: 10 * 10 * 4 }, (_, i) => {
          const px = Math.floor(i / 4) % 10;
          return i % 4 === 3 ? (px === 0 || px === 9 ? 140 : 255) : [230, 160, 70][i % 4]!;
        }),
      );

      const allStyles = (
        ['drop-shadow', 'outer-glow', 'inner-shadow', 'inner-glow', 'stroke', 'color-overlay', 'gradient-overlay', 'bevel-emboss'] as const
      ).map((type, idx) => {
        const s = createLayerStyle(type);
        s.id = `s-${idx}`;
        return s;
      });

      // Cold frame populates R8 (single-channel) + RG8 (bevel) caches
      const docCold = createDocument({
        id: 'parity',
        name: 'parity',
        width: W,
        height: H,
        layers: [bg, { ...mid, styles: allStyles }],
      });
      const coldPixels = mock.readPixelsOf(compositor.composite(docCold));
      expect(coldPixels).not.toBeNull();
      // The cold frame measured the gradient's visible bounds on the (simulated) GPU.
      expect(mock.counters.drawsByProgram.get('style-bounds-block') ?? 0).toBeGreaterThan(0);

      // Verify bevel used RG8 (2 B/px) and the 7 single-channel styles used R8 (1 B/px)
      expect(compositor.creativeNativeAllocationStats().styleCacheBytes).toBe(7 * W * H + 2 * W * H);

      // Force recomposite with identical scene (hits style cache on all 8 styles!)
      compositor.invalidate();
      mock.resetCounters();
      const warmPixels = mock.readPixelsOf(compositor.composite(docCold));
      expect(warmPixels).toEqual(coldPixels);
      expect(mock.counters.drawsByProgram.get('style-alpha') ?? 0).toBe(0);
      expect(mock.counters.drawsByProgram.get('style-stroke') ?? 0).toBe(0);
      expect(mock.counters.drawsByProgram.get('style-bevel') ?? 0).toBe(0);
      expect(mock.counters.drawsByProgram.get('style-inner-shadow') ?? 0).toBe(0);
      expect(mock.counters.drawsByProgram.get('style-inner-glow') ?? 0).toBe(0);
      expect(mock.counters.drawsByProgram.get('copy') ?? 0).toBe(0);
      expect(mock.counters.drawsByProgram.get('style-bounds-block') ?? 0).toBe(0);
      expect(mock.counters.drawsByProgram.get('style-bounds-fold') ?? 0).toBe(0);

      // Compare against uncached exactSpatialOps path in RGBA8 -> bit-identical!
      compositor.invalidate();
      const uncachedPixels = compositor.withExactSpatialOps(() => mock.readPixelsOf(compositor.composite(docCold)));
      expect(warmPixels).toEqual(uncachedPixels);

      // Non-trivial check: drop-shadow actually painted non-zero alpha outside MID's 10x10 footprint
      // (catches premultiplied-alpha bugs where r=0 or a=0)
      const bgOnlyDoc = createDocument({ id: 'bg-only', name: 'bg', width: W, height: H, layers: [bg] });
      compositor.invalidate();
      const bgPixels = mock.readPixelsOf(compositor.composite(bgOnlyDoc));
      expect(warmPixels).not.toEqual(bgPixels);
    } finally {
      compositor.dispose();
    }
  });
});

describe('Gradient Overlay unit-3 binding', () => {
  it('restores TEXTURE3 when the gradient draw throws', () => {
    const previousUnit3 = { tag: 'prev-float-tex' } as unknown as WebGLTexture;
    const boundsHandle = { tag: 'rgba16ui-bounds' } as unknown as WebGLTexture;
    let active = 0x84c0;
    const bindings = new Map<number, WebGLTexture | null>([[0x84c3, previousUnit3]]);
    const gl = {
      TEXTURE0: 0x84c0, TEXTURE3: 0x84c3, TEXTURE_2D: 0x0de1, TEXTURE_BINDING_2D: 0x8069,
      activeTexture: vi.fn((unit: number) => { active = unit; }),
      bindTexture: vi.fn((_target: number, tex: WebGLTexture | null) => { bindings.set(active, tex); }),
      getParameter: vi.fn((p: number) => (p === 0x8069 ? (bindings.get(active) ?? null) : null)),
    };
    const bindTex = (handle: WebGLTexture) => ({
      width: 10, height: 10,
      bind: (unit: number) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, handle); },
    });
    const styles = Object.assign(Object.create(LayerStyleRenderer.prototype) as object, {
      gl,
      styleGradientOverProgram: { use: vi.fn(), setUniform: vi.fn() },
      quad: { drawFullscreen: vi.fn(() => { throw new Error('draw failed'); }) },
    }) as unknown as { compositeGradientOver: (...args: unknown[]) => void };
    const fb = { bind: vi.fn(), texture: bindTex({ tag: 'base' } as unknown as WebGLTexture) };
    expect(() => styles.compositeGradientOver(
      fb, fb, bindTex({ tag: 'style' } as unknown as WebGLTexture),
      [1, 0, 0], [0, 0, 1], 0, 1, null, false, [0, 0, 1, 1], bindTex(boundsHandle),
    )).toThrow('draw failed');
    expect(bindings.get(gl.TEXTURE3)).toBe(previousUnit3);
  });
});
