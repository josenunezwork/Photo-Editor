import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { waitForState } from '@/test/waitForState';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { interpretCreativeAssignmentLocallyV1, namesCreativeAssignmentChangeToUndoV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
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

  describe('an undo list does what undoing each item does', () => {
    type Ask = Awaited<ReturnType<typeof openAsk>>;
    const ASKED: Readonly<Record<string, string>> = { warmth: 'make it warmer', coolness: 'make it cooler', brightness: 'make it brighter', darkness: 'make it darker',
      contrast: 'more contrast', saturation: 'more saturation', vibrance: 'more vibrance', clarity: 'more clarity', sharpness: 'make it sharper', sharpening: 'sharpen it',
      grain: 'add grain', 'film grain': 'add film grain', vignette: 'add a vignette', sepia: 'sepia', glow: 'add glow', blur: 'blur it',
      exposure: 'make it brighter', temperature: 'make it warmer', shadows: 'lift the shadows', 'black and white': 'make it black and white', 'bright and airy': 'make it bright and airy' };
    const NAMES = Object.keys(ASKED);
    const FORMS = [(name: string) => `the ${name}`, (name: string) => name.includes(' and ') ? `the ${name}` : name, (name: string) => `the ${name} look`, (name: string) => `the ${name} edit`];
    const JOINS = [(items: string[]) => items.join(' and '), (items: string[]) => items.join(', '), (items: string[]) => `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`,
      (items: string[]) => items.join(', also please '), (items: string[]) => items.join(', please, and ')];
    const draft = (ask: Ask) => {
      const graph = ask.view().currentDraft?.graph;
      return graph && { operations: graph.operations.map(({ instanceId: _id, scope, ...operation }) => ({ ...operation, scope: scope.kind })),
        regions: graph.regions.length, order: graph.operationOrder };
    };
    const notDone = (ask: Ask) => ask.view().brief!.clauses.filter(clause => clause.support !== 'executable' && clause.wording.startsWith('undo '))
      .map(clause => clause.wording).sort();

    // Of the 1540 pairs and triples, a spread that meets every name, form and join, with and without an absent effect.
    const lists = NAMES.flatMap((a, i) => NAMES.slice(i + 1).flatMap((b, j) => [[b, a], ...NAMES.slice(i + j + 2).map(c => [b, c, a])]))
      .flatMap((names, at) => at % 47 === 0 ? [{ names, at: at / 47 }] : []);
    it.each([['plain', drawnPhoto], ['light', lightPhoto], ['pale-backdrop', productPhoto]] as const)('on a %s photo', async (_name, photo) => {
      for (const { names, at } of lists) {
        const items = names.map((name, place) => FORMS[(at + (at % 3 === 0 ? place : 0)) % FORMS.length]!(name));
        const asked = names.filter((_, place) => at % 4 === 0 || place !== at % names.length).map(name => ASKED[name]!);
        const setup = at % 2 === 0 ? asked : [asked.join(' and ')];
        const command = `undo ${JOINS[at % JOINS.length]!(items)}`;
        const listed = await openAsk(photo());
        for (const text of [...setup, command]) await listed.send(text);
        const got = { command, draft: draft(listed), notDone: notDone(listed) };
        const separate = await openAsk(photo());
        for (const text of setup) await separate.send(text);
        const missed: string[] = [];
        for (const item of items) {
          await separate.send(`undo ${item}`);
          if (notDone(separate).includes(`undo ${item}`)) missed.push(`undo ${item}`);
        }
        expect(got).toEqual({ command, draft: draft(separate), notDone: missed.sort() });
      }
    }, 120_000);

    it.each([
      ['undo the warmth and make it brighter', ['vignette', 'exposure'], []],
      ['undo the warmth, the contrast, and make it brighter', ['vignette', 'exposure'], ['undo the contrast']],
      ['undo the warmth, then sepia', ['vignette', 'sepia'], []],
      ['undo the warmth and add sepia', ['vignette', 'sepia'], []],
      ['undo the warmth, now sepia', ['vignette', 'sepia'], []],
      ['undo the warmth and I want sepia', ['vignette', 'sepia'], []],
      ["undo the warmth, let's sepia", ['vignette', 'sepia'], []],
      ['undo the warmth, also please brighter', ['vignette', 'exposure'], []],
      ['undo the warmth and the vignette then add sepia', ['sepia'], []],
      ['undo the warmth and the vignette but add sepia', ['sepia'], []],
      ['undo the warmth and the vignette. Add sepia', ['sepia'], []],
      ['undo the warmth, the logo and the vignette, then sepia', ['sepia'], ['undo the logo']],
      ['undo the warmth, the fade, and make it brighter', ['vignette', 'exposure'], ['undo the fade']],
      ['undo the warmth, the logo, and make it brighter', ['vignette', 'exposure'], ['undo the logo']],
      ['undo the warmth and the  vignette', [], []],
      ['undo this and the vignette', [], ['undo the vignette']],
    ])('ends at a new request: %s', async (command, kinds, skipped) => {
      const ask = await openAsk();
      await ask.send('add a vignette and make it warmer');
      await ask.send(command);
      expect(ask.view().currentDraft!.graph.operations.filter(op => !askOperationChangesNothing(op)).map(op => op.kind).sort()).toEqual([...kinds].sort());
      expect(notDone(ask)).toEqual(skipped);
    });

    it('takes the list off before it fills the background', async () => {
      const ask = await openAsk();
      await ask.send('make it warmer and brighter');
      await ask.send('undo the warmth and the brightness and make the background white');
      expect(ask.view().currentDraft!.graph.operations.map(op => op.kind)).toEqual(['color-fill']);
    });

    it('leaves a kept effect on the photo and says it was not undone', async () => {
      const ask = await openAsk();
      await ask.send('make it brighter');
      expect(await ask.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
      const kept = draft(ask);
      await ask.send('make it warmer');
      await ask.send('undo the warmth and the brightness');
      expect(draft(ask)?.operations).toEqual(kept?.operations);
      expect(notDone(ask)).toEqual(['undo the brightness']);
    });

    it.each([
      [['more brightness and more contrast', 'undo the brightness and the contrast'], 'more contrast', []],
      [['make it warmer', 'add grain', 'undo the grain look and the warmth'], 'make it warmer', []],
      [['make it warmer and brighter', 'undo that and the brightness'], 'make it warmer', ['make it warmer and brighter', 'undo that', 'undo the brightness']],
    ])('plans the same words after %j, %s, as after %j', async (words, again, separate) => {
      const planned = (ask: Ask) => ask.view().currentDraft!.graph.operations.filter(operation => !askOperationChangesNothing(operation))
        .map(({ instanceId: _id, ...operation }) => operation).sort((a, b) => a.kind.localeCompare(b.kind));
      const first = await openAsk(lightPhoto());
      for (const text of ['add a vignette', ...separate, again]) await first.send(text);
      const wanted = planned(first);
      const ask = await openAsk(lightPhoto());
      for (const text of ['add a vignette', ...words, again]) await ask.send(text);
      expect(planned(ask)).toEqual(wanted);
    });

    it('counts one limit over the whole message and says what is over it', async () => {
      const ask = await openAsk();
      await ask.send('make it warmer and brighter');
      await ask.send('undo the warmth and the brightness, then more contrast, more saturation, more vibrance, more clarity, sharpen it, add grain, sepia, add glow, add a vignette');
      expect(JSON.stringify(ask.view().reply)).toMatch(/parts were left out/u);
      const crowded = await openAsk();
      await crowded.send('make it warmer');
      await crowded.send('remove the logo, make it fly, erase the sign, add a dragon, draw a hat, paint a moon, remove the car, undo the warmth, the brightness, the contrast, the saturation, '
        + 'remove the tree, add a boat, draw a cat, paint a star, add a bird, remove the fence, draw a house');
      expect([crowded.view().refusal, draft(crowded)?.operations ?? []]).toEqual(['clause-budget', []]);
      expect(['', '  '].map(namesCreativeAssignmentChangeToUndoV1)).toEqual([false, false]);
    });

    it('counts what was written before looks merge', async () => {
      const ask = await openAsk();
      await ask.send('make it warmer, brighter, more contrast, more saturation, more clarity, add grain, sepia, add glow');
      await ask.send('undo the warmth, the brightness, the contrast, the saturation, the clarity, the grain, the sepia, the glow, then more contrast, more saturation, sharpen it');
      expect([ask.view().refusal, draft(ask)?.operations ?? []]).toEqual(['clause-budget', []]);
    });

    it.each([
      [['make it warmer', 'make it brighter', 'undo that and the warmth'], true],
      [['make it brighter', 'make it brighter', 'more contrast', 'undo that and undo the clarity'], true],
      [['make it warmer', 'undo the warmth and the logo'], true],
      [['make it warmer', 'undo the warmth and make it brighter'], false],
      [['make it brighter', 'undo that and sepia'], false],
    ])('offers no Strength on a step that only undoes: %j', async (texts, undo) => {
      const ask = await openAsk();
      for (const text of ['add a vignette', ...texts]) await ask.send(text);
      expect([ask.view().strength === null, /^Undid/u.test(JSON.parse(JSON.stringify(ask.view().reply)).text)]).toEqual([undo, undo]);
    });

    it('undoes a list for a caller that passes no draft steps', () => {
      const photo = { version: 'creative-assignment-graph-v1' as const, sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null };
      const request = { attempt: creativeAssignmentAttemptFixtureV1(), brief: { ...creativeAssignmentBriefFixtureV1(), originalText: 'make it warmer and brighter', clauses: [] }, graph: photo,
        currentDraft: null, scope: { kind: 'whole-photo' as const }, text: 'make it warmer and brighter' };
      const asked = interpretCreativeAssignmentLocallyV1(request);
      if (asked.code !== 'interpreted') throw new Error(asked.reason);
      const step = { before: photo, after: asked.graph };
      expect(interpretCreativeAssignmentLocallyV1({ ...request, attempt: { ...request.attempt, intentRevision: 2 }, brief: { ...asked.brief, intentRevision: 2 }, graph: asked.graph,
        text: 'undo the warmth and the brightness', conversation: { lastChange: { ...step, wordings: ['make it warmer', 'brighter'] }, lastStep: step, firstStep: { ...step }, baselineGraph: photo } }))
        .toMatchObject({ code: 'interpreted', graph: { operations: [] } });
    });
  });
});
