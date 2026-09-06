import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { createCreativeRegionRegistryV1 } from './regions/reviewedRegion';
import { buildCreativeInitialDocumentV1 } from './candidateInitialDocumentV1';
import { buildCreativeCorrectionDocumentV1 } from './candidateCorrectionDocumentV1';
import { buildCreativeInstrumentDocumentV1 } from './instrumentDerivationV1';
import { executeCreativeCandidateKeepV1, type CreativeCandidateKeepInputV1, type CreativeCandidateKeepPortsV1 } from './creativeCandidateKeepExecution';
import type { CreativeCandidateRecordV1, CreativeCorrectionDocumentInputV1, CreativeInstrumentDocumentInputV1,
  CreativeTwoRegionCompositionBindingV1, CreativeTwoRegionCompositionHandleV1, CreativeProvisionalInstrumentV1, CreativeProvisionalInstrumentParentHandleV1 } from './creativeSessionTypes';

beforeEach(() => { useEditorStore.getState().setDocument(null); });
function fixture() {
  const source = createDocument({ id: 'photo', name: 'Photo', width: 2, height: 2,
    layers: [createRasterLayer({ id: 'base', name: 'Photo', width: 2, height: 2 })], activeLayerId: 'base' });
  useEditorStore.getState().setDocument(source);
  const reference = buildCreativeInitialDocumentV1({ sourceDocument: source, sourceLayerId: 'base', ownedEffectId: 'warm', intent: { kind: 'initial', templateId: 'cc-warm-evening-v1' } });
  if (!reference.ok) throw new Error('bad reference');
  const sourceStamp = { documentId: source.id, revision: source.revision, generation: 1, resourceGeneration: 1, snapshotId: 'snapshot' };
  const q = new Uint8Array([0, 64, 128, 255]);
  const binding = { acceptanceId: 'region', referenceCandidateId: 'reference', source: sourceStamp,
    width: 2, height: 2, maskDigest: reviewedSelectionAlpha8DigestV1(2, 2, q)!, sourceGridMapping: 'identity-v1' as const };
  const regions = createCreativeRegionRegistryV1(); const region = regions.registerRegion({ binding, approvedAlpha8: q, resourceGeneration: 1 })!;
  const map = new Map<string, { generation: number; mask: Uint8Array | null }>(); map.set('base', { generation: 1, mask: null });
  let generation = 1;
  const bridge = { copyLayerChecked: vi.fn((_from: string, to: string) => { map.set(to, { generation: ++generation, mask: null }); return true; }),
    createMask: vi.fn(() => { map.get('top')!.mask = new Uint8Array(4); }),
    uploadMask: vi.fn((_id: string, _w: number, _h: number, data: Float32Array) => { map.get('top')!.mask = Uint8Array.from(data, v => Math.round(v * 255)); }),
    readMaskPixels: vi.fn(() => { const data = new Uint8Array(16); const mask = map.get('top')!.mask!;
      [2, 3, 0, 1].forEach((index, dest) => { data[dest * 4] = mask[index]!; data[dest * 4 + 3] = 255; }); return { width: 2, height: 2, data }; }),
    disposeLayer: vi.fn((id: string) => { map.delete(id); }),
  };
  let active: { input: Extract<CreativeCandidateKeepInputV1, { kind: 'light-balance' | 'instrument-correction' | 'provisional-instrument-correction' }>;
    proof: CreativeTwoRegionCompositionBindingV1; history: ReturnType<typeof useEditorStore.getState>['history']; consumed: boolean };
  const proofs = new WeakMap<CreativeTwoRegionCompositionHandleV1, CreativeTwoRegionCompositionBindingV1>();
  const resourceProofs = new WeakMap<object, number>(); const recovery = vi.fn();
  const ports: CreativeCandidateKeepPortsV1 = { admissionIsCurrent: () => true, onRecovery: recovery,
    gate: new AutomationExecutionGate({ fallbackMode: 'test-fifo' }),
    host: { captureSourceHead: () => active.input.head,
      sourceHeadIsCurrent: head => head === active.input.head && useEditorStore.getState().document === active.input.derivation.currentDocument && useEditorStore.getState().history === active.history,
      showCandidate: async () => active.input.frame,
      displayedCandidateIsCurrent: (frame, head, id, seq) => !active.consumed && frame === active.input.frame && head === active.input.head && id === active.input.candidate.identity.candidateId && seq === active.input.candidate.identity.sequence,
      displayedCandidateMatchesDocument: (frame, document) => frame === active.input.frame && document === active.input.previewDocument,
      releaseForKeep: () => active.consumed ? null : { kind: 'creative-keep-frame-release-v1', token: active.input.frame.token },
      consumeKeepRelease: () => { if (active.consumed) return false; active.consumed = true; return true; },
    },
    regional: { regions, composition: { resolveCompositionProof: handle => proofs.get(handle) ?? null,
      compositionProofIsCurrent: (handle, proof) => proofs.get(handle) === proof },
    resources: { getBridge: () => bridge, sourceResourcesAreCurrent: () => map.get('base')?.generation === 1,
      resourceAbsent: id => !map.has(id), captureCorrectionWitness: id => { const token = {}; resourceProofs.set(token, map.get(id)!.generation); return token; },
      correctionWitnessIsCurrent: token => resourceProofs.get(token) === map.get('top')?.generation && !!map.get('top')?.mask, onRecovery: recovery } },
  };
  let seq = 0;
  const request = (kind: 'light-balance' | 'instrument-correction' = 'light-balance', value = 200) => {
    const current = useEditorStore.getState().document!; const first = current.layers.length === 1; seq++;
    const pair = { baseLayerId: 'base', baseEffectId: 'warm', correctionLayerId: 'top', correctionEffectId: 'temperature' };
    const previewPair = first ? { ...pair, correctionLayerId: 'preview-top', correctionEffectId: 'preview-temperature' } : pair;
    const exposure = { insideExposureEffectId: 'inside', outsideExposureEffectId: 'outside' };
    const previewExposure = first ? { ...exposure, insideExposureEffectId: 'preview-inside' } : exposure;
    const commonBinding = { semanticEditId: 'edit', referenceCandidateId: 'reference', parentCandidateId: seq === 1 ? 'reference' : 'candidate-' + (seq - 1), regionAcceptanceId: 'region' };
    const lightIntent = { ...commonBinding, kind: 'light-balance' as const, target: 'both-regions' as const, balanceMillistops: value, liftMillistops: 100 };
    const derivation: CreativeInstrumentDocumentInputV1 = { referenceDocument: reference.document, currentDocument: current,
      ownership: pair, region: binding, intent: lightIntent, ...exposure, temperaturePermille: 80 };
    const correction: CreativeCorrectionDocumentInputV1 = { referenceDocument: reference.document, currentDocument: current,
      ownership: pair, region: binding, intent: { ...commonBinding, kind: 'correction', target: 'region', preservation: 'keep-complement', tint: 0, temperaturePermille: value },
      retainedInstrument: { ...exposure, intent: { ...lightIntent, balanceMillistops: 200 } } };
    const preview = kind === 'light-balance' ? buildCreativeInstrumentDocumentV1({ ...derivation, ownership: previewPair, ...previewExposure })
      : buildCreativeCorrectionDocumentV1(correction);
    if (!preview.ok) throw new Error('preview failed:' + preview.code);
    const candidate: CreativeCandidateRecordV1 = { identity: { sessionId: 'session', candidateId: 'candidate-' + seq,
      parentCandidateId: commonBinding.parentCandidateId, referenceCandidateId: 'reference', source: { ...sourceStamp, revision: current.revision }, intentRevision: seq, sequence: seq },
    intent: kind === 'light-balance' ? lightIntent : correction.intent, regionalTemperaturePermille: kind === 'light-balance' ? 80 : value, recipeDigest: 'recipe-' + seq, region: binding,
    ownership: { semanticEditId: 'edit', referenceCandidateId: 'reference', operation: 'light-balance', ...previewPair,
      regionAcceptanceId: 'region', nodeFingerprint: 'nodes', status: 'candidate', ownedEffects: [
        { role: 'inside-exposure', layerId: previewPair.correctionLayerId, effectId: previewExposure.insideExposureEffectId },
        { role: 'outside-exposure', layerId: 'base', effectId: 'outside' },
      ] } };
    const common = { head: { kind: 'creative-source-head-v1' as const, token: {} }, frame: { kind: 'creative-displayed-candidate-v1' as const, token: {} },
      candidate, previewDocument: preview.document, previewOwnership: previewPair, previewExposure, region, actionDigest: 'a'.repeat(64),
      compositionProof: { kind: 'creative-two-region-composition-v1' as const, token: {} } };
    const input = kind === 'light-balance' ? { ...common, kind, derivation } : { ...common, kind, derivation: correction };
    const proof = { candidate: candidate.identity, recipeDigest: candidate.recipeDigest, referenceCandidateId: 'reference', referenceRecipeDigest: 'original',
      parentCandidateId: commonBinding.parentCandidateId, regionAcceptanceId: 'region', maskDigest: binding.maskDigest,
      insideRecipeDigest: 'inside-' + seq, outsideRecipeDigest: 'outside', rendererGeneration: 1, proofDigest: 'proof-' + seq };
    active = { input, proof, history: useEditorStore.getState().history, consumed: false }; proofs.set(input.compositionProof, proof);
    return input;
  };
  return { source, ports, request, bridge, map, regions, region, recovery,
    installRequest: (input: typeof active.input) => {
      const proof = { ...active.proof, candidate: input.candidate.identity, recipeDigest: input.candidate.recipeDigest,
        parentCandidateId: input.candidate.identity.parentCandidateId!, insideRecipeDigest: 'new-inside', proofDigest: 'child-proof' };
      active = { input, proof, history: useEditorStore.getState().history, consumed: false }; proofs.set(input.compositionProof, proof);
    },
    revokeProof: () => { proofs.delete(active.input.compositionProof); } };
}

describe('checked two-region creative Keep', () => {
  it('publishes a first Light Balance pair once, then native Undo and Redo replay its mask resources', async () => {
    const f = fixture(); const result = await executeCreativeCandidateKeepV1(f.request(), f.ports);
    expect(result.code).toBe('committed'); if (result.code !== 'committed') throw new Error('no commit');
    expect(result.checkpoint).not.toBeNull(); expect(result.recoveryRequired).toBe(false);
    expect(useEditorStore.getState().document!.layers.map(layer => layer.effects.map(effect => effect.params))).toEqual([
      [{ temperature: .18, tint: 0 }, { exposure: -.1, blackLevel: 0 }], [{ temperature: .08, tint: 0 }, { exposure: .3, blackLevel: 0 }],
    ]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1); expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(4);
    useEditorStore.getState().undo(); expect(useEditorStore.getState().document).toBe(f.source); expect(f.map.has('top')).toBe(false);
    useEditorStore.getState().redo(); expect(useEditorStore.getState().document!.layers).toEqual(result.publication.published.layers);
    expect(f.map.get('top')!.mask).toEqual(new Uint8Array([128, 255, 0, 64]));
  });
  it('updates the same Light Balance nodes with a model-only Keep', async () => {
    const f = fixture(); await executeCreativeCandidateKeepV1(f.request(), f.ports);
    const before = useEditorStore.getState().document!;
    expect((await executeCreativeCandidateKeepV1(f.request('light-balance', -300), f.ports)).code).toBe('committed');
    expect(f.bridge.copyLayerChecked).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().document!.layers.map(layer => layer.effects.map(effect => effect.id))).toEqual(before.layers.map(layer => layer.effects.map(effect => effect.id)));
    useEditorStore.getState().undo(); expect(useEditorStore.getState().document).toBe(before);
  });
  it('retains both exposure nodes when warmth is corrected after Light Balance', async () => {
    const f = fixture(); await executeCreativeCandidateKeepV1(f.request(), f.ports);
    const before = useEditorStore.getState().document!;
    const result = await executeCreativeCandidateKeepV1(f.request('instrument-correction', -100), f.ports);
    expect(result.code).toBe('committed'); expect(f.bridge.copyLayerChecked).toHaveBeenCalledTimes(1);
    const after = useEditorStore.getState().document!;
    expect(after.layers[0]).toEqual(before.layers[0]); expect(after.layers[1]!.effects[1]).toEqual(before.layers[1]!.effects[1]);
    expect(after.layers[1]!.effects[0]!.params.temperature).toBe(-.1); expect(after.layers).toHaveLength(2);
    useEditorStore.getState().undo(); expect(useEditorStore.getState().document).toBe(before);
  });
  it.each(['region', 'composition', 'preview', 'stop'])('refuses reentrant %s drift after allocation without History or orphan resources', async drift => {
    const f = fixture(); const input = f.request(); const before = useEditorStore.getState().history;
    const controller = new AbortController(); const copy = f.bridge.copyLayerChecked.getMockImplementation()!;
    f.bridge.copyLayerChecked.mockImplementation((from, to) => { const result = copy(from, to);
      if (drift === 'region') f.regions.revokeRegion(f.region); if (drift === 'composition') f.revokeProof();
      if (drift === 'preview') input.previewDocument.layers[1]!.effects[1]!.params.exposure = 1.9;
      if (drift === 'stop') controller.abort(); return result; });
    expect((await executeCreativeCandidateKeepV1({ ...input, signal: controller.signal }, f.ports)).code).toBe('refused');
    expect(useEditorStore.getState().document).toBe(f.source); expect(useEditorStore.getState().history).toBe(before); expect(f.map.has('top')).toBe(false);
  });
  it('refuses forged composition handles and wrong owned instrument slots before allocation', async () => {
    const f = fixture(); const input = f.request();
    expect((await executeCreativeCandidateKeepV1({ ...input, compositionProof: { ...input.compositionProof } }, f.ports)).code).toBe('refused');
    expect((await executeCreativeCandidateKeepV1({ ...input, candidate: { ...input.candidate, ownership: { ...input.candidate.ownership, ownedEffects: [] } } }, f.ports)).code).toBe('refused');
    expect(f.bridge.copyLayerChecked).not.toHaveBeenCalled();
  });
});

describe('instrument final admission callback', () => {
  it.each(['stop', 'source'])('refuses %s invalidation in the last admission callback', async drift => {
    const f = fixture(); const input = f.request(); const history = useEditorStore.getState().history;
    const controller = new AbortController(); let calls = 0; let sourceCurrent = true;
    const original = f.ports.host.sourceHeadIsCurrent;
    const result = await executeCreativeCandidateKeepV1({ ...input, signal: controller.signal }, { ...f.ports,
      host: { ...f.ports.host, sourceHeadIsCurrent: head => sourceCurrent && original(head) },
      admissionIsCurrent: () => { if (++calls === 5) { if (drift === 'stop') controller.abort(); else sourceCurrent = false; } return true; },
    });
    expect(calls).toBe(5); expect(result.code).toBe('refused'); expect(useEditorStore.getState().history).toBe(history); expect(f.map.has('top')).toBe(false);
  });
});

function provisionalFixture(f = fixture(), parent = f.request()) {
  if (parent.kind !== 'light-balance') throw new Error('expected parent instrument');
  const descriptor: CreativeProvisionalInstrumentV1 = {
    parentCandidate: { ...parent.candidate.identity, sequence: 2, intentRevision: 2 }, parentRecipeDigest: parent.candidate.recipeDigest,
    intent: parent.derivation.intent, temperaturePermille: parent.derivation.temperaturePermille,
    ownership: parent.previewOwnership, ...parent.previewExposure, inheritedEffectIds: [],
  };
  const correctionIntent = { kind: 'correction' as const, target: 'region' as const, preservation: 'keep-complement' as const,
    temperaturePermille: -100, tint: 0 as const, semanticEditId: 'edit', referenceCandidateId: 'reference', parentCandidateId: descriptor.parentCandidate.candidateId, regionAcceptanceId: 'region' };
  const derivation: CreativeCorrectionDocumentInputV1 = { currentDocument: parent.derivation.currentDocument, referenceDocument: parent.derivation.referenceDocument,
    ownership: parent.derivation.ownership, region: parent.derivation.region, intent: correctionIntent,
    provisionalInstrument: descriptor, provisionalInstrumentOutputEffects: { insideExposureEffectId: 'inside', outsideExposureEffectId: 'outside' } };
  const preview = buildCreativeCorrectionDocumentV1({ ...derivation, ownership: parent.previewOwnership, provisionalInstrumentOutputEffects: parent.previewExposure });
  if (!preview.ok) throw new Error('provisional preview failed:' + preview.code);
  const candidate: CreativeCandidateRecordV1 = { ...parent.candidate, intent: correctionIntent, regionalTemperaturePermille: -100, recipeDigest: 'child-recipe',
    identity: { ...parent.candidate.identity, candidateId: 'child', parentCandidateId: descriptor.parentCandidate.candidateId, sequence: 3, intentRevision: 3 } };
  const handle: CreativeProvisionalInstrumentParentHandleV1 = { kind: 'creative-provisional-instrument-parent-v1', token: {} };
  const registry = new WeakMap<object, CreativeProvisionalInstrumentV1>(); registry.set(handle, descriptor);
  const input: Extract<CreativeCandidateKeepInputV1, { kind: 'provisional-instrument-correction' }> = { ...parent,
    kind: 'provisional-instrument-correction', derivation, candidate, previewDocument: preview.document, provisionalParent: handle,
    compositionProof: { kind: 'creative-two-region-composition-v1', token: {} } };
  f.installRequest(input);
  const ports: CreativeCandidateKeepPortsV1 = { ...f.ports, regional: { ...f.ports.regional!, provisionalParents: {
    resolveProvisionalInstrumentParent: key => registry.get(key) ?? null,
    provisionalInstrumentParentIsCurrent: (key, value, head) => registry.get(key) === value && f.ports.host.sourceHeadIsCurrent(head),
  } } };
  return { ...f, input, ports, descriptor, revokeParent: () => { registry.delete(handle); } };
}

describe('provisional instrument refinement before the first Keep', () => {
  it('keeps refined warmth and both exposure treatments with one History entry from the actual source', async () => {
    const f = provisionalFixture(); expect(useEditorStore.getState().document).toBe(f.source);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    const result = await executeCreativeCandidateKeepV1(f.input, f.ports);
    expect(result.code).toBe('committed'); expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().document!.layers.map(layer => layer.effects.map(effect => effect.params))).toEqual([
      [{ temperature: .18, tint: 0 }, { exposure: -.1, blackLevel: 0 }], [{ temperature: -.1, tint: 0 }, { exposure: .3, blackLevel: 0 }],
    ]);
    expect(f.bridge.copyLayerChecked).toHaveBeenCalledTimes(1);
    useEditorStore.getState().undo(); expect(useEditorStore.getState().document).toBe(f.source); expect(f.map.has('top')).toBe(false);
    useEditorStore.getState().redo(); expect(useEditorStore.getState().document!.layers[1]!.effects[0]!.params.temperature).toBe(-.1);
  });
  it('refuses forged parent tokens or changed attested coordinates despite a valid child composition token', async () => {
    const f = provisionalFixture();
    expect((await executeCreativeCandidateKeepV1({ ...f.input, provisionalParent: { ...f.input.provisionalParent } }, f.ports)).code).toBe('refused');
    const input = { ...f.input, derivation: { ...f.input.derivation, provisionalInstrument: { ...f.descriptor, temperaturePermille: 300 } } };
    expect((await executeCreativeCandidateKeepV1(input, f.ports)).code).toBe('refused'); expect(f.bridge.copyLayerChecked).not.toHaveBeenCalled();
  });
  it('revocation during native copying cleans the resource and leaves zero History', async () => {
    const f = provisionalFixture(); const copy = f.bridge.copyLayerChecked.getMockImplementation()!;
    f.bridge.copyLayerChecked.mockImplementation((from, to) => { const result = copy(from, to); f.revokeParent(); return result; });
    expect((await executeCreativeCandidateKeepV1(f.input, f.ports)).code).toBe('refused');
    expect(useEditorStore.getState().document).toBe(f.source); expect(useEditorStore.getState().history.undoStack).toHaveLength(0); expect(f.map.has('top')).toBe(false);
  });
});

async function keptProvisionalFixture() {
  const f = fixture(); expect((await executeCreativeCandidateKeepV1(f.request(), f.ports)).code).toBe('committed');
  const kept = useEditorStore.getState().document!; const history = useEditorStore.getState().history;
  const previewB = f.request('light-balance', -300);
  expect(useEditorStore.getState().document).toBe(kept); expect(useEditorStore.getState().history).toBe(history);
  return { ...provisionalFixture(f, previewB), kept, history };
}

describe('refining a witnessed replacement audition above an already kept pair', () => {
  it('keeps new Light Balance B and refined warmth over native A with one model command and no new resources', async () => {
    const f = await keptProvisionalFixture();
    expect(f.input.derivation.currentDocument).toBe(f.kept);
    const result = await executeCreativeCandidateKeepV1(f.input, f.ports);
    expect(result.code).toBe('committed'); expect(useEditorStore.getState().history.undoStack).toHaveLength(2);
    expect(useEditorStore.getState().document!.layers.map(layer => layer.effects.map(effect => effect.params))).toEqual([
      [{ temperature: .18, tint: 0 }, { exposure: .4, blackLevel: 0 }], [{ temperature: -.1, tint: 0 }, { exposure: -.2, blackLevel: 0 }],
    ]);
    expect(f.bridge.copyLayerChecked).toHaveBeenCalledTimes(1); expect(f.bridge.uploadMask).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().document!.layers.map(layer => [layer.id, ...layer.effects.map(effect => effect.id)]))
      .toEqual(f.kept.layers.map(layer => [layer.id, ...layer.effects.map(effect => effect.id)]));
    useEditorStore.getState().undo(); expect(useEditorStore.getState().document).toBe(f.kept); expect(f.map.has('top')).toBe(true);
    useEditorStore.getState().redo(); expect(useEditorStore.getState().document!.layers[1]!.effects[1]!.params.exposure).toBe(-.2);
  });
  it('refuses parent revocation in final admission without changing native A or its resources', async () => {
    const f = await keptProvisionalFixture(); let calls = 0;
    const result = await executeCreativeCandidateKeepV1(f.input, { ...f.ports,
      admissionIsCurrent: () => { if (++calls === 5) f.revokeParent(); return true; },
    });
    expect(calls).toBe(5); expect(result.code).toBe('refused'); expect(useEditorStore.getState().document).toBe(f.kept);
    expect(useEditorStore.getState().history).toBe(f.history); expect(f.bridge.copyLayerChecked).toHaveBeenCalledTimes(1); expect(f.bridge.disposeLayer).not.toHaveBeenCalled();
  });
  it('rejects output ID remapping on an existing pair with no new allocation', async () => {
    const f = await keptProvisionalFixture();
    const input = { ...f.input, derivation: { ...f.input.derivation,
      ownership: { ...f.input.derivation.ownership, correctionLayerId: 'unowned-top' },
    } };
    expect((await executeCreativeCandidateKeepV1(input, f.ports)).code).toBe('refused');
    expect(useEditorStore.getState().document).toBe(f.kept); expect(useEditorStore.getState().history).toBe(f.history);
    expect(f.bridge.copyLayerChecked).toHaveBeenCalledTimes(1);
  });
});
