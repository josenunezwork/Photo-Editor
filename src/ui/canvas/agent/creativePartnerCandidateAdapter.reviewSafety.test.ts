import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import type { LayerResourceBridge } from '@/state/editorStore';
import { useEditorStore } from '@/state/editorStore';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { CREATIVE_ASSIGNMENT_COMPILER_V1 } from '@/lib/automation/agent/creativePartner/ownedGraphCompiler';
import type { CreativeAssignmentAttemptV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createCreativePartnerCandidateAdapterV1, type CreativePartnerCandidateAdapterDependenciesV1 } from './creativePartnerCandidateAdapter';
import type { DisplayedTransientFrameV1 } from './agentDisplayedTransientFrameInspection';

async function harness(overrides: Partial<CreativePartnerCandidateAdapterDependenciesV1> = {}) {
  const sourceDocument = createDocument({ id: 'source', name: 'Source', width: 2, height: 2,
    layers: [createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 2 })], activeLayerId: 'base' });
  useEditorStore.getState().setDocument(sourceDocument);
  let resourcesCurrent = true; let runtimeGeneration = 1; let lease = ''; let serial = 0;
  let live: DisplayedTransientFrameV1 | null = null;
  const waits = new Map<string, (frame: DisplayedTransientFrameV1 | null) => void>();
  const raw = { version: 1, role: 'resource-color', origin: 'webgl-lower-left', width: 2, height: 2,
    storage: 'rgba8', data: new Uint8Array([50, 60, 70, 255, 60, 70, 80, 255, 70, 80, 90, 255, 80, 90, 100, 255]) };
  // Native capture lease: one retained ticket at a time, tiles delivered in webgl-lower-left rows
  // from the same bytes the full-frame snapshot reports, so the streamed digest must agree with it.
  const captures = { opened: 0, released: 0, failRead: false, live: new Set<object>() };
  // R106: the engine reports the pixels it wrote, so this stand-in reports its own written count.
  const readTile = (tile: { x: number; glY: number; width: number; height: number }, target: Uint8Array | Float32Array) => {
    if (!(target instanceof Uint8Array) || target.length !== tile.width * tile.height * 4) return false;
    for (let row = 0; row < tile.height; row++) {
      const from = ((tile.glY + row) * raw.width + tile.x) * 4;
      target.set(raw.data.subarray(from, from + tile.width * 4), row * tile.width * 4);
    }
    return tile.width * tile.height;
  };
  const renderer = { deepColorReadbackSupported: () => false, captureLayerResourceWitness: () => ({}),
    captureCreativeNativeSnapshot: () => structuredClone(raw), captureCompositeSample: () => ({ width: 2, height: 2, data: raw.data }), layerResourceWitnessMatches: () => resourcesCurrent,
    isContextLost: () => !resourcesCurrent, layerResourceAbsent: () => true, invalidate: () => undefined,
    openCreativeNativeCapture: async () => {
      if (!resourcesCurrent) return null;
      captures.opened++; const ticket = { token: Object.freeze({}), width: raw.width, height: raw.height, storage: raw.storage, retainedBytes: raw.data.byteLength };
      captures.live.add(ticket); return ticket;
    },
    readCreativeNativeCaptureTileInto: async (ticket: object, request: { tile: { x: number; glY: number; width: number; height: number }; target: Uint8Array | Float32Array }) =>
      captures.live.has(ticket) && resourcesCurrent && !captures.failRead && readTile(request.tile, request.target),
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
  return { adapter, ports, request, waits, present, captures, raw, lease: () => lease,
    loseResources: () => { resourcesCurrent = false; }, rotateRenderer: () => { runtimeGeneration++; } };
}
afterEach(() => useEditorStore.getState().setDocument(null));

describe('candidate publication safety', () => {
  it('shows a local draft but refuses Keep when the kept-result read fails, leaving history intact', async () => {
    const h = await harness(); const r = await h.request(1);
    const before = useEditorStore.getState().document; const source = h.adapter.getSource();
    h.captures.failRead = true;
    const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await vi.waitFor(() => expect(h.waits.size).toBe(1)); h.present();
    expect(await pending).toMatchObject({ code: 'draft-ready' });
    const review = h.adapter.preparePublicationReview(r.attempt, r.draft.branchId); if ('code' in review) throw new Error(review.reason);
    expect(await h.adapter.keep(review)).toMatchObject({ code: 'refused' });
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(h.adapter.getSource()).toBe(source);
    expect(h.captures.released).toBe(h.captures.opened); expect(h.captures.live.size).toBe(0);
    h.adapter.dispose();
  });

  it('revokes a reviewed candidate when its bound context changes and never invokes publication', async () => {
    let current = true; const publish = vi.fn((action: () => unknown) => action());
    const h = await harness({ capturePublicationContext: () => ({ manifestDigest: 'd'.repeat(64), isCurrent: () => current, withPublication: publish }) });
    const r = await h.request(1); const before = useEditorStore.getState().document;
    const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await vi.waitFor(() => expect(h.waits.size).toBe(1)); h.present();
    const ready = await pending; if (ready.code !== 'draft-ready') throw new Error(ready.reason);
    expect(ready.evidence[0]).toMatchObject({ status: 'proven', binding: { contextManifestDigest: 'd'.repeat(64), frameId: ready.frame.frameId } });
    const review = h.adapter.preparePublicationReview(r.attempt, r.draft.branchId); if ('code' in review) throw new Error(review.reason);
    current = false;
    expect((await h.adapter.keep(review)).code).toBe('refused');
    expect(publish).not.toHaveBeenCalled(); expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0); expect(h.adapter.isFrameCurrent(ready.frame)).toBe(false);
    h.adapter.dispose();
  });

  it('aborts a Keep held in context validation before the native publication action', async () => {
    let resume!: () => void; let entered!: () => void;
    const waiting = new Promise<void>(resolve => { entered = resolve; });
    const continuation = new Promise<void>(resolve => { resume = resolve; });
    const actionResult = vi.fn();
    const h = await harness({ capturePublicationContext: () => ({ manifestDigest: 'd'.repeat(64), isCurrent: () => true,
      async withPublication(action) { entered(); await continuation; actionResult(action()); } }) });
    const r = await h.request(1); const before = useEditorStore.getState();
    const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await vi.waitFor(() => expect(h.waits.size).toBe(1)); h.present();
    const ready = await pending; if (ready.code !== 'draft-ready') throw new Error(ready.reason);
    const review = h.adapter.preparePublicationReview(r.attempt, r.draft.branchId); if ('code' in review) throw new Error(review.reason);
    const stop = new AbortController(); const keeping = h.adapter.keep(review, stop.signal);
    await waiting; stop.abort(); resume();
    expect(await keeping).toMatchObject({ code: 'refused', reason: 'cancelled' });
    expect(actionResult).toHaveBeenCalledOnce(); expect(actionResult).toHaveBeenCalledWith(undefined);
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(h.adapter.isFrameCurrent(ready.frame)).toBe(false);
    expect(h.captures.opened).toBe(h.captures.released); expect(h.captures.live.size).toBe(0);
    expect(h.ports.previewTransientDocument).toHaveBeenCalledWith(expect.objectContaining({ kind: 'clear' }));
    expect(h.adapter.readOnlyKeptGraph()).toBeNull(); h.adapter.dispose();
  });

  it('publishes the proven candidate as one undoable history command and invalidates its kept identity after undo', async () => {
    const h = await harness(); const r = await h.request(1); const before = useEditorStore.getState().document!;
    const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await vi.waitFor(() => expect(h.waits.size).toBe(1)); h.present();
    const ready = await pending; if (ready.code !== 'draft-ready') throw new Error(ready.reason);
    expect(ready.evidence).toHaveLength(1);
    expect(ready.evidence[0]).toMatchObject({ channel: 'mechanical', kind: 'native-operations', status: 'proven', binding: { graphDigest: r.draft.graphDigest, frameId: ready.frame.frameId } });
    const review = h.adapter.preparePublicationReview(r.attempt, r.draft.branchId); if ('code' in review) throw new Error(review.reason);
    expect((await h.adapter.keep(review)).code).toBe('committed');
    const after = useEditorStore.getState().document!; const kept = h.adapter.readOnlyKeptGraph();
    expect(after.revision).toBe(before.revision + 1); expect(after.layers[0]!.effects).toEqual(before.layers[0]!.effects);
    expect(after.layers).toHaveLength(before.layers.length + 1); expect(after.layers.at(-1)!.effects).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1); expect(kept?.isCurrent()).toBe(true);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toEqual(before.layers);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
    expect(kept?.isCurrent()).toBe(false); expect(h.adapter.readOnlyKeptGraph()).toBeNull();
    expect((await h.adapter.keep(review)).code).toBe('refused');
    h.adapter.dispose();
  });
});
