import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { readFloorShadow } from '@/lib/selection/floorShadowMap';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { resetAskAreaState, setAskMarkedArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import type { DisplayedTransientFrameV1 } from '@/ui/canvas/agent/agentDisplayedTransientFrameInspection';
import { waitForState } from '@/test/waitForState';
import { createCreativePartnerCanvasSessionV1 } from './creativePartnerCanvasHost';

const subjectCutout = vi.hoisted(() => ({ compute: vi.fn() }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({ computeSubjectCutout: subjectCutout.compute }));

const SIZE = 384;
const disposals: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposals.splice(0)) dispose();
  resetAskAreaState(); useEditorStore.getState().setDocument(null); vi.clearAllMocks();
});

/** A clay block on a cream sweep, in its own shadow or without one. */
function photo(shaded: boolean): { rgba: Uint8Array; alpha: Uint8Array } {
  const rgba = new Uint8Array(SIZE * SIZE * 4), alpha = new Uint8Array(SIZE * SIZE);
  let seed = 7;
  for (let i = 0; i < alpha.length; i += 1) {
    const x = i % SIZE, y = Math.floor(i / SIZE), on = x >= 130 && x < 230 && y >= 90 && y < 270;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const light = shaded ? 1 - 0.3 * Math.exp(-(((x - 205) / 85) ** 2 + ((y - 276) / 20) ** 2)) : 1, grain = (seed / 4294967296 - 0.5) * 3;
    rgba.set([...(on ? [168, 92, 64] : [228, 220, 207].map(value => value * light)).map(value => Math.round(value + grain)), 255], i * 4);
    alpha[i] = on ? 255 : 0;
  }
  return { rgba, alpha };
}

/** A real Ask session on that photo, down to the document it shows. */
async function ask(shaded: boolean) {
  const { rgba, alpha } = photo(shaded), stored = new Uint8Array(rgba.length), row = SIZE * 4;
  for (let y = 0; y < SIZE; y += 1) stored.set(rgba.subarray((SIZE - 1 - y) * row, (SIZE - y) * row), y * row);
  subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background', faceGrid: null });
  const document = createDocument({ id: 'photo', name: 'Photo', width: SIZE, height: SIZE, layers: [createRasterLayer({ id: 'base', name: 'Background', width: SIZE, height: SIZE })], activeLayerId: 'base' });
  useEditorStore.getState().setDocument(document);
  interface Read { tile: { x: number; glY: number; width: number; height: number }; target: Uint8Array }
  const readTile = ({ tile, target }: Read): number => {
    for (let y = 0; y < tile.height; y += 1) { const from = ((tile.glY + y) * SIZE + tile.x) * 4; target.set(stored.subarray(from, from + tile.width * 4), y * tile.width * 4); }
    return tile.width * tile.height;
  };
  const renderer = {
    caps: { maxTextureSize: 16_384 }, resources: { getMask: () => null, isLayerResourcePaged: () => false }, deepColorReadbackSupported: () => false,
    captureLayerResourceWitness: () => ({}), layerResourceWitnessMatches: () => true, layerResourceAbsent: () => true, isContextLost: () => false, invalidate: () => undefined,
    captureCompositeSample: () => ({ width: SIZE, height: SIZE, data: rgba }),
    openCreativeNativeCapture: async () => ({ token: {}, width: SIZE, height: SIZE, storage: 'rgba8', retainedBytes: stored.length }),
    readCreativeNativeCaptureTileInto: async (_: object, read: Read) => readTile(read),
    readCreativeNativeCaptureTilesInto: async (_: object, { reads }: { reads: readonly Read[] }) => reads.map(readTile),
    creativeNativeCaptureIsCurrent: () => true, releaseCreativeNativeCapture: () => undefined,
  } as unknown as Compositor;
  const bridge = {} as LayerResourceBridge;
  let shown: Document | null = null, live: DisplayedTransientFrameV1 | null = null, serial = 0, onClear: (() => void) | undefined;
  const session = createCreativePartnerCanvasSessionV1({
    deferPreparation: true,
    readEnvironment: () => { const { document: current, history } = useEditorStore.getState(); return current ? { document: current, history, renderer, bridge, documentEpoch: 1, contextGeneration: 1 } : null; },
    previewTransientDocument: request => {
      if (request.kind === 'show') {
        const leaseToken = `lease-${++serial}`;
        shown = request.previewDocument; onClear = () => request.onCleared?.('owner-cleared');
        live = { lease: {}, ownerToken: request.ownerToken, leaseToken, frameSequence: serial, documentId: document.id, sourceRevision: document.revision, transientRenderRevision: -serial - 1 };
        return { code: 'shown', leaseToken };
      }
      if (request.leaseToken !== live?.leaseToken) return { code: 'stale' };
      live = null; const clear = onClear; onClear = undefined; clear?.();
      return { code: 'cleared' };
    },
    previewTransientResources: request => 'resources' in request ? { code: 'installed', installedLayerIds: request.resources.map(item => item.layerId) } : { code: 'released' },
    awaitDisplayedTransientFrame: async (_, token) => live?.leaseToken === token ? live : null,
    liveFrame: () => live, markDirty: () => undefined, requestRegion: async () => null, previewRegion: () => undefined, subscribeRuntimeInvalidation: () => () => undefined,
  });
  disposals.push(() => session.dispose());
  expect(await session.admitSource(document)).toEqual({ code: 'admitted' });
  return { document, async fills(text: string): Promise<AdjustmentNode[]> {
    shown = null;
    expect(session.client.dispatch({ type: 'submit', text, context: session.client.getView().inputContext }).code).toBe('accepted');
    await waitForState(() => { expect(shown).not.toBeNull(); expect(session.client.getView().publicationReview).not.toBeNull(); }, { timeout: 10_000 });
    return shown!.layers.flatMap(layer => layer.effects).filter(effect => effect.type === 'color-fill');
  } };
}

describe('the floor shadow of a background Ask replaces', () => {
  it('reaches the fill, and stays with it through another colour and another step', async () => {
    const { fills } = await ask(true), [blue] = await fills('make the background light blue'), map = readFloorShadow(blue!.params)!;
    expect(Math.max(...map.strength)).toBeGreaterThan(0.2 * 255);
    for (const text of ['make the background light pink', 'make the product a little brighter']) {
      const drawn = await fills(text);
      expect(drawn).toHaveLength(1);
      expect(readFloorShadow(drawn[0]!.params)).toEqual(map);
    }
  }, 30_000);

  it('is not claimed for a photo without one, nor for an area the person brushed', async () => {
    const plain = await ask(false), [fill] = await plain.fills('make the background light blue');
    expect(fill!.params.subjectSafeMask).toBe(true);
    expect(fill!.params).not.toHaveProperty('floorShadow');
    const brushed = await ask(true), { id: documentId, revision } = brushed.document;
    setAskMarkedArea({ documentId, revision, width: SIZE, height: SIZE }, Float32Array.from({ length: SIZE * SIZE }, (_, i) => i % SIZE >= 120 && i % SIZE < 240 && i >= 80 * SIZE && i < 300 * SIZE ? 1 : 0));
    const [area] = await brushed.fills('make the background light blue');
    expect(area!.params).not.toHaveProperty('floorShadow');
  }, 30_000);
});
