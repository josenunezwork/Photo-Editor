import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

/**
 * Glow's bright pass (shaders/ops/stylize.ts) at Threshold 100 %.
 *
 * Before the fix the shader called `smoothstep(1.0, 1.0, luma)`, which GLSL ES 3.00 leaves
 * undefined (edge0 >= edge1): a 0 / 0 that can turn the whole glow layer NaN, and the blur
 * then spreads it. Threshold 1 must give no glow, and every lower threshold keeps its ramp
 * bit for bit, held against the pre-fix shader text on a real WebGL2 context.
 */

/** Pre-fix shader text (main at 7ac42cff); `__COLOR_MANAGEMENT__` is filled in the page. */
const legacy_brightPassFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uSource;
uniform float uThreshold;
out vec4 outColor;
__COLOR_MANAGEMENT__
void main() {
  vec4 src = texture(uSource, vUv);
  float luma = dot(linear_to_srgb(clamp(src.rgb, 0.0, 1.0)), vec3(0.2126, 0.7152, 0.0722));
  float k = smoothstep(uThreshold, min(1.0, uThreshold + 0.25), luma);
  outColor = vec4(src.rgb * k, src.a);
}`;

type Tally = { rampIdentical: number; brightened: number; zeroGlow: number; composedIdentical: number };

async function runFixture(page: Page, fallback: boolean) {
  return page.evaluate(async input => {
    const assert = (condition: boolean, reason: string) => { if (!condition) throw new Error(reason); };
    const [{ Program }, { Texture }, { FboPool }, { FullscreenQuad }, common, stylize, composite] = await Promise.all([
      (0, eval)('import("/src/engine/gl/program.ts")') as Promise<typeof import('@/engine/gl/program')>,
      (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
      (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
      (0, eval)('import("/src/engine/shaders/common.ts")') as Promise<typeof import('@/engine/shaders/common')>,
      (0, eval)('import("/src/engine/shaders/ops/stylize.ts")') as Promise<typeof import('./stylize')>,
      (0, eval)('import("/src/engine/shaders/ops/composite.ts")') as Promise<typeof import('./composite')>,
    ]);
    type Uniform = import('@/engine/gl/program').UniformValue;
    type Texture = InstanceType<typeof Texture>;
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
    // Top half: pure white and mid-grey stripes (the case the finding names); bottom half: a
    // grey ramp over the whole luma range so every threshold below 1 has pixels on its knee.
    const sourcePixels = Array.from({ length: size * size * 4 }, (_, index) => {
      const p = Math.floor(index / 4);
      const x = p % size;
      const y = Math.floor(p / size);
      if (index % 4 === 3) return 1;
      if (y < size / 2) return x % 2 === 0 ? 1 : 0.5;
      // k / 512 is exact in half float, so the stored source equals what is uploaded.
      return ((y - size / 2) * size + x) / 512;
    });
    const upload = (pixels: number[]) => {
      const texture = new Texture(gl, { width: size, height: size, internalFormat: formats.internalFormat, format: gl.RGBA, type: formats.type });
      texture.uploadPixels(
        input.fallback ? Uint8Array.from(pixels, v => Math.round(v * 255)) : Float32Array.from(pixels),
        gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT);
      return texture;
    };
    const source = upload(sourcePixels);
    const stored = sourcePixels.map(v => input.fallback ? Math.round(v * 255) / 255 : v);
    const read = () => {
      const pixels = input.fallback ? new Uint8Array(size * size * 4) : new Float32Array(size * size * 4);
      gl.readPixels(0, 0, size, size, gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT, pixels);
      assert(gl.getError() === gl.NO_ERROR, 'Native shader GL error');
      return Array.from(pixels, value => input.fallback ? value / 255 : value);
    };
    const render = (fragment: string, textures: Record<string, Texture>, uniforms: Record<string, Uniform>) => {
      const target = pool.acquire(size, size);
      try {
        const program = new Program(gl, common.fullscreenVertexShader, fragment);
        compiled.push(program);
        target.bind();
        program.use();
        const all: Record<string, Uniform> = { ...uniforms };
        Object.entries(textures).forEach(([name, texture], unit) => {
          texture.bind(unit);
          all[name] = { kind: 'sampler2D', value: unit };
        });
        Object.entries(all).forEach(([name, value]) => program.setUniform(name, value));
        quad.drawFullscreen(program);
        return read();
      } finally { pool.release(target); }
    };
    const legacy = input.legacy.split('__COLOR_MANAGEMENT__').join(common.colorManagementGLSL);
    const tally: Tally = { rampIdentical: 0, brightened: 0, zeroGlow: 0, composedIdentical: 0 };
    const extra: Texture[] = [];
    try {
      for (const threshold of [0, 0.4, 0.75, 0.99]) {
        const fixed = render(stylize.brightPassFragmentShader, { uSource: source }, { uThreshold: threshold });
        const before = render(legacy, { uSource: source }, { uThreshold: threshold });
        let lit = 0;
        for (let i = 0; i < fixed.length; i++) {
          assert(Object.is(fixed[i], before[i]), `threshold ${threshold}: ramp changed at channel ${i}: ${fixed[i]} != ${before[i]}`);
          tally.rampIdentical++;
          if (i % 4 !== 3 && fixed[i] > 0) lit++;
        }
        assert(lit > 0, `threshold ${threshold}: no pixel passed the bright pass, the fixture proves nothing`);
        if (threshold === 0.4) tally.brightened = lit;
      }
      // Threshold 100 %: no bright-pass contribution, finite everywhere, alpha kept.
      const glow = render(stylize.brightPassFragmentShader, { uSource: source }, { uThreshold: 1 });
      for (let i = 0; i < glow.length; i++) {
        assert(Number.isFinite(glow[i]), `threshold 1: non-finite bright pass at channel ${i}: ${glow[i]}`);
        const expected = i % 4 === 3 ? stored[i] : 0;
        assert(glow[i] === expected, `threshold 1: glow at channel ${i}: ${glow[i]} != ${expected}`);
        if (i % 4 !== 3) tally.zeroGlow++;
      }
      // That glow layer composited at full strength leaves the photo exactly as it was.
      const glowTexture = upload(glow);
      extra.push(glowTexture);
      const composed = render(composite.glowCompositeFragmentShader, { uBase: source, uGlow: glowTexture }, { uStrength: 1 });
      for (let i = 0; i < composed.length; i++) {
        assert(composed[i] === stored[i], `threshold 1: composite changed channel ${i}: ${composed[i]} != ${stored[i]}`);
        tally.composedIdentical++;
      }
      return tally;
    } finally {
      compiled.forEach(program => program.destroy());
      extra.forEach(texture => texture.destroy());
      pool.dispose();
      quad.destroy();
      source.destroy();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }, { fallback, legacy: legacy_brightPassFragmentShader });
}

describe('Glow at Threshold 100 % gives no glow, lower thresholds keep their ramp', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  }, 60_000);
  afterAll(async () => { await host?.close(); });

  it('guards the degenerate smoothstep in the shader text', async () => {
    const { brightPassFragmentShader } = await import('./stylize');
    expect(brightPassFragmentShader).not.toContain('smoothstep(uThreshold, min(1.0, uThreshold + 0.25), luma)');
    expect(brightPassFragmentShader).toContain('uThreshold < 1.0');
  });

  for (const fallback of [false, true]) {
    it(`in ${fallback ? 'RGBA8' : 'RGBA16F'}`, async () => {
      const page = await host.browser.newPage();
      try {
        await page.goto(host.url);
        const tally = await runFixture(page, fallback);
        expect(tally.rampIdentical).toBe(4 * 32 * 32 * 4);
        expect(tally.brightened).toBeGreaterThan(100);
        expect(tally.zeroGlow).toBe(32 * 32 * 3);
        expect(tally.composedIdentical).toBe(32 * 32 * 4);
      } finally { await page.close(); }
    }, 120_000);
  }
});
