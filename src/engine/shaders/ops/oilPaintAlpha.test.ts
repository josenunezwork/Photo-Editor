import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

/**
 * Oil Paint (`oilPaint{Horiz,Vert,Resolve}FragmentShader`, shaders/ops/pixel.ts) on a cut-out.
 *
 * Kuwahara picks the lowest-variance quadrant. A fully transparent field is a perfectly flat
 * quadrant, so before the fix an opaque pixel near the cut-out edge chose the quadrant that
 * reached into transparency and painted its hidden RGB (here blue) into the visible subject.
 * The fix ignores `alpha = 0` taps, weights the rest by alpha and passes `alpha = 0` pixels
 * through untouched; fully opaque layers keep the pre-fix arithmetic exactly.
 *
 * The pre-fix shader text is embedded below as a real GPU oracle: the cut-out fixture must make
 * it leak (so the guard discriminates) and the opaque fixture must match it bit for bit.
 */

/** Pre-fix shader text (main at 67cd00b7), the byte-identity and leak oracle. */
const legacyHoriz = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform int uRadius;
out vec4 outColor;
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  vec3 samples[7];
  vec3 sumRgb = vec3(0.0);
  int count = clamp(uRadius, 1, 6) + 1;
  for (int dx = 0; dx < count; dx++) {
    vec3 c = texture(uSource, vUv + vec2(float(dx) * uTexel.x, 0.0)).rgb;
    samples[dx] = c;
    sumRgb += c;
  }
  float invN = 1.0 / float(count);
  vec3 meanRgb = sumRgb * invN;
  float meanLum = lum(meanRgb);
  float varX = 0.0;
  for (int dx = 0; dx < count; dx++) {
    float dl = lum(samples[dx]) - meanLum;
    varX += dl * dl;
  }
  outColor = vec4(meanRgb, sqrt(varX * invN));
}`;

const legacyVert = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uHoriz;
uniform vec2 uTexel;
uniform int uRadius;
out vec4 outColor;
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  vec4 rows[7];
  vec3 sumRgb = vec3(0.0);
  float sumVarX = 0.0;
  int count = clamp(uRadius, 1, 6) + 1;
  for (int dy = 0; dy < count; dy++) {
    vec4 rSample = texture(uHoriz, vUv + vec2(0.0, float(dy) * uTexel.y));
    rows[dy] = rSample;
    sumRgb += rSample.rgb;
    sumVarX += rSample.a * rSample.a;
  }
  float invN = 1.0 / float(count);
  vec3 meanRgb = sumRgb * invN;
  float meanLum = lum(meanRgb);
  float varBetweenY = 0.0;
  for (int dy = 0; dy < count; dy++) {
    float dl = lum(rows[dy].rgb) - meanLum;
    varBetweenY += dl * dl;
  }
  outColor = vec4(meanRgb, sqrt((sumVarX + varBetweenY) * invN));
}`;

const legacyResolve = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform sampler2D uQuadStats;
uniform vec2 uTexel;
uniform int uRadius;
out vec4 outColor;
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  vec4 src = texture(uSource, vUv);
  int r = clamp(uRadius, 1, 6);
  ivec2 px = ivec2(gl_FragCoord.xy);
  if (px.x < r || px.y < r) {
    vec3 m0 = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0), m3 = vec3(0.0);
    float s0 = 0.0, s1 = 0.0, s2 = 0.0, s3 = 0.0;
    for (int dy = 0; dy <= r; dy++) {
      for (int dx = 0; dx <= r; dx++) {
        vec3 c0 = texture(uSource, vUv + vec2(float(-dx), float(-dy)) * uTexel).rgb;
        vec3 c1 = texture(uSource, vUv + vec2(float(dx), float(-dy)) * uTexel).rgb;
        vec3 c2 = texture(uSource, vUv + vec2(float(-dx), float(dy)) * uTexel).rgb;
        vec3 c3 = texture(uSource, vUv + vec2(float(dx), float(dy)) * uTexel).rgb;
        m0 += c0; s0 += lum(c0) * lum(c0);
        m1 += c1; s1 += lum(c1) * lum(c1);
        m2 += c2; s2 += lum(c2) * lum(c2);
        m3 += c3; s3 += lum(c3) * lum(c3);
      }
    }
    float n = float((r + 1) * (r + 1));
    vec3 best = m0 / n;
    float bestVar = max(0.0, s0 / n - lum(best) * lum(best));
    vec3 mean = m1 / n; float v = max(0.0, s1 / n - lum(mean) * lum(mean));
    if (v < bestVar) { bestVar = v; best = mean; }
    mean = m2 / n; v = max(0.0, s2 / n - lum(mean) * lum(mean));
    if (v < bestVar) { bestVar = v; best = mean; }
    mean = m3 / n; v = max(0.0, s3 / n - lum(mean) * lum(mean));
    if (v < bestVar) { bestVar = v; best = mean; }
    outColor = vec4(best, src.a);
    return;
  }
  vec2 shift = float(r) * uTexel;
  vec4 q0 = texture(uQuadStats, vUv - shift);
  vec4 q1 = texture(uQuadStats, vUv + vec2(0.0, -shift.y));
  vec4 q2 = texture(uQuadStats, vUv + vec2(-shift.x, 0.0));
  vec4 q3 = texture(uQuadStats, vUv);
  vec3 best = q0.rgb;
  float bestStd = q0.a;
  if (q1.a < bestStd) { bestStd = q1.a; best = q1.rgb; }
  if (q2.a < bestStd) { bestStd = q2.a; best = q2.rgb; }
  if (q3.a < bestStd) { bestStd = q3.a; best = q3.rgb; }
  outColor = vec4(best, src.a);
}`;

type Scenario = 'cutout' | 'opaque' | 'opaque-signed';

async function runFixture(page: Page, fallback: boolean, scenario: Scenario, radius: number) {
  return page.evaluate(async input => {
    const assert = (condition: boolean, reason: string) => { if (!condition) throw new Error(reason); };
    const [{ Program }, { Texture }, { FboPool }, { FullscreenQuad }, common, pixel] = await Promise.all([
      (0, eval)('import("/src/engine/gl/program.ts")') as Promise<typeof import('@/engine/gl/program')>,
      (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
      (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
      (0, eval)('import("/src/engine/shaders/common.ts")') as Promise<typeof import('@/engine/shaders/common')>,
      (0, eval)('import("/src/engine/shaders/ops/pixel.ts")') as Promise<typeof import('./pixel')>,
    ]);
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
    if (!gl || (!input.fallback && !gl.getExtension('EXT_color_buffer_float'))) throw new Error('Required WebGL2 storage unavailable');
    gl.disable(gl.BLEND);
    gl.disable(gl.DITHER);
    const formats = { internalFormat: input.fallback ? gl.RGBA8 : gl.RGBA16F, format: gl.RGBA,
      type: input.fallback ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT };
    const pool = new FboPool(gl, formats);
    const quad = new FullscreenQuad(gl);
    const programs: InstanceType<typeof Program>[] = [];
    const size = 32;
    // Opaque red/green checker (every visible pixel has r + g = 1, b = 0) touching the left and
    // top border strip that the resolve pass handles directly; hidden blue under alpha = 0.
    // A soft one-pixel ring at alpha 0.5 exercises the alpha-weighted (not skipped) path.
    const sourcePixels = Array.from({ length: size * size * 4 }, (_, index) => {
      const p = Math.floor(index / 4);
      const x = p % size;
      const y = Math.floor(p / size);
      const c = index % 4;
      const checker = (x + y) % 2 === 0 ? [1, 0, 0] : [0, 1, 0];
      if (input.scenario === 'opaque') return [((x * 7) % 16) / 15, ((y * 5) % 16) / 15, ((x + y) % 8) / 7, 1][c];
      // Linear-light float layers carry signed and HDR values (Exposure with a black level, Unsharp
      // Mask): alternating -1/+1 gives a span with mean exactly 0 and std 1, and 0/2300 a std above
      // 1000. Neither may be mistaken for an all-transparent span.
      if (input.scenario === 'opaque-signed') {
        const v = y < 16 ? ((x + y) % 2 === 0 ? -1 : 1) : ((x + y) % 2 === 0 ? 0 : 2300);
        return [v, v, v, 1][c];
      }
      if (x >= 2 && x <= 23 && y >= 2 && y <= 23) return [...checker, 1][c];
      if (x >= 1 && x <= 24 && y >= 1 && y <= 24) return [...checker, 0.5][c];
      return [0, 0, 1, 0][c];
    });
    const source = new Texture(gl, { width: size, height: size, internalFormat: formats.internalFormat, format: gl.RGBA, type: formats.type });
    source.uploadPixels(
      input.fallback ? Uint8Array.from(sourcePixels, v => Math.round(v * 255)) : Float32Array.from(sourcePixels),
      gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT);
    const compile = (fragment: string) => {
      const program = new Program(gl, common.fullscreenVertexShader, fragment);
      programs.push(program);
      return program;
    };
    const texel: [number, number] = [1 / size, 1 / size];
    // Mirrors `applyOilPaint` in engine/ops/executor.ts: horizontal -> vertical -> resolve.
    const oilPaint = (horiz: string, vert: string, resolve: string) => {
      const h = pool.acquire(size, size);
      const v = pool.acquire(size, size);
      const out = pool.acquire(size, size);
      try {
        const hp = compile(horiz);
        h.bind(); hp.use(); source.bind(0);
        hp.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        hp.setUniform('uTexel', texel);
        hp.setUniform('uRadius', { kind: 'int', value: input.radius });
        quad.drawFullscreen(hp);
        const vp = compile(vert);
        v.bind(); vp.use(); h.texture.bind(0);
        vp.setUniform('uHoriz', { kind: 'sampler2D', value: 0 });
        vp.setUniform('uTexel', texel);
        vp.setUniform('uRadius', { kind: 'int', value: input.radius });
        quad.drawFullscreen(vp);
        const rp = compile(resolve);
        out.bind(); rp.use(); source.bind(0); v.texture.bind(1);
        rp.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        rp.setUniform('uQuadStats', { kind: 'sampler2D', value: 1 });
        rp.setUniform('uTexel', texel);
        rp.setUniform('uRadius', { kind: 'int', value: input.radius });
        quad.drawFullscreen(rp);
        const pixels = input.fallback ? new Uint8Array(size * size * 4) : new Float32Array(size * size * 4);
        gl.readPixels(0, 0, size, size, gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT, pixels);
        assert(gl.getError() === gl.NO_ERROR, 'Native shader GL error');
        return Array.from(pixels, value => input.fallback ? value / 255 : value);
      } finally { pool.release(h); pool.release(v); pool.release(out); }
    };
    try {
      const fixed = oilPaint(pixel.oilPaintHorizFragmentShader, pixel.oilPaintVertFragmentShader, pixel.oilPaintResolveFragmentShader);
      const legacy = oilPaint(input.legacy[0], input.legacy[1], input.legacy[2]);
      // Exact for RGBA8 storage where the source itself is quantised; 1e-3 covers RGBA16F means.
      const tol = input.fallback ? 2.5 / 255 : 2e-3;
      const stored = (v: number) => input.fallback ? Math.round(v * 255) / 255 : v;
      if (input.scenario !== 'cutout') {
        let identical = 0;
        let moved = 0;
        for (let i = 0; i < fixed.length; i++) {
          assert(fixed[i] === legacy[i], `opaque input changed at channel ${i}: ${fixed[i]} != ${legacy[i]}`);
          identical++;
          if (fixed[i] !== stored(sourcePixels[i]!)) moved++;
        }
        assert(moved >= (input.scenario === 'opaque' ? 500 : 100), `opaque fixture did not exercise the filter (${moved} channels moved)`);
        return { identical, visible: 0, legacyLeaks: 0, passedThrough: 0, soft: 0 };
      }
      let visible = 0;
      let legacyLeaks = 0;
      let passedThrough = 0;
      let soft = 0;
      for (let p = 0; p < size * size; p++) {
        const i = p * 4;
        const a = sourcePixels[i + 3]!;
        if (a === 0) {
          for (let c = 0; c < 4; c++) {
            assert(fixed[i + c] === stored(sourcePixels[i + c]!), `transparent pixel ${p} channel ${c} changed: ${fixed[i + c]}`);
          }
          passedThrough++;
          continue;
        }
        if (a < 1) soft++;
        assert(Math.abs(fixed[i + 3]! - stored(a)) <= 1e-6, `pixel ${p}: alpha changed`);
        // Every visible source pixel has r + g = 1 and b = 0, so any visible-only mean does too.
        assert(fixed[i + 2]! <= tol, `pixel ${p}: hidden blue leaked into the cut-out (b = ${fixed[i + 2]})`);
        // RGBA8 storage cannot hold the negative empty-span marker (any value it can hold is also a
        // real span), so there an all-transparent span still reads as a flat black row.
        if (!input.fallback) {
          assert(Math.abs(fixed[i]! + fixed[i + 1]! - 1) <= 2 * tol, `pixel ${p}: darkened (r + g = ${fixed[i]! + fixed[i + 1]!})`);
        }
        visible++;
        if (legacy[i + 2]! > 0.02) legacyLeaks++;
      }
      return { identical: 0, visible, legacyLeaks, passedThrough, soft };
    } finally {
      programs.forEach(program => program.destroy());
      pool.dispose();
      quad.destroy();
      source.destroy();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }, { fallback, scenario, radius, legacy: [legacyHoriz, legacyVert, legacyResolve] });
}

describe('Oil Paint ignores hidden RGB under alpha = 0', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  }, 60_000);
  afterAll(async () => { await host?.close(); });
  for (const fallback of [false, true]) {
    for (const radius of [1, 4, 6]) {
      for (const scenario of fallback ? ['cutout', 'opaque'] as const : ['cutout', 'opaque', 'opaque-signed'] as const) {
        it(`${scenario} radius ${radius} in ${fallback ? 'RGBA8' : 'RGBA16F'}`, async () => {
          const page = await host.browser.newPage();
          try {
            await page.goto(host.url);
            const result = await runFixture(page, fallback, scenario, radius);
            if (scenario !== 'cutout') {
              expect(result.identical).toBe(32 * 32 * 4);
            } else {
              expect(result.visible).toBe(24 * 24);
              expect(result.soft).toBe(24 * 24 - 22 * 22);
              expect(result.passedThrough).toBe(32 * 32 - 24 * 24);
              // The pre-fix shader must leak on this fixture, or the guard proves nothing. Radius 1
              // reaches transparency only from the soft ring's corners (2 pixels observed).
              expect(result.legacyLeaks).toBeGreaterThanOrEqual(radius === 1 ? 2 : 20);
            }
          } finally { await page.close(); }
        }, 120_000);
      }
    }
  }
});
