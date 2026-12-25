import { startModuleBrowser } from '@/test/moduleBrowser';
import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/** Runs `body` in a page with a renderer, the model modules and a busy 240 x 200 photo. */
async function inPage<T>(page: Page, body: string): Promise<T> {
  return await page.evaluate(async source => {
    const [{ Compositor }, docs, layers, exported, ops] = await Promise.all(
      ['/src/engine/Compositor.ts', '/src/model/Document.ts', '/src/model/Layer.ts', '/src/lib/export/resize.ts', '/src/engine/ops/registry.ts'].map(path => (0, eval)(`import(${JSON.stringify(path)})`)),
    );
    const canvas = document.createElement('canvas');
    canvas.width = 160; canvas.height = 140;
    const renderer = new Compositor(canvas);
    const photo = (width: number, height: number, alpha: (x: number, y: number) => number = () => 255) => {
      const data = new Uint8Array(width * height * 4);
      let seed = width * 31 + height;
      const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed >> 23; };
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set([random(), random(), random(), alpha(x, y)], (y * width + x) * 4);
      return data;
    };
    const read = (model: unknown) => Array.from(renderer.readCompositePixelsSrgb(model).data as Uint8Array);
    const worst = (a: ArrayLike<number>, b: ArrayLike<number>) => { let most = a.length === b.length ? 0 : 999; for (let i = 0; i < a.length; i += 1) most = Math.max(most, Math.abs(a[i]! - b[i]!)); return most; };
    const kit = { Compositor, docs, layers, exported, ops, renderer, canvas, photo, read, worst };
    const run = new Function('kit', `return (async () => { const { ${Object.keys(kit).join(', ')} } = kit; ${source} })()`);
    try { return await run(kit); } finally { renderer.dispose(); }
  }, body) as T;
}

describe('layers drawn smaller than their pixels', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser(); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);
  async function run<T>(body: string): Promise<T> {
    const page = await host.browser.newPage();
    try { await page.goto(host.url); return await inPage<T>(page, body); } finally { await page.close(); }
  }

  it('draws a placed photo as the export would resize it, and leaves full-size pixels alone', async () => {
    const result = await run<{ placed: number; full: number; enlargedKept: number; kept: number; error: number }>(`
      const data = photo(240, 200);
      const layer = { ...layers.createRasterLayer({ id: 'a', name: 'A', width: 240, height: 200 }), size: { w: 60, h: 50 }, offset: { x: 20, y: 10 } };
      renderer.uploadPixelsToLayer('a', 240, 200, data);
      const model = docs.createDocument({ id: 'd', name: 'D', width: 160, height: 140, layers: [layer] });
      const all = read(model);
      const part = [];
      for (let y = 10; y < 60; y += 1) part.push(...all.slice((y * 160 + 20) * 4, (y * 160 + 80) * 4));
      const placed = worst(part, exported.resizeExportPixels({ width: 240, height: 200, data }, 60, 50).data);
      const kept = renderer.creativeNativeAllocationStats().placedCopyBytes;
      const fullLayer = { ...layer, size: { w: 240, h: 200 }, offset: { x: 0, y: 0 } };
      const full = worst(read(docs.createDocument({ id: 'e', name: 'E', width: 240, height: 200, layers: [fullLayer] })), data);
      return { placed, full, kept, enlargedKept: renderer.creativeNativeAllocationStats().placedCopyBytes, error: renderer.gl.getError() };`);
    expect(result).toEqual({ placed: expect.any(Number), full: 0, kept: 60 * 50 * 8, enlargedKept: 0, error: 0 });
    expect(result.placed).toBeLessThanOrEqual(1);
  }, 60_000);

  it('counts the mask in the copy, so no hidden colour reaches a cut-out edge', async () => {
    const result = await run<{ edge: number[]; inside: number[]; soft: number }>(`
      const data = new Uint8Array(240 * 200 * 4);
      for (let i = 0; i < 240 * 200; i += 1) data.set(i % 240 < 102 ? [220, 20, 20, 255] : [20, 220, 20, 255], i * 4);
      const layer = { ...layers.createRasterLayer({ id: 'a', name: 'A', width: 240, height: 200, hasMask: true }), size: { w: 60, h: 50 } };
      renderer.uploadPixelsToLayer('a', 240, 200, data);
      renderer.resources.uploadMaskDataTopDown('a', 240, 200, Float32Array.from({ length: 240 * 200 }, (_, i) => i % 240 < 102 ? 1 : 0));
      const all = read(docs.createDocument({ id: 'd', name: 'D', width: 60, height: 50, layers: [layer] }));
      const at = x => all.slice((20 * 60 + x) * 4, (20 * 60 + x) * 4 + 4);
      return { inside: at(10), edge: at(25), soft: at(25)[3] };`);
    expect(result.inside).toEqual([220, 20, 20, 255]);
    expect(result.edge.slice(0, 3)).toEqual([220, 20, 20]);
    expect(result.soft).toBeGreaterThan(60);
    expect(result.soft).toBeLessThan(200);
  }, 60_000);

  it('redraws only the painted part and matches a full redraw, however the layer sits', async () => {
    const result = await run<Record<string, { off: number; changed: boolean; region: boolean }>>(`
      const base = layers.createRasterLayer({ id: 'base', name: 'Base', width: 900, height: 800 });
      renderer.uploadPixelsToLayer('base', 900, 800, photo(900, 800));
      const placed = { ...layers.createRasterLayer({ id: 'a', name: 'A', width: 2400, height: 2000, hasMask: true }) };
      renderer.uploadPixelsToLayer('a', 2400, 2000, photo(2400, 2000));
      renderer.resources.uploadMaskDataTopDown('a', 2400, 2000, Float32Array.from({ length: 2400 * 2000 }, (_, i) => (i % 7) / 7));
      const corners = [{ x: 20, y: 30 }, { x: 700, y: 10 }, { x: 640, y: 600 }, { x: 60, y: 500 }];
      const out = {};
      let revision = 3;
      for (const [name, part] of Object.entries({
        upright: { size: { w: 600, h: 500 }, offset: { x: 40, y: 30 } },
        between: { size: { w: 333.4, h: 500.7 }, offset: { x: 40.3, y: 30.6 } },
        turned: { size: { w: 600, h: 500 }, offset: { x: 40, y: 30 }, rotation: 0.4 },
        quad: { size: { w: 600, h: 500 }, offset: { x: 40, y: 30 }, quad: { corners } },
      })) {
        const model = { ...docs.createDocument({ id: name, name, width: 900, height: 800, layers: [base, { ...placed, ...part }] }), revision: revision += 1 };
        const before = read(model);
        // A brush dab that ends two document pixels short of a 256 px tile edge, so only the filter crosses it.
        const x = Math.round((254 - part.offset.x) * 2400 / part.size.w) - 40, y = Math.round(200 * 2000 / part.size.h);
        renderer.resources.getTexture('a').uploadSubPixels(x, 2000 - y - 40, 40, 40, new Float32Array(40 * 40 * 4).fill(revision / 10), renderer.gl.RGBA, renderer.gl.FLOAT);
        const calls = [];
        const replay = renderer.compositeRegion;
        renderer.compositeRegion = function (...args) { calls.push(1); return replay.apply(this, args); };
        renderer.bumpLayerSourceRevisionRegion('a', 'layer', { x, y, w: 40, h: 40 });
        const region = read(model);
        delete renderer.compositeRegion;
        renderer.invalidate();
        out[name] = { off: worst(region, read(model)), changed: worst(before, region) > 0, region: calls.length === 1 };
      }
      return out;`);
    for (const name of ['upright', 'between', 'turned', 'quad']) expect(result[name], name).toEqual({ off: 0, changed: true, region: true });
  }, 60_000);

  it('follows effects, mask settings and styles, and can still draw the earlier way', async () => {
    const result = await run<{ stale: number[]; differs: number[]; earlier: number; after: number; error: number }>(`
      const data = photo(240, 200), mask = Float32Array.from({ length: 240 * 200 }, (_, i) => i % 240 < 120 ? 1 : 0.25);
      const layer = { ...layers.createRasterLayer({ id: 'a', name: 'A', width: 240, height: 200, hasMask: true }), size: { w: 60, h: 50 }, offset: { x: 20, y: 10 } };
      const fill = into => { into.uploadPixelsToLayer('a', 240, 200, data); into.resources.uploadMaskDataTopDown('a', 240, 200, mask); };
      fill(renderer);
      const exposure = value => [{ ...ops.createAdjustmentNode('exposure'), enabled: true, params: { ...ops.createAdjustmentNode('exposure').params, exposure: value } }];
      const variants = [{}, { effects: exposure(1) }, { effects: exposure(-1) }, { maskProperties: { inverted: true } }, { maskProperties: { density: 0.5 } },
        { maskProperties: { feather: 6 } }, { maskProperties: { feather: 20 } }, { styles: [layers.createLayerStyle('drop-shadow')] }, { styles: [layers.createLayerStyle('stroke')] }, { maskEnabled: false }, {}];
      const model = (part, i) => ({ ...docs.createDocument({ id: 'd', name: 'D', width: 160, height: 140, layers: [{ ...layer, ...part }] }), revision: i + 1 });
      const stale = [], differs = [];
      let previous = null;
      variants.forEach((part, i) => {
        const drawn = read(model(part, i));
        const fresh = new Compositor(document.createElement('canvas'));
        fill(fresh);
        stale.push(worst(drawn, fresh.readCompositePixelsSrgb(model(part, i)).data));
        fresh.dispose();
        if (previous) differs.push(worst(drawn, previous));
        previous = drawn;
      });
      const plain = model({}, 40), now = read(plain);
      const earlier = worst(now, renderer.readEarlierCompositePixelsSrgb(plain).data);
      return { stale, differs, earlier, after: worst(now, read(plain)), error: renderer.gl.getError() };`);
    expect(result.stale).toEqual(Array.from({ length: 11 }, () => 0));
    for (const difference of result.differs) expect(difference).toBeGreaterThan(3);
    expect(result.earlier).toBeGreaterThan(20);
    expect(result.after).toBe(0);
    expect(result.error).toBe(0);
  }, 60_000);

  it('draws a turned small layer as before 2026-12-16 only when asked, and never as a photo that differs', async () => {
    const result = await run<{ now: number; stepped: number; otherPhoto: number; otherAngle: number; after: number; error: number }>(`
      const fine = photo(240, 200), other = fine.slice();
      // One small patch of another colour, as a retouched photo would have.
      for (let y = 90; y < 98; y += 1) for (let x = 110; x < 118; x += 1) other.set([255, 0, 0, 255], (y * 240 + x) * 4);
      renderer.uploadPixelsToLayer('a', 240, 200, fine);
      const layer = { ...layers.createRasterLayer({ id: 'a', name: 'A', width: 240, height: 200 }), size: { w: 60, h: 50 }, offset: { x: 50, y: 45 }, rotation: 0.3 };
      const model = (part, revision) => ({ ...docs.createDocument({ id: 'd', name: 'D', width: 160, height: 140, layers: [{ ...layer, ...part }] }), revision });
      const first = model({}, 1), before = (shown) => Array.from(renderer.readEarlierCompositePixelsSrgb(shown, true).data);
      const now = read(first), saved = before(first);
      const stepped = worst(saved, renderer.readEarlierCompositePixelsSrgb(first).data), after = worst(now, read(first));
      const otherAngle = worst(saved, before(model({ rotation: 0.305 }, 2)));
      renderer.uploadPixelsToLayer('a', 240, 200, other);
      return { now: worst(saved, now), stepped, after, otherAngle, otherPhoto: worst(saved, before(model({}, 3))), error: renderer.gl.getError() };`);
    for (const difference of [result.now, result.stepped, result.otherPhoto, result.otherAngle]) expect(difference).toBeGreaterThan(20);
    expect(result).toMatchObject({ after: 0, error: 0 });
  }, 60_000);

  it('smooths the rim of a turned layer, and neither the photo it fills nor the join of two layers turned together', async () => {
    const result = await run<{ steps: number[]; inside: number; filled: number; join: number; kept: number; overlay: boolean; earlier: number[] }>(`
      const W = 160, H = 140, angle = 0.3, cos = Math.cos(angle), sin = Math.sin(angle);
      const solid = (id, w, h, rgb) => renderer.uploadPixelsToLayer(id, w, h, Uint8Array.from({ length: w * h * 4 }, (_, i) => i % 4 === 3 ? 255 : rgb[i % 4]));
      const raster = (id, w, h, part) => ({ ...layers.createRasterLayer({ id, name: id, width: w, height: h }), ...part });
      // Part of a picture 100 x 80, turned about its middle at (80, 70).
      const turned = (x, w) => { const dx = x + w / 2 - 50; return { rotation: angle, offset: { x: 80 + cos * dx - w / 2, y: 70 + sin * dx - 40 } }; };
      solid('dark', W, H, [0, 0, 0]); solid('white', 100, 80, [255, 255, 255]); solid('left', 43, 80, [255, 255, 255]); solid('right', 57, 80, [255, 255, 255]); solid('big', 400, 400, [200, 200, 200]);
      let revision = 0;
      const model = (...stack) => ({ ...docs.createDocument({ id: 'd', name: 'D', width: W, height: H, layers: stack }), revision: revision += 1 });
      const whole = model(raster('dark', W, H), raster('white', 100, 80, turned(0, 100)));
      const drawn = read(whole), levels = pixels => [...new Set(pixels.filter((_, i) => i % 4 === 0))];
      const steps = levels(drawn).length > 40 ? [] : levels(drawn);
      const filled = Math.min(...read(model(raster('big', 400, 400, { rotation: angle, offset: { x: -120, y: -130 } }))).filter((_, i) => i % 4 === 3));
      const pair = (right) => model(raster('dark', W, H), raster('left', 43, 80, turned(0, 43)), raster('right', 57, 80, right));
      const join = worst(read(pair(turned(43, 57))), drawn);
      // The left layer's rim depends on its neighbour, so nothing kept from the pair may serve once that has moved away.
      const away = { ...turned(43, 57), offset: { x: 200, y: 200 } }, moved = read(pair(away));
      const fresh = new Compositor(document.createElement('canvas'));
      for (const id of ['dark', 'left', 'right']) { const { width, height } = renderer.resources.getTexture(id); fresh.uploadPixelsToLayer(id, width, height, renderer.readLayerPixelsSrgb(raster(id, width, height)).data); }
      const kept = worst(moved, fresh.readCompositePixelsSrgb(pair(away)).data);
      fresh.dispose();
      const red = { ...layers.createLayerStyle('color-overlay'), params: { color: '#ff0000', opacity: 1 } };
      // White under a red overlay must not show at the rim.
      const overlay = Math.max(...read(model(raster('dark', W, H), raster('white', 100, 80, { ...turned(0, 100), styles: [red] }))).filter((_, i) => i % 4 === 1)) <= 2;
      return { steps, inside: drawn[(70 * W + 80) * 4], filled, join, kept, overlay, earlier: levels(Array.from(renderer.readEarlierCompositePixelsSrgb(whole).data)).sort() };`);
    expect(result).toEqual({ steps: [], inside: 255, filled: 255, join: 0, kept: 0, overlay: true, earlier: [0, 255] });
  }, 60_000);

  it('mixes no buffer it has not drawn into the rim of a clipping base with an overlay', async () => {
    const result = await run<{ off: number; reds: number; error: number }>(`
      const W = 160, H = 140, solid = (id, w, h, rgb) => renderer.uploadPixelsToLayer(id, w, h, Uint8Array.from({ length: w * h * 4 }, (_, i) => i % 4 === 3 ? 255 : rgb[i % 4]));
      solid('dark', W, H, [0, 0, 0]); solid('card', 100, 80, [255, 255, 255]); solid('clipped', 30, H, [0, 0, 255]);
      const raster = (id, width, height, part) => ({ ...layers.createRasterLayer({ id, name: id, width, height }), ...part });
      const red = { ...layers.createLayerStyle('color-overlay'), params: { color: '#ff0000', opacity: 1 } };
      let revision = 0;
      const drawn = () => read({ ...docs.createDocument({ id: 'd', name: 'D', width: W, height: H, layers: [raster('dark', W, H),
        raster('card', 100, 80, { rotation: 0.3, offset: { x: 30, y: 30 }, styles: [red] }), raster('clipped', 30, H, { clipToBelow: true, offset: { x: 60, y: 0 } })] }), revision: revision += 1 });
      const plain = drawn(), { gl, pool } = renderer, acquire = pool.acquire.bind(pool);
      pool.acquire = (...size) => {
        const buffer = acquire(...size), bound = gl.getParameter(gl.FRAMEBUFFER_BINDING), viewport = gl.getParameter(gl.VIEWPORT);
        buffer.bind(); gl.clearColor(1, 0, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.bindFramebuffer(gl.FRAMEBUFFER, bound); gl.viewport(...viewport);
        return buffer;
      };
      renderer.invalidate();
      return { off: worst(plain, drawn()), reds: new Set(plain.filter((_, i) => i % 4 === 0)).size, error: gl.getError() };`);
    expect(result).toEqual({ off: 0, reds: expect.any(Number), error: 0 });
    expect(result.reds).toBeGreaterThan(40);
  }, 60_000);

  it('stays inside its memory limit with many large placed layers, at no cost to the picture', async () => {
    const result = await run<{ bytes: number[]; off: number; all: number }>(`
      // A machine with a quarter of a gigabyte, where the limit is 32 MB however large the photos are: a software
      // renderer on a busy machine cannot draw enough pixels to pass the 256 MB of a 2 GB one within a minute.
      Object.defineProperty(navigator, 'deviceMemory', { value: 0.25 });
      const list = Array.from({ length: 8 }, (_, i) => ({ ...layers.createRasterLayer({ id: 'l' + i, name: 'L', width: 1070, height: 610 }), size: { w: 1060, h: 600 }, opacity: 0.5 }));
      for (const [i, layer] of list.entries()) renderer.uploadPixelsToLayer(layer.id, 1070, 610, new Uint8Array(1070 * 610 * 4).fill(20 + i * 25));
      const model = docs.createDocument({ id: 'd', name: 'D', width: 300, height: 200, layers: list });
      const bytes = [], pictures = [];
      for (let i = 0; i < 3; i += 1) { renderer.invalidate(); pictures.push(read(model)); bytes.push(renderer.creativeNativeAllocationStats().placedCopyBytes); }
      return { bytes, all: list.length * 1060 * 600 * 8, off: Math.max(worst(pictures[0], pictures[1]), worst(pictures[0], pictures[2])) };`);
    const limit = 32 * 1024 * 1024;
    expect(result.all).toBeGreaterThan(limit);
    for (const bytes of result.bytes) { expect(bytes).toBeGreaterThan(0); expect(bytes).toBeLessThanOrEqual(limit); }
    expect(result.off).toBe(0);
    // Eight 5 MP layers drawn three times. A CI runner has no graphics card, and its software renderer can take more
    // than a minute over what a Mac draws in seconds. The case is about bytes and pixels, not speed.
  }, 240_000);

  it('draws the same in a new renderer after the graphics context is lost', async () => {
    const result = await run<number>(`
      const data = photo(240, 200);
      const layer = { ...layers.createRasterLayer({ id: 'a', name: 'A', width: 240, height: 200 }), size: { w: 60, h: 50 } };
      const model = docs.createDocument({ id: 'd', name: 'D', width: 160, height: 140, layers: [layer] });
      const target = document.createElement('canvas'), first = new Compositor(target);
      first.uploadPixelsToLayer('a', 240, 200, data);
      const before = Array.from(first.readCompositePixelsSrgb(model).data);
      const loss = first.gl.getExtension('WEBGL_lose_context');
      const restored = new Promise(resolve => target.addEventListener('webglcontextrestored', resolve, { once: true }));
      target.addEventListener('webglcontextlost', event => event.preventDefault());
      loss.loseContext();
      await new Promise(resolve => setTimeout(resolve, 50));
      loss.restoreContext();
      await restored;
      first.dispose();
      // The loss itself is reported once.
      first.gl.getError();
      const second = new Compositor(target);
      second.uploadPixelsToLayer('a', 240, 200, data);
      const off = worst(before, second.readCompositePixelsSrgb(model).data);
      second.dispose();
      return off;`);
    expect(result).toBe(0);
  }, 60_000);

  it('averages the canvas when zoomed out and shows exact pixels at 100% and above', async () => {
    const result = await run<{ out: number; one: number; two: number }>(`
      const data = photo(320, 280);
      const layer = layers.createRasterLayer({ id: 'a', name: 'A', width: 320, height: 280 });
      renderer.uploadPixelsToLayer('a', 320, 280, data);
      const model = docs.createDocument({ id: 'd', name: 'D', width: 320, height: 280, layers: [layer] });
      const gl = renderer.gl;
      const show = zoom => {
        renderer.render(model, { zoom, panX: 0, panY: 0 }, { width: 160, height: 140, dpr: 1 });
        const shown = new Uint8Array(160 * 140 * 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, 160, 140, gl.RGBA, gl.UNSIGNED_BYTE, shown);
        return (x, y) => Array.from(shown.slice(((139 - y) * 160 + x) * 4, ((139 - y) * 160 + x) * 4 + 3));
      };
      const at = (x, y) => Array.from(data.slice((y * 320 + x) * 4, (y * 320 + x) * 4 + 3));
      const linear = v => v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
      const encode = v => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
      const small = show(0.25), one = show(1);
      let outOff = 0, oneOff = 0, twoOff = 0;
      for (let y = 0; y < 70; y += 1) for (let x = 0; x < 80; x += 1) {
        const sum = [0, 0, 0];
        for (let dy = 0; dy < 4; dy += 1) for (let dx = 0; dx < 4; dx += 1) at(x * 4 + dx, y * 4 + dy).forEach((v, c) => { sum[c] += linear(v) / 16; });
        outOff = Math.max(outOff, worst(small(x, y), sum.map(encode)));
        oneOff = Math.max(oneOff, worst(one(x, y), at(x, y)));
      }
      const two = show(2);
      for (let y = 0; y < 140; y += 1) for (let x = 0; x < 160; x += 1) twoOff = Math.max(twoOff, worst(two(x, y), at(x >> 1, y >> 1)));
      return { out: outOff, one: oneOff, two: twoOff };`);
    expect(result.out).toBeLessThan(1);
    expect(result.one).toBe(0);
    expect(result.two).toBe(0);
  }, 60_000);

  it.each([
    ['turned', { quad: { corners: [{ x: 40, y: 6 }, { x: 118, y: 46 }, { x: 88, y: 104 }, { x: 10, y: 64 }] } }],
    ['in perspective', { quad: { corners: [{ x: 12, y: 10 }, { x: 120, y: 30 }, { x: 112, y: 96 }, { x: 20, y: 120 }] } }],
    ['at a fractional place and size', { size: { w: 83.4, h: 69.7 }, offset: { x: 20.37, y: 11.61 } }],
  ])('keeps hidden colour off the edge of a cut-out %s', async (_, place) => {
    const result = await run<{ alpha: number; mask: number; edges: number }>(`
      const place = ${JSON.stringify(place)};
      const inside = i => Math.hypot(i % 240 - 120, Math.floor(i / 240) - 100) < 70 && (i % 240) % 24 > 5;
      const data = new Uint8Array(240 * 200 * 4), masked = new Uint8Array(240 * 200 * 4);
      for (let i = 0; i < 240 * 200; i += 1) {
        const colour = inside(i) ? [220, 20, 20] : [20, 220, 20];
        data.set([...colour, inside(i) ? 255 : 0], i * 4); masked.set([...colour, 255], i * 4);
      }
      renderer.uploadPixelsToLayer('a', 240, 200, data);
      renderer.uploadPixelsToLayer('b', 240, 200, masked);
      renderer.resources.uploadMaskDataTopDown('b', 240, 200, Float32Array.from({ length: 240 * 200 }, (_, i) => inside(i) ? 1 : 0));
      let edges = 0;
      const fringe = id => {
        const layer = { ...layers.createRasterLayer({ id, name: 'A', width: 240, height: 200, hasMask: id === 'b' }), ...place };
        const all = read(docs.createDocument({ id: 'd' + id, name: 'D', width: 160, height: 140, layers: [layer] }));
        let most = 0;
        for (let i = 0; i < all.length; i += 4) {
          if (all[i + 3] < 24) continue;
          if (all[i + 3] < 232) edges += 1;
          most = Math.max(most, worst(all.slice(i, i + 3), [220, 20, 20]));
        }
        return most;
      };
      return { alpha: fringe('a'), mask: fringe('b'), edges };`);
    expect(result.edges).toBeGreaterThan(400);
    expect(result.alpha).toBeLessThanOrEqual(2);
    expect(result.mask).toBeLessThanOrEqual(2);
  }, 60_000);

  it('draws a layer being resized the plain way on screen only, in the same place', async () => {
    const result = await run<{ plain: number; readDuring: number; after: number; styled: number; shift: number; kept: boolean }>(`
      const gl = renderer.gl, view = { zoom: 1, panX: 0, panY: 0 }, size = { width: 160, height: 140, dpr: 1 };
      const screen = () => { const shown = new Uint8Array(160 * 140 * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 160, 140, gl.RGBA, gl.UNSIGNED_BYTE, shown); return Array.from(shown); };
      const show = (model, resizing) => { renderer.render(model, view, size, resizing); return screen(); };
      renderer.uploadPixelsToLayer('a', 240, 200, photo(240, 200));
      renderer.uploadPixelsToLayer('b', 240, 200, photo(240, 200, x => x < 120 ? 255 : 0));
      const placed = { ...layers.createRasterLayer({ id: 'a', name: 'A', width: 240, height: 200 }), size: { w: 70, h: 60 }, offset: { x: 20, y: 10 } };
      const above = { ...layers.createRasterLayer({ id: 'b', name: 'B', width: 240, height: 200 }), size: { w: 50, h: 40 }, offset: { x: 60, y: 50 } };
      const make = list => docs.createDocument({ id: 'd', name: 'D', width: 160, height: 140, layers: list });
      const model = make([placed, above]);
      const good = show(model), goodRead = read(model);
      let revision = 10;
      const next = of => ({ ...of, revision: revision += 1 });
      const first = next(model), plain = show(first, 'a');
      const readDuring = worst(read(first), goodRead);
      const second = next(model); show(second, 'a');
      const after = worst(show(second), good);
      // The same for a layer whose outline is kept between frames; the stripes give the outline detail to lose.
      renderer.uploadPixelsToLayer('a', 240, 200, photo(240, 200, x => x % 8 < 3 ? 255 : 0));
      const styled = make([{ ...placed, styles: [layers.createLayerStyle('stroke')] }]);
      const styledGood = read(styled);
      renderer.layerStyles.invalidateAll();
      const styledNext = next(styled); show(styledNext, 'a');
      const styledOff = worst(read(styledNext), styledGood);
      // A soft dot: its centre must not move when the drag ends.
      const dot = new Uint8Array(240 * 200 * 4);
      for (let i = 0; i < 240 * 200; i += 1) { const v = Math.round(255 * Math.exp(-((i % 240 - 130) ** 2 + (Math.floor(i / 240) - 90) ** 2) / 800)); dot.set([v, v, v, 255], i * 4); }
      renderer.uploadPixelsToLayer('a', 240, 200, dot);
      const alone = make([placed]);
      const centre = pixels => { let sum = 0, x = 0, y = 0; for (let i = 0; i < pixels.length; i += 4) { const px = (i / 4) % 160, py = Math.floor(i / 640); if (px < 20 || px >= 90 || py < 70 || py >= 130) continue; sum += pixels[i]; x += pixels[i] * px; y += pixels[i] * py; } return [x / sum, y / sum]; };
      const before = centre(show(next(alone), 'a')), settled = centre(show(next(alone)));
      return { plain: worst(plain, good), readDuring, after, styled: styledOff, shift: Math.hypot(before[0] - settled[0], before[1] - settled[1]), kept: renderer.creativeNativeAllocationStats().placedCopyBytes > 0 };`);
    expect(result.plain).toBeGreaterThan(20);
    expect(result).toMatchObject({ readDuring: 0, after: 0, styled: 0, kept: true });
    expect(result.shift).toBeLessThan(0.05);
  }, 60_000);

  it('drops the copies of a document that closes', async () => {
    const result = await run<number[]>(`
      const open = id => {
        renderer.uploadPixelsToLayer(id, 240, 200, photo(240, 200));
        const layer = { ...layers.createRasterLayer({ id, name: 'A', width: 240, height: 200 }), size: { w: 60, h: 50 } };
        const model = docs.createDocument({ id: 'd' + id, name: 'D', width: 160, height: 140, layers: [layer] });
        read(model);
        return model;
      };
      const kept = () => renderer.creativeNativeAllocationStats().placedCopyBytes, sizes = [];
      const first = open('a'); sizes.push(kept());
      renderer.releaseDocumentPagingResources(first.id, ['a'], true); sizes.push(kept());
      open('b'); sizes.push(kept());
      renderer.clear({ width: 160, height: 140, dpr: 1 }); sizes.push(kept());
      return sizes;`);
    expect(result).toEqual([24_000, 0, 24_000, 0]);
  }, 60_000);
});
