import { type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { launchModuleBrowser } from '@/test/moduleBrowser';
import { startModuleBrowserServer } from '@/test/moduleBrowserServer';

type RGB = [number, number, number];
type Params = AdjustmentNode['params'];
/** One picture of a product standing in its own shadow, made in the page at any size. `cover` is the product's share, `light` what the shadow leaves. */
interface Scene { size: number; rgba: Uint8Array; cover: Float32Array; light: Float32Array }
interface Frame { glOriginX: number; glOriginY: number; fullWidth: number; fullHeight: number }
interface Harness {
  lin(value: number): number;
  byte(value: number): number;
  scene(size: number, kind: 'crisp' | 'fur', product: RGB, floor: RGB): Scene;
  /** What an ideal cut-out gives on `fill`. */
  ideal(scene: Scene, product: RGB, fill: RGB): Float32Array;
  render(rgba: Uint8Array, mask: Uint8Array, size: number, fill: RGB, params: Params, window?: readonly [number, number, number, number], transparent?: boolean): Uint8Array;
}
declare global { interface Window { fillHarness: Harness } }

/** Installs the scene painter and the app's own fill pass, composited through its mask as the compositor does. */
async function install(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }] = await Promise.all([
      (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('./executor')>,
      (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
      (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
      (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
    ]);
    const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const byte = (v: number) => { const c = Math.max(0, Math.min(1, v)); return 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055); };
    const gl = document.createElement('canvas').getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false });
    if (!gl?.getExtension('EXT_color_buffer_float')) throw new Error('Required WebGL2 storage unavailable');
    gl.getExtension('OES_texture_float_linear');
    gl.disable(gl.BLEND);
    const formats = { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
    const pool = new FboPool(gl, formats), executor = new OpExecutor(gl, formats, pool, new FullscreenQuad(gl));
    window.fillHarness = {
      lin, byte,
      scene(size, kind, product, floor) {
        const f = size / 1000, cover = new Float32Array(size * size), light = new Float32Array(size * size), rgba = new Uint8Array(size * size * 4);
        let seed = 5;
        const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
        const well = (x: number, y: number, cx: number, cy: number, rx: number, ry: number, depth: number) => 1 - depth * Math.exp(-(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2));
        for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
          const i = y * size + x, u = (x + 0.5) / f, v = (y + 0.5) / f;
          if (kind === 'crisp') {
            const foot = 730 + 26 * Math.sqrt(Math.max(0, 1 - ((u - 470) / 190) ** 2));
            cover[i] = Math.max(0, Math.min(1, Math.min(u - 280, 660 - u, v - 250, foot - v) * f + 0.5));
            // Wide and soft to the right, with a few much darker pixels where the foot meets the floor.
            light[i] = well(u, v, 610, 752, 210, 42, 0.35) * (1 - 0.5 * Math.exp(-Math.max(0, v - foot) / 4.5) * (Math.abs(u - 470) < 190 ? 1 - ((u - 470) / 190) ** 2 : 0));
          } else {
            cover[i] = Math.max(0, Math.min(1, (230 - Math.hypot(u - 500, v - 500)) * f + 0.5));
            light[i] = well(u, v, 540, 745, 240, 42, 0.45);
          }
        }
        if (kind === 'fur') for (let n = 0; n < 700; n += 1) {
          const turn = random() * 6.2832, bend = 0.4 * (random() - 0.5), length = 14 + random() * 46, half = (0.5 + random() * 1.1) * Math.sqrt(f);
          for (let t = 0; t < length; t += 0.4 / f) {
            const a = turn + bend * t / 60, x = (500 + (226 + t) * Math.cos(a)) * f, y = (500 + (226 + t) * Math.sin(a)) * f, k = half * (1 - t / length * 0.6), reach = Math.ceil(half) + 1;
            for (let dy = -reach; dy <= reach; dy += 1) for (let dx = -reach; dx <= reach; dx += 1) {
              const px = Math.round(x) + dx, py = Math.round(y) + dy, i = py * size + px;
              cover[i] = Math.max(cover[i]!, Math.max(0, Math.min(1, k - Math.hypot(px - x, py - y) + 0.5)) * 0.9);
            }
          }
        }
        for (let i = 0; i < size * size; i += 1) {
          const grain = (random() - 0.5) * 3;
          for (let c = 0; c < 3; c += 1) rgba[i * 4 + c] = Math.max(0, Math.min(255, Math.round(byte(lin(product[c]!) * cover[i]! + lin(floor[c]!) * light[i]! * (1 - cover[i]!)) + grain)));
          rgba[i * 4 + 3] = 255;
        }
        return { size, rgba, cover, light };
      },
      ideal({ cover, light }, product, fill) {
        const out = new Float32Array(cover.length * 3);
        for (let i = 0; i < cover.length; i += 1) for (let c = 0; c < 3; c += 1) out[i * 3 + c] = byte(lin(product[c]!) * cover[i]! + lin(fill[c]!) * light[i]! * (1 - cover[i]!));
        return out;
      },
      render(rgba, mask, size, fill, params, window = [0, 0, size, size], transparent = false) {
        const [left, top, width, height] = window, colour = new Float32Array(width * height * 4), share = new Float32Array(width * height * 4);
        // Textures hold the bottom row first.
        for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
          const from = (top + height - 1 - y) * size + left + x, to = (y * width + x) * 4;
          for (let c = 0; c < 3; c += 1) colour[to + c] = lin(rgba[from * 4 + c]!);
          colour[to + 3] = 1;
          share[to] = mask[from]! / 255;
        }
        const source = new Texture(gl, { width, height, ...formats, filter: gl.LINEAR }), coverage = new Texture(gl, { width, height, ...formats, filter: gl.LINEAR });
        source.uploadPixels(colour, gl.RGBA, gl.FLOAT); coverage.uploadPixels(share, gl.RGBA, gl.FLOAT);
        const node: AdjustmentNode = { id: 'fill', type: 'color-fill', enabled: true,
          params: { color: `#${fill.map(v => v.toString(16).padStart(2, '0')).join('')}`, opacity: 1, subjectSafeMask: true, ...(transparent ? { transparent: true } : {}), ...params } };
        const frame: Frame | null = width === size && height === size ? null : { glOriginX: left, glOriginY: size - top - height, fullWidth: size, fullHeight: size };
        executor.setDocumentCoordFrame(frame);
        const result = executor.applyEffects(source, [node], width, height, coverage), drawn = new Float32Array(width * height * 4);
        result.framebuffer!.bind();
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, drawn);
        executor.release(result); executor.setDocumentCoordFrame(null); source.destroy(); coverage.destroy();
        if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL error');
        const out = new Uint8Array(width * height * 4);
        for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
          const from = (y * width + x) * 4, to = ((height - 1 - y) * width + x) * 4, m = transparent ? 1 : share[from]!;
          for (let c = 0; c < 3; c += 1) out[to + c] = Math.round(byte(colour[from + c]! * (1 - m) + drawn[from + c]! * m));
          out[to + 3] = Math.round(255 * drawn[from + 3]!);
        }
        return out;
      },
    };
  });
}

describe('a background fill laid through a mask that carries a shadow', () => {
  let browser: Browser, page: Page;
  let host: Awaited<ReturnType<typeof startModuleBrowserServer>>;
  beforeAll(async () => {
    host = await startModuleBrowserServer();
    try { browser = await launchModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }
    catch (error) { await host.server.close(); throw error; }
    page = await browser.newPage();
    await page.goto(host.url);
    await install(page);
  }, 180_000);
  afterAll(async () => { try { await browser?.close(); } finally { await host?.server.close(); } }, 180_000);

  it.each([['pink', [225, 120, 150]], ['light blue', [160, 190, 235]], ['near black', [20, 20, 20]]] as [string, RGB][])('is kept at 9 megapixels as the preview showed it, on %s', async (_, fill) => {
    const found = await page.evaluate(async fill => {
      const { createSubjectBackgroundPreparation } = await ((0, eval)('import("/src/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation.ts")') as Promise<typeof import('@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation')>);
      const { scene, render, lin, byte } = window.fillHarness, clay: RGB = [168, 92, 64], cream: RGB = [228, 220, 207];
      const full = scene(3000, 'crisp', clay, cream), small = scene(1500, 'crisp', clay, cream), signal = new AbortController().signal;
      const matte = (picture: Scene) => Uint8Array.from(picture.cover, v => Math.round(v * 255));
      const source = { identity: {}, width: 3000, height: 3000, revision: 1, sourceTier: 'S1' as const };
      const preparation = createSubjectBackgroundPreparation({
        read: () => source, capture: () => null, capturePreview: () => ({ width: 1500, height: 1500, data: small.rgba }),
        cutout: async () => ({ alpha: matte(small), method: 'plain-background', faceGrid: null }), refineFull: async () => matte(full), refineFullFromSource: async () => matte(full),
      });
      const draft = await preparation.getReplacementBackgroundDraft(signal), keep = await preparation.getReplacementBackground(signal);
      if (!draft || !keep) throw new Error('No replacement mask');
      const shown = render(small.rgba, draft.alpha, 1500, fill, { ...draft.floorShadow }), kept = render(full.rgba, keep, 3000, fill, { ...draft.floorShadow });
      let furthest = 0, pale = 0, shaded = 0, total = 0;
      for (let y = 2; y < 1498; y += 1) for (let x = 2; x < 1498; x += 1) {
        const i = y * 1500 + x;
        // Floor in shadow, clear of the product's own edge.
        if (small.light[i]! > 0.97 || [0, -2, 2, -3000, 3000].some(d => small.cover[i + d]! > 0)) continue;
        total += 1;
        let off = 0;
        for (let c = 0; c < 3; c += 1) {
          let sum = 0;
          for (const d of [0, 1, 3000, 3001]) { const value = kept[((y * 2) * 3000 + x * 2 + d) * 4 + c]!; sum += value; if (value > fill[c]! + 2) pale += 1; }
          off = Math.max(off, Math.abs(sum / 4 - shown[i * 4 + c]!));
        }
        furthest = Math.max(furthest, off);
        if (byte(lin(fill[0]) * small.light[i]!) < fill[0] - 8 && shown[i * 4]! < fill[0] - 4) shaded += 1;
      }
      return { furthest, pale, shaded: shaded / total };
    }, fill);
    expect(found.pale).toBe(0);
    expect(found.furthest).toBeLessThan(4);
    if (fill[0] > 100) expect(found.shaded).toBeGreaterThan(0.1);
  }, 180_000);

  it.each([['brown', [92, 62, 44]], ['grey', [130, 130, 132]], ['blond', [205, 170, 118]]] as [string, RGB][])('keeps %s fur that stands in the shadow', async (_, fur) => {
    const found = await page.evaluate(async fur => {
      const { floorShadowParams } = await ((0, eval)('import("/src/lib/selection/floorShadowMake.ts")') as Promise<typeof import('@/lib/selection/floorShadowMake')>);
      const { scene, ideal, render } = window.fillHarness, floor: RGB = [228, 226, 222], picture = scene(1400, 'fur', fur, floor), { size, cover, light } = picture;
      const shadow = Uint8Array.from(light, v => v > 0.985 ? 0 : Math.round(255 * (1 - v)));
      const mask = Uint8Array.from(cover, (v, i) => 255 - Math.round(255 * (v + (1 - v) * shadow[i]! / 255)));
      const error = (fill: RGB, params: Params) => {
        const drawn = render(picture.rgba, mask, size, fill, params), truth = ideal(picture, fur, fill);
        let sum = 0, n = 0;
        for (let i = 0; i < cover.length; i += 1) if (cover[i]! > 0.03 && cover[i]! < 0.97) { n += 1; for (let c = 0; c < 3; c += 1) sum += Math.abs(drawn[i * 4 + c]! - truth[i * 3 + c]!) / 3; }
        return sum / n;
      };
      const map = floorShadowParams(size, size, shadow)!;
      return ([[225, 120, 150], [20, 20, 20]] as RGB[]).map(fill => ({ mapped: error(fill, map), plain: error(fill, {}) }));
    }, fur);
    for (const { mapped, plain } of found) {
      expect(mapped).toBeLessThan(4.5);
      expect(mapped).toBeLessThan(plain);
    }
  }, 180_000);

  it('draws a fill without a map, or with one it cannot read, as it did before there were maps', async () => {
    const found = await page.evaluate(async () => {
      const { floorShadowParams } = await ((0, eval)('import("/src/lib/selection/floorShadowMake.ts")') as Promise<typeof import('@/lib/selection/floorShadowMake')>);
      const { scene, render } = window.fillHarness, picture = scene(256, 'fur', [92, 62, 44], [228, 226, 222]), { size, cover, light } = picture;
      const shadow = Uint8Array.from(light, v => v > 0.985 ? 0 : Math.round(255 * (1 - v))), map = floorShadowParams(size, size, shadow)!;
      const mask = Uint8Array.from(cover, (v, i) => 255 - Math.round(255 * (v + (1 - v) * shadow[i]! / 255)));
      const draw = (params: Params, transparent = false) => render(picture.rgba, mask, size, [225, 120, 150], params, undefined, transparent);
      const plain = draw({}), digest = (pixels: Uint8Array) => { let sum = 0; for (let i = 0; i < pixels.length; i += 1) sum = (Math.imul(sum, 31) + pixels[i]!) >>> 0; return sum; };
      const same = (params: Params) => { const other = draw(params); return other.every((value, i) => value === plain[i]); };
      const spots = [[128, 190], [128, 180], [150, 188], [190, 128], [96, 176], [170, 170]].map(([x, y]) => Array.from(plain.subarray((y! * size + x!) * 4, (y! * size + x!) * 4 + 3)));
      return { spots, digests: [digest(plain), digest(draw({}, true))], mapped: same(map), unread: [
        same({ ...map, floorShadow: map.floorShadow.replace(/^\d+/, '9') }), same({ ...map, floorShadow: `${map.floorShadow.slice(0, -5)}!!!!!` }),
        same({ ...map, floorShadowPlace: [1, 0, 0] }), same({ floorShadow: map.floorShadow }), same({ groundShadow: true }),
      ] };
    });
    expect(found.spots).toEqual([[147, 112, 112], [91, 61, 43], [203, 146, 158], [203, 149, 158], [93, 63, 45], [218, 147, 163]]);
    expect(found.mapped).toBe(false);
    expect(found.unread).toEqual([true, true, true, true, true]);
  });

  it('draws the same pixels through a window of the document, and on a transparent background leaves only the shadow\'s darkness', async () => {
    const found = await page.evaluate(async () => {
      const { floorShadowParams } = await ((0, eval)('import("/src/lib/selection/floorShadowMake.ts")') as Promise<typeof import('@/lib/selection/floorShadowMake')>);
      const { scene, render } = window.fillHarness, picture = scene(600, 'crisp', [168, 92, 64], [228, 220, 207]), { size, cover, light } = picture;
      const shadow = Uint8Array.from(light, v => v > 0.985 ? 0 : Math.round(255 * (1 - v))), map = floorShadowParams(size, size, shadow)!;
      const mask = Uint8Array.from(cover, (v, i) => 255 - Math.round(255 * (v + (1 - v) * shadow[i]! / 255))), fill: RGB = [160, 190, 235];
      const whole = render(picture.rgba, mask, size, fill, { ...map }), part = render(picture.rgba, mask, size, fill, { ...map }, [300, 360, 240, 180]);
      let furthest = 0;
      for (let y = 30; y < 150; y += 1) for (let x = 30; x < 210; x += 1) for (let c = 0; c < 3; c += 1) furthest = Math.max(furthest, Math.abs(part[(y * 240 + x) * 4 + c]! - whole[((y + 360) * size + x + 300) * 4 + c]!));
      const clear = render(picture.rgba, mask, size, fill, { ...map }, undefined, true), i = 455 * size + 400;
      return { furthest, shade: Array.from(clear.subarray(i * 4, i * 4 + 4)), strength: shadow[i]! };
    });
    expect(found.furthest).toBeLessThanOrEqual(1);
    expect(found.strength).toBeGreaterThan(50);
    expect(found.shade.slice(0, 3)).toEqual([0, 0, 0]);
    expect(Math.abs(found.shade[3]! - found.strength)).toBeLessThanOrEqual(1);
  });
});
