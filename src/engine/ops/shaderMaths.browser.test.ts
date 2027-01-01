import type { Browser, Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdjustmentNode, AdjustmentParamValue } from '@/model/AdjustmentNode';
import { startModuleBrowser } from '@/test/moduleBrowser';
import { selectiveColorChannelBoundPixel } from '@/engine/shaders/ops/color';
import { applyAdjustmentNodeToRaster } from '@/lib/automation/generalImage/layerProgramAdjustments';
import { parseEffects } from '@/lib/project/gimpshop';
import { OTHER_COLORS, SKIN_TONES, olderVibrance } from './vibrance.fixtures';
import { vibranceColorfulness } from './curveMath';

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
      pool.dispose();
      quad.destroy();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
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

describe('Vibrance on skin on real WebGL2', () => {
  it('draws stored nodes as before, and new ones by the rule of the CPU', async () => {
    const colors = [...SKIN_TONES, ...OTHER_COLORS].map((rgb) => rgb.map((c) => c / 255)), pixels = colors.map((rgb) => [...rgb, 1]);
    for (const vibrance of [-0.6, 0.5, 1]) {
      const params = { vibrance, saturation: 0.1 };
      expectPixels((await render({ type: 'vibrance', params }, pixels)).map((pixel) => pixel.slice(0, 3)), colors.map((rgb) => olderVibrance(rgb, vibrance, 0.1)), 1e-3);
      const even = colors.map(([r, g, b]) => {
        const luma = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!, grow = 1.1 + vibrance * (1 - vibranceColorfulness(r!, g!, b!, true));
        return [r!, g!, b!].map((c) => Math.min(1, Math.max(0, luma + (c - luma) * grow)));
      });
      expectPixels((await render({ type: 'vibrance', params: { ...params, evenSkin: 1 } }, pixels)).map((pixel) => pixel.slice(0, 3)), even, 1e-3);
    }
  }, 60_000);
});

describe('Hue-Saturation smooth ranges on real WebGL2', () => {
  // Verbatim pre-change shader (main at d07e266e6a); __COMMON__ is filled in the page.
  const legacyHueSaturationShader = [
    '#version 300 es', 'precision highp float;', 'precision highp sampler2D;', 'const float EPSILON = 1e-6;', 'in vec2 vUv;',
    'uniform sampler2D uSource;', 'uniform float uHue[7];', 'uniform float uSaturation[7];', 'uniform float uLightness[7];',
    'uniform float uOverlap;', 'out vec4 outColor;', '__COMMON__',
    'vec3 rgb2hsl(vec3 c) { float mx = max(c.r, max(c.g, c.b)); float mn = min(c.r, min(c.g, c.b)); float L = (mx + mn) * 0.5; float h = 0.0; float s = 0.0; float d = mx - mn; if (d > EPSILON) { float sum = mx + mn; s = (L > 0.5) ? d / (2.0 - sum) : d / sum; if (mx == c.r) h = (c.g - c.b) / d + ((c.g < c.b) ? 6.0 : 0.0); else if (mx == c.g) h = (c.b - c.r) / d + 2.0; else h = (c.r - c.g) / d + 4.0; h /= 6.0; } return vec3(h, s, L); }',
    'float hue2cpn(float p, float q, float h) { if (h < 0.0) h += 1.0; if (h > 1.0) h -= 1.0; if (h < 1.0 / 6.0) return p + (q - p) * 6.0 * h; if (h < 1.0 / 2.0) return q; if (h < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - h) * 6.0; return p; }',
    'vec3 hsl2rgb(vec3 hsl) { float h = fract(hsl.x); float s = hsl.y; float L = hsl.z; if (s < 1e-7) return vec3(L); float q = (L < 0.5) ? L * (1.0 + s) : L + s - L * s; float p = 2.0 * L - q; return vec3(hue2cpn(p, q, h + 1.0 / 3.0), hue2cpn(p, q, h), hue2cpn(p, q, h - 1.0 / 3.0)); }',
    'vec3 hueSaturation(vec3 hsl) { float h6 = hsl.x * 6.0; int prim = 0; int sec = 0; float pI = 1.0; float sI = 0.0; bool useSec = false; for (int n = 0; n < 7; n++) { float thr = float(n) + 0.5; if (h6 < thr + uOverlap) { prim = n; if (uOverlap > 0.0 && h6 > thr - uOverlap) { useSec = true; sec = n + 1; sI = (h6 - thr + uOverlap) / (2.0 * uOverlap); pI = 1.0 - sI; } break; } } int pr = (prim % 6) + 1; int sr = (sec % 6) + 1; float hv = useSec ? (uHue[pr] * pI + uHue[sr] * sI) : uHue[pr]; float H = fract(hsl.x + (uHue[0] + hv) * 0.5); float S = clamp(hsl.y * (1.0 + uSaturation[0] + uSaturation[pr]), 0.0, 1.0); float lv = uLightness[0] + uLightness[pr]; float L = (lv < 0.0) ? hsl.z * (lv + 1.0) : hsl.z + lv * (1.0 - hsl.z); return vec3(H, S, L); }',
    'void main() { vec4 source = texture(uSource, vUv); vec3 rgb = linear_to_srgb(clamp(source.rgb, 0.0, 1.0)); rgb = hsl2rgb(hueSaturation(rgb2hsl(rgb))); outColor = vec4(srgb_to_linear(clamp(rgb, 0.0, 1.0)), source.a); }',
  ].join('\n');

  const allSeven = {
    hue: [0.05, 0.12, -0.18, 0.25, -0.08, 0.15, -0.22],
    saturation: [0.08, -0.45, 0.35, 0.55, -0.3, 0.4, -0.5],
    lightness: [-0.04, 0.15, -0.2, 0.25, -0.15, -0.35, 0.2],
  };

  const cube4096 = (): Uint8Array => {
    const data = new Uint8Array(64 * 64 * 4);
    let idx = 0;
    for (let r = 0; r < 16; r++) for (let g = 0; g < 16; g++) for (let b = 0; b < 16; b++) {
      data[idx++] = Math.round((r * 255) / 15);
      data[idx++] = Math.round((g * 255) / 15);
      data[idx++] = Math.round((b * 255) / 15);
      data[idx++] = 255;
    }
    return data;
  };

  it('matches the CPU processor within 1/255 across 4,096 colors in both modes, and keeps the old rule bit-for-bit', async () => {
    const rgba = cube4096();
    const savedBefore = parseEffects(JSON.parse(JSON.stringify([{
      id: 'saved-old', type: 'hue-saturation', enabled: true, opacity: 1, params: { ...allSeven, overlap: 0.35 },
    }])))[0]!;
    expect(savedBefore.params).not.toHaveProperty('smoothRanges');

    const gpu = await page.evaluate(async ({ bytes, allSeven, legacy, savedBefore }) => {
      const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Program }, { Texture }, { createAdjustmentNode }, common, color] = await Promise.all([
        (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('@/engine/ops/executor')>,
        (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
        (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
        (0, eval)('import("/src/engine/gl/program.ts")') as Promise<typeof import('@/engine/gl/program')>,
        (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
        (0, eval)('import("/src/engine/ops/registry.ts")') as Promise<typeof import('@/engine/ops/registry')>,
        (0, eval)('import("/src/engine/shaders/common.ts")') as Promise<typeof import('@/engine/shaders/common')>,
        (0, eval)('import("/src/lib/marketplace/color.ts")') as Promise<typeof import('@/lib/marketplace/color')>,
      ]);
      const width = 64, height = 64;
      const gl = document.createElement('canvas').getContext('webgl2', { premultipliedAlpha: false, antialias: false });
      if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('Required WebGL2 storage unavailable');
      gl.disable(gl.BLEND);
      gl.disable(gl.DITHER);
      const formats = { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
      const pool = new FboPool(gl, formats), quad = new FullscreenQuad(gl), executor = new OpExecutor(gl, formats, pool, quad);
      // Match the editor's RGBA16F layer storage (exact 10-bit half floats) so both GPU and CPU read identical texels across drivers.
      const halfTable = Float32Array.from({ length: 256 }, (_, i) => color.SRGB8_TO_LINEAR[i]!);
      const halfBits = new Int32Array(halfTable.buffer);
      for (let i = 0; i < halfBits.length; i++) halfBits[i] = halfBits[i]! & -8192;
      const linear = new Float32Array(bytes.length);
      for (let i = 0; i < bytes.length; i += 4) {
        linear[i] = halfTable[bytes[i]!]!; linear[i + 1] = halfTable[bytes[i + 1]!]!; linear[i + 2] = halfTable[bytes[i + 2]!]!; linear[i + 3] = 1;
      }
      const source = new Texture(gl, { width, height, ...formats });
      source.uploadPixels(linear, gl.RGBA, gl.FLOAT);
      const legacyProg = new Program(gl, common.fullscreenVertexShader, legacy.replace('__COMMON__', common.colorManagementGLSL));
      const base = createAdjustmentNode('hue-saturation');
      const runNode = (node: AdjustmentNode) => {
        const out = executor.applyEffects(source, [node], width, height, null);
        out.framebuffer!.bind();
        const px = new Float32Array(bytes.length);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, px);
        executor.release(out);
        return px;
      };
      const runLegacy = (overlap: number) => {
        const target = pool.acquire(width, height);
        target.bind();
        legacyProg.use();
        source.bind(0);
        legacyProg.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        legacyProg.setUniform('uHue', { kind: 'floatArray', value: Float32Array.from(allSeven.hue) });
        legacyProg.setUniform('uSaturation', { kind: 'floatArray', value: Float32Array.from(allSeven.saturation) });
        legacyProg.setUniform('uLightness', { kind: 'floatArray', value: Float32Array.from(allSeven.lightness) });
        legacyProg.setUniform('uOverlap', overlap);
        quad.drawFullscreen(legacyProg);
        const px = new Float32Array(bytes.length);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, px);
        pool.release(target);
        return px;
      };
      const results: Array<{ overlap: number; smooth: boolean; bytes: number[]; legacyBitDiffs: number }> = [];
      try {
        for (const overlap of [0, 0.35, 1]) {
          const legacyPx = runLegacy(overlap);
          for (const smooth of [false, true]) {
            const node: AdjustmentNode = overlap === 0.35 && !smooth
              ? savedBefore
              : { ...base, id: 'hs', enabled: true, params: { ...base.params, ...allSeven, overlap, ...(smooth ? { smoothRanges: 1 } : {}) } };
            const px = runNode(node);
            let legacyBitDiffs = 0;
            if (!smooth) {
              for (let i = 0; i < px.length; i++) if (!Object.is(px[i], legacyPx[i])) legacyBitDiffs++;
            }
            results.push({ overlap, smooth, bytes: Array.from(px, (v, i) => (i % 4 === 3 ? Math.round(v * 255) : color.encodeLinear(v))), legacyBitDiffs });
          }
        }
        return results;
      } finally {
        legacyProg.destroy();
        source.destroy();
        pool.dispose();
        quad.destroy();
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
    }, { bytes: Array.from(rgba), allSeven, legacy: legacyHueSaturationShader, savedBefore });

    for (const row of gpu) {
      if (!row.smooth) expect(row.legacyBitDiffs).toBe(0);
      const params = row.overlap === 0.35 && !row.smooth
        ? savedBefore.params
        : { ...allSeven, overlap: row.overlap, ...(row.smooth ? { smoothRanges: 1 } : {}) };
      const cpu = applyAdjustmentNodeToRaster({ width: 64, height: 64, data: rgba }, { x: 0, y: 0, width: 64, height: 64 }, null, {
        type: 'hue-saturation', params,
      });
      let worst = 0;
      for (let i = 0; i < rgba.length; i++) worst = Math.max(worst, Math.abs(row.bytes[i]! - cpu.data[i]!));
      expect(worst, `overlap=${row.overlap} smooth=${row.smooth}`).toBeLessThanOrEqual(1);
    }
  }, 60_000);

  it('keeps every neighbor step across a 3,600 px 0..360 degree hue sweep (including the 0 degree seam) at most 3 of 255', async () => {
    const cases: ReadonlyArray<Record<string, number[]>> = [
      { saturation: [0, -1, 0, 0, 0, 0, 0] },
      { saturation: [0, 0, 0, 0.6, 0, 0, 0] },
      { lightness: [0, 0, 0, 0, 0, -0.4, 0] },
    ];
    const rows = await page.evaluate(async ({ cases }) => {
      const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }, { createAdjustmentNode }, hsl, color] = await Promise.all([
        (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('@/engine/ops/executor')>,
        (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
        (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
        (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
        (0, eval)('import("/src/engine/ops/registry.ts")') as Promise<typeof import('@/engine/ops/registry')>,
        (0, eval)('import("/src/lib/color/hsl.ts")') as Promise<typeof import('@/lib/color/hsl')>,
        (0, eval)('import("/src/lib/color/color.ts")') as Promise<typeof import('@/lib/color/color')>,
      ]);
      const width = 3600, height = 1;
      const gl = document.createElement('canvas').getContext('webgl2', { premultipliedAlpha: false, antialias: false });
      if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('Required WebGL2 storage unavailable');
      gl.disable(gl.BLEND);
      const formats = { internalFormat: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT };
      const pool = new FboPool(gl, formats), quad = new FullscreenQuad(gl), executor = new OpExecutor(gl, formats, pool, quad);
      const base = createAdjustmentNode('hue-saturation');
      const px = new Float32Array(width * 4);
      const bytes = new Uint8Array(width * 3);
      const runJump = (source: InstanceType<typeof Texture>, params: Record<string, AdjustmentParamValue>) => {
        const out = executor.applyEffects(source, [{ ...base, id: 'hs', enabled: true, params: { ...base.params, ...params } }], width, height, null);
        out.framebuffer!.bind();
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, px);
        executor.release(out);
        for (let x = 0; x < width; x++) {
          bytes[x * 3] = Math.round(color.linearToSrgbChannel(px[x * 4]!) * 255);
          bytes[x * 3 + 1] = Math.round(color.linearToSrgbChannel(px[x * 4 + 1]!) * 255);
          bytes[x * 3 + 2] = Math.round(color.linearToSrgbChannel(px[x * 4 + 2]!) * 255);
        }
        let maxStep = 0, seamStep = 0;
        for (let x = 0; x < width; x++) {
          const nx = (x + 1) % width;
          for (let c = 0; c < 3; c++) {
            const d = Math.abs(bytes[nx * 3 + c]! - bytes[x * 3 + c]!);
            if (d > maxStep) maxStep = d;
            if (x === width - 1 && d > seamStep) seamStep = d;
          }
        }
        return { maxStep, seamStep };
      };
      const linear = new Float32Array(width * 4);
      const results: Array<{ sat: number; caseIndex: number; smoothMax: number; smoothSeam: number; legacyMax: number }> = [];
      try {
        for (const sat of [0.3, 0.6, 0.9]) {
          for (let x = 0; x < width; x++) {
            const hsv = hsl.colorFromChannels([(x * 360) / width, sat * 100, 50], 'hsl', { h: 0, s: 0, v: 0 });
            const rgb = color.hsvToRgb(hsv.h, hsv.s, hsv.v);
            linear[x * 4] = color.srgbToLinear(rgb.r);
            linear[x * 4 + 1] = color.srgbToLinear(rgb.g);
            linear[x * 4 + 2] = color.srgbToLinear(rgb.b);
            linear[x * 4 + 3] = 1;
          }
          const source = new Texture(gl, { width, height, ...formats });
          source.uploadPixels(linear, gl.RGBA, gl.FLOAT);
          try {
            cases.forEach((params, caseIndex) => {
              const smooth = runJump(source, { ...params, smoothRanges: 1 });
              const legacy = runJump(source, params);
              results.push({ sat, caseIndex, smoothMax: smooth.maxStep, smoothSeam: smooth.seamStep, legacyMax: legacy.maxStep });
            });
          } finally {
            source.destroy();
          }
        }
        return results;
      } finally {
        pool.dispose();
        quad.destroy();
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
    }, { cases });
    for (const row of rows) {
      expect(row.smoothMax, `sat=${row.sat} case=${row.caseIndex}`).toBeLessThanOrEqual(3);
      expect(row.smoothSeam, `sat=${row.sat} case=${row.caseIndex} seam`).toBeLessThanOrEqual(3);
      expect(row.legacyMax, `sat=${row.sat} case=${row.caseIndex} legacy`).toBeGreaterThan(10);
    }
  }, 60_000);
});
