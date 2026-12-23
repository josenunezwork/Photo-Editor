import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';
import { CHAIN_CASES, chainMask, decodeGoldens, encodeGoldens, PARITY_CASES, parityDifference, parityImage, type ParityGoldens, type ParityImageName } from './adjustmentParity.testFixture';
import goldens from './adjustmentParity.goldens.json';
import chainGoldens from './adjustmentChainParity.goldens.json';

/**
 * Runs the parity cases through the editor's own `OpExecutor` and shaders and compares the recording that the unit test
 * checks the CPU kernels against. After a deliberate shader change, or a new case, record again with
 * `PARITY_RECORD=1 npx vitest run src/lib/automation/generalImage/adjustmentParity.browser.test.ts`, on an Apple GPU
 * (others round half floats the other way, which moves dark sharpened pixels by a few levels).
 */
let host: Awaited<ReturnType<typeof startModuleBrowser>>;
beforeAll(async () => {
  host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
}, 120_000);
afterAll(async () => {
  await host?.close();
}, 60_000);

it('the recorded editor output still is what the shaders draw', async () => {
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
  }, PARITY_CASES.map(({ node, image }) => {
    const { width, height, data } = parityImage(image);
    return { node: { type: node.type, params: { ...node.params }, opacity: node.opacity }, width, height, data: [...data] };
  }));
  await page.close();

  compareOrRecord(PARITY_CASES, rendered, goldens, './adjustmentParity.goldens.json');
}, 120_000);

/** With PARITY_RECORD=1 writes the recording; otherwise fails on a case the shaders no longer draw as recorded. */
function compareOrRecord(cases: readonly { readonly name: string; readonly image: ParityImageName }[], rendered: readonly number[][],
  stored: Readonly<Record<string, string>>, path: string): void {
  const fresh: ParityGoldens = new Map(cases.map(({ name }, i) => [name, Uint8Array.from(rendered[i]!)] as const));
  if (process.env.PARITY_RECORD === '1') {
    writeFileSync(fileURLToPath(new URL(path, import.meta.url)), `${JSON.stringify(encodeGoldens(fresh, cases), null, 1)}\n`);
    return;
  }
  const recorded = decodeGoldens(stored, cases);
  // Another GPU may round a pixel the other way.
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
