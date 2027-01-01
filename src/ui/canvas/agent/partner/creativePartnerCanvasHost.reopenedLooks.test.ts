import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { cloneLayerForest } from '@/state/layerStateHelpers';
import { documentAdjustmentAreaRecords } from '@/model/adjustmentAreaRecords';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, createLayerStyle, type Layer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { markAskPhotoKeepTakenOff, recordAskPhotoKeep } from '@/lib/library/askPhotoEditMemory';
import { askEarlierKeepUndoTarget, askPhotoKeepMemory } from '@/ui/automation/agentRun/creative/partner/host/askDocumentConversations';
import { resetAskAreaState } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { waitForStateUnderLoad as waitForState } from '@/test/waitForUnderLoad';
import { askConversationHarness } from './creativePartnerCanvasHostConversationTestHarness';
import { createRealSessionHarness, productPhoto, sessions } from './creativePartnerCanvasHostTestHarness';

const subjectCutout = vi.hoisted(() => ({ compute: vi.fn() }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({ computeSubjectCutout: subjectCutout.compute }));

// The model finds nothing unless a test gives it an answer. The mock keeps an answer from one test to the next.
subjectCutout.compute.mockResolvedValue(null as never);

afterEach(() => {
  for (const session of sessions.splice(0)) session.dispose();
  resetAskAreaState();
  useEditorStore.getState().setDocument(null);
  vi.clearAllMocks();
});

describe('Ask crop, straighten and denoise end-to-end through the canvas host', () => {
  const { conversing, reopened, unmarked, nodes, horizon, layersNow, keepsSaying, chance } = askConversationHarness();

  describe('"undo" on a reopened project photo', () => {
    const stored = new Map<string, string>();
    beforeEach(() => {
      stored.clear();
      vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); } });
    });
    afterEach(() => { vi.unstubAllGlobals(); });
    /** One visit's Keep, remembered as the workspace does it. */
    const visit = async (ask: Awaited<ReturnType<typeof conversing>>, name: string, words: string) => {
      await ask.say(words);
      const before = useEditorStore.getState().document!, graph = ask.view().currentDraft!.graph;
      expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
      recordAskPhotoKeep('photo', askPhotoKeepMemory({ visit: name, graph, wordings: [words], before, after: useEditorStore.getState().document!, storageKey: 'photo' })!);
    };
    const undo = () => {
      const { document, deleteEffects } = useEditorStore.getState();
      const target = askEarlierKeepUndoTarget({ text: 'undo', keptUndoAvailable: false, hasDraft: false, undoStack: [], storageKey: 'photo', document });
      if (!target) return false;
      expect(deleteEffects('Take off', target.nodes, target.changed)).toBe(true);
      markAskPhotoKeepTakenOff('photo', target.visit);
      return true;
    };
    const values = () => nodes().map(({ type, params }) => ({ type, params }));

    it.each([
      { requests: ['make it warmer', 'add a vignette'] },
      { requests: ['make it warmer and add a vignette', 'make it warmer'] },
      { requests: ['make it warmer', 'add a vignette', 'make it warmer'] },
      { requests: ['make it warmer', 'make it warmer', 'make it warmer'] },
      // The last Keep has a layer of its own, which stays behind empty. Ask takes such a layer for the person's and lays the next look on top.
      { requests: ['make it warmer', 'make it warmer and add a vignette', 'brighten it'], onTop: 1 },
    ])('takes off one Keep at a time, newest first: $requests', async ({ requests, onTop = 0 }) => {
      let ask = await conversing(horizon());
      const after: ReturnType<typeof values>[] = [[]];
      for (const [index, words] of requests.entries()) {
        if (index) ask = await reopened(ask.h);
        const ids = nodes().map(effect => effect.id);
        await visit(ask, `visit-${index}`, words);
        // A later Keep never changes the id of a look, not even of one it changes in place.
        expect(nodes().map(effect => effect.id)).toEqual(expect.arrayContaining(ids));
        after.push(values());
      }
      ask = await reopened(ask.h);
      const whole = nodes();
      for (const expected of after.slice(0, -1).reverse()) {
        expect(undo()).toBe(true);
        expect(values()).toEqual(expected);
      }
      expect(undo()).toBe(false);
      // Undo puts each back, and then "undo" starts over from the newest.
      for (const _ of after.slice(1)) useEditorStore.getState().undo();
      expect(nodes()).toEqual(whole);
      expect(undo()).toBe(true);
      expect(values()).toEqual(after.at(-2));
      // What is left in the layer is still Ask's: after another reload it changes in place.
      const left = nodes();
      ask = await reopened(ask.h);
      await ask.say('make it warmer');
      expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
      expect(nodes()).toHaveLength(left.length + onTop);
    });
    it('takes off a look kept inside a selection with its area, and leaves the same look over the whole photo', async () => {
      const first = await conversing(horizon()), mask = new Float32Array(400 * 300), same = ({ id: _id, ...effect }: AdjustmentNode) => effect;
      for (let y = 100; y < 200; y++) mask.fill(1, y * 400 + 100, y * 400 + 250);
      const select = (selection: Document['selection']) => { useEditorStore.getState().setDocument({ ...useEditorStore.getState().document!, selection }); };
      await visit(first, 'whole', 'make it warmer');
      const marked = await reopened(first.h, () => { select(createSelectionFromMask(400, 300, mask, 0)); });
      await visit(marked, 'marked', 'make the whole photo warmer');
      const [whole, within] = nodes().map(same);
      expect(within).toMatchObject({ params: whole!.params, asLeft: whole!.asLeft, area: { id: expect.any(String) } });
      for (const step of ['undo', 'redo'] as const) { useEditorStore.getState()[step](); expect(nodes().map(effect => !!effect.area)).toEqual(step === 'undo' ? [false] : [false, true]); }
      const again = await reopened(marked.h), document = useEditorStore.getState().document!;
      expect(documentAdjustmentAreaRecords(document)[0]!.bounds).toEqual({ x: 100, y: 100, w: 150, h: 100 });
      for (const layer of [document.layers[0]!, cloneLayerForest(document, [document.layers[0]!.id]).clones[0]!]) expect(layer.effects.map(same)).toEqual([whole, within]);
      expect(undo()).toBe(true);
      expect(nodes().map(same)).toEqual([{ ...whole, asLeft: expect.any(String) }]);
      await visit(await reopened(again.h, () => { select(null); }), 'last', 'make it warmer');
      expect(nodes()).toHaveLength(1); // What was left is Ask's again, so it changed in place.
    });
  });

  it('knows its looks in a project saved with the fingerprint in their ids', async () => {
    const first = await conversing(horizon());
    await first.say('make it warmer and add a vignette');
    expect(await first.h.session.keep(first.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const { document } = useEditorStore.getState();
    useEditorStore.getState().setDocument({ ...document!, layers: document!.layers.map(layer => ({ ...layer, effects: layer.effects.map(({ asLeft, ...effect }) =>
      ({ ...effect, id: effect.id.replace(/^cp-(global|effect|local)-/u, `cp-$1-${asLeft}-`) })) })) });
    const ask = await reopened(first.h), saved = nodes();
    expect(saved.every(effect => /^cp-[a-z]+-[0-9a-f]{16}-/u.test(effect.id) && !effect.asLeft)).toBe(true);
    await ask.say('make it warmer');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(nodes().map(effect => effect.id)).toEqual(saved.map(effect => effect.id));
    expect(nodes()[0]!.params).not.toEqual(saved[0]!.params);
    const again = await reopened(ask.h);
    await again.say('make it warmer');
    expect(await again.h.session.keep(again.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(nodes()).toHaveLength(saved.length);
  });

  it('keeps the selected adjustment selected through the next Keep and its Undo', async () => {
    const ask = await conversing(horizon());
    for (const words of ['brighten it', 'add a vignette']) {
      await ask.say(words);
      expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    }
    const vignette = nodes().find(effect => effect.type === 'vignette')!.id;
    useEditorStore.setState({ selectedEffectId: vignette });
    await ask.say('make it warmer');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().selectedEffectId).toBe(vignette);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().selectedEffectId).toBe(vignette);
  });

  it.each([
    { where: 'on the photo', photo: horizon, kept: ['brighten it'], again: 'brighten it', field: 'exposure' },
    { where: 'kept to the product', photo: () => productPhoto(400, 300).pixels, kept: ['brighten it'], again: 'brighten it', field: 'exposure' },
    { where: 'kept to the product, sharpened', photo: () => productPhoto(400, 300).pixels, kept: ['sharpen it'], again: 'sharpen it', field: 'scale' },
    { where: 'in a layer of its own', photo: horizon, kept: ['make it warmer', 'reduce noise', 'Keep', 'brighten it'], again: 'brighten it', field: 'exposure' },
  ])('changes a look $where that was kept before the photo was reopened, in one Undo step', async ({ photo, kept, again, field }) => {
    const first = await conversing(photo());
    for (const text of [...kept, 'Keep']) {
      if (text === 'Keep') expect(await first.h.session.keep(first.view().publicationReview!)).toMatchObject({ code: 'committed' });
      else await first.say(text);
    }
    const ask = await reopened(first.h);
    const saved = nodes(), once = saved.find(effect => field in effect.params)!;
    await ask.say(again);
    expect(ask.h.shownPreview()!.layers.flatMap(layer => layer.effects).filter(effect => effect.type === once.type)).toHaveLength(1);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const twice = nodes();
    expect(twice.map(effect => effect.type).sort()).toEqual(saved.map(effect => effect.type).sort());
    expect(twice.find(effect => effect.type === once.type)!.params[field]).toBeGreaterThan(once.params[field] as number);
    // A look nobody asked about again stays the very same one.
    if (kept[0] === 'make it warmer') for (const other of saved.filter(effect => effect !== once)) expect(twice.map(unmarked)).toContainEqual(unmarked(other));
    useEditorStore.getState().undo();
    expect(nodes()).toEqual(saved);
    for (const layer of useEditorStore.getState().document!.layers) if (layer.hasMask) expect(ask.h.maskStore.has(layer.id)).toBe(true);
    useEditorStore.getState().redo();
    expect(nodes()).toEqual(twice);
  });

  const editLayer = (change: (layer: Layer) => Layer) => () => {
    const document = useEditorStore.getState().document!;
    useEditorStore.getState().setDocument({ ...document, layers: document.layers.map((layer, index) => index ? change(layer) : layer) });
  };
  const maskSet = (properties: Partial<NonNullable<Layer['maskProperties']>>) => editLayer(layer => ({ ...layer, maskProperties: { inverted: false, feather: 0, density: 1, ...properties } }));
  /** Paints `size` by `size` pixels out of (or, off the product, into) the mask, as one touch of the brush does. */
  const paintMask = (size: number, x = 25, y = 30) => (h: ReturnType<typeof createRealSessionHarness>) => {
    for (const mask of h.maskStore.values()) for (let row = y; row < y + size; row++) for (let at = x; at < x + size; at++) {
      const index = (mask.height - 1 - row) * mask.width + at;
      mask.data[index] = mask.data[index]! > 0.5 ? 0 : 1;
    }
  };
  it.each([
    { what: 'a look with a value Ask cannot set', edit: editLayer(layer => ({ ...layer, effects: layer.effects.map(effect => effect.type === 'exposure' ? { ...effect, params: { ...effect.params, blackLevel: 0.1 } } : effect) })) },
    { what: 'a look whose slider was moved', edit: editLayer(layer => ({ ...layer, effects: layer.effects.map(effect => effect.type === 'exposure' ? { ...effect, params: { ...effect.params, exposure: 0.5 } } : effect) })) },
    { what: 'a layer made see-through by hand', edit: editLayer(layer => ({ ...layer, opacity: 0.5 })) },
    { what: 'a look made by hand', edit: editLayer(layer => ({ ...layer, effects: layer.effects.map((effect, index) => ({ ...effect, id: `effect-by-hand-${index}` })) })) },
    { what: 'an inverted mask', edit: maskSet({ inverted: true }) }, { what: 'a thinned mask', edit: maskSet({ density: 0.4 }) },
    { what: 'a feathered mask', edit: maskSet({ feather: 40 }) }, { what: 'a moved mask', edit: maskSet({ offset: { x: 60, y: 0 } }) },
    { what: 'a mask with one pixel painted out', edit: paintMask(1) }, { what: 'a mask with a label painted out', edit: paintMask(6) },
    { what: 'a mask with a pixel painted in', edit: paintMask(1, 200, 200) },
  ].flatMap(change => [true, false].map(reload => ({ ...change, reload }))))('leaves $what alone, and lays the new look beside it (after a reload: $reload)', async ({ edit, reload }) => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await first.say('brighten it');
    expect(await first.h.session.keep(first.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const ask = await reopened(first.h, edit, reload);
    const before = useEditorStore.getState().document!.layers, masks = [...ask.h.maskStore].map(([id, mask]) => [id, mask.data.slice()] as const);
    await ask.say('brighten it');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().document!.layers.slice(0, before.length)).toEqual(before);
    for (const [id, data] of masks) expect(ask.h.maskStore.get(id)!.data).toEqual(data);
    expect(nodes().filter(effect => effect.type === 'exposure')).toHaveLength(2);
  });

  it('leaves a look kept in a marked area alone when the whole reopened photo is asked for', async () => {
    const mask = new Float32Array(400 * 300);
    for (let y = 100; y < 200; y++) mask.fill(1, y * 400 + 100, y * 400 + 150);
    const first = await conversing(productPhoto(400, 300).pixels, () => {
      useEditorStore.setState({ document: { ...useEditorStore.getState().document!, selection: createSelectionFromMask(400, 300, mask, 0) } });
    });
    await first.say('make it brighter');
    expect(await first.h.session.keep(first.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const ask = await reopened(first.h);
    const marked = nodes();
    await ask.say('brighten it');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(nodes().slice(0, marked.length)).toEqual(marked);
    expect(nodes().filter(effect => effect.type === 'exposure')).toHaveLength(2);
  });

  it.each([true, false])('leaves a product look cut by a selection alone (after a reload: %s)', async reload => {
    const mask = new Float32Array(400 * 300);
    for (let y = 20; y < 50; y++) mask.fill(1, y * 400 + 15, y * 400 + 30);
    const first = await conversing(productPhoto(400, 300).pixels, () => {
      useEditorStore.setState({ document: { ...useEditorStore.getState().document!, selection: createSelectionFromMask(400, 300, mask, 0) } });
    });
    await keepsSaying(first, 'make the whole photo brighter');
    const ask = await reopened(first.h, undefined, reload), before = layersNow();
    await keepsSaying(ask, 'brighten it');
    expect(layersNow().slice(0, before.length)).toEqual(before);
  });

  it.each([true, false].flatMap(reload => ['make it warmer', 'make it warmer, including the background'].map(under => [under, reload] as const)))(
    'does not reach under a hand-painted product mask for "%s" (after a reload: %s)', async (under, reload) => {
      const first = await conversing(productPhoto(400, 300).pixels);
      await keepsSaying(first, under);
      const second = await reopened(first.h, undefined, reload);
      await keepsSaying(second, 'brighten it');
      const ask = await reopened(second.h, h => {
        const { data } = h.maskStore.get(layersNow().at(-1)!.id)!, at = (299 - 35) * 400 + 30;
        data[at] = data[at]! > 0.5 ? 0 : 1;
      }, reload);
      const before = layersNow();
      await keepsSaying(ask, 'make it warmer');
      expect(layersNow().slice(0, before.length)).toEqual(before);
    });

  it('forgets what it knew of a layer on Continue From This Photo', async () => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'sharpen it');
    const ask = await reopened(first.h);
    await ask.say('sharpen it');
    const document = useEditorStore.getState().document!, mask = ask.h.maskStore.get(document.layers[1]!.id)!.data, base = ask.h.layerStore.get(document.layers[0]!.id)!.data;
    for (let at = 264 * 400 + 25; at < 264 * 400 + 35; at++) mask[at] = mask[at]! > 0.5 ? 0 : 1;
    // On this background Ask no longer looks for a product.
    for (let at = 0; at < base.length; at += 4) if (Math.min(base[at]!, base[at + 1]!, base[at + 2]!) > 220) base.fill(80, at, at + 3);
    useEditorStore.getState().setDocument({ ...document, revision: document.revision + 1 });
    expect(await ask.h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
    const before = layersNow();
    await keepsSaying(ask, 'sharpen it');
    expect(layersNow().slice(0, before.length)).toEqual(before);
  });

  /** Asks and keeps, where the photo may be one Ask cannot edit or the request one it cannot serve. Gives the draft that was kept. */
  const asks = async (ask: Awaited<ReturnType<typeof conversing>>, text: string) => {
    if (!ask.admitted) return null;
    ask.h.session.client.dispatch({ type: 'submit', text, context: ask.view().inputContext });
    await waitForState(() => { expect(ask.view().execution).toBe('idle'); expect(ask.view().publicationReview ?? ask.view().refusal).not.toBeNull(); }).catch(() => null);
    const draft = ask.view().publicationReview ? ask.h.shownPreview() : null;
    if (draft) expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    return draft;
  };
  /** Every layer is as it was. On the photo, a new look of Ask's own may follow the effects already there. */
  const sameUnder = (after: readonly Layer[], before: readonly Layer[]) => {
    const [photo, ...rest] = before;
    if (!photo) return;
    expect({ ...after[0]!, effects: after[0]!.effects.slice(0, photo.effects.length) }).toEqual(photo);
    expect(after.slice(1, before.length)).toEqual(rest);
  };

  const maskPhoto = (h: ReturnType<typeof createRealSessionHarness>) => {
    h.maskStore.set(layersNow()[0]!.id, { width: 400, height: 300, storageMutationGeneration: 1, data: new Float32Array(400 * 300).fill(1, 0, 60000) });
  };
  it.each(([
    ['locked', { locked: true }], ['given a style', { styles: [createLayerStyle('color-overlay')] }], ['moved', { offset: { x: 40, y: 0 } }], ['given a mask', { hasMask: true }],
    ['turned', { rotation: 0.1 }], ['made smaller', { size: { w: 300, h: 225 } }], ['blended by tone', { blendIf: { thisLayer: [0, 0, 200, 220] } as never }],
    ['labelled', { colorLabel: 'red' }], ['given a property Ask has never heard of', { futureSetting: 1 } as Partial<Layer>],
  ] satisfies [string, Partial<Layer>][]).flatMap(([what, more]) => [null, 'brighten it'].map(second => ({ what, more: more as Partial<Layer>, second }))))(
    'leaves the looks on a photo layer that was $what alone (another Ask look above it: $second)', async ({ more, second }) => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'make it warmer, including the background');
    const between = await reopened(first.h, undefined, false);
    if (second) await keepsSaying(between, second);
    const ask = await reopened(between.h, h => {
      const document = useEditorStore.getState().document!;
      useEditorStore.getState().setDocument({ ...document, layers: document.layers.map((layer, index) => index ? layer : { ...layer, ...more }) });
      if (more.hasMask) maskPhoto(h);
    }, false, true);
    const before = layersNow();
    await asks(ask, 'make it warmer');
    sameUnder(layersNow(), before);
  });

  it.each([true, false])('changes a look where the person put its layer (after a reload: %s)', async reload => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'brighten it');
    const second = await reopened(first.h, undefined, reload);
    await keepsSaying(second, 'add contrast');
    const ask = await reopened(second.h, () => {
      const document = useEditorStore.getState().document!, [photo, light, contrast] = document.layers;
      useEditorStore.getState().setDocument({ ...document, layers: [photo!, contrast!, light!] });
    }, reload);
    const before = layersNow();
    await keepsSaying(ask, 'add contrast');
    expect(layersNow().map(layer => layer.id)).toEqual(before.map(layer => layer.id));
    expect([layersNow()[0], layersNow()[2]]).toEqual([before[0], before[2]]);
    expect(layersNow()[1]!.effects).not.toEqual(before[1]!.effects);
  });

  const totalOf = (type: string, field: string) => nodes().filter(effect => effect.type === type).reduce((sum, effect) => sum + ((effect.params as Readonly<Record<string, number>>)[field] ?? 0), 0);
  it.each([
    { photo: () => productPhoto(400, 300).pixels, follow: 'including the background' }, { photo: horizon, follow: 'only the top' },
  ])('counts a kept look once when the open draft moves: "$follow"', async ({ photo, follow }) => {
    const first = await conversing(photo());
    await keepsSaying(first, 'brighten it');
    const kept = totalOf('exposure', 'exposure'), ask = await reopened(first.h);
    await ask.say('brighten it');
    await keepsSaying(ask, follow);
    expect(totalOf('exposure', 'exposure')).toBeCloseTo(kept + 0.35, 2);
  });

  it.each([
    { deleted: 'the first look', effects: (layer: Layer) => layer.effects.slice(1) }, { deleted: 'every look', effects: () => [] },
  ].flatMap(value => ['make it warmer', 'lift shadows'].map(words => ({ ...value, words }))))('does not reach under, or change, a layer where the person deleted $deleted: "$words"', async ({ effects, words }) => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'make it warmer, including the background');
    const second = await reopened(first.h);
    await keepsSaying(second, 'brighten it');
    const ask = await reopened(second.h, editLayer(layer => ({ ...layer, effects: effects(layer) }))), before = structuredClone(layersNow());
    await keepsSaying(ask, words);
    expect(layersNow().slice(0, 2)).toEqual(before);
  });

  it('remembers the other looks beside a kept sharpening and a kept blur, and either of the two', async () => {
    let ask = await conversing(horizon());
    for (const words of ['brighten it', 'sharpen it', 'blur it']) { await keepsSaying(ask, words); ask = await reopened(ask.h); }
    for (const [words, type] of [['brighten it', 'exposure'], ['sharpen it', 'sharpen'], ['blur it', 'gaussian-blur']] as const) {
      await keepsSaying(ask, words);
      expect([type, nodes().filter(effect => effect.type === type).length]).toEqual([type, 1]);
      ask = await reopened(ask.h);
    }
  });

  it('leaves a vignette from before the crop alone when one is asked for after it', async () => {
    const first = await conversing(horizon());
    await keepsSaying(first, 'add a vignette');
    const kept = structuredClone(nodes().find(effect => effect.type === 'vignette')!), ask = await reopened(first.h);
    await ask.say('crop to square and make it warmer');
    await keepsSaying(ask, 'add a vignette');
    const [under, ...above] = nodes().filter(effect => effect.type === 'vignette');
    expect(under!.params).toEqual(kept.params);
    expect(above.map(effect => effect.params.amount)).toEqual([kept.params.amount]);
  });

  it('leaves a look on the whole photo as it was while something is selected', async () => {
    const first = await conversing(horizon());
    await keepsSaying(first, 'brighten it');
    const ask = await reopened(first.h, () => {
      useEditorStore.setState({ document: { ...useEditorStore.getState().document!, selection: createSelectionFromMask(400, 300, new Float32Array(400 * 300).fill(1, 0, 40000), 0) } });
    });
    const before = structuredClone(layersNow());
    await keepsSaying(ask, 'make the whole photo brighter');
    sameUnder(layersNow(), before);
  });

  const ASKS = ['brighten it', 'make it warmer', 'add contrast', 'sharpen it', 'make the whole photo brighter', 'make it warmer, including the background', 'darken it', 'make it pop'];
  /** What a person may do to one layer, other than move it. */
  const HAND: readonly ((layer: Layer) => Partial<Layer>)[] = [
    () => ({ opacity: 0.6 }), () => ({ visible: false }), () => ({ locked: true }), layer => ({ name: `${layer.name} mine` }), () => ({ colorLabel: 'blue' }),
    () => ({ blendMode: 'multiply' }), () => ({ styles: [createLayerStyle('drop-shadow')] }), () => ({ clipToBelow: true }), () => ({ maskEnabled: false }), () => ({ maskLinked: false }),
    () => ({ maskProperties: { inverted: true, feather: 0, density: 1 } }), () => ({ maskProperties: { inverted: false, feather: 0, density: 0.5 } }),
    () => ({ maskProperties: { inverted: false, feather: 9, density: 1 } }), () => ({ adjustmentSelection: undefined }), () => ({ futureSetting: true } as Partial<Layer>),
    layer => ({ effects: layer.effects.map(effect => ({ ...effect, enabled: false })) }), layer => ({ effects: layer.effects.map(effect => ({ ...effect, opacity: 0.5 })) }),
    layer => ({ effects: layer.effects.slice(1) }), () => ({ rotation: 0.1 }), () => ({ offset: { x: 3, y: 0 } }),
    layer => ({ effects: [...layer.effects, { id: 'effect-by-hand', type: 'exposure', enabled: true, params: { exposure: -0.2, blackLevel: 0 } }] }),
    layer => ({ effects: layer.effects.map((effect, index) => index ? effect : { ...effect, params: Object.fromEntries(Object.entries(effect.params).map(([key, value]) => [key, typeof value === 'number' ? value * 0.5 + 0.01 : value])) as AdjustmentNode['params'] }) }),
  ];

  const editAt = (at: number, change: (layer: Layer) => Partial<Layer>) => () => {
    const document = useEditorStore.getState().document!;
    useEditorStore.getState().setDocument({ ...document, layers: document.layers.map((layer, index) => index === at ? { ...layer, ...change(layer) } : layer) });
  };
  const HAND_EDITS: readonly Readonly<{ what: string; at: number; edit: (h: ReturnType<typeof createRealSessionHarness>) => void }>[] = [
    // A photo is not clipped, has no mask here and no selection setting, and its name is no setting of the look.
    ...[0, 1].flatMap(at => HAND.filter(change => at || !/maskEnabled|maskLinked|clipToBelow|adjustmentSelection|name/u.test(String(change))).map(change => ({ what: String(change), at, edit: editAt(at, change) }))),
    ...[0, 1].flatMap(at => ([
      ['all looks deleted', () => []], ['the last look deleted', effects => effects.slice(0, -1)], ['the looks turned round', effects => [...effects].reverse()],
      ['a look doubled', effects => [...effects, { ...effects[0]!, id: 'effect-copy' }]], ['a look doubled with its id kept', effects => [...effects, effects[0]!]],
    ] satisfies [string, (effects: readonly AdjustmentNode[]) => AdjustmentNode[]][]).map(([what, change]) => ({ what, at, edit: editAt(at, layer => ({ effects: change(layer.effects) })) }))),
    { what: 'a pixel of the mask painted', at: 1, edit: paintMask(1) },
    { what: 'a layer of the person\'s on top', at: 2, edit: () => {
      const document = useEditorStore.getState().document!;
      useEditorStore.getState().setDocument({ ...document, layers: [...document.layers, createAdjustmentLayer({ id: 'mine', name: 'Mine', width: 400, height: 300,
        effects: [{ id: 'mine-1', type: 'exposure', enabled: true, params: { exposure: 0.1, blackLevel: 0 } }] })] });
    } },
  ];
  // Live and reopened photos take turns: both come to a kept look by the same way in.
  it.each(HAND_EDITS.map((edit, index) => ({ ...edit, reload: index % 2 === 0 })))('leaves alone what the person changed, and all under it: layer $at, $what (after a reload: $reload)', async ({ at, edit, reload }) => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'make it warmer, including the background');
    await keepsSaying(first, 'add contrast, including the background');
    const second = await reopened(first.h, undefined, reload);
    await keepsSaying(second, 'brighten it');
    let last = second.h;
    const untouched = layersNow().length;
    for (const words of ['make it warmer, including the background', 'brighten it', 'lift shadows']) {
      const ask = await reopened(last, last === second.h ? edit : undefined, reload && last === second.h, true);
      const before = structuredClone(layersNow()), masks = [...ask.h.maskStore].map(([id, mask]) => [id, mask.data.slice()] as const);
      await asks(ask, words);
      sameUnder(layersNow(), before.slice(0, at + 1));
      for (const [id, data] of masks) if (before.some(layer => layer.id === id)) expect(ask.h.maskStore.get(id)!.data).toEqual(data);
      last = ask.h;
    }
    expect(untouched).toBe(2);
  });

  it.each(Array.from({ length: 30 }, (_, seed) => seed))('keeps everything the person did between two requests, whatever it was (case %i)', async seed => {
    const { below, pick } = chance(seed + 1), pixels = below(3) ? productPhoto(400, 300).pixels : horizon(), words = pick(ASKS), reload = below(2) === 0;
    const boxed = () => {
      const mask = new Float32Array(400 * 300), left = below(200), top = below(150);
      for (let y = top; y < top + 120; y++) mask.fill(1, y * 400 + left, y * 400 + left + 160);
      useEditorStore.setState({ document: { ...useEditorStore.getState().document!, selection: createSelectionFromMask(400, 300, mask, 0) } });
    };
    let last = await conversing(pixels, below(5) ? undefined : boxed);
    await keepsSaying(last, words);
    for (let more = below(3); more > 0; more--) {
      last = await reopened(last.h, undefined, below(2) === 0);
      await keepsSaying(last, pick(ASKS));
    }
    const touched = new Set<string>(), cut = below(5) === 0;
    const ask = await reopened(last.h, h => {
      for (let edits = below(4); edits > 0; edits--) {
        const document = useEditorStore.getState().document!, at = below(document.layers.length), layer = document.layers[at]!, kind = below(6);
        let layers = [...document.layers];
        if (kind === 0 && layers.length > 2) layers.splice(1 + below(layers.length - 1), 0, ...layers.splice(1 + below(layers.length - 1), 1));
        else if (kind === 1) {
          const own = createAdjustmentLayer({ name: 'Mine', width: 400, height: 300, effects: [{ id: `mine-${edits}`, type: 'exposure', enabled: true, params: { exposure: 0.1, blackLevel: 0 } }] });
          touched.add(own.id); layers.splice(1 + below(layers.length), 0, own);
        } else if (kind === 2 && layer.hasMask) {
          const { data } = h.maskStore.get(layer.id)!, pixel = below(data.length);
          data[pixel] = data[pixel]! > 0.5 ? 0 : 1; touched.add(layer.id);
        } else { layers = layers.map(value => value === layer ? { ...value, ...pick(HAND)(value) } : value); touched.add(layer.id); }
        useEditorStore.getState().setDocument({ ...document, layers });
      }
      if (cut) boxed();
    }, reload, true);
    const before = structuredClone(layersNow()), masks = [...ask.h.maskStore].map(([id, mask]) => [id, mask.data.slice()] as const);
    const draft = await asks(ask, below(3) ? words : pick(ASKS));
    const after = layersNow(), ids = new Set(before.map(layer => layer.id));
    // Nothing earlier is gone or moved, and anything new lies on top.
    expect(after.slice(0, before.length).map(layer => layer.id)).toEqual(before.map(layer => layer.id));
    // What the person changed, and all under it, is as they left it; elsewhere at most the value of a look is new.
    const highest = before.reduce((found, layer, index) => touched.has(layer.id) ? index : found, -1);
    sameUnder(after, before.slice(0, highest + 1));
    for (const [index, layer] of before.entries()) {
      expect({ ...after[index]!, effects: [] }).toEqual({ ...layer, effects: [] });
      const lessValue = (effects: readonly AdjustmentNode[]) => effects.map(effect => ({ ...unmarked(effect), params: Object.keys(effect.params) }));
      expect(lessValue(after[index]!.effects.slice(0, layer.effects.length))).toEqual(lessValue(layer.effects));
    }
    for (const [id, data] of masks) if (ids.has(id)) expect(ask.h.maskStore.get(id)!.data).toEqual(data);
    if (!draft) return expect(after).toEqual(before);
    // The kept picture is the draft: the same layers, in the same order, with the same values.
    const plain = (layers: readonly Layer[]) => layers.map(({ id, effects, ...layer }) => ({ ...layer, id: ids.has(id) ? id : 'new', effects: effects.map(({ id: _id, ...effect }) => effect) }));
    expect(plain(after)).toEqual(plain(draft.layers));
    useEditorStore.getState().undo();
    expect(layersNow()).toEqual(before);
    useEditorStore.getState().redo();
    expect(layersNow()).toEqual(after);
  });

});
