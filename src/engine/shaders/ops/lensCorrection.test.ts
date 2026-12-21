import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

import { lensCorrectionFragmentShader } from './distort';

/**
 * GLSL is invisible to tsc and to `vite build` — a shader only fails when it links in a
 * real browser, and a *wrong* shader never fails at all. This suite is the substitute
 * gate that a headless machine can run: a CPU mirror of the remap polynomial in
 * GIMP_ALGORITHMS.md §7.1/§7.2 evaluated against hand-checkable fixture coordinates,
 * plus source pins that make the GLSL and the mirror diverge loudly instead of quietly.
 *
 * It does NOT prove the shader compiles or that sampling/blending behave — those still
 * need an in-browser pass.
 */

interface LensCorrectionParams {
  main: number;
  edge: number;
  zoom: number;
  xShift: number;
  yShift: number;
  brighten: number;
  caRed: number;
  caBlue: number;
}

const NEUTRAL: LensCorrectionParams = {
  main: 0,
  edge: 0,
  zoom: 0,
  xShift: 0,
  yShift: 0,
  brighten: 0,
  caRed: 0,
  caBlue: 0,
};

interface LensCorrectionConstants {
  norm: number;
  centreX: number;
  centreY: number;
  multSqGreen: number;
  multSqRed: number;
  multSqBlue: number;
  multQd: number;
  rescale: number;
  brightenFactor: number;
}

/** GIMP_ALGORITHMS.md §7.1 "Derived constants" + §7.2 per-channel r² terms. */
function lensCorrectionConstants(
  width: number,
  height: number,
  params: LensCorrectionParams,
): LensCorrectionConstants {
  return {
    norm: 4 / (width * width + height * height),
    centreX: (width * (100 + params.xShift)) / 200,
    centreY: (height * (100 + params.yShift)) / 200,
    multSqGreen: params.main / 200,
    multSqRed: (params.main + params.caRed) / 200,
    multSqBlue: (params.main + params.caBlue) / 200,
    multQd: params.edge / 200,
    rescale: 2 ** (-params.zoom / 100),
    brightenFactor: -params.brighten / 10,
  };
}

interface RemapResult {
  srcX: number;
  srcY: number;
  mag: number;
  /** Linear-light RGB multiplier, i.e. the perceptual factor raised to the sRGB exponent. */
  brighten: number;
}

/** GIMP_ALGORITHMS.md §7.1 "Backward remap" — destination pixel centre → source pixel. */
function remap(
  destX: number,
  destY: number,
  constants: LensCorrectionConstants,
  multSq: number,
): RemapResult {
  const offX = destX - constants.centreX;
  const offY = destY - constants.centreY;
  const r2 = (offX * offX + offY * offY) * constants.norm;
  const mag = r2 * multSq + r2 * r2 * constants.multQd;
  const rm = constants.rescale * (1 + mag);

  return {
    srcX: constants.centreX + rm * offX,
    srcY: constants.centreY + rm * offY,
    mag,
    brighten: Math.max(0, 1 + mag * constants.brightenFactor) ** 2.4,
  };
}

// 800×600 makes every fixture exact by hand: the half-diagonal is 500 px and
// norm = 4 / (800² + 600²) = 4e-6, so an offset of 500 px lands on r² = 1 exactly.
const WIDTH = 800;
const HEIGHT = 600;

describe('lens correction remap (CPU mirror of GIMP_ALGORITHMS.md §7.1)', () => {
  it('normalizes r² to exactly 1 at half the frame diagonal', () => {
    const constants = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, main: 200 });
    // main = 200 ⇒ mult_sq = 1, so mag reads back r² directly.
    expect(remap(800, 600, constants, constants.multSqGreen).mag).toBeCloseTo(1, 12);
    expect(remap(0, 0, constants, constants.multSqGreen).mag).toBeCloseTo(1, 12);
    expect(remap(400, 300, constants, constants.multSqGreen).mag).toBe(0);
  });

  it('is an exact identity at the neutral defaults', () => {
    const constants = lensCorrectionConstants(WIDTH, HEIGHT, NEUTRAL);
    for (const [x, y] of [[0, 0], [400, 300], [800, 600], [123.5, 456.5]] as const) {
      const result = remap(x, y, constants, constants.multSqGreen);
      expect(result.srcX).toBe(x);
      expect(result.srcY).toBe(y);
      expect(result.mag).toBe(0);
      expect(result.brighten).toBe(1);
    }
  });

  it('pins the quadratic term against a hand-computed fixture', () => {
    // main = 50 ⇒ mult_sq = 0.25; at r² = 1 that is mag = 0.25, rm = 1.25.
    const constants = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, main: 50 });
    const result = remap(800, 600, constants, constants.multSqGreen);
    expect(result.mag).toBeCloseTo(0.25, 12);
    expect(result.srcX).toBeCloseTo(900, 9);
    expect(result.srcY).toBeCloseTo(675, 9);
  });

  it('pins the quartic edge term against a hand-computed fixture', () => {
    // off = (300, 0) ⇒ r² = 0.36. main 50 ⇒ 0.36 × 0.25 = 0.09;
    // edge 100 ⇒ 0.36² × 0.5 = 0.0648; mag = 0.1548, rm = 1.1548.
    const constants = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, main: 50, edge: 100 });
    const result = remap(700, 300, constants, constants.multSqGreen);
    expect(result.mag).toBeCloseTo(0.1548, 12);
    expect(result.srcX).toBeCloseTo(746.44, 9);
    expect(result.srcY).toBeCloseTo(300, 12);
  });

  it('samples outward for positive main and inward for negative main', () => {
    // Backward map: reading the source at a LARGER radius pulls content inward, which is a
    // pincushion effect on the output and therefore the barrel CORRECTION. The direction
    // inverts twice, so it is worth pinning rather than reasoning about at each edit.
    const dest = [700, 450] as const;
    const outward = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, main: 40 });
    const inward = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, main: -40 });
    const radius = (result: RemapResult): number => Math.hypot(result.srcX - 400, result.srcY - 300);

    expect(radius(remap(dest[0], dest[1], outward, outward.multSqGreen))).toBeGreaterThan(Math.hypot(300, 150));
    expect(radius(remap(dest[0], dest[1], inward, inward.multSqGreen))).toBeLessThan(Math.hypot(300, 150));
  });

  it('rescales by 2^(-zoom/100) about the optical centre', () => {
    const constants = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, zoom: 100 });
    expect(constants.rescale).toBeCloseTo(0.5, 12);
    const result = remap(800, 600, constants, constants.multSqGreen);
    // Sampling closer to the centre magnifies the image, which is how a correction's
    // transparent corners get cropped away.
    expect(result.srcX).toBeCloseTo(600, 9);
    expect(result.srcY).toBeCloseTo(450, 9);
    expect(lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, zoom: -100 }).rescale).toBeCloseTo(2, 12);
  });

  it('moves the optical centre across the full x/y shift range', () => {
    expect(lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, xShift: 100 }).centreX).toBe(WIDTH);
    expect(lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, xShift: -100 }).centreX).toBe(0);
    expect(lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, yShift: 100 }).centreY).toBe(HEIGHT);
    expect(lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, yShift: -100 }).centreY).toBe(0);
    // A shifted centre is a fixed point of the remap.
    const shifted = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, main: 60, xShift: 50, yShift: -50 });
    const result = remap(shifted.centreX, shifted.centreY, shifted, shifted.multSqGreen);
    expect(result.srcX).toBe(shifted.centreX);
    expect(result.srcY).toBe(shifted.centreY);
  });

  it('brightens by (1 + mag · brighten_factor)^2.4 in linear light', () => {
    // brighten = -10 ⇒ brighten_factor = +1, so b = 1 + mag; at r² = 1 with main = 50,
    // mag = 0.25 and the linear-light multiplier is 1.25^2.4.
    const lift = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, main: 50, brighten: -10 });
    expect(lift.brightenFactor).toBeCloseTo(1, 12);
    expect(remap(800, 600, lift, lift.multSqGreen).brighten).toBeCloseTo(1.25 ** 2.4, 9);

    // The centre is never touched by the vignette term, whatever brighten says.
    expect(remap(400, 300, lift, lift.multSqGreen).brighten).toBe(1);

    // Positive brighten darkens the corners, and the factor is floored at zero so the
    // GLSL `pow` can never see a negative base.
    const crush = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, main: 200, brighten: 100 });
    expect(crush.brightenFactor).toBeCloseTo(-10, 12);
    expect(remap(800, 600, crush, crush.multSqGreen).brighten).toBe(0);
  });

  it('gives red and blue their own r² term and leaves green as the reference', () => {
    const params = { ...NEUTRAL, main: 50, caRed: 10, caBlue: -10 };
    const constants = lensCorrectionConstants(WIDTH, HEIGHT, params);
    expect(constants.multSqRed).toBeCloseTo(0.3, 12);
    expect(constants.multSqGreen).toBeCloseTo(0.25, 12);
    expect(constants.multSqBlue).toBeCloseTo(0.2, 12);

    const red = remap(800, 600, constants, constants.multSqRed);
    const green = remap(800, 600, constants, constants.multSqGreen);
    const blue = remap(800, 600, constants, constants.multSqBlue);
    expect(red.srcX).toBeCloseTo(920, 9);
    expect(green.srcX).toBeCloseTo(900, 9);
    expect(blue.srcX).toBeCloseTo(880, 9);
    // Every channel stays on the same ray through the optical centre — a pure
    // differential radial scale, which is the shape of lateral CA.
    for (const result of [red, green, blue]) {
      expect((result.srcX - 400) / (result.srcY - 300)).toBeCloseTo(400 / 300, 9);
    }
  });

  it('collapses to a single evaluation when both CA terms are zero', () => {
    const constants = lensCorrectionConstants(WIDTH, HEIGHT, { ...NEUTRAL, main: 37.5, edge: -12.25, zoom: 8 });
    expect(constants.multSqRed).toBe(constants.multSqGreen);
    expect(constants.multSqBlue).toBe(constants.multSqGreen);
  });
});

describe('lens correction shader source', () => {
  const source = lensCorrectionFragmentShader;

  it('implements the exact expressions the CPU mirror above evaluates', () => {
    // These are the load-bearing lines. If the shader is edited so one of them changes,
    // this test fails rather than the mirror silently ceasing to describe the GPU.
    for (const expression of [
      'float norm = 4.0 / (uResolution.x * uResolution.x + uResolution.y * uResolution.y);',
      'vec2 centre = vec2(uResolution.x * (100.0 + uXShift) / 200.0, uResolution.y * (100.0 + uYShift) / 200.0);',
      'float multQd = uEdge / 200.0;',
      'float rescale = pow(2.0, -uZoom / 100.0);',
      'float brightenFactor = -uBrighten / 10.0;',
      'float r2 = dot(off, off) * norm;',
      'float mag = r2 * multSq + r2 * r2 * multQd;',
      'vec2 src = centre + (rescale * (1.0 + mag)) * off;',
      'float b = max(0.0, 1.0 + mag * brightenFactor);',
      'texel.rgb *= pow(b, 2.4);',
      'uMain / 200.0',
      '(uMain + uCaRed) / 200.0',
      '(uMain + uCaBlue) / 200.0',
      'if (green.a <= 0.000001) { outColor = green; return; }',
      'float r = red.a >= 1.0 ? red.r : mix(green.r, red.r, red.a);',
      'float b = blue.a >= 1.0 ? blue.b : mix(green.b, blue.b, blue.a);',
      'outColor = vec4(r, green.g, b, green.a);',
    ]) {
      expect(source, 'missing pinned expression: ' + expression).toContain(expression);
    }
  });

  it('keeps the Distort family transparent-black edge policy', () => {
    expect(source).toContain('if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { return vec4(0.0); }');
  });

  it('short-circuits to a byte-stable identity when nothing is set', () => {
    expect(source).toContain('if (uIdentity == 1) { outColor = texture(uSource, vUv); return; }');
  });

  it('declares exactly the uniforms the executor sets, and no GLSL reserved word', () => {
    const declared = [...source.matchAll(/^uniform\s+\w+\s+(\w+);$/gm)].map((match) => match[1]).sort();
    expect(declared).toEqual([
      'uBrighten',
      'uCaBlue',
      'uCaRed',
      'uEdge',
      'uIdentity',
      'uMain',
      'uResolution',
      'uSource',
      'uTexel',
      'uXShift',
      'uYShift',
      'uZoom',
    ]);

    // GLSL ES 3.00 reserved words that read as innocuous identifiers in TypeScript and
    // therefore pass every compile gate in this repo before failing to link in a browser.
    for (const reserved of ['sample', 'filter', 'input', 'output', 'resource', 'patch', 'subroutine']) {
      expect(source, 'reserved word used as an identifier: ' + reserved)
        .not.toMatch(new RegExp('\\b' + reserved + '\\b(?!\\w)\\s*[;,)=]'));
    }
  });
});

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
