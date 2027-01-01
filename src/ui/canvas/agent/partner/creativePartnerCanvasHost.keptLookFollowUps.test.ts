import { graphBeforeKeptLooksV1 } from '@/ui/canvas/agent/partner/creativePartnerKeptLooks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { splitOpVersionedParams } from '@/engine/ops/registry';
import { withLayerFingerprintV1 } from '@/lib/automation/agent/creativePartner/keptLookMemory';
import type {
  DocumentGeometryOperation,
} from '@/lib/document/documentGeometry';
import { createAdjustmentLayer, type Layer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { resetAskAreaState } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { askOperationChangesNothing } from '@/ui/automation/agentRun/creative/partner/useAskKeep';
import { waitForStateUnderLoad as waitForState } from '@/test/waitForUnderLoad';
import { askConversationHarness } from './creativePartnerCanvasHostConversationTestHarness';
import { createRealSessionHarness, createTiltedHorizonPixels, productPhoto, sessions } from './creativePartnerCanvasHostTestHarness';

const subjectCutout = vi.hoisted(() => ({ compute: vi.fn() }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({ computeSubjectCutout: subjectCutout.compute }));

// The first tests here expect the model to answer with a product cut out of a 100 x 100 photo. The mock keeps an answer from one test to the next.
subjectCutout.compute.mockResolvedValue({ alpha: Uint8Array.from({ length: 100 * 100 }, (_, i) => i % 100 >= 10 && i % 100 < 46 && i >= 1500 && i < 7500 ? 255 : 0), method: 'plain-background' });

afterEach(() => {
  for (const session of sessions.splice(0)) session.dispose();
  resetAskAreaState();
  useEditorStore.getState().setDocument(null);
  vi.clearAllMocks();
});

describe('Ask crop, straighten and denoise end-to-end through the canvas host', () => {
  const { conversing, reopened, unmarked, horizon, layersNow, keepsSaying, chance, totals, LOOKS } = askConversationHarness();

  it('reduces noise over a look kept earlier, and Undo leaves that look in place', async () => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      pixels.set((x - 200) ** 2 + (y - 150) ** 2 < 60 ** 2 ? [136, 85, 34, 255] : [244, 244, 244, 255], (y * 400 + x) * 4);
    }
    const ask = await conversing(pixels);
    for (const request of ['brighten it', 'reduce noise']) {
      await ask.say(request);
      expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    }
    const look = useEditorStore.getState().document!.layers.find(layer => layer.hasMask)!;
    expect(ask.h.maskStore.get(look.id)).toBeTruthy();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers.some(layer => layer.id === look.id)).toBe(true);
    expect(ask.h.maskStore.get(look.id)).toBeTruthy();
  });

  it.each([['brighten it', 'reduce noise'], ['brighten it', 'crop to square'], ['crop to square', null], ['rotate it 3 degrees', null]])('draws the next look after keeping "%s" then "%s"', async (first, second) => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      pixels.set((x - 200) ** 2 + (y - 150) ** 2 < 60 ** 2 ? [136, 85, 34, 255] : [244, 244, 244, 255], (y * 400 + x) * 4);
    }
    const ask = await conversing(pixels);
    await ask.say(first);
    if (second) await ask.say(second);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    for (const next of ['warmer', 'cinematic']) {
      await ask.say(next);
      expect(ask.view().refusal).toBeNull();
    }
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(2);
  });

  it.each([
    ['brighten it', 'crop to square'], ['brighten it', 'crop to square and brighten it'], ['brighten it', 'crop to square and make it cinematic'],
    ['brighten it', 'reduce noise'], ['reduce noise', 'make it warmer'], ['brighten it', 'crop to square', 'reduce noise'],
  ].map(requests => ({ requests })))('undoes and redoes $requests, each kept', async ({ requests }) => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      pixels.set((x - 200) ** 2 + (y - 150) ** 2 < 60 ** 2 ? [136, 85, 34, 255] : [244, 244, 244, 255], (y * 400 + x) * 4);
    }
    const ask = await conversing(pixels);
    const before = useEditorStore.getState().document!;
    for (const request of requests) {
      await ask.say(request);
      expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    }
    const after = useEditorStore.getState().document!;
    const kinds = after.layers.flatMap(layer => layer.effects).map(effect => effect.type);
    expect(kinds.length).toBeGreaterThan(0);
    expect(kinds).toHaveLength(new Set(kinds).size);
    for (let round = 0; round < 2; round++) {
      for (const _ of requests) useEditorStore.getState().undo();
      expect(useEditorStore.getState().document!.layers).toEqual(before.layers);
      for (const _ of requests) useEditorStore.getState().redo();
      expect(useEditorStore.getState().document!.layers).toEqual(after.layers);
    }
  });

  it.each([
    { requests: ['crop to 4:5'], edit: 'opacity' }, { requests: ['cinematic', 'crop to 4:5'], edit: 'opacity' },
    { requests: ['cinematic', 'crop to 4:5'], edit: 'undo' },
  ] as const)('stays usable when the photo changes just after $requests was kept ($edit)', async ({ requests, edit }) => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    for (const text of requests) await ask.say(text);
    const publishCrop = ask.h.commitDocumentGeometry.getMockImplementation()!;
    ask.h.commitDocumentGeometry.mockImplementationOnce(async (...args) => {
      const witness = await publishCrop(...args);
      if (edit === 'undo') useEditorStore.getState().undo();
      else useEditorStore.getState().setLayerOpacity(useEditorStore.getState().document!.layers[0]!.id, 0.3);
      return witness;
    });
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: edit === 'undo' ? 'refused' : 'committed' });
    const { document, history } = useEditorStore.getState();
    expect(document).toMatchObject(edit === 'undo' ? { width: 400, height: 300 } : { width: 240, height: 300 });
    expect(history.undoStack).toHaveLength(edit === 'undo' ? 0 : 2);
    expect(ask.view().publication).not.toBe('uncertain');
    expect(ask.view().sourceStatus).toBe('changed');
    if (edit === 'opacity') {
      // A faint photo is not a photo Ask can work on. Taking that change back is enough to go on.
      expect(await ask.h.session.admitSource(document!)).toMatchObject({ code: 'refused', reason: 'unsupported' });
      useEditorStore.getState().undo();
    }
    expect(await ask.h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
    expect(ask.h.session.client.dispatch({ type: 'submit', text: 'brighten it', context: ask.view().inputContext! }).code).toBe('accepted');
    await waitForState(() => expect(ask.view().publicationReview).not.toBeNull());
  });

  it.each(([
    ['reduce noise'], ['brighten it', 'reduce noise'], ['add a soft floor shadow'], ['cinematic', 'add a soft floor shadow'],
    ['centre the product with an even margin'], ['extend to square'], ['crop to square'], ['brighten it', 'crop to square'], ['warmer'],
  ] as string[][]).flatMap(requests => (['opacity', 'stored pixels'] as const)
    // A crop alone carries whatever pixels are stored into its result, so there is nothing to lose.
    .filter(change => change === 'opacity' || requests[0] !== 'crop to square').map(change => ({ requests, change }))))(
    'refuses to keep $requests when the $change changed meanwhile, and leaves that change alone', async ({ requests, change }) => {
      const { width, height, pixels, alpha } = productPhoto();
      subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
      const h = createRealSessionHarness({ width, height, pixels });
      expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
      const view = () => h.session.client.getView();
      for (const text of requests) {
        expect(h.session.client.dispatch({ type: 'submit', text, context: view().inputContext! }).code).toBe('accepted');
        await waitForState(() => expect(view()).toMatchObject({ execution: 'idle', publicationReview: expect.anything() }));
      }
      const before = useEditorStore.getState(), stored = h.layerStore.get('base')!.data.slice();
      let changed = false;
      h.reading.onKeepRead = () => {
        changed = true;
        if (change === 'opacity') useEditorStore.getState().setLayerOpacity('base', 0.5);
        else h.reading.intact = false;
      };
      expect(await h.session.keep(view().publicationReview!)).toMatchObject({ code: 'refused' });
      expect(changed).toBe(true);
      const live = useEditorStore.getState();
      expect(live.document!.layers).toHaveLength(1);
      expect(live.document!.layers[0]!.opacity).toBe(change === 'opacity' ? 0.5 : 1);
      expect(live.history.undoStack).toHaveLength(before.history.undoStack.length + (change === 'opacity' ? 1 : 0));
      expect(live.document!.layers[0]!.effects).toEqual([]);
      expect(h.layerStore.get('base')!.data).toEqual(stored);
      expect(h.maskStore.size).toBe(0);
      expect([...h.layerStore.keys()]).toEqual(['base']);
    });

  it.each(['crop to square', 'rotate it 3 degrees'])('drafts noise reduction on the photo layer itself, where a kept "%s" left it', async framing => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    await ask.say(framing);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const kept = useEditorStore.getState().document!;
    expect(kept.layers[0]!.size.w).toBeGreaterThan(kept.width);
    await ask.say('reduce noise');
    const [drawn] = ask.h.shownPreview()!.layers, [photo] = kept.layers;
    expect(drawn).toMatchObject({ offset: photo!.offset, size: photo!.size, rotation: photo!.rotation });
    expect(drawn!.sourceSize.w / drawn!.sourceSize.h).toBeCloseTo(photo!.sourceSize.w / photo!.sourceSize.h, 2);
  });

  it.each([
    { first: ['sharpen it'] }, { first: ['sharpen it', 'crop to 4:5'] }, { first: ['crop to 4:5', 'sharpen it'] }, { first: ['sharpen it', 'reduce noise'] },
    { first: ['reduce noise', 'sharpen it'] }, { first: ['sharpen it across the whole photo', 'add a soft floor shadow'] },
  ])('asks again for a look kept by $first and has one look, stronger', async ({ first }) => {
    const { pixels, alpha } = productPhoto(400, 300);
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
    const ask = await conversing(pixels);
    // Noise reduction leaves a plain white background white, so the product is found on it again.
    ask.h.runDenoiseKernel.mockImplementation(async rgba => rgba.slice());
    const looks = () => useEditorStore.getState().document!.layers.flatMap(layer => layer.effects).filter(effect => effect.type === 'sharpen');
    for (const text of first) await ask.say(text);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const [once] = looks();
    await ask.say('sharpen it');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const twice = looks();
    expect(twice).toHaveLength(1);
    expect(twice[0]!.params.scale).toBeGreaterThan(once!.params.scale as number);
    expect(twice[0]!.params.stdDev).toBe(once!.params.stdDev);
    useEditorStore.getState().undo();
    expect(looks()).toEqual([once]);
    useEditorStore.getState().redo();
    expect(looks()).toEqual(twice);
  });

  it.each([
    { kept: ['make it warmer', 'crop to square'], opposite: 'make it cooler' }, { kept: ['make it warmer', 'reduce noise'], opposite: 'make it cooler' },
    { kept: ['make it cooler', 'crop to square'], opposite: 'make it warmer' },
  ])('lets $opposite be kept after $kept, though it takes the kept look to nothing', async ({ kept, opposite }) => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    for (const text of kept) await ask.say(text);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    await ask.say(opposite);
    expect(ask.view().actions.keep.enabled).toBe(true);
    expect(ask.view().currentDraft!.graph.operations.every(askOperationChangesNothing)).toBe(false);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
  });

  it('covers the whole photo with the opposite of a look kept across the whole photo', async () => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    await ask.say('make it warmer across the whole photo and crop to square');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    for (const text of ['make it cooler', 'sharpen it']) await ask.say(text);
    expect(ask.view().currentDraft!.graph.operations.find(operation => operation.kind === 'temperature')!.scope).toEqual({ kind: 'whole-photo' });
    expect(ask.view().actions.keep.enabled).toBe(true);
  });

  it.each(['undo that', 'Strength 0'])('goes back to the kept look, not below it, with "%s" after asking for it again', async back => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    for (const text of ['sharpen it', 'crop to square']) await ask.say(text);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const kept = useEditorStore.getState().document!.layers.flatMap(layer => layer.effects)[0]!.params;
    await ask.say('sharpen it');
    if (back === 'undo that') {
      ask.h.session.client.dispatch({ type: 'submit', text: back, context: ask.view().inputContext });
    } else ask.h.session.client.dispatch({ type: 'set-strength', percent: 0, context: ask.view().inputContext! });
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'idle', reply: { text: 'Back to what you kept.' } }));
    expect(ask.h.shownPreview()!.layers.flatMap(layer => layer.effects).map(effect => effect.params)).toEqual([kept]);
    expect(ask.view().actions.keep).toEqual({ enabled: false, reason: 'invalid-input' });
  });

  it.each(['undo that', 'Strength 0'])('has nothing to keep after "%s", though the looks it took back were in another area', async back => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    await ask.say('brighten it and crop to square');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    await ask.say('brighten it and make it warmer');
    expect(ask.view().actions.keep.enabled).toBe(true);
    if (back === 'undo that') ask.h.session.client.dispatch({ type: 'submit', text: back, context: ask.view().inputContext });
    else ask.h.session.client.dispatch({ type: 'set-strength', percent: 0, context: ask.view().inputContext! });
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'idle', reply: { text: 'Back to what you kept.' } }));
    expect(ask.view().actions.keep).toEqual({ enabled: false, reason: 'invalid-input' });
  });

  it('can keep the draft it goes back to when a request was asked again before the first one finished', async () => {
    const ask = await conversing(createTiltedHorizonPixels(400, 300, 2));
    await ask.say('brighten it');
    const draft = ask.view().currentDraft;
    let finish!: () => void;
    subjectCutout.compute.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve(null as never); })).mockResolvedValue(null as never);
    for (const code of ['accepted', 'queued']) {
      expect(ask.h.session.client.dispatch({ type: 'submit', text: 'remove the background', context: ask.view().inputContext }).code).toBe(code);
      await waitForState(() => expect(subjectCutout.compute).toHaveBeenCalled());
    }
    finish();
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'idle', actions: { keep: { enabled: true } } }));
    expect(ask.view().currentDraft).toEqual(draft);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
  });

  it.each(['older', 'newer'])('keeps the %s rule of a kept look when it is asked for again after the photo was opened', async rule => {
    const first = await conversing(horizon());
    await keepsSaying(first, 'more saturation');
    if (rule === 'older') {
      const document = useEditorStore.getState().document!;
      useEditorStore.getState().setDocument({ ...document, layers: document.layers.map((layer, index) => withLayerFingerprintV1({ ...layer,
        effects: layer.effects.map(effect => ({ ...effect, params: splitOpVersionedParams(effect.type, effect.params).settings })) as Layer['effects'] }, index === 0, () => true)) });
    }
    const looks = () => layersNow().flatMap(layer => layer.effects), ask = await reopened(first.h), [once] = looks();
    await keepsSaying(ask, 'more saturation');
    expect(looks()).toHaveLength(1);
    const amount = (effect = once!) => Number(effect.params.vibrance) + Number(effect.params.saturation);
    expect(amount(looks()[0])).toBeGreaterThan(amount());
    expect([once, looks()[0]].map(effect => effect!.params.evenSkin)).toEqual(rule === 'older' ? [undefined, undefined] : [1, 1]);
  });

  it('changes only the look that is asked for again, and leaves the one kept beside it alone', async () => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    const looks = () => useEditorStore.getState().document!.layers.flatMap(layer => layer.effects.map(effect => ({ layer: layer.id, type: effect.type, effect: unmarked(effect) })));
    // Noise reduction leaves a plain white background white, so the product is found on it again.
    ask.h.runDenoiseKernel.mockImplementation(async rgba => rgba.slice());
    for (const text of ['sharpen it', 'make it warmer', 'reduce noise']) await ask.say(text);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const warmer = looks().find(look => look.type === 'color-temperature')!;
    await ask.say('sharpen it');
    expect(ask.view().currentDraft!.graph.operations.map(item => item.kind)).toEqual(['sharpen']);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(looks().map(look => look.type).sort()).toEqual(['color-temperature', 'sharpen']);
    expect(looks().find(look => look.type === 'color-temperature')).toEqual(warmer);
    expect(ask.h.maskStore.has(warmer.layer)).toBe(true);
  });

  it.each([[[]], [['crop to square']]])('changes a look kept through a marked area with %j when it is asked for on the same area again', async (framing: string[]) => {
    const mask = new Float32Array(400 * 300);
    for (let y = 100; y < 200; y++) mask.fill(1, y * 400 + 100, y * 400 + 250);
    const h = createRealSessionHarness({ width: 400, height: 300, pixels: productPhoto(400, 300).pixels });
    useEditorStore.setState({ document: { ...useEditorStore.getState().document!, selection: createSelectionFromMask(400, 300, mask, 0) } });
    expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
    const view = () => h.session.client.getView();
    const say = async (text: string) => {
      expect(h.session.client.dispatch({ type: 'submit', text, context: view().inputContext }).code).toBe('accepted');
      await waitForState(() => expect(view()).toMatchObject({ execution: 'idle', publicationReview: expect.anything() }));
    };
    const exposures = () => useEditorStore.getState().document!.layers.flatMap(layer => layer.effects).filter(effect => effect.type === 'exposure');
    await say('make it brighter');
    for (const text of framing) await say(text);
    expect(await h.session.keep(view().publicationReview!)).toMatchObject({ code: 'committed' });
    const [once] = exposures();
    await say('make it brighter');
    expect(await h.session.keep(view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(exposures()).toHaveLength(1);
    expect(exposures()[0]!.params.exposure).toBeGreaterThan(once!.params.exposure as number);
  });

  const submit = async (ask: Awaited<ReturnType<typeof conversing>>, text: string) => {
    const rev = ask.view().viewRevision;
    expect(ask.h.session.client.dispatch({ type: 'submit', text, context: ask.view().inputContext }).code).toBe('accepted');
    await waitForState(() => {
      expect(ask.view().viewRevision).toBeGreaterThan(rev);
      expect(['idle', 'awaiting-choice']).toContain(ask.view().execution);
      if (ask.view().execution === 'idle' && ask.view().refusal === null && ask.view().currentDraft !== null && ask.view().actions.keep.enabled) {
        expect(ask.view().publicationReview).not.toBeNull();
      }
    });
  };

  /** What a person may say or press, one after the other, over a photo with kept looks. */
  const COMMANDS = ['make it warmer', 'less', 'sharpen it', 'start over', 'go back to the first', 'the whole photo instead', 'only the product', 'crop to square', 'undo that', 'Keep',
    'less sharp', 'darken it', 'add a vignette', 'including the background', 'only the top', 'go back to the first and make it warmer', 'undo that and make it warmer'];
  /** Chains that were found to lose track of a kept look, each over the look it was found with. */
  const FOUND: Readonly<Record<string, readonly (readonly string[])[]>> = {
    'add a vignette': [['make it warmer', 'start over', 'make it warmer'], ['add a vignette', 'undo that', 'darken it'], ['make it warmer', 'undo the warmth', 'add contrast']],
    'make it warmer': [['make it warmer', 'sharpen it', 'the whole photo instead'], ['make it warmer', 'darken it', 'the whole photo instead', 'undo that'], ['make it warmer', 'add contrast', 'undo the warmth and the contrast', 'make it warmer']],
    'sharpen it': [['less sharp', 'sharpen it', 'including the background', 'go back to the first and make it warmer'], ['less sharp', 'sharpen it', 'including the background', 'undo that', 'undo that and make it warmer']],
    'add film grain': [['less grain', 'add film grain', 'only the top', 'go back to the first and make it warmer']],
    'brighten it': [['brighten it', 'darken it', 'start over'], ['brighten it', 'darken it', 'including the background']],
    'make it warmer+sharpen it': [['make it warmer', 'sharpen it', 'the whole photo instead'], ['sharpen it', 'less', 'less sharp']],
  };
  const mine = () => createAdjustmentLayer({ id: 'mine', name: 'Mine', width: 400, height: 300, effects: [{ id: 'mine-1', type: 'exposure', enabled: true, params: { exposure: 0.1, blackLevel: 0 } }] });
  it.each(['product', 'scene'].flatMap(photo => Object.keys(FOUND).map((kept, seed) => ({ photo, kept, seed }))))(
    'ends every chain of requests over "$kept", kept on a $photo, where a photo with nothing kept by Ask does', async ({ photo, kept, seed }) => {
      const { below, pick } = chance(seed * 7 + photo.length), byHand = seed % 2 === 0;
      const start = await conversing(photo === 'product' ? productPhoto(400, 300).pixels : horizon(), () => {
        const document = useEditorStore.getState().document!;
        if (byHand) useEditorStore.getState().setDocument({ ...document, layers: [...document.layers, mine()] });
      });
      for (const words of kept.split('+')) await keepsSaying(start, words);
      const saved = useEditorStore.getState().document!;
      const chains = [...FOUND[kept]!, ...Array.from({ length: 10 }, () => [pick(COMMANDS.filter(text => !/undo|first|start over|Keep/u.test(text))), ...Array.from({ length: 1 + below(2) }, () => pick(COMMANDS))])];
      type Seen = Readonly<{ at: string; state: string; keep: boolean; picture: Readonly<Record<string, readonly number[]>>; count: Readonly<Record<string, number>> }>;
      const picture = (layers: readonly Layer[], masks: Parameters<typeof totals>[1]) => Object.fromEntries([...LOOKS, { type: 'vignette', field: 'amount' }, { type: 'film-grain', field: 'intensity' }]
        .map(({ type, field }) => [type, totals(layers, masks, type, field)]));
      const count = (layers: readonly Layer[]) => layers.flatMap(layer => layer.effects).reduce<Record<string, number>>((all, { type }) => ({ ...all, [type]: (all[type] ?? 0) + 1 }), {});
      const was = picture(saved.layers, start.h.maskStore);
      /** With `theirs`, the looks are not known as Ask's: the photo is any photo with looks on it. */
      const run = async (chain: readonly string[], reload: boolean, theirs: boolean): Promise<readonly Seen[]> => {
        useEditorStore.getState().setDocument(saved);
        const ask = await reopened(start.h, () => {
          const document = useEditorStore.getState().document!;
          if (theirs) useEditorStore.getState().setDocument({ ...document, layers: document.layers.map(layer => ({ ...layer, effects: layer.effects.map((effect, at) => ({ ...effect, id: `theirs-${layer.id}-${at}` })) })) });
        }, reload);
        // A crop cuts every layer to the new frame; nothing else may touch the person's own.
        const own = () => layersNow().filter(layer => layer.name === 'Mine').map(({ id, visible, opacity, effects, hasMask, blendMode }) => ({ id, visible, opacity, effects, hasMask, blendMode }));
        const under = structuredClone(own()), seen: Seen[] = [];
        for (const [index, text] of [...chain, 'Keep'].entries()) {
          const at = [...chain, 'Keep'].slice(0, index + 1).join('", "'), before = layersNow(), review = ask.view().publicationReview;
          if (text !== 'Keep') await submit(ask, text);
          else if (review && ask.view().actions.keep.enabled) {
            expect(await ask.h.session.keep(review), at).toMatchObject({ code: 'committed' });
            const after = layersNow();
            useEditorStore.getState().undo(); expect(layersNow(), at).toEqual(before);
            useEditorStore.getState().redo(); expect(layersNow(), at).toEqual(after);
            // Undo and Redo leave the photo at a revision Ask has not seen.
            if (index < chain.length) expect(await ask.h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
          }
          expect(own(), at).toEqual(under);
          const layers = text !== 'Keep' && ask.h.shownPreview() ? ask.h.shownPreview()!.layers : layersNow();
          seen.push({ at, state: `${ask.view().execution}${text !== 'Keep' && ask.view().refusal ? ', refused' : ''}`, keep: ask.view().actions.keep.enabled, picture: picture(layers, ask.h.maskStore), count: count(layers) });
        }
        for (const session of sessions.splice(0)) if (session !== start.h.session) session.dispose();
        return seen;
      };
      for (const [index, chain] of chains.entries()) {
        const plain = await run(chain, index % 2 === 0, true);
        for (const reload of index < FOUND[kept]!.length ? [true, false] : [index % 2 === 0]) {
          const own = await run(chain, reload, false);
          for (const [step, { at, ...now }] of own.entries()) {
            const then = plain[step]!;
            // Less of a kept sharpening or grain is something only Ask's own look can give.
            if (/less (?:sharp|grain)/u.test(at)) { expect(now.keep || !then.keep, at).toBe(true); continue; }
            const cropped = at.includes('crop'), types = Object.keys(now.picture);
            const same = types.every(type => now.picture[type]!.every((value, place) => Math.abs(value - was[type]![place]!) < 0.002));
            // A draft that came back to just what was kept has nothing to keep.
            expect({ at, state: now.state, keep: now.keep || same && !cropped }).toEqual({ at, state: then.state, keep: then.keep || same && !cropped });
            for (const type of types) {
              // The kept look itself is changed, or the new one lies on it as it would on anyone's: never more of them.
              expect(now.count[type] ?? 0, `${at}: ${type}`).toBeLessThanOrEqual(then.count[type] ?? 0);
              now.picture[type]!.forEach((value, place) => {
                if (cropped) return;
                const by = value - was[type]![place]!, wanted = then.picture[type]![place]! - was[type]![place]!, about = `${at}: ${type} at ${place}, ${by} for ${wanted}`;
                // The same places change, the same way, by about as much: a look known as
                // kept goes on by a full step where a new one is measured on the photo, and stops at its effect's limit.
                if (Math.abs(wanted) < 0.002) expect(Math.abs(by), about).toBeLessThan(0.002);
                else { expect(by * wanted, about).toBeGreaterThanOrEqual(0); expect(Math.abs(by), about).toBeLessThan(Math.abs(wanted) + 0.4); }
              });
            }
          }
        }
      }
    }, 60_000);

  it.each([
    { label: 'undo that', steps: ['brighten it', 'including the background', 'undo that'] },
    { label: 'go back to the first', steps: ['brighten it', 'including the background', 'make it warmer', 'go back to the first'] },
  ].flatMap(item => [true, false].map(reload => ({ ...item, reload }))))('$label after "including the background" does not double-count kept exposure (after a reload: $reload)', async ({ steps, reload }) => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'brighten it');
    const kept = totals(layersNow(), first.h.maskStore, 'exposure', 'exposure')[0]!;
    const ask = await reopened(first.h, undefined, reload);
    for (const text of steps) await submit(ask, text);
    expect(ask.view().execution).toBe('idle');
    expect(ask.view().decision).toBeNull();
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(totals(layersNow(), ask.h.maskStore, 'exposure', 'exposure')[0]).toBeCloseTo(kept + 0.35, 2);
  });

  it.each([true, false])('"the whole photo instead" then "crop to square" succeeds over a kept product look (after a reload: %s)', async reload => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'brighten it');
    const ask = await reopened(first.h, undefined, reload);
    await submit(ask, 'brighten it');
    await submit(ask, 'the whole photo instead');
    await submit(ask, 'crop to square');
    expect(ask.view().refusal).toBeNull();
    expect(ask.view().publicationReview).not.toBeNull();
  });

  it.each([true, false])('brighten -> darken (back to kept) -> "including the background" settles idle (after a reload: %s)', async reload => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'brighten it');
    const ask = await reopened(first.h, undefined, reload);
    await submit(ask, 'brighten it');
    await submit(ask, 'darken it');
    await submit(ask, 'including the background');
    expect(ask.view().execution).toBe('idle');
    expect(ask.view().decision).toBeNull();
  });

  it.each([true, false])('go back to the first restores a kept sharpening reduced below its kept value without double-counting (after a reload: %s)', async reload => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'sharpen it');
    const kept = totals(layersNow(), first.h.maskStore, 'sharpen', 'scale')[0]!;
    const ask = await reopened(first.h, undefined, reload);
    for (const text of ['less sharp', 'sharpen it', 'including the background', 'go back to the first']) await submit(ask, text);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(totals(layersNow(), ask.h.maskStore, 'sharpen', 'scale')[0]).toBeCloseTo(kept - 0.3, 2);
  });

  it.each([
    { photo: 'product', first: 'sharpen it', type: 'sharpen', field: 'scale', off: 0.3, steps: ['less sharp', 'sharpen it', 'including the background', 'go back to the first and make it warmer'] },
    { photo: 'product', first: 'sharpen it', type: 'sharpen', field: 'scale', off: 0.3, steps: ['less sharp', 'sharpen it', 'including the background', 'undo that', 'undo that and make it warmer'] },
    { photo: 'scene', first: 'add film grain', type: 'film-grain', field: 'intensity', off: 0.07, steps: ['less grain', 'add film grain', 'only the top', 'go back to the first and make it warmer'] },
  ].flatMap(item => [true, false].map(reload => ({ ...item, reload }))))('goes back to less of a kept look and on in one request: $steps (after a reload: $reload)', async ({ photo, first: words, type, field, off, steps, reload }) => {
    const first = await conversing(photo === 'product' ? productPhoto(400, 300).pixels : horizon());
    await keepsSaying(first, words);
    const kept = totals(layersNow(), first.h.maskStore, type, field)[0]!, ask = await reopened(first.h, undefined, reload);
    for (const text of steps) await submit(ask, text);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(totals(layersNow(), ask.h.maskStore, type, field)[0]).toBeCloseTo(kept - off, 2);
  });

  it('compares a draft with less of a kept look to a full one as it stands, with no room to show the look in', async () => {
    const ask = await conversing(horizon()), scope = { kind: 'whole-photo' as const };
    await ask.say('sharpen it');
    const { operations: [sharpen], ...graph } = ask.view().currentDraft!.graph, look = { operation: { ...sharpen!, instanceId: 'kept' }, effectId: 'kept', area: null, edge: 400 };
    const like = { ...graph, operations: [{ ...look.operation, scope: { ...scope } }] };
    const kinds = ['exposure', 'temperature', 'vibrance', 'brightness-contrast', 'clarity', 'vignette', 'film-grain', 'shadows-highlights'];
    const full = { ...graph, operations: kinds.map(kind => ({ kind, instanceId: kind, scope: { ...scope } })) } as unknown as typeof like;
    expect(graphBeforeKeptLooksV1(full, like, [look])).toBe(full);
    expect(graphBeforeKeptLooksV1({ ...full, operations: full.operations.slice(1) }, like, [look]).operations).toHaveLength(8);
  });

  it.each([true, false])('says the draft already looks like that when "start over" finds it back at the kept look, as with a look of its own (after a reload: %s)', async reload => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'brighten it');
    const ask = await reopened(first.h, undefined, reload);
    for (const text of ['brighten it', 'darken it', 'start over']) await submit(ask, text);
    expect(ask.view().reply).toMatchObject({ kind: 'hint', reason: 'already-there' });
  });

  it.each([
    { photo: 'product', steps: ['brighten it', 'including the background', 'undo that'], keep: true, expectedExposure: [0.18, 0, 0] },
    { photo: 'product', steps: ['brighten it', 'including the background', 'make it warmer', 'go back to the first'], keep: true, expectedExposure: [0.18, 0, 0] },
    { photo: 'product', steps: ['brighten it', 'the whole photo instead', 'crop to square'], keep: true, expectedExposure: [0.18, 0.18, 0.18] },
    { photo: 'product', steps: ['make it warmer', 'undo that', 'including the background'], keep: false, expectedExposure: [0, 0, 0] },
    { photo: 'scene', steps: ['brighten it', 'only the top', 'undo that'], keep: true, expectedExposure: [0.188, 0.188, 0.188] },
  ])('matches main reply and state without any kept look on a $photo: $steps', async ({ photo, steps, keep, expectedExposure }) => {
    const ask = await conversing(photo === 'product' ? productPhoto(400, 300).pixels : horizon());
    const before = structuredClone(layersNow());
    for (const text of steps) await submit(ask, text);
    expect(ask.view().execution).toBe('idle');
    expect(ask.view().decision).toBeNull();
    expect(ask.view().refusal).toBeNull();
    if (!keep) {
      expect(ask.view().actions.keep.enabled).toBe(false);
      return;
    }
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const cropCall = ask.h.commitDocumentGeometry.mock.calls.at(-1)?.[0] as Extract<DocumentGeometryOperation, { kind: 'crop' }> | undefined;
    const dx = useEditorStore.getState().document!.width < 400 ? (cropCall?.x ?? 0) : 0;
    totals(layersNow(), ask.h.maskStore, 'exposure', 'exposure', dx).forEach((value, index) => expect(value, `place ${index}`).toBeCloseTo(expectedExposure[index]!, 2));
    const after = structuredClone(layersNow());
    useEditorStore.getState().undo();
    expect(layersNow()).toEqual(before);
    useEditorStore.getState().redo();
    expect(layersNow()).toEqual(after);
  });

});
