import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { DOCUMENT_BYTE_ADMISSION_CEILING_BYTES } from '@/lib/document/documentByteAdmission';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { createCreativeRegionRegistryV1 } from '@/lib/automation/agent/creative/regions/reviewedRegion';
import { buildCreativeInitialDocumentV1 } from './candidateInitialDocumentV1';
import { buildCreativeCorrectionDocumentV1, creativeCorrectionCommitMatchesPreviewV1 } from './candidateCorrectionDocumentV1';
import { executeCreativeCorrectionKeepV1, type CreativeCorrectionKeepInputV1, type CreativeCorrectionKeepPortsV1 } from './creativeCorrectionKeepExecution';
import type { CreativeCandidateRecordV1, CreativeCorrectionDocumentInputV1, CreativePreservationProofBindingV1 } from './creativeSessionTypes';

beforeEach(() => { useEditorStore.getState().setDocument(null); });

function fixture() {
  const source = createDocument({ id: 'photo', name: 'Photo', width: 2, height: 2,
    layers: [createRasterLayer({ id: 'base', name: 'Photo', width: 2, height: 2 })], activeLayerId: 'base' });
  useEditorStore.getState().setDocument(source);
  const reference = buildCreativeInitialDocumentV1({ sourceDocument: source, sourceLayerId: 'base', ownedEffectId: 'warm', intent: { kind: 'initial', templateId: 'cc-warm-evening-v1' } });
  if (!reference.ok) throw new Error('reference refused');
  const q = new Uint8Array([0, 64, 128, 255]);
  const sourceStamp = { documentId: source.id, revision: source.revision, generation: 1, resourceGeneration: 1, snapshotId: 'snapshot' };
  const accepted = { approvedAlpha8: q, resourceGeneration: 1,
    binding: { acceptanceId: 'region', referenceCandidateId: 'reference', source: sourceStamp, width: 2, height: 2,
      maskDigest: reviewedSelectionAlpha8DigestV1(2, 2, q)!, sourceGridMapping: 'identity-v1' as const } };
  const regions = createCreativeRegionRegistryV1(); const region = regions.registerRegion(accepted)!;
  const map = new Map<string, { mask: Uint8Array | null; pixels: number[]; generation: number }>();
  map.set('base', { mask: null, pixels: [.000123, .45231, .87654, 1], generation: 1 });
  let generation = 1;
  let fault: string | null = null;
  let disposalFailures = 0;
  let admission = true;
  const fail = (at: string) => { if (fault === at) { fault = null; throw new Error(at); } };
  const bridge = {
    copyLayerChecked: vi.fn((from: string, to: string) => { map.set(to, { mask: null, pixels: [...map.get(from)!.pixels], generation: ++generation }); fail('copy'); return true; }),
    createMask: vi.fn(() => { map.get('kept-top')!.mask = new Uint8Array(4); fail('create'); }),
    uploadMask: vi.fn((_id: string, _w: number, _h: number, data: Float32Array) => { map.get('kept-top')!.mask = Uint8Array.from(data, v => Math.round(v * 255)); fail('upload'); }),
    readMaskPixels: vi.fn(() => { fail('read'); const data = new Uint8Array(16); const mask = map.get('kept-top')!.mask!;
      [2, 3, 0, 1].forEach((index, dest) => { data[dest * 4] = mask[index]!; data[dest * 4 + 3] = 255; });
      return { width: 2, height: 2, data }; }),
    disposeLayer: vi.fn((id: string) => { if (disposalFailures) { disposalFailures--; map.get(id)!.mask = null; throw new Error('partial'); } map.delete(id); }),
  };
  const resourceWitnesses = new WeakMap<object, number>();
  const recovery = vi.fn();
  let active: { input: CreativeCorrectionKeepInputV1; proof: CreativePreservationProofBindingV1; history: ReturnType<typeof useEditorStore.getState>['history']; consumed: boolean };
  const ports: CreativeCorrectionKeepPortsV1 = {
    regions,
    host: {
      captureSourceHead: () => active.input.head,
      sourceHeadIsCurrent: head => head === active.input.head && useEditorStore.getState().document === active.input.derivation.currentDocument && useEditorStore.getState().history === active.history,
      showCandidate: async () => active.input.frame,
      displayedCandidateIsCurrent: (frame, head, id, seq) => frame === active.input.frame && head === active.input.head
        && id === active.input.candidate.identity.candidateId && seq === active.input.candidate.identity.sequence && !active.consumed,
      displayedCandidateMatchesDocument: (frame, document) => frame === active.input.frame && document === active.input.previewDocument,
      releaseForKeep: (frame, head) => frame === active.input.frame && head === active.input.head && !active.consumed ? { kind: 'creative-keep-frame-release-v1', token: active.input.frame.token } : null,
      consumeKeepRelease: release => { if (release.token !== active.input.frame.token || active.consumed) return false; active.consumed = true; return true; },
    },
    preservation: {
      resolvePreservationProof: handle => handle === active.input.preservationProof ? active.proof : null,
      preservationProofIsCurrent: (handle, proof) => handle === active.input.preservationProof && proof === active.proof,
    },
    buildCorrectionDocument: buildCreativeCorrectionDocumentV1,
    commitMatchesPreview: creativeCorrectionCommitMatchesPreviewV1,
    admissionIsCurrent: () => admission,
    onRecovery: recovery,
    gate: new AutomationExecutionGate({ fallbackMode: 'test-fifo' }),
    resources: {
      getBridge: () => bridge,
      sourceResourcesAreCurrent: () => map.get('base')?.generation === 1,
      resourceAbsent: id => !map.has(id),
      captureCorrectionWitness: id => { const token = {}; resourceWitnesses.set(token, map.get(id)!.generation); return token; },
      correctionWitnessIsCurrent: token => resourceWitnesses.get(token) === map.get('kept-top')?.generation && !!map.get('kept-top')?.mask,
      onRecovery: recovery,
    },
  };
  const request = (temperaturePermille = 80): CreativeCorrectionKeepInputV1 => {
    const current = useEditorStore.getState().document!;
    const first = current.layers.length === 1;
    const sequence = first ? 1 : 2;
    const pair = { baseLayerId: 'base', baseEffectId: 'warm', correctionLayerId: 'kept-top', correctionEffectId: 'kept-effect' };
    const previewPair = first ? { ...pair, correctionLayerId: 'preview-top', correctionEffectId: 'preview-effect' } : pair;
    const intent = { kind: 'correction' as const, target: 'region' as const, preservation: 'keep-complement' as const,
      temperaturePermille, tint: 0 as const, semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: first ? 'reference' : 'candidate-1', referenceCandidateId: 'reference' };
    const derivation: CreativeCorrectionDocumentInputV1 = { currentDocument: current, referenceDocument: reference.document, ownership: pair, intent, region: accepted.binding };
    const preview = buildCreativeCorrectionDocumentV1({ ...derivation, ownership: previewPair });
    if (!preview.ok) throw new Error('preview refused: ' + preview.code);
    const candidate: CreativeCandidateRecordV1 = {
      identity: { sessionId: 'session', candidateId: 'candidate-' + sequence, parentCandidateId: intent.parentCandidateId, referenceCandidateId: 'reference', source: { ...sourceStamp, revision: current.revision }, intentRevision: sequence, sequence },
      intent, recipeDigest: 'recipe-' + sequence, region: accepted.binding,
      ownership: { semanticEditId: 'edit', referenceCandidateId: 'reference', operation: 'color-temperature', ...previewPair, regionAcceptanceId: 'region', nodeFingerprint: 'node-' + sequence, status: 'candidate' },
    };
    const input: CreativeCorrectionKeepInputV1 = { head: { kind: 'creative-source-head-v1', token: {} }, frame: { kind: 'creative-displayed-candidate-v1', token: {} },
      candidate, previewDocument: preview.document, previewOwnership: previewPair, derivation, region,
      preservationProof: { kind: 'creative-preservation-proof-v1', token: {} }, actionDigest: 'a'.repeat(64) };
    active = { input, history: useEditorStore.getState().history, consumed: false,
      proof: { candidate: candidate.identity, recipeDigest: candidate.recipeDigest, referenceRecipeDigest: 'reference-recipe', referenceCandidateId: 'reference', parentCandidateId: intent.parentCandidateId, regionAcceptanceId: 'region', maskDigest: accepted.binding.maskDigest, rendererGeneration: 1, proofDigest: 'proof' } };
    return input;
  };
  return { source, request, ports, map, bridge, recovery, region, regions,
    fault: (value: string) => { fault = value; }, disposalFailures: (value: number) => { disposalFailures = value; },
    revokeAdmission: () => { admission = false; },
  };
}

describe('one exact creative correction Keep', () => {
  it('publishes one complete graph, revision and checkpoint, then native Undo/Redo restores resources', async () => {
    const f = fixture(); const input = f.request(); const beforeHistory = useEditorStore.getState().history;
    const result = await executeCreativeCorrectionKeepV1(input, f.ports);
    expect(result.code).toBe('committed'); if (result.code !== 'committed') throw new Error('not committed');
    expect(result.checkpoint).not.toBeNull(); expect(result.recoveryRequired).toBe(false);
    expect(result.publication.published.revision).toBe(f.source.revision + 1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(beforeHistory.undoStack.length + 1);
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(4);
    expect(useEditorStore.getState().document!.layers.map(layer => [layer.id, layer.effects[0]!.params.temperature])).toEqual([['base', .18], ['kept-top', .08]]);
    expect(f.map.has('preview-top')).toBe(false);
    useEditorStore.getState().undo(); expect(useEditorStore.getState().document).toBe(f.source); expect(f.map.has('kept-top')).toBe(false);
    useEditorStore.getState().redo(); expect(useEditorStore.getState().document!.layers).toEqual(result.publication.published.layers);
    expect(f.map.get('kept-top')!.mask).toEqual(new Uint8Array([128, 255, 0, 64]));
  });

  it('makes later Keeps model-only, retaining one pair and original base while each remains undoable', async () => {
    const f = fixture(); await executeCreativeCorrectionKeepV1(f.request(), f.ports);
    const first = useEditorStore.getState().document!;
    const result = await executeCreativeCorrectionKeepV1(f.request(-60), f.ports);
    expect(result.code).toBe('committed'); expect(f.bridge.copyLayerChecked).toHaveBeenCalledTimes(1);
    expect(f.bridge.uploadMask).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().document!.layers.map(layer => [layer.id, layer.effects[0]!.id, layer.effects[0]!.params.temperature])).toEqual([['base', 'warm', .18], ['kept-top', 'kept-effect', -.06]]);
    useEditorStore.getState().undo(); expect(useEditorStore.getState().document).toBe(first); expect(f.map.has('kept-top')).toBe(true);
    useEditorStore.getState().undo(); expect(useEditorStore.getState().document).toBe(f.source); expect(f.map.has('kept-top')).toBe(false);
  });

  it.each(['copy', 'create', 'upload', 'read'])('a failed initial %s leaves no graph/history/resource', async fault => {
    const f = fixture(); const input = f.request(); const history = useEditorStore.getState().history; f.fault(fault);
    expect((await executeCreativeCorrectionKeepV1(input, f.ports)).code).toBe('refused');
    expect(useEditorStore.getState().document).toBe(f.source); expect(useEditorStore.getState().history).toBe(history); expect(f.map.has('kept-top')).toBe(false);
  });

  it.each(['copy', 'create', 'upload', 'read'])('a failed Redo %s compensates resources without moving History', async fault => {
    const f = fixture(); await executeCreativeCorrectionKeepV1(f.request(), f.ports); useEditorStore.getState().undo();
    const history = useEditorStore.getState().history; f.fault(fault);
    expect(() => useEditorStore.getState().redo()).toThrow(); expect(useEditorStore.getState().history).toBe(history);
    expect(useEditorStore.getState().document).toBe(f.source); expect(f.map.has('kept-top')).toBe(false);
    useEditorStore.getState().redo(); expect(f.map.has('kept-top')).toBe(true);
  });

  it('compensates partial Undo disposal before leaving the cursor at the committed graph', async () => {
    const f = fixture(); await executeCreativeCorrectionKeepV1(f.request(), f.ports);
    const document = useEditorStore.getState().document; const history = useEditorStore.getState().history; f.disposalFailures(1);
    expect(() => useEditorStore.getState().undo()).toThrow(); expect(useEditorStore.getState().document).toBe(document); expect(useEditorStore.getState().history).toBe(history);
    expect(f.map.get('kept-top')!.mask).toEqual(new Uint8Array([128, 255, 0, 64])); expect(f.recovery).not.toHaveBeenCalled();
  });

  it('does not allocate for forged frame/proof, revoked region, or mismatched displayed graph', async () => {
    const f = fixture(); const input = f.request();
    expect((await executeCreativeCorrectionKeepV1({ ...input, frame: { ...input.frame } }, f.ports)).code).toBe('refused');
    expect((await executeCreativeCorrectionKeepV1({ ...input, preservationProof: { ...input.preservationProof } }, f.ports)).code).toBe('refused');
    const wrong = structuredClone(input.previewDocument); wrong.layers[1]!.effects[0]!.params.temperature = .09;
    expect((await executeCreativeCorrectionKeepV1({ ...input, previewDocument: wrong }, f.ports)).code).toBe('refused');
    f.regions.revokeRegion(f.region); expect((await executeCreativeCorrectionKeepV1(input, f.ports)).code).toBe('refused');
    expect(f.bridge.copyLayerChecked).not.toHaveBeenCalled();
  });

  it.each(['region', 'proof', 'after-model'])('refuses reentrant %s drift during resource allocation without publication', async drift => {
    const f = fixture(); const input = f.request(); const history = useEditorStore.getState().history;
    let built: ReturnType<typeof buildCreativeCorrectionDocumentV1> | null = null;
    const originalCopy = f.bridge.copyLayerChecked.getMockImplementation()!;
    let proofRevoked = false;
    f.bridge.copyLayerChecked.mockImplementation((from, to) => {
      const result = originalCopy(from, to);
      if (drift === 'region') f.regions.revokeRegion(f.region);
      if (drift === 'proof') proofRevoked = true;
      if (drift === 'after-model' && built?.ok) built.document.layers[1]!.effects[0]!.params.temperature = .9;
      return result;
    });
    const result = await executeCreativeCorrectionKeepV1(input, { ...f.ports,
      preservation: { ...f.ports.preservation, resolvePreservationProof: handle => proofRevoked ? null : f.ports.preservation.resolvePreservationProof(handle) },
      buildCorrectionDocument: derivation => { built = buildCreativeCorrectionDocumentV1(derivation); return built; },
    });
    expect(result.code).toBe('refused');
    expect(useEditorStore.getState().document).toBe(f.source); expect(useEditorStore.getState().history).toBe(history);
    expect(f.map.has('kept-top')).toBe(false); expect(f.recovery).not.toHaveBeenCalled();
  });

  it('consumes one gesture once, including concurrent double activation', async () => {
    const f = fixture(); const input = f.request();
    const results = await Promise.all([executeCreativeCorrectionKeepV1(input, f.ports), executeCreativeCorrectionKeepV1(input, f.ports)]);
    expect(results.map(result => result.code)).toEqual(['committed', 'refused']); expect(f.bridge.copyLayerChecked).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('refuses ABA source and Stop while waiting for the acquired fence', async () => {
    const f = fixture(); const input = f.request(); let release!: () => void;
    const gate = new AutomationExecutionGate({ fallbackMode: 'test-fifo' });
    const holder = gate.runExclusive(() => new Promise<void>(resolve => { release = resolve; }));
    await Promise.resolve(); await Promise.resolve();
    const controller = new AbortController(); const pending = executeCreativeCorrectionKeepV1({ ...input, signal: controller.signal }, { ...f.ports, gate });
    controller.abort(); release(); await holder;
    expect(await pending).toMatchObject({ code: 'refused', reason: 'cancelled' });
    useEditorStore.getState().setDocument({ ...f.source });
    expect(await executeCreativeCorrectionKeepV1(input, f.ports)).toMatchObject({ code: 'refused', reason: 'stale-document' }); expect(f.bridge.copyLayerChecked).not.toHaveBeenCalled();
  });

  it('refuses a substituted preview document even when its graph is equal', async () => {
    const f = fixture(); const input = f.request();
    expect(await executeCreativeCorrectionKeepV1({ ...input, previewDocument: { ...input.previewDocument } }, f.ports)).toMatchObject({ code: 'refused', reason: 'preview-mismatch' });
    expect(f.bridge.copyLayerChecked).not.toHaveBeenCalled();
  });

  it('records a commit truthfully if Stop arrives in the synchronous publication observer', async () => {
    const f = fixture(); const input = f.request(); const controller = new AbortController();
    const result = await executeCreativeCorrectionKeepV1({ ...input, signal: controller.signal }, { ...f.ports, onPublication: () => controller.abort() });
    expect(result.code).toBe('committed'); expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('does not free live resources when retained history data is retired', async () => {
    const f = fixture(); await executeCreativeCorrectionKeepV1(f.request(), f.ports);
    useEditorStore.getState().clearHistory(); useEditorStore.getState().clearHistory();
    expect(f.map.has('kept-top')).toBe(true); expect(f.bridge.disposeLayer).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(0);
  });
  it('refuses memory growth before allocating its copied source or mask', async () => {
    const f = fixture();
    useEditorStore.setState({ history: { ...useEditorStore.getState().history, estimatedMemoryBytes: DOCUMENT_BYTE_ADMISSION_CEILING_BYTES } });
    const input = f.request();
    expect(await executeCreativeCorrectionKeepV1(input, f.ports)).toMatchObject({ code: 'refused', reason: 'capacity-refused' });
    expect(f.bridge.copyLayerChecked).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(f.source);
  });

  it('retains possibly published resources when the exact store witness is uncertain', async () => {
    const f = fixture(); const input = f.request();
    const original = useEditorStore.getState().commitCompletedDocumentResourceCommand;
    useEditorStore.setState({ commitCompletedDocumentResourceCommand: (...args) => { original(...args); return null; } });
    try {
      const outcome = await executeCreativeCorrectionKeepV1(input, f.ports);
      expect(outcome.code).toBe('uncertain'); expect(f.map.has('kept-top')).toBe(true);
      expect(f.bridge.disposeLayer).not.toHaveBeenCalled(); expect(f.recovery).toHaveBeenCalledWith(expect.objectContaining({ reason: 'publication-uncertain' }));
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    } finally { useEditorStore.setState({ commitCompletedDocumentResourceCommand: original }); }
  });

});

describe('regional final admission callback', () => {
  it.each(['stop', 'source'])('refuses %s invalidation in the last admission callback', async drift => {
    const f = fixture(); const input = f.request(); const history = useEditorStore.getState().history;
    const controller = new AbortController(); let calls = 0; let sourceCurrent = true;
    const original = f.ports.host.sourceHeadIsCurrent;
    const result = await executeCreativeCorrectionKeepV1({ ...input, signal: controller.signal }, { ...f.ports,
      host: { ...f.ports.host, sourceHeadIsCurrent: head => sourceCurrent && original(head) },
      admissionIsCurrent: () => { if (++calls === 7) { if (drift === 'stop') controller.abort(); else sourceCurrent = false; } return true; },
    });
    expect(calls).toBe(7); expect(result.code).toBe('refused'); expect(useEditorStore.getState().history).toBe(history); expect(f.map.has('kept-top')).toBe(false);
  });
});
