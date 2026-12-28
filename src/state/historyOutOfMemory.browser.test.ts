import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';

/**
 * The real store edits a real renderer: a masked, cropped-off paint layer and a smaller one inside a masked group, and an
 * adjustment layer with a mask. `refuse(kind, k)` makes the graphics card refuse its k-th allocation or draw from then on, the way WebGL
 * does it: nothing is written, nothing is thrown, and the error waits until it is asked for. Allocations of `card.small`
 * pixels or fewer always fit. `textures` is every texture the renderer holds now, so one that is never let go shows.
 */
async function inPage<T>(page: Page, body: string): Promise<T> {
  return await page.evaluate(async source => {
    const load = (path: string) => (0, eval)(`import(${JSON.stringify(path)})`);
    const [{ Compositor }, docs, layers, { useEditorStore }, policy, set, moves, whole, selections] = await Promise.all([
      '/src/engine/Compositor.ts', '/src/model/Document.ts', '/src/model/Layer.ts', '/src/state/editorStore.ts',
      '/src/engine/gl/glErrorPolicy.ts', '/src/state/layerSetTransform.ts', '/src/ui/canvas/hooks/selectedPixelsMove.ts',
      '/src/ui/canvas/pixelOps/wholeLayerPixelOpTransaction.ts', '/src/model/Selection.ts',
    ].map(load));
    policy.setGlPerCallErrorChecks(false); // As in the shipped build.
    const r = new Compositor(document.createElement('canvas')), gl = r.gl;
    const S = () => useEditorStore.getState();
    const card = { kind: '', at: 0, count: 0, lasting: false, pending: false, small: 0 };
    for (const [kind, names] of [['allocation', ['texImage2D']], ['draw', ['drawArrays', 'drawElements']]] as const) {
      for (const name of names) {
        const call = gl[name].bind(gl);
        gl[name] = (...args: unknown[]) => {
          const counted = card.kind === kind && (kind === 'draw' || (args[3] as number) * (args[4] as number) > card.small);
          if (counted) card.count += 1;
          if (counted && (card.count === card.at || (card.lasting && card.count > card.at))) card.pending = true;
          else call(...args);
        };
      }
    }
    const textures = new Set<unknown>();
    const make = gl.createTexture.bind(gl), free = gl.deleteTexture.bind(gl);
    gl.createTexture = () => { const made = make(); textures.add(made); return made; };
    gl.deleteTexture = (texture: unknown) => { textures.delete(texture); free(texture); };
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
      invalidateEffectCaches: () => undefined, maxTextureSize: 4096,
      copyLayerChecked: (a: string, b: string) => r.copyLayerTexture(a, b), restoreLayerChecked: (a: string, b: string) => r.restoreLayerForUndo(a, b),
      beginLazyLayerBackup: (a: string, b: string) => r.beginLazyLayerBackup(a, b),
      applySelectionCoverage: (...edit: unknown[]) => r.applySelectionCoverageToDrawable(...edit),
      captureDrawableTiles: (...tiles: unknown[]) => r.captureDrawableTiles(...tiles),
      restoreDrawableTilesChecked: (...tiles: unknown[]) => r.restoreDrawableTilesChecked(...tiles),
    });
    const paint = { ...layers.createRasterLayer({ id: 'a', name: 'A', width: 40, height: 40, offset: { x: -10, y: 0 } }), hasMask: true, parentId: 'g' };
    const small = { ...layers.createRasterLayer({ id: 'b', name: 'B', width: 24, height: 30, offset: { x: 30, y: 20 } }), parentId: 'g' };
    const group = { ...layers.createGroupLayer({ id: 'g', name: 'G', width: 64, height: 64 }), hasMask: true };
    const tone = { ...layers.createAdjustmentLayer({ id: 't', name: 'T', width: 64, height: 64, effects: [] }), hasMask: true };
    r.uploadPixelsToLayer('a', 40, 40, Uint8Array.from({ length: 6400 }, (_, i) => i % 4 === 3 ? 255 : (i * 7) % 251));
    r.uploadPixelsToLayer('b', 24, 30, Uint8Array.from({ length: 2880 }, (_, i) => i % 4 === 3 ? 255 : (i * 5) % 241));
    for (const [layer, size] of [[paint, 40], [group, 64], [tone, 64]] as const) {
      r.createMask(layer, 1);
      r.uploadMaskDataTopDown(layer.id, size, size, Float32Array.from({ length: size * size }, (_, i) => i % size < 15 ? 0.5 : 1));
    }
    const open = (activeLayerId: string) => {
      S().setDocument(docs.createDocument({ id: 'd', name: 'D', width: 64, height: 64, activeLayerId, layers: [paint, small, group, tone] }));
      S().clearHistory();
    };
    /** What each layer of the document says it has, and what the renderer holds for it. */
    const look = () => S().document.layers.map((layer: { id: string; type: string; hasMask: boolean }) => {
      const held = r.captureLayerResourceSnapshot(layer.id, 1e8);
      const bytes = (t: Record<string, unknown> | null | undefined) => t ? [t.width, t.height, ...Object.values(t).filter((v) => ArrayBuffer.isView(v)).map(String)].join() : 'none';
      return [layer.id, layer.hasMask, layer.type === 'raster' ? bytes(held?.source) : '', bytes(held?.mask)].join(':');
    }).join('\n');
    const steps = () => S().history.undoStack.map((step: { label: string }) => step.label);
    /** The textures still held once History and the spares kept for speed are let go, so the next step starts from none. */
    const held = () => { S().clearHistory(); r.releaseTransientGpuMemory(); return textures.size; };
    const kit = { policy, docs, layers, moves, whole, selections, held, S, r, set, open, look, refuse, steps, card, useEditorStore };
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
  'flip a masked group': ['g', "set.flipLayerSet('horizontal')"],
} as const;

describe('a full graphics card', () => {
  // A flip asks for the memory it draws in, but not whether the drawing itself was taken.
  it.each(Object.entries(EDITS).flatMap(([name, [active, edit]]) => ['allocation', 'draw'].map((kind) => [name, kind, active, edit]))
    .filter(([name, kind]) => !(name === 'flip a masked group' && kind === 'draw')))(
    '%s, a refused %s: the edit is made whole or not at all, and one Undo brings the pixels back', async (_name, kind, active, edit) => {
      const result = await run<{ wrong: string[]; refused: number }>(`
        const wrong = [], edit = () => { ${edit} };
        let refused = 0;
        open('${active}');
        held();
        const before = look();
        edit(); const after = look(); S().undo('press');
        if (look() !== before) wrong.push('an ordinary Undo');
        const textures = held();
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
          if (held() > textures) { wrong.push(k + ': ' + (held() - textures) + ' textures never let go'); break; }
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
        S().undo('press');
        if (held() > textures) wrong.push('Undo and Redo: ' + (held() - textures) + ' textures never let go');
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

const MOVES = {
  'on a layer as large as the photo': ['photo', 6, 4],
  'past the edge of the photo': ['photo', 40, 0],
  'on a small layer': ['small', 9, 7],
  'from a small layer past the edge': ['small', 45, 0],
  'on a masked small layer, softly selected': ['small', 9, 7, 'masked'],
  'from a masked small layer past the edge, softly selected': ['small', 45, 0, 'masked'],
} as const;

it.each(Object.entries(MOVES))('selected pixels moved %s: a refused drop puts them back, a made one is undone whole', async (_name, [id, dx, dy, masked]) => {
  const result = await run<{ wrong: string[]; refused: number }>(`
    const size = { photo: 64, small: 24 }['${id}'], at = { photo: 0, small: 10 }['${id}'], wrong = [];
    const hasMask = ${masked === 'masked'};
    const layer = { ...layers.createRasterLayer({ id: '${id}', name: 'L', width: size, height: size, offset: { x: at, y: at } }), hasMask };
    r.uploadPixelsToLayer('${id}', size, size, Uint8Array.from({ length: size * size * 4 }, (_, i) => i % 4 === 3 ? 255 : (i * 7) % 251));
    if (hasMask) {
      r.createMask(layer, 1);
      r.uploadMaskDataTopDown(layer.id, size, size, Float32Array.from({ length: size * size }, (_, i) => (i % 5) / 4));
    }
    const inside = Float32Array.from({ length: 4096 }, (_, i) => i % 64 >= at + 2 && i % 64 < at + size - 6 && i >= 64 * (at + 2) && i < 64 * (at + size - 4) ? (hasMask && i % 3 === 0 ? 0.5 : 1) : 0);
    S().setDocument({ ...docs.createDocument({ id: 'm', name: 'M', width: 64, height: 64, activeLayerId: '${id}', layers: [layer] }),
      selection: selections.createSelectionFromMask(64, 64, inside) });
    S().clearHistory();
    const state = () => look() + JSON.stringify(S().document.layers.map(({ offset, size, sourceSize }) => [offset, size, sourceSize]));
    // The kept copy of the layer goes with the tool, as it does in the editor.
    const drag = () => {
      const move = moves.beginSelectedPixelsMove(r.gl.canvas, r, S().document, S().document.layers[0], false);
      move.moveTo({ x: ${dx}, y: ${dy} });
      move.commit();
    };
    const before = state();
    drag(); const after = state(); S().undo('press'); moves.endMovedSelectionRun();
    if (after === before || state() !== before) wrong.push('an ordinary move');
    const textures = held();
    let refused = 0;
    // The card has room again after one refusal, or none from there on. The second drag starts from the copy the first one kept.
    for (const [lasting, second] of [[false, false], [true, false], [false, true], [true, true]]) for (let k = 1; k < 60; k += 1) {
      const at = [k, lasting ? 'lasting' : 'once', second ? 'second drag' : 'first drag'].join(' ');
      if (second) drag();
      const from = state(), depth = steps().length;
      useEditorStore.setState({ historyMemoryWarning: null });
      refuse('allocation', k, drag, lasting);
      const { count } = card;
      if (steps().length === depth) {
        refused += 1;
        if (state() !== from) wrong.push(at + ': refused, but changed');
        if (!S().historyMemoryWarning) wrong.push(at + ': refused without a word');
      } else {
        if (!second && state() !== after) wrong.push(at + ': made in part');
        S().undo('press');
        if (state() !== from) wrong.push(at + ': Undo lost pixels');
      }
      if (second) S().undo('press');
      if (state() !== before) wrong.push(at + ': the first place is lost');
      moves.endMovedSelectionRun();
      if (held() > textures) { wrong.push(at + ': ' + (held() - textures) + ' textures never let go'); break; }
      if (count < k) break;
    }
    // Undo and Redo of the drop, each refused in turn, then pressed again.
    drag();
    for (const [press, back, to] of [['undo', 'redo', before], ['redo', 'undo', after]]) for (let k = 1; k < 20; k += 1) {
      const depth = steps().length, from = state();
      refuse('allocation', k, () => S()[press]('press'));
      const { count } = card;
      if (steps().length === depth) {
        if (state() !== from) wrong.push(press + ' ' + k + ': refused, but changed');
        S()[press]('press');
      }
      if (state() !== to) { wrong.push(press + ' ' + k + ': not what History says'); break; }
      if (count < k) break;
      S()[back]('press');
    }
    return { wrong, refused };`);
  expect(result.wrong).toEqual([]);
  expect(result.refused).toBeGreaterThan(0);
}, 60_000);

it('a filter that finds the card full after it wrote the layer puts the layer back', async () => {
  const result = await run<{ wrong: string[]; refused: number }>(`
    const wrong = [], output = new Uint8Array(6400).fill(255), layer = { id: 'a' }, bridge = S().resourceBridge;
    let refused = 0;
    card.small = 64; // The check that two layers are equal needs a few pixels; the copies need the layer's size.
    for (let k = 1; k < 20; k += 1) {
      open('a');
      const before = look();
      const thrown = refuse('allocation', k, () => whole.commitWholeLayerPixelOpTransaction({
        backupId: 'filter before ' + k, finalId: 'filter after ' + k, layerId: 'a', expectedDocumentId: 'd', expectedRevision: S().document.revision + 1,
        original: null, expected: { width: 40, height: 40, data: output }, copyLayer: bridge.copyLayerChecked, upload: () => undefined, readback: () => null,
        uploadAndVerify: () => { r.uploadPixelsToLayer('a', 40, 40, output); return true; },
        verifyRollback: () => r.verifyLayerMatchesBackupBitExact('a', 'filter before ' + k),
        restoreLayer: bridge.restoreLayerChecked, disposeBackup: bridge.disposeBackup,
        commit: () => S().commitCompletedResourceCommand('Filter', () => bridge.restoreLayer('filter after ' + k, 'a'), () => bridge.restoreLayer('filter before ' + k, 'a'), ['filter after ' + k, 'filter before ' + k], 1),
      }), true);
      const { count } = card;
      if (steps().length === 0) refused += 1; else S().undo('press');
      if (thrown === 'WholeLayerPixelOpIntegrityError') wrong.push(k + ': not put back');
      if (look() !== before) wrong.push(k + ': changed, and not in History');
      if (count < k) break;
    }
    return { wrong, refused };`);
  expect(result.wrong).toEqual([]);
  expect(result.refused).toBeGreaterThan(1);
}, 60_000);

it('a read the card refused gives no picture, even when another step has picked up the error', async () => {
  const result = await run<boolean[]>(`
    open('b');
    const layer = S().document.layers.find((one) => one.id === 'b');
    const first = await r.readLayerPixelsSrgbAsync(layer); // Loads what the read needs, so the next one is sent off at once.
    const reading = r.readLayerPixelsSrgbAsync(layer);
    await Promise.resolve();
    card.pending = true;
    policy.glBatchClean(r.gl);
    return [first !== null, await reading === null, await r.readLayerPixelsSrgbAsync(layer) !== null];`);
  expect(result).toEqual([true, true, true]);
}, 60_000);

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
