import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

import { polarFragmentShader } from './distort';

/**
 * Polar Coordinates (shaders/ops/distort.ts), Rectangular -> Polar.
 *
 * Before the fix the radius was clamped to 1, so every pixel outside the inscribed circle read the
 * source's top row and the sides and corners of a landscape photo filled with a streak of it. The
 * Distort-family edge policy (outside the source is transparent) now applies there too.
 *
 * The pre-fix `main()` is embedded as a real GPU oracle: inside the circle, and everywhere in
 * Polar -> Rectangular, the shipped shader must match it bit for bit.
 */

/** Pre-fix `main()` of `polarFragmentShader`, as on main at 7ac42cff. */
const LEGACY_POLAR_MAIN = `void main() {
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 uv;
  if (uMode == 0) {
    vec2 c = vUv - 0.5;
    c.x *= aspect;
    float r = clamp(length(c) * 2.0, 0.0, 1.0);
    float a = atan(c.y, c.x) / (2.0 * PI) + 0.5;
    uv = vec2(a, r);
  } else {
    float a = (vUv.x - 0.5) * 2.0 * PI;
    float r = vUv.y * 0.5;
    vec2 c = vec2(cos(a), sin(a)) * r;
    c.x /= aspect;
    uv = c + 0.5;
  }
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { outColor = vec4(0.0); return; }
  outColor = sampleBilinear(uSource, uv, uTexel);
}`;

const legacyPolar = polarFragmentShader.slice(0, polarFragmentShader.indexOf('void main()')) + LEGACY_POLAR_MAIN;

const WIDTH = 64;
const HEIGHT = 32;

type Job = { fragment: string; mode: number };

async function render(page: Page, fallback: boolean, jobs: Job[]): Promise<number[][]> {
  return page.evaluate(async input => {
    const [{ Program }, { Texture }, { FboPool }, { FullscreenQuad }, common] = await Promise.all([
      (0, eval)('import("/src/engine/gl/program.ts")') as Promise<typeof import('@/engine/gl/program')>,
      (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
      (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
      (0, eval)('import("/src/engine/shaders/common.ts")') as Promise<typeof import('@/engine/shaders/common')>,
    ]);
    const { width, height } = input;
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
    if (!gl || (!input.fallback && !gl.getExtension('EXT_color_buffer_float'))) throw new Error('Required WebGL2 storage unavailable');
    gl.disable(gl.BLEND);
    gl.disable(gl.DITHER);
    const formats = { internalFormat: input.fallback ? gl.RGBA8 : gl.RGBA16F, format: gl.RGBA,
      type: input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT };
    const pool = new FboPool(gl, { ...formats, type: input.fallback ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT });
    const quad = new FullscreenQuad(gl);
    // Opaque, textured, and with a distinct top row so a smear of it is unmistakable.
    const pixels = Array.from({ length: width * height * 4 }, (_, index) => {
      const p = Math.floor(index / 4);
      const x = p % width;
      const y = Math.floor(p / width);
      const c = index % 4;
      if (c === 3) return 1;
      return [((x * 7) % 16) / 15, ((y * 5) % 16) / 15, ((x + y) % 8) / 7][c];
    });
    const source = new Texture(gl, { width, height, internalFormat: formats.internalFormat, format: gl.RGBA,
      type: input.fallback ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT });
    source.uploadPixels(
      input.fallback ? Uint8Array.from(pixels, v => Math.round(v * 255)) : Float32Array.from(pixels),
      gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT);
    const programs: InstanceType<typeof Program>[] = [];
    try {
      return input.jobs.map(job => {
        const target = pool.acquire(width, height);
        try {
          const program = new Program(gl, common.fullscreenVertexShader, job.fragment);
          programs.push(program);
          target.bind();
          program.use();
          source.bind(0);
          program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
          program.setUniform('uResolution', [width, height]);
          program.setUniform('uTexel', [1 / width, 1 / height]);
          program.setUniform('uMode', { kind: 'int', value: job.mode });
          quad.drawFullscreen(program);
          const out = input.fallback ? new Uint8Array(width * height * 4) : new Float32Array(width * height * 4);
          gl.readPixels(0, 0, width, height, gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT, out);
          if (gl.getError() !== gl.NO_ERROR) throw new Error('Native shader GL error');
          return Array.from(out, v => input.fallback ? v / 255 : v);
        } finally { pool.release(target); }
      });
    } finally {
      programs.forEach(program => program.destroy());
      pool.dispose();
      quad.destroy();
      source.destroy();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }, { fallback, jobs, width: WIDTH, height: HEIGHT });
}

/** True when the pixel centre lies outside the inscribed circle in Rectangular -> Polar. */
function outsideCircle(x: number, y: number): boolean {
  const cx = ((x + 0.5) / WIDTH - 0.5) * (WIDTH / HEIGHT);
  const cy = (y + 0.5) / HEIGHT - 0.5;
  return Math.hypot(cx, cy) * 2 > 1;
}

describe('Polar Coordinates leaves the frame outside the circle transparent', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  }, 60_000);
  afterAll(async () => { await host?.close(); });

  for (const fallback of [false, true]) {
    it(`Rectangular -> Polar in ${fallback ? 'RGBA8' : 'RGBA16F'}`, async () => {
      const page = await host.browser.newPage();
      try {
        await page.goto(host.url);
        const [fixed, before, fixedInverse, beforeInverse] = await render(page, fallback, [
          { fragment: polarFragmentShader, mode: 0 },
          { fragment: legacyPolar, mode: 0 },
          { fragment: polarFragmentShader, mode: 1 },
          { fragment: legacyPolar, mode: 1 },
        ]);
        let inside = 0;
        let cleared = 0;
        let smearedBefore = 0;
        for (let y = 0; y < HEIGHT; y++) {
          for (let x = 0; x < WIDTH; x++) {
            const i = (y * WIDTH + x) * 4;
            const out = fixed.slice(i, i + 4);
            if (outsideCircle(x, y)) {
              expect(out, `pixel ${x},${y} outside the circle`).toEqual([0, 0, 0, 0]);
              cleared++;
              if (before[i + 3] > 0) smearedBefore++;
            } else {
              expect(out, `pixel ${x},${y} inside the circle`).toEqual(before.slice(i, i + 4));
              inside++;
            }
          }
        }
        // The fixture must reach both regions, and the pre-fix shader must smear there.
        expect(inside).toBeGreaterThan(500);
        expect(cleared).toBeGreaterThan(1000);
        expect(smearedBefore).toBe(cleared);
        // Polar -> Rectangular is untouched.
        expect(fixedInverse).toEqual(beforeInverse);
      } finally { await page.close(); }
    }, 120_000);
  }
});
