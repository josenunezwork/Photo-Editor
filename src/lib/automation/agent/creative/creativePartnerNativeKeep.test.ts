import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCreativePartnerSelectionNeutralCompilerV1, creativePartnerDocumentModelV1 } from '@/ui/canvas/agent/creativePartnerSelectionContext';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { CREATIVE_ASSIGNMENT_COMPILER_V1 } from '@/lib/automation/agent/creativePartner/ownedGraphCompiler';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentRegionFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentNativeIdsV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativePartnerKeepPreparationV1, CreativePartnerKeepTicketV1, CreativePartnerResourceOwnerV1 } from './creativePartnerNativePorts';
import { createCreativePartnerNativeKeepV1, type CreativePartnerNativeKeepPortsV1 } from './creativePartnerNativeKeep';
import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import type { LayerResourceSnapshot } from '@/engine/ResourceManager';
import type { Compositor } from '@/engine/Compositor';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { createCreativePartnerFrozenReferenceResourceOwnerV1 } from './creativePartnerNativeResources';

async function harness(overrides: Partial<CreativePartnerNativeKeepPortsV1> = {}, selected = false, dimensions = { width: 9, height: 5 }, origin: 'local' | 'model' = 'local') {
  const { width, height } = dimensions;
  const document = createDocument({ id: 'document-1', name: 'Photo', width, height,
    layers: [createRasterLayer({ id: 'base', name: 'Base', width, height })], activeLayerId: 'base' });
  if (selected) document.selection = { id: 'area', width, height, feather: 0,
    bounds: { x: 0, y: 0, w: Math.floor(width / 2), h: height }, data: new Float32Array(width * height).fill(1) };
  const compiler = selected ? createCreativePartnerSelectionNeutralCompilerV1(CREATIVE_ASSIGNMENT_COMPILER_V1) : CREATIVE_ASSIGNMENT_COMPILER_V1;
  useEditorStore.getState().setDocument(document);
  const initialAttempt = creativeAssignmentAttemptFixtureV1();
  const attempt = { ...initialAttempt, origin, source: { ...initialAttempt.source, width, height } };
  const draft = (await createCreativeAssignmentDraftV1({ assignmentId: attempt.assignmentId, branchId: 'branch-1', parentBranchId: null,
    intentRevision: 1, graph: { version: 'creative-assignment-graph-v1', sourceDigest: attempt.source.sourceDigest,
      operations: [{ instanceId: 'temperature', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille: 100, tintPermille: 0 }], regions: [], protection: null } }))!;
  const ids: CreativeAssignmentNativeIdsV1 = { strategy: 'masked-adjustment-v1', regionAdjustments: [], protectionLayerId: null, adjustmentLayerId: null, baseLayerId: 'base', globalEffects: [{ instanceId: 'temperature', effectId: 'preview-temperature' }] };
  const compileInput = { sourceDocument: document, anchorDocument: document, graph: draft.graph, ownedIds: ids, regions: [] };
  const preview = compiler.compile(compileInput); if (preview.code !== 'compiled') throw new Error(preview.reason);
  const controller = new AbortController();
  const review = { reviewId: 'review-1', branchId: 'branch-1', graphDigest: draft.graphDigest, source: attempt.source, finalFrameId: 'frame-1', proofDigests: ['a'.repeat(64)], destination: 'active-document' as const, count: 1 as const };
  const p: CreativePartnerKeepPreparationV1 = { review, attempt, draft, compileInput, preview, previewIds: ids,
    commitIds: { ...ids, globalEffects: [{ instanceId: 'temperature', effectId: 'kept-temperature' }] },
    anchor: { document, history: useEditorStore.getState().history, renderer: {}, bridge: {}, documentEpoch: 1, contextGeneration: 1 }, masks: [], signal: controller.signal };
  const ticket = { token: {} };
  const entries = new WeakMap<object, CreativePartnerKeepPreparationV1>([[ticket.token, p]]);
  const ports: CreativePartnerNativeKeepPortsV1 = { compiler,
    claim: t => { const found = entries.get(t.token); entries.delete(t.token); return found ?? null; }, isCurrent: () => true,
    releasePreview: vi.fn(() => true), resources: () => null, onRecovery: vi.fn(), onPublication: vi.fn(),
    gate: { runExclusive: async action => action() }, ...overrides };
  return { p, ports, ticket, controller, document, keep: createCreativePartnerNativeKeepV1(ports) };
}
afterEach(() => useEditorStore.getState().setDocument(null));

describe('Creative Partner exact native Keep ticket', () => {
  it.each([['local', true], ['model', true], ['local', false]] as const)('budgets the unchanged large selection only for a verified local Keep (%s, verified=%s)', async (origin, verified) => {
    const h = await harness({ documentModel: creativePartnerDocumentModelV1, ...(verified ? { verifyKept: async () => true } : {}) }, true, { width: 4097, height: 4097 }, origin);
    const selection = h.document.selection;
    const result = await h.keep(h.ticket);
    const allowed = origin === 'local' && verified;
    expect(result.code).toBe(allowed ? 'committed' : 'refused');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(allowed ? 1 : 0);
    expect(useEditorStore.getState().document?.selection).toBe(selection);
    if (allowed) { useEditorStore.getState().undo(); expect(useEditorStore.getState().document?.layers).toEqual(h.document.layers); }
  });
  it('rejects in-place large selection mutation during asynchronous kept verification', async () => {
    const h = await harness({ documentModel: creativePartnerDocumentModelV1, verifyKept: async preparation => {
      await Promise.resolve(); preparation.anchor.document.selection!.data[0] = 0; return true;
    } }, true, { width: 4097, height: 4097 });
    expect((await h.keep(h.ticket)).code).toBe('refused');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().document).toBe(h.document);
  });

  it('awaits kept-result verification when no host publication wrapper is configured', async () => {
    const verifyKept = vi.fn(async () => { await Promise.resolve(); return true; });
    const h = await harness({ verifyKept });
    expect((await h.keep(h.ticket)).code).toBe('committed');
    expect(verifyKept).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(h.ports.onPublication).toHaveBeenCalledOnce();
  });

  it('rebuilds the closed graph, publishes once and records one reversible command', async () => {
    const h = await harness(); const result = await h.keep(h.ticket);
    expect(result.code).toBe('committed');
    if (result.code !== 'committed') throw new Error('missing publication');
    expect(result.recoveryRequired).toBe(false); expect(result.checkpoint).not.toBeNull();
    const state = useEditorStore.getState(); expect(state.history.undoStack).toHaveLength(1);
    expect(state.document!.layers[0]!.effects[0]!.id).toBe('kept-temperature');
    expect(h.document.layers[0]!.effects).toHaveLength(0);
    state.undo(); expect(useEditorStore.getState().document!.layers[0]!.effects).toHaveLength(0);
    useEditorStore.getState().redo(); expect(useEditorStore.getState().document!.layers[0]!.effects).toHaveLength(1);
    expect(await h.keep(h.ticket)).toEqual({ code: 'refused', reason: 'publication-refused' });
  });
  it('does not accept a cloned token or caller-chosen after-document', async () => {
    const h = await harness(); expect(await h.keep({ token: {} })).toEqual({ code: 'refused', reason: 'publication-refused' });
    h.p.preview.document.layers[0]!.name = 'Injected';
    expect(await h.keep(h.ticket)).toEqual({ code: 'refused', reason: 'stale-frame' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
  it('consumes a stale queued attempt without publication', async () => {
    const h = await harness({ gate: { runExclusive: async action => { useEditorStore.getState().setDocument(null); return action(); } } });
    expect((await h.keep(h.ticket)).code).toBe('refused');
    expect(await h.keep(h.ticket)).toEqual({ code: 'refused', reason: 'publication-refused' });
    expect(h.ports.releasePreview).not.toHaveBeenCalled();
  });
  it('rejects alias mutation introduced after rebuilding', async () => {
    const state: { preparation: CreativePartnerKeepPreparationV1 | null } = { preparation: null };
    const h = await harness({ resources: () => { state.preparation!.preview.document.name = 'Changed while preparing'; return null; } }); state.preparation = h.p;
    expect(await h.keep(h.ticket)).toEqual({ code: 'refused', reason: 'stale-frame' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
  it('records an exact commit even when Stop arrives in its synchronous observer', async () => {
    const state: { stop: AbortController | null } = { stop: null }; const h = await harness({ onPublication: () => state.stop!.abort() }); state.stop = h.controller;
    const result = await h.keep(h.ticket); expect(result.code).toBe('committed');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1); expect(h.ports.onRecovery).not.toHaveBeenCalled();
  });
  it('quarantines failed partial resource cleanup and never publishes', async () => {
    const owner: CreativePartnerResourceOwnerV1 = { retainedMemoryBytes: 0, prepare: () => false, verifyInstalled: () => false,
      rollbackUnpublished: () => false, undo: () => undefined, redo: () => undefined, disposeRetainedData: vi.fn(), isBlocked: () => true };
    const h = await harness({ resources: () => owner }); expect(await h.keep(h.ticket)).toEqual({ code: 'uncertain' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0); expect(h.ports.onRecovery).toHaveBeenCalledOnce();
    expect(owner.disposeRetainedData).not.toHaveBeenCalled();
  });
  it('keeps arbitrary adapter callers outside the private claim registry', async () => {
    const compiler = { compile: vi.fn(), matchesPreparedGraph: vi.fn() };
    const h = await harness({ compiler });
    expect((await h.keep({ token: Object.freeze({}) } as CreativePartnerKeepTicketV1)).code).toBe('refused');
    expect(compiler.compile).not.toHaveBeenCalled();
  });
});


function ownerFixture() {
  let installed = false;
  const owner: CreativePartnerResourceOwnerV1 = { retainedMemoryBytes: 16,
    prepare: vi.fn(() => { installed = true; return true; }), verifyInstalled: () => installed,
    rollbackUnpublished: vi.fn(() => { installed = false; return true; }),
    undo: () => { installed = false; }, redo: () => { installed = true; }, disposeRetainedData: vi.fn(), isBlocked: () => false };
  return owner;
}

describe('native resource settlement inside final context transaction', () => {
  it('retains before resources until the active context callback and publishes synchronously there', async () => {
    const owner = ownerFixture(); let contextActive = false;
    const originalPrepare = owner.prepare;
    owner.prepare = vi.fn(() => { expect(contextActive).toBe(true); return originalPrepare(); });
    const h = await harness({ resources: () => owner, onPublication: () => { expect(contextActive).toBe(true); },
      async withPublication(_preparation, action) {
        expect(owner.prepare).not.toHaveBeenCalled(); await Promise.resolve(); expect(owner.prepare).not.toHaveBeenCalled();
        contextActive = true; action(); contextActive = false;
      } });
    expect((await h.keep(h.ticket)).code).toBe('committed'); expect(owner.prepare).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });
  it('closes the resource action when context validation declines publication', async () => {
    const owner = ownerFixture(); let delayed: (() => unknown) | null = null;
    const h = await harness({ resources: () => owner, withPublication(_p, action) { delayed = action; } });
    expect((await h.keep(h.ticket)).code).toBe('refused');
    (delayed as unknown as () => unknown)(); expect(owner.prepare).not.toHaveBeenCalled();
    expect(owner.disposeRetainedData).toHaveBeenCalledOnce(); expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
  it('refuses an action the host queued in a microtask after its transaction returned', async () => {
    const owner = ownerFixture(); let ran = false; let late: unknown = 'not-run';
    const h = await harness({ resources: () => owner,
      withPublication(_preparation, action) { queueMicrotask(() => { ran = true; late = action(); }); return undefined; } });
    expect((await h.keep(h.ticket)).code).toBe('refused');
    // The host transaction has already returned: the late action installs nothing and publishes nothing.
    expect(ran).toBe(true); expect(late).toBeUndefined();
    expect(owner.prepare).not.toHaveBeenCalled(); expect(h.ports.onPublication).not.toHaveBeenCalled();
    expect(owner.disposeRetainedData).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().document).toBe(h.document);
  });
  it('does not enter resources when Stop arrives during context validation', async () => {
    const owner = ownerFixture(); const state: { stop: AbortController | null } = { stop: null };
    const h = await harness({ resources: () => owner, async withPublication(_p, action) { await Promise.resolve(); state.stop!.abort(); action(); } }); state.stop = h.controller;
    expect((await h.keep(h.ticket)).code).toBe('refused'); expect(owner.prepare).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});


describe('structural document models at Keep', () => {
  it('keeps the exact selection plane and all structural document fields', async () => {
    const model = vi.fn(creativePartnerDocumentModelV1);
    const h = await harness({ documentModel: model }, true);
    const selection = h.document.selection;
    expect((await h.keep(h.ticket)).code).toBe('committed');
    expect(model).toHaveBeenCalled();
    expect(useEditorStore.getState().document!.selection).toBe(selection);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });
  it('refuses a compiled-document change while the publication context is checked', async () => {
    let built: import('@/model/Document').Document | null = null;
    const h = await harness({ documentModel: creativePartnerDocumentModelV1,
      resources: (_p, result) => { built = result.document; return null; },
      withPublication(_p, action) { built!.name = 'Changed compiled document'; return action(); },
    }, true);
    expect((await h.keep(h.ticket)).code).toBe('refused');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(h.ports.onPublication).not.toHaveBeenCalled();
  });
  it.each(['plane', 'metadata', 'compiled'] as const)('refuses a changed %s during publication validation', async kind => {
    const h = await harness({ documentModel: creativePartnerDocumentModelV1,
      withPublication(p, action) {
        if (kind === 'plane') p.anchor.document.selection!.data = p.anchor.document.selection!.data.slice();
        else if (kind === 'metadata') p.anchor.document.selection!.feather = 2;
        else p.preview.document.layers[0]!.name = 'Changed after proof';
        return action();
      },
    }, true);
    expect((await h.keep(h.ticket)).code).toBe('refused');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(h.ports.onPublication).not.toHaveBeenCalled();
  });
});


it('keeps withPublication callbacks synchronous across asynchronous kept verification and re-checks context at commit', async () => {
  const verifyKept = vi.fn(async () => { await Promise.resolve(); return true; });
  const withPublication = vi.fn(async (_preparation: CreativePartnerKeepPreparationV1, action: () => unknown) => {
    await Promise.resolve();
    const value = action();
    if (value !== null && (typeof value === 'object' || typeof value === 'function') && 'then' in value) {
      throw new Error('A project-context commit tail must be synchronous.');
    }
    return { status: 'action-ran', value };
  });
  const h = await harness({ verifyKept, withPublication });
  expect((await h.keep(h.ticket)).code).toBe('committed');
  expect(verifyKept).toHaveBeenCalledOnce();
  expect(withPublication).toHaveBeenCalledOnce();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
});

it('rolls back prepared resources if project context becomes stale during asynchronous kept verification', async () => {
  const owner = ownerFixture();
  let contextCurrent = true;
  const verifyKept = vi.fn(async () => { await Promise.resolve(); contextCurrent = false; return true; });
  const withPublication = vi.fn(async (_preparation: CreativePartnerKeepPreparationV1, action: () => unknown) => {
    await Promise.resolve();
    const value = contextCurrent ? action() : undefined;
    if (value !== null && (typeof value === 'object' || typeof value === 'function') && 'then' in value) {
      throw new Error('A project-context commit tail must be synchronous.');
    }
    return contextCurrent ? { status: 'action-ran', value } : { status: 'stale' };
  });
  const h = await harness({
    resources: () => owner,
    verifyKept,
    withPublication,
  });
  expect((await h.keep(h.ticket)).code).toBe('refused');
  expect(withPublication).toHaveBeenCalledTimes(2);
  expect(owner.prepare).toHaveBeenCalledOnce();
  expect(verifyKept).toHaveBeenCalledOnce();
  expect(owner.rollbackUnpublished).toHaveBeenCalledOnce();
  expect(owner.disposeRetainedData).toHaveBeenCalledOnce();
  expect(h.ports.onPublication).not.toHaveBeenCalled();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});

it('closes publication when a non-awaiting context defers its synchronous callback', async () => {
  const verifyKept = vi.fn(async () => true);
  const h = await harness({ verifyKept, withPublication(_preparation, action) { void Promise.resolve().then(action); } });
  expect((await h.keep(h.ticket)).code).toBe('refused');
  expect(verifyKept).toHaveBeenCalledOnce();
  await Promise.resolve();
  expect(h.ports.onPublication).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(h.document);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});

it('prechecks project context before prepareAsync, commits synchronously after verifyKept, and rolls back if prepareAsync fails', async () => {
  const order: string[] = [];
  let installed = false;
  const owner: CreativePartnerResourceOwnerV1 = {
    retainedMemoryBytes: 16,
    prepare: vi.fn(() => { order.push('prepare-sync'); installed = true; return true; }),
    prepareAsync: vi.fn(async () => { order.push('prepare-async-start'); await Promise.resolve(); order.push('prepare-async-done'); installed = true; return true; }),
    verifyInstalled: () => installed,
    rollbackUnpublished: vi.fn(() => { installed = false; return true; }),
    undo: () => { installed = false; },
    redo: () => { installed = true; },
    disposeRetainedData: vi.fn(),
    isBlocked: () => false,
  };
  const verifyKept = vi.fn(async () => { order.push('verify-kept'); await Promise.resolve(); return true; });
  let phase = 0;
  const withPublication = vi.fn(async (_preparation: CreativePartnerKeepPreparationV1, action: () => unknown) => {
    phase += 1;
    order.push(`context-${phase}`);
    await Promise.resolve();
    const value = action();
    return { status: 'action-ran', value };
  });
  const h = await harness({ resources: () => owner, verifyKept, withPublication });
  expect((await h.keep(h.ticket)).code).toBe('committed');
  expect(owner.prepare).not.toHaveBeenCalled();
  expect(owner.prepareAsync).toHaveBeenCalledOnce();
  expect(order).toEqual(['context-1', 'prepare-async-start', 'prepare-async-done', 'verify-kept', 'context-2']);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

  const rejectedOwner: CreativePartnerResourceOwnerV1 = {
    ...ownerFixture(),
    prepareAsync: vi.fn(async () => { await Promise.resolve(); return false; }),
  };
  const rejected = await harness({ resources: () => rejectedOwner, verifyKept: vi.fn(async () => true) });
  expect((await rejected.keep(rejected.ticket)).code).toBe('refused');
  expect(rejectedOwner.rollbackUnpublished).toHaveBeenCalledOnce();
  expect(rejectedOwner.disposeRetainedData).toHaveBeenCalledOnce();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});

describe('creativePartnerNativeKeepTransfer', () => {
  function harness(ownership?: 'transfer') {
    const fixture = creativeAssignmentRegionFixtureV1();
    const alpha8 = Uint8Array.from({ length: 45 }, (_, i) => [0, 255, 32, 170, 0, 85, 255][i % 7]!);
    const region = { ...fixture, maskDigest: reviewedSelectionAlpha8DigestV1(9, 5, alpha8)! };
    const layer = createRasterLayer({ id: 'mask-only', name: 'Area', width: 9, height: 5 }); layer.hasMask = true;
    const reference: RawTextureSnapshot = { version: 1, role: 'resource-color', origin: 'webgl-lower-left', width: 9, height: 5, storage: 'rgba8',
      data: Uint8Array.from({ length: 180 }, (_, index) => index % 4 === 3 ? 255 : index % 231) };
    let present = false; let generation = 0; let uploaded: Float32Array | null = null;
    const restored: RawTextureSnapshot[] = [];
    const renderer = { resources: { isLayerResourcePaged: () => false },
      captureLayerHistoryResourceProof: () => { const seen = generation; return () => present && seen === generation; },
      layerResourceAbsent: () => !present, deepColorReadbackSupported: () => false,
      restoreLayerResourceSnapshotChecked: (snapshot: LayerResourceSnapshot) => { present = true; generation++; restored.push(snapshot.source); },
      captureLayerResourceWitness: () => ({}), layerResourceWitnessMatches: () => present } as unknown as Compositor;
    const bridge = { createMask: vi.fn(() => { present = true; generation++; }),
      uploadMask: vi.fn((_id: string, _w: number, _h: number, data: Float32Array) => { uploaded = data.slice(); generation++; }),
      readMaskPixels: () => ({ width: 9, height: 5, data: Uint8Array.from({ length: 180 }, (_, i) => i % 4 === 3 ? 255 : Math.round(uploaded![(4 - Math.floor(i / 36)) * 9 + Math.floor(i / 4) % 9]! * 255)) }),
      disposeLayer: vi.fn(() => { present = false; uploaded = null; generation++; }) } as unknown as LayerResourceBridge;
    const owner = createCreativePartnerFrozenReferenceResourceOwnerV1({ layer, mask: { region, alpha8 }, renderer, bridge, sourceIsCurrent: () => true,
      bridgeIsCurrent: () => true, onRecovery: () => {}, reference, ...(ownership ? { referenceOwnership: ownership } : {}) })!;
    return { owner, reference, restored };
  }

  describe('frozen-reference owner reference ownership', () => {
    it('copies the reference by default: a later write to the caller snapshot does not reach the restored bytes', () => {
      const h = harness(); const expected = structuredClone(h.reference);
      expect(h.owner).not.toBeNull(); h.reference.data.fill(0);
      expect(h.owner.prepare()).toBe(true); expect(h.restored[0]).toEqual(expected); expect(h.restored[0]).not.toBe(h.reference);
    });
    it('keeps the very same snapshot object, with no structuredClone of it, when the caller transfers it', () => {
      const spy = vi.spyOn(globalThis, 'structuredClone');
      const h = harness('transfer');
      const copiedReference = spy.mock.calls.filter(([value]) => (value as { data?: unknown } | null)?.data === h.reference.data).length;
      spy.mockRestore();
      expect(copiedReference).toBe(0);
      expect(h.owner.retainedMemoryBytes).toBe(225);
      expect(h.owner.prepare()).toBe(true);
      expect(h.restored[0]).toBe(h.reference);
      expect(h.owner.verifyInstalled()).toBe(true);
    });
  });
});
