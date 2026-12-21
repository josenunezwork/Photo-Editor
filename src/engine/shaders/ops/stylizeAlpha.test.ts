import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
