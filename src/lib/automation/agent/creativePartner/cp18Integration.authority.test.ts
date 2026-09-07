import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { canonicalCreativeAssignmentGraphV1, createCreativeAssignmentDraftV1, digestCreativeAssignmentGraphV1, verifyCreativeAssignmentDraftV1 } from './assignmentCanonical';
import { parseCreativeAssignmentGraphV1, parseCreativeAssignmentInputV1 } from './assignmentValidation';
import { compileCreativeAssignmentGraphV1, creativeAssignmentPreparedGraphsMatchV1 } from './ownedGraphCompiler';
import { creativeAssignmentGraphSupportV1 } from './capabilityRelease';
import { createCreativePartnerProviderLedgerV1 } from './providerLedger';
import { createRegionReviewControllerV1 } from './regions/regionReviewController';
import { regionDescriptorMatchesMaskV1 } from './regions/regionAdmission';
import type { CreativeAssignmentCompileInputV1, CreativeAssignmentNativeIdsV1 } from './assignmentPorts';
import type { CreativeAssignmentFrameV1, CreativeAssignmentGraphV1, CreativeAssignmentRegionV1, CreativeAssignmentSourceV1 } from './assignmentTypes';

// CP18 independent cross-packet inputs. Do not import leaf test factories: the
// compiler and parser must agree on the same real digest/region representation.
function fixture(regional = true) {
  const document = createDocument({ id: 'cp18-photo', name: 'Independent source', width: 9, height: 5,
    layers: [createRasterLayer({ id: 'cp18-base', name: 'Original pixels', width: 9, height: 5 })], activeLayerId: 'cp18-base' });
  const source: CreativeAssignmentSourceV1 = { documentId: document.id, revision: document.revision, replacementEpoch: 0,
    historyEpoch: 0, resourceGeneration: 1, rendererGeneration: 1, width: 9, height: 5, sourceDigest: 'a'.repeat(64),
    sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0' };
  const mask = Uint8Array.from({ length: 45 }, (_, index) => index % 9 < 3 ? 255 : index % 9 === 3 ? 127 : 0);
  const maskDigest = reviewedSelectionAlpha8DigestV1(9, 5, mask);
  if (!maskDigest) throw new Error('Independent mask digest was unavailable');
  const region: CreativeAssignmentRegionV1 = { regionId: 'cp18-area', acceptanceId: 'cp18-acceptance', source,
    referenceBranchId: 'cp18-branch', referenceFrameId: 'cp18-frame', width: 9, height: 5, mapping: 'identity-v1',
    maskGeneration: 1, maskDigest, provenance: 'drawn', polarity: 'edit-inside' };
  const graph: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: source.sourceDigest,
    operations: [
      { instanceId: 'cp18-light', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 500 },
      { instanceId: 'cp18-color', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille: 150, tintPermille: 0 },
      ...(regional ? [{ instanceId: 'cp18-area-color', scope: { kind: 'region' as const, regionId: region.regionId }, kind: 'temperature' as const, temperaturePermille: -100, tintPermille: 0 }] : []),
    ], regions: regional ? [region] : [], protection: null };
  const ownedIds: CreativeAssignmentNativeIdsV1 = { strategy: 'masked-adjustment-v1', protectionLayerId: null,
    baseLayerId: 'cp18-base', adjustmentLayerId: null, globalEffects: [
    { instanceId: 'cp18-light', effectId: 'cp18-global-e' }, { instanceId: 'cp18-color', effectId: 'cp18-global-t' },
  ], regionAdjustments: regional ? [{ regionId: region.regionId, layerId: 'cp18-area-adjustment',
    effects: [{ instanceId: 'cp18-area-color', effectId: 'cp18-local-t' }] }] : [] };
  const input: CreativeAssignmentCompileInputV1 = { sourceDocument: document, anchorDocument: document, graph, ownedIds, regions: graph.regions };
  return { source, document, mask, region, graph, input };
}

function frame(source: CreativeAssignmentSourceV1): CreativeAssignmentFrameV1 {
  return { frameId: 'cp18-frame', branchId: 'cp18-branch', graphDigest: 'b'.repeat(64), renderGeneration: 1, quality: 'exact',
    attempt: { sessionId: 'cp18-session', assignmentId: 'cp18-assignment', intentRevision: 1, workEpoch: 1,
      attemptId: 'cp18-attempt', source, parentBranchId: null, origin: 'local' } };
}

describe('CP18 independent parser, canonical graph and native compiler join', () => {
  it('compiles a parsed and digest-verified real mask graph without adding regional warmth to the global scalar', async () => {
    const f = fixture();
    const parsed = parseCreativeAssignmentGraphV1(f.graph);
    expect(parsed).not.toBeNull();
    const draft = await createCreativeAssignmentDraftV1({ assignmentId: 'cp18-assignment', branchId: 'cp18-branch', parentBranchId: null, intentRevision: 1, graph: parsed! });
    expect(draft).not.toBeNull();
    expect(await verifyCreativeAssignmentDraftV1(draft)).toEqual(draft);
    const result = compileCreativeAssignmentGraphV1({ ...f.input, graph: draft!.graph, regions: draft!.graph.regions });
    expect(result.code).toBe('compiled');
    if (result.code !== 'compiled') return;
    // The masked strategy applies the area's own stack over the whole-photo result, so the local
    // layer carries the area treatment alone instead of re-inheriting the two global nodes.
    expect(result.document.layers.map(layer => layer.effects.map(effect => [effect.type, effect.params.temperature ?? effect.params.exposure])))
      .toEqual([[['exposure', .5], ['color-temperature', .15]], [['color-temperature', -.1]]]);
    expect(result.nativeNodeCount).toBe(3);
    expect(result.proofRequirements).toEqual(['whole-photo-exact', 'preserve-complement']);
    expect(f.document.layers[0]!.effects).toEqual([]);
  });

  it('keeps expanded compiler support separate from W1 host admission and unallocated protection refusal', () => {
    const f = fixture(false);
    const later: CreativeAssignmentGraphV1 = { ...f.graph, operations: [
      { instanceId: 'cp18-vibrance', scope: { kind: 'whole-photo' }, kind: 'vibrance', vibrancePermille: 100, saturationPermille: 0 },
    ] };
    expect(parseCreativeAssignmentGraphV1(later)).not.toBeNull();
    const compiled = compileCreativeAssignmentGraphV1({ ...f.input, graph: later,
      ownedIds: { ...f.input.ownedIds, globalEffects: [{ instanceId: 'cp18-vibrance', effectId: 'cp18-v' }] } });
    expect(compiled.code).toBe('compiled');
    if (compiled.code === 'compiled') expect(compiled.document.layers[0]!.effects)
      .toMatchObject([{ id: 'cp18-v', type: 'vibrance', params: { vibrance: .1, saturation: 0 } }]);
    // CP06-B (`cec1d304`) qualified the seven ordered whole-photo operations at 3 MP on both
    // backends, so the `whole-photo-seven-v1` row now carries `hostEnabled: true`,
    // `resourceQualifiedPixels: 3_000_000` and `admission: 'native-and-resource-qualified'`, and a
    // region-free graph resolves to it by default. Host admission stays narrower than the compiler:
    // the W1 profile still refuses vibrance, which is the separation this case guards.
    expect(creativeAssignmentGraphSupportV1({ graph: later, source: f.source }))
      .toEqual({ support: 'executable', profileId: 'whole-photo-seven-v1', nativeProofRequired: true });
    expect(creativeAssignmentGraphSupportV1({ graph: later, source: f.source, profileId: 'w1-local-v1' }))
      .toEqual({ support: 'guided', profileId: 'w1-local-v1', nativeProofRequired: true });
    const protectionRegion = { ...f.region, polarity: 'protect-inside' as const };
    const protection: CreativeAssignmentGraphV1 = { ...f.graph, operations: [], regions: [protectionRegion], protection: {
      regionId: protectionRegion.regionId, referenceBranchId: protectionRegion.referenceBranchId,
      referenceFrameId: protectionRegion.referenceFrameId, referenceGraphDigest: 'c'.repeat(64),
    } };
    expect(parseCreativeAssignmentGraphV1(protection)).not.toBeNull();
    // R90: the masked strategy can compile a protected appearance, but only against owned IDs that
    // actually allocated the frozen-reference layer. This fixture's IDs did not, so the compiler
    // refuses the mismatch rather than quietly dropping the protection out of the graph.
    expect(compileCreativeAssignmentGraphV1({ ...f.input, graph: protection, regions: protection.regions }))
      .toEqual({ code: 'refused', reason: 'ownership-changed' });
  });

  it('keeps invalid mask encoding and operation order out of the canonical draft path', async () => {
    const f = fixture();
    const invalid = { ...f.graph, regions: [{ ...f.region, maskDigest: 'd'.repeat(64) }] };
    expect(parseCreativeAssignmentGraphV1(invalid)).toBeNull();
    expect(await digestCreativeAssignmentGraphV1(invalid)).toBeNull();
    const reordered = { ...f.graph, operations: [...f.graph.operations].reverse() };
    expect(canonicalCreativeAssignmentGraphV1(reordered)).toBeNull();
    expect(compileCreativeAssignmentGraphV1({ ...f.input, graph: reordered }).code).toBe('refused');
  });

  it('rejects getter and hidden authority input before canonical hashing without executing accessors', async () => {
    const f = fixture(); let reads = 0;
    const hostile = { ...f.graph };
    Object.defineProperty(hostile, 'operations', { enumerable: true, get() { reads++; return f.graph.operations; } });
    expect(await digestCreativeAssignmentGraphV1(hostile)).toBeNull();
    expect(reads).toBe(0);
    const hidden = { ...f.graph };
    Object.defineProperty(hidden, 'publicationGrant', { value: {} });
    expect(canonicalCreativeAssignmentGraphV1(hidden)).toBeNull();
    const aliased = { ...f.graph, operations: [f.graph.operations[0], f.graph.operations[0]] };
    expect(await digestCreativeAssignmentGraphV1(aliased)).toBeNull();
  });

  it('cannot substitute a changed graph after a valid digest or erase an explicit neutral temperature', async () => {
    const f = fixture(false);
    const pending = createCreativeAssignmentDraftV1({ assignmentId: 'cp18-assignment', branchId: 'cp18-branch', parentBranchId: null, intentRevision: 1, graph: f.graph });
    const changed: CreativeAssignmentGraphV1 = { ...f.graph, operations: f.graph.operations.map(op => op.kind === 'temperature' ? { ...op, temperaturePermille: 0 } : op) };
    const draft = await pending;
    expect(draft).not.toBeNull();
    expect(await verifyCreativeAssignmentDraftV1({ ...draft, graph: changed })).toBeNull();
    const absent = { ...changed, operations: changed.operations.filter(op => op.kind !== 'temperature') };
    expect(await digestCreativeAssignmentGraphV1(changed)).not.toBe(await digestCreativeAssignmentGraphV1(absent));
  });

  it('refuses a changed compiled parameter even when graph roles and native IDs still match', () => {
    const f = fixture(); const preview = compileCreativeAssignmentGraphV1(f.input), next = compileCreativeAssignmentGraphV1(f.input);
    expect(preview.code).toBe('compiled'); expect(next.code).toBe('compiled');
    if (preview.code !== 'compiled' || next.code !== 'compiled') return;
    next.document.layers[1]!.effects[0]!.params.temperature = -.09;
    expect(creativeAssignmentPreparedGraphsMatchV1(preview, next, { from: f.input.ownedIds, to: f.input.ownedIds })).toBe(false);
  });

  it('compiles a newly reviewed region against the current kept anchor while retaining the immutable graph source', async () => {
    const f = fixture();
    const initial = fixture(false);
    const first = compileCreativeAssignmentGraphV1(initial.input);
    expect(first.code).toBe('compiled');
    if (first.code !== 'compiled') return;
    const anchor = structuredClone(first.document); anchor.revision++;
    const currentSource = { ...f.source, revision: anchor.revision, historyEpoch: 1, sourceDigest: 'e'.repeat(64) };
    const currentFrame = frame(currentSource);
    // Real CP05 geometry/controller produces the accepted descriptor. Only its
    // private native adoption port is inert here; native publication is separate.
    const review = createRegionReviewControllerV1({ frame: currentFrame, retainedRegionCount: 0,
      allocateId: kind => kind === 'region' ? f.region.regionId : f.region.acceptanceId,
      isFrameCurrent: candidate => candidate === currentFrame,
      adoptRegion: async input => ({ code: 'accepted', region: input.region }), releaseRegion: () => undefined });
    expect(review.stageRectangle({ x: 1, y: 1, w: 3, h: 2 })).toBe(true);
    const reviewedMask = review.getPreviewMask();
    const accepted = await review.accept();
    expect(accepted).not.toBeNull(); expect(reviewedMask).not.toBeNull();
    expect(regionDescriptorMatchesMaskV1(accepted!, reviewedMask!, currentFrame)).toBe(true);
    const graph = parseCreativeAssignmentGraphV1({ ...f.graph, regions: [accepted] });
    expect(graph).not.toBeNull();
    expect(compileCreativeAssignmentGraphV1({ ...f.input, graph: graph!, regions: graph!.regions, anchorDocument: anchor }).code).toBe('compiled');
  });
});

describe('CP18 independent region and provider cancellation boundaries', () => {
  it('keeps an adopted region unavailable after Cancel races the private native response', async () => {
    const f = fixture(); const exact = frame(f.source); const released: CreativeAssignmentRegionV1[] = [];
    let resolve: ((value: Readonly<{ code: 'accepted'; region: CreativeAssignmentRegionV1 }>) => void) | undefined;
    let pendingRegion: CreativeAssignmentRegionV1 | undefined;
    const controller = createRegionReviewControllerV1({ frame: exact, retainedRegionCount: 0,
      allocateId: kind => `cp18-${kind}`, isFrameCurrent: value => value === exact,
      adoptRegion: async input => { pendingRegion = input.region; return new Promise(done => { resolve = done; }); },
      releaseRegion: region => { released.push(region); } });
    expect(controller.stageRectangle({ x: 1, y: 1, w: 3, h: 2 })).toBe(true);
    const pending = controller.accept(); controller.cancel();
    expect(pendingRegion).toBeDefined(); expect(resolve).toBeDefined();
    resolve!({ code: 'accepted', region: pendingRegion! });
    expect(await pending).toBeNull(); expect(released).toEqual([pendingRegion]);
    expect(controller.getView()).toMatchObject({ phase: 'cancelled', canAccept: false });
  });

  it('never accepts progressive geometry or changed-source region correlation', () => {
    const f = fixture(); const exact = frame(f.source);
    expect(regionDescriptorMatchesMaskV1(f.region, f.mask, exact)).toBe(true);
    expect(regionDescriptorMatchesMaskV1(f.region, f.mask, { ...exact, quality: 'progressive' })).toBe(false);
    expect(regionDescriptorMatchesMaskV1(f.region, f.mask, { ...exact, attempt: { ...exact.attempt, source: { ...f.source, historyEpoch: 1 } } })).toBe(false);
  });

  it('retains dispatched failure cost through Stop and Continue, and rejects copied reservations', () => {
    const ledger = createCreativePartnerProviderLedgerV1('cp18-allowance', { wall: () => 1000, monotonic: () => 0 });
    const sent = ledger.reserve('cp18-sent', 'proposal', 'a'.repeat(64))!;
    const notSent = ledger.reserve('cp18-not-sent', 'review', 'b'.repeat(64))!;
    expect(ledger.dispatch({ ...sent })).toBe(false);
    expect(ledger.dispatch(sent)).toBe(true);
    expect(ledger.beginModelAttempt('cp18-failed-render', true)).toBe(true);
    ledger.stop(); ledger.settle(sent, 'invalid-response');
    expect(ledger.continue()).toBe(true); expect(ledger.dispatch(notSent)).toBe(false);
    expect(ledger.getSnapshot()).toMatchObject({ requestsSpent: 1, modelAttemptsSpent: 1, automaticRevisionsSpent: 1 });
    expect(ledger.getRows().map(row => row.outcome)).toEqual(['invalid-response', 'not-sent']);
    expect(ledger.beginModelAttempt('cp18-another-auto', true)).toBe(false);
    for (const type of ['publication-started', 'publication-settled', 'keep']) expect(parseCreativeAssignmentInputV1({ type })).toBeNull();
  });
});
