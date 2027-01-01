import { afterEach, describe, expect, it, vi } from 'vitest';
import { plainBackgroundCutout } from '@/lib/marketplace/plainBackgroundCutout';
import type {
  DocumentGeometryOperation,
} from '@/lib/document/documentGeometry';
import { creativeAssignmentDraftCropFrameV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { resetAskAreaState } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { askPreviousDraftLine } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { waitForStateUnderLoad as waitForState } from '@/test/waitForUnderLoad';
import { askConversationHarness } from './creativePartnerCanvasHostConversationTestHarness';
import { productPhoto, sessions } from './creativePartnerCanvasHostTestHarness';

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
  const { conversing, reopened, horizon, layersNow, keepsSaying, PLACES, totals, LOOKS } = askConversationHarness();

  type Place = typeof PLACES[number];
  it('takes a look that was never kept back in full by its opposite, as the model below says', async () => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    for (const text of ['make it warmer', 'including the background']) await ask.say(text);
    expect(ask.view().currentDraft!.graph.operations).toMatchObject([{ kind: 'temperature', temperaturePermille: 480 }]);
    ask.h.session.client.dispatch({ type: 'submit', text: 'make it cooler', context: ask.view().inputContext });
    await waitForState(() => { expect(ask.view().execution).toBe('idle'); expect(ask.view().currentDraft?.graph.operations ?? []).not.toMatchObject([{ temperaturePermille: 480 }]); });
    expect(ask.view().currentDraft?.graph.operations.filter(operation => operation.kind === 'temperature' && operation.temperaturePermille !== 0) ?? []).toEqual([]);
  });
  const SCOPES: Readonly<Record<string, (place: Place, all: boolean) => boolean>> = {
    'including the background': () => true, 'the whole photo instead': () => true,
    // Half of a product photo is half of the product, until the backdrop is asked for too.
    'only the top': (place, all) => place.top && (all || place.product), 'only the bottom': (place, all) => !place.top && (all || place.product),
    'only the product': place => place.product, 'only the background': place => !place.product,
  };
  const MOVES = [...Object.keys(SCOPES), 'undo that'];
  const followUpSequences = (look: typeof LOOKS[number]) => {
    const other = look.words === 'make it warmer' ? 'add contrast' : 'make it warmer';
    return [
      [],
      ...MOVES.map(move => [move]),
      ['including the background', 'undo that'],
      ['the whole photo instead', 'undo that'],
      ['only the top', 'undo that'],
      ['including the background', 'only the bottom'],
      ['only the top', 'the whole photo instead'],
      ['only the background', 'only the product'],
      ['only the top', 'undo that', look.words],
      ['including the background', other, 'go back to the first'],
      [other, 'only the top', 'undo that'],
      [other, 'go back to the first'],
      ['the whole photo instead', 'crop to square'],
      ['including the background', 'crop to square'],
      ['crop to square', 'undo that'],
      [look.less],
      [look.less, look.less],
      [look.less, 'including the background'],
      [look.less, 'undo that'],
      ['including the background', look.less],
      [look.less, 'only the top'],
    ];
  };
  it.each(['product', 'scene'].flatMap(photo => LOOKS.flatMap(look => followUpSequences(look)
    .map((follows, index) => ({ photo, look, follows, reload: index % 2 === (photo === 'scene' ? 0 : 1), name: [look.words, ...follows].join('", "') })))))(
    'counts nothing twice in a look kept on a $photo and asked for again: "$name" (after a reload: $reload)', async ({ photo, look, follows, reload }) => {
      const { words, type, field, more, less, off } = look;
      const other = words === 'make it warmer' ? 'add contrast' : 'make it warmer';
      const first = await conversing(photo === 'product' ? productPhoto(400, 300).pixels : horizon());
      await keepsSaying(first, words);
      const ask = await reopened(first.h, undefined, reload), before = structuredClone(layersNow()), kept = totals(before, ask.h.maskStore, type, field);
      let amount = 0, all = photo === 'scene', where: (place: Place) => boolean = photo === 'scene' ? () => true : place => place.product, took = 0;
      const past: [number, typeof where][] = [];
      let firstState: [number, typeof where] | null = null;
      for (const text of [words, ...follows]) {
        const rev = ask.view().viewRevision;
        const beforeDigest = ask.view().currentDraft?.graphDigest ?? null;
        ask.h.session.client.dispatch({ type: 'submit', text, context: ask.view().inputContext });
        await waitForState(() => {
          expect(ask.view().viewRevision).toBeGreaterThan(rev);
          expect(['idle', 'awaiting-choice']).toContain(ask.view().execution);
          if (ask.view().execution === 'idle' && ask.view().refusal === null && ask.view().currentDraft !== null && ask.view().actions.keep.enabled) {
            expect(ask.view().publicationReview).not.toBeNull();
          }
        });
        expect(ask.view().execution, `after "${text}"`).toBe('idle');
        expect(ask.view().decision, `after "${text}"`).toBeNull();
        // A part Ask cannot find, or a crop over a regional mask, is refused and leaves the draft as it was.
        if (ask.view().refusal) { expect(SCOPES[text] !== undefined || text === 'crop to square', `refused "${text}"`).toBe(true); continue; }
        // A no-op follow-up (e.g. "the whole photo instead" on an already whole-photo scene draft) pushes no step.
        if ((ask.view().currentDraft?.graphDigest ?? null) === beforeDigest) continue;
        if (text === 'undo that') { [amount, where] = past.pop()!; }
        else if (text === 'go back to the first') { [amount, where] = firstState!; past.splice(1); }
        else if (Math.abs(amount) < 0.001 && SCOPES[text]) {
          // Moving an empty draft changes nothing; stay at zero without pushing a step.
          all ||= text === 'including the background' || text === 'the whole photo instead';
        } else {
          past.push([amount, where]);
          if (SCOPES[text]) { all ||= text === 'including the background' || text === 'the whole photo instead'; const wide = all, scope = SCOPES[text]; where = place => scope(place, wide); }
          else if (text !== 'crop to square' && text !== other) {
            const add = firstState === null ? more : (look.step ?? more);
            amount += text !== less ? add : photo === 'product' && all && look.alone ? -look.alone : -off[took++]!;
          }
          firstState ??= [amount, where];
        }
      }
      const expected = PLACES.map((place, index) => Math.min(look.most ?? Infinity, kept[index]! + (where(place) ? amount : 0))), review = ask.view().publicationReview;
      const committed = review ? (await ask.h.session.keep(review)).code === 'committed' : false;
      // A draft that came back to what was kept has nothing to keep.
      if (!committed) { expect(layersNow()).toEqual(before); expect(Math.abs(amount)).toBeLessThan(0.001); return; }
      const cropCall = ask.h.commitDocumentGeometry.mock.calls.at(-1)?.[0] as Extract<DocumentGeometryOperation, { kind: 'crop' }> | undefined;
      const dx = useEditorStore.getState().document!.width < 400 ? (cropCall?.x ?? 0) : 0;
      totals(layersNow(), ask.h.maskStore, type, field, dx).forEach((value, index) => expect(value, `place ${index}`).toBeCloseTo(expected[index]!, 2));
      const keptAfter = structuredClone(layersNow());
      useEditorStore.getState().undo();
      expect(layersNow()).toEqual(before);
      useEditorStore.getState().redo();
      expect(layersNow()).toEqual(keptAfter);
    });

  it.each([
    // Kept over the whole photo, asked again for the product alone: the backdrop keeps what it had.
    { photo: 'product', first: 'make the whole photo brighter', then: ['brighten it, but not the background'], adds: [0.35, 0, 0] },
    // A part of a product photo leaves its white alone until the backdrop is asked for.
    { photo: 'product', first: 'make the whole photo brighter', then: ['brighten it', 'only the top'], adds: [0.35, 0, 0] },
    { photo: 'product', first: 'brighten it', then: ['brighten it, including the background'], adds: [0.35, 0.35, 0.35] },
    { photo: 'scene', first: 'brighten it', then: ['brighten it', 'crop to square'], adds: [0.35, 0.35, 0.35] },
    { photo: 'scene', first: 'brighten it', then: ['crop to square', 'brighten it'], adds: [0.35, 0.35, 0.35] },
    { photo: 'scene', first: 'brighten it', then: ['crop to square and brighten it'], adds: [0.35, 0.35, 0.35] },
    // Ask cannot move a look to a part of the frame a crop makes: it says so, and the draft stays.
    { photo: 'scene', first: 'brighten it', then: ['crop to square and brighten it', 'only the top'], adds: [0.35, 0.35, 0.35], refused: true },
    { photo: 'scene', first: 'brighten it', then: ['crop to square and add a vignette', 'brighten it', 'brighten it'], adds: [0.7, 0.7, 0.7] },
    // Each step of one message in its own place, and only the newest look moves when a place is named next.
    { photo: 'scene', first: 'brighten it', then: ['brighter on the bottom and a bit warmer overall'], adds: [0, 0, 0.35] },
    { photo: 'scene', first: 'brighten it', then: ['make it warmer', 'brighter on the top', 'the other side'], adds: [0, 0, 0.35] },
    { photo: 'scene', first: 'brighten it', then: ['brighten it', 'warmer on the top', 'only the bottom'], adds: [0.35, 0.35, 0.35] },
    // The first "brighter" a part gets is a measured mix, the same as on a photo with nothing kept.
    { photo: 'scene', first: 'make the top half brighter', then: ['brighter on the bottom and a bit warmer overall'], adds: [0, 0, 0.107] },
  ].flatMap(item => [true, false].map(reload => ({ ...item, reload, name: item.then.join('", "') }))))('adds $adds to "$first" kept on a $photo: "$name" (after a reload: $reload)', async ({ photo, first, then, adds, reload, ...item }) => {
    const start = await conversing(photo === 'product' ? productPhoto(400, 300).pixels : horizon());
    await keepsSaying(start, first);
    const ask = await reopened(start.h, undefined, reload), kept = totals(layersNow(), ask.h.maskStore, 'exposure', 'exposure');
    for (const text of then) await ask.say(text);
    expect(ask.view().refusal !== null).toBe('refused' in item && item.refused === true);
    const draft = ask.view().currentDraft!.graph.operations.map(({ kind }) => kind);
    expect(await ask.h.session.keep(ask.view().publicationReview!), draft.join()).toMatchObject({ code: 'committed' });
    totals(layersNow(), ask.h.maskStore, 'exposure', 'exposure').forEach((value, index) => expect(value, `place ${index}`).toBeCloseTo(kept[index]! + adds[index]!, 2));
  });

  /** A photo reopened with a look already on it: the look is a layer of its own, with or without a mask. */
  const reopenedWithLook = (mask: Float32Array | null, maskEnabled = true, effect: AdjustmentNode = { id: 'look-effect', type: 'exposure', enabled: true, params: { exposure: 0.2 } }) => conversing(undefined, h => {
    const document = useEditorStore.getState().document!;
    const look = { ...createAdjustmentLayer({ id: 'look', name: 'Look', width: 400, height: 300,
      effects: [effect] }), hasMask: mask !== null, maskEnabled };
    if (mask) h.maskStore.set('look', { width: 400, height: 300, data: mask, storageMutationGeneration: 1 });
    useEditorStore.getState().setDocument({ ...document, layers: [...document.layers, look] });
  });

  it.each([true, false])('crops the mask of a look on a reopened photo with the photo, and Undo and Redo put it back (mask on: %s)', async maskEnabled => {
    const mask = Float32Array.from({ length: 400 * 300 }, (_, i) => (i % 251) / 250);
    const ask = await reopenedWithLook(mask, maskEnabled);
    await ask.say('crop to square');
    expect(ask.view().refusal).toBeNull();
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const [operation] = ask.h.commitDocumentGeometry.mock.calls[0]! as [Extract<DocumentGeometryOperation, { kind: 'crop' }>];
    const cropped = Float32Array.from({ length: 300 * 300 }, (_, i) => mask[Math.floor(i / 300) * 400 + operation.x + i % 300]!);
    const { undo, redo } = useEditorStore.getState();
    for (const [step, size, expected] of [[() => {}, 300, cropped], [undo, 400, mask], [redo, 300, cropped]] as const) {
      step();
      expect(useEditorStore.getState().document!.width).toBe(size);
      expect(useEditorStore.getState().document!.layers[1]).toMatchObject({ id: 'look', hasMask: true, maskEnabled });
      expect(ask.h.maskStore.get('look')!.data).toEqual(expected);
    }
  });

  it('does not crop a reopened photo whose look is laid out from the edges of the frame: the draft could not show the kept photo', async () => {
    const ask = await reopenedWithLook(null, true, { id: 'look-effect', type: 'vignette', enabled: true, params: { amount: -0.5 } });
    ask.h.session.client.dispatch({ type: 'submit', text: 'crop to square', context: ask.view().inputContext });
    await waitForState(() => expect(ask.view().refusal).not.toBeNull());
    expect(ask.view().currentDraft).toBeNull();
  });

  it.each([['dissolve', true], ['legacy-dissolve', true], ['dissolve', false]] as const)('does not crop a reopened photo with a Dissolve layer, whose speckle the crop would lay out again, unless it is hidden (%s, visible: %s)', async (blendMode, visible) => {
    const ask = await conversing(undefined, () => {
      const document = useEditorStore.getState().document!;
      const look = createAdjustmentLayer({ id: 'look', name: 'Look', width: 400, height: 300, visible, effects: [{ id: 'look-effect', type: 'exposure', enabled: true, params: { exposure: 0.2 } }] });
      useEditorStore.getState().setDocument({ ...document, layers: [...document.layers, { ...look, blendMode }] });
    });
    ask.h.session.client.dispatch({ type: 'submit', text: 'crop to square', context: ask.view().inputContext });
    await waitForState(() => expect(visible ? ask.view().refusal : ask.view().publicationReview).not.toBeNull());
    expect(ask.view().currentDraft === null).toBe(visible);
  });

  it.each([null, new Float32Array(400 * 300).fill(1)])('turns a reopened photo with a look on it, with or without a mask, in one Undo step', async mask => {
    const ask = await reopenedWithLook(mask);
    await ask.say('rotate it 3 degrees');
    expect(ask.h.shownPreview()!.layers[1]!.rotation).toBeCloseTo(mask ? 3 * Math.PI / 180 : 0);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(ask.h.commitDocumentGeometry.mock.calls[0]![0]).toMatchObject({ kind: 'crop', angle: expect.any(Number) });
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toMatchObject({ width: 400, height: 300 });
    if (mask) expect(ask.h.maskStore.get('look')!.data).toEqual(mask);
  });

  /** The first and last columns of a mask's middle row (lower-left rows, as the renderer holds it) that are at least half on. */
  const maskBand = (data: Float32Array, width: number, height: number) => {
    const row = Math.floor((height - 1) / 2) * width, on = [...data.subarray(row, row + width)].flatMap((value, x) => value >= 0.5 ? [x] : []);
    return [on[0], on.at(-1)];
  };
  /** One step: Keep makes one History command, Undo puts the photo back as it was and Redo puts the kept photo back exactly. */
  const keepsInOneStep = async (ask: Awaited<ReturnType<typeof conversing>>, size: readonly [number, number] | null) => {
    const before = useEditorStore.getState().document!, depth = useEditorStore.getState().history.undoStack.length;
    const masks = new Map([...ask.h.maskStore].filter(([id]) => before.layers.some(layer => layer.id === id)).map(([id, mask]) => [id, mask.data.slice()]));
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const kept = useEditorStore.getState().document!;
    if (size) expect([kept.width, kept.height]).toEqual(size);
    expect(useEditorStore.getState().history.undoStack.length).toBe(depth + 1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toMatchObject({ width: before.width, height: before.height, layers: before.layers });
    for (const [id, data] of masks) expect(ask.h.maskStore.get(id)!.data).toEqual(data);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toEqual(kept);
    return kept;
  };
  /** A light product photo: Ask keeps a look asked for alone to the product. */
  const lightProduct = () => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      pixels.set((x - 200) ** 2 + (y - 150) ** 2 < 60 ** 2 ? [136, 85, 34, 255] : [244, 244, 244, 255], (y * 400 + x) * 4);
    }
    return pixels;
  };

  // A look asked for while a crop or turn draft is open joins that draft in the order asked, as both in one message.
  it.each([['rotate it 3 degrees', 'add a vignette'], ['crop to square', 'add a vignette'], ['add a vignette', 'rotate it 3 degrees'],
    ['add a vignette', 'crop to square']])('adds "%s" then "%s" on a photo with a masked look, and keeps the draft it shows', async (first, second) => {
    const mask = Float32Array.from({ length: 400 * 300 }, (_, i) => i % 400 > 100 && i % 400 < 300 ? 1 : 0);
    const ask = await reopenedWithLook(mask);
    await ask.say(first);
    await ask.say(second);
    expect(ask.view().refusal).toBeNull();
    const graph = ask.view().currentDraft!.graph;
    expect(graph).toMatchObject({ operationOrder: 'request' });
    expect(graph.operations.map(operation => operation.kind)).toEqual([first, second].map(words => words.includes('vignette') ? 'vignette'
      : words.includes('rotate') ? 'straighten' : 'crop'));
    const shown = ask.h.shownPreview()!;
    const drawn = ask.h.maskStore.get(shown.layers.find(layer => layer.effects.some(effect => effect.id === 'look-effect'))!.id)?.data.slice();
    const kept = await keepsInOneStep(ask, first.includes('square') || second.includes('square') ? [300, 300] : [shown.width, shown.height]);
    // The draft is the cropped photo itself, with the vignette laid out on the new frame as Keep lays it.
    expect([shown.width, shown.height]).toEqual([kept.width, kept.height]);
    const vignette = (document: Document) => document.layers.find(layer => layer.effects.some(effect => effect.type === 'vignette'));
    expect(vignette(shown)).toMatchObject({ size: { w: kept.width, h: kept.height }, offset: { x: 0, y: 0 }, rotation: 0 });
    expect(vignette(kept)).toMatchObject({ size: { w: kept.width, h: kept.height }, offset: { x: 0, y: 0 }, rotation: 0 });
    // The masked look lies where the kept photo has it: on the new frame, its mask cut as Keep cuts it.
    const look = shown.layers.find(layer => layer.effects.some(effect => effect.id === 'look-effect'))!;
    expect(look).toMatchObject({ size: { w: kept.width, h: kept.height }, offset: { x: 0, y: 0 }, rotation: 0, hasMask: true });
    expect(kept.layers.find(layer => layer.id === 'look')).toMatchObject({ size: { w: kept.width, h: kept.height }, offset: { x: 0, y: 0 }, rotation: 0 });
    expect(maskBand(drawn!, kept.width, kept.height)).toEqual(maskBand(ask.h.maskStore.get('look')!.data, kept.width, kept.height));
    // The band of the look (x 101 to 299 of 400) on the middle row: moved by a crop, turned about the middle by a turn.
    const [left, right] = maskBand(drawn!, kept.width, kept.height);
    const operation = ask.h.commitDocumentGeometry.mock.calls[0]![0] as Extract<DocumentGeometryOperation, { kind: 'crop' }>;
    if (operation.angle) {
      expect(left).toBeCloseTo(kept.width / 2 - 99.5 / Math.cos(operation.angle), -0.5);
      expect(right).toBeCloseTo(kept.width / 2 + 99.5 / Math.cos(operation.angle), -0.5);
    } else expect([left, right]).toEqual([101 - operation.x, 299 - operation.x]);
  });

  /** A product on a pure white background, which a look asked for alone leaves white. */
  const whiteProduct = () => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      pixels.set((x - 200) ** 2 + (y - 150) ** 2 < 60 ** 2 ? [136, 85, 34, 255] : [255, 255, 255, 255], (y * 400 + x) * 4);
    }
    return pixels;
  };
  /**
   * The white background stays 255, 255, 255: the photo there is white, and every look over it is held off by its mask,
   * which is 0 in each corner of the frame and on in the product's middle. `masks` is how the renderer holds them.
   */
  const whiteStays = (document: Document, masks: Map<string, { width: number; height: number; data: Float32Array }>) => {
    const looks = document.layers.filter(layer => layer.type !== 'raster' && layer.effects.length > 0);
    expect(looks.length).toBeGreaterThan(0);
    for (const look of looks) {
      expect(look).toMatchObject({ hasMask: true, maskEnabled: true });
      const { width, height, data } = masks.get(look.id)!;
      const at = (x: number, y: number) => data[(height - 1 - y) * width + x]!;
      expect([at(2, 2), at(width - 3, 2), at(2, height - 3), at(width - 3, height - 3)]).toEqual([0, 0, 0, 0]);
      expect(at(width >> 1, height >> 1)).toBeGreaterThan(0.9);
    }
  };

  // A look kept to the product, with a crop or turn, in either order, in one message or after a Keep: the product keeps
  // its look, the background stays white and the photo turns. What the draft shows is what Keep gives: the photo framed
  // as Keep frames it, or the whole photo under the crop frame Ask draws, of the kept shape.
  it.each([
    [['make it warmer', 'rotate it 3 degrees']], [['darken it', 'rotate it 3 degrees']], [['rotate it 3 degrees', 'make it warmer']],
    [['make it warmer', 'crop to square']], [['crop to square', 'make it warmer']], [['rotate it 3 degrees and make it warmer']],
    [['make it warmer and crop to square']], [['crop to square and make it warmer']], [['rotate it 3 degrees, crop to square and make it warmer']],
    [['make it warmer', 'Keep', 'crop to square']],
  ])('keeps %j to the product and the background white, in the draft and in the kept photo', async steps => {
    const ask = await conversing(whiteProduct());
    for (const step of steps) {
      if (step === 'Keep') expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
      else await ask.say(step);
    }
    expect(ask.view().refusal).toBeNull();
    const graph = ask.view().currentDraft!.graph, framing = new Set(['crop', 'straighten']);
    expect(graph.regions).toHaveLength(1);
    expect(graph.operations.filter(operation => !framing.has(operation.kind)).map(operation => operation.scope))
      .toEqual(graph.operations.filter(operation => !framing.has(operation.kind)).map(() => ({ kind: 'region', regionId: graph.regions[0]!.regionId })));
    const shown = ask.h.shownPreview()!;
    whiteStays(shown, ask.h.maskStore);
    const turned = graph.operations.some(operation => operation.kind === 'straighten');
    const cropped = graph.operations.some(operation => operation.kind === 'crop');
    if (turned) expect(shown.layers[0]!.rotation).toBeCloseTo(3 * Math.PI / 180);
    const frame = creativeAssignmentDraftCropFrameV1(graph);
    const kept = await keepsInOneStep(ask, turned ? null : cropped ? [300, 300] : null);
    whiteStays(kept, ask.h.maskStore);
    if (frame) {
      expect([shown.width, shown.height]).toEqual([400, 300]);
      expect(frame.aspectWidth / frame.aspectHeight).toBeCloseTo(kept.width / kept.height, 2);
    } else {
      expect(shown.width / shown.height).toBeCloseTo(kept.width / kept.height, 2);
      if (!turned) expect([shown.width, shown.height]).toEqual([kept.width, kept.height]);
    }
    expect([...ask.h.layerStore.get('base')!.data.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
  });

  /**
   * A white cabinet on a white background: faces of 246 in a faint 228 outline, panels with faint bevels and a dark lock.
   * With `fades` its right side brightens into the background with no edge, so no mask can hold it whole; only the
   * lock differs enough from the background for the flood by tone to hold it.
   */
  const whiteCabinet = (fades = false) => {
    const pixels = new Uint8Array(400 * 300 * 4).fill(255);
    for (let y = 60; y < 240; y++) for (let x = 110; x < 290; x++) {
      const rim = x === 110 || x === 289 || y === 60 || y === 239;
      const bevel = (x - 110) % 60 === 2 || (y - 60) % 90 === 2;
      const lock = Math.abs(x - 200) < 4 && Math.abs(y - 150) < 6;
      const v = lock ? 95 : fades ? Math.min(255, 244 + Math.max(0, x - 200) / 4) : rim ? 228 : bevel ? 253 : 246;
      pixels.set([v, v, v, 255], (y * 400 + x) * 4);
    }
    return pixels;
  };
  // A look asked alone and one said with a crop take the same product mask: the flood's, with the faces it missed.
  it.each(['darken it', 'darken it and crop to square'])('keeps "%s" on the whole white cabinet and the background white', async words => {
    const ask = await conversing(whiteCabinet());
    await ask.say(words);
    const graph = ask.view().currentDraft!.graph;
    expect(graph.regions).toHaveLength(1);
    const shown = ask.h.shownPreview()!;
    whiteStays(shown, ask.h.maskStore);
    const look = shown.layers.find(layer => layer.hasMask && layer.effects.length > 0)!;
    const { width, height, data } = ask.h.maskStore.get(look.id)!;
    // A panel face, left of and above the lock, is held; the backdrop beside the cabinet is not.
    expect(data[(height - 1 - (height / 2 - 50)) * width + width / 2 - 60]).toBeGreaterThan(0.99);
    expect(data[(height - 1 - height / 2) * width + width / 2 - 100]).toBe(0);
    const kept = await keepsInOneStep(ask, words.includes('square') ? [300, 300] : null);
    whiteStays(kept, ask.h.maskStore);
  });

  // When the mask leaves much of the product out, a look asked alone keeps the flood's own mask, and one said with a crop
  // goes on the whole photo, so that no seam shows inside the product.
  it('keeps "darken it" to the flood\'s own mask when a white product fades into the background', async () => {
    const ask = await conversing(whiteCabinet(true));
    await ask.say('darken it');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.regions).toHaveLength(1);
    const shown = ask.h.shownPreview()!;
    const look = shown.layers.find(layer => layer.hasMask && layer.effects.length > 0)!;
    const { width, height, data } = ask.h.maskStore.get(look.id)!;
    // The lock is held; a face beside it is not, as the flood had it.
    expect(data[(height - 1 - height / 2) * width + width / 2]).toBeGreaterThan(0.99);
    expect(data[(height - 1 - (height / 2 - 50)) * width + width / 2 - 60]).toBe(0);
  });
  it('puts "darken it and crop to square" on the whole photo when a white product fades into the background', async () => {
    const ask = await conversing(whiteCabinet(true));
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.regions).toHaveLength(0);
    expect(graph.operations.filter(operation => operation.kind !== 'crop').every(operation => operation.scope.kind === 'whole-photo')).toBe(true);
  });
  // A white mug, its middle brightening towards the backdrop, with a blue print.
  it('leaves no seam inside a white mug for "darken it and crop to square"', async () => {
    const pixels = new Uint8Array(400 * 300 * 4).fill(255);
    for (let y = 70; y < 240; y++) for (let x = 125; x < 275; x++) {
      const v = Math.round(253 - 28 * Math.abs((x - 200) / 75) ** 3), print = Math.hypot(x - 200, y - 155) < 30;
      pixels.set(print ? [40, 90, 170, 255] : [v, v, v, 255], (y * 400 + x) * 4);
    }
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.regions).toHaveLength(0);
    expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['exposure', 'whole-photo'], ['crop', 'whole-photo']]);
    await keepsInOneStep(ask, [300, 300]);
  });
  // A grainy white bowl that brightens towards its foot, and a stored cutout that ends where it gets pale, as
  // the app's own cutout does on the same drawing.
  it('leaves no seam inside a white bowl whose stored cutout misses its pale foot', async () => {
    const pixels = new Uint8Array(400 * 300 * 4).fill(255), alpha = new Uint8Array(400 * 300);
    for (let y = 80; y < 220; y++) for (let x = 60; x < 340; x++) {
      if (Math.hypot(x - 200, y - 80) >= 139) continue;
      const speck = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0, tone = Math.min(253, 236 + (y - 80) / 6);
      const v = Math.min(255, Math.round(tone + ((speck >>> 7) % 5) - 2));
      pixels.set([v, v, v, 255], (y * 400 + x) * 4);
      if (tone < 245) alpha[y * 400 + x] = 255;
    }
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['exposure', 'whole-photo'], ['crop', 'whole-photo']]);
  });
  // REVIEW 2 (agy-neon): two-panel white cabinet whose real app cutout holds only the lower panel and stops at the
  // internal seam, leaving the fading upper panel (33%) outside the mask.
  it('leaves no seam inside a two-panel white cabinet whose app cutout misses its fading upper panel', async () => {
    const pixels = new Uint8Array(400 * 300 * 4).fill(255);
    for (let y = 96; y < 230; y++) for (let x = 100; x < 300; x++) {
      const v = y >= 140 ? 230 : Math.round(244 + 10 * ((140 - y) / 44));
      pixels.set([v, v, v, 255], (y * 400 + x) * 4);
    }
    const alpha = plainBackgroundCutout({ width: 400, height: 300, data: pixels })!;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['exposure', 'whole-photo'], ['crop', 'whole-photo']]);
  });
  // REVIEW 2 (agy-neon): two-tone mug with a fading white rim when no cutout is stored (also fails with app cutout).
  it('leaves no seam inside a two-tone mug with a fading white rim when no cutout is stored', async () => {
    const pixels = new Uint8Array(400 * 300 * 4).fill(255);
    for (let y = 98; y < 230; y++) for (let x = 135; x < 265; x++) {
      if (y >= 120) pixels.set([45, 70, 120, 255], (y * 400 + x) * 4);
      else { const v = Math.round(244 + 10 * ((120 - y) / 22)); pixels.set([v, v, v, 255], (y * 400 + x) * 4); }
    }
    subjectCutout.compute.mockResolvedValue(null as never);
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['exposure', 'whole-photo'], ['crop', 'whole-photo']]);
  });
  // REVIEW 2 (agy-neon): navy jar with a pale yellow upper section ([255,255,246], tone=9, |light-255|=3) missed by app cutout.
  it('leaves no seam inside a navy jar whose app cutout misses its pale yellow upper section', async () => {
    const pixels = new Uint8Array(400 * 300 * 4).fill(255);
    for (let y = 68; y < 235; y++) for (let x = 145; x < 255; x++) {
      pixels.set(y >= 135 ? [35, 60, 120, 255] : [255, 255, 246, 255], (y * 400 + x) * 4);
    }
    const alpha = plainBackgroundCutout({ width: 400, height: 300, data: pixels })!;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['exposure', 'whole-photo'], ['crop', 'whole-photo']]);
  });
  // REVIEW 2 (agy-neon): 100%-masked dark gold cuff on a gently vignetted white studio backdrop (248..255) with app cutout.
  it('keeps the white background white for a gold cuff on a mildly vignetted white sweep', async () => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      const dx = (x - 200) / 200, dy = (y - 150) / 150;
      const bg = Math.round(255 - 7 * Math.min(1, (dx * dx + dy * dy) / 1.5));
      const d = Math.hypot(x - 200, y - 150);
      const cuff = d >= 60 && d <= 74 && !(x > 200 && Math.abs(y - 150) < 28);
      pixels.set(cuff ? [180, 140, 50, 255] : [bg, bg, bg, 255], (y * 400 + x) * 4);
    }
    const alpha = plainBackgroundCutout({ width: 400, height: 300, data: pixels })!;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['exposure', 'region'], ['crop', 'whole-photo']]);
  });
  // REVIEW 2 (agy-neon): 100%-masked dark desk lamp on pure 255 white with a smooth soft shadow inside its C-shape.
  it('keeps the white background white for a dark desk lamp over a soft shadow', async () => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      const base = x >= 115 && x < 245 && y >= 220 && y < 236;
      const post = x >= 120 && x < 134 && y >= 80 && y < 220;
      const arm = x >= 120 && x < 255 && y >= 78 && y < 92;
      const shade = x >= 230 && x < 275 && y >= 92 && y < 120;
      if (base || post || arm || shade) pixels.set([35, 35, 40, 255], (y * 400 + x) * 4);
      else {
        const sh = Math.round(255 - 16 * Math.exp(-(((x - 195) / 85) ** 2 + ((y - 165) / 60) ** 2)));
        pixels.set([sh, sh, sh, 255], (y * 400 + x) * 4);
      }
    }
    subjectCutout.compute.mockResolvedValue(null as never);
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['exposure', 'region'], ['crop', 'whole-photo']]);
  });
  // REVIEW 2 (agy-neon): 100%-masked solid box with a smooth Gaussian cast shadow (sigma=4, 16px penumbra, grain=1) to the frame edge.
  it('keeps the white background white for a solid product casting a smooth Gaussian shadow to the frame edge', async () => {
    const erf = (z: number) => {
      const s = Math.sign(z), a = Math.abs(z), t = 1 / (1 + 0.3275911 * a);
      const p = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
      return s * (1 - p * Math.exp(-a * a));
    };
    const pixels = new Uint8Array(400 * 300 * 4);
    let seed = 1;
    for (let y = 0, i = 0; y < 300; y++) for (let x = 0; x < 400; x++, i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const n = Math.round(((seed / 0xffffffff) * 2 - 1) * 1);
      const sx = 0.5 * (1 + erf((x - 190) / (4 * Math.SQRT2)));
      const sy = 0.5 * (erf((y - 185) / (4 * Math.SQRT2)) - erf((y - 220) / (4 * Math.SQRT2)));
      const [r, g, b] = x >= 120 && x < 200 && y >= 70 && y < 220 ? [40, 70, 120] : [255 - 11 * sx * sy, 255 - 11 * sx * sy, 255 - 11 * sx * sy];
      pixels.set([Math.max(0, Math.min(255, Math.round(r + n))), Math.max(0, Math.min(255, Math.round(g + n))), Math.max(0, Math.min(255, Math.round(b + n))), 255], i);
    }
    const alpha = plainBackgroundCutout({ width: 400, height: 300, data: pixels })!;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['exposure', 'region'], ['crop', 'whole-photo']]);
  });
  // REVIEW 2 (agy-neon): 100%-masked solid bottle with a smooth interior elliptical softbox shadow (sigma=2.5, grain=2).
  it('keeps the white background white for a solid bottle over a smooth softbox floor shadow', async () => {
    const erf = (z: number) => {
      const s = Math.sign(z), a = Math.abs(z), t = 1 / (1 + 0.3275911 * a);
      const p = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
      return s * (1 - p * Math.exp(-a * a));
    };
    const pixels = new Uint8Array(400 * 300 * 4);
    let seed = 1;
    for (let y = 0, i = 0; y < 300; y++) for (let x = 0; x < 400; x++, i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const n = Math.round(((seed / 0xffffffff) * 2 - 1) * 2);
      const pxOutside = (Math.hypot((x - 235) / 100, (y - 210) / 24) - 0.75) * 24;
      const v = 255 - 9 * 0.5 * (1 - erf(pxOutside / (2.5 * Math.SQRT2)));
      const [r, g, b] = x >= 165 && x < 235 && y >= 55 && y < 210 ? [35, 65, 115] : [v, v, v];
      pixels.set([Math.max(0, Math.min(255, Math.round(r + n))), Math.max(0, Math.min(255, Math.round(g + n))), Math.max(0, Math.min(255, Math.round(b + n))), 255], i);
    }
    const alpha = plainBackgroundCutout({ width: 400, height: 300, data: pixels })!;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['exposure', 'region'], ['crop', 'whole-photo']]);
  });
  it('crops, and changes no white, when "darken it and crop to square" finds no product on the white', async () => {
    // One white face within the background's own tone all over: nothing for the look to hold.
    const pixels = new Uint8Array(400 * 300 * 4).fill(255);
    for (let y = 60; y < 240; y++) for (let x = 110; x < 290; x++) pixels.set([250, 250, 250, 255], (y * 400 + x) * 4);
    subjectCutout.compute.mockResolvedValue(null as never);
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    expect(ask.view().refusal).toBeNull();
    expect(ask.view().currentDraft!.graph.operations.map(operation => operation.kind)).toEqual(['crop']);
    expect(ask.view().reply).toMatchObject({ skipped: ['darken it'] });
    const kept = await keepsInOneStep(ask, [300, 300]);
    expect(kept.layers.filter(layer => layer.effects.length > 0)).toEqual([]);
  });

  // Said in one message, a crop and a look keep the order asked, so Ask draws no crop frame: the draft itself is the
  // square Keep makes, not the whole photo.
  it.each(['make it warmer and crop to square', 'crop to square and make it warmer'])('shows "%s" cropped to the square Keep makes', async words => {
    const ask = await conversing(whiteProduct());
    await ask.say(words);
    expect(creativeAssignmentDraftCropFrameV1(ask.view().currentDraft!.graph)).toBeNull();
    const shown = ask.h.shownPreview()!;
    expect([shown.width, shown.height]).toEqual([300, 300]);
    whiteStays(shown, ask.h.maskStore);
    const kept = await keepsInOneStep(ask, [300, 300]);
    whiteStays(kept, ask.h.maskStore);
  });

  // On a light backdrop that is not white the look lies over the whole photo, as before; the draft is still the square.
  it('lays a crop and a look said in one message over the whole of a light grey photo, cropped as Keep crops it', async () => {
    const ask = await conversing(lightProduct());
    await ask.say('make it warmer and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.regions).toHaveLength(0);
    expect(creativeAssignmentDraftCropFrameV1(graph)).toBeNull();
    const shown = ask.h.shownPreview()!;
    expect([shown.width, shown.height]).toEqual([300, 300]);
    await keepsInOneStep(ask, [300, 300]);
  });

  // A turn over a look already kept with a mask is refused, as before: Keep would take that mask away before it is
  // published (see `localMaskedCrop`). The kept photo stays as it was, its background white.
  it('refuses a turn after a look kept to the product, and leaves the kept photo and its white background alone', async () => {
    const ask = await conversing(whiteProduct());
    await ask.say('make it warmer');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const kept = useEditorStore.getState().document!;
    const history = useEditorStore.getState().history;
    expect(ask.h.session.client.dispatch({ type: 'submit', text: 'rotate it 3 degrees', context: ask.view().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'idle', refusal: expect.any(String) }));
    expect(ask.h.shownPreview()).toBeNull();
    expect(useEditorStore.getState().document).toBe(kept);
    expect(useEditorStore.getState().history).toBe(history);
    whiteStays(kept, ask.h.maskStore);
    expect([...ask.h.layerStore.get('base')!.data.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
  });

  it('keeps a look on the product alone through a crop, which carries its mask', async () => {
    const ask = await conversing(lightProduct());
    await ask.say('crop to square');
    await ask.say('brighten it');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.operationOrder).toBeUndefined();
    expect(graph.operations.filter(operation => operation.kind !== 'crop').every(operation => operation.scope.kind === 'region')).toBe(true);
  });

  it('leaves a turn refused on a photo with a see-through background when a vignette joins it: its draft cannot show the background turned', async () => {
    const ask = await conversing(undefined, h => {
      h.maskStore.set('backdrop', { width: 400, height: 300, storageMutationGeneration: 1,
        data: Float32Array.from({ length: 400 * 300 }, (_, i) => (i % 400 - 200) ** 2 + (Math.floor(i / 400) - 150) ** 2 < 60 ** 2 ? 0 : 1) });
      const document = useEditorStore.getState().document!;
      const backdrop = { ...createAdjustmentLayer({ id: 'backdrop', name: 'Background', width: 400, height: 300,
        effects: [{ id: 'backdrop-fill', type: 'color-fill', enabled: true, params: { r: 0, g: 0, b: 0, subjectSafeMask: true, transparent: true } }] }), hasMask: true };
      useEditorStore.getState().setDocument({ ...document, layers: [...document.layers, backdrop] });
    });
    await ask.say('rotate it 3 degrees');
    ask.h.session.client.dispatch({ type: 'submit', text: 'add a vignette', context: ask.view().inputContext });
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'idle', refusal: 'turn-hides-backdrop' }));
    expect(ask.view().currentDraft!.graph.operations.map(operation => operation.kind)).toEqual(['straighten']);
    expect(askPreviousDraftLine(ask.view().refusal)).toMatch(/see-through background.*Turn it and Keep/u);
  });

  it('accepts the next request after a crop rebuilt the mask of a look kept earlier', async () => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    const keep = async (...requests: string[]) => {
      for (const text of requests) await ask.say(text);
      expect(ask.view().refusal).toBeNull();
      expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    };
    await keep('brighten it', 'reduce noise');
    expect(ask.h.maskStore.size).toBe(1);
    await keep('crop to square and make it cinematic');
    await keep('warmer');
  });

  it('refuses to keep over a mask that changed after an earlier Keep made it', async () => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    for (const text of ['brighten it', 'reduce noise']) await ask.say(text);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    await ask.say('warmer');
    const document = useEditorStore.getState().document;
    [...ask.h.maskStore.values()][0]!.storageMutationGeneration++;
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'refused' });
    expect(useEditorStore.getState().document).toBe(document);
  });

});
