import type { Browser, Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { startModuleBrowser } from '@/test/moduleBrowser';
import { selectiveColorWeights } from '@/engine/shaders/ops/color';

/**
 * Real-WebGL2 checks for the colour shaders whose maths changed: each case runs OpExecutor on an RGBA32F texture in
 * headless Chromium and compares the read-back pixels with a JavaScript reference. Shaders that only pass typecheck
 * fail here when they do not compile.
 */
let host: Awaited<ReturnType<typeof startModuleBrowser>>;
let browser: Browser;
let page: Page;
beforeAll(async () => {
  host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  browser = host.browser;
  page = await browser.newPage();
  await page.goto(host.url);
}, 60_000);
afterAll(async () => { await host?.close(); }, 60_000);

type Node = Pick<AdjustmentNode, 'type' | 'params'>;

const toLinear = (c: number) => (c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92);
const toSrgb = (c: number) => (c > 0.003130804954 ? 1.055 * c ** (1 / 2.4) - 0.055 : 12.92 * c);

/** Renders sRGB-encoded RGBA pixels (one row) through one effect node and returns the result, sRGB-encoded. */
async function render(node: Node, srgbPixels: number[][]): Promise<number[][]> {
  const linear = srgbPixels.map(([r, g, b, a]) => [toLinear(r!), toLinear(g!), toLinear(b!), a!]);
  const out = await page.evaluate(async ({ node, linear }) => {
    const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }, { createAdjustmentNode }] = await Promise.all([
      (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('@/engine/ops/executor')>,
      (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
      (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
      (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      (0, eval)('import("/src/engine/ops/registry.ts")') as Promise<typeof import('@/engine/ops/registry')>,
    ]);
    const width = linear.length, height = 1;
    const gl = document.createElement('canvas').getContext('webgl2', { premultipliedAlpha: false, antialias: false });
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('Required WebGL2 storage unavailable');
    gl.disable(gl.BLEND);
    const formats = { internalFormat: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT };
    const pool = new FboPool(gl, formats), quad = new FullscreenQuad(gl), executor = new OpExecutor(gl, formats, pool, quad);
    const source = new Texture(gl, { width, height, ...formats });
    source.uploadPixels(new Float32Array(linear.flat()), gl.RGBA, gl.FLOAT);
    const base = createAdjustmentNode(node.type);
    const output = executor.applyEffects(source, [{ ...base, id: 'n', enabled: true, params: { ...base.params, ...node.params } }], width, height, null);
    try {
      output.framebuffer!.bind();
      const pixels = new Float32Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, pixels);
      if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL error');
      return Array.from(pixels);
    } finally {
      executor.release(output);
      source.destroy();
    }
  }, { node, linear });
  return srgbPixels.map((_, i) => [toSrgb(out[i * 4]!), toSrgb(out[i * 4 + 1]!), toSrgb(out[i * 4 + 2]!), out[i * 4 + 3]!]);
}

function expectPixels(actual: number[][], expected: number[][], tolerance: number) {
  let worst = 0, at = 0;
  actual.forEach((pixel, i) => pixel.forEach((v, c) => {
    const error = Math.abs(v - expected[i]![c]!);
    if (error > worst) { worst = error; at = i; }
  }));
  expect(worst, JSON.stringify({ pixel: at, actual: actual[at], expected: expected[at] })).toBeLessThan(tolerance);
}

describe('Selective Color on real WebGL2', () => {
  const nine = (entries: Record<number, number>) => Array.from({ length: 9 }, (_, k) => entries[k] ?? 0);
  // Absolute mode: each ink moves by the weighted sum of the range sliders (plus Black on all three).
  const reference = (params: Record<'cyan' | 'magenta' | 'yellow' | 'black', number[]>, [r, g, b, a]: number[]) => {
    const w = selectiveColorWeights(r!, g!, b!);
    const sum = (values: number[]) => values.reduce((total, v, k) => total + v * w[k]!, 0);
    const dK = sum(params.black);
    const ink = (channel: number, delta: number) => 1 - Math.min(1, Math.max(0, 1 - channel + delta + dK));
    return [ink(r!, sum(params.cyan)), ink(g!, sum(params.magenta)), ink(b!, sum(params.yellow)), a!];
  };

  it('moves tinted highlights with Whites and tinted shadows with Blacks; Reds barely touch them', async () => {
    const pixels = [[1, 0.99, 0.99, 1], [0.01, 0, 0, 1], [0.5, 0.5, 0.5, 1], [1, 0, 0, 1], [0.9, 0.6, 0.2, 0.5]];
    const whites = { cyan: nine({ 6: 0.5 }), magenta: nine({}), yellow: nine({}), black: nine({}) };
    const reds = { cyan: nine({ 0: 0.5 }), magenta: nine({}), yellow: nine({}), black: nine({}) };
    const blacks = { cyan: nine({}), magenta: nine({}), yellow: nine({}), black: nine({ 8: -0.5 }) };
    const neutrals = { cyan: nine({}), magenta: nine({ 7: 0.2 }), yellow: nine({}), black: nine({}) };
    const whiteOut = await render({ type: 'selective-color', params: { ...whites, mode: 'absolute' } }, pixels);
    const redOut = await render({ type: 'selective-color', params: { ...reds, mode: 'absolute' } }, pixels);
    const blackOut = await render({ type: 'selective-color', params: { ...blacks, mode: 'absolute' } }, pixels);
    const neutralOut = await render({ type: 'selective-color', params: { ...neutrals, mode: 'absolute' } }, pixels);
    // Near-white (255, 252, 252): Whites weight 0.98, Reds 0.01 (was 0 and 1).
    expect(whiteOut[0]![0]).toBeCloseTo(0.51, 3);
    expect(redOut[0]![0]).toBeCloseTo(0.995, 3);
    // Near-black (3, 0, 0): Blacks weight 0.98 (was 0).
    expect(blackOut[1]![0]).toBeCloseTo(0.5, 3);
    // Mid-grey is all Neutrals; pure red is all Reds.
    expect(neutralOut[2]![1]).toBeCloseTo(0.3, 3);
    expect(redOut[3]![0]).toBeCloseTo(0.5, 3);
    for (const [params, out] of [[whites, whiteOut], [reds, redOut], [blacks, blackOut], [neutrals, neutralOut]] as const) {
      expectPixels(out, pixels.map(p => reference(params, p)), 2e-4);
    }
  }, 60_000);

  it('matches the reference across a colour grid with every range moved, and is the identity at zero', async () => {
    const pixels: number[][] = [];
    for (let r = 0; r <= 4; r++) for (let g = 0; g <= 4; g++) for (let b = 0; b <= 4; b++) pixels.push([r / 4, g / 4, b / 4, 1]);
    pixels.push([0.996, 1, 0.992, 1], [0.004, 0.012, 0, 1], [0.3, 0.31, 0.29, 0.25]);
    const params = {
      cyan: [0.3, -0.2, 0.1, 0.4, -0.3, 0.2, 0.25, -0.15, 0.1],
      magenta: [-0.1, 0.3, -0.25, 0.1, 0.2, -0.3, -0.2, 0.15, 0.05],
      yellow: [0.2, 0.1, 0.3, -0.2, -0.1, 0.25, 0.1, -0.05, -0.2],
      black: [0.05, -0.05, 0.1, 0, -0.1, 0.05, -0.1, 0.05, 0.1],
    };
    expectPixels(await render({ type: 'selective-color', params: { ...params, mode: 'absolute' } }, pixels), pixels.map(p => reference(params, p)), 2e-4);
    expectPixels(await render({ type: 'selective-color', params: {} }, pixels), pixels, 2e-4);
  }, 60_000);
});

describe('Gradient Map on real WebGL2', () => {
  const hex = (value: string) => [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16) / 255);
  const ramp = (stops: Array<[number, string, number]>) => ({
    gradient: { stops: stops.map(([offset, color, opacity], i) => ({ id: 's' + i.toString(), offset, color, opacity })) },
  });

  it('follows the ramp in float precision from end to end, with no 8-bit steps or half-texel shift', async () => {
    const [from, to] = [hex('#102030'), hex('#e0c0a0')];
    // Grey sources, so perceptual luma is the grey value itself.
    const greys = [0, 0.0021, 0.004, 0.1234, 0.25, 0.5, 0.6789, 0.75, 0.9979, 1];
    const pixels = [...greys.map(v => [v, v, v, 1]), [0.25, 0.25, 0.25, 0.25]];
    const out = await render({ type: 'gradient-map', params: ramp([[0, '#102030', 1], [1, '#e0c0a0', 1]]) }, pixels);
    // A two-stop perceptual ramp is linear in encoded sRGB, so the exact answer is a plain mix; alpha stays the source's.
    expectPixels(out, pixels.map(([v, , , a]) => [...from.map((f, c) => f + (to[c]! - f) * v!), a!]), 1e-4);
    expect(out.map(pixel => pixel[3])).toEqual(pixels.map(pixel => pixel[3]));
  }, 60_000);

  it('fades a hard edge to a transparent stop without a grey fringe', async () => {
    const out = await render({ type: 'gradient-map', params: ramp([[0.5, '#ffffff', 1], [0.5, '#000000', 0]]) }, [[127.5 / 255, 127.5 / 255, 127.5 / 255, 1]]);
    expect(out[0]![3]).toBeGreaterThan(0.3);
    expect(out[0]![3]).toBeLessThan(0.7);
    expectPixels([out[0]!.slice(0, 3)], [[1, 1, 1]], 1e-3);
  }, 60_000);
});
