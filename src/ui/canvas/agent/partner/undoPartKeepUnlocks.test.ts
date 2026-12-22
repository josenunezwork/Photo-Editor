import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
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
      await waitForState(() => { expect(view()).not.toBe(before); expect(['idle', 'awaiting-choice']).toContain(view().execution); });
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
});
