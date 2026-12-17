import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';

type Route = 'whole' | 'window';
interface Frames { readonly draft: number[]; readonly normal: number[]; readonly area: number; readonly cropped: boolean; readonly scale: number }

/**
 * A zoomed-out Ask draft must show a photo as the canvas shows the same photo: same detail, no steps, no rims.
 * The canvas averages the area under each screen pixel; the draft shrinks each layer first, then draws at 1:1.
 */
describe('Ask draft shrink', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  // Draws `pattern` at width x height, renders the canvas and the draft at `zoom` with whole-pixel pan, and returns
  // the rows inside the photo (sRGB, top-down) for both, plus how many draft-downsample draws ran.
  async function frames(input: { pattern: 'noise' | 'edge' | 'lines'; width: number; height: number; zoom: number; mask?: boolean; backing?: boolean }): Promise<Frames> {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      return await page.evaluate(async ({ pattern, width, height, zoom, mask, backing }) => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('./Compositor');
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        // Optional so the same test reads main's pixels too, where the module does not exist.
        const downsample = await ((0, eval)('import("/src/engine/gl/draftDownsample.ts")') as Promise<Partial<typeof import('./gl/draftDownsample')>>).catch(() => ({}) as Partial<typeof import('./gl/draftDownsample')>);
        const CANVAS_W = 400, CANVAS_H = 300;
        const canvas = document.createElement('canvas'); canvas.width = CANVAS_W; canvas.height = CANVAS_H;
        const renderer = new engine.Compositor(canvas);
        const gl = canvas.getContext('webgl2')!;
        let area = 0;
        const proto = downsample.DraftDownsampler?.prototype as { draw?: (...args: unknown[]) => void } | undefined;
        const draw = proto?.draw;
        if (proto && draw) proto.draw = function (this: unknown, ...args: unknown[]) { area += 1; return draw.apply(this, args); };
        let seed = 12345;
        const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
        const image = document.createElement('canvas'); image.width = width; image.height = height;
        const context = image.getContext('2d')!;
        const pixels = context.createImageData(width, height);
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const i = (y * width + x) * 4;
            let value = 255, alpha = 255;
            if (pattern === 'noise') value = random() < 0.5 ? 0 : 255;
            // Clear and black left of column 802, opaque white from it: a cut-out edge over white.
            else if (pattern === 'edge') { value = x < 802 ? 0 : 255; alpha = x < 802 ? 0 : 255; }
            else value = x % 7 === 0 || (x + y) % 11 === 0 ? 0 : 255;
            pixels.data[i] = value; pixels.data[i + 1] = value; pixels.data[i + 2] = value; pixels.data[i + 3] = alpha;
          }
        }
        context.putImageData(pixels, 0, 0);
        const list = [];
        if (backing) {
          const white = layers.createRasterLayer({ id: 'white', name: 'white', width, height });
          const fill = document.createElement('canvas'); fill.width = 4; fill.height = 4;
          const fillContext = fill.getContext('2d')!; fillContext.fillStyle = '#fff'; fillContext.fillRect(0, 0, 4, 4);
          renderer.uploadScaledImageToLayer(white.id, fill, width, height);
          list.push(white);
        }
        const photo = layers.createRasterLayer({ id: 'photo', name: 'photo', width, height, hasMask: mask === true });
        renderer.uploadImageToLayer(photo.id, image);
        if (mask) {
          // The mask carries the fine lines; the photo under it is flat mid grey.
          const flat = document.createElement('canvas'); flat.width = width; flat.height = height;
          const flatContext = flat.getContext('2d')!; flatContext.fillStyle = '#808080'; flatContext.fillRect(0, 0, width, height);
          renderer.uploadImageToLayer(photo.id, flat);
          const coverage = new Float32Array(width * height);
          for (let i = 0; i < coverage.length; i += 1) coverage[i] = pixels.data[i * 4]! / 255;
          renderer.uploadMaskDataTopDown(photo.id, width, height, coverage);
        }
        list.push(photo);
        const model = docs.createDocument({ name: 'draft shrink', width, height, layers: list });
        const viewport = { zoom, panX: 0, panY: 0 };
        const size = { width: CANVAS_W, height: CANVAS_H, dpr: 1 };
        const visibleW = Math.min(CANVAS_W, Math.floor(width * zoom)), visibleH = Math.min(CANVAS_H, Math.floor(height * zoom));
        const read = () => {
          const out = new Uint8Array(CANVAS_W * CANVAS_H * 4);
          gl.readPixels(0, 0, CANVAS_W, CANVAS_H, gl.RGBA, gl.UNSIGNED_BYTE, out);
          const rows: number[] = [];
          for (let y = 0; y < visibleH; y += 1) {
            const row = (CANVAS_H - 1 - y) * CANVAS_W * 4;
            for (let x = 0; x < visibleW; x += 1) rows.push(out[row + x * 4]!);
          }
          return rows;
        };
        try {
          renderer.render(model, viewport, size);
          const normal = read();
          renderer.renderDraftPreview(model, viewport, size);
          const draft = read();
          const internals = renderer as unknown as { askDraftWindow: { cropped: boolean } | null; askDraftScale: number };
          return { draft, normal, area, cropped: internals.askDraftWindow?.cropped === true, scale: internals.askDraftScale };
        } finally {
          if (proto && draw) proto.draw = draw;
          renderer.dispose();
        }
      }, input);
    } finally {
      await page.close();
    }
  }

  const meanDifference = (a: readonly number[], b: readonly number[]) => a.reduce((sum, value, i) => sum + Math.abs(value - b[i]!), 0) / a.length;
  const spread = (values: readonly number[]) => {
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
  };

  it.each<[Route, number, number, number]>([
    ['whole', 1600, 1200, 0.25],
    // 1693 x 1123 at 0.69 is 1168.17 x 774.87: the draft rounds to whole pixels and the photo layer must follow.
    ['whole', 1693, 1123, 0.69],
    // Large enough that the draft draws only the visible region; 0.4 so samples do not fall on texel corners.
    ['window', 4800, 3200, 0.4],
  ])('keeps fine detail as the canvas shows it on the %s route', async (route, width, height, zoom) => {
    const noise = await frames({ pattern: 'noise', width, height, zoom });
    expect(noise.cropped).toBe(route === 'window');
    expect(noise.scale).toBeCloseTo(zoom, 6);
    // One sample per pixel left random dots twice as contrasty as the canvas's average of the same area.
    expect(spread(noise.draft) / spread(noise.normal)).toBeLessThan(1.1);
    expect(meanDifference(noise.draft, noise.normal)).toBeLessThan(2);
    const lines = await frames({ pattern: 'lines', width, height, zoom });
    expect(meanDifference(lines.draft, lines.normal)).toBeLessThan(2);
    expect(lines.area).toBeGreaterThan(0);
  }, 120_000);

  it('adds no dark rim where a cut-out turns clear', async () => {
    // At a quarter size draft column 200 covers photo columns 800-803; the canvas shows it white over white.
    const edge = await frames({ pattern: 'edge', width: 1600, height: 1200, zoom: 0.25, backing: true });
    const column = (rows: readonly number[], x: number) => rows.filter((_, i) => i % 400 === x);
    expect(Math.min(...column(edge.normal, 200))).toBeGreaterThanOrEqual(254);
    expect(Math.min(...column(edge.draft, 200))).toBeGreaterThanOrEqual(254);
  }, 120_000);

  it('shrinks a mask on the same grid and with the same average as the colour', async () => {
    const masked = await frames({ pattern: 'lines', width: 1600, height: 1200, zoom: 0.25, mask: true, backing: true });
    expect(meanDifference(masked.draft, masked.normal)).toBeLessThan(2);
  }, 120_000);

  it('leaves a draft at 100% on the one-sample copy, equal to the canvas', async () => {
    const full = await frames({ pattern: 'noise', width: 1600, height: 1200, zoom: 1 });
    expect(full.area).toBe(0);
    expect(full.draft).toEqual(full.normal);
  }, 120_000);
});
