import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { buildCreativeInitialDocumentV1 } from './candidateInitialDocumentV1';
import { buildCreativeWholePhotoContinuationDocumentV1 } from './candidateDerivationWholePhotoContinuationV1';
import { buildCreativeTypedCandidateDocumentV1 } from './candidateDerivationDirectionsV1';
import { executeCreativeCandidateKeepV1, type CreativeCandidateKeepInputV1, type CreativeCandidateKeepPortsV1 } from './creativeCandidateKeepExecution';
import type { CreativeCandidateRecordV1, CreativeWholePhotoTreatmentV1 } from './creativeSessionTypes';

beforeEach(() => { useEditorStore.getState().setDocument(null); });
function fixture(treatment?: CreativeWholePhotoTreatmentV1) {
  const source = createDocument({ id: 'photo', name: 'Photo', width: 2, height: 2, layers: [createRasterLayer({ id: 'base', name: 'Photo', width: 2, height: 2 })], activeLayerId: 'base' });
  useEditorStore.getState().setDocument(source);
  const history = useEditorStore.getState().history;
  const intent = treatment ? { kind: 'whole-photo' as const, treatment } : { kind: 'initial' as const, templateId: 'cc-warm-evening-v1' as const };
  const initial = { sourceDocument: source, sourceLayerId: 'base', ownedEffectId: 'warm', intent: { kind: 'initial' as const, templateId: 'cc-warm-evening-v1' as const } };
  const typed = { sourceDocument: source, sourceLayerId: 'base', ownedEffectIds: treatment?.templateId === 'exposure-temperature-v1' ? ['exposure', 'warm'] : ['warm'], treatment: treatment ?? { templateId: 'warm-color' as const } };
  const built = treatment ? buildCreativeTypedCandidateDocumentV1(typed) : buildCreativeInitialDocumentV1(initial);
  if (!built.ok) throw new Error('fixture build failed');
  const candidate: CreativeCandidateRecordV1 = { identity: { sessionId: 'session', candidateId: 'candidate', parentCandidateId: null,
    referenceCandidateId: 'candidate', source: { documentId: source.id, revision: source.revision, generation: 1, resourceGeneration: 1, snapshotId: 'snapshot' }, intentRevision: 1, sequence: 1 },
  intent, recipeDigest: 'recipe', region: null, ownership: { semanticEditId: 'edit', referenceCandidateId: 'candidate', operation: treatment ? 'whole-photo-catalog' : 'color-temperature',
    baseLayerId: 'base', baseEffectId: 'warm', correctionLayerId: null, correctionEffectId: null, regionAcceptanceId: null, nodeFingerprint: 'nodes', status: 'candidate',
    ownedEffects: built.document.layers[0]!.effects.map(effect => ({ layerId: 'base', effectId: effect.id,
      role: effect.type === 'exposure' ? 'whole-photo-exposure' : effect.type === 'brightness-contrast' ? 'whole-photo-contrast'
        : effect.type === 'clarity' ? 'whole-photo-clarity' : 'whole-photo-temperature' })),
  } };
  const common = { head: { kind: 'creative-source-head-v1' as const, token: {} }, frame: { kind: 'creative-displayed-candidate-v1' as const, token: {} },
    candidate, previewDocument: built.document, actionDigest: 'a'.repeat(64), evidence: { kind: 'whole-photo-exact' as const,
      candidate: candidate.identity, source: candidate.identity.source, recipeDigest: candidate.recipeDigest, rendererGeneration: 1 } };
  const input: Extract<CreativeCandidateKeepInputV1, { kind: 'initial' | 'whole-photo' }> = treatment ? { ...common, kind: 'whole-photo', derivation: typed } : { ...common, kind: 'initial', derivation: initial };
  let consumed = false;
  const recovery = vi.fn();
  const ports: CreativeCandidateKeepPortsV1 = { admissionIsCurrent: () => true, onRecovery: recovery,
    gate: new AutomationExecutionGate({ fallbackMode: 'test-fifo' }),
    host: { captureSourceHead: () => input.head,
      sourceHeadIsCurrent: head => head === input.head && useEditorStore.getState().document === source && useEditorStore.getState().history === history,
      showCandidate: async () => input.frame,
      displayedCandidateIsCurrent: (frame, head, id, sequence) => !consumed && frame === input.frame && head === input.head && id === 'candidate' && sequence === 1,
      displayedCandidateMatchesDocument: (frame, document) => frame === input.frame && document === input.previewDocument,
      releaseForKeep: () => consumed ? null : { kind: 'creative-keep-frame-release-v1', token: input.frame.token },
      consumeKeepRelease: () => { if (consumed) return false; consumed = true; return true; },
    },
  };
  return { source, history, input, ports, recovery };
}

describe('closed whole-photo Keep', () => {
  it.each([undefined, { templateId: 'exposure-temperature-v1' as const, exposureMilliEv: 120, temperaturePermille: -30 },
    { templateId: 'tonal-contrast' as const }, { templateId: 'soft-detail' as const }])('publishes the displayed closed treatment in one reversible model command (%j)', async treatment => {
    const f = fixture(treatment); const result = await executeCreativeCandidateKeepV1(f.input, f.ports);
    expect(result.code).toBe('committed'); if (result.code !== 'committed') throw new Error('missing publication');
    expect(result.checkpoint).not.toBeNull(); expect(result.recoveryRequired).toBe(false);
    const published = useEditorStore.getState().document!;
    expect(published.layers).toEqual(f.input.previewDocument.layers); expect(published.revision).toBe(f.source.revision + 1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1); expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(0);
    useEditorStore.getState().undo(); expect(useEditorStore.getState().document).toBe(f.source);
    useEditorStore.getState().redo(); expect(useEditorStore.getState().document!.layers).toEqual(published.layers);
  });
  it('refuses forged proof/source/display binding and unsupported source before History changes', async () => {
    const f = fixture();
    expect((await executeCreativeCandidateKeepV1({ ...f.input, evidence: { ...f.input.evidence, recipeDigest: 'other' } }, f.ports)).code).toBe('refused');
    expect((await executeCreativeCandidateKeepV1({ ...f.input, previewDocument: { ...f.input.previewDocument } }, f.ports)).code).toBe('refused');
    useEditorStore.getState().setDocument({ ...f.source });
    expect((await executeCreativeCandidateKeepV1(f.input, f.ports)).code).toBe('refused');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
  it('refuses a treatment whose owned slots do not exactly describe the derived graph', async () => {
    const f = fixture({ templateId: 'exposure-temperature-v1', exposureMilliEv: 120, temperaturePermille: -30 });
    const input = { ...f.input, candidate: { ...f.input.candidate, ownership: { ...f.input.candidate.ownership, ownedEffects: [] } } };
    expect((await executeCreativeCandidateKeepV1(input, f.ports)).code).toBe('refused'); expect(useEditorStore.getState().history).toBe(f.history);
  });
  it('refuses reentrant graph mutation during release after initial comparison', async () => {
    const f = fixture(); const consume = f.ports.host.consumeKeepRelease;
    const ports = { ...f.ports, host: { ...f.ports.host, consumeKeepRelease: (...args: Parameters<typeof consume>) => {
      const result = consume(...args); f.input.previewDocument.layers[0]!.effects[0]!.params.temperature = .9; return result;
    } } };
    expect((await executeCreativeCandidateKeepV1(f.input, ports)).code).toBe('refused');
    expect(useEditorStore.getState().document).toBe(f.source); expect(useEditorStore.getState().history).toBe(f.history);
  });
  it('reports synchronous publication despite Stop and admits only one Keep', async () => {
    const f = fixture(); const controller = new AbortController();
    const result = await executeCreativeCandidateKeepV1({ ...f.input, signal: controller.signal }, { ...f.ports, onPublication: () => controller.abort() });
    expect(result.code).toBe('committed'); expect((await executeCreativeCandidateKeepV1(f.input, f.ports)).code).toBe('refused');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });
  it('does not invent rollback when the store witness is uncertain', async () => {
    const f = fixture(); const commit = useEditorStore.getState().commitDocumentChange;
    useEditorStore.setState({ commitDocumentChange: (...args) => { commit(...args); return null; } });
    try { expect((await executeCreativeCandidateKeepV1(f.input, f.ports)).code).toBe('uncertain');
      expect(useEditorStore.getState().document).not.toBe(f.source); expect(f.recovery).toHaveBeenCalled(); }
    finally { useEditorStore.setState({ commitDocumentChange: commit }); }
  });
});

describe('whole-photo final admission callback', () => {
  it.each(['stop', 'source'])('refuses %s invalidation in the last admission callback', async drift => {
    const f = fixture(); const controller = new AbortController(); let calls = 0; let sourceCurrent = true;
    const original = f.ports.host.sourceHeadIsCurrent;
    const result = await executeCreativeCandidateKeepV1({ ...f.input, signal: controller.signal }, { ...f.ports,
      host: { ...f.ports.host, sourceHeadIsCurrent: head => sourceCurrent && original(head) },
      admissionIsCurrent: () => { if (++calls === 5) { if (drift === 'stop') controller.abort(); else sourceCurrent = false; } return true; },
    });
    expect(calls).toBe(5); expect(result.code).toBe('refused'); expect(useEditorStore.getState().history).toBe(f.history);
  });
});

async function continuationFixture() {
  const f = fixture();
  expect((await executeCreativeCandidateKeepV1(f.input, f.ports)).code).toBe('committed');
  const current = useEditorStore.getState().document!;
  const history = useEditorStore.getState().history;
  const treatment = { templateId: 'exposure-temperature-v1' as const, exposureMilliEv: 250, temperaturePermille: -80 };
  const derivation = { sourceDocument: f.source, currentDocument: current, expectedCurrentDocument: structuredClone(current),
    sourceLayerId: 'base', treatment, ownedEffectIds: ['new-exposure', 'new-warm'],
    priorTreatment: { templateId: 'warm-color' as const }, priorOwnedEffectIds: ['warm'] };
  const built = buildCreativeWholePhotoContinuationDocumentV1(derivation); if (!built.ok) throw new Error('continuation fixture');
  const candidate: CreativeCandidateRecordV1 = { ...f.input.candidate,
    identity: { ...f.input.candidate.identity, candidateId: 'next', referenceCandidateId: 'next', source: { ...f.input.candidate.identity.source, revision: current.revision } },
    intent: { kind: 'whole-photo', treatment }, recipeDigest: 'next-recipe',
    ownership: { ...f.input.candidate.ownership, referenceCandidateId: 'next', operation: 'whole-photo-catalog', baseEffectId: 'new-warm', ownedEffects: [
      { layerId: 'base', effectId: 'new-exposure', role: 'whole-photo-exposure' }, { layerId: 'base', effectId: 'new-warm', role: 'whole-photo-temperature' },
    ] },
  };
  const input: Extract<CreativeCandidateKeepInputV1, { kind: 'whole-photo-continuation' }> = {
    ...f.input, kind: 'whole-photo-continuation', derivation, candidate, previewDocument: built.document,
    evidence: { ...f.input.evidence, candidate: candidate.identity, recipeDigest: candidate.recipeDigest, source: candidate.identity.source },
  };
  let consumed = false;
  const ports: CreativeCandidateKeepPortsV1 = { ...f.ports, host: { ...f.ports.host,
    sourceHeadIsCurrent: () => useEditorStore.getState().document === current && useEditorStore.getState().history === history,
    displayedCandidateIsCurrent: () => !consumed,
    displayedCandidateMatchesDocument: (_frame, document) => document === input.previewDocument,
    releaseForKeep: () => consumed ? null : { kind: 'creative-keep-frame-release-v1', token: input.frame.token },
    consumeKeepRelease: () => { if (consumed) return false; consumed = true; return true; },
  } };
  return { f, current, history, input, ports };
}

describe('closed continuation of a kept whole-photo treatment', () => {
  it('replaces the exact prior treatment in one model command and Undo restores it', async () => {
    const f = await continuationFixture(); const result = await executeCreativeCandidateKeepV1(f.input, f.ports);
    expect(result.code).toBe('committed'); expect(useEditorStore.getState().history.undoStack).toHaveLength(2);
    expect(useEditorStore.getState().document!.layers).toEqual(f.input.previewDocument.layers);
    expect(useEditorStore.getState().document!.revision).toBe(f.current.revision + 1);
    useEditorStore.getState().undo(); expect(useEditorStore.getState().document).toBe(f.current);
    useEditorStore.getState().redo(); expect(useEditorStore.getState().document!.layers).toEqual(f.input.previewDocument.layers);
  });
  it('refuses a manual change to the prior whole-photo treatment with no new History', async () => {
    const f = await continuationFixture(); f.current.layers[0]!.effects[0]!.params.temperature = .9;
    expect((await executeCreativeCandidateKeepV1(f.input, f.ports)).code).toBe('refused');
    expect(useEditorStore.getState().history).toBe(f.history);
  });
});
