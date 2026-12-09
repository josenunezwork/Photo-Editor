import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import type { LayerResourceBridge } from '@/state/editorStore';
import { useEditorStore } from '@/state/editorStore';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { rasterizeRectangle } from '@/model/Selection';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { CREATIVE_ASSIGNMENT_COMPILER_V1 } from '@/lib/automation/agent/creativePartner/ownedGraphCompiler';
import type { CreativeAssignmentAttemptV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createCreativePartnerCandidateAdapterV1, type CreativePartnerCandidateAdapterDependenciesV1 } from './creativePartnerCandidateAdapter';
import type { DisplayedTransientFrameV1 } from './agentDisplayedTransientFrameInspection';

// The lazy Keep module (the `agent-ask-draft` chunk) fails to load, as an offline or stale deployment would.
vi.mock('./creativePartnerKeepCommits', () => { throw new Error('Failed to fetch dynamically imported module'); });
vi.mock('@/lib/automation/agent/creative/creativePartnerNativeKeep', () => { throw new Error('Failed to fetch dynamically imported module'); });

/** The adapter test harness (`creativePartnerCandidateAdapter.test.ts`), unchanged. */
async function harness(overrides: Partial<CreativePartnerCandidateAdapterDependenciesV1> = {}, options: Readonly<{ selection?: boolean; layer?: Partial<ReturnType<typeof createRasterLayer>>; layers?: Layer[]; alpha?: number; alphas?: readonly number[]; mask?: boolean }> = {}) {
  const created = createDocument({ id: 'source', name: 'Source', width: 2, height: 2,
    layers: options.layers ?? [{ ...createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 2 }), ...options.layer }], activeLayerId: 'base' });
  const sourceDocument = options.selection ? { ...created, selection: rasterizeRectangle({ x: 1, y: 0, w: 1, h: 2 }, { width: 2, height: 2, antialias: false }) } : created;
  useEditorStore.getState().setDocument(sourceDocument);
  let resourcesCurrent = true; let runtimeGeneration = 1; let lease = ''; let serial = 0;
  let live: DisplayedTransientFrameV1 | null = null;
  const waits = new Map<string, (frame: DisplayedTransientFrameV1 | null) => void>();
  const raw = { version: 1, role: 'resource-color', origin: 'webgl-lower-left', width: 2, height: 2,
    storage: 'rgba8', data: new Uint8Array([50, 60, 70, 255, 60, 70, 80, 255, 70, 80, 90, 255, 80, 90, 100, 255]) };
  if (options.alpha !== undefined) for (let index = 3; index < raw.data.length; index += 4) raw.data[index] = options.alpha;
  if (options.alphas !== undefined) for (let pixel = 0; pixel < options.alphas.length; pixel += 1) raw.data[pixel * 4 + 3] = options.alphas[pixel]!;
  let mask = options.mask ? { width: 2, height: 2, storageMutationGeneration: 1 } : null;
  // Native capture lease: one retained ticket at a time, tiles delivered in webgl-lower-left rows
  // from the same bytes the full-frame snapshot reports, so the streamed digest must agree with it.
  const captures = { opened: 0, released: 0, live: new Set<object>() };
  // R106: the engine reports the pixels it wrote, so this stand-in reports its own written count.
  const readTile = (tile: { x: number; glY: number; width: number; height: number }, target: Uint8Array | Float32Array) => {
    if (!(target instanceof Uint8Array) || target.length !== tile.width * tile.height * 4) return false;
    for (let row = 0; row < tile.height; row++) {
      const from = ((tile.glY + row) * raw.width + tile.x) * 4;
      target.set(raw.data.subarray(from, from + tile.width * 4), row * tile.width * 4);
    }
    return tile.width * tile.height;
  };
  const renderer = { resources: { getMask: () => mask }, deepColorReadbackSupported: () => false, captureLayerResourceWitness: () => ({}),
    captureCreativeNativeSnapshot: () => structuredClone(raw), captureCompositeSample: () => ({ width: 2, height: 2, data: raw.data }), layerResourceWitnessMatches: () => resourcesCurrent,
    isContextLost: () => !resourcesCurrent, layerResourceAbsent: () => true, invalidate: () => undefined,
    openCreativeNativeCapture: async () => {
      if (!resourcesCurrent) return null;
      captures.opened++; const ticket = { token: Object.freeze({}), width: raw.width, height: raw.height, storage: raw.storage, retainedBytes: raw.data.byteLength };
      captures.live.add(ticket); return ticket;
    },
    readCreativeNativeCaptureTileInto: async (ticket: object, request: { tile: { x: number; glY: number; width: number; height: number }; target: Uint8Array | Float32Array }) =>
      captures.live.has(ticket) && resourcesCurrent && readTile(request.tile, request.target),
    // MAGIC1 S2: the batched read is the same per-tile read, a tile row at a time.
    async readCreativeNativeCaptureTilesInto(ticket: object, request: { reads: readonly { tile: { x: number; glY: number; width: number; height: number }; target: Uint8Array | Float32Array }[] }) {
      const written: number[] = [];
      for (const read of request.reads) {
        const value = await (this as unknown as { readCreativeNativeCaptureTileInto: (ticket: object, request: object) => Promise<number | false> })
          .readCreativeNativeCaptureTileInto(ticket, { ...request, tile: read.tile, target: read.target });
        if (value === false) return false;
        written.push(value);
      }
      return written;
    },
    creativeNativeCaptureIsCurrent: (ticket: object) => captures.live.has(ticket) && resourcesCurrent,
    releaseCreativeNativeCapture: (ticket: object) => { if (captures.live.delete(ticket)) captures.released++; },
  } as unknown as Compositor;
  const bridge = {} as LayerResourceBridge;
  let onClear: (() => void) | undefined;
  const ports: CreativePartnerCandidateAdapterDependenciesV1 = { expectedDocument: sourceDocument, compiler: CREATIVE_ASSIGNMENT_COMPILER_V1,
    readEnvironment: () => { const s = useEditorStore.getState(); return s.document ? { document: s.document, history: s.history, renderer, bridge, documentEpoch: 1, contextGeneration: runtimeGeneration } : null; },
    ownerToken: 'owner', presentation: { visualLabel: 'Preview', announceShown: 'Shown', announceCleared: 'Cleared' },
    previewTransientDocument: vi.fn<CreativePartnerCandidateAdapterDependenciesV1['previewTransientDocument']>(request => {
      if (request.kind === 'show') { lease = `lease-${++serial}`; onClear = () => request.onCleared?.('owner-cleared'); return { code: 'shown', leaseToken: lease }; }
      if (request.leaseToken !== lease) return { code: 'stale' };
      live = null; const callback = onClear; onClear = undefined; callback?.(); return { code: 'cleared' };
    }), previewTransientResources: () => ({ code: 'installed', installedLayerIds: [] }),
    awaitDisplayedTransientFrame: (_owner, token) => new Promise(resolve => waits.set(token, resolve)),
    liveFrame: () => live, markDirty: vi.fn(), onRecovery: vi.fn(), ...overrides,
  };
  const adapter = (await createCreativePartnerCandidateAdapterV1(ports))!;
  if (!adapter) throw new Error('Source admission');
  const request = async (n: number) => {
    const attempt: CreativeAssignmentAttemptV1 = { sessionId: 'session', assignmentId: 'assignment', intentRevision: n, workEpoch: n,
      attemptId: `attempt-${n}`, source: adapter.getSource(), parentBranchId: null, origin: 'local' };
    const draft = (await createCreativeAssignmentDraftV1({ assignmentId: 'assignment', branchId: `branch-${n}`, intentRevision: n, parentBranchId: null,
      graph: { version: 'creative-assignment-graph-v1', sourceDigest: adapter.getSource().sourceDigest, operations: [
        { instanceId: 'temperature', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille: 100, tintPermille: 0 }], regions: [], protection: null } }))!;
    return { attempt, draft, controller: new AbortController() };
  };
  const present = (token = lease) => {
    const frame: DisplayedTransientFrameV1 = { lease: {}, ownerToken: 'owner', leaseToken: token, frameSequence: serial,
      documentId: sourceDocument.id, sourceRevision: sourceDocument.revision, transientRenderRevision: -serial - 1 };
    if (token === lease) live = frame;
    waits.get(token)?.(frame);
  };
  return { adapter, ports, request, waits, present, captures, raw, mutateMask: () => { if (mask) mask.storageMutationGeneration++; }, replaceMask: () => { if (mask) mask = { ...mask }; }, lease: () => lease,
    loseResources: () => { resourcesCurrent = false; }, rotateRenderer: () => { runtimeGeneration++; } };
}
afterEach(() => { useEditorStore.getState().setDocument(null); vi.restoreAllMocks(); });

describe('Creative Partner Keep when the lazy Keep module fails to load', () => {
  it('refuses with the draft, document and History untouched and leaves no claim behind', async () => {
    const h = await harness(); const { adapter, ports } = h;
    const { attempt, draft, controller } = await h.request(1);
    const pending = adapter.native.prepare(attempt, draft, controller.signal);
    await vi.waitFor(() => expect(h.waits.size).toBe(1)); h.present();
    const shown = await pending;
    if (shown.code !== 'draft-ready') throw new Error('Expected a shown draft.');
    const source = useEditorStore.getState().document;
    // Record the adapter's claim entry (a preparation keyed by its ticket token) as the review is prepared.
    const claimed: { map: WeakMap<object, unknown>; token: object }[] = [];
    const set = WeakMap.prototype.set;
    vi.spyOn(WeakMap.prototype, 'set').mockImplementation(function (this: WeakMap<object, unknown>, key: object, value: unknown) {
      if (value && typeof value === 'object' && 'compileInput' in value && 'review' in value) claimed.push({ map: this, token: key });
      return set.call(this, key, value);
    });
    const review = adapter.preparePublicationReview(attempt, draft.branchId);
    vi.mocked(WeakMap.prototype.set).mockRestore();
    if ('code' in review) throw new Error(review.reason);
    expect(claimed).toHaveLength(1);
    expect(claimed[0]!.map.has(claimed[0]!.token)).toBe(true);
    const shows = vi.mocked(ports.previewTransientDocument).mock.calls.length;

    expect(await adapter.keep(review)).toEqual({ code: 'refused', reviewId: review.reviewId, reason: 'publication-refused' });
    // Nothing was claimed into a Keep, released or written: the draft is still the displayed, current frame.
    expect(claimed[0]!.map.has(claimed[0]!.token)).toBe(false);
    expect(vi.mocked(ports.previewTransientDocument).mock.calls).toHaveLength(shows);
    expect(adapter.isFrameCurrent(shown.frame)).toBe(true);
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(vi.mocked(ports.onRecovery)).not.toHaveBeenCalled();
    // The review was consumed, as by any refused Keep; a fresh review of the same draft can be prepared.
    expect((await adapter.keep(review)).code).toBe('refused');
    expect('code' in adapter.preparePublicationReview(attempt, draft.branchId)).toBe(false);
    adapter.dispose();
  });
});
