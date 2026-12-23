import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { splitLocalCreativeAssignmentSubmissionV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { waitForState } from '@/test/waitForState';
import { askOperationChangesNothing } from '@/ui/automation/agentRun/creative/partner/useAskKeep';
import type { DisplayedTransientFrameV1 } from '@/ui/canvas/agent/agentDisplayedTransientFrameInspection';
import { createCreativePartnerCanvasSessionV1, type CreativePartnerCanvasDependenciesV1, type CreativePartnerCanvasSessionWithProgressiveV1 } from './creativePartnerCanvasHost';

const WIDTH = 160, HEIGHT = 120;
const subjectCutout = vi.hoisted(() => ({ compute: vi.fn() }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({ computeSubjectCutout: subjectCutout.compute }));
const sessions: CreativePartnerCanvasSessionWithProgressiveV1[] = [];

afterEach(() => {
  for (const session of sessions.splice(0)) session.dispose();
  useEditorStore.getState().setDocument(null);
});

/** A mid-tone gradient with room to move either way, so no request is held back by the photo's own limits. */
function drawnPhoto(): Uint8Array {
  const data = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
    const v = 60 + Math.round(110 * x / WIDTH);
    data.set([v + 8, v, v - 8, 255], (y * WIDTH + x) * 4);
  }
  return data;
}

/** A dark product on a pale backdrop: Ask keeps a look to the product there. */
function productPhoto(): Uint8Array {
  const data = new Uint8Array(WIDTH * HEIGHT * 4).fill(255);
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
    const inside = x >= 50 && x < 110 && y >= 25 && y < 100;
    data.set(inside ? [70 + x % 60, 90, 120, 255] : [244, 244, 243, 255], (y * WIDTH + x) * 4);
  }
  return data;
}

/** A gradient that reaches light tones, so Ask limits how far it warms to protect highlights. */
function lightPhoto(): Uint8Array {
  const data = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
    const v = 60 + Math.round(178 * x / WIDTH);
    data.set([Math.min(255, v + 8), v, v - 8, 255], (y * WIDTH + x) * 4);
  }
  return data;
}

/** The real session, coordinator, adapter and History over a photo held in memory: only the graphics card is stood in for. */
async function openAsk(photo = drawnPhoto()) {
  subjectCutout.compute.mockImplementation(async (image: { width: number; height: number; rgba: Uint8Array }) => ({
    alpha: Uint8Array.from({ length: image.width * image.height }, (_, i) => image.rgba[i * 4]! < 160 ? 255 : 0), method: 'plain-background' }));
  const layers = new Map([['base', { width: WIDTH, height: HEIGHT, data: photo }]]);
  useEditorStore.getState().setDocument(createDocument({ id: 'photo-doc', name: 'Photo', width: WIDTH, height: HEIGHT,
    layers: [createRasterLayer({ id: 'base', name: 'Background', width: WIDTH, height: HEIGHT })], activeLayerId: 'base' }));
  const captures = new Set<object>();
  type Tile = { tile: { x: number; glY: number; width: number; height: number }; target: Uint8Array };
  const readTile = (ticket: object, { tile, target }: Tile) => {
    if (!captures.has(ticket)) return false;
    const { data } = layers.get('base')!;
    for (let row = 0; row < tile.height; row++) {
      const from = ((HEIGHT - 1 - tile.glY - row) * WIDTH + tile.x) * 4;
      target.set(data.subarray(from, from + tile.width * 4), row * tile.width * 4);
    }
    return tile.width * tile.height;
  };
  const renderer = {
    caps: { maxTextureSize: 16_384 },
    resources: { getMask: () => null, isLayerResourcePaged: () => false },
    deepColorReadbackSupported: () => false,
    captureLayerResourceWitness: () => ({}),
    layerResourceWitnessMatches: () => true,
    captureLayerHistoryResourceProof: () => () => true,
    layerResourceAbsent: (id: string) => !layers.has(id),
    isContextLost: () => false,
    invalidate: vi.fn(),
    captureCompositeSample: () => { const { data } = layers.get('base')!; return { width: WIDTH, height: HEIGHT, data: data.slice() }; },
    readLayerPixelsSrgb: ({ id }: { id: string }) => { const layer = layers.get(id); return layer ? { ...layer, data: layer.data.slice() } : null; },
    openCreativeNativeCapture: async () => {
      const ticket = { token: Object.freeze({}), width: WIDTH, height: HEIGHT, storage: 'rgba8' as const, retainedBytes: WIDTH * HEIGHT * 4 };
      captures.add(ticket);
      return ticket;
    },
    readCreativeNativeCaptureTileInto: async (ticket: object, read: Tile) => readTile(ticket, read),
    readCreativeNativeCaptureTilesInto: async (ticket: object, { reads }: { reads: readonly Tile[] }) => reads.map(read => readTile(ticket, read)),
    creativeNativeCaptureIsCurrent: (ticket: object) => captures.has(ticket),
    releaseCreativeNativeCapture: (ticket: object) => { captures.delete(ticket); },
  } as unknown as Compositor;
  const bridge = { copyLayerChecked: () => true, restoreLayerChecked: () => true, restoreLayer: () => {}, disposeBackup: () => {}, disposeLayer: () => {},
    readMaskPixels: () => null } as unknown as LayerResourceBridge;
  useEditorStore.getState().setResourceBridge(bridge);

  let serial = 0, lease = '', live: DisplayedTransientFrameV1 | null = null, onCleared: (() => void) | undefined;
  const deps: CreativePartnerCanvasDependenciesV1 = {
    deferPreparation: true,
    readEnvironment: () => {
      const { document, history } = useEditorStore.getState();
      return document ? { document, history, renderer, bridge, documentEpoch: 1, contextGeneration: 1 } : null;
    },
    previewTransientDocument: request => {
      if (request.kind === 'show') {
        lease = `lease-${++serial}`;
        onCleared = () => request.onCleared?.('owner-cleared');
        const document = useEditorStore.getState().document as Document;
        live = { lease: {}, ownerToken: request.ownerToken, leaseToken: lease, frameSequence: serial, documentId: document.id,
          sourceRevision: document.revision, transientRenderRevision: -serial - 1 };
        return { code: 'shown', leaseToken: lease };
      }
      if (request.leaseToken !== lease) return { code: 'stale' };
      live = null;
      const cleared = onCleared; onCleared = undefined; cleared?.();
      return { code: 'cleared' };
    },
    previewTransientResources: request => 'resources' in request ? { code: 'installed', installedLayerIds: [] } : { code: 'released' },
    awaitDisplayedTransientFrame: async (_owner, token) => live?.leaseToken === token ? live : null,
    commitDocumentGeometry: async () => undefined,
    liveFrame: () => live,
    markDirty: () => {},
    requestRegion: async () => null,
    previewRegion: () => {},
    subscribeRuntimeInvalidation: () => () => undefined,
  };
  const session = createCreativePartnerCanvasSessionV1(deps);
  sessions.push(session);
  expect(await session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
  const view = () => session.client.getView();
  return { session, view,
    send: async (text: string) => {
      const before = view();
      expect(session.client.dispatch({ type: 'submit', text, context: before.inputContext }).code).toBe('accepted');
      // Settled, and past the microtask that prepares the Keep review.
      await waitForState(() => { expect(view()).not.toBe(before); expect(['idle', 'awaiting-choice']).toContain(view().execution); }, 5_000);
      await new Promise(resolve => setTimeout(resolve, 20));
    } };
}

describe('Keep after taking one change out of a draft', () => {
  it.each([
    ['a product photo', ['make it warmer and brighter', 'undo the warmth'], ['brightness-contrast']],
    ['a product photo', ['add contrast and film grain', 'remove the grain'], ['brightness-contrast']],
    ['a plain photo', ['make it warmer and brighter', 'undo the warmth'], ['exposure']],
    ['a plain photo', ['add a vignette and make it warmer', 'undo the warmth'], ['vignette']],
    ['a plain photo', ['add a vignette', 'make it warmer', 'undo the warmth'], ['vignette']],
    ['a plain photo', ['add a vignette and make it warmer', 'undo the vignette'], ['temperature']],
  ])('on %s unlocks after %j', async (photo, words, left) => {
    const ask = await openAsk(photo === 'a product photo' ? productPhoto() : drawnPhoto());
    for (const text of words) await ask.send(text);
    expect(ask.view().currentDraft!.graph.operations.filter(operation => !askOperationChangesNothing(operation)).map(operation => operation.kind)).toEqual(left);
    expect(ask.view().brief!.clauses.map(clause => clause.assessment)).not.toContain('unattempted');
    expect(ask.view()).toMatchObject({ execution: 'idle', decision: null, publicationReview: expect.anything(), actions: { keep: { enabled: true } } });
  });

  it.each([
    ['warm it', 'undo the warmth'],
    ['make it warmer and brighter', 'undo everything'],
    ['a bit brighter', "it's too dark", 'undo everything'],
  ])('says the photo is as it was once nothing is left: %s, %s', async (...words) => {
    const ask = await openAsk(productPhoto());
    for (const text of words) if (text) await ask.send(text);
    expect(ask.view()).toMatchObject({ execution: 'idle', decision: null, publicationReview: expect.anything(),
      actions: { keep: { enabled: false, reason: 'invalid-input' } } });
  });

  it.each([
    ['a product photo', ['make it warmer and brighter', 'undo the warmth and the brightness'], []],
    ['a plain photo', ['make it warmer and brighter', 'undo the warmth and the brightness'], []],
    ['a plain photo', ['add contrast, make it warmer and add a vignette', 'undo the warmth and vignette'], ['brightness-contrast']],
    ['a plain photo', ['add contrast, make it warmer and add a vignette', 'undo the warmth, the contrast and the vignette'], []],
    ['a plain photo', ['add a vignette and make it warmer', 'undo the warmth and make it brighter'], ['vignette', 'exposure']],
  ])('on %s takes off every change one undo names: %j', async (photo, words, left) => {
    const ask = await openAsk(photo === 'a product photo' ? productPhoto() : drawnPhoto());
    for (const text of words) await ask.send(text);
    expect(ask.view().currentDraft!.graph.operations.filter(operation => !askOperationChangesNothing(operation)).map(operation => operation.kind)).toEqual(left);
    expect(ask.view()).toMatchObject({ execution: 'idle', decision: null, publicationReview: expect.anything(),
      actions: { keep: left.length > 0 ? { enabled: true } : { enabled: false, reason: 'invalid-input' } } });
  });

  it.each([
    ['undo the warmth and remove the logo'],
    ['remove the logo and undo the warmth'],
  ])('takes the warmth off and says the logo was not done: %s', async text => {
    const ask = await openAsk(productPhoto());
    await ask.send('make it warmer and brighter');
    await ask.send(text);
    expect(ask.view().currentDraft!.graph.operations.filter(operation => !askOperationChangesNothing(operation)).map(operation => operation.kind)).toEqual(['brightness-contrast']);
    expect(ask.view()).toMatchObject({ execution: 'awaiting-choice', decision: { kind: 'partial' }, publicationReview: expect.anything(),
      actions: { keep: { enabled: true } }, reply: { kind: 'draft', skipped: ['remove the logo'] } });
  });

  it.each([
    [['add a vignette and make it warmer', 'undo the warmth', 'make it warmer'], 'temperature'],
    [['add a vignette', 'make it warmer', 'undo the warmth', 'make it warmer'], 'temperature'],
    [['add a vignette and make it brighter', 'undo the brightness', 'make it brighter'], 'exposure'],
  ])('gives the whole look when it is asked for again: %j', async (words, kind) => {
    const amount = (ask: Awaited<ReturnType<typeof openAsk>>) => {
      const { instanceId: _instance, ...operation } = ask.view().currentDraft!.graph.operations.find(item => item.kind === kind)!;
      return operation;
    };
    const first = await openAsk();
    await first.send(words.at(-1)!);
    const wanted = amount(first);
    const ask = await openAsk();
    for (const text of words) await ask.send(text);
    expect(amount(ask)).toEqual(wanted);
  });

  it('keeps what is left in one History step that Undo and Redo reverse', async () => {
    const ask = await openAsk();
    const before = useEditorStore.getState();
    await ask.send('add a vignette and make it warmer');
    await ask.send('undo the warmth');
    expect(await ask.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    // The warmth may stay as an adjustment at zero, as after "undo that"; it must not move a colour.
    const effects = () => useEditorStore.getState().document!.layers.flatMap(layer => layer.effects)
      .filter(effect => effect.type !== 'color-temperature' || Object.values(effect.params).some(value => typeof value === 'number' && value !== 0))
      .map(effect => effect.type);
    expect(effects()).toEqual(['vignette']);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(before.history.undoStack.length + 1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before.document);
    useEditorStore.getState().redo();
    expect(effects()).toEqual(['vignette']);
  });

  it('keeps the highlight limit when warmth is asked for again after its undo on a light photo', async () => {
    const warmth = (ask: Awaited<ReturnType<typeof openAsk>>) => ask.view().currentDraft!.graph.operations
      .map(({ instanceId: _i, scope: _s, ...rest }) => rest).find(operation => operation.kind === 'temperature');
    const first = await openAsk(lightPhoto());
    for (const text of ['add a vignette', 'make it warmer']) await first.send(text);
    const ask = await openAsk(lightPhoto());
    for (const text of ['add a vignette', 'make it warmer', 'undo the warmth', 'make it warmer']) await ask.send(text);
    expect(warmth(ask)).toEqual(warmth(first));
  });

  it.each([
    'undo the warmth and remove the logo',
    'remove the logo and undo the warmth',
  ])('empties the draft and still names what was not done: %s', async text => {
    const ask = await openAsk();
    await ask.send('make it warmer');
    await ask.send(text);
    expect(ask.view().currentDraft!.graph.operations.filter(operation => !askOperationChangesNothing(operation))).toEqual([]);
    expect(ask.view()).toMatchObject({
      execution: 'awaiting-choice',
      decision: { kind: 'partial' },
      actions: { keep: { enabled: false, reason: 'invalid-input' } },
      reply: { kind: 'draft', skipped: ['remove the logo'] },
    });
  });

  describe('effect after an undo is undone only in a plain undo list when present', () => {
    const EFFECTS = [
      { name: 'sepia', setup: 'sepia', kinds: ['sepia'] as readonly string[] },
      { name: 'film grain', setup: 'add film grain', kinds: ['film-grain'] as readonly string[] },
      { name: 'vignette', setup: 'add a vignette', kinds: ['vignette'] as readonly string[] },
      { name: 'glow', setup: 'add glow', kinds: ['glow'] as readonly string[] },
      { name: 'sharpness', setup: 'add sharpness', kinds: ['sharpen'] as readonly string[] },
      { name: 'contrast', setup: 'add contrast', kinds: ['brightness-contrast'] as readonly string[] },
      { name: 'brightness', setup: 'make it brighter', kinds: ['exposure', 'brightness-contrast'] as readonly string[] },
    ] as const;
    const JOINERS = [
      { label: 'and', build: (e: string) => `undo the warmth and ${e}`, list: true },
      { label: ',', build: (e: string) => `undo the warmth, ${e}`, list: true },
      { label: 'then', build: (e: string) => `undo the warmth, then ${e}`, list: false },
      { label: 'plus', build: (e: string) => `undo the warmth plus ${e}`, list: false },
      { label: 'and add', build: (e: string) => `undo the warmth and add ${e}`, list: false },
      { label: 'instead', build: (e: string) => `undo the warmth, ${e} instead`, list: false },
    ] as const;

    it('never rewrites post-undo clauses into fabricated undo wording when splitting', () => {
      for (const { name } of EFFECTS) {
        for (const { build } of JOINERS) {
          const parts = splitLocalCreativeAssignmentSubmissionV1(build(name), true);
          expect(parts[1]).not.toMatch(/^undo /u);
        }
      }
    });

    const rows = EFFECTS.flatMap(effect => JOINERS.flatMap(joiner => ([true, false] as const).map(present => ({ effect, joiner, present }))));
    it.each(rows)('$effect.name × "$joiner.label" × present=$present', async ({ effect, joiner, present }) => {
      const ask = await openAsk();
      await ask.send('make it warmer');
      if (present) await ask.send(effect.setup);
      const command = joiner.build(effect.name);
      await ask.send(command);
      const active = (ask.view().currentDraft?.graph.operations ?? []).filter(op => !askOperationChangesNothing(op));
      const activeKinds = active.map(op => op.kind);
      const reply = ask.view().reply;
      const skipped = reply?.kind === 'draft' ? (reply.skipped ?? []) : [];
      // Never quote fabricated words the person did not write.
      for (const item of skipped) expect(item).not.toMatch(/^undo /u);
      expect(activeKinds).not.toContain('temperature');
      if (joiner.list && present) {
        // Plain undo list and effect is in the draft: both are undone.
        for (const kind of effect.kinds) expect(activeKinds).not.toContain(kind);
        expect(skipped).toEqual([]);
      } else {
        // Not a plain undo list (or effect is absent): match main's result, where the second clause is read as a new request.
        const baseline = await openAsk();
        await baseline.send('make it warmer');
        if (present) await baseline.send(effect.setup);
        await baseline.send('undo the warmth');
        const secondClause = splitLocalCreativeAssignmentSubmissionV1(command, true)[1]!;
        await baseline.send(secondClause);
        const expectedKinds = (baseline.view().currentDraft?.graph.operations ?? [])
          .filter(op => !askOperationChangesNothing(op)).map(op => op.kind);
        expect(activeKinds).toEqual(expectedKinds);
        if (joiner.label === 'instead') {
          expect(skipped).toEqual([`${effect.name} instead`]);
        } else {
          expect(activeKinds.some(kind => effect.kinds.includes(kind))).toBe(true);
          expect(skipped).toEqual([]);
        }
      }
    });

    it('treats a list-joined effect that is already kept as an undo rather than adding it again, with the undo verb stored', async () => {
      const ask = await openAsk();
      await ask.send('make it brighter');
      expect(await ask.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
      const keptExposure = ask.view().currentDraft?.graph.operations.find(op => op.kind === 'exposure');
      await ask.send('make it warmer');
      await ask.send('undo the warmth and the brightness');
      const active = (ask.view().currentDraft?.graph.operations ?? []).filter(op => !askOperationChangesNothing(op));
      expect(active.map(op => op.kind)).not.toContain('temperature');
      // Kept brightness was not doubled or added as a second brightness-contrast operation.
      expect(active.map(op => op.kind)).not.toContain('brightness-contrast');
      if (keptExposure) expect(active.find(op => op.kind === 'exposure')).toEqual(keptExposure);
      const skipped = ask.view().reply?.kind === 'draft' ? (ask.view().reply as { skipped?: readonly string[] }).skipped ?? [] : [];
      expect(skipped).toEqual(['undo the brightness']);
    });

    it('re-asking an effect undone via a list-joined undo beside a vignette gives full brightness and stores the undo verb', async () => {
      const first = await openAsk();
      await first.send('make it warmer');
      expect(await first.session.keep(first.view().publicationReview!)).toMatchObject({ code: 'committed' });
      await first.send('add a vignette');
      await first.send('make it brighter');
      const wanted = first.view().currentDraft!.graph.operations.find(op => op.kind === 'exposure')!;

      const ask = await openAsk();
      await ask.send('make it warmer');
      expect(await ask.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
      await ask.send('add a vignette and make it brighter');
      await ask.send('undo the warmth and the brightness');
      expect(ask.view().brief!.clauses.some(c => c.operation?.kind === 'exposure' && c.wording === 'undo the brightness')).toBe(true);
      await ask.send('make it brighter');
      const got = ask.view().currentDraft!.graph.operations.find(op => op.kind === 'exposure')!;
      expect(got).toMatchObject({ kind: 'exposure', exposureMilliEv: wanted.kind === 'exposure' ? wanted.exposureMilliEv : -1 });
    });

    it.each([
      ['2-item, missing first (and)', 'make it warmer', 'undo the contrast and the warmth', [], ['undo the contrast']],
      ['2-item, missing first (comma)', 'make it warmer', 'undo the contrast, the warmth', [], ['undo the contrast']],
      ['2-item, missing last (and)', 'make it warmer', 'undo the warmth and the contrast', [], ['undo the contrast']],
      ['2-item, missing last (comma)', 'make it warmer', 'undo the warmth, the contrast', [], ['undo the contrast']],
      ['3-item, missing first (and)', 'make it warmer and brighter', 'undo the contrast and the warmth and the brightness', [], ['undo the contrast']],
      ['3-item, missing first (comma)', 'make it warmer and brighter', 'undo the contrast, the warmth, and the brightness', [], ['undo the contrast']],
      ['3-item, missing middle (and)', 'make it warmer and brighter', 'undo the warmth and the contrast and the brightness', [], ['undo the contrast']],
      ['3-item, missing middle (comma)', 'make it warmer and brighter', 'undo the warmth, the contrast, and the brightness', [], ['undo the contrast']],
      ['3-item, missing middle bare (and)', 'make it warmer and brighter', 'undo the warmth and contrast and brightness', [], ['undo contrast']],
      ['3-item, missing middle bare (comma)', 'make it warmer and brighter', 'undo the warmth, contrast, and brightness', [], ['undo contrast']],
      ['3-item, missing last (and)', 'make it warmer and brighter', 'undo the warmth and the brightness and the contrast', [], ['undo the contrast']],
      ['3-item, missing last (comma)', 'make it warmer and brighter', 'undo the warmth, the brightness, and the contrast', [], ['undo the contrast']],
      ['list followed by new verb (and)', 'add a vignette and make it warmer', 'undo the warmth and make it brighter', ['vignette', 'exposure'], []],
      ['list with missing item followed by new verb (and)', 'add a vignette and make it warmer', 'undo the warmth and the contrast and make it brighter', ['vignette', 'exposure'], ['undo the contrast']],
      ['list with missing item followed by new verb (comma)', 'add a vignette and make it warmer', 'undo the warmth, the contrast, and make it brighter', ['vignette', 'exposure'], ['undo the contrast']],
    ] as const)('undo list carries the verb across missing items until a new verb: %s', async (_label, setup, command, expectedKinds, expectedSkipped) => {
      const ask = await openAsk();
      await ask.send(setup);
      await ask.send(command);
      const activeKinds = (ask.view().currentDraft?.graph.operations ?? [])
        .filter(op => !askOperationChangesNothing(op))
        .map(op => op.kind);
      expect(activeKinds).toEqual(expectedKinds);
      const reply = ask.view().reply;
      const skipped = reply?.kind === 'draft' ? (reply.skipped ?? []) : [];
      expect(skipped).toEqual(expectedSkipped);
      for (const expectedClause of expectedSkipped) {
        expect(ask.view().brief!.clauses.some(c => c.wording === expectedClause)).toBe(true);
      }
    });
  });
});
