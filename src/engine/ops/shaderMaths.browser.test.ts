import type { Browser, Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { startModuleBrowser } from '@/test/moduleBrowser';
import { selectiveColorChannelBoundPixel } from '@/engine/shaders/ops/color';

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
  type Inks = Record<'cyan' | 'magenta' | 'yellow' | 'black', number[]>;
  const inks = (rows: Partial<Record<keyof Inks, Record<number, number>>>): Inks => ({
    cyan: nine(rows.cyan ?? {}), magenta: nine(rows.magenta ?? {}), yellow: nine(rows.yellow ?? {}), black: nine(rows.black ?? {}),
  });
  const channelBound = (params: Inks, relative: boolean) => ([r, g, b, a]: number[]) =>
    [...selectiveColorChannelBoundPixel([r!, g!, b!], params, relative), a!];
  // The older rule, as main renders it: HSL-saturation weights, all deltas summed, one clamp per ink.
  const older = (params: Inks, relative: boolean) => ([r, g, b, a]: number[]) => {
    const mx = Math.max(r!, g!, b!), mn = Math.min(r!, g!, b!), d = mx - mn, L = (mx + mn) / 2;
    let h = 0, s = 0;
    if (d > 1e-6) {
      s = L > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      h = (mx === r ? (g! - b!) / d + (g! < b! ? 6 : 0) : mx === g ? (b! - r!) / d + 2 : (r! - g!) / d + 4) / 6;
    }
    const w = Array.from({ length: 6 }, (_, k) => { const dist = Math.abs(h * 6 - k); return Math.max(0, 1 - Math.min(dist, 6 - dist)) * s; });
    const blackTri = Math.max(0, 1 - 2 * L), whiteTri = Math.max(0, 2 * L - 1);
    w.push(whiteTri * (1 - s), (1 - blackTri - whiteTri) * (1 - s), blackTri * (1 - s));
    const sum = (values: number[]) => values.reduce((total, v, k) => total + v * w[k]!, 0);
    const dK = sum(params.black);
    const apply = (v: number, delta: number) => { const ink = 1 - v; return 1 - Math.min(1, Math.max(0, relative ? ink + (delta + dK) * ink : ink + delta + dK)); };
    return [apply(r!, sum(params.cyan)), apply(g!, sum(params.magenta)), apply(b!, sum(params.yellow)), a!];
  };
  const flag = { channelBound: 1 };
  const colourful: number[][] = [];
  for (let r = 0; r <= 4; r++) for (let g = 0; g <= 4; g++) for (let b = 0; b <= 4; b++) colourful.push([r / 4, g / 4, b / 4, 1]);
  colourful.push([0.996, 1, 0.992, 1], [0.004, 0.012, 0, 1], [0.3, 0.31, 0.29, 0.25], [0.87, 0.62, 0.48, 1], [0.21, 0.44, 0.83, 1]);
  const every: Inks = {
    cyan: [0.3, -0.2, 0.1, 0.4, -0.3, 0.2, 0.25, -0.15, 0.1],
    magenta: [-0.1, 0.3, -0.25, 0.1, 0.2, -0.3, -0.2, 0.15, 0.05],
    yellow: [0.2, 0.1, 0.3, -0.2, -0.1, 0.25, 0.1, -0.05, -0.2],
    black: [0.05, -0.05, 0.1, 0, -0.1, 0.05, -0.1, 0.05, 0.1],
  };

  it('channel-bound nodes move tinted highlights with Whites and tinted shadows with Blacks', async () => {
    const pixels = [[1, 0.99, 0.99, 1], [0.01, 0, 0, 1], [0.5, 0.5, 0.5, 1], [1, 0, 0, 1]];
    const whites = await render({ type: 'selective-color', params: { ...inks({ cyan: { 6: 0.5 } }), mode: 'absolute', ...flag } }, pixels);
    const reds = await render({ type: 'selective-color', params: { ...inks({ cyan: { 0: 0.5 } }), mode: 'absolute', ...flag } }, pixels);
    const blacks = await render({ type: 'selective-color', params: { ...inks({ black: { 8: -0.5 } }), mode: 'absolute', ...flag } }, pixels);
    // Near-white (255, 252, 252): Whites weight 0.98, Reds 0.01 (the older rule gives 0 and 1).
    expect(whites[0]![0]).toBeCloseTo(0.51, 3);
    expect(reds[0]![0]).toBeCloseTo(0.995, 3);
    // Near-black (3, 0, 0), Blacks -0.5: each channel lifts by 0.98 * 0.5.
    expect(blacks[1]![0]).toBeCloseTo(0.5, 3);
    expect(reds[3]![0]).toBeCloseTo(0.5, 3);
  }, 60_000);

  it('channel-bound nodes clip each range shift and combine Black as (-1 - ink) * black - ink', async () => {
    // (0.8, 0.2, 0.2): Reds weight 0.6. Cyan +0.5 with Black -0.5 -> red shift 0.25 clipped to 0.2, green 0.5.
    const pixels = [[0.8, 0.2, 0.2, 1], [1, 0, 0, 1]];
    const opposite = await render({ type: 'selective-color', params: { ...inks({ cyan: { 0: 0.5 }, black: { 0: -0.5 } }), mode: 'absolute', ...flag } }, pixels);
    expect(opposite[0]![0]).toBeCloseTo(0.92, 3);
    expect(opposite[0]![1]).toBeCloseTo(0.5, 3);
    const relative = await render({ type: 'selective-color', params: { ...inks({ cyan: { 0: 0.5 } }), mode: 'relative', ...flag } }, pixels);
    expect(relative[0]![0]).toBeCloseTo(0.74, 3);
  }, 60_000);

  it('channel-bound nodes match the TypeScript twin across a colour grid in both modes, and are the identity at zero', async () => {
    for (const relative of [false, true]) {
      const out = await render({ type: 'selective-color', params: { ...every, mode: relative ? 'relative' : 'absolute', ...flag } }, colourful);
      expectPixels(out, colourful.map(channelBound(every, relative)), 2e-4);
    }
    expectPixels(await render({ type: 'selective-color', params: { ...flag } }, colourful), colourful, 2e-4);
  }, 60_000);

  it('nodes without the setting still render the older rule', async () => {
    for (const relative of [false, true]) {
      const out = await render({ type: 'selective-color', params: { ...every, mode: relative ? 'relative' : 'absolute' } }, colourful);
      expectPixels(out, colourful.map(older(every, relative)), 2e-4);
    }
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

describe('the newer rules of Comic, Ripple, Waves and Oil Paint on real WebGL2', () => {
  const wall = Array.from({ length: 96 }, (_, i) => [0.8, 0.55, 0.42].map((c) => c * (0.45 + i / 175)).concat(1));

  it('Comic levels the brightness of a wall and leaves its hue alone', async () => {
    const out = await render({ type: 'comic', params: { levels: 6, edge: 1, brightnessSteps: 1 } }, wall);
    for (const [r, g, b] of out) {
      expect(r! / g!).toBeCloseTo(0.8 / 0.55, 1);
      expect(b! / g!).toBeCloseTo(0.42 / 0.55, 1);
    }
    const before = await render({ type: 'comic', params: { levels: 6, edge: 1 } }, wall);
    expect(before.some(([r, g]) => Math.abs(r! / g! - 0.8 / 0.55) > 0.2)).toBe(true);
  }, 60_000);

  it.each(['ripple', 'waves'] as const)('%s leaves no pixel of a photo empty, and puts no second copy beside a word', async (type) => {
    const params = { amplitude: 6, wavelength: 8 };
    const clear = (pixels: number[][]) => pixels.filter(([, , , a]) => a! < 1).length;
    expect(clear(await render({ type, params }, wall))).toBeGreaterThan(0);
    expect(clear(await render({ type, params: { ...params, mirroredFrame: 1 } }, wall))).toBe(0);
    const word = wall.map((pixel, i) => (i === 0 || i === wall.length - 1 ? [0, 0, 0, 0] : pixel));
    expectPixels(await render({ type, params: { ...params, mirroredFrame: 1 } }, word), await render({ type, params }, word), 1e-6);
  }, 60_000);

  it('Oil Paint with a wide radius takes no color from under clear pixels', async () => {
    const cut = wall.map((_, i) => (i % 7 < 2 ? [1, 0, 1, 0] : [0.3, 0.5, 0.4, 1]));
    for (const radius of [9, 16]) expectPixels(await render({ type: 'oil-paint', params: { radius } }, cut), cut, 0.002);
  }, 60_000);
});
