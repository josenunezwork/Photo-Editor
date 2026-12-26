import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import type { LayerResourceBridge } from '@/state/editorStore';
import { useEditorStore } from '@/state/editorStore';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { rasterizeRectangle } from '@/model/Selection';
import { parseCreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { CREATIVE_ASSIGNMENT_COMPILER_V1 } from '@/lib/automation/agent/creativePartner/ownedGraphCompiler';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createCreativePartnerCandidateAdapterV1, type CreativePartnerCandidateAdapterDependenciesV1 } from './creativePartnerCandidateAdapter';
import { askPreparationWorkerClient } from './partner/askPreparationWorkerClient';
import type { DisplayedTransientFrameV1 } from './agentDisplayedTransientFrameInspection';
import { sha256Bytes } from '@/lib/automation/core';
import { waitForState } from '@/test/waitForState';
import { createCreativeAssignmentCoordinatorV1 } from '@/automationRuntime/creativePartner/assignmentCoordinator';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { resolveAdjustmentArea } from '@/model/adjustmentAreaRecords';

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
      documentId: sourceDocument.id, sourceRevision: useEditorStore.getState().document!.revision, transientRenderRevision: -serial - 1 };
    if (token === lease) live = frame;
    waits.get(token)?.(frame);
  };
  return { adapter, ports, request, waits, present, captures, raw, mutateMask: () => { if (mask) mask.storageMutationGeneration++; }, replaceMask: () => { if (mask) mask = { ...mask }; }, lease: () => lease,
    loseResources: () => { resourcesCurrent = false; }, rotateRenderer: () => { runtimeGeneration++; } };
}
afterEach(() => useEditorStore.getState().setDocument(null));

describe('Creative Partner private native candidate correlation', () => {
  it.each(['local', 'model'] as const)('retains %s spatial units through local steering and freezes them for each candidate', async origin => {
    const h = await harness();
    const show = async (n: number, route: 'local' | 'model', value: number) => {
      const r = await h.request(n);
      const draft = (await createCreativeAssignmentDraftV1({ assignmentId: r.draft.assignmentId, branchId: r.draft.branchId,
        parentBranchId: r.draft.parentBranchId, intentRevision: r.draft.intentRevision, graph: { ...r.draft.graph, operations: [
        { instanceId: 'blur', kind: 'gaussian-blur', stdDevMilliPixels: value, scope: { kind: 'whole-photo' } },
      ] } }))!;
      const attempt = { ...r.attempt, origin: route };
      const pending = h.adapter.native.prepare(attempt, draft, r.controller.signal);
      await waitForState(() => expect(h.waits.size).toBe(n)); h.present();
      expect((await pending).code).toBe('draft-ready');
      const shown = vi.mocked(h.ports.previewTransientDocument).mock.calls.map(([request]) => request)
        .filter(request => request.kind === 'show').at(-1)!;
      if (shown.kind !== 'show') throw new Error('show');
      return shown.previewDocument.layers[0]!.effects[0]!.params.stdDevX;
    };
    const factor = origin === 'local' ? 2 / 1500 : 1;
    expect(await show(1, origin, 2000)).toBeCloseTo(2 * factor);
    expect(await show(2, 'local', 4000)).toBeCloseTo(4 * factor);
    expect(await show(3, 'model', 6000)).toBeCloseTo(6);
    h.adapter.dispose();
  });

  it('adopts only a current local subject mask with both edited and protected pixels', async () => {
    const h = await harness(); const r = await h.request(1);
    const input = { attempt: r.attempt, target: 'background' as const, alpha8: new Uint8Array([0, 64, 192, 255]) };
    const accepted = await h.adapter.adoptLocalSubjectBackground(input, r.controller.signal);
    expect(accepted).toMatchObject({ code: 'accepted', region: { source: r.attempt.source, provenance: 'local-match' } });
    expect(await h.adapter.adoptLocalSubjectBackground({ ...input, attempt: { ...r.attempt, origin: 'model' } }, r.controller.signal)).toMatchObject({ code: 'refused' });
    expect(await h.adapter.adoptLocalSubjectBackground({ ...input, alpha8: new Uint8Array(4) }, r.controller.signal)).toMatchObject({ code: 'refused' });
    expect(await h.adapter.adoptLocalSubjectBackground({ ...input, attempt: { ...r.attempt, source: { ...r.attempt.source, revision: 99 } } }, r.controller.signal)).toMatchObject({ code: 'refused' });
    h.adapter.dispose();
  });
  it('retains both local regions for compilation and denies the same graph to model attempts', async () => {
    const h = await harness(); const r = await h.request(1);
    const first = await h.adapter.adoptLocalSubjectBackground({ attempt: r.attempt, target: 'subject', alpha8: new Uint8Array([255, 192, 64, 0]) }, r.controller.signal);
    const second = await h.adapter.adoptLocalSubjectBackground({ attempt: r.attempt, target: 'background', alpha8: new Uint8Array([0, 63, 191, 255]) }, r.controller.signal);
    if (first.code !== 'accepted' || second.code !== 'accepted') throw new Error('Region admission');
    expect(h.adapter.getSubjectBackgroundCapability()).toBe(second.capability);
    expect(parseCreativeAssignmentRegionV1(first.region)).not.toBeNull();
    expect(parseCreativeAssignmentRegionV1(second.region)).not.toBeNull();
    const draft = (await createCreativeAssignmentDraftV1({ assignmentId: r.attempt.assignmentId, branchId: 'regional', intentRevision: r.attempt.intentRevision,
      parentBranchId: null, graph: { version: 'creative-assignment-graph-v1', sourceDigest: r.attempt.source.sourceDigest,
        regions: [first.region, second.region], protection: null, operations: [first.region, second.region].map((region, index) => ({
          kind: 'gaussian-blur' as const, stdDevMilliPixels: 2000, instanceId: `blur-${index}`, scope: { kind: 'region' as const, regionId: region.regionId } })) } }))!;
    expect(draft).not.toBeNull();
    expect(await h.adapter.admitDraftGraph({ attempt: r.attempt, draft }, r.controller.signal)).toEqual({ code: 'admitted', capability: 'admitted', protection: 'compatible' });
    expect(await h.adapter.admitDraftGraph({ attempt: { ...r.attempt, origin: 'model' }, draft }, r.controller.signal)).toMatchObject({ code: 'refused' });
    h.adapter.dispose();
  });
  it('combines the requested side with the original mask before admitting a narrower area', async () => {
    const h = await harness(); const r = await h.request(1);
    try {
      const signal = r.controller.signal;
      const prior = await h.adapter.adoptLocalSubjectBackground({
        attempt: r.attempt, target: 'background', alpha8: new Uint8Array([0, 80, 170, 255]),
      }, signal);
      if (prior.code !== 'accepted') throw new Error('Region admission');
      const narrowed = await h.adapter.adoptLocalSubjectBackground({
        attempt: r.attempt, target: 'left', within: prior.region, alpha8: new Uint8Array([255, 10, 210, 0]),
      }, signal);
      expect(narrowed).toMatchObject({ code: 'accepted', region: {
        maskDigest: reviewedSelectionAlpha8DigestV1(2, 2, new Uint8Array([0, 10, 170, 0])),
      } });
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    } finally { h.adapter.dispose(); }
  });
  it('admits source-bound local look masks above a layered composite while refusing model authority', async () => {
    const h = await harness({}, { layer: { blendMode: 'screen' } }); const r = await h.request(1);
    const input = { attempt: r.attempt, target: 'subject' as const, alpha8: new Uint8Array([0, 64, 192, 255]) };
    expect(await h.adapter.adoptLocalSubjectBackground({ ...input, attempt: { ...r.attempt, origin: 'model' } }, r.controller.signal)).toMatchObject({ code: 'refused' });
    const accepted = await h.adapter.adoptLocalSubjectBackground(input, r.controller.signal);
    if (accepted.code !== 'accepted') throw new Error('Local mask admission');
    const draft = (await createCreativeAssignmentDraftV1({ assignmentId: r.attempt.assignmentId, branchId: 'layered-look', intentRevision: 1,
      parentBranchId: null, graph: { ...r.draft.graph, regions: [accepted.region], operations: [{ kind: 'curves', instanceId: 'curve',
        blackPermille: 24, toePermille: -96, midPermille: -34, shoulderPermille: 28, whitePermille: -72,
        scope: { kind: 'region', regionId: accepted.region.regionId } }] } }))!;
    expect(await h.adapter.admitDraftGraph({ attempt: r.attempt, draft }, r.controller.signal)).toMatchObject({ code: 'admitted' });
    expect(await h.adapter.admitDraftGraph({ attempt: { ...r.attempt, origin: 'model' }, draft }, r.controller.signal)).toMatchObject({ code: 'refused' });
    h.adapter.dispose();
  });
  it('requires every composite alpha sample to be opaque for S4', async () => {
    for (const alpha of [0, 254]) await expect(harness({}, { layer: { blendMode: 'screen' }, alpha })).rejects.toThrow('Source admission');
    const h = await harness({}, { layer: { blendMode: 'screen' }, alpha: 255 });
    expect(h.adapter.getSource().sourceTier).toBe('S4'); h.adapter.dispose();
  });
  it.each(['mutateMask', 'replaceMask'] as const)('revokes S4 when a non-raster baseline mask changes via %s', async change => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 2 });
    const group = { ...createGroupLayer({ id: 'group', name: 'Group', width: 2, height: 2 }), hasMask: true };
    const h = await harness({}, { layers: [base, group], mask: true });
    expect(h.adapter.sourceIsCurrent()).toBe(true);
    h[change](); expect(h.adapter.sourceIsCurrent()).toBe(false); h.adapter.dispose();
  });
  it('admits local S4 work but refuses model work at both draft entry points', async () => {
    const h = await harness({}, { layer: { blendMode: 'screen' } });
    const r = await h.request(1);
    expect(h.adapter.getSource().sourceTier).toBe('S4');
    expect(await h.adapter.admitDraftGraph(r, r.controller.signal)).toMatchObject({ code: 'admitted' });
    expect(await h.adapter.captureProviderImage({ attempt: r.attempt, role: 'original' }, r.controller.signal)).toEqual({ code: 'refused', reason: 'unsupported' });
    const model = { ...r.attempt, origin: 'model' as const };
    expect(await h.adapter.admitDraftGraph({ attempt: model, draft: r.draft }, r.controller.signal)).toEqual({ code: 'refused', reason: 'unsupported' });
    expect(await h.adapter.native.prepare(model, r.draft, r.controller.signal)).toEqual({ code: 'refused', reason: 'unsupported' });
    expect(h.waits.size).toBe(0);
    const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present();
    expect((await pending).code).toBe('draft-ready');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    h.adapter.dispose();
  });
  // A kept removal leaves its layer above the photo, so a second "Remove object" always found a layered one and was refused.
  it('removes the thing in a marked area on a layered photo, and searches only a plain one for a mark', async () => {
    const h = await harness({}, { layer: { blendMode: 'screen' } });
    const { attempt, draft, controller: { signal } } = await h.request(1);
    Object.assign(h.ports.readEnvironment()!.renderer, {
      readCompositePixelsSrgbAsync: async () => ({ width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(255) }) });
    const found = vi.spyOn(askPreparationWorkerClient, 'prepareMarkRemoval')
      .mockResolvedValue({ x: 0, y: 0, width: 1, height: 1, rgba: Uint8Array.of(1, 2, 3, 255), core: Uint8Array.of(1) });
    const mark = { target: 'mark', corner: null, cornerOnly: false, red: false, supported: true } as const;
    expect(await h.adapter.prepareMarkRemoval!(attempt, mark, signal)).toBe('unavailable');
    expect(await h.adapter.prepareMarkRemoval!(attempt, mark, signal, new Uint8Array(32 * 32).fill(255))).toBe('ready');
    const removal = (await createCreativeAssignmentDraftV1({ assignmentId: draft.assignmentId, branchId: draft.branchId, parentBranchId: null,
      intentRevision: 1, graph: { ...draft.graph, operations: [
        { kind: 'mark-removal', retouchPermille: 800, instanceId: 'owned-1-0', scope: { kind: 'whole-photo' } }] } }))!;
    expect(await h.adapter.admitDraftGraph({ attempt, draft: removal }, signal)).toMatchObject({ code: 'admitted' });
    found.mockRestore(); h.adapter.dispose();
  });

  it('captures an exact retained frame for a bounded successor request without transferring Keep authority', async () => {
    const h = await harness(); const r = await h.request(1); const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present(); const result = await pending;
    if (result.code !== 'draft-ready') throw new Error(result.reason);
    const successor = { ...r.attempt, attemptId: 'successor', parentBranchId: r.draft.branchId, intentRevision: 2, workEpoch: 2 };
    const capture = await h.adapter.captureProviderImage({ attempt: successor, role: 'derived', frame: result.frame }, new AbortController().signal);
    expect(capture.code).toBe('captured'); if (capture.code !== 'captured') throw new Error(capture.reason);
    expect(capture.part.branchId).toBe(r.draft.branchId); expect(capture.part.frameId).toBe(result.frame.frameId); expect(capture.isCurrent()).toBe(true);
    expect(h.adapter.preparePublicationReview(successor, r.draft.branchId)).toMatchObject({ code: 'refused' });
    for (const attempt of [{ ...successor, parentBranchId: 'foreign' }, { ...successor, sessionId: 'foreign' }, { ...successor, workEpoch: 0 }]) {
      expect((await h.adapter.captureProviderImage({ attempt, role: 'derived', frame: result.frame }, new AbortController().signal)).code).toBe('refused');
    }
    h.adapter.dismissPreview(); expect(capture.isCurrent()).toBe(false); h.adapter.dispose();
  });

  it('waits for display, rejects cloned frame/review and consumes exact Keep once', async () => {
    const h = await harness(); const r = await h.request(1);
    const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1));
    expect(h.adapter.preparePublicationReview(r.attempt, r.draft.branchId)).toEqual({ code: 'refused', reason: 'stale-frame' });
    h.present(); const result = await pending; expect(result.code).toBe('draft-ready');
    if (result.code !== 'draft-ready') throw new Error(result.reason);
    expect(h.adapter.isFrameCurrent(result.frame)).toBe(true); expect(h.adapter.isFrameCurrent({ ...result.frame })).toBe(false);
    const review = h.adapter.preparePublicationReview(r.attempt, r.draft.branchId); if ('code' in review) throw new Error(review.reason);
    expect((await h.adapter.keep({ ...review })).code).toBe('refused');
    const kept = await h.adapter.keep(review);
    if (kept.code !== 'committed') throw new Error('Expected a committed Keep.');
    expect(kept.historyCommand).toBe(useEditorStore.getState().history.undoStack.at(-1));
    expect((await h.adapter.keep(review)).code).toBe('refused'); expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    h.adapter.dispose();
  });
  it('late A cannot overwrite B or acquire a new Keep review', async () => {
    const h = await harness(); const a = await h.request(1); const b = await h.request(2);
    const first = h.adapter.native.prepare(a.attempt, a.draft, a.controller.signal); await waitForState(() => expect(h.waits.size).toBe(1)); const old = h.lease();
    const second = h.adapter.native.prepare(b.attempt, b.draft, b.controller.signal); await waitForState(() => expect(h.waits.size).toBe(2));
    h.present(); const latest = await second; expect(latest.code).toBe('draft-ready');
    h.present(old); expect((await first).code).toBe('refused');
    if (latest.code !== 'draft-ready') throw new Error(latest.reason);
    expect(h.adapter.isFrameCurrent(latest.frame)).toBe(true);
    expect(h.adapter.preparePublicationReview(a.attempt, a.draft.branchId)).toEqual({ code: 'refused', reason: 'stale-frame' });
    h.adapter.dispose();
  });
  it('can recheck a local parent after the replacement fails to reach the canvas', async () => {
    const h = await harness();
    const a = await h.request(1);
    const first = h.adapter.native.prepare(a.attempt, a.draft, a.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1));
    h.present();
    const shown = await first;
    if (shown.code !== 'draft-ready') throw new Error(shown.reason);
    const oldReview = h.adapter.preparePublicationReview(a.attempt, a.draft.branchId);
    if ('code' in oldReview) throw new Error(oldReview.reason);

    const b = await h.request(2);
    const attempt = { ...b.attempt, parentBranchId: a.draft.branchId };
    const draft = (await createCreativeAssignmentDraftV1({
      assignmentId: b.draft.assignmentId, branchId: b.draft.branchId, intentRevision: b.draft.intentRevision,
      graph: b.draft.graph, parentBranchId: a.draft.branchId,
    }))!;
    const replacement = h.adapter.native.prepare(attempt, draft, b.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(2));
    h.waits.get(h.lease())?.(null);
    expect(await replacement).toEqual({ code: 'refused', reason: 'stale-frame' });
    expect(await h.adapter.keep(oldReview)).toMatchObject({ code: 'refused' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    const restoring = h.adapter.native.show(a.attempt, a.draft.branchId, b.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(3));
    h.present();
    const restored = await restoring;
    expect(restored).toMatchObject({ code: 'draft-ready', draft: { branchId: a.draft.branchId, graphDigest: shown.draft.graphDigest } });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    const review = h.adapter.preparePublicationReview(a.attempt, a.draft.branchId);
    if ('code' in review) throw new Error(review.reason);
    expect(review.finalFrameId).not.toBe(oldReview.finalFrameId);
    expect(await h.adapter.keep(review)).toMatchObject({ code: 'committed', branchId: a.draft.branchId });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    h.adapter.dispose();
  });
  it('keeps the last checked draft when a replacement fails graph admission', async () => {
    const h = await harness(); const a = await h.request(1); const pending = h.adapter.native.prepare(a.attempt, a.draft, a.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present(); const result = await pending;
    if (result.code !== 'draft-ready') throw new Error(result.reason);
    const b = await h.request(2);
    expect((await h.adapter.native.prepare(b.attempt, { ...b.draft, graphDigest: 'f'.repeat(64) }, b.controller.signal)).code).toBe('refused');
    expect(h.adapter.isFrameCurrent(result.frame)).toBe(true);
    expect(h.adapter.preparePublicationReview(a.attempt, a.draft.branchId)).not.toHaveProperty('code'); h.adapter.dispose();
  });
  it('stops a pending display and ignores its late completion', async () => {
    const h = await harness(); const r = await h.request(1); const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); const lease = h.lease(); r.controller.abort(); h.present(lease);
    expect((await pending).code).toBe('refused'); expect(h.adapter.native.isCurrent(r.attempt)).toBe(false);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0); h.adapter.dispose();
  });
  it('copies proposed graph data before hashing yields', async () => {
    const h = await harness(); const r = await h.request(1); const alias: CreativeAssignmentDraftV1 = structuredClone(r.draft);
    const pending = h.adapter.native.prepare(r.attempt, alias, r.controller.signal);
    (alias.graph.operations[0] as { temperaturePermille: number }).temperaturePermille = 900;
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present(); const result = await pending;
    expect(result.code).toBe('draft-ready');
    if (result.code !== 'draft-ready') throw new Error(result.reason);
    expect(result.draft.graph.operations[0]).toMatchObject({ temperaturePermille: 100 }); h.adapter.dispose();
  });
  it.each(['resources', 'renderer', 'document'] as const)('withholds Keep after changed %s', async kind => {
    const h = await harness(); const r = await h.request(1); const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present(); await pending;
    const review = h.adapter.preparePublicationReview(r.attempt, r.draft.branchId); if ('code' in review) throw new Error(review.reason);
    if (kind === 'resources') h.loseResources(); else if (kind === 'renderer') h.rotateRenderer();
    else useEditorStore.getState().setDocument(structuredClone(useEditorStore.getState().document!));
    expect((await h.adapter.keep(review)).code).toBe('refused'); expect(useEditorStore.getState().history.undoStack).toHaveLength(0); h.adapter.dispose();
  });
  it('dismisses display without native Undo and rebuilds a current retained frame', async () => {
    const h = await harness(); const r = await h.request(1); const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present(); const original = await pending;
    expect(h.adapter.native.dismissPreview()).toBe(true); expect(h.adapter.native.isCurrent(r.attempt)).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    const restored = h.adapter.native.show(r.attempt, r.draft.branchId, r.controller.signal); await waitForState(() => expect(h.waits.size).toBe(2)); h.present();
    const next = await restored; expect(next.code).toBe('draft-ready');
    if (next.code === 'draft-ready' && original.code === 'draft-ready') expect(next.frame.frameId).not.toBe(original.frame.frameId);
    h.adapter.dispose();
  });
  it('retains three branches under one attempt and requires the selected fresh frame for Keep', async () => {
    const h = await harness(); const r = await h.request(1);
    const drafts = await Promise.all(['favorite', 'probe-a', 'probe-b', 'overflow'].map(branchId => createCreativeAssignmentDraftV1({ assignmentId: r.draft.assignmentId, intentRevision: r.draft.intentRevision, parentBranchId: r.draft.parentBranchId, graph: r.draft.graph, branchId })));
    for (let i = 0; i < 3; i++) {
      const pending = h.adapter.native.prepare(r.attempt, drafts[i]!, r.controller.signal);
      await waitForState(() => expect(h.waits.size).toBe(i + 1)); h.present(); expect((await pending).code).toBe('draft-ready');
    }
    expect((await h.adapter.native.prepare(r.attempt, drafts[3]!, r.controller.signal)).code).toBe('refused');
    expect(h.adapter.preparePublicationReview(r.attempt, 'favorite')).toHaveProperty('code', 'refused');
    const selected = h.adapter.native.show(r.attempt, 'favorite', r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(4)); h.present(); expect((await selected).code).toBe('draft-ready');
    const oldReview = h.adapter.preparePublicationReview(r.attempt, 'favorite'); if ('code' in oldReview) throw new Error(oldReview.reason);
    const redisplayed = h.adapter.native.show(r.attempt, 'favorite', r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(5)); h.present(); expect((await redisplayed).code).toBe('draft-ready');
    expect((await h.adapter.keep(oldReview)).code).toBe('refused');
    const fresh = h.adapter.preparePublicationReview(r.attempt, 'favorite'); if ('code' in fresh) throw new Error(fresh.reason);
    expect((await h.adapter.keep(fresh)).code).toBe('committed'); expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    h.adapter.dispose();
  });
  it('an aborted show and late same-branch display cannot clear a newer visit', async () => {
    const h = await harness(); const r = await h.request(1);
    const prepared = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present(); await prepared;
    const visitSignal = new AbortController();
    const earlier = h.adapter.native.show(r.attempt, r.draft.branchId, visitSignal.signal);
    await waitForState(() => expect(h.waits.size).toBe(2)); const old = h.lease(); visitSignal.abort();
    expect(h.adapter.native.isCurrent(r.attempt)).toBe(true);
    const latest = h.adapter.native.show(r.attempt, r.draft.branchId, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(3)); h.present(); const result = await latest;
    h.present(old); expect((await earlier).code).toBe('refused');
    if (result.code !== 'draft-ready') throw new Error(result.reason);
    expect(h.adapter.isFrameCurrent(result.frame)).toBe(true); h.adapter.native.release(r.attempt);
    expect(h.adapter.native.isCurrent(r.attempt)).toBe(false); expect(h.adapter.isFrameCurrent(result.frame)).toBe(false);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0); h.adapter.dispose();
  });
  it('captures detached source-sized top-left pixels only from an exact current frame within budget', async () => {
    const h = await harness(); const r = await h.request(1);
    const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present(); const result = await pending;
    if (result.code !== 'draft-ready') throw new Error(result.reason);
    expect((await h.adapter.captureComparison({ ...result.frame }, r.controller.signal, 0)).code).toBe('refused');
    expect((await h.adapter.captureComparison(result.frame, r.controller.signal, 512 * 1024 * 1024)).code).toBe('refused');
    const captured = await h.adapter.captureComparison(result.frame, r.controller.signal, 0);
    if (captured.code !== 'captured') throw new Error(captured.reason);
    expect(Array.from(captured.pixels.data.slice(0, 4))).toEqual([50, 60, 70, 255]);
    expect(captured.thumbnail.imageUrl).toMatch(/^data:image\/png;base64,/);
    captured.pixels.data.fill(0);
    const second = await h.adapter.captureComparison(result.frame, r.controller.signal, 16);
    if (second.code !== 'captured') throw new Error(second.reason);
    expect(second.pixels.data[0]).toBe(50);
    h.adapter.dismissPreview();
    expect((await h.adapter.captureComparison(result.frame, r.controller.signal, 0)).code).toBe('refused'); h.adapter.dispose();
  });

  it('captures immutable original/reference deterministically and derived images require the exact live frame', async () => {
    const h = await harness(); const r = await h.request(1);
    const original = await h.adapter.captureProviderImage({ attempt: r.attempt, role: 'original' }, r.controller.signal);
    const reference = await h.adapter.captureProviderImage({ attempt: r.attempt, role: 'reference' }, r.controller.signal);
    if (original.code !== 'captured' || reference.code !== 'captured') throw new Error('Original capture failed');
    expect(reference.part.digest).toBe(original.part.digest); expect(reference.capture.dataUrl).toBe(original.capture.dataUrl);
    expect(reference.part.frameId).not.toBeNull(); expect(original.part.frameId).toBeNull();
    const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present(); const result = await pending;
    if (result.code !== 'draft-ready') throw new Error(result.reason);
    expect((await h.adapter.captureProviderImage({ attempt: r.attempt, role: 'derived', frame: { ...result.frame } }, r.controller.signal)).code).toBe('refused');
    const derived = await h.adapter.captureProviderImage({ attempt: r.attempt, role: 'derived', frame: result.frame }, r.controller.signal);
    if (derived.code !== 'captured') throw new Error(derived.reason);
    expect(derived.part.frameId).toBe(result.frame.frameId); expect(derived.isCurrent()).toBe(true);
    h.adapter.dismissPreview(); expect(derived.isCurrent()).toBe(false); expect(original.isCurrent()).toBe(true);
    r.controller.abort(); expect(original.isCurrent()).toBe(false); h.adapter.dispose();
  });
  it('refuses a capture cancelled during hashing and releases stale-source display without false quarantine', async () => {
    const h = await harness(); const r = await h.request(1); const signal = new AbortController();
    const capture = h.adapter.captureProviderImage({ attempt: r.attempt, role: 'original' }, signal.signal);
    signal.abort(); expect((await capture).code).toBe('refused');
    const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present(); await pending;
    h.rotateRenderer(); h.adapter.native.release(r.attempt);
    expect(h.adapter.recoveryRequired()).toBe(false); expect(h.ports.onRecovery).not.toHaveBeenCalled();
    expect(h.adapter.native.isCurrent(r.attempt)).toBe(false); h.adapter.dispose();
  });

  it('captures a kept anchor only by its private publication identity and verifies its native source digest', async () => {
    const h = await harness(); const r = await h.request(1);
    const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present(); const result = await pending;
    if (result.code !== 'draft-ready') throw new Error(result.reason);
    const review = h.adapter.preparePublicationReview(r.attempt, r.draft.branchId); if ('code' in review) throw new Error(review.reason);
    expect((await h.adapter.keep(review)).code).toBe('committed');
    const kept = h.adapter.readOnlyKeptGraph(); expect(kept?.draft).toEqual(r.draft); expect(kept?.isCurrent()).toBe(true);
    const next = await h.request(2);
    expect((await h.adapter.captureProviderImage({ attempt: next.attempt, role: 'derived', frame: result.frame }, next.controller.signal)).code).toBe('refused');
    expect((await h.adapter.captureProviderImage({ attempt: next.attempt, role: 'derived', committedBranchId: 'foreign' }, next.controller.signal)).code).toBe('refused');
    const captured = await h.adapter.captureProviderImage({ attempt: next.attempt, role: 'derived', committedBranchId: r.draft.branchId }, next.controller.signal);
    if (captured.code !== 'captured') throw new Error(captured.reason);
    expect(captured.part.source).toEqual(h.adapter.getSource()); expect(captured.part.frameId).not.toBe(result.frame.frameId);
    expect(captured.part.branchId).toBe(r.draft.branchId); expect(captured.isCurrent()).toBe(true);
    useEditorStore.getState().undo(); expect(captured.isCurrent()).toBe(false); expect(kept?.isCurrent()).toBe(false); expect(h.adapter.readOnlyKeptGraph()).toBeNull(); h.adapter.dispose();
  });

  it('retains unique per-branch attempts within one work scope without weakening exact attempt authority', async () => {
    const h = await harness(); const r = await h.request(1);
    const a = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present(); await a;
    const attempt = { ...r.attempt, attemptId: 'model-revision', parentBranchId: r.draft.branchId };
    const draft = (await createCreativeAssignmentDraftV1({ assignmentId: r.draft.assignmentId, intentRevision: r.draft.intentRevision,
      parentBranchId: r.draft.branchId, graph: r.draft.graph, branchId: 'revised-branch' }))!;
    const b = h.adapter.native.prepare(attempt, draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(2)); h.present(); const result = await b;
    if (result.code !== 'draft-ready') throw new Error(result.reason);
    expect(h.adapter.native.isCurrent(r.attempt)).toBe(true); expect(h.adapter.native.isCurrent(attempt)).toBe(true);
    expect((await h.adapter.native.show({ ...r.attempt }, r.draft.branchId, r.controller.signal)).code).toBe('refused');
    h.adapter.native.release(r.attempt); expect(h.adapter.isFrameCurrent(result.frame)).toBe(true);
    expect(h.adapter.native.isCurrent(r.attempt)).toBe(false); expect(h.adapter.native.isCurrent(attempt)).toBe(true);
    const review = h.adapter.preparePublicationReview(attempt, draft.branchId); if ('code' in review) throw new Error(review.reason);
    expect((await h.adapter.keep(review)).code).toBe('committed'); h.adapter.dispose();
  });

  it('admits a closed revision graph without minting display, proof or Keep authority', async () => {
    const h = await harness(); const r = await h.request(1);
    expect(await h.adapter.admitDraftGraph(r, r.controller.signal)).toEqual({ code: 'admitted', capability: 'admitted', protection: 'compatible' });
    expect(h.waits.size).toBe(0); expect(h.ports.previewTransientDocument).not.toHaveBeenCalled();
    expect(h.adapter.native.isCurrent(r.attempt)).toBe(false); expect(h.adapter.preparePublicationReview(r.attempt, r.draft.branchId)).toHaveProperty('code', 'refused');
    expect((await h.adapter.admitDraftGraph({ ...r, draft: { ...r.draft, graphDigest: '0'.repeat(64) } }, r.controller.signal)).code).toBe('refused');
    h.adapter.dispose();
  });

});

async function keptManualHarness() {
  const h = await harness(); const request = await h.request(1);
  const pending = h.adapter.native.prepare(request.attempt, request.draft, request.controller.signal);
  await waitForState(() => expect(h.waits.size).toBe(1)); h.present(); await pending;
  const review = h.adapter.preparePublicationReview(request.attempt, request.draft.branchId);
  if ('code' in review) throw new Error(review.reason);
  if ((await h.adapter.keep(review)).code !== 'committed') throw new Error('Fixture Keep');
  const keptSource = h.adapter.getSource();
  const node = useEditorStore.getState().document!.layers[0]!.effects[0]!;
  const tune = (temperature: number) => useEditorStore.getState().setEffectParam('base', node.id, 'temperature', temperature);
  return { ...h, keptSource, tune };
}

describe('Creative Partner private manual reconciliation', () => {
  it('adopts one exact manual absolute value without another command or source rebase', async () => {
    const h = await keptManualHarness(); h.tune(-0.12);
    const before = useEditorStore.getState(); const document = before.document; const history = before.history;
    const prepared = await h.adapter.prepareManualDemonstration(1, new AbortController().signal);
    expect(prepared.code).toBe('prepared'); if (prepared.code !== 'prepared') throw new Error(prepared.reason);
    expect(h.adapter.getSource()).toBe(h.keptSource); expect(prepared.snapshot.document).toBe(document);
    expect((await h.adapter.acceptManualDemonstration({ ...prepared }, new AbortController().signal)).code).toBe('refused');
    const result = await h.adapter.acceptManualDemonstration(prepared, new AbortController().signal);
    expect(result.code).toBe('reconciled'); if (result.code !== 'reconciled') throw new Error(result.reason);
    expect(result.source).toBe(prepared.snapshot.source); expect(prepared.isCurrent()).toBe(true);
    expect(result.graph.sourceDigest).toBe(prepared.snapshot.graph.sourceDigest);
    expect(result.graph.operations[0]).toMatchObject({ instanceId: 'temperature', temperaturePermille: -120 });
    expect(useEditorStore.getState().document).toBe(document); expect(useEditorStore.getState().history).toBe(history);
    expect(h.adapter.readOnlyKeptGraph()).toBeNull();
    expect((await h.adapter.acceptManualDemonstration(prepared, new AbortController().signal)).code).toBe('refused'); h.adapter.dispose();
  });
  it('requires the complete trusted suffix from the private committed anchor', async () => {
    const h = await keptManualHarness(); h.tune(0.2); h.tune(0.3);
    expect((await h.adapter.prepareManualDemonstration(1, new AbortController().signal)).code).toBe('refused');
    const prepared = await h.adapter.prepareManualDemonstration(2, new AbortController().signal);
    expect(prepared.code).toBe('prepared'); h.adapter.dispose();
  });
  it('revokes acceptance when a new manual edit changes the selected environment', async () => {
    const h = await keptManualHarness(); h.tune(0.2);
    const prepared = await h.adapter.prepareManualDemonstration(1, new AbortController().signal);
    if (prepared.code !== 'prepared') throw new Error(prepared.reason);
    h.tune(0.3); expect(prepared.isCurrent()).toBe(false);
    expect((await h.adapter.acceptManualDemonstration(prepared, new AbortController().signal)).code).toBe('refused');
    expect(h.adapter.getSource()).toBe(h.keptSource); h.adapter.dispose();
  });
  it('abandons native hashing after Stop without adopting the manual source', async () => {
    const h = await keptManualHarness(); h.tune(0.2); const controller = new AbortController();
    const pending = h.adapter.prepareManualDemonstration(1, controller.signal); controller.abort();
    expect((await pending).code).toBe('refused'); expect(h.adapter.getSource()).toBe(h.keptSource); h.adapter.dispose();
  });
});


describe('candidate-held context publication closure', () => {
  it('binds evidence during prepare and keeps the actual native outcome after a late context failure', async () => {
    const order: string[] = []; const digest = 'd'.repeat(64); let bindings = 0;
    const h = await harness({ capturePublicationContext: () => { bindings++; return { manifestDigest: digest, isCurrent: () => true,
      async withPublication(action) { order.push('context-active'); const before = useEditorStore.getState().history.undoStack.length;
        await action(); expect(useEditorStore.getState().history.undoStack).toHaveLength(before + 1); order.push('native-committed'); throw new Error('Late context transaction failure'); } }; } });
    const r = await h.request(1); const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present(); const result = await pending;
    if (result.code !== 'draft-ready') throw new Error(result.reason);
    expect(result.evidence.every(evidence => evidence.binding.contextManifestDigest === digest)).toBe(true);
    const review = h.adapter.preparePublicationReview(r.attempt, r.draft.branchId); if ('code' in review) throw new Error(review.reason);
    expect((await h.adapter.keep(review)).code).toBe('committed'); expect(bindings).toBe(1);
    expect(order).toEqual(['context-active', 'native-committed']); h.adapter.dispose();
  });
  it('refuses a configured context binder that cannot resolve its private ticket', async () => {
    const h = await harness({ capturePublicationContext: () => null }); const r = await h.request(1);
    expect(await h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal)).toEqual({ code: 'refused', reason: 'stale-context' });
    expect(h.waits.size).toBe(0); h.adapter.dispose();
  });
  it('does not publish when the held context declines to invoke the action', async () => {
    const h = await harness({ capturePublicationContext: () => ({ manifestDigest: 'd'.repeat(64), isCurrent: () => true,
      withPublication: () => ({ code: 'committed' }) }) });
    const r = await h.request(1); const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present(); await pending;
    const review = h.adapter.preparePublicationReview(r.attempt, r.draft.branchId); if ('code' in review) throw new Error(review.reason);
    expect((await h.adapter.keep(review)).code).toBe('refused'); expect(useEditorStore.getState().history.undoStack).toHaveLength(0); h.adapter.dispose();
  });
});

describe('actual displayed preview before exact proof', () => {
  it('emits a separate non-publishable frame only after actual display', async () => {
    const observed: { frame: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentFrameV1; isCurrent: () => boolean }[] = [];
    const h = await harness({ onDisplayedPreview: input => { observed.push(input); expect(h.adapter.isFrameCurrent(input.frame)).toBe(false);
      expect(h.adapter.preparePublicationReview(input.attempt, input.draft.branchId)).toMatchObject({ code: 'refused' }); } });
    const r = await h.request(1); const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); expect(observed).toHaveLength(0); h.present();
    const result = await pending; if (result.code !== 'draft-ready') throw new Error(result.reason);
    expect(observed).toHaveLength(1); expect(observed[0]!.frame.quality).toBe('progressive');
    expect(observed[0]!.frame.frameId).not.toBe(result.frame.frameId); expect(result.frame.quality).toBe('exact');
    expect((await h.adapter.captureComparison(observed[0]!.frame, new AbortController().signal, 0)).code).toBe('refused');
    h.adapter.dismissPreview(); expect(observed[0]!.isCurrent()).toBe(false); h.adapter.dispose();
  });
  it('honors a reentrant Stop from the visible-frame observer before granting final proof', async () => {
    const stop = new AbortController(); const h = await harness({ onDisplayedPreview: () => stop.abort() }); const r = await h.request(1);
    const pending = h.adapter.native.prepare(r.attempt, r.draft, stop.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present();
    expect((await pending).code).toBe('refused'); expect(useEditorStore.getState().history.undoStack).toHaveLength(0); h.adapter.dispose();
  });
});

describe('streamed native source and whole-photo candidate', () => {
  it('records the same admitted source digest the whole-frame hash reports, through the capture lease', async () => {
    const h = await harness();
    expect(h.adapter.getSource().sourceDigest).toBe(await sha256Bytes(h.raw.data));
    expect(h.adapter.getSource().sourceDigestAlgorithm).toBe('sha256-native-source-v1');
    expect(h.captures.opened).toBe(1); expect(h.captures.released).toBe(1); expect(h.captures.live.size).toBe(0);
    h.adapter.dispose();
  });
  it('proves local operations without a full-frame draft read and streams the kept result', async () => {
    const h = await harness(); const opened = h.captures.opened;
    const r = await h.request(1);
    const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present();
    const result = await pending; if (result.code !== 'draft-ready') throw new Error(result.reason);
    expect(result.evidence.map(value => value.channel === 'mechanical' ? value.kind : value.channel)).toEqual(['native-operations']);
    expect(h.captures.opened).toBe(opened);
    const review = h.adapter.preparePublicationReview(r.attempt, r.draft.branchId); if ('code' in review) throw new Error(review.reason);
    expect((await h.adapter.keep(review)).code).toBe('committed');
    expect(h.captures.opened).toBe(opened + 1);
    expect(h.captures.released).toBe(h.captures.opened); expect(h.captures.live.size).toBe(0);
    h.adapter.dispose();
  });
});

/**
 * MAGIC1 S3. An audition renders a whole-photo graph in the speculative slot and nothing else: no
 * frame, review, proof or History. Over a proven draft it displaces the draft and, on clear,
 * restores it — Keep becomes possible again only after the proof re-runs and reproduces the digest.
 */
describe('render-only audition', () => {
  const graph = (sourceDigest: string, temperaturePermille = 300, scope: { kind: 'whole-photo' } | { kind: 'region'; regionId: string } = { kind: 'whole-photo' }) =>
    ({ version: 'creative-assignment-graph-v1' as const, sourceDigest, regions: [], protection: null,
      operations: [{ instanceId: 'audition-temperature', scope, kind: 'temperature' as const, temperaturePermille, tintPermille: 0 }] });
  const proven = async (h: Awaited<ReturnType<typeof harness>>, n = 1, origin: 'local' | 'model' = 'local') => {
    const original = await h.request(n); const r = { ...original, attempt: { ...original.attempt, origin } }; const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(n)); h.present(); const result = await pending;
    if (result.code !== 'draft-ready') throw new Error(result.reason);
    const review = h.adapter.preparePublicationReview(r.attempt, r.draft.branchId); if ('code' in review) throw new Error(review.reason);
    return { r, result, review };
  };
  const shows = (h: Awaited<ReturnType<typeof harness>>) => vi.mocked(h.ports.previewTransientDocument).mock.calls.map(([request]) => request).filter(request => request.kind === 'show');

  it('shows the compiled graph and clears to the photo, minting nothing', async () => {
    const h = await harness(); const history = useEditorStore.getState().history;
    const audition = h.adapter.audition(graph(h.adapter.getSource().sourceDigest), { visualLabel: 'Audition', announceShown: '', announceCleared: '' });
    if (audition.code !== 'auditioning') throw new Error(audition.reason);
    const shown = shows(h).at(-1)!;
    if (shown.kind !== 'show') throw new Error('show');
    expect(shown.presentation.visualLabel).toBe('Audition');
    expect(JSON.stringify(shown.previewDocument)).toContain('"temperature"');
    expect(audition.isShowing()).toBe(true);
    // Nothing to review or keep, and no capture was opened.
    expect(h.captures.opened).toBe(1);
    expect(await audition.clear()).toBe('cleared'); expect(audition.isShowing()).toBe(false);
    expect(vi.mocked(h.ports.previewTransientDocument).mock.calls.at(-1)![0]).toMatchObject({ kind: 'clear', leaseToken: h.lease() });
    expect(await audition.clear()).toBe('superseded');
    expect(useEditorStore.getState().history).toBe(history); expect(useEditorStore.getState().document?.id).toBe('source');
    h.adapter.dispose();
  });

  it('refuses regional or protected graphs and a draft that is still being proven', async () => {
    const h = await harness(), digest = h.adapter.getSource().sourceDigest;
    expect(h.adapter.audition(graph(digest, 300, { kind: 'region', regionId: 'region' }))).toEqual({ code: 'refused', reason: 'unsupported' });
    expect(h.adapter.audition({ ...graph(digest), protection: { regionId: 'r', referenceBranchId: 'b', referenceFrameId: 'f', referenceGraphDigest: 'a'.repeat(64) } })).toEqual({ code: 'refused', reason: 'unsupported' });
    const r = await h.request(1); const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1));
    expect(h.adapter.audition(graph(digest))).toEqual({ code: 'refused', reason: 'busy' });
    h.present(); expect((await pending).code).toBe('draft-ready');
    h.adapter.dispose();
  });

  it('never enables Keep: a displaced draft refuses review and Keep until it is restored and proven again', async () => {
    const h = await harness(); const { r, result, review } = await proven(h);
    const audition = h.adapter.audition(graph(h.adapter.getSource().sourceDigest));
    if (audition.code !== 'auditioning') throw new Error(audition.reason);
    expect(h.adapter.isFrameCurrent(result.frame)).toBe(false);
    expect(h.adapter.preparePublicationReview(r.attempt, r.draft.branchId)).toEqual({ code: 'refused', reason: 'stale-frame' });
    const opened = h.captures.opened;
    const restoring = audition.clear();
    await waitForState(() => expect(h.waits.size).toBe(2)); h.present();
    expect(await restoring).toBe('restored');
    // Restoring a local draft revalidates its operations and display without reading a full frame.
    expect(h.captures.opened).toBe(opened);
    expect(h.adapter.isFrameCurrent(result.frame)).toBe(true);
    expect((await h.adapter.keep(review)).code).toBe('committed');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    h.adapter.dispose();
  });

  it('a Keep attempted during the audition is refused and consumes the review', async () => {
    const h = await harness(); const { review } = await proven(h);
    const audition = h.adapter.audition(graph(h.adapter.getSource().sourceDigest));
    if (audition.code !== 'auditioning') throw new Error(audition.reason);
    expect((await h.adapter.keep(review)).code).toBe('refused');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    h.adapter.dispose();
  });

  it('a restored model display that does not reproduce its native proof is cleared, never kept', async () => {
    const h = await harness(); const { result, review } = await proven(h, 1, 'model');
    const audition = h.adapter.audition(graph(h.adapter.getSource().sourceDigest));
    if (audition.code !== 'auditioning') throw new Error(audition.reason);
    h.raw.data[0] = 51; // the renderer now produces different bytes for the same graph
    const restoring = audition.clear();
    await waitForState(() => expect(h.waits.size).toBe(2)); h.present();
    expect(await restoring).toBe('failed');
    expect(h.adapter.isFrameCurrent(result.frame)).toBe(false);
    expect((await h.adapter.keep(review)).code).toBe('refused');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    h.adapter.dispose();
  });

  it('a newer audition supersedes and inherits the draft; a real draft or a dismissal ends the audition without restoring', async () => {
    const h = await harness(); const { result } = await proven(h);
    const first = h.adapter.audition(graph(h.adapter.getSource().sourceDigest, 300));
    const second = h.adapter.audition(graph(h.adapter.getSource().sourceDigest, -300));
    if (first.code !== 'auditioning' || second.code !== 'auditioning') throw new Error('audition');
    expect(first.isShowing()).toBe(false); expect(await first.clear()).toBe('superseded');
    const restoring = second.clear();
    await waitForState(() => expect(h.waits.size).toBe(2)); h.present();
    expect(await restoring).toBe('restored'); expect(h.adapter.isFrameCurrent(result.frame)).toBe(true);

    const third = h.adapter.audition(graph(h.adapter.getSource().sourceDigest));
    if (third.code !== 'auditioning') throw new Error(third.reason);
    const next = await h.request(2); const pending = h.adapter.native.prepare(next.attempt, next.draft, next.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(3)); h.present(); expect((await pending).code).toBe('draft-ready');
    expect(await third.clear()).toBe('superseded');

    const fourth = h.adapter.audition(graph(h.adapter.getSource().sourceDigest));
    if (fourth.code !== 'auditioning') throw new Error(fourth.reason);
    expect(h.adapter.dismissPreview()).toBe(true);
    expect(await fourth.clear()).toBe('superseded');
    expect(h.waits.size).toBe(3);
    h.adapter.dispose();
  });
});

describe('j-askmarquee a kept whole-photo look on a one-layer photo', () => {
  // A kept "warmer" vanished outside a marquee drawn after Keep: its effects sat on the photo layer, and a layer's
  // effects followed the live selection. Keep now marks Ask's own nodes whole.
  it('keeps the look on the photo layer, its nodes marked so a later marquee does not clip them', async () => {
    const h = await harness(); const before = useEditorStore.getState().document!;
    expect(before.layers).toHaveLength(1); expect(before.selection).toBeNull();
    const r = await h.request(1); const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present();
    const ready = await pending; if (ready.code !== 'draft-ready') throw new Error(ready.reason);
    const review = h.adapter.preparePublicationReview(r.attempt, r.draft.branchId); if ('code' in review) throw new Error(review.reason);
    expect((await h.adapter.keep(review)).code).toBe('committed');
    const kept = useEditorStore.getState().document!;
    expect(kept.layers).toHaveLength(1);
    expect(kept.layers[0]!.adjustmentSelection).toBeUndefined();
    expect(kept.layers[0]!.effects.map(effect => [effect.type, effect.selection])).toEqual([['color-temperature', 'ignore']]);
    // A marquee drawn afterwards: no enabled node reads the selection (Compositor.documentReadsSelectionTexture).
    useEditorStore.getState().setDocument({ ...kept, selection: rasterizeRectangle({ x: 1, y: 0, w: 1, h: 2 }, { width: 2, height: 2, antialias: false }) });
    expect(useEditorStore.getState().document!.layers.flatMap(layer => layer.effects)
      .filter(effect => effect.enabled && effect.selection !== 'ignore')).toEqual([]);
    h.adapter.dispose();
  });
});

describe('MAGIC1 T a photo with a selection', () => {
  it('admits it, drafts, and keeps one command that carries the very same selection; Undo restores it', async () => {
    const h = await harness({}, { selection: true });
    const selection = useEditorStore.getState().document!.selection;
    expect(selection).not.toBeNull();
    // The selection is context, not photo: the admitted source is the photo's own pixels.
    expect(h.adapter.getSource().sourceDigest).toBe(await sha256Bytes(h.raw.data));
    const r = await h.request(1); const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1));
    const shown = vi.mocked(h.ports.previewTransientDocument).mock.calls.find(([request]) => request.kind === 'show')![0];
    if (shown.kind !== 'show') throw new Error('show');
    expect(shown.previewDocument.selection).toBe(selection);
    h.present(); const result = await pending;
    if (result.code !== 'draft-ready') throw new Error(result.reason);
    const before = useEditorStore.getState().document!;
    const review = h.adapter.preparePublicationReview(r.attempt, r.draft.branchId); if ('code' in review) throw new Error(review.reason);
    expect((await h.adapter.keep(review)).code).toBe('committed');
    const kept = useEditorStore.getState();
    expect(kept.history.undoStack).toHaveLength(1);
    expect(kept.document!.selection).toBe(selection);
    expect(kept.document!.layers[0]!.effects.map(effect => effect.type)).toEqual(['color-temperature']);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().document!.selection).toBe(selection);
    h.adapter.dispose();
  });

  it('still refuses a locked, hidden or masked layer, a selection or not', async () => {
    for (const layer of [{ locked: true }, { visible: false }, { hasMask: true, maskEnabled: true, maskLinked: true }]) {
      for (const selection of [false, true]) await expect(harness({}, { selection, layer })).rejects.toThrow('Source admission');
    }
  });

  it('a changed selection is a changed photo for an admitted draft', async () => {
    const h = await harness({}, { selection: true });
    const r = await h.request(1); const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present();
    const result = await pending; if (result.code !== 'draft-ready') throw new Error(result.reason);
    const live = useEditorStore.getState().document!;
    useEditorStore.setState({ document: { ...live, selection: { ...live.selection!, data: live.selection!.data.slice() } } });
    expect(h.adapter.isFrameCurrent(result.frame)).toBe(false);
    expect(h.adapter.preparePublicationReview(r.attempt, r.draft.branchId)).toEqual({ code: 'refused', reason: 'stale-frame' });
    h.adapter.dispose();
  });
});

describe('kept transparent background re-admission', () => {
  // After "make the background transparent" is kept, any change that ends the bound session (a marquee drawn in
  // the editor) re-admits the photo: an opaque raster under Ask's transparent subject-safe fill. Its composite has
  // transparent pixels; refusing it left every later request on that photo refused.
  const layers = (transparent: boolean): Layer[] => [createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 2 }),
    { ...createAdjustmentLayer({ id: 'cp-fill', name: 'Base', width: 2, height: 2, adjustmentSelection: 'ignore', effects: [{ id: 'fill', type: 'color-fill', enabled: true,
      params: { color: '#000000', opacity: 1, subjectSafeMask: true, transparent } }] }), hasMask: true }];
  it('admits the kept transparent backdrop with visible alpha', async () => {
    const h = await harness({}, { layers: layers(true), alphas: [0, 255, 255, 0], mask: true });
    expect(h.adapter.getSource().width).toBe(2);
    h.adapter.dispose();
  });
  it('still refuses transparent pixels under any other stack, and an all-transparent result', async () => {
    await expect(harness({}, { layers: layers(false), alphas: [0, 255, 255, 0], mask: true })).rejects.toThrow('Source admission');
    await expect(harness({}, { layers: layers(true), alpha: 0, mask: true })).rejects.toThrow('Source admission');
  });
});

describe('a photo whose own mask hides part of it', () => {
  const photo = { hasMask: true, maskEnabled: true, maskLinked: true };
  const hidden = { layer: photo, alphas: [0, 255, 255, 40], mask: true };
  const draftOf = async (h: Awaited<ReturnType<typeof harness>>, operation?: Record<string, unknown>) => {
    const r = await h.request(1);
    if (!operation) return r;
    const draft = (await createCreativeAssignmentDraftV1({ assignmentId: r.draft.assignmentId, branchId: r.draft.branchId, intentRevision: 1, parentBranchId: null,
      graph: { ...r.draft.graph, operations: [{ instanceId: 'change', scope: { kind: 'whole-photo' }, ...operation } as typeof r.draft.graph.operations[number]] } }))!;
    return { ...r, draft };
  };
  it('drafts and keeps a look above it, leaving the photo and its mask as they are through Undo and Redo', async () => {
    const h = await harness({}, hidden);
    expect(h.adapter.maskHidesPhoto).toBe(true);
    const before = useEditorStore.getState().document!;
    const r = await draftOf(h); const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present();
    expect((await pending).code).toBe('draft-ready');
    const review = h.adapter.preparePublicationReview(r.attempt, r.draft.branchId); if ('code' in review) throw new Error(review.reason);
    expect((await h.adapter.keep(review)).code).toBe('committed');
    const kept = useEditorStore.getState().document!;
    expect(kept.layers.map(layer => layer.type)).toEqual(['raster', 'adjustment']);
    expect(kept.layers[0]).toEqual(before.layers[0]);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document!.layers).toEqual(kept.layers);
    h.adapter.dispose();
  });
  it('still refuses a photo with nothing 16/255 visible, and see-through pixels from anything but its own mask', async () => {
    const other = createRasterLayer({ id: 'other', name: 'Other', width: 2, height: 2 });
    const base = { ...createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 2 }), ...photo };
    for (const options of [
      { ...hidden, alphas: [0, 15, 15, 0] }, { ...hidden, layer: { ...photo, opacity: 0.5 } }, { ...hidden, layer: { ...photo, locked: true } },
      { ...hidden, layer: { ...photo, blendMode: 'screen' as const } }, { ...hidden, layer: { ...photo, maskEnabled: false } },
      { alphas: hidden.alphas, mask: true, layers: [base, other] }, { alphas: hidden.alphas, mask: true, layers: [other, base] },
    ]) await expect(harness({}, options)).rejects.toThrow('Source admission');
    const h = await harness({}, { ...hidden, alphas: [0, 16, 0, 0] }); h.adapter.dispose();
  });
  it('refuses a draft once the mask has changed', async () => {
    const h = await harness({}, hidden);
    const r = await draftOf(h); const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present();
    const result = await pending; if (result.code !== 'draft-ready') throw new Error(result.reason);
    h.mutateMask();
    expect(h.adapter.isFrameCurrent(result.frame)).toBe(false);
    h.adapter.dispose();
  });
  it.each([{ kind: 'denoise', denoisePermille: 500 }, { kind: 'frame-subject', marginPermille: 100, square: 1 },
    { kind: 'color-fill', redByte: 255, greenByte: 255, blueByte: 255, opacityPermille: 1000, transparentPermille: 0 }])('says the mask is why $kind is refused', async operation => {
    const h = await harness({}, hidden); const r = await draftOf(h, operation);
    expect(await h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal)).toEqual({ code: 'refused', reason: 'mask-hides-photo' });
    expect(await h.adapter.admitDraftGraph(r, r.controller.signal)).toEqual({ code: 'refused', reason: 'mask-hides-photo' });
    h.adapter.dispose();
  });
  it('does not blame a mask that hides nothing', async () => {
    const h = await harness({}, { layer: photo, mask: true });
    expect(h.adapter.maskHidesPhoto).toBe(false); h.adapter.dispose();
  });
});

describe('a cutout kept over its hidden photo', () => {
  const raster = (id: string, patch: Partial<Layer> = {}): Layer => ({ ...createRasterLayer({ id, name: id, width: 2, height: 2 }), ...patch });
  const photo = raster('base', { visible: false }), seeThrough = [0, 255, 255, 40];
  it.each<[string, Layer[]]>([
    ['alone', [raster('cutout')]],
    ['with a mask', [raster('cutout', { hasMask: true, maskEnabled: true, maskLinked: true })]],
    ['blended and faded', [raster('cutout', { blendMode: 'multiply', opacity: 0.5 })]],
    ['with a shadow and a blended layer', [raster('shadow', { blendMode: 'multiply', opacity: 0.4 }), raster('cutout'), raster('logo', { blendMode: 'screen', opacity: 0.6 })]],
    ['with a look above it', [raster('cutout'), createAdjustmentLayer({ id: 'warm', name: 'Warm', width: 2, height: 2, effects: [{ id: 'exposure', type: 'exposure', enabled: true, params: { exposure: 0.2 } }] })]],
  ])('%s: a look drafts and keeps as shown, and leaves every layer as it was through Undo and Redo', async (_name, above) => {
    const h = await harness({}, { layers: [photo, ...above], alphas: seeThrough, mask: true });
    const before = useEditorStore.getState().document!;
    const r = await h.request(1); const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
    await waitForState(() => expect(h.waits.size).toBe(1)); h.present();
    expect((await pending).code).toBe('draft-ready');
    const shown = vi.mocked(h.ports.previewTransientDocument).mock.calls.map(([request]) => request).filter(request => request.kind === 'show').at(-1)!;
    if (shown.kind !== 'show') throw new Error('show');
    const review = h.adapter.preparePublicationReview(r.attempt, r.draft.branchId); if ('code' in review) throw new Error(review.reason);
    expect((await h.adapter.keep(review)).code).toBe('committed');
    const kept = useEditorStore.getState().document!;
    // Every compile gives the layer it adds, and that layer's effects, new ids; everything a person sees must match.
    const unnamed = (layers: readonly Layer[]) => layers.map((layer, index) => index < layers.length - 1 ? layer
      : { ...layer, id: '', effects: layer.effects.map(effect => ({ ...effect, id: '' })) });
    expect(unnamed(kept.layers)).toEqual(unnamed(shown.previewDocument.layers));
    expect(kept.layers.slice(0, -1)).toEqual(before.layers);
    expect(kept.layers.at(-1)!.type).toBe('adjustment');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document!.layers).toEqual(kept.layers);
    h.adapter.dispose();
  });
  it('is refused when nothing in it can be seen, and a hidden layer above a see-through one is no cutout', async () => {
    await expect(harness({}, { layers: [photo, raster('cutout')], alphas: [0, 15, 15, 0] })).rejects.toThrow('Source admission');
    await expect(harness({}, { layers: [raster('cutout'), photo], alphas: seeThrough })).rejects.toThrow('Source admission');
  });
});

describe('single-layer transparent cutout admission', () => {
  it('admits a single-layer cutout PNG, drafts with 0 History steps, Keeps in 1 step, and restores on Undo', async () => {
    // Empty single-layer transparent raster (maxAlpha === 0) is still refused.
    await expect(harness({}, { alpha: 0 })).rejects.toThrow('Source admission');

    // Valid single-layer cutout PNG with transparent corners (alpha=0) and opaque interior (alpha=255).
    const h = await harness({}, { alphas: [0, 255, 255, 0] });
    expect(h.adapter.getSource().sourceTier).toBe('S0');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    const before = useEditorStore.getState().document!;

    const attempt = {
      sessionId: 's1', assignmentId: 'a1', intentRevision: 1, workEpoch: 1, attemptId: 'att-cutout',
      source: h.adapter.getSource(), parentBranchId: null, origin: 'local' as const,
    };
    const draft = (await createCreativeAssignmentDraftV1({
      assignmentId: 'a1', branchId: 'b-cutout', parentBranchId: null, intentRevision: 1,
      graph: {
        version: 'creative-assignment-graph-v1',
        sourceDigest: h.adapter.getSource().sourceDigest,
        operations: [{ kind: 'exposure', instanceId: 'exp-1', scope: { kind: 'whole-photo' }, exposureMilliEv: 350 }],
        regions: [],
        protection: null,
      },
    }))!;
    const ac = new AbortController();
    const pending = h.adapter.native.prepare(attempt, draft, ac.signal);
    await waitForState(() => expect(h.waits.size).toBe(1));
    h.present();
    const res = await pending;
    expect(res.code).toBe('draft-ready');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    const review = h.adapter.preparePublicationReview(attempt, draft.branchId);
    if ('code' in review) throw new Error(review.reason);
    const keepOutcome = await h.adapter.keep(review);
    expect(keepOutcome.code).toBe('committed');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().document).toBe(before);
    h.adapter.dispose();
  });
});

/**
 * j-askfollow. "Crop to square" after a kept "make the background transparent" drafted nothing: the masked-crop
 * check planned the crop on the live anchor, which already held the kept masked layer. Its Keep then reused that
 * layer's id and full-size mask resource. This photo keeps native masks, so both Keeps run their real resource path.
 */
describe('crop to square after a kept transparent background', () => {
  type Document = import('@/model/Document').Document;
  async function maskedHarness() {
    const width = 3, height = 2;
    const document = createDocument({ id: 'source', name: 'Source', width, height,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width, height })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(document);
    const masks = new Map<string, { width: number; height: number; data: Float32Array; storageMutationGeneration: number }>();
    const pixels = (w: number, h: number) => new Uint8Array(w * h * 4).map((_, index) => index % 4 === 3 ? 255 : 90 + index % 4);
    const tickets = new Set<object>();
    let lease = ''; let serial = 0; let live: DisplayedTransientFrameV1 | null = null; let onClear: (() => void) | undefined;
    const waits = new Map<string, (frame: DisplayedTransientFrameV1 | null) => void>();
    // A raster with no stored pixels plus native masks: Keep uploads, reads back and proves each mask it installs.
    const renderer = {
      caps: { maxTextureSize: 16_384 },
      resources: { getMask: (id: string) => masks.get(id) ?? null, isLayerResourcePaged: () => false },
      deepColorReadbackSupported: () => false, captureLayerResourceWitness: () => ({}), layerResourceWitnessMatches: () => true,
      captureLayerHistoryResourceProof: (id: string) => { const entry = masks.get(id); return id === 'base' ? () => true : entry && (() => masks.get(id) === entry); },
      layerResourceAbsent: (id: string) => !masks.has(id), isContextLost: () => false, invalidate: () => undefined,
      disposeLayerResource: (id: string) => { masks.delete(id); },
      captureCreativeNativeSnapshot: (doc: Document) => ({ version: 1, role: 'resource-color', origin: 'webgl-lower-left',
        width: doc.width, height: doc.height, storage: 'rgba8', data: pixels(doc.width, doc.height) }),
      captureCompositeSample: (doc: Document) => ({ width: doc.width, height: doc.height, data: pixels(doc.width, doc.height) }),
      openCreativeNativeCapture: async (doc: Document) => {
        const ticket = { token: Object.freeze({}), width: doc.width, height: doc.height, storage: 'rgba8', retainedBytes: doc.width * doc.height * 4,
          bytes: pixels(doc.width, doc.height) };
        tickets.add(ticket); return ticket;
      },
      async readCreativeNativeCaptureTilesInto(ticket: { width: number; bytes: Uint8Array }, request: { reads: readonly { tile: { x: number; glY: number; width: number; height: number }; target: Uint8Array | Float32Array }[] }) {
        if (!tickets.has(ticket)) return false;
        return request.reads.map(({ tile, target }) => {
          for (let row = 0; row < tile.height; row++) {
            const from = ((tile.glY + row) * ticket.width + tile.x) * 4;
            target.set(ticket.bytes.subarray(from, from + tile.width * 4), row * tile.width * 4);
          }
          return tile.width * tile.height;
        });
      },
      readCreativeNativeCaptureTileInto: async () => false,
      creativeNativeCaptureIsCurrent: (ticket: object) => tickets.has(ticket),
      releaseCreativeNativeCapture: (ticket: object) => { tickets.delete(ticket); },
    } as unknown as Compositor;
    const bridge = {
      createMask: () => undefined, disposeLayer: (id: string) => { masks.delete(id); },
      uploadMask: (id: string, w: number, h: number, data: Float32Array) => { masks.set(id, { width: w, height: h, data: data.slice(), storageMutationGeneration: 1 }); },
      readMaskPixels: ({ id }: { id: string }) => {
        const mask = masks.get(id); if (!mask) return null;
        const rgba = new Uint8Array(mask.width * mask.height * 4);
        for (let y = 0; y < mask.height; y++) for (let x = 0; x < mask.width; x++) {
          rgba[(y * mask.width + x) * 4] = Math.round(255 * mask.data[(mask.height - 1 - y) * mask.width + x]!);
        }
        return { width: mask.width, height: mask.height, data: rgba };
      },
    } as unknown as LayerResourceBridge;
    const ports: CreativePartnerCandidateAdapterDependenciesV1 = { expectedDocument: document, compiler: CREATIVE_ASSIGNMENT_COMPILER_V1,
      readEnvironment: () => { const s = useEditorStore.getState(); return s.document ? { document: s.document, history: s.history, renderer, bridge, documentEpoch: 1, contextGeneration: 1 } : null; },
      ownerToken: 'owner', presentation: { visualLabel: 'Preview', announceShown: 'Shown', announceCleared: 'Cleared' },
      previewTransientDocument: vi.fn<CreativePartnerCandidateAdapterDependenciesV1['previewTransientDocument']>(request => {
        if (request.kind === 'show') { lease = `lease-${++serial}`; onClear = () => request.onCleared?.('owner-cleared'); return { code: 'shown', leaseToken: lease }; }
        if (request.leaseToken !== lease) return { code: 'stale' };
        live = null; const callback = onClear; onClear = undefined; callback?.(); return { code: 'cleared' };
      }), previewTransientResources: () => ({ code: 'installed', installedLayerIds: [] }),
      awaitDisplayedTransientFrame: (_owner, token) => new Promise(resolve => waits.set(token, resolve)),
      liveFrame: () => live, markDirty: vi.fn(), onRecovery: vi.fn() };
    const adapter = await createCreativePartnerCandidateAdapterV1(ports);
    if (!adapter) throw new Error('Source admission');
    const present = () => {
      const frame: DisplayedTransientFrameV1 = { lease: {}, ownerToken: 'owner', leaseToken: lease, frameSequence: serial,
        documentId: document.id, sourceRevision: useEditorStore.getState().document!.revision, transientRenderRevision: -serial - 1 };
      live = frame; waits.get(lease)?.(frame);
    };
    return { adapter, waits, present, nativeMask: (id: string) => masks.get(id) ?? null };
  }

  it('drafts the square crop on the kept photo and keeps it with a fresh, cropped mask layer', async () => {
    const h = await maskedHarness(); const sourceDigest = h.adapter.getSource().sourceDigest;
    try {
      // Each request is a new turn on the same photo; the second graph carries the kept fill on its very region plus
      // the crop, as Ask's does. Reusing the region is what let the old Keep reuse the kept layer's id and mask.
      let region: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentRegionV1 | null = null;
      const turn = async (n: number, crop: boolean) => {
        const attempt: CreativeAssignmentAttemptV1 = { sessionId: 'session', assignmentId: 'assignment', intentRevision: n, workEpoch: n,
          attemptId: `attempt-${n}`, source: h.adapter.getSource(), parentBranchId: null, origin: 'local' };
        const signal = new AbortController().signal;
        if (!region) {
          const adopted = await h.adapter.adoptLocalSubjectBackground({ attempt, target: 'background', alpha8: new Uint8Array([255, 0, 255, 255, 0, 255]) }, signal);
          if (adopted.code !== 'accepted') throw new Error('Region admission');
          region = adopted.region;
        }
        const draft = await createCreativeAssignmentDraftV1({ assignmentId: 'assignment', branchId: `branch-${n}`, intentRevision: n, parentBranchId: null,
          graph: { version: 'creative-assignment-graph-v1', sourceDigest, regions: [region], protection: null, operations: [
            ...crop ? [{ kind: 'crop' as const, leftPixels: 1, topPixels: 0, rightPixels: 0, bottomPixels: 0, aspectWidth: 1, aspectHeight: 1,
              instanceId: 'square', scope: { kind: 'whole-photo' as const } }] : [],
            { kind: 'color-fill', redByte: 0, greenByte: 0, blueByte: 0, opacityPermille: 1000, transparentPermille: 1000, instanceId: 'transparent',
              scope: { kind: 'region', regionId: region.regionId } },
          ] } });
        if (!draft) throw new Error('Draft graph');
        let settled = false;
        const pending = h.adapter.native.prepare(attempt, draft, signal).finally(() => { settled = true; });
        await waitForState(() => { if (!settled) expect(h.waits.size).toBe(n); });
        if (!settled) h.present();
        expect(await pending).toMatchObject({ code: 'draft-ready' });
        const review = h.adapter.preparePublicationReview(attempt, draft.branchId); if ('code' in review) throw new Error(review.reason);
        expect(await h.adapter.keep(review)).toMatchObject({ code: 'committed' });
        const kept = useEditorStore.getState().document!;
        const masked = kept.layers.filter(layer => layer.type === 'adjustment' && layer.hasMask);
        expect(masked).toHaveLength(1);
        return { kept, maskLayerId: masked[0]!.id };
      };
      const transparent = await turn(1, false);
      expect([transparent.kept.width, transparent.kept.height]).toEqual([3, 2]);
      expect(h.nativeMask(transparent.maskLayerId)).toMatchObject({ width: 3, height: 2 });

      const square = await turn(2, true);
      expect([square.kept.width, square.kept.height]).toEqual([2, 2]);
      expect(square.maskLayerId).not.toBe(transparent.maskLayerId);
      expect(h.nativeMask(square.maskLayerId)).toMatchObject({ width: 2, height: 2 });
      expect(useEditorStore.getState().history.undoStack).toHaveLength(2);
    } finally { h.adapter.dispose(); }
  });
});

describe('a look kept inside a selection', () => {
  const AREA = { x: 1, y: 0, w: 1, h: 2 };
  const looks = () => useEditorStore.getState().document!.layers.flatMap(layer => layer.effects)
    .map(effect => [effect.enabled, effect.selection, effect.area ? resolveAdjustmentArea(effect.area)?.bounds : null]);

  it('keeps its area beside a later look at the whole photo, through Undo and Redo', async () => {
    const keep = async (h: Awaited<ReturnType<typeof harness>>) => {
      const r = await h.request(1);
      const pending = h.adapter.native.prepare(r.attempt, r.draft, r.controller.signal);
      await waitForState(() => expect(h.waits.size).toBe(1)); h.present();
      expect((await pending).code).toBe('draft-ready');
      const review = h.adapter.preparePublicationReview(r.attempt, r.draft.branchId);
      if ('code' in review) throw new Error(review.reason);
      expect((await h.adapter.keep(review)).code).toBe('committed');
      h.adapter.dispose();
    };
    await keep(await harness({}, { selection: true }));
    expect(looks()).toEqual([[true, undefined, AREA]]);
    const kept = useEditorStore.getState().document!;
    const later = await harness({}, { layers: structuredClone(kept.layers) as Layer[] });
    const before = useEditorStore.getState().document!;
    await keep(later);
    const both = [[true, undefined, AREA], [true, 'ignore', null]];
    expect(looks()).toEqual(both);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
    expect(looks()).toEqual([[true, undefined, AREA]]);
    useEditorStore.getState().redo();
    expect(looks()).toEqual(both);
  });

  it('is what Start over goes back to, still in its area, and what the next Keep builds on', async () => {
    const h = await harness({}, { selection: true });
    const source = h.adapter.getSource();
    let shown: Readonly<{ attempt: CreativeAssignmentAttemptV1; branchId: string }> | null = null;
    const { client, host } = createCreativeAssignmentCoordinatorV1({ sessionId: 'session', assignmentId: 'assignment', source,
      graph: { version: 'creative-assignment-graph-v1', sourceDigest: source.sourceDigest, operations: [], regions: [], protection: null },
      coverage: { getSnapshot: () => creativeAssignmentViewFixtureV1().allowance, admit: () => ({ code: 'admitted' }), revoke: () => undefined, continue: () => ({ code: 'covered' }) },
      stages: { observe: async request => ({ code: 'observed', source: request.attempt.source }),
        interpret: async request => interpretCreativeAssignmentLocallyV1(request),
        propose: async ({ attempt, graph }) => {
          const draft = await createCreativeAssignmentDraftV1({ assignmentId: attempt.assignmentId, branchId: attempt.attemptId,
            parentBranchId: attempt.parentBranchId, intentRevision: attempt.intentRevision, graph });
          return draft ? { code: 'proposed', drafts: [draft] } : { code: 'refused', reason: 'invalid-input' };
        },
        render: async (request, signal) => {
          shown = { attempt: request.attempt, branchId: request.draft.branchId };
          return h.adapter.native.prepare(request.attempt, request.draft, signal);
        },
        evaluate: async request => ({ code: 'evaluated', evaluation: { disposition: 'present', branchId: request.draft.branchId, clauseIds: [], evidence: request.evidence } }),
        dismissPreview: () => h.adapter.native.dismissPreview(), release: attempt => h.adapter.native.release(attempt) } });
    let shownLease = '';
    const say = async (text: string) => {
      const before = client.getView().currentDraft;
      expect(client.dispatch({ type: 'submit', text, context: client.getView().inputContext }).code).toBe('accepted');
      await waitForState(() => {
        if (shownLease !== h.lease() && h.waits.has(h.lease())) { shownLease = h.lease(); h.present(); }
        expect(client.getView()).toMatchObject({ execution: 'idle', refusal: null });
        expect(client.getView().currentDraft).not.toBe(before);
      });
    };
    const keep = async () => {
      const review = h.adapter.preparePublicationReview(shown!.attempt, shown!.branchId);
      if ('code' in review) throw new Error(review.reason);
      host.notify({ type: 'publication-review-prepared', review });
      host.notify({ type: 'publication-started', reviewId: review.reviewId, branchId: review.branchId });
      const outcome = await h.adapter.keep(review);
      expect(outcome.code).toBe('committed');
      host.notify({ type: 'publication-settled', outcome });
    };
    await say('Make it warmer');
    await keep();
    const kept = useEditorStore.getState().document!, graph = client.getView().currentDraft!.graph;
    expect(looks()).toEqual([[true, undefined, AREA]]);

    await say('brighter');
    expect(client.getView().currentDraft!.graph.operations.length).toBeGreaterThan(graph.operations.length);
    await say('start over');
    expect(client.getView().currentDraft!.graph.operations).toEqual(graph.operations);
    expect(useEditorStore.getState().document).toBe(kept);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    await say('brighter');
    await keep();
    expect(looks()).toEqual(client.getView().currentDraft!.graph.operations.map(() => [true, undefined, AREA]));
    useEditorStore.getState().undo();
    expect(looks()).toEqual([[true, undefined, AREA]]);
    host.dispose(); h.adapter.dispose();
  });
});
