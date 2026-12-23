import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { defaultLevelsMap } from '@/engine/ops/registry';
import { CHAIN_CASES, chainMask, decodeGoldens, decodeSoftwareGoldens, encodeGoldens, encodeSoftwareGoldens, NOISE_CASES, PARITY_CASES, parityDifference, parityImage, type ParityGoldens, type ParityImageName } from './adjustmentParity.testFixture';
import goldens from './adjustmentParity.goldens.json';
import chainGoldens from './adjustmentChainParity.goldens.json';
import noiseGoldens from './adjustmentNoise.goldens.json';

/**
 * Runs the parity cases through the editor's own `OpExecutor` and shaders and compares the recording that the unit test
 * checks the CPU kernels against. After a deliberate shader change, or a new case, record again, in this order:
 *   PARITY_RECORD=1 npx vitest run src/lib/automation/generalImage/adjustmentParity.browser.test.ts   (on an Apple GPU)
 *   GIMPSHOP_BROWSER_GPU=0 PARITY_RECORD=1 npx vitest run <the same file>
 * An Apple GPU cuts a result to a half float and Chromium's software renderer, which GitHub runs, rounds it to the
 * nearest. That last bit moves a pixel that sits on a threshold or a hue border to the other side, and Clarity and
 * Sharpen multiply it, so each renderer has its own recording. That rounding is the whole difference: the CPU kernels,
 * switched to round to the nearest, drew every software case within one level. The software recording is kept as the
 * difference from Apple's, so it is made second.
 */
let host: Awaited<ReturnType<typeof startModuleBrowser>>;
let renderer: 'apple' | 'software';

/** Which recording this machine's WebGL answers to. A graphics card with no recording fails: it must not pass unchecked. */
async function rendererKind(): Promise<typeof renderer> {
  const page = await host.browser.newPage();
  const name = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'no WebGL2 renderer name';
  });
  await page.close();
  if (/SwiftShader/i.test(name)) return 'software';
  if (/\bApple\b/.test(name)) return 'apple';
  throw new Error(`No parity recording for the renderer "${name}". Recordings exist for Apple GPUs and for Chromium's `
    + 'software renderer (SwiftShader); add one for this renderer, as the comment above describes.');
}

beforeAll(async () => {
  host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  renderer = await rendererKind();
}, 120_000);
afterAll(async () => {
  await host?.close();
}, 60_000);

/** One adjustment per case, drawn by the editor's own executor and shaders, as the bytes an export writes. */
async function drawByShaders(cases: readonly { readonly image: ParityImageName; readonly node: { readonly type: AdjustmentOpType; readonly params: object; readonly opacity?: number } }[]): Promise<number[][]> {
  const page = await host.browser.newPage();
  await page.goto(host.url);
  const rendered = await page.evaluate(async (jobs) => {
    const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }, registry, color, { Framebuffer }, { Program }, { convertFragmentShader }, { fullscreenVertexShader }] = await Promise.all([
      (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('@/engine/ops/executor')>,
      (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
      (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
      (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      (0, eval)('import("/src/engine/ops/registry.ts")') as Promise<typeof import('@/engine/ops/registry')>,
      (0, eval)('import("/src/lib/marketplace/color.ts")') as Promise<typeof import('@/lib/marketplace/color')>,
      (0, eval)('import("/src/engine/gl/framebuffer.ts")') as Promise<typeof import('@/engine/gl/framebuffer')>,
      (0, eval)('import("/src/engine/gl/program.ts")') as Promise<typeof import('@/engine/gl/program')>,
      (0, eval)('import("/src/engine/Compositor.shaders.ts")') as Promise<typeof import('@/engine/Compositor.shaders')>,
      (0, eval)('import("/src/engine/shaders/common.ts")') as Promise<typeof import('@/engine/shaders/common')>,
    ]);
    const gl = document.createElement('canvas').getContext('webgl2', { premultipliedAlpha: false });
    if (!gl?.getExtension('EXT_color_buffer_float')) throw new Error('WebGL2 float framebuffer unavailable');
    const formats = { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
    const quad = new FullscreenQuad(gl);
    const executor = new OpExecutor(gl, formats, new FboPool(gl, formats), quad);
    const convert = new Program(gl, fullscreenVertexShader, convertFragmentShader);
    return jobs.map(({ node, width, height, data }) => {
      // As `Compositor.uploadPixelsToLayer` opens an 8-bit photo: linear, straight alpha, bottom row first.
      const at = (x: number, y: number) => (y * width + x) * 4;
      const bytes8 = new Texture(gl, { width, height, internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE });
      bytes8.uploadPixels(Uint8Array.from(data));
      const source = new Texture(gl, { width, height, ...formats });
      const layer = new Framebuffer(gl, source);
      layer.bind();
      convert.use();
      bytes8.bind(0);
      convert.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      quad.drawFullscreen(convert);
      layer.destroy();
      bytes8.destroy();
      const adjustment = { ...registry.createAdjustmentNode(node.type), params: node.params as never, opacity: node.opacity ?? 1 };
      const pixels = executor.withExactSpatialOps(() => {
        const result = executor.applyEffects(source, [adjustment], width, height);
        result.framebuffer!.bind();
        const read = new Float32Array(data.length);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, read);
        executor.release(result);
        return read;
      });
      source.destroy();
      const bytes = new Array<number>(data.length);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const from = at(x, height - 1 - y);
          const to = at(x, y);
          for (let c = 0; c < 3; c += 1) bytes[to + c] = color.encodeLinear(pixels[from + c]!);
          bytes[to + 3] = Math.round(Math.max(0, Math.min(1, pixels[from + 3]!)) * 255);
        }
      }
      return bytes;
    });
  }, cases.map(({ node, image }) => {
    const { width, height, data } = parityImage(image);
    return { node: { type: node.type, params: { ...node.params }, opacity: node.opacity }, width, height, data: [...data] };
  }));
  await page.close();
  return rendered;
}

// Keep this test first. Add Noise shares its program with Exposure and others, and once an earlier test has compiled that
// program in this browser, a changed one draws the old speckles here and the change goes unseen.
it('a noise seed still draws the recorded speckles', async ({ skip }) => {
  // The fault this guards against, a program that Apple's compiler rearranges, exists only there. The speckle hash
  // magnifies last bits, so two builds of the software renderer differ from each other and one recording cannot serve both.
  if (renderer !== 'apple') skip('Noise speckles are recorded for Apple GPUs only');
  compareOrRecord(NOISE_CASES, await drawByShaders(NOISE_CASES), noiseGoldens, './adjustmentNoise.goldens.json');
}, 120_000);

it('the recorded editor output still is what the shaders draw', async () => {
  compareOrRecord(PARITY_CASES, await drawByShaders(PARITY_CASES), goldens, './adjustmentParity.goldens.json');
}, 120_000);

const SOFTWARE_GOLDENS = './adjustmentParity.software.goldens.json';

/** With PARITY_RECORD=1 writes the recording; otherwise fails on a case the shaders no longer draw as recorded. */
function compareOrRecord(cases: readonly { readonly name: string; readonly image: ParityImageName }[], rendered: readonly number[][],
  stored: Readonly<Record<string, string>>, path: string): void {
  const fresh: ParityGoldens = new Map(cases.map(({ name }, i) => [name, Uint8Array.from(rendered[i]!)] as const));
  const recording = process.env.PARITY_RECORD === '1';
  if (renderer === 'apple' && recording) {
    writeFileSync(fileURLToPath(new URL(path, import.meta.url)), `${JSON.stringify(encodeGoldens(fresh, cases), null, 1)}\n`);
    return;
  }
  const apple = decodeGoldens(stored, cases);
  const file = fileURLToPath(new URL(SOFTWARE_GOLDENS, import.meta.url));
  if (recording) {
    // The tests share the file; case names do not repeat among them.
    const others = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Record<string, string> : {};
    for (const { name } of cases) delete others[name];
    writeFileSync(file, `${JSON.stringify({ ...others, ...encodeSoftwareGoldens(fresh, apple) }, null, 1)}\n`);
    return;
  }
  const recorded = renderer === 'apple' ? apple : decodeSoftwareGoldens(JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>, apple);
  // A newer chip or driver may round a pixel the other way.
  const moved = cases.filter(({ name }) => parityDifference(fresh.get(name)!, recorded.get(name)!).max > 1).map(({ name }) => name);
  expect(moved).toEqual([]);
}

it('the recorded chains still are what the compositor exports', async () => {
  const page = await host.browser.newPage();
  await page.goto(host.url);
  const rendered = await page.evaluate(async (jobs) => {
    const [{ Compositor }, docs, layers, registry] = await Promise.all([
      (0, eval)('import("/src/engine/Compositor.ts")') as Promise<typeof import('@/engine/Compositor')>,
      (0, eval)('import("/src/model/Document.ts")') as Promise<typeof import('@/model/Document')>,
      (0, eval)('import("/src/model/Layer.ts")') as Promise<typeof import('@/model/Layer')>,
      (0, eval)('import("/src/engine/ops/registry.ts")') as Promise<typeof import('@/engine/ops/registry')>,
    ]);
    const renderer = new Compositor(document.createElement('canvas'));
    const outputs: number[][] = [];
    try {
      for (const { steps, width, height, data, mask } of jobs) {
        const photo = layers.createRasterLayer({ name: 'Photo', width, height });
        renderer.uploadPixelsToLayer(photo.id, width, height, Uint8Array.from(data));
        const adjustments = steps.map(({ node, masked }) => {
          const layer = layers.createAdjustmentLayer({ name: node.type, width, height,
            effects: [{ ...registry.createAdjustmentNode(node.type), params: node.params as never, opacity: node.opacity ?? 1 }] });
          if (masked) {
            layer.hasMask = true;
            renderer.resources.ensureLayerTexture(layer.id, width, height);
            renderer.uploadMaskDataTopDown(layer.id, width, height, Float32Array.from(mask, value => value / 255));
          }
          return layer;
        });
        const model = docs.createDocument({ name: 'Chain', width, height, layers: [photo, ...adjustments] });
        // The readback a full-size export and Keep use.
        const pixels = await renderer.readCompositePixelsSrgbAsync(model, undefined, { exactSpatialOps: true });
        outputs.push([...pixels!.data]);
      }
    } finally {
      renderer.dispose();
    }
    return outputs;
  }, CHAIN_CASES.map(({ steps, image }) => {
    const { width, height, data } = parityImage(image);
    return { steps: steps.map(({ node, masked }) => ({ node: { type: node.type, params: { ...node.params }, opacity: node.opacity }, masked })),
      width, height, data: [...data], mask: [...chainMask(width, height)] };
  }));
  await page.close();
  compareOrRecord(CHAIN_CASES, rendered, chainGoldens, './adjustmentChainParity.goldens.json');
}, 120_000);

it('keeps what an operation stores inside the range of half floats, on any renderer', async () => {
  const page = await host.browser.newPage();
  await page.goto(host.url);
  const levels = defaultLevelsMap();
  const steep = { ...levels.value, lowInput: 0.5, highInput: 0.501, gamma: 0.1, clampInput: false, clampOutput: false };
  const drawn = await page.evaluate(async (nodes) => {
    const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }, registry] = await Promise.all([
      (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('@/engine/ops/executor')>,
      (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
      (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
      (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      (0, eval)('import("/src/engine/ops/registry.ts")') as Promise<typeof import('@/engine/ops/registry')>,
    ]);
    const gl = document.createElement('canvas').getContext('webgl2')!;
    gl.getExtension('EXT_color_buffer_float');
    const formats = { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
    const executor = new OpExecutor(gl, formats, new FboPool(gl, formats), new FullscreenQuad(gl));
    // Half floats: 0x3c00 is 1, 0x3800 0.5, 0x7bff the largest, 0xfbff the smallest, 0x7e00 not a number.
    const [one, half, top, bottom] = [0x3c00, 0x3800, 0x7bff, 0xfbff];
    const range = [top, half, bottom, one, bottom, top, 0, one, one, half, 0, one, top, top, top, half, top, 0, bottom, 0, half, top, half, one];
    const undefinedValue = [0x7e00, half, one, one, half, 0x7e00, 0, half];
    const draw = (node: (typeof nodes)[number], halves: number[]) => {
      const width = halves.length / 4;
      const source = new Texture(gl, { width, height: 1, ...formats });
      source.uploadPixels(Uint16Array.from(halves));
      const result = executor.applyEffects(source, [{ ...registry.createAdjustmentNode(node.type), params: node.params as never }], width, 1);
      result.framebuffer!.bind();
      const read = new Float32Array(halves.length);
      gl.readPixels(0, 0, width, 1, gl.RGBA, gl.FLOAT, read);
      executor.release(result);
      source.destroy();
      // Not JSON numbers: null would hide which of infinity and not-a-number came back.
      return Array.from(read, String);
    };
    return nodes.map(node => ({ range: draw(node, range), undefinedValue: node.pointwise ? draw(node, undefinedValue) : [] }));
  }, ([
    ['exposure', { exposure: 8 }, true],
    ['exposure', { exposure: 2, blackLevel: 0.5 }, true],
    ['levels', { space: 'linear', levels: { ...levels, value: steep } }, true],
    // Infinity times this flat output range would not be a number.
    ['levels', { space: 'linear', levels: { ...levels, red: steep, value: { ...steep, lowOutput: 0.5, highOutput: 0.5 } } }, true],
    ['vignette', { amount: 1, midpoint: 0, feather: 0.01 }, true],
    ['unsharp-mask', { stdDev: 1, scale: 10 }, false],
    ['clarity', { amount: 1, radius: 2 }, false],
    ['shadows-highlights', { shadows: 1, highlights: 1, radius: 1 }, false],
    ['shadows-highlights', { shadows: -1, highlights: -1, radius: 1 }, false],
  ] as const).map(([type, params, pointwise]) => ({ type, params, pointwise })));
  await page.close();

  expect(drawn).toHaveLength(9);
  const bad = drawn.flatMap((result, i) => [...result.range, ...result.undefinedValue].filter(value => !(Math.abs(Number(value)) <= 65504)).map(value => `${i}: ${value}`));
  expect(bad).toEqual([]);
  // White at half black and two stops, and the transparent pixel: its alpha stays 0.
  expect(drawn[0]!.range.slice(8, 12).map(Number)).toEqual([256, 128, 0, 1]);
  expect(drawn[1]!.range.slice(8, 12).map(Number)).toEqual([65504, 0, -65504, 1]);
  expect(drawn.map(result => Number(result.range[19]))).toEqual(drawn.map(() => 0));
}, 120_000);
