import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';

/**
 * Runs `body` in a page where the real store edits a real renderer: a group of a paint layer (red block over a green
 * one), a text layer and a blue shape, on a 200 x 160 photo.
 */
async function inPage<T>(page: Page, body: string): Promise<T> {
  return await page.evaluate(async source => {
    const load = (path: string) => (0, eval)(`import(${JSON.stringify(path)})`);
    const [{ Compositor }, docs, layers, vectors, set, geometry, bounds, { useEditorStore }, text, raster] = await Promise.all([
      '/src/engine/Compositor.ts', '/src/model/Document.ts', '/src/model/Layer.ts', '/src/model/VectorContent.ts', '/src/state/layerSetTransform.ts',
      '/src/lib/layer/layerSetTransform.ts', '/src/lib/layer/layerContentBounds.ts', '/src/state/editorStore.ts', '/src/lib/text/text.ts', '/src/lib/vector/vector.ts',
    ].map(load));
    const canvas = document.createElement('canvas');
    canvas.width = 200; canvas.height = 160;
    const renderer = new Compositor(canvas);
    const W = 200, H = 160;
    useEditorStore.setState({ resourceBridge: {
      copyMask: (id: string, to: string) => renderer.copyMaskTexture(id, to), replaceMask: (from: string, id: string) => renderer.replaceMaskTexture(from, id),
      bakeMaskPlacement: (layer: unknown) => renderer.bakeMaskPlacement(layer), flipLayer: (id: string, h: boolean, v: boolean) => renderer.flipLayerResources(id, h, v),
      disposeBackup: (id: string) => renderer.disposeBackupResource(id), disposeLayer: (id: string) => renderer.disposeLayerResource(id),
      maxTextureSize: renderer.caps.maxTextureSize, createLayer: (layer: unknown) => renderer.createLayerTexture(layer),
      replaceLayer: (from: string, id: string) => renderer.replaceLayerTexture(from, id), readLayerPixelBounds: () => null,
      captureDrawableTiles: (...asked: unknown[]) => renderer.captureDrawableTiles(...asked), restoreDrawableTiles: (...tiles: unknown[]) => renderer.restoreDrawableTiles(...tiles),
      restoreDrawableTilesChecked: (...tiles: unknown[]) => renderer.restoreDrawableTilesChecked(...tiles),
      installLayerPixelsChecked: (layer: unknown, w: number, h: number, data: Uint8Array) => renderer.installLayerPixelsChecked(layer, w, h, data),
      replaceLayerPixelsChecked: (layer: unknown, w: number, h: number, data: Uint8Array) => renderer.replaceLayerPixelsChecked(layer, w, h, data),
      copyLayerChecked: (id: string, to: string) => renderer.copyLayerTexture(id, to), restoreLayerChecked: (from: string, id: string) => renderer.restoreLayerTexture(from, id),
    } });
    const paint = { ...layers.createRasterLayer({ id: 'paint', name: 'Paint', width: 40, height: 40, offset: { x: 20, y: 20 } }), parentId: 'set' };
    const pixels = new Uint8Array(40 * 40 * 4);
    for (let i = 0; i < 1600; i += 1) pixels.set(i % 40 < 20 ? [220, 20, 20, 255] : [20, 200, 20, 255], i * 4);
    renderer.uploadPixelsToLayer('paint', 40, 40, pixels);
    const words = { ...layers.createRasterLayer({ id: 'words', name: 'Words', width: W, height: H }), parentId: 'set',
      text: { ...layers.createTextContent(W, H), content: 'Hi', x: 90, y: 60, fontSize: 24 } };
    renderer.uploadPixelsToLayer('words', W, H, text.renderTextToPixels(words.text, W, H));
    const shape = { ...layers.createRasterLayer({ id: 'shape', name: 'Shape', width: W, height: H }), parentId: 'set',
      vector: { shapes: [{ path: vectors.shapePathFromRect('rect', { x: 70, y: 80, w: 30, h: 20 }), fill: vectors.createVectorFill({ color: '#2020dc' }), stroke: vectors.createVectorStroke({ enabled: false }) }] } };
    const drawn = new Uint8Array(W * H * 4);
    for (let y = 80; y < 100; y += 1) for (let x = 70; x < 100; x += 1) drawn.set([32, 32, 220, 255], (y * W + x) * 4);
    renderer.uploadPixelsToLayer('shape', W, H, drawn);
    const group = layers.createGroupLayer({ id: 'set', name: 'Set', width: W, height: H });
    const open = (more: Record<string, object> = {}) => {
      useEditorStore.getState().setDocument(docs.createDocument({ id: 'd' + Math.random(), name: 'D', width: W, height: H, activeLayerId: 'set',
        layers: [paint, words, shape, group].map((layer: { id: string }) => ({ ...layer, ...more[layer.id] })) }));
    };
    const doc = () => useEditorStore.getState().document;
    const read = () => { renderer.invalidate(); return Array.from(renderer.readCompositePixelsSrgb(doc()).data as Uint8Array); };
    const at = (data: number[], x: number, y: number) => data.slice((y * W + x) * 4, (y * W + x) * 4 + 4);
    // A pixel that is fully clear in both pictures shows nothing, and the colour left under it varies by renderer.
    const worst = (a: number[], b: number[]) => a.reduce((most, value, i) => (a[i | 3] === 0 && b[i | 3] === 0 ? most : Math.max(most, Math.abs(value - b[i]!))), a.length === b.length ? 0 : 999);
    const labels = () => useEditorStore.getState().history.undoStack.map((command: { label: string }) => command.label);
    const kit = { renderer, layers, set, geometry, bounds, raster, useEditorStore, W, H, open, doc, read, at, worst, labels };
    const run = new Function('kit', `return (async () => { const { ${Object.keys(kit).join(', ')} } = kit; ${source} })()`);
    try { return await run(kit); } finally { renderer.dispose(); }
  }, body) as T;
}

describe('a group transformed as one, in real pixels', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser(); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);
  async function run<T>(body: string): Promise<T> {
    const page = await host.browser.newPage();
    try { await page.goto(host.url); return await inPage<T>(page, body); } finally { await page.close(); }
  }

  it('flips every layer about the middle of the group, and Undo and Redo are exact', async () => {
    const result = await run<{ frames: { x: number; y: number; w: number; h: number }[]; before: number[]; after: Record<string, number[]>; undone: number; redone: number; labels: string[]; live: boolean; mirrored: number }>(`
      open();
      const frame = () => { const [a, b, c] = geometry.layerSetFrame(set.liveLayerSetTarget()); return { x: a.x, y: a.y, w: b.x - a.x, h: c.y - b.y }; };
      const first = read(), start = frame();
      set.flipLayerSet('horizontal');
      const flipped = read(), end = frame(), axis = 2 * start.x + start.w;
      const spot = x => Math.floor(axis - x - 0.5);
      let mirrored = 0;
      // Whole-pixel axis or not, block interiors must swap sides exactly.
      for (const [x, y] of [[25, 30], [50, 30], [85, 90]]) mirrored = Math.max(mirrored, ...at(flipped, spot(x), y).map((v, i) => Math.abs(v - at(first, x, y)[i])));
      const names = labels();
      useEditorStore.getState().undo();
      const undone = worst(read(), first);
      useEditorStore.getState().redo();
      const redone = worst(read(), flipped);
      const live = doc().layers.some(layer => layer.text) && doc().layers.some(layer => layer.vector);
      return { frames: [start, end], before: at(first, 25, 30), after: { red: at(flipped, spot(25), 30) }, undone, redone, labels: names, live, mirrored };`);
    expect(result.before).toEqual([220, 20, 20, 255]);
    expect(result.after.red).toEqual([220, 20, 20, 255]);
    expect(result.mirrored).toBeLessThanOrEqual(1);
    for (const key of ['x', 'y', 'w', 'h'] as const) expect(result.frames[1]![key]).toBeCloseTo(result.frames[0]![key], 4);
    expect(result).toMatchObject({ undone: 0, redone: 0, labels: ['Flip Layers Horizontal'], live: true });
  }, 60_000);

  it('sets text again at the new size, so it stays sharp, in one step', async () => {
    const result = await run<{ fontSize: number; soft: number[]; undone: number; redone: number; labels: string[]; paint: number[]; shape: number[] }>(`
      open();
      const first = read();
      const target = set.liveLayerSetTarget(), [corner] = geometry.layerSetFrame(target), size = geometry.frameSize(geometry.layerSetFrame(target));
      // Grey pixels at the edge of white letters: a stretched copy has far more of them for its size.
      const greys = data => { let n = 0; for (let i = 0; i < data.length; i += 4) if (data[i] === data[i + 1] && data[i + 3] > 20 && data[i + 3] < 235) n += 1; return n; };
      const map = geometry.frameSizeMap(geometry.layerSetFrame(target), size.w * 1.5, size.h * 1.5);
      const stretched = geometry.mappedLayerSet(target, map);
      renderer.invalidate();
      const soft = greys(Array.from(renderer.readCompositePixelsSrgb({ ...doc(), revision: 900, layers: doc().layers.map(l => stretched.get(l.id) ?? l) }).data));
      set.commitLayerSetMap('Free transform', map);
      const after = read(), names = labels();
      const place = (x, y) => at(after, Math.round(corner.x + (x - corner.x) * 1.5), Math.round(corner.y + (y - corner.y) * 1.5));
      const fontSize = doc().layers.find(l => l.id === 'words').text.fontSize;
      useEditorStore.getState().undo();
      const undone = worst(read(), first);
      useEditorStore.getState().redo();
      return { fontSize, soft: [greys(after), soft], undone, redone: worst(read(), after), labels: names, paint: place(30, 30), shape: place(85, 90) };`);
    expect(result.fontSize).toBeCloseTo(36, 6);
    expect(result.soft[0]).toBeLessThan(result.soft[1]!);
    expect(result).toMatchObject({ undone: 0, redone: 0, labels: ['Free transform'], paint: [220, 20, 20, 255], shape: [32, 32, 220, 255] });
  }, 60_000);

  it('leaves the line of a frame as wide as it was when the group is pulled one way, and Undo and Redo are exact', async () => {
    const result = await run<{ line: number[]; undone: number; redone: number; labels: string[] }>(`
      open();
      const [shape] = doc().layers.find(layer => layer.id === 'shape').vector.shapes;
      open({ shape: { vector: { shapes: [{ ...shape, id: 's', stroke: { ...shape.stroke, color: '#dcdc20', enabled: true, width: 4 } }] } } });
      const first = read(), frame = geometry.layerSetFrame(set.liveLayerSetTarget()), size = geometry.frameSize(frame);
      set.commitLayerSetMap('Free transform', geometry.frameSizeMap(frame, size.w * 1.5, size.h));
      const after = read(), names = labels(), box = bounds.layerContentBounds(doc().layers.find(layer => layer.id === 'shape'));
      const yellow = ([r, g, b, a]) => r === 220 && g === 220 && b === 32 && a === 255;
      const middle = { x: Math.round(box.x + box.w / 2), y: Math.round(box.y + box.h / 2) };
      const count = (length, spot) => Array.from({ length }, (_, i) => at(after, ...spot(i))).filter(yellow).length;
      const line = [count(W, x => [x, middle.y]), count(H, y => [middle.x, y])];
      useEditorStore.getState().undo();
      const undone = worst(read(), first);
      useEditorStore.getState().redo();
      return { line, undone, redone: worst(read(), after), labels: names };`);
    // Four pixels on either side, and none of them soft.
    expect(result).toEqual({ line: [8, 8], undone: 0, redone: 0, labels: ['Free transform'] });
  }, 60_000);

  it('turns a masked group’s mask with its layers, as the drag showed it', async () => {
    const result = await run<{ preview: number; undone: number; redone: number; stored: object; hiddenBefore: number; hiddenAfter: number; shownAfter: number }>(`
      open({ set: { hasMask: true } });
      renderer.createMask(doc().layers[3], 1);
      // The mask hides the paint layer's left half (red).
      renderer.uploadMaskDataTopDown('set', W, H, Float32Array.from({ length: W * H }, (_, i) => i % W < 40 ? 0 : 1));
      const first = read(), target = set.liveLayerSetTarget();
      const center = { x: 100, y: 80 }, map = geometry.rotationMap(center, Math.PI / 2);
      const moved = geometry.mappedLayerSet(target, map);
      renderer.invalidate();
      const shown = Array.from(renderer.readCompositePixelsSrgb({ ...doc(), revision: 900, layers: doc().layers.map(l => moved.get(l.id) ?? l) }).data);
      set.commitLayerSetMap('Free transform', map);
      const after = read(), group = doc().layers[3];
      // (25,30) turns to (150,5), (50,30) to (150,30).
      useEditorStore.getState().undo();
      const undone = worst(read(), first);
      useEditorStore.getState().redo();
      return { preview: worst(shown, after), undone, redone: worst(read(), after), stored: { offset: group.offset, rotation: group.rotation, quad: group.quad ?? null },
        hiddenBefore: at(first, 25, 30)[3], hiddenAfter: at(after, 149, 5)[3], shownAfter: at(after, 149, 30)[3] };`);
    expect(result.preview).toBeLessThanOrEqual(1);
    expect(result).toMatchObject({ undone: 0, redone: 0, stored: { offset: { x: 0, y: 0 }, rotation: 0, quad: null }, hiddenBefore: 0, hiddenAfter: 0, shownAfter: 255 });
  }, 60_000);

  it('hides nothing new when a group whose mask shows its edges is turned, enlarged and brought back', async () => {
    const result = await run<{ first: number[]; turned: number[]; back: number[]; hole: number[]; grown: number[]; preview: number; tokens: string[]; undone: number }>(`
      // The words and the shape are left out: a preview stretches them and the commit draws them again.
      open({ set: { hasMask: true }, words: { visible: false }, shape: { visible: false }, paint: { offset: { x: 0, y: 20 } } });
      renderer.createMask(doc().layers[3], 1);
      // Everything shows but a small hole in the green half.
      renderer.uploadMaskDataTopDown('set', W, H, Float32Array.from({ length: W * H }, (_, i) => i % W >= 28 && i % W < 34 && Math.floor(i / W) >= 30 && Math.floor(i / W) < 40 ? 0 : 1));
      const first = read(), tokens = [renderer.maskGeometryToken('set')], center = { x: 100, y: 80 };
      const target = set.liveLayerSetTarget(), half = geometry.mappedLayerSet(target, { a: 0.5, b: 0, c: 0, d: 0.5, e: 50, f: 40 });
      renderer.invalidate();
      const shown = Array.from(renderer.readCompositePixelsSrgb({ ...doc(), revision: 900, layers: doc().layers.map(l => half.get(l.id) ?? l) }).data);
      const turn = angle => set.commitLayerSetMap('Free transform', geometry.rotationMap(center, angle));
      turn(Math.PI / 2);
      tokens.push(renderer.maskGeometryToken('set'));
      const turned = read();
      turn(-Math.PI / 2);
      const back = read();
      set.commitLayerSetMap('Free transform', { a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 });
      set.commitLayerSetMap('Free transform', { a: 0.5, b: 0, c: 0, d: 0.5, e: 60, f: 40 });
      const grown = read();
      for (let i = 0; i < 4; i += 1) useEditorStore.getState().undo();
      const undone = worst(read(), first);
      tokens.push(renderer.maskGeometryToken('set'));
      set.commitLayerSetMap('Free transform', { a: 0.5, b: 0, c: 0, d: 0.5, e: 50, f: 40 });
      return { first: at(first, 5, 30), turned: [at(turned, 144, 5)[3], at(turned, 144, 11)[3]], back: at(back, 5, 30), hole: at(back, 31, 35), grown: at(grown, 65, 70), preview: worst(shown, read()), tokens, undone };`);
    const red = [220, 20, 20, 255];
    expect(result.first).toEqual(red);
    expect(result.back).toEqual(red);
    expect(result.grown).toEqual(red);
    // (25,35) turns to (145,5), and the hole's (31,35) to (145,11).
    expect(result.turned).toEqual([255, 0]);
    expect(result.hole[3]).toBe(0);
    expect(result.preview).toBeLessThanOrEqual(1);
    expect(result.undone).toBe(0);
    // Recovery must not put a mask stored before the turn back under the turned layers.
    expect(result.tokens[1]).not.toBe(result.tokens[0]);
    expect(result.tokens[2]).toBe(result.tokens[0]);
  }, 60_000);

  it('keeps what a moved group’s mask hid, and a shrunken mask’s edge smooth', async () => {
    const result = await run<{ first: number; flipped: number; levels: number }>(`
      open({ set: { hasMask: true, offset: { x: 30, y: 0 } }, paint: { offset: { x: 0, y: 20 } } });
      renderer.createMask(doc().layers[3], 1);
      // The mask came along with the group, so the strip left of it hides the paint there.
      const first = read();
      set.commitLayerSetMap('Free transform', geometry.mirrorMap({ x: 100, y: 80 }, 'horizontal'), 'horizontal');
      const flipped = read();
      open({ set: { hasMask: true }, paint: { size: { w: 200, h: 160 }, offset: { x: 0, y: 0 } } });
      renderer.uploadMaskDataTopDown('set', W, H, Float32Array.from({ length: W * H }, (_, i) => i % W < 97 + Math.floor(i / W) / 16 ? 1 : 0));
      set.commitLayerSetMap('Free transform', { a: 0.25, b: 0, c: 0, d: 0.25, e: 0, f: 0 });
      const small = read(), alphas = new Set();
      for (let y = 2; y < 38; y += 1) for (let x = 20; x < 30; x += 1) alphas.add(at(small, x, y)[3]);
      return { first: at(first, 10, 30)[3], flipped: at(flipped, 189, 30)[3], levels: alphas.size };`);
    expect(result).toMatchObject({ first: 0, flipped: 0 });
    // One read per pixel jumps between shown and hidden; averaging gives the steps between.
    expect(result.levels).toBeGreaterThanOrEqual(4);
  }, 60_000);

  it('carries a layer’s own mask and its shadow along', async () => {
    const result = await run<{ first: number[]; after: number[]; undone: number }>(`
      open({ paint: { hasMask: true, styles: [layers.createLayerStyle('drop-shadow')] } });
      renderer.createMask(doc().layers[0], 1);
      renderer.uploadMaskDataTopDown('paint', 40, 40, Float32Array.from({ length: 1600 }, (_, i) => i % 40 < 20 ? 0 : 1));
      const before = read();
      set.flipLayerSet('vertical');
      const after = read();
      const column = (data, x) => { let n = 0; for (let y = 0; y < H; y += 1) if (at(data, x, y)[0] === 20 && at(data, x, y)[1] === 200) n += 1; return n; };
      const counts = data => [column(data, 30), column(data, 50)];
      const out = { first: counts(before), after: counts(after) };
      useEditorStore.getState().undo();
      return { ...out, undone: worst(read(), before) };`);
    expect(result.first).toEqual([0, 40]);
    expect(result.after[0]).toBe(0);
    expect(result.after[1]).toBeGreaterThanOrEqual(39);
    expect(result.undone).toBe(0);
  }, 60_000);
});
