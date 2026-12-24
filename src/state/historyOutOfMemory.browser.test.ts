import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';

/**
 * The real store edits a real renderer: a masked, cropped-off paint layer inside a masked group, and an adjustment layer
 * with a mask. `refuse(kind, k)` makes the graphics card refuse its k-th allocation or draw from then on, the way WebGL
 * does it: nothing is written, nothing is thrown, and the error waits until it is asked for.
 */
async function inPage<T>(page: Page, body: string): Promise<T> {
  return await page.evaluate(async source => {
    const load = (path: string) => (0, eval)(`import(${JSON.stringify(path)})`);
    const [{ Compositor }, docs, layers, { useEditorStore }, policy, set] = await Promise.all([
      '/src/engine/Compositor.ts', '/src/model/Document.ts', '/src/model/Layer.ts', '/src/state/editorStore.ts',
      '/src/engine/gl/glErrorPolicy.ts', '/src/state/layerSetTransform.ts',
    ].map(load));
    policy.setGlPerCallErrorChecks(false); // As in the shipped build.
    const r = new Compositor(document.createElement('canvas')), gl = r.gl;
    const S = () => useEditorStore.getState();
    const card = { kind: '', at: 0, count: 0, lasting: false, pending: false };
    for (const [kind, names] of [['allocation', ['texImage2D']], ['draw', ['drawArrays', 'drawElements']]] as const) {
      for (const name of names) {
        const call = gl[name].bind(gl);
        gl[name] = (...args: unknown[]) => {
          if (card.kind === kind) card.count += 1;
          if (card.kind === kind && (card.count === card.at || (card.lasting && card.count > card.at))) card.pending = true;
          else call(...args);
        };
      }
    }
    const error = gl.getError.bind(gl);
    gl.getError = () => { if (!card.pending) return error(); card.pending = false; return gl.OUT_OF_MEMORY; };
    const refuse = (kind: string, at: number, step: () => void, lasting = false) => {
      Object.assign(card, { kind, at, count: 0, lasting });
      try { step(); return null; } catch (thrown) { return (thrown as Error).constructor.name; } finally { Object.assign(card, { kind: '', at: 0, pending: false }); }
    };
    // The same functions as in CanvasView.
    S().setResourceBridge({
      copyLayer: (a: string, b: string) => r.copyLayerForUndo(a, b), restoreLayer: (a: string, b: string) => r.restoreLayerForUndo(a, b),
      replaceLayer: (a: string, b: string, mask?: string) => r.replaceLayerTexture(a, b, mask),
      copyMask: (a: string, b: string) => r.copyMaskTexture(a, b), restoreMask: (a: string, b: string) => r.restoreMaskTexture(a, b),
      replaceMask: (a: string, b: string) => r.replaceMaskTexture(a, b), createMask: (made: unknown, fill: number) => r.createMask(made, fill),
      deleteMask: (id: string) => r.deleteMaskResource(id), disposeLayer: (id: string) => r.disposeLayerResource(id), disposeBackup: (id: string) => r.disposeBackupResource(id),
      applyMask: (id: string) => r.applyMaskToLayer(id, S().document?.layers.find((l: { id: string }) => l.id === id)),
      flipLayer: (id: string, h: boolean, v: boolean) => r.flipLayerResources(id, h, v), bakeMaskPlacement: (made: unknown) => r.bakeMaskPlacement(made),
      resampleDrawable: (id: string, kind: string, rect: unknown, w: number, h: number) => r.resampleDrawableToLayer(id, kind, rect, w, h),
      invalidateEffectCaches: () => undefined,
    });
    const paint = { ...layers.createRasterLayer({ id: 'a', name: 'A', width: 40, height: 40, offset: { x: -10, y: 0 } }), hasMask: true, parentId: 'g' };
    const group = { ...layers.createGroupLayer({ id: 'g', name: 'G', width: 64, height: 64 }), hasMask: true };
    const tone = { ...layers.createAdjustmentLayer({ id: 't', name: 'T', width: 64, height: 64, effects: [] }), hasMask: true };
    r.uploadPixelsToLayer('a', 40, 40, Uint8Array.from({ length: 6400 }, (_, i) => i % 4 === 3 ? 255 : (i * 7) % 251));
    for (const [layer, size] of [[paint, 40], [group, 64], [tone, 64]] as const) {
      r.createMask(layer, 1);
      r.uploadMaskDataTopDown(layer.id, size, size, Float32Array.from({ length: size * size }, (_, i) => i % size < 15 ? 0.5 : 1));
    }
    const open = (activeLayerId: string) => {
      S().setDocument(docs.createDocument({ id: 'd', name: 'D', width: 64, height: 64, activeLayerId, layers: [paint, group, tone] }));
      S().clearHistory();
    };
    /** What each layer of the document says it has, and what the renderer holds for it. */
    const look = () => S().document.layers.map((layer: { id: string; type: string; hasMask: boolean }) => {
      const held = r.captureLayerResourceSnapshot(layer.id, 1e8);
      const bytes = (t: Record<string, unknown> | null | undefined) => t ? [t.width, t.height, ...Object.values(t).filter((v) => ArrayBuffer.isView(v)).map(String)].join() : 'none';
      return [layer.id, layer.hasMask, layer.type === 'raster' ? bytes(held?.source) : '', bytes(held?.mask)].join(':');
    }).join('\n');
    const steps = () => S().history.undoStack.map((step: { label: string }) => step.label);
    const kit = { S, r, set, open, look, refuse, steps, card, useEditorStore };
    const run = new Function('kit', `return (async () => { const { ${Object.keys(kit).join(', ')} } = kit; ${source} })()`);
    try { return await run(kit); } finally { r.dispose(); }
  }, body) as T;
}

let host: Awaited<ReturnType<typeof startModuleBrowser>>;
beforeAll(async () => { host = await startModuleBrowser(); }, 60_000);
afterAll(async () => { await host?.close(); }, 60_000);
async function run<T>(body: string): Promise<T> {
  const page = await host.browser.newPage();
  try { await page.goto(host.url); return await inPage<T>(page, body); } finally { await page.close(); }
}

const EDITS = {
  'delete layer': ['a', 'S().deleteActiveLayer(false)'],
  'delete masked adjustment': ['t', 'S().deleteActiveLayer(false)'],
  'crop layer': ['a', "S().cropLayerToBounds('a')"],
  'delete mask': ['a', "S().deleteLayerMask('a')"],
  'apply mask': ['a', "S().applyLayerMask('a')"],
  ungroup: ['g', "S().ungroupLayer('g')"],
} as const;

describe('a full graphics card', () => {
  it.each(Object.entries(EDITS).flatMap(([name, [active, edit]]) => ['allocation', 'draw'].map((kind) => [name, kind, active, edit])))(
    '%s, a refused %s: the edit is made whole or not at all, and one Undo brings the pixels back', async (_name, kind, active, edit) => {
      const result = await run<{ wrong: string[]; refused: number }>(`
        const wrong = [], edit = () => { ${edit} };
        let refused = 0;
        open('${active}');
        const before = look();
        edit(); const after = look(); S().undo('press');
        if (look() !== before) wrong.push('an ordinary Undo');
        for (let k = 1; k < 40; k += 1) {
          useEditorStore.setState({ historyMemoryWarning: null });
          refuse('${kind}', k, edit); // The card has room again after this.
          if (card.count < k) { S().undo('press'); break; }
          if (steps().length === 0) {
            refused += 1;
            if (look() !== before) wrong.push(k + ': refused, but changed');
            if (!S().historyMemoryWarning) wrong.push(k + ': refused without a word');
          } else {
            if (look() !== after) wrong.push(k + ': made in part');
            S().undo('press');
            if (look() !== before) wrong.push(k + ': Undo lost pixels');
          }
        }
        // Undo and Redo, each refused in turn, then pressed again.
        edit();
        for (const [press, back, from, to] of [['undo', 'redo', after, before], ['redo', 'undo', before, after]]) {
          for (let k = 1; k < 40; k += 1) {
            const depth = steps().length;
            refuse('${kind}', k, () => S()[press]('press'));
            const count = card.count;
            if (steps().length === depth) S()[press]('press');
            if (look() !== to) { wrong.push(press + ' ' + k + ': the photo is not what History says'); break; }
            if (count < k) break;
            S()[back]('press');
            if (look() !== from) { wrong.push(press + ' ' + k + ': the way back is wrong'); break; }
          }
        }
        return { wrong, refused };`);
      expect(result.wrong).toEqual([]);
      expect(result.refused).toBeGreaterThan(0);
    }, 60_000);

  it('starts no stroke whose pixels it cannot keep, and Undo of a whole-layer step needs no room', async () => {
    const result = await run<Record<string, unknown>>(`
      open('a');
      const before = look();
      const lazy = refuse('allocation', 1, () => r.beginLazyLayerBackup('a', 'stroke'), true);
      const lazyMask = refuse('allocation', 1, () => r.beginLazyMaskBackup('a', 'mask stroke'), true);
      r.copyLayerForUndo('a', 'kept');
      r.clearLayer('a', [1, 0, 0, 1]);
      const cleared = look() !== before;
      refuse('allocation', 1, () => r.restoreLayerForUndo('kept', 'a'), true);
      return { lazy, lazyMask, cleared, back: look() === before };`);
    expect(result).toEqual({ lazy: 'TextureRefusedError', lazyMask: 'TextureRefusedError', cleared: true, back: true });
  }, 60_000);
});

it('an old graphics error left waiting refuses no edit', async () => {
  const result = await run<{ left: string[]; same: boolean }>(`
    open('a');
    const before = look();
    card.pending = true;
    S().deleteActiveLayer(false);
    const left = steps();
    S().undo('press');
    return { left, same: look() === before };`);
  expect(result).toEqual({ left: ['Delete layer'], same: true });
}, 60_000);

it('Undo brings back the mask of an adjustment layer whose mask and then layer were deleted', async () => {
  const result = await run<{ left: string[]; same: boolean }>(`
    open('t');
    const before = look();
    S().deleteLayerMask('t');
    S().deleteActiveLayer(false);
    for (let press = 0; press < 3; press += 1) S().undo('press');
    return { left: steps(), same: look() === before };`);
  expect(result).toEqual({ left: [], same: true });
}, 60_000);
