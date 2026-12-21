import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

import { lensCorrectionFragmentShader } from './distort';

/**
 * Red/Blue Fringe on real WebGL2. Before the fix the shifted red and blue taps were taken as is, so
 * where a tap left the frame (or landed on a cut-out's transparent field) that channel dropped to 0
 * or to hidden RGB while alpha stayed opaque: cyan and yellow rims along photo borders and cut-out
 * edges. A shifted channel now moves only as far as its own tap's coverage, as Chromatic Aberration
 * does. The pre-fix `main()` is embedded as a GPU oracle for the pixels the bug never touched.
 */
const LEGACY_LENS_MAIN = `void main() {
  if (uIdentity == 1) { outColor = texture(uSource, vUv); return; }
  vec2 dest = vUv * uResolution;
  float norm = 4.0 / (uResolution.x * uResolution.x + uResolution.y * uResolution.y);
  vec2 centre = vec2(uResolution.x * (100.0 + uXShift) / 200.0, uResolution.y * (100.0 + uYShift) / 200.0);
  float multQd = uEdge / 200.0;
  float rescale = pow(2.0, -uZoom / 100.0);
  float brightenFactor = -uBrighten / 10.0;
  vec4 green = lensCorrectionSample(dest, centre, norm, uMain / 200.0, multQd, rescale, brightenFactor);
  if (uCaRed == 0.0 && uCaBlue == 0.0) { outColor = green; return; }
  vec4 red = lensCorrectionSample(dest, centre, norm, (uMain + uCaRed) / 200.0, multQd, rescale, brightenFactor);
  vec4 blue = lensCorrectionSample(dest, centre, norm, (uMain + uCaBlue) / 200.0, multQd, rescale, brightenFactor);
  outColor = vec4(red.r, green.g, blue.b, green.a);
}`;

const legacyLens = lensCorrectionFragmentShader.slice(0, lensCorrectionFragmentShader.indexOf('void main()')) + LEGACY_LENS_MAIN;

const GL_SIZE = 64;
type Fixture = 'white' | 'textured' | 'cutout';
type LensJob = { fragment: string; caRed: number; caBlue: number; main: number };

async function renderLens(page: Page, fallback: boolean, fixture: Fixture, jobs: LensJob[]): Promise<{ source: number[]; outputs: number[][] }> {
  return page.evaluate(async input => {
    const [{ Program }, { Texture }, { FboPool }, { FullscreenQuad }, common] = await Promise.all([
      (0, eval)('import("/src/engine/gl/program.ts")') as Promise<typeof import('@/engine/gl/program')>,
      (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
      (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
      (0, eval)('import("/src/engine/shaders/common.ts")') as Promise<typeof import('@/engine/shaders/common')>,
    ]);
    const size = input.size;
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
    if (!gl || (!input.fallback && !gl.getExtension('EXT_color_buffer_float'))) throw new Error('Required WebGL2 storage unavailable');
    gl.disable(gl.BLEND);
    gl.disable(gl.DITHER);
    const storage = { internalFormat: input.fallback ? gl.RGBA8 : gl.RGBA16F, format: gl.RGBA,
      type: input.fallback ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT };
    const pool = new FboPool(gl, storage);
    const quad = new FullscreenQuad(gl);
    const pixels = Array.from({ length: size * size * 4 }, (_, index) => {
      const p = Math.floor(index / 4);
      const x = p % size;
      const y = Math.floor(p / size);
      const c = index % 4;
      if (input.fixture === 'white') return 1;
      if (input.fixture === 'textured') return c === 3 ? 1 : [((x * 7) % 16) / 15, ((y * 5) % 16) / 15, ((x + y) % 8) / 7][c];
      // A flat opaque square inside a transparent field whose hidden RGB is pure blue.
      return x >= 3 && x <= 60 && y >= 3 && y <= 60 ? [0.6, 0.5, 0.4, 1][c] : [0, 0, 1, 0][c];
    });
    const source = new Texture(gl, { width: size, height: size, ...storage });
    source.uploadPixels(
      input.fallback ? Uint8Array.from(pixels, v => Math.round(v * 255)) : Float32Array.from(pixels),
      gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT);
    const programs: InstanceType<typeof Program>[] = [];
    try {
      const outputs = input.jobs.map(job => {
        const target = pool.acquire(size, size);
        try {
          const program = new Program(gl, common.fullscreenVertexShader, job.fragment);
          programs.push(program);
          target.bind();
          program.use();
          source.bind(0);
          program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
          program.setUniform('uResolution', [size, size]);
          program.setUniform('uTexel', [1 / size, 1 / size]);
          for (const [name, value] of [['uMain', job.main], ['uEdge', 0], ['uZoom', 0], ['uXShift', 0], ['uYShift', 0],
            ['uBrighten', 0], ['uCaRed', job.caRed], ['uCaBlue', job.caBlue]] as const) program.setUniform(name, value);
          program.setUniform('uIdentity', { kind: 'int', value: 0 });
          quad.drawFullscreen(program);
          const out = input.fallback ? new Uint8Array(size * size * 4) : new Float32Array(size * size * 4);
          gl.readPixels(0, 0, size, size, gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT, out);
          if (gl.getError() !== gl.NO_ERROR) throw new Error('Native shader GL error');
          return Array.from(out, v => input.fallback ? v / 255 : v);
        } finally { pool.release(target); }
      });
      return { source: pixels.map(v => input.fallback ? Math.round(v * 255) / 255 : v), outputs };
    } finally {
      programs.forEach(program => program.destroy());
      pool.dispose();
      quad.destroy();
      source.destroy();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }, { fallback, fixture, jobs, size: GL_SIZE });
}

describe('lens correction Red/Blue Fringe on real WebGL2', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  }, 60_000);
  afterAll(async () => { await host?.close(); });

  const withPage = async <T>(run: (page: Page) => Promise<T>): Promise<T> => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      return await run(page);
    } finally { await page.close(); }
  };

  for (const fallback of [false, true]) {
    const storage = fallback ? 'RGBA8' : 'RGBA16F';

    it(`paints no cyan or yellow rim along an opaque photo's border in ${storage}`, async () => {
      const { outputs: [fixed, before] } = await withPage(page => renderLens(page, fallback, 'white', [
        { fragment: lensCorrectionFragmentShader, main: 0, caRed: 10, caBlue: -10 },
        { fragment: legacyLens, main: 0, caRed: 10, caBlue: -10 },
      ]));
      let opaque = 0;
      let rimBefore = 0;
      for (let p = 0; p < GL_SIZE * GL_SIZE; p++) {
        const i = p * 4;
        if (fixed[i + 3] !== 1) continue;
        opaque++;
        expect(fixed.slice(i, i + 3), `pixel ${p}`).toEqual([1, 1, 1]);
        if (before[i] < 1 || before[i + 2] < 1) rimBefore++;
      }
      expect(opaque).toBe(GL_SIZE * GL_SIZE);
      // The pre-fix shader must draw the rim on this fixture, or the guard proves nothing.
      expect(rimBefore).toBeGreaterThanOrEqual(8);
    }, 120_000);

    it(`keeps a cut-out's colour and hidden RGB in ${storage}`, async () => {
      const { outputs: [fixed, greenOnly, before] } = await withPage(page => renderLens(page, fallback, 'cutout', [
        { fragment: lensCorrectionFragmentShader, main: 0, caRed: 10, caBlue: 10 },
        { fragment: lensCorrectionFragmentShader, main: 0, caRed: 0, caBlue: 0 },
        { fragment: legacyLens, main: 0, caRed: 10, caBlue: 10 },
      ]));
      const tolerance = fallback ? 1 / 255 : 1e-3;
      let visible = 0;
      let hidden = 0;
      let leakedBefore = 0;
      for (let p = 0; p < GL_SIZE * GL_SIZE; p++) {
        const i = p * 4;
        // The matte and green are the unshifted evaluation's, fringe or not.
        expect(fixed[i + 1]).toBe(greenOnly[i + 1]);
        expect(fixed[i + 3]).toBe(greenOnly[i + 3]);
        if (greenOnly[i + 3] <= 0) {
          // Transparent pixels keep exactly what the unshifted evaluation gives, hidden RGB included.
          expect(fixed.slice(i, i + 4), `transparent pixel ${p}`).toEqual(greenOnly.slice(i, i + 4));
          hidden++;
          if (before.slice(i, i + 3).some((v, c) => v !== greenOnly[i + c])) leakedBefore++;
          continue;
        }
        visible++;
        expect(Math.abs(fixed[i] - 0.6), `red at pixel ${p}: ${fixed[i]}`).toBeLessThanOrEqual(tolerance);
        expect(Math.abs(fixed[i + 2] - 0.4), `blue at pixel ${p}: ${fixed[i + 2]}`).toBeLessThanOrEqual(tolerance);
        if (Math.abs(before[i] - 0.6) > tolerance || Math.abs(before[i + 2] - 0.4) > tolerance) leakedBefore++;
      }
      expect(visible).toBeGreaterThanOrEqual(58 * 58);
      expect(hidden).toBeGreaterThanOrEqual(GL_SIZE * GL_SIZE - 60 * 60);
      expect(leakedBefore).toBeGreaterThanOrEqual(8);
    }, 120_000);

    it(`leaves every pixel whose shifted taps stay inside the photo bit-identical in ${storage}`, async () => {
      const { outputs: [fixed, before] } = await withPage(page => renderLens(page, fallback, 'textured', [
        { fragment: lensCorrectionFragmentShader, main: 30, caRed: 6, caBlue: -4 },
        { fragment: legacyLens, main: 30, caRed: 6, caBlue: -4 },
      ]));
      let identical = 0;
      let changed = 0;
      for (let p = 0; p < GL_SIZE * GL_SIZE; p++) {
        const i = p * 4;
        if (fixed.slice(i, i + 4).every((v, c) => v === before[i + c])) { identical++; continue; }
        // Only the pre-fix rim may change: a channel the old shader dropped to 0 under opaque alpha.
        changed++;
        expect(before[i] === 0 || before[i + 2] === 0, `pixel ${p} changed but had no rim`).toBe(true);
        expect(fixed[i + 1]).toBe(before[i + 1]);
        expect(fixed[i + 3]).toBe(before[i + 3]);
      }
      expect(identical).toBeGreaterThan(GL_SIZE * GL_SIZE * 0.6);
      expect(identical + changed).toBe(GL_SIZE * GL_SIZE);
    }, 120_000);
  }
});
