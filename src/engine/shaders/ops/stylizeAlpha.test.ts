import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { OpExecutor } from '@/engine/ops/executor';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createAdjustmentNode, createNewAdjustmentNode, SMOOTH_RGB_SHIFT_PARAM, usesSmoothRgbShift } from '@/engine/ops/registry';
import { startModuleBrowser } from '@/test/moduleBrowser';

/**
 * Emboss, Edge Detect, Comic and Sketch (shaders/ops/stylize.ts) on a cut-out.
 *
 * Each reads neighbour luma for a gradient. Before the fix a neighbour under alpha = 0 gave its
 * hidden RGB (here black), so a flat opaque subject grew a false bevel or dark outline along the
 * cut-out edge. A transparent neighbour now reads as the centre's own luma (as
 * `src/lib/pixelOps/normalMap.ts` does) and alpha-0 pixels pass through untouched.
 *
 * The pre-fix shader text is embedded as a real GPU oracle: the cut-out fixture must make it
 * draw the false rim, and a textured opaque fixture must match it bit for bit.
 */

/** Pre-fix shader text (main at 67cd00b7); `__COLOR_MANAGEMENT__` is filled in the page. */
const legacy_embossFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uAzimuth;
uniform float uElevation;
uniform float uDepth;
out vec4 outColor;
__COLOR_MANAGEMENT__
float lumAt(vec2 uv) {
  return dot(linear_to_srgb(clamp(texture(uSource, uv).rgb, 0.0, 1.0)), vec3(0.299, 0.587, 0.114));
}
void main() {
  vec4 src = texture(uSource, vUv);
  float az = radians(uAzimuth);
  vec2 dir = vec2(cos(az), sin(az)) * uTexel * uDepth;
  float g = lumAt(vUv - dir) - lumAt(vUv + dir);
  float e = 0.5 + g * (0.5 + uElevation / 180.0);
  outColor = vec4(srgb_to_linear(vec3(clamp(e, 0.0, 1.0))), src.a);
}`;

const legacy_edgeDetectFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uAmount;
out vec4 outColor;
__COLOR_MANAGEMENT__
float l(vec2 o) {
  return dot(linear_to_srgb(clamp(texture(uSource, vUv + o * uTexel).rgb, 0.0, 1.0)), vec3(0.299, 0.587, 0.114));
}
void main() {
  vec4 src = texture(uSource, vUv);
  float gx = l(vec2(-1.0, -1.0)) + 2.0 * l(vec2(-1.0, 0.0)) + l(vec2(-1.0, 1.0)) - l(vec2(1.0, -1.0)) - 2.0 * l(vec2(1.0, 0.0)) - l(vec2(1.0, 1.0));
  float gy = l(vec2(-1.0, -1.0)) + 2.0 * l(vec2(0.0, -1.0)) + l(vec2(1.0, -1.0)) - l(vec2(-1.0, 1.0)) - 2.0 * l(vec2(0.0, 1.0)) - l(vec2(1.0, 1.0));
  float mag = clamp(length(vec2(gx, gy)) * uAmount, 0.0, 1.0);
  outColor = vec4(srgb_to_linear(vec3(mag)), src.a);
}`;

const legacy_comicFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uLevels;
uniform float uEdge;
out vec4 outColor;
__COLOR_MANAGEMENT__
float lumAt(vec2 o) {
  return dot(linear_to_srgb(clamp(texture(uSource, vUv + o * uTexel).rgb, 0.0, 1.0)), vec3(0.299, 0.587, 0.114));
}
void main() {
  vec4 src = texture(uSource, vUv);
  vec3 p = linear_to_srgb(clamp(src.rgb, 0.0, 1.0));
  vec3 q = floor(p * uLevels + 0.5) / uLevels;
  float gx = lumAt(vec2(-1.0, -1.0)) + 2.0 * lumAt(vec2(-1.0, 0.0)) + lumAt(vec2(-1.0, 1.0)) - lumAt(vec2(1.0, -1.0)) - 2.0 * lumAt(vec2(1.0, 0.0)) - lumAt(vec2(1.0, 1.0));
  float gy = lumAt(vec2(-1.0, -1.0)) + 2.0 * lumAt(vec2(0.0, -1.0)) + lumAt(vec2(1.0, -1.0)) - lumAt(vec2(-1.0, 1.0)) - 2.0 * lumAt(vec2(0.0, 1.0)) - lumAt(vec2(1.0, 1.0));
  float e = clamp(length(vec2(gx, gy)) * uEdge, 0.0, 1.0);
  outColor = vec4(srgb_to_linear(clamp(q * (1.0 - e), 0.0, 1.0)), src.a);
}`;

const legacy_sketchFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uStrength;
out vec4 outColor;
__COLOR_MANAGEMENT__
float lumAt(vec2 o) {
  return dot(linear_to_srgb(clamp(texture(uSource, vUv + o * uTexel).rgb, 0.0, 1.0)), vec3(0.299, 0.587, 0.114));
}
void main() {
  vec4 src = texture(uSource, vUv);
  float gx = lumAt(vec2(-1.0, -1.0)) + 2.0 * lumAt(vec2(-1.0, 0.0)) + lumAt(vec2(-1.0, 1.0)) - lumAt(vec2(1.0, -1.0)) - 2.0 * lumAt(vec2(1.0, 0.0)) - lumAt(vec2(1.0, 1.0));
  float gy = lumAt(vec2(-1.0, -1.0)) + 2.0 * lumAt(vec2(0.0, -1.0)) + lumAt(vec2(1.0, -1.0)) - lumAt(vec2(-1.0, 1.0)) - 2.0 * lumAt(vec2(0.0, 1.0)) - lumAt(vec2(1.0, 1.0));
  float ink = smoothstep(0.0, 0.35, length(vec2(gx, gy)) * uStrength);
  outColor = vec4(srgb_to_linear(vec3(1.0 - ink)), src.a);
}`;

const legacy = {
  emboss: legacy_embossFragmentShader,
  'edge-detect': legacy_edgeDetectFragmentShader,
  comic: legacy_comicFragmentShader,
  sketch: legacy_sketchFragmentShader,
};

async function runFixture(page: Page, fallback: boolean, opaque: boolean) {
  return page.evaluate(async input => {
    const assert = (condition: boolean, reason: string) => { if (!condition) throw new Error(reason); };
    const [{ Program }, { Texture }, { FboPool }, { FullscreenQuad }, common, stylize] = await Promise.all([
      (0, eval)('import("/src/engine/gl/program.ts")') as Promise<typeof import('@/engine/gl/program')>,
      (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
      (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
      (0, eval)('import("/src/engine/shaders/common.ts")') as Promise<typeof import('@/engine/shaders/common')>,
      (0, eval)('import("/src/engine/shaders/ops/stylize.ts")') as Promise<typeof import('./stylize')>,
    ]);
    type Uniform = import('@/engine/gl/program').UniformValue;
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
    if (!gl || (!input.fallback && !gl.getExtension('EXT_color_buffer_float'))) throw new Error('Required WebGL2 storage unavailable');
    gl.disable(gl.BLEND);
    gl.disable(gl.DITHER);
    const formats = { internalFormat: input.fallback ? gl.RGBA8 : gl.RGBA16F, format: gl.RGBA,
      type: input.fallback ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT };
    const pool = new FboPool(gl, formats);
    const quad = new FullscreenQuad(gl);
    const compiled: InstanceType<typeof Program>[] = [];
    const size = 32;
    // A flat mid-grey opaque square inside a transparent field whose hidden RGB is black.
    const sourcePixels = Array.from({ length: size * size * 4 }, (_, index) => {
      const p = Math.floor(index / 4);
      const x = p % size;
      const y = Math.floor(p / size);
      const c = index % 4;
      if (input.opaque) return [((x * 7) % 16) / 15, ((y * 5) % 16) / 15, ((x + y) % 8) / 7, 1][c];
      return x >= 8 && x <= 23 && y >= 8 && y <= 23 ? [0.6, 0.5, 0.4, 1][c] : 0;
    });
    const source = new Texture(gl, { width: size, height: size, internalFormat: formats.internalFormat, format: gl.RGBA, type: formats.type });
    source.uploadPixels(
      input.fallback ? Uint8Array.from(sourcePixels, v => Math.round(v * 255)) : Float32Array.from(sourcePixels),
      gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT);
    const stored = sourcePixels.map(v => input.fallback ? Math.round(v * 255) / 255 : v);
    const render = (fragment: string, uniforms: Record<string, Uniform>) => {
      const target = pool.acquire(size, size);
      try {
        const program = new Program(gl, common.fullscreenVertexShader, fragment);
        compiled.push(program);
        target.bind();
        program.use();
        source.bind(0);
        const all: Record<string, Uniform> = { uSource: { kind: 'sampler2D', value: 0 }, uTexel: [1 / size, 1 / size], ...uniforms };
        Object.entries(all).forEach(([name, value]) => program.setUniform(name, value));
        quad.drawFullscreen(program);
        const pixels = input.fallback ? new Uint8Array(size * size * 4) : new Float32Array(size * size * 4);
        gl.readPixels(0, 0, size, size, gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT, pixels);
        assert(gl.getError() === gl.NO_ERROR, 'Native shader GL error');
        return Array.from(pixels, value => input.fallback ? value / 255 : value);
      } finally { pool.release(target); }
    };
    const filters: Array<{ name: keyof typeof input.legacy; source: string; uniforms: Record<string, Uniform> }> = [
      { name: 'emboss', source: stylize.embossFragmentShader, uniforms: { uAzimuth: 135, uElevation: 45, uDepth: 2 } },
      { name: 'edge-detect', source: stylize.edgeDetectFragmentShader, uniforms: { uAmount: 1 } },
      { name: 'comic', source: stylize.comicFragmentShader, uniforms: { uLevels: 4, uEdge: 1 } },
      { name: 'sketch', source: stylize.sketchFragmentShader, uniforms: { uStrength: 1 } },
    ];
    const results: Record<string, { identical: number; visible: number; preFixRim: number; passedThrough: number }> = {};
    try {
      for (const filter of filters) {
        const fixed = render(filter.source, filter.uniforms);
        const before = render(input.legacy[filter.name].split('__COLOR_MANAGEMENT__').join(common.colorManagementGLSL), filter.uniforms);
        const tally = { identical: 0, visible: 0, preFixRim: 0, passedThrough: 0 };
        results[filter.name] = tally;
        if (input.opaque) {
          let moved = 0;
          for (let i = 0; i < fixed.length; i++) {
            assert(fixed[i] === before[i], `${filter.name}: opaque input changed at channel ${i}: ${fixed[i]} != ${before[i]}`);
            tally.identical++;
            if (fixed[i] !== stored[i]) moved++;
          }
          assert(moved >= 500, `${filter.name}: opaque fixture did not exercise the filter (${moved})`);
          continue;
        }
        // The flat interior's own output: with no hidden RGB in play, every visible pixel matches it.
        const centre = (16 * size + 16) * 4;
        for (let p = 0; p < size * size; p++) {
          const i = p * 4;
          if (sourcePixels[i + 3] === 0) {
            for (let c = 0; c < 4; c++) assert(fixed[i + c] === stored[i + c], `${filter.name}: transparent pixel ${p} channel ${c} changed: ${fixed[i + c]}`);
            tally.passedThrough++;
            continue;
          }
          for (let c = 0; c < 4; c++) {
            assert(fixed[i + c] === fixed[centre + c],
              `${filter.name}: false rim at pixel ${p} channel ${c}: ${fixed[i + c]} != ${fixed[centre + c]}`);
          }
          tally.visible++;
          if ([0, 1, 2].some(c => before[i + c] !== before[centre + c])) tally.preFixRim++;
        }
      }
      return results;
    } finally {
      compiled.forEach(program => program.destroy());
      pool.dispose();
      quad.destroy();
      source.destroy();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }, { fallback, opaque, legacy });
}

describe('Emboss, Edge Detect, Comic and Sketch ignore hidden RGB under alpha = 0', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  }, 60_000);
  afterAll(async () => { await host?.close(); });
  for (const fallback of [false, true]) {
    for (const opaque of [false, true]) {
      it(`${opaque ? 'opaque identity' : 'cut-out'} in ${fallback ? 'RGBA8' : 'RGBA16F'}`, async () => {
        const page = await host.browser.newPage();
        try {
          await page.goto(host.url);
          const results = await runFixture(page, fallback, opaque);
          expect(Object.keys(results)).toEqual(['emboss', 'edge-detect', 'comic', 'sketch']);
          for (const tally of Object.values(results)) {
            if (opaque) {
              expect(tally.identical).toBe(32 * 32 * 4);
            } else {
              expect(tally.visible).toBe(16 * 16);
              expect(tally.passedThrough).toBe(32 * 32 - 16 * 16);
              // The pre-fix shader must draw the rim here, or the guard proves nothing.
              expect(tally.preFixRim).toBeGreaterThanOrEqual(30);
            }
          }
        } finally { await page.close(); }
      }, 120_000);
    }
  }
});

/**
 * Glitch and Scanlines (CRT) shift R and B sideways. Before the fix they read the shifted taps
 * with NEAREST and no coverage check, so a cut-out's edge took R/B from the hidden RGB under
 * alpha 0 (here pure blue) and a fractional shift snapped to whole pixels. They now use the
 * premultiplied bilinear taps and the coverage rule of Chromatic Aberration.
 */
const legacy_glitchFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform float uAmount;
uniform float uBlock;
uniform float uShift;
uniform float uSeed;
out vec4 outColor;
float hash11(float n) {
  return fract(sin(n * 78.233 + uSeed * 0.017) * 43758.5453);
}
void main() {
  float band = floor(vUv.y * uResolution.y / max(2.0, uBlock));
  float r = hash11(band);
  float gate = step(1.0 - clamp(uAmount, 0.0, 1.0) * 0.6, r);
  float offset = (hash11(band + 11.0) * 2.0 - 1.0) * clamp(uAmount, 0.0, 1.0) * 0.15 * gate;
  vec2 suv = vec2(clamp(vUv.x + offset, 0.0, 1.0), vUv.y);
  float sh = (uShift / uResolution.x) * (0.5 + gate);
  float rC = texture(uSource, vec2(clamp(suv.x + sh, 0.0, 1.0), suv.y)).r;
  vec4 g = texture(uSource, suv);
  float bC = texture(uSource, vec2(clamp(suv.x - sh, 0.0, 1.0), suv.y)).b;
  outColor = vec4(rC, g.g, bC, g.a);
}`;

const legacy_scanlinesFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uTexel;
uniform float uIntensity;
uniform float uLineSize;
uniform float uRgbOffset;
out vec4 outColor;
void main() {
  vec4 src = texture(uSource, vUv);
  float r = texture(uSource, vUv + vec2(uRgbOffset, 0.0) * uTexel).r;
  float b = texture(uSource, vUv - vec2(uRgbOffset, 0.0) * uTexel).b;
  float line = mod(floor(vUv.y * uResolution.y / max(1.0, uLineSize)), 2.0);
  float dark = mix(1.0, 1.0 - uIntensity, line);
  outColor = vec4(vec3(r, src.g, b) * dark, src.a);
}`;

type ShiftScenario = 'cut-out' | 'opaque-integer' | 'opaque-fractional';
type ShiftTally = { checked: number; visible: number; passedThrough: number; preFixWrong: number; moved: number; storedIdentical: number };

async function runShiftFixture(page: Page, fallback: boolean, scenario: ShiftScenario) {
  return page.evaluate(async input => {
    const assert = (condition: boolean, reason: string) => { if (!condition) throw new Error(reason); };
    const [{ Program }, { Texture }, { FboPool }, { FullscreenQuad }, common, stylize] = await Promise.all([
      (0, eval)('import("/src/engine/gl/program.ts")') as Promise<typeof import('@/engine/gl/program')>,
      (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
      (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
      (0, eval)('import("/src/engine/shaders/common.ts")') as Promise<typeof import('@/engine/shaders/common')>,
      (0, eval)('import("/src/engine/shaders/ops/stylize.ts")') as Promise<typeof import('./stylize')>,
    ]);
    type Uniform = import('@/engine/gl/program').UniformValue;
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
    if (!gl || (!input.fallback && !gl.getExtension('EXT_color_buffer_float'))) throw new Error('Required WebGL2 storage unavailable');
    gl.disable(gl.BLEND);
    gl.disable(gl.DITHER);
    const formats = { internalFormat: input.fallback ? gl.RGBA8 : gl.RGBA16F, format: gl.RGBA,
      type: input.fallback ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT };
    const pool = new FboPool(gl, formats);
    const quad = new FullscreenQuad(gl);
    const compiled: InstanceType<typeof Program>[] = [];
    const size = 32;
    const grey = [0.5, 0.25, 0.75, 1];
    const hidden = [0, 0, 1, 0];
    const cutOut = input.scenario === 'cut-out';
    // Cut-out: a flat opaque square in a transparent field whose hidden RGB is pure blue.
    // Opaque: neighbouring texels far apart in colour, all values exact in half float.
    const sourcePixels = Array.from({ length: size * size * 4 }, (_, index) => {
      const p = Math.floor(index / 4);
      const x = p % size;
      const y = Math.floor(p / size);
      const c = index % 4;
      if (!cutOut) return [((x * 7) % 16) / 16, ((y * 5) % 16) / 16, ((x + y) % 8) / 8, 1][c];
      return x >= 8 && x <= 23 && y >= 8 && y <= 23 ? grey[c] : hidden[c];
    });
    const source = new Texture(gl, { width: size, height: size, internalFormat: formats.internalFormat, format: gl.RGBA, type: formats.type });
    source.uploadPixels(
      input.fallback ? Uint8Array.from(sourcePixels, v => Math.round(v * 255)) : Float32Array.from(sourcePixels),
      gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT);
    const stored = sourcePixels.map(v => input.fallback ? Math.round(v * 255) / 255 : v);
    const render = (fragment: string, uniforms: Record<string, Uniform>) => {
      const target = pool.acquire(size, size);
      try {
        const program = new Program(gl, common.fullscreenVertexShader, fragment);
        compiled.push(program);
        target.bind();
        program.use();
        source.bind(0);
        const all: Record<string, Uniform> = { uSource: { kind: 'sampler2D', value: 0 }, uResolution: [size, size], uTexel: [1 / size, 1 / size], ...uniforms };
        Object.entries(all).forEach(([name, value]) => program.setUniform(name, value));
        quad.drawFullscreen(program);
        const pixels = input.fallback ? new Uint8Array(size * size * 4) : new Float32Array(size * size * 4);
        gl.readPixels(0, 0, size, size, gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT, pixels);
        assert(gl.getError() === gl.NO_ERROR, 'Native shader GL error');
        return Array.from(pixels, value => input.fallback ? value / 255 : value);
      } finally { pool.release(target); }
    };
    // Integer shifts for the identity case: Glitch's split is uShift * 0.5 or * 1.5 pixels.
    const shift = input.scenario === 'opaque-integer' ? 2 : 1.5;
    const filters = [
      { name: 'glitch', source: stylize.glitchFragmentShader, legacy: input.legacy.glitch,
        uniforms: { uAmount: 1, uBlock: 4, uShift: shift, uSeed: 3, uSmoothShift: { kind: 'int', value: 1 } } as Record<string, Uniform> },
      { name: 'scanlines', source: stylize.scanlinesFragmentShader, legacy: input.legacy.scanlines,
        uniforms: { uIntensity: input.scenario === 'opaque-fractional' ? 0 : 0.4, uLineSize: 2, uRgbOffset: input.scenario === 'opaque-integer' ? 2 : 1.5, uSmoothShift: { kind: 'int', value: 1 } } as Record<string, Uniform> },
    ];
    // Output rounding: one half-float ulp near 1 or one 8-bit step.
    const tol = input.fallback ? 1.01 / 255 : 1e-3;
    const results: Record<string, ShiftTally> = {};
    try {
      for (const filter of filters) {
        const fixed = render(filter.source, filter.uniforms);
        const before = render(filter.legacy, filter.uniforms);
        const tally: ShiftTally = { checked: 0, visible: 0, passedThrough: 0, preFixWrong: 0, moved: 0, storedIdentical: 0 };
        results[filter.name] = tally;
        // A stored node (no smoothShift setting) keeps the older rule bit for bit, cut-out edges included.
        const stored0 = render(filter.source, { ...filter.uniforms, uSmoothShift: { kind: 'int', value: 0 } });
        for (let i = 0; i < stored0.length; i++) {
          assert(Object.is(stored0[i], before[i]), `${filter.name}: stored node changed at channel ${i}: ${stored0[i]} != ${before[i]}`);
          tally.storedIdentical++;
        }
        if (input.scenario === 'opaque-integer') {
          for (let i = 0; i < fixed.length; i++) {
            assert(Object.is(fixed[i], before[i]), `${filter.name}: opaque integer shift changed at channel ${i}: ${fixed[i]} != ${before[i]}`);
            tally.checked++;
            if (fixed[i] !== stored[i]) tally.moved++;
          }
          continue;
        }
        if (input.scenario === 'opaque-fractional') {
          if (filter.name !== 'scanlines') continue;
          // A 1.5 px split reads halfway between the texels 1 and 2 away (clamped at the border).
          for (let p = 0; p < size * size; p++) {
            const x = p % size;
            const row = p - x;
            const at = (dx: number, c: number) => stored[(row + Math.min(size - 1, Math.max(0, x + dx))) * 4 + c];
            const expected = [(at(1, 0) + at(2, 0)) / 2, at(0, 1), (at(-1, 2) + at(-2, 2)) / 2, 1];
            for (let c = 0; c < 4; c++) {
              assert(Math.abs(fixed[p * 4 + c] - expected[c]) <= tol, `scanlines: pixel ${p} channel ${c} not smooth: ${fixed[p * 4 + c]} != ${expected[c]}`);
              tally.checked++;
            }
            if ([0, 2].some(c => Math.abs(before[p * 4 + c] - expected[c]) > tol)) tally.preFixWrong++;
          }
          continue;
        }
        // Cut-out: every output pixel is either the untouched hidden pixel or the flat subject
        // colour (Scanlines darkens alternate rows); no hidden blue ever reaches R or B.
        for (let p = 0; p < size * size; p++) {
          const i = p * 4;
          const y = Math.floor(p / size);
          const dark = filter.name === 'scanlines' && Math.floor(y / 2) % 2 === 1 ? 0.6 : 1;
          if (filter.name === 'scanlines' && sourcePixels[i + 3] === 0) {
            for (let c = 0; c < 4; c++) assert(fixed[i + c] === stored[i + c], `scanlines: transparent pixel ${p} channel ${c} changed: ${fixed[i + c]}`);
          }
          if (fixed[i + 3] === 0) {
            for (let c = 0; c < 4; c++) assert(fixed[i + c] === hidden[c], `${filter.name}: alpha-0 pixel ${p} channel ${c} changed: ${fixed[i + c]}`);
            tally.passedThrough++;
            continue;
          }
          const expected = [grey[0] * dark, grey[1] * dark, grey[2] * dark, 1];
          for (let c = 0; c < 4; c++) {
            assert(Math.abs(fixed[i + c] - expected[c]) <= tol, `${filter.name}: hidden colour at pixel ${p} channel ${c}: ${fixed[i + c]} != ${expected[c]}`);
          }
          tally.visible++;
          if (before[i + 3] > 0 && [0, 2].some(c => Math.abs(before[i + c] - expected[c]) > tol)) tally.preFixWrong++;
        }
      }
      return results;
    } finally {
      compiled.forEach(program => program.destroy());
      pool.dispose();
      quad.destroy();
      source.destroy();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }, { fallback, scenario, legacy: { glitch: legacy_glitchFragmentShader, scanlines: legacy_scanlinesFragmentShader } });
}

describe('Glitch and Scanlines keep hidden RGB out of cut-out edges and shift smoothly', () => {
  it('only nodes made now carry the smooth-shift setting', () => {
    for (const op of ['glitch', 'scanlines'] as const) {
      expect(createNewAdjustmentNode(op).params[SMOOTH_RGB_SHIFT_PARAM]).toBe(1);
      expect(createAdjustmentNode(op).params).not.toHaveProperty(SMOOTH_RGB_SHIFT_PARAM);
      expect(usesSmoothRgbShift(op, { smoothShift: 1 })).toBe(true);
      expect(usesSmoothRgbShift(op, {})).toBe(false);
      expect(usesSmoothRgbShift(op, { smoothShift: 2 })).toBe(false);
    }
    expect(usesSmoothRgbShift('chromatic-aberration', { smoothShift: 1 })).toBe(false);
  });

  it('the executor selects the rule from the node: stored nodes draw with uSmoothShift 0', () => {
    const smoothShiftFor = (type: 'glitch' | 'scanlines', params: AdjustmentNode['params']) => {
      const texture = { bind: vi.fn(), width: 8, height: 8 };
      const framebuffer = { bind: vi.fn(), texture };
      const setUniform = vi.fn();
      const executor = Object.assign(Object.create(OpExecutor.prototype) as object, {
        pool: { acquire: () => framebuffer, release: vi.fn() },
        program: vi.fn(() => ({ use: vi.fn(), setUniform })),
        quad: { drawFullscreen: vi.fn() },
      }) as unknown as OpExecutor;
      executor.applyEffects(texture as never, [{ ...createAdjustmentNode(type), params }], 8, 8);
      const calls = setUniform.mock.calls.filter(([name]) => name === 'uSmoothShift');
      expect(calls).toHaveLength(1);
      return calls[0]![1];
    };
    for (const op of ['glitch', 'scanlines'] as const) {
      expect(smoothShiftFor(op, createNewAdjustmentNode(op).params)).toEqual({ kind: 'int', value: 1 });
      expect(smoothShiftFor(op, createAdjustmentNode(op).params)).toEqual({ kind: 'int', value: 0 });
      expect(smoothShiftFor(op, { ...createAdjustmentNode(op).params, smoothShift: 2 })).toEqual({ kind: 'int', value: 0 });
    }
  });

  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  }, 60_000);
  afterAll(async () => { await host?.close(); });
  for (const fallback of [false, true]) {
    for (const scenario of ['cut-out', 'opaque-integer', 'opaque-fractional'] as const) {
      it(`${scenario} in ${fallback ? 'RGBA8' : 'RGBA16F'}`, async () => {
        const page = await host.browser.newPage();
        try {
          await page.goto(host.url);
          const results = await runShiftFixture(page, fallback, scenario);
          expect(Object.keys(results)).toEqual(['glitch', 'scanlines']);
          for (const [name, tally] of Object.entries(results)) {
            expect(tally.storedIdentical, name).toBe(32 * 32 * 4);
            if (scenario === 'opaque-integer') {
              expect(tally.checked).toBe(32 * 32 * 4);
              expect(tally.moved, name).toBeGreaterThanOrEqual(500);
            } else if (scenario === 'opaque-fractional') {
              if (name === 'scanlines') {
                expect(tally.checked).toBe(32 * 32 * 4);
                expect(tally.preFixWrong).toBeGreaterThanOrEqual(100);
              }
            } else {
              expect(tally.visible + tally.passedThrough).toBe(32 * 32);
              expect(tally.visible, name).toBeGreaterThanOrEqual(100);
              // The pre-fix shader must pull the hidden blue here, or the guard proves nothing.
              expect(tally.preFixWrong, name).toBeGreaterThanOrEqual(10);
            }
          }
        } finally { await page.close(); }
      }, 120_000);
    }
  }
});
