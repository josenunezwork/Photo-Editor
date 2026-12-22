import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';

interface Match { readonly name: string; readonly zoom: number; readonly mean: number; readonly worst: number; readonly route: string }

/** While a slider moves, Sharpen, Unsharp Mask and Clarity must look as the kept photo looks at the same zoom. */
describe('sharpening drafts match the kept picture', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  async function run() {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      return await page.evaluate(async () => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('./Compositor');
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const W = 2400, H = 1600, CW = 480, CH = 320;
        const canvas = document.createElement('canvas'); canvas.width = CW; canvas.height = CH;
        const renderer = new engine.Compositor(canvas);
        const gl = canvas.getContext('webgl2')!;
        const size = { width: CW, height: CH, dpr: 1 };
        const internals = renderer as unknown as { photoSizeDraft: object | null; askDraftScale: number };

        // Fine lines, a weave and small text, the detail the shrink order changes most.
        const art = document.createElement('canvas'); art.width = W; art.height = H;
        const context = art.getContext('2d')!;
        context.fillStyle = '#d8d4cc'; context.fillRect(0, 0, W, H); context.fillStyle = '#40444c';
        // Whole-pixel edges: part-covered ones are drawn differently from machine to machine, and sharpening enlarges that.
        const weaveTop = 532;
        for (let x = 0; x < W; x += 6) context.fillRect(x, 0, 2, weaveTop);
        for (let y = weaveTop; y < 2 * H / 3; y += 4) for (let x = (y / 4) % 2 * 3; x < W; x += 6) context.fillRect(x, y, 3, 2);
        context.font = '18px sans-serif';
        for (let y = 2 * H / 3 + 20; y < H; y += 22) context.fillText('Net weight 250 g, wash at 30 degrees. '.repeat(12), 4, y);
        renderer.uploadImageToLayer('photo', art);
        const half = new Float32Array(W * H);
        for (let i = 0; i < half.length; i += 1) half[i] = (i % W) / W;

        type Layers = ReturnType<typeof docs.createDocument>['layers'];
        const effect = (type: string, params: Record<string, unknown>, opacity = 1) => ({ id: type, type, enabled: true, opacity, params }) as Layers[number]['effects'][number];
        const sharpen = effect('sharpen', { stdDev: 1, scale: 1.2, threshold: 0, edgeSafe: 1 });
        const clarity = effect('clarity', { amount: 0.5, radius: 40, edgeSafe: 1 });
        const photo = (effects: Layers[number]['effects'], extra: Partial<Layers[number]> = {}): Layers[number] => ({
          ...layers.createRasterLayer({ id: 'photo', name: 'photo', width: W, height: H }), effects, ...extra,
        });
        const base = docs.createDocument({ name: 'detail', width: W, height: H, layers: [] });
        let revision = 1;
        const model = (list: Layers, selected = false) => ({
          ...base, revision: revision += 1, layers: list,
          selection: selected ? { ...docs.createDocument({ name: 's', width: 1, height: 1, layers: [] }).selection, id: 'sel', width: W, height: H, data: half, bounds: { x: 0, y: 0, w: W, h: H }, feather: 0 } as never : null,
        });
        const adjustment = (effects: Layers[number]['effects']): Layers[number] => ({
          ...layers.createRasterLayer({ id: 'adjust', name: 'adjust', width: W, height: H }), type: 'adjustment', effects,
        });
        const stacks: Record<string, () => ReturnType<typeof model>> = {
          'sharpen': () => model([photo([sharpen])]),
          'sharpen, older rule': () => model([photo([effect('sharpen', { stdDev: 0.75, scale: 0.9, threshold: 0 })])]),
          'unsharp mask': () => model([photo([effect('unsharp-mask', { stdDev: 3, scale: 0.8, threshold: 0 })])]),
          'clarity': () => model([photo([clarity])]),
          'exposure, sharpen, saturation': () => model([photo([effect('exposure', { exposure: 0.3, blackLevel: 0 }), sharpen, effect('hue-saturation', { hue: 0, saturation: 30, lightness: 0 })])]),
          'clarity then sharpen at half strength': () => model([photo([clarity, { ...sharpen, opacity: 0.5 }])]),
          'masked layer': () => model([photo([sharpen], { hasMask: true, maskEnabled: true })]),
          'inside a selection': () => model([photo([sharpen])], true),
          'adjustment layer': () => model([photo([]), adjustment([sharpen])]),
        };
        const read = () => { const out = new Uint8Array(CW * CH * 4); gl.readPixels(0, 0, CW, CH, gl.RGBA, gl.UNSIGNED_BYTE, out); return out; };
        const compare = (a: Uint8Array, b: Uint8Array) => {
          let sum = 0, worst = 0;
          for (let i = 0; i < a.length; i += 1) { const d = Math.abs(a[i]! - b[i]!); sum += d; if (d > worst) worst = d; }
          return { mean: sum / a.length, worst };
        };
        const view = (zoom: number) => ({ zoom, panX: Math.round((CW - W * zoom) / 2), panY: Math.round((CH - H * zoom) / 2) });
        const route = () => internals.photoSizeDraft ? 'photo' : internals.askDraftScale === 1 ? 'window' : 'screen';
        const frame = () => new Promise(resolve => { requestAnimationFrame(resolve); });
        try {
          const matches: Match[] = [];
          let keptMoved = 0;
          for (const [name, make] of Object.entries(stacks)) {
            if (name === 'masked layer') renderer.uploadMaskDataTopDown('photo', W, H, half);
            for (const zoom of [0.2, 0.33, 0.5, 0.67, 0.9, 1]) {
              renderer.render(make(), view(zoom), size);
              const kept = read();
              // The slider on its way to the kept value, then the kept value itself.
              const passing = make(); passing.layers = passing.layers.map(layer => ({ ...layer, effects: layer.effects.map(entry => ({ ...entry, opacity: 0.3 })) }));
              await frame(); renderer.renderDraftPreview(passing, view(zoom), size);
              await frame(); renderer.renderDraftPreview(make(), view(zoom), size);
              matches.push({ name, zoom, route: route(), ...compare(kept, read()) });
              renderer.render(make(), view(zoom), size);
              keptMoved = Math.max(keptMoved, compare(kept, read()).worst);
            }
          }

          // What Ask reads back from a whole-photo draft is that draft.
          const draft = stacks['sharpen']!();
          renderer.renderDraftPreview(draft, view(0.2), size);
          const drafted = renderer.captureDraftPreviewSample(64);
          const settled = renderer.captureCompositeSample(draft, 64);
          const sampled = { route: route(), same: Array.from(drafted.data).join() === Array.from(settled.data).join() };

          // A device whose drawing never catches up gets the screen-sized draft for the rest of that view.
          gl.getSyncParameter = () => gl.UNSIGNALED;
          const slow: string[] = [];
          for (let i = 0; i < 5; i += 1) {
            renderer.renderDraftPreview(stacks['sharpen']!(), view(0.21), size);
            slow.push(route());
            await new Promise(resolve => { setTimeout(resolve, 120); });
          }
          delete (gl as Partial<WebGL2RenderingContext>).getSyncParameter;
          renderer.renderDraftPreview(stacks['sharpen']!(), view(0.21), size);
          slow.push(route());
          renderer.renderDraftPreview(stacks['sharpen']!(), view(0.33), size);
          slow.push(route());

          // The kept photo itself, at its own size: a row through the weave.
          const kept: Record<string, number[]> = {};
          for (const name of ['sharpen', 'sharpen, older rule', 'unsharp mask', 'clarity']) {
            const sample = renderer.captureCompositeRectSample(stacks[name]!(), { x: 600, y: 536, width: 12, height: 1 }, 65_536);
            kept[name] = Array.from(sample.data).filter((_, i) => i % 4 === 0);
          }
          return { matches, keptMoved, sampled, slow, kept, error: gl.getError() };
        } finally {
          renderer.dispose();
        }
      });
    } finally {
      await page.close();
    }
  }

  let result: Awaited<ReturnType<typeof run>>;
  beforeAll(async () => { result = await run(); }, 180_000);

  it('at every zoom, alone and with other adjustments, a mask, a selection and an adjustment layer', () => {
    expect(result.matches).toHaveLength(54);
    expect(result.matches.filter(match => match.mean > 0.2 || match.worst > 1)).toEqual([]);
    expect(new Set(result.matches.map(match => match.route))).toEqual(new Set(['photo', 'window']));
    expect(result.error).toBe(0);
  });

  it('without changing the kept picture', () => {
    expect(result.keptMoved).toBe(0);
    // Read on the version before drafts moved to photo size; one level of room for another GPU's rounding.
    const before: Record<string, number[]> = {
      'clarity': [48, 48, 48, 222, 217, 222, 48, 48, 48, 222, 217, 222],
      'sharpen': [54, 54, 54, 228, 221, 228, 54, 54, 54, 228, 221, 228],
      'sharpen, older rule': [0, 0, 0, 230, 218, 230, 0, 0, 0, 230, 218, 230],
      'unsharp mask': [0, 0, 0, 234, 234, 234, 0, 0, 0, 234, 234, 234],
    };
    for (const [name, values] of Object.entries(before)) {
      expect(Math.max(...values.map((value, i) => Math.abs(value - result.kept[name]![i]!))), name).toBeLessThanOrEqual(1);
    }
  });

  it('and reads back as the same picture', () => {
    expect(result.sampled).toEqual({ route: 'photo', same: true });
  });

  it('until the device falls behind, then draws at screen size for that view only', () => {
    expect(result.slow).toEqual(['photo', 'photo', 'photo', 'screen', 'screen', 'screen', 'window']);
  });
});
