import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { sampleLut3d } from '@/lib/pixelOps/lut3d';
import { createLutAsset, type LutAsset } from '@/model/LutAsset';
import { startModuleBrowser } from '@/test/moduleBrowser';

/**
 * GPU↔CPU parity for the shipped 3D LUT path, on a real Chromium WebGL2 context.
 *
 * This file was `lut3d.parity.test.ts` until now: a single `describe.skipIf(gl === null)` whose
 * `gl` came from `globalThis.document?.createElement('canvas')`. The suite runs under
 * `environment: 'node'`, so `document` was `undefined`, `gl` was always `null`, and the only
 * assertions the file contained were skipped on every run — `npx vitest run
 * src/engine/shaders/lut3d.parity.test.ts` printed `1 skipped` and exited 0, which reads as a
 * pass. A skipped proof is not a proof; `blend.parity.test.ts` and `blendIf.parity.test.ts` carry
 * the same note after the same discovery.
 *
 * The `.browser` infix routes this file through `src/test/moduleBrowser.ts`, which serves `/src`
 * over Vite and drives native headless Chromium, so the pixels below come from the same ANGLE
 * backend the product renders on — the backend whose Metal counterexample forced ADR 0038's
 * 2026-09-06 precision clarification. The CPU side stays in Node and calls the shipped
 * `sampleLut3d`, the oracle that clarification is written against and that, until this file ran,
 * no test had ever compared against a GPU.
 *
 * `tests/e2e/lut3d.parity.browser.spec.ts` keeps its Playwright cover of the same contract. It is
 * not redundant with this file and this file does not replace it: that spec rebuilds the trilinear
 * oracle inside the page (so it cannot see a regression in `sampleLut3d` itself) and only the
 * landing gate runs it, whereas an implementation lane runs Vitest.
 */

/**
 * ADR 0038's precision clarification rejects a 0.00005 error as a product defect. This bound is
 * tighter still and is asserted as an absolute maximum, not a `toBeCloseTo` rounding window.
 */
const EPSILON = 2e-5;
const ALPHA = 0.37;
const DOMAIN_MIN: readonly [number, number, number] = [-0.5, 0.1, -1];
const DOMAIN_MAX: readonly [number, number, number] = [1.5, 2.1, 1];
/** 2 and 32 are the admitted size endpoints (`DOCUMENT_LUT_MAX_SIZE`); 3 is the ADR counterexample. */
const SIZES = [2, 3, 32] as const;

/**
 * Deliberately nonlinear and cross-channel: a lattice built from separable ramps would be
 * reproduced exactly by the wrong interpolation order, and an identity cube by no interpolation
 * at all. `discriminates` below turns that intent into an assertion rather than a hope.
 */
function cubeData(size: number): Float32Array {
  const data = new Float32Array(size ** 3 * 3);
  for (let b = 0; b < size; b += 1) {
    for (let g = 0; g < size; g += 1) {
      for (let r = 0; r < size; r += 1) {
        const x = r / (size - 1), y = g / (size - 1), z = b / (size - 1);
        data.set([x * x + 0.13 * y * z, y * y + 0.17 * x * z, z * z + 0.11 * x * y], ((b * size + g) * size + r) * 3);
      }
    }
  }
  return data;
}

const SAMPLES: readonly (readonly [number, number, number])[] = [
  // Off-grid on every axis, so all three trilinear weights are strictly fractional.
  [0.21, 1.41, 0.37],
  // Exactly the declared domain minimum and maximum: the two lattice corners.
  [-0.5, 0.1, -1],
  [1.5, 2.1, 1],
  // Outside the declared domain on every axis, so the normalization clamp decides the answer.
  [-2, 3, 0],
];

/**
 * The answer a `NEAREST`-filtered lookup gives — the counterexample the shipped shader's eight
 * `texelFetch` taps and the CPU oracle's trilinear mix must both be separable from. Without this
 * the parity assertion could pass on a sample where every interpolation form agrees.
 */
function nearestLattice(asset: LutAsset, rgb: readonly [number, number, number]): [number, number, number] {
  const data = asset.data;
  const index = rgb.map((value, axis) => {
    const span = asset.domainMax[axis]! - asset.domainMin[axis]!;
    const normalized = Math.max(0, Math.min(1, (value - asset.domainMin[axis]!) / span));
    return Math.min(asset.size - 1, Math.round(normalized * (asset.size - 1)));
  }) as [number, number, number];
  const offset = (((index[2] * asset.size + index[1]) * asset.size) + index[0]) * 3;
  return [data[offset]!, data[offset + 1]!, data[offset + 2]!];
}

interface Fixture {
  readonly size: number;
  readonly data: readonly number[];
  readonly domainMin: readonly [number, number, number];
  readonly domainMax: readonly [number, number, number];
  readonly alpha: number;
  readonly samples: readonly (readonly [number, number, number])[];
}

interface Rendered {
  readonly digest: string;
  readonly nearestFiltered: boolean;
  /** One RGBA float quad per sample, from the shipped GLSL compiled directly. */
  readonly shader: readonly (readonly number[])[];
  /** The same samples through `OpExecutor`'s `3d-lut` dispatch, asset binding and uniforms. */
  readonly executed: readonly (readonly number[])[];
}

/** Both GPU paths in one page evaluation so the lattice payload crosses the bridge once. */
async function renderOnGpu(page: Page, fixture: Fixture): Promise<Rendered> {
  return page.evaluate(async input => {
    const [{ fullscreenVertexShader }, { lut3dFragmentShader }, { Texture3D }, { Texture },
      { FboPool }, { FullscreenQuad }, { OpExecutor }, { createLutAsset }] = await Promise.all([
      (0, eval)('import("/src/engine/shaders/common.ts")') as Promise<typeof import('./common')>,
      (0, eval)('import("/src/engine/shaders/ops/color.ts")') as Promise<typeof import('./ops/color')>,
      (0, eval)('import("/src/engine/gl/texture3d.ts")') as Promise<typeof import('@/engine/gl/texture3d')>,
      (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
      (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
      (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('@/engine/ops/executor')>,
      (0, eval)('import("/src/model/LutAsset.ts")') as Promise<typeof import('@/model/LutAsset')>,
    ]);
    const data = new Float32Array(input.data);
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, preserveDrawingBuffer: false });
    // Refuse loudly. A missing context or float target must never read as a pass again.
    if (!gl) throw new Error('This oracle requires a real WebGL2 context.');
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('This oracle requires EXT_color_buffer_float render targets.');
    const compile = (type: number, source: string): WebGLShader => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader compile failed');
      return shader;
    };
    const program = gl.createProgram()!;
    const vert = compile(gl.VERTEX_SHADER, fullscreenVertexShader);
    const frag = compile(gl.FRAGMENT_SHADER, lut3dFragmentShader);
    gl.attachShader(program, vert); gl.attachShader(program, frag); gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'program link failed');
    const vao = gl.createVertexArray()!; gl.bindVertexArray(vao);
    const vertices = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 0, 1, -1, 1, 0, -1, 1, 0, 1, 1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
    const source = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const out = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, out);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, null);
    const fbo = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, out, 0);
    const shader: number[][] = [];
    let nearestFiltered = true;
    try {
      for (const rgb of input.samples) {
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, source);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, new Float32Array([...rgb, input.alpha]));
        // The shipped owner, not a hand-rolled upload: its NEAREST choice is the ADR decision.
        const lut = new Texture3D(gl, input.size, data);
        try {
          lut.bind(1);
          nearestFiltered = nearestFiltered
            && gl.getTexParameter(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER) === gl.NEAREST
            && gl.getTexParameter(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER) === gl.NEAREST;
          gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
          gl.viewport(0, 0, 1, 1);
          gl.useProgram(program);
          gl.uniform1i(gl.getUniformLocation(program, 'uSource'), 0);
          gl.uniform1i(gl.getUniformLocation(program, 'uLut'), 1);
          gl.uniform3fv(gl.getUniformLocation(program, 'uDomainMin'), [...input.domainMin]);
          gl.uniform3fv(gl.getUniformLocation(program, 'uDomainMax'), [...input.domainMax]);
          gl.uniform1f(gl.getUniformLocation(program, 'uLutSize'), input.size);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          const pixel = new Float32Array(4);
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, pixel);
          shader.push([...pixel]);
        } finally { lut.destroy(); }
      }
      if (gl.getError() !== gl.NO_ERROR) throw new Error('Direct shader render reported a GL error.');
    } finally {
      gl.deleteFramebuffer(fbo); gl.deleteTexture(out); gl.deleteTexture(source);
      gl.deleteBuffer(vertices); gl.deleteVertexArray(vao);
      gl.deleteProgram(program); gl.deleteShader(vert); gl.deleteShader(frag);
    }
    // The ordinary op dispatch too: asset binding, digest match and uniform setup are part of the
    // shipped answer, and a compiled-shader-only oracle would miss an executor regression.
    const formats = { internalFormat: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT };
    const pool = new FboPool(gl, formats);
    const quad = new FullscreenQuad(gl);
    const executor = new OpExecutor(gl, formats, pool, quad);
    const executed: number[][] = [];
    try {
      const asset = await createLutAsset('lut-gpu-oracle', {
        title: null, size: input.size, domainMin: input.domainMin, domainMax: input.domainMax, data,
      });
      executor.setDocumentLutAssets({ [asset.id]: asset });
      for (const rgb of input.samples) {
        const pixels = new Texture(gl, { width: 1, height: 1, ...formats });
        try {
          pixels.uploadPixels(new Float32Array([...rgb, input.alpha]));
          const applied = executor.applyEffects(pixels, [{
            id: 'lut-node', type: '3d-lut', enabled: true, params: { assetId: asset.id, digest: asset.digest },
          }], 1, 1);
          try {
            if (!applied.framebuffer) throw new Error('The 3D LUT op must render into a framebuffer.');
            applied.framebuffer.bind();
            const pixel = new Float32Array(4);
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, pixel);
            executed.push([...pixel]);
          } finally { executor.release(applied); }
        } finally { pixels.destroy(); }
      }
      if (gl.getError() !== gl.NO_ERROR) throw new Error('Executor render reported a GL error.');
      return { digest: asset.digest, nearestFiltered, shader, executed };
    } finally {
      executor.dispose(); pool.dispose(); quad.destroy();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }, fixture);
}

describe('3D LUT GPU↔CPU parity (real WebGL2)', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  }, 60_000);
  afterAll(async () => { await host?.close(); });

  for (const size of SIZES) {
    it(`matches domain-normalized CPU sampling and preserves alpha for a ${size}³ cube`, async () => {
      const data = cubeData(size);
      const asset = await createLutAsset('lut-gpu-oracle', {
        title: null, size, domainMin: DOMAIN_MIN, domainMax: DOMAIN_MAX, data,
      });
      const page = await host.browser.newPage();
      let rendered: Rendered;
      try {
        await page.goto(host.url);
        rendered = await renderOnGpu(page, {
          size, data: [...data], domainMin: DOMAIN_MIN, domainMax: DOMAIN_MAX, alpha: ALPHA, samples: SAMPLES,
        });
      } finally { await page.close(); }

      // The lattice the browser graded is byte-for-byte the lattice Node sampled.
      expect(rendered.digest).toBe(asset.digest);
      expect(rendered.nearestFiltered).toBe(true);
      expect(rendered.shader).toHaveLength(SAMPLES.length);
      expect(rendered.executed).toHaveLength(SAMPLES.length);

      let discriminating = 0;
      SAMPLES.forEach((rgb, index) => {
        const cpu = sampleLut3d(asset, rgb);
        const wrong = nearestLattice(asset, rgb);
        // A sample whose trilinear and nearest answers agree proves nothing about interpolation.
        // The off-grid sample must separate them; the deliberate corner/clamp samples need not.
        if (cpu.some((value, channel) => Math.abs(value - wrong[channel]!) > EPSILON)) discriminating += 1;
        for (const [label, quad] of [['shader', rendered.shader[index]!], ['executor', rendered.executed[index]!]] as const) {
          for (let channel = 0; channel < 3; channel += 1) {
            expect(Math.abs(quad[channel]! - cpu[channel]!), `${label} rgb ${rgb.join()} channel ${channel}`).toBeLessThan(EPSILON);
          }
          // Alpha is copied, not computed: float32 in, float32 out, no tolerance owed.
          expect(quad[3], `${label} rgb ${rgb.join()} alpha`).toBe(Math.fround(ALPHA));
        }
      });
      expect(discriminating).toBeGreaterThan(0);
    }, 180_000);
  }
});

describe('3D LUT parity fixture design', () => {
  // Runs in Node with no browser, so a launch failure cannot also hide the fixture going vacuous.
  it('grades every sample away from both the identity and the nearest lattice texel', async () => {
    for (const size of SIZES) {
      const asset = await createLutAsset('lut-design-oracle', {
        title: null, size, domainMin: DOMAIN_MIN, domainMax: DOMAIN_MAX, data: cubeData(size),
      });
      const offGrid = sampleLut3d(asset, SAMPLES[0]!);
      const nearest = nearestLattice(asset, SAMPLES[0]!);
      expect(offGrid.some((value, channel) => Math.abs(value - SAMPLES[0]![channel]!) > EPSILON)).toBe(true);
      expect(offGrid.some((value, channel) => Math.abs(value - nearest[channel]!) > EPSILON)).toBe(true);
      // The second and third samples are exactly the declared domain endpoints, so they must land
      // on a lattice corner with every interpolation weight zero.
      expect(sampleLut3d(asset, SAMPLES[1]!)).toEqual(nearestLattice(asset, SAMPLES[1]!));
      expect(sampleLut3d(asset, SAMPLES[2]!)).toEqual(nearestLattice(asset, SAMPLES[2]!));
      // The fourth is outside the domain on red and green and inside it on blue, so it checks the
      // normalization clamp: it must grade exactly as its clamped equivalent, not extrapolate.
      expect(sampleLut3d(asset, SAMPLES[3]!)).toEqual(sampleLut3d(asset, [DOMAIN_MIN[0], DOMAIN_MAX[1], SAMPLES[3]![2]]));
      expect(sampleLut3d(asset, SAMPLES[3]!)).not.toEqual(offGrid);
    }
  });
});
