import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

/**
 * Premultiplied-resampling guard for `bilinearGLSL` (`shaders/ops/shared.ts`), the single
 * bilinear sampler behind every Distort-family op and Noise > Spread.
 *
 * Bilinear resampling combines four texels whose alpha differs along any transparent edge.
 * Interpolating straight-alpha RGBA lets a fully transparent texel's hidden RGB become visible
 * colour; GIMP resamples/composites in premultiplied linear (GIMP_ALGORITHMS.md § Global
 * conventions, "Premultiplication").
 *
 * The oracle is exact rather than component-wise, and it is derived from each pixel's own
 * measured alpha so it cannot drift with the op's geometry. With a source built only from
 * opaque pure-red texels (a = 1) and transparent pure-blue texels (a = 0), an output pixel whose
 * alpha came back `a` had exactly `a` of its bilinear weight on red taps and `1 - a` on blue:
 *   premultiplied (correct): [1, 0, 0, a]      — colour is the coverage-weighted average
 *   straight      (defect):  [a, 0, 1 - a, a]  — the hidden blue leaks in at weight 1 - a
 * Alpha itself is identical under both forms, which is what makes it a legitimate free parameter.
 *
 * The "wrong" answer is not assumed: the pre-fix helper text is compiled here as a second GPU
 * program by substituting it into the same shipped shader source, so every case is checked
 * against a real straight-alpha render and `discriminates()` fails the test outright if the two
 * forms are not separable.
 */

/** The helper exactly as it stood before the premultiplied fix — the counterexample oracle. */
const straightAlphaBilinearGLSL = `
vec4 sampleBilinear(sampler2D tex, vec2 uv, vec2 texel) {
  vec2 coord = uv / texel - 0.5;
  vec2 f = fract(coord);
  vec2 base = (floor(coord) + 0.5) * texel;
  vec4 a = mix(texture(tex, base), texture(tex, base + vec2(texel.x, 0.0)), f.x);
  vec4 b = mix(texture(tex, base + vec2(0.0, texel.y)), texture(tex, base + texel), f.x);
  return mix(a, b, f.y);
}`;

type Scenario = 'transparent-edge' | 'opaque-identity' | 'identity-endpoint';

/** `sampleBilinear(` call sites registered in `programs` below; pinned to the shipped sources by the first test. */
const REGISTERED_SAMPLE_BILINEAR_SITES = 15;

async function runFixture(page: Page, fallback: boolean, scenario: Scenario) {
  return page.evaluate(async input => {
    let checkedChannels = 0;
    let discriminatingChannels = 0;
    const assert = (condition: boolean, reason: string) => { if (!condition) throw new Error(reason); };
    const tolerance = (value: number, passes: number) => {
      const step = input.fallback ? 1 / 255 : 2 ** Math.max(-24, Math.floor(Math.log2(Math.abs(value) || 2 ** -24)) - 10);
      return passes * (step + 8 * 2 ** -24);
    };
    const check = (actual: readonly number[], expected: readonly number[], label: string, passes = 1) => {
      assert(actual.length === expected.length, `${label}: dimensions`);
      expected.forEach((value, index) => {
        const bound = tolerance(value, passes);
        assert(Number.isFinite(actual[index]) && Math.abs(actual[index] - value) <= bound,
          `${label}: channel ${index}: ${actual[index]} != ${value} (bound ${bound})`);
        checkedChannels++;
      });
    };
    /** The fixture is only a guard if the straight-alpha render is outside the accepted band. */
    const discriminates = (expected: readonly number[], wrong: readonly number[], label: string, passes = 1) => {
      const separated = expected.filter((value, index) => Math.abs(wrong[index] - value) > 4 * tolerance(value, passes) + 0.01);
      assert(separated.length > 0, `${label}: straight-alpha result is indistinguishable — fixture proves nothing`);
      discriminatingChannels += separated.length;
    };

    const [{ Program }, { Texture }, { FboPool }, { FullscreenQuad }, common, shared, distort, noise, blur] = await Promise.all([
      (0, eval)('import("/src/engine/gl/program.ts")') as Promise<typeof import('@/engine/gl/program')>,
      (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
      (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
      (0, eval)('import("/src/engine/shaders/common.ts")') as Promise<typeof import('@/engine/shaders/common')>,
      (0, eval)('import("/src/engine/shaders/ops/shared.ts")') as Promise<typeof import('./shared')>,
      (0, eval)('import("/src/engine/shaders/ops/distort.ts")') as Promise<typeof import('./distort')>,
      (0, eval)('import("/src/engine/shaders/ops/noise.ts")') as Promise<typeof import('./noise')>,
      (0, eval)('import("/src/engine/shaders/ops/blur.ts")') as Promise<typeof import('./blur')>,
    ]);
    type Uniform = import('@/engine/gl/program').UniformValue;

    // Every shipped program that injects the helper. `oracle` marks the ones whose fragment
    // shader is exactly `outColor = sampleBilinear(...)` at the chosen params, so the
    // alpha-derived oracle above applies verbatim.
    const brightenOff = { uBrighten: 0, uCaRed: 0, uCaBlue: 0 };
    const motion = { uDelta: [1.3 / 32, 0.7 / 32], uTaps: { kind: 'int', value: 5 }, uSmooth: { kind: 'int', value: 1 } } as const;
    const programs: Array<{ name: string; source: string; uniforms: Record<string, Uniform>; oracle: boolean; sites: number }> = [
      { name: 'twirl', source: distort.twirlFragmentShader, uniforms: { uAngle: 47, uRadius: 1.7 }, oracle: true, sites: 1 },
      { name: 'ripple', source: distort.rippleFragmentShader, uniforms: { uAmplitude: 3.7, uWavelength: 9, uOrient: { kind: 'int', value: 0 } }, oracle: true, sites: 1 },
      { name: 'waves', source: distort.wavesFragmentShader, uniforms: { uAmplitude: 3.7, uWavelength: 9, uPhase: 0.25, uCenter: [0.5, 0.5] }, oracle: true, sites: 1 },
      { name: 'pinch', source: distort.pinchFragmentShader, uniforms: { uAmount: 0.6, uRadius: 1.7 }, oracle: true, sites: 1 },
      { name: 'lens-distortion', source: distort.lensDistortionFragmentShader, uniforms: { uMain: 0.35, uEdge: 0.1, uZoom: 0.05 }, oracle: true, sites: 1 },
      // Zero brighten/CA collapses §7.2 to the single green evaluation, so the remap's result
      // reaches outColor untouched and the oracle applies. uIdentity must be 0 or nothing resamples,
      // and the remap has to be far from identity: a gentle correction lands almost on the source
      // grid, so every tap pair shares its alpha and the fixture stops covering the mixed case.
      { name: 'lens-correction', source: distort.lensCorrectionFragmentShader, uniforms: { uMain: 40, uEdge: 20, uZoom: 25, uXShift: 5, uYShift: -4, ...brightenOff, uIdentity: { kind: 'int', value: 0 } }, oracle: true, sites: 1 },
      { name: 'polar-coords', source: distort.polarFragmentShader, uniforms: { uMode: { kind: 'int', value: 0 } }, oracle: true, sites: 1 },
      // Chromatic aberration recombines R, G/A and B from three separate remaps, so no single
      // alpha-consistent oracle exists for it; it is held to opaque byte-identity plus proof
      // that its three call sites reach the changed helper at all.
      { name: 'chromatic-aberration', source: distort.chromaticAberrationFragmentShader, uniforms: { uAmount: 0.6, uMode: { kind: 'int', value: 0 }, uAngle: 0 }, oracle: false, sites: 3 },
      { name: 'kaleidoscope', source: distort.kaleidoscopeFragmentShader, uniforms: { uSegments: 6, uAngle: 13 }, oracle: true, sites: 1 },
      { name: 'spread', source: noise.spreadFragmentShader, uniforms: { uAmountX: 2.5, uAmountY: 2.5, uSeed: 3 }, oracle: true, sites: 1 },
      // Motion Blur with `smoothTaps: 1` averages several remaps, so no single-remap oracle; held to opaque
      // byte-identity with the straight helper and to reaching it at all. The strided pass is checked on its border path.
      { name: 'motion-blur', source: blur.motionBlurFragmentShader, uniforms: { ...motion, uPhase: 0, uPremultiplyInput: { kind: 'int', value: 1 }, uUnpremultiplyOutput: { kind: 'int', value: 1 } }, oracle: false, sites: 1 },
      { name: 'motion-blur-strided', source: blur.motionBlurStridedFragmentShader, uniforms: { ...motion, uBorderMargin: [0.5, 0.5], uSubHalf: { kind: 'int', value: 1 }, uBlockCount: { kind: 'int', value: 1 } }, oracle: false, sites: 1 },
      // Radial Blur's first `smoothTaps` pass (uSmooth 1) reads the straight source through the helper.
      { name: 'radial-blur', source: blur.radialBlurFragmentShader, uniforms: { uCenter: [0.5, 0.5], uAmount: 0.3, uMode: { kind: 'int', value: 0 }, uAspect: 1, uSmooth: { kind: 'int', value: 1 }, uTaps: { kind: 'int', value: 5 }, uLast: { kind: 'int', value: 1 } }, oracle: false, sites: 1 },
    ];
    assert(programs.reduce((total, entry) => total + entry.sites, 0) === input.sites, 'Every sampleBilinear call site must be represented');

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
    // A power of two so `vUv / uTexel` is exact: pixel centres land on (i + 0.5) with no rounding,
    // which is what makes the `identity-endpoint` scenario a statement about the shader rather
    // than about float error in the coordinate round-trip.
    const size = 32;

    const sourcePixels = Array.from({ length: size * size * 4 }, (_, index) => {
      const pixel = Math.floor(index / 4);
      const x = pixel % size;
      const y = Math.floor(pixel / size);
      const channel = index % 4;
      if (input.scenario === 'opaque-identity') {
        // Fully opaque everywhere, with neighbouring texels deliberately far apart in colour so
        // an interpolating resample cannot coincidentally reproduce the source.
        return [((x * 7) % 16) / 15, ((y * 5) % 16) / 15, ((x + y) % 8) / 7, 1][channel];
      }
      // Opaque pure red square inside a transparent pure-blue field.
      const opaque = x >= 11 && x <= 20 && y >= 11 && y <= 20;
      if (opaque) return channel === 0 || channel === 3 ? 1 : 0;
      return channel === 2 ? 1 : 0;
    });
    const source = new Texture(gl, { width: size, height: size, internalFormat: formats.internalFormat,
      format: gl.RGBA, type: formats.type });
    source.uploadPixels(
      input.fallback ? Uint8Array.from(sourcePixels, channel => Math.round(channel * 255)) : Float32Array.from(sourcePixels),
      gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT);

    const render = (fragmentSource: string, uniforms: Record<string, Uniform>) => {
      const target = pool.acquire(size, size);
      try {
        const program = new Program(gl, common.fullscreenVertexShader, fragmentSource);
        compiled.push(program);
        target.bind();
        program.use();
        source.bind(0);
        const all: Record<string, Uniform> = {
          uSource: { kind: 'sampler2D', value: 0 },
          uResolution: [size, size],
          uTexel: [1 / size, 1 / size],
          ...uniforms,
        };
        Object.entries(all).forEach(([name, value]) => program.setUniform(name, value));
        quad.drawFullscreen(program);
        const pixels = input.fallback ? new Uint8Array(size * size * 4) : new Float32Array(size * size * 4);
        gl.readPixels(0, 0, size, size, gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT, pixels);
        assert(gl.getError() === gl.NO_ERROR, 'Native shader GL error');
        return Array.from(pixels, value => input.fallback ? value / 255 : value);
      } finally { pool.release(target); }
    };

    try {
      let fractionalPixels = 0;
      let identicalChannels = 0;
      if (input.scenario === 'identity-endpoint') {
        // Spread at amount 0 maps every destination to its own texel centre, so `f` is exactly
        // zero and no interpolation is called for. The tap must come back verbatim — including
        // the hidden blue under the transparent field, which un-premultiplying would erase.
        const spread = programs.find(entry => entry.name === 'spread');
        if (!spread) throw new Error('Spread program missing');
        const still = { uAmountX: 0, uAmountY: 0, uSeed: 3 };
        const fixed = render(spread.source, still);
        const legacy = render(spread.source.split(shared.bilinearGLSL).join(input.straightAlpha), still);
        for (let index = 0; index < fixed.length; index++) {
          assert(fixed[index] === sourcePixels[index],
            `Identity resample altered channel ${index}: ${fixed[index]} != ${sourcePixels[index]}`);
          // The endpoint is a preserved property, not a new one: straight alpha agreed here.
          assert(legacy[index] === sourcePixels[index],
            `Identity resample oracle disagrees at channel ${index}`);
          identicalChannels++;
        }
        const hiddenBlue = sourcePixels.filter((value, index) => index % 4 === 2 && value === 1
          && sourcePixels[index + 1] === 0 && fixed[index] === 1).length;
        assert(hiddenBlue >= 100, `Fixture must carry hidden RGB under transparent texels (${hiddenBlue})`);
        assert(gl.getError() === gl.NO_ERROR, 'Final native GL error');
        return { checkedChannels, discriminatingChannels, identicalChannels, fractionalPixels,
          storage: input.fallback ? 'RGBA8' : 'RGBA16F' };
      }
      for (const entry of programs) {
        // Substituting the helper proves the shipped shader really injects it: if the exported
        // text ever stops appearing verbatim, the split below fails loudly instead of silently
        // comparing a program against itself.
        const parts = entry.source.split(shared.bilinearGLSL);
        assert(parts.length === 2, `${entry.name}: shipped shader does not inject bilinearGLSL verbatim`);
        const legacySource = parts.join(input.straightAlpha);
        const fixed = render(entry.source, entry.uniforms);
        const legacy = render(legacySource, entry.uniforms);

        if (input.scenario === 'opaque-identity') {
          // Hard requirement: opaque documents must not shift by one LSB.
          let resampled = 0;
          for (let index = 0; index < fixed.length; index++) {
            assert(fixed[index] === legacy[index],
              `${entry.name}: opaque input changed at channel ${index}: ${fixed[index]} != ${legacy[index]}`);
            identicalChannels++;
            if (fixed[index] !== sourcePixels[index]) resampled++;
          }
          // Byte-identity would be vacuous if the op returned its input unresampled.
          assert(resampled >= 100, `${entry.name}: opaque fixture did not exercise interpolation (${resampled} channels moved)`);
          continue;
        }

        let differing = 0;
        let fractional = 0;
        for (let pixel = 0; pixel < size * size; pixel++) {
          const index = pixel * 4;
          const actual = fixed.slice(index, index + 4);
          const wrong = legacy.slice(index, index + 4);
          if (actual.some((value, channel) => value !== wrong[channel])) differing++;
          if (!entry.oracle) continue;
          const alpha = actual[3];
          if (alpha < 0.1 || alpha > 0.9) continue;
          assert(Math.abs(alpha - wrong[3]) <= tolerance(alpha, 1),
            `${entry.name} pixel ${pixel}: alpha must not depend on the interpolation form`);
          fractional++;
          const expected = [1, 0, 0, alpha];
          // Both renders are real; the straight-alpha one must be separable from the correct one.
          discriminates(expected, wrong, `${entry.name} pixel ${pixel}`);
          check(actual, expected, `${entry.name} pixel ${pixel}`);
        }
        // Every call site must actually route through the helper that changed.
        assert(differing > 0, `${entry.name}: fixed and straight-alpha renders agree everywhere — the call site never reaches sampleBilinear`);
        if (entry.oracle) {
          assert(fractional >= 4, `${entry.name}: fixture produced ${fractional} partially covered pixels, too few to guard`);
          fractionalPixels += fractional;
        }
      }
      assert(gl.getError() === gl.NO_ERROR, 'Final native GL error');
      return { checkedChannels, discriminatingChannels, identicalChannels, fractionalPixels,
        storage: input.fallback ? 'RGBA8' : 'RGBA16F' };
    } finally {
      compiled.forEach(program => program.destroy());
      pool.dispose();
      quad.destroy();
      source.destroy();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }, { fallback, scenario, straightAlpha: straightAlphaBilinearGLSL, sites: REGISTERED_SAMPLE_BILINEAR_SITES });
}

describe('sampleBilinear call sites', () => {
  it('are all registered in the parity fixture', async () => {
    const [{ bilinearGLSL }, ...modules] = await Promise.all([import('./shared'), import('./blur'), import('./distort'), import('./noise')]);
    const sites = modules.flatMap(module => Object.values(module)).filter((value): value is string => typeof value === 'string')
      .reduce((total, source) => total + (source.split(bilinearGLSL).join('').match(/sampleBilinear\(/g) ?? []).length, 0);
    expect(sites).toBe(REGISTERED_SAMPLE_BILINEAR_SITES);
  });
});

describe('Bilinear resampling interpolates premultiplied, not straight, alpha', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  }, 60_000);
  afterAll(async () => { await host?.close(); });
  for (const fallback of [false, true]) {
    for (const scenario of ['transparent-edge', 'opaque-identity', 'identity-endpoint'] as const) {
      it(`${scenario} in ${fallback ? 'RGBA8' : 'RGBA16F'}`, async () => {
        const page = await host.browser.newPage();
        try {
          await page.goto(host.url);
          const result = await runFixture(page, fallback, scenario);
          expect(result.storage).toBe(fallback ? 'RGBA8' : 'RGBA16F');
          if (scenario === 'opaque-identity') {
            expect(result.identicalChannels).toBe(13 * 32 * 32 * 4);
          } else if (scenario === 'identity-endpoint') {
            expect(result.identicalChannels).toBe(32 * 32 * 4);
          } else {
            // Observed 284 / 1136 / 568 on both storage paths; held at ~70% so a driver that
            // moves a pixel across the coverage band cannot quietly hollow the fixture out.
            expect(result.fractionalPixels).toBeGreaterThanOrEqual(200);
            expect(result.checkedChannels).toBeGreaterThanOrEqual(800);
            expect(result.discriminatingChannels).toBeGreaterThanOrEqual(400);
          }
        } finally { await page.close(); }
      }, 120_000);
    }
  }
});

/**
 * Chromatic Aberration on a cut-out. Its red and blue taps are shifted by whole pixels, so on an
 * opaque edge pixel one tap lands entirely in the transparent field and, before the fix, copied
 * that field's hidden RGB into the visible channel (blue fringe, or red dropped to black).
 * The shifted channel now blends toward the pixel's own value by the tap's alpha, and alpha-0
 * pixels pass through. The pre-fix `main` is rendered as the counterexample and opaque oracle.
 */
const preFixChromaticMain = `void main() {
  vec2 dir = (uMode == 1) ? vec2(cos(radians(uAngle)), sin(radians(uAngle))) : (vUv - 0.5) * 2.0;
  vec2 off = dir * (uAmount / uResolution);
  vec4 base = sampleBilinear(uSource, vUv, uTexel);
  float r = sampleBilinear(uSource, vUv + off, uTexel).r;
  float b = sampleBilinear(uSource, vUv - off, uTexel).b;
  outColor = vec4(r, base.g, b, base.a);
}`;

async function runChromaticCutout(page: Page, fallback: boolean, opaque: boolean) {
  return page.evaluate(async input => {
    const assert = (condition: boolean, reason: string) => { if (!condition) throw new Error(reason); };
    const [{ Program }, { Texture }, { FboPool }, { FullscreenQuad }, common, distort] = await Promise.all([
      (0, eval)('import("/src/engine/gl/program.ts")') as Promise<typeof import('@/engine/gl/program')>,
      (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
      (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
      (0, eval)('import("/src/engine/shaders/common.ts")') as Promise<typeof import('@/engine/shaders/common')>,
      (0, eval)('import("/src/engine/shaders/ops/distort.ts")') as Promise<typeof import('./distort')>,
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
    const compiled: InstanceType<typeof Program>[] = [];
    const size = 32;
    const sourcePixels = Array.from({ length: size * size * 4 }, (_, index) => {
      const p = Math.floor(index / 4);
      const x = p % size;
      const y = Math.floor(p / size);
      const c = index % 4;
      if (input.opaque) return [((x * 7) % 16) / 15, ((y * 5) % 16) / 15, ((x + y) % 8) / 7, 1][c];
      return x >= 11 && x <= 20 && y >= 11 && y <= 20 ? [1, 0, 0, 1][c] : [0, 0, 1, 0][c];
    });
    const source = new Texture(gl, { width: size, height: size, internalFormat: formats.internalFormat, format: gl.RGBA, type: formats.type });
    source.uploadPixels(
      input.fallback ? Uint8Array.from(sourcePixels, v => Math.round(v * 255)) : Float32Array.from(sourcePixels),
      gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT);
    const shipped = distort.chromaticAberrationFragmentShader;
    const mainAt = shipped.indexOf('void main()');
    assert(mainAt > 0, 'chromatic aberration main() not found');
    const preFix = shipped.slice(0, mainAt) + input.preFixMain;
    const render = (fragment: string, uniforms: Record<string, import('@/engine/gl/program').UniformValue>) => {
      const target = pool.acquire(size, size);
      try {
        const program = new Program(gl, common.fullscreenVertexShader, fragment);
        compiled.push(program);
        target.bind();
        program.use();
        source.bind(0);
        const all = { uSource: { kind: 'sampler2D' as const, value: 0 }, uResolution: [size, size] as [number, number],
          uTexel: [1 / size, 1 / size] as [number, number], ...uniforms };
        Object.entries(all).forEach(([name, value]) => program.setUniform(name, value));
        quad.drawFullscreen(program);
        const pixels = input.fallback ? new Uint8Array(size * size * 4) : new Float32Array(size * size * 4);
        gl.readPixels(0, 0, size, size, gl.RGBA, input.fallback ? gl.UNSIGNED_BYTE : gl.FLOAT, pixels);
        assert(gl.getError() === gl.NO_ERROR, 'Native shader GL error');
        return Array.from(pixels, value => input.fallback ? value / 255 : value);
      } finally { pool.release(target); }
    };
    try {
      let identical = 0;
      let opaqueEdge = 0;
      let preFixLeaks = 0;
      let passedThrough = 0;
      // A whole-pixel horizontal shift (4 px) and a fractional radial one.
      const cases: Array<Record<string, import('@/engine/gl/program').UniformValue>> = [
        { uAmount: 4, uMode: { kind: 'int', value: 1 }, uAngle: 0 },
        { uAmount: 3.3, uMode: { kind: 'int', value: 0 }, uAngle: 0 },
      ];
      for (const uniforms of cases) {
        const fixed = render(shipped, uniforms);
        const before = render(preFix, uniforms);
        if (input.opaque) {
          for (let i = 0; i < fixed.length; i++) {
            assert(fixed[i] === before[i], `opaque input changed at channel ${i}: ${fixed[i]} != ${before[i]}`);
            identical++;
          }
          continue;
        }
        for (let p = 0; p < size * size; p++) {
          const i = p * 4;
          if (sourcePixels[i + 3] === 0) {
            for (let c = 0; c < 4; c++) assert(fixed[i + c] === sourcePixels[i + c], `transparent pixel ${p} channel ${c} changed: ${fixed[i + c]}`);
            passedThrough++;
            continue;
          }
          // Every visible source pixel is pure red, so no shift can legitimately add blue or drop red.
          assert(fixed[i] === 1 && fixed[i + 2] === 0 && fixed[i + 3] === 1,
            `pixel ${p}: hidden RGB leaked into the cut-out (${fixed.slice(i, i + 4).join(', ')})`);
          opaqueEdge++;
          if (before[i]! < 0.5 || before[i + 2]! > 0.5) preFixLeaks++;
        }
      }
      return { identical, opaqueEdge, preFixLeaks, passedThrough };
    } finally {
      compiled.forEach(program => program.destroy());
      pool.dispose();
      quad.destroy();
      source.destroy();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }, { fallback, opaque, preFixMain: preFixChromaticMain });
}

describe('Chromatic Aberration ignores hidden RGB under alpha = 0', () => {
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
          const result = await runChromaticCutout(page, fallback, opaque);
          if (opaque) {
            expect(result.identical).toBe(2 * 32 * 32 * 4);
          } else {
            expect(result.opaqueEdge).toBe(2 * 100);
            expect(result.passedThrough).toBe(2 * (32 * 32 - 100));
            // The pre-fix shader must leak here, or the guard proves nothing.
            expect(result.preFixLeaks).toBeGreaterThanOrEqual(40);
          }
        } finally { await page.close(); }
      }, 120_000);
    }
  }
});

/**
 * Motion Blur and Radial Blur through the real OpExecutor. Nodes carrying `smoothTaps: 1` read every tap with
 * `sampleBilinear`; nodes without it must render exactly as before, so the pre-fix shader text is rebuilt from the
 * shipped text (pinned by hash to main at 1f1cd5b9e7), preloaded into a second executor's program cache under the
 * same keys, and compared byte for byte.
 */
const LEGACY_SHADER_SHA256: Record<string, string> = {
  'motion-blur': '481c9a622e7cccb228cd1a1a383cff2171028a720d21bac48ce9e45273d09f93',
  'motion-blur-strided': 'a170bb527962bb4690342ced4cf107eeb3ab328e3855508357b9f0620b62f5ea',
  'radial-blur': '16c0f5c38813b66df091033610439fd9e03ef129f88a7dd28d5115bbef7f8da5',
};

async function legacyBlurShaders(): Promise<Record<string, string>> {
  const [{ createHash }, blur, { bilinearGLSL }] = await Promise.all([import('node:crypto'), import('./blur'), import('./shared')]);
  const derive = (source: string, sampler: string) => source.replace(`${bilinearGLSL}\n`, '').replace(/^vec4 tap\(.*\n/m, '')
    .replace('uniform int uSmooth;\nuniform vec2 uTexel;\n', '').replaceAll('tap(', `texture(${sampler}, `);
  const legacy: Record<string, string> = {
    'motion-blur': derive(blur.motionBlurFragmentShader, 'uSource'),
    'motion-blur-strided': derive(blur.motionBlurStridedFragmentShader, 'uOriginal'),
    'radial-blur': blur.radialBlurFragmentShader.replace(`${bilinearGLSL}\n`, '')
      .replace('uniform int uSmooth;\nuniform int uTaps;\nuniform int uLast;\nuniform vec2 uTexel;\n', '')
      .replace(/ {2}if \(uSmooth != 0\) \{[\s\S]*?\n {2}\}\n/, ''),
  };
  for (const [key, source] of Object.entries(legacy)) {
    expect(createHash('sha256').update(source).digest('hex'), `${key}: rebuilt pre-fix text`).toBe(LEGACY_SHADER_SHA256[key]);
  }
  return legacy;
}

type BlurCase = { type: 'motion-blur' | 'radial-blur'; params: Record<string, number | string>; exact?: boolean; legacy?: boolean };
const BLUR_SIZE = 96;

/** Opaque varied colour in the top half; an opaque red square in a transparent hidden-blue field in the bottom half. */
function blurSourcePixel(x: number, y: number): number[] {
  if (y < BLUR_SIZE / 2) return [((x * 7) % 16) / 15, ((y * 5) % 16) / 15, ((x + y) % 8) / 7, 1];
  return x >= 30 && x < 66 && y >= 56 && y < 88 ? [1, 0, 0, 1] : [0, 0, 1, 0];
}

async function renderBlurs(
  page: Page, cases: BlurCase[], legacy: Record<string, string>,
  size = BLUR_SIZE, pixel: (x: number, y: number) => number[] = blurSourcePixel,
): Promise<number[][]> {
  return page.evaluate(async input => {
    const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }, { createAdjustmentNode }] = await Promise.all([
      (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('@/engine/ops/executor')>,
      (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
      (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
      (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      (0, eval)('import("/src/engine/ops/registry.ts")') as Promise<typeof import('@/engine/ops/registry')>,
    ]);
    const size = input.size;
    const gl = document.createElement('canvas').getContext('webgl2', { premultipliedAlpha: false, antialias: false });
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('Required WebGL2 storage unavailable');
    gl.disable(gl.BLEND);
    const formats = { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
    const pool = new FboPool(gl, formats), quad = new FullscreenQuad(gl);
    const shipped = new OpExecutor(gl, formats, pool, quad), older = new OpExecutor(gl, formats, pool, quad);
    for (const [key, source] of Object.entries(input.legacy)) older.programCache.get(key, source);
    const source = new Texture(gl, { width: size, height: size, ...formats });
    source.uploadPixels(Float32Array.from(input.pixels), gl.RGBA, gl.FLOAT);
    return input.cases.map(entry => {
      const executor = entry.legacy ? older : shipped;
      const base = createAdjustmentNode(entry.type);
      const nodes = [{ ...base, id: 'n', enabled: true, params: { ...base.params, ...entry.params } }];
      const run = () => executor.applyEffects(source, nodes, size, size, null);
      const output = entry.exact ? executor.withExactSpatialOps(run) : run();
      try {
        output.framebuffer!.bind();
        const pixels = new Float32Array(size * size * 4);
        gl.readPixels(0, 0, size, size, gl.RGBA, gl.FLOAT, pixels);
        if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL error');
        return Array.from(pixels);
      } finally { executor.release(output); }
    });
  }, { cases, legacy, size, pixels: Array.from({ length: size * size }, (_, p) => pixel(p % size, Math.floor(p / size))).flat() });
}

/** Largest channel difference over pixels whose alpha is above 0.01 in `a`. */
function maxVisibleDiff(a: number[], b: number[]): number {
  let worst = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3]! <= 0.01) continue;
    for (let c = 0; c < 4; c++) worst = Math.max(worst, Math.abs(a[i + c]! - b[i + c]!));
  }
  return worst;
}

describe('Motion Blur and Radial Blur smooth taps (real WebGL2, RGBA16F)', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  let page: Page;
  let legacy: Record<string, string>;
  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    page = await host.browser.newPage();
    await page.goto(host.url);
    legacy = await legacyBlurShaders();
  }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  it('Motion Blur nodes without the setting render byte for byte as before (direct and strided, every angle)', async () => {
    const cases: BlurCase[] = [];
    for (const angle of [0, 30, 45, -90, 135]) for (const distance of [10, 60]) cases.push({ type: 'motion-blur', params: { distance, angle } });
    const shipped = await renderBlurs(page, cases, legacy);
    const older = await renderBlurs(page, cases.map(entry => ({ ...entry, legacy: true })), legacy);
    shipped.forEach((pixels, i) => expect(pixels.every((v, k) => Object.is(v, older[i]![k])), JSON.stringify(cases[i])).toBe(true));
  }, 120_000);

  it('angled Motion Blur with the setting: the strided interior matches the exact single pass, and no hidden RGB leaks', async () => {
    const smooth = { distance: 60, angle: 45, smoothTaps: 1 };
    const older = { distance: 60, angle: 45 };
    const [fast, exact, oldFast, oldExact, cut] = await renderBlurs(page, [
      { type: 'motion-blur', params: smooth },
      { type: 'motion-blur', params: smooth, exact: true },
      { type: 'motion-blur', params: older },
      { type: 'motion-blur', params: older, exact: true },
      { type: 'motion-blur', params: { distance: 20, angle: 30, smoothTaps: 1 } },
    ], legacy);
    const smoothSeam = maxVisibleDiff(fast!, exact!), olderSeam = maxVisibleDiff(oldFast!, oldExact!);
    console.info(`motion strided-vs-exact max diff: smooth ${smoothSeam.toFixed(4)}, older ${olderSeam.toFixed(4)}`);
    // What is left is the hardware LINEAR filter's fixed-point weights on the block averages (observed 0.023 against 0.098).
    expect(smoothSeam).toBeLessThan(0.03);
    expect(olderSeam).toBeGreaterThan(smoothSeam * 3);
    let visible = 0;
    for (let i = 0; i < cut!.length; i += 4) {
      // Rows from 56 down see only the red square and the transparent field (the 20 px streak spans 10 rows).
      if (cut![i + 3]! <= 0.01 || i / 4 < BLUR_SIZE * 56) continue;
      visible++;
      expect(cut![i + 2]!, `pixel ${i / 4} blue`).toBeLessThan(1e-3);
      expect(cut![i]!, `pixel ${i / 4} red`).toBeGreaterThan(0.99);
    }
    expect(visible).toBeGreaterThan(36 * 28);
  }, 120_000);
  it('Radial Blur nodes without the setting render byte for byte as before (spin and zoom)', async () => {
    const cases: BlurCase[] = [];
    for (const mode of ['spin', 'zoom']) for (const amount of [20, 100]) cases.push({ type: 'radial-blur', params: { mode, amount, centerX: 0.4, centerY: 0.3 } });
    const shipped = await renderBlurs(page, cases, legacy);
    const older = await renderBlurs(page, cases.map(entry => ({ ...entry, legacy: true })), legacy);
    shipped.forEach((pixels, i) => expect(pixels.every((v, k) => Object.is(v, older[i]![k])), JSON.stringify(cases[i])).toBe(true));
  }, 120_000);

  it('Radial Blur with the setting sweeps a continuous arc and streak instead of separate copies', async () => {
    // 512 px: a white spoke from radius 200 to 250 (3 px thick) and a white tangential bar 200 px above the centre, on black.
    const size = 512, c = 256;
    const spoke = (x: number, y: number) => {
      const white = (Math.abs(y - c) <= 1 && x - c >= 200 && x - c <= 250) || (Math.abs(y - c + 200) <= 1 && Math.abs(x - c) <= 30);
      return white ? [1, 1, 1, 1] : [0, 0, 0, 1];
    };
    const spin = { mode: 'spin', amount: 100 }, zoom = { mode: 'zoom', amount: 100 };
    const [smoothSpin, oldSpin, smoothZoom, oldZoom] = await renderBlurs(page, [
      { type: 'radial-blur', params: { ...spin, smoothTaps: 1 } },
      { type: 'radial-blur', params: spin },
      { type: 'radial-blur', params: { ...zoom, smoothTaps: 1 } },
      { type: 'radial-blur', params: zoom },
    ], legacy, size, spoke);
    const at = (pixels: number[], x: number, y: number) => pixels[(Math.round(y) * size + Math.round(x)) * 4]!;
    // Along the arc at radius 225 within +-0.2 rad of the spoke (the sweep is +-0.3 rad).
    const arc = (pixels: number[]) => Array.from({ length: 81 }, (_, k) => { const a = -0.2 + k * 0.005; return at(pixels, c + 225 * Math.cos(a), c + 225 * Math.sin(a)); });
    // Along the zoom streak of the bar, radius 160 to 240 on the vertical through the centre.
    const streak = (pixels: number[]) => Array.from({ length: 81 }, (_, k) => at(pixels, c, c - 160 - k));
    const spread = (values: number[]) => ({ min: Math.min(...values), mean: values.reduce((t, v) => t + v, 0) / values.length });
    const [s, o, sz, oz] = [spread(arc(smoothSpin!)), spread(arc(oldSpin!)), spread(streak(smoothZoom!)), spread(streak(oldZoom!))];
    console.info(`radial arc min/mean smooth ${s.min.toFixed(4)}/${s.mean.toFixed(4)} older ${o.min.toFixed(4)}/${o.mean.toFixed(4)}; `
      + `zoom streak smooth ${sz.min.toFixed(4)}/${sz.mean.toFixed(4)} older ${oz.min.toFixed(4)}/${oz.mean.toFixed(4)}`);
    expect(s.min).toBeGreaterThan(s.mean * 0.5);
    expect(o.min).toBeLessThan(o.mean * 0.1);
    expect(sz.min).toBeGreaterThan(sz.mean * 0.5);
    expect(oz.min).toBeLessThan(oz.mean * 0.1);
  }, 120_000);

  it('Radial Blur with the setting stays continuous at the far corner of an off-centre blur', async () => {
    // Centre at the bottom-left corner (row 0 of the upload); a 1 px diagonal spoke from radius 300 to 350.
    const size = 256;
    const spoke = (x: number, y: number) => {
      const r = Math.hypot(x, y);
      return x === y && r >= 300 && r <= 350 ? [1, 1, 1, 1] : [0, 0, 0, 1];
    };
    const [out] = await renderBlurs(page, [{ type: 'radial-blur', params: { mode: 'spin', amount: 11, centerX: 0, centerY: 1, smoothTaps: 1 } }], legacy, size, spoke);
    // The arc at radius 320 within +-0.02 rad of the spoke (the sweep is +-0.033 rad).
    const arc = Array.from({ length: 41 }, (_, k) => {
      const a = Math.PI / 4 - 0.02 + k * 0.001;
      return out![(Math.round(320 * Math.sin(a)) * size + Math.round(320 * Math.cos(a))) * 4]!;
    });
    const min = Math.min(...arc), mean = arc.reduce((t, v) => t + v, 0) / arc.length;
    console.info(`off-centre radial arc min/mean ${min.toFixed(4)}/${mean.toFixed(4)}`);
    expect(min).toBeGreaterThan(mean * 0.5);
  }, 120_000);

  it('Radial Blur with the setting keeps hidden RGB out of a cut-out', async () => {
    const cutout = (x: number, y: number) => (x >= 30 && x < 66 && y >= 30 && y < 66 ? [1, 0, 0, 1] : [0, 0, 1, 0]);
    for (const mode of ['spin', 'zoom']) {
      const [out] = await renderBlurs(page, [{ type: 'radial-blur', params: { mode, amount: 100, centerX: 0.3, centerY: 0.6, smoothTaps: 1 } }], legacy, BLUR_SIZE, cutout);
      let visible = 0;
      for (let i = 0; i < out!.length; i += 4) {
        if (out![i + 3]! <= 0.01) continue;
        visible++;
        expect(out![i + 2]!, `${mode} pixel ${i / 4} blue`).toBeLessThan(1e-3);
        expect(out![i]!, `${mode} pixel ${i / 4} red`).toBeGreaterThan(0.99);
      }
      expect(visible).toBeGreaterThan(36 * 36);
    }
  }, 120_000);
});
