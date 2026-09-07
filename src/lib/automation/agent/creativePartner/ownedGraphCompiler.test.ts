import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { CreativeAssignmentCompileInputV1, CreativeAssignmentCompiledV1, CreativeAssignmentNativeIdsV1 } from './assignmentPorts';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationV1, CreativeAssignmentRegionV1 } from './assignmentTypes';
import { compileCreativeAssignmentGraphV1, creativeAssignmentPreparedGraphsMatchV1 } from './ownedGraphCompiler';

const sourceDigest = 'a'.repeat(64);
const source = () => createDocument({ id: 'photo', name: 'User source', width: 9, height: 5,
  layers: [createRasterLayer({ id: 'base', name: 'User layer', width: 9, height: 5 })], activeLayerId: 'base',
  embeddedColorProfile: Uint8Array.from([3, 6, 9]),
});
const region = (): CreativeAssignmentRegionV1 => ({ regionId: 'area', acceptanceId: 'accepted', referenceBranchId: 'reference', referenceFrameId: 'frame',
  width: 9, height: 5, mapping: 'identity-v1', maskGeneration: 1, maskDigest: 'a8:9x5:45:0:0', provenance: 'drawn', polarity: 'edit-inside',
  source: { documentId: 'photo', revision: 1, replacementEpoch: 1, historyEpoch: 1, resourceGeneration: 1, rendererGeneration: 1,
    width: 9, height: 5, sourceDigest, sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0' },
});
const globalOperations = (): CreativeAssignmentOperationV1[] => [
  { instanceId: 'light', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 250 },
  { instanceId: 'warmth', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille: 180, tintPermille: 0 },
];
const graph = (regional = false): CreativeAssignmentGraphV1 => ({ version: 'creative-assignment-graph-v1', sourceDigest,
  operations: [...globalOperations(), ...(regional ? [{ instanceId: 'area-warmth', scope: { kind: 'region' as const, regionId: 'area' }, kind: 'temperature' as const, temperaturePermille: -120, tintPermille: 0 }] : [])],
  regions: regional ? [region()] : [], protection: null,
});
const ids = (regional = false, prefix = 'preview'): CreativeAssignmentNativeIdsV1 => ({ baseLayerId: 'base', adjustmentLayerId: null,
  globalEffects: [{ instanceId: 'light', effectId: `${prefix}-e` }, { instanceId: 'warmth', effectId: `${prefix}-t` }],
  regionCarriers: regional ? [{ regionId: 'area', layerId: `${prefix}-area`, inheritedEffects: [{ instanceId: 'light', effectId: `${prefix}-ie` }, { instanceId: 'warmth', effectId: `${prefix}-it` }],
    localEffects: [{ instanceId: 'area-warmth', effectId: `${prefix}-local` }] }] : [],
});
function input(regional = false, prefix = 'preview'): CreativeAssignmentCompileInputV1 {
  const document = source(), treatment = graph(regional);
  return { sourceDocument: document, anchorDocument: document, graph: treatment, ownedIds: ids(regional, prefix), regions: treatment.regions };
}
function compile(value: CreativeAssignmentCompileInputV1): CreativeAssignmentCompiledV1 {
  const result = compileCreativeAssignmentGraphV1(value);
  if (result.code !== 'compiled') throw new Error(result.reason);
  return result;
}

describe('Creative Partner owned graph compiler', () => {
  it('keeps the immutable source, and emits actual exposure then temperature passes', () => {
    const request = input(), original = structuredClone(request.sourceDocument);
    const result = compile(request);
    expect(result.document.layers[0]!.effects).toEqual([
      { id: 'preview-e', type: 'exposure', params: { exposure: .25, blackLevel: 0 }, enabled: true, opacity: 1 },
      { id: 'preview-t', type: 'color-temperature', params: { temperature: .18, tint: 0 }, enabled: true, opacity: 1 },
    ]);
    expect(result.resourcePlan).toEqual([]);
    expect(result.proofRequirements).toEqual(['whole-photo-exact']);
    result.document.name = 'Mutated candidate'; result.document.embeddedColorProfile![0] = 255;
    result.document.layers[0]!.effects[0]!.params.exposure = 8;
    expect(request.sourceDocument).toEqual(original);
    expect(request.graph).toEqual(graph());
  });

  it('keeps separate inherited and local temperature nodes in the mask carrier', () => {
    const result = compile(input(true));
    expect(result.document.layers[1]!.effects.map(effect => [effect.type, effect.params])).toEqual([
      ['exposure', { exposure: .25, blackLevel: 0 }],
      ['color-temperature', { temperature: .18, tint: 0 }],
      ['color-temperature', { temperature: -.12, tint: 0 }],
    ]);
    expect(result.document.layers[1]).toMatchObject({ id: 'preview-area', hasMask: true, maskEnabled: true, maskLinked: true });
    expect(result.resourcePlan).toEqual([{ kind: 'copy-region', sourceLayerId: 'base', targetLayerId: 'preview-area', regionId: 'area' }]);
    expect(result.nativeNodeCount).toBe(5);
    expect(new Set(result.affectedEffectIds).size).toBe(5);
    expect(result.proofRequirements).toEqual(['whole-photo-exact', 'preserve-complement']);
    result.document.layers[0]!.effects[0]!.params.exposure = 7;
    expect(result.document.layers[1]!.effects[0]!.params.exposure).toBe(.25);
  });

  it('replaces global slots after Keep without adding nodes or using committed pixels as source', () => {
    const initial = input(true, 'kept'), first = compile(initial);
    const anchor = structuredClone(first.document); anchor.revision++;
    const changed: CreativeAssignmentGraphV1 = { ...initial.graph, operations: initial.graph.operations.map(operation => operation.instanceId === 'warmth'
      ? { ...operation, kind: 'temperature', temperaturePermille: 40, tintPermille: 0 } : operation) };
    const next = compile({ ...initial, anchorDocument: anchor, graph: changed });
    expect(next.document.revision).toBe(2);
    expect(next.document.layers.map(layer => layer.effects.map(effect => effect.params.temperature))).toEqual([[undefined, .04], [undefined, .04, -.12]]);
    expect(next.nativeNodeCount).toBe(first.nativeNodeCount);
    expect(first.document.layers[0]!.effects[1]!.params.temperature).toBe(.18);
    expect(initial.sourceDocument.layers[0]!.effects).toEqual([]);
    expect(compile({ ...initial, anchorDocument: anchor, graph: changed }).document).toEqual(next.document);
  });

  it('distinguishes absent temperature from an explicit zero-temperature pass', () => {
    const request = input();
    const absent = compile({ ...request, graph: { ...request.graph, operations: request.graph.operations.slice(0, 1) }, ownedIds: { ...request.ownedIds, globalEffects: request.ownedIds.globalEffects.slice(0, 1) } });
    const zero = compile({ ...request, graph: { ...request.graph, operations: [request.graph.operations[0]!, { ...globalOperations()[1]!, kind: 'temperature', temperaturePermille: 0, tintPermille: 0 }] } });
    expect(absent.nativeNodeCount).toBe(1);
    expect(zero.nativeNodeCount).toBe(2);
    expect(zero.document.layers[0]!.effects[1]!.params.temperature).toBe(0);
  });

  it('accepts a privately resolved area bound to a later kept anchor, retaining the immutable base', () => {
    const request = input(true), prior = compile(input());
    const anchor = structuredClone(prior.document); anchor.revision = 2;
    const accepted: CreativeAssignmentRegionV1 = { ...region(), source: { ...region().source, revision: 2, sourceDigest: 'd'.repeat(64) } };
    const result = compile({ ...request, anchorDocument: anchor, graph: { ...request.graph, regions: [accepted] }, regions: [accepted] });
    expect(result.document.revision).toBe(2);
    expect(result.document.layers[1]!.effects.map(effect => effect.params.temperature)).toEqual([undefined, .18, -.12]);
    expect(request.sourceDocument.revision).toBe(1);
    expect(request.sourceDocument.layers[0]!.effects).toEqual([]);
  });

  it('represents an explicitly empty treatment without inventing a neutral node', () => {
    const request = input();
    const result = compile({ ...request, graph: { ...request.graph, operations: [] }, ownedIds: { baseLayerId: 'base', adjustmentLayerId: null, globalEffects: [], regionCarriers: [] } });
    expect(result.document).toEqual(request.sourceDocument);
    expect(result.nativeNodeCount).toBe(0);
  });

  it.each(['effects', 'mask', 'selection', 'transform', 'second-layer'] as const)('refuses unsupported source %s instead of stripping it', kind => {
    const request = input();
    if (kind === 'effects') request.sourceDocument.layers[0]!.effects = [{ id: 'user-effect', type: 'exposure', params: { exposure: .1 }, enabled: false, opacity: .3 }];
    if (kind === 'mask') request.sourceDocument.layers[0]!.hasMask = true;
    if (kind === 'transform') request.sourceDocument.layers[0]!.rotation = 5;
    if (kind === 'second-layer') request.sourceDocument.layers.push(createRasterLayer({ id: 'foreign', name: 'Foreign', width: 9, height: 5 }));
    if (kind === 'selection') request.sourceDocument.selection = { id: 'selection', width: 9, height: 5, data: new Float32Array(45) } as NonNullable<typeof request.sourceDocument.selection>;
    const original = structuredClone(request.sourceDocument);
    expect(compileCreativeAssignmentGraphV1(request).code).toBe('refused');
    expect(request.sourceDocument).toEqual(original);
  });

  it('rejects order changes, duplicate kinds, missing masks, protection and unqualified tint', () => {
    const request = input(true);
    const badGraphs: CreativeAssignmentGraphV1[] = [
      { ...request.graph, operations: [...request.graph.operations].reverse() },
      { ...request.graph, operations: [globalOperations()[0]!, { ...globalOperations()[0]!, instanceId: 'another' }] },
      { ...request.graph, regions: [] },
      { ...request.graph, protection: { regionId: 'area', referenceBranchId: 'reference', referenceFrameId: 'frame', referenceGraphDigest: 'c'.repeat(64) } },
      { ...request.graph, operations: [{ ...globalOperations()[1]!, kind: 'temperature', temperaturePermille: 0, tintPermille: 10 }] },
    ];
    for (const bad of badGraphs) expect(compileCreativeAssignmentGraphV1({ ...request, graph: bad, regions: bad.regions }).code).toBe('refused');
  });

  it('rejects changed region source, scope, geometry, accepted metadata and polarity', () => {
    const request = input(true), accepted = region();
    const wrongRegions: CreativeAssignmentRegionV1[] = [
      { ...accepted, source: { ...accepted.source, revision: 2 } }, { ...accepted, source: { ...accepted.source, sourceTier: 'S2' } },
      { ...accepted, source: { ...accepted.source, documentId: 'other-photo' } }, { ...accepted, width: 8 },
      { ...accepted, polarity: 'protect-inside' }, { ...accepted, regionId: 'other' },
    ];
    for (const wrong of wrongRegions) expect(compileCreativeAssignmentGraphV1({ ...request, graph: { ...request.graph, regions: [wrong] }, regions: [wrong] }).code).toBe('refused');
    expect(compileCreativeAssignmentGraphV1({ ...request, regions: [{ ...accepted, acceptanceId: 'different' }] }).code).toBe('refused');
  });

  it('rejects duplicate native IDs, unused carrier slots and wrong inherited mappings', () => {
    const request = input(true), original = request.ownedIds, carrier = original.regionCarriers[0]!;
    const wrong: CreativeAssignmentNativeIdsV1[] = [
      { ...original, baseLayerId: 'missing' },
      { ...original, adjustmentLayerId: 'unqualified-backdrop' },
      { ...original, globalEffects: original.globalEffects.map(entry => ({ ...entry, effectId: 'same' })) },
      { ...original, regionCarriers: [{ ...carrier, layerId: 'base' }] },
      { ...original, regionCarriers: [{ ...carrier, inheritedEffects: [...carrier.inheritedEffects].reverse() }] },
      { ...original, regionCarriers: [{ ...carrier, localEffects: [] }] },
    ];
    for (const ownedIds of wrong) expect(compileCreativeAssignmentGraphV1({ ...request, ownedIds }).code).toBe('refused');
    const global = input();
    expect(compileCreativeAssignmentGraphV1({ ...global, ownedIds: original }).code).toBe('refused');
  });

  it('rejects untrusted graph extensions, sparse entries, cycles and invalid digests through CP01', () => {
    const request = input();
    const sparse = globalOperations(); delete sparse[0];
    const invalid: unknown[] = [
      { ...request.graph, permission: true }, { ...request.graph, sourceDigest: 'not-a-digest' },
      { ...request.graph, operations: sparse },
      { ...request.graph, operations: [{ ...request.graph.operations[0], resourceId: 'private' }] },
      { ...request.graph, operations: [{ ...request.graph.operations[0], exposureMilliEv: 2001 }] },
      { ...request.graph, operations: [{ ...request.graph.operations[0], exposureMilliEv: NaN }] },
      { ...request.graph, operations: [{ ...request.graph.operations[0], exposureMilliEv: -0 }] },
      { ...request.graph, operations: [request.graph.operations[0], request.graph.operations[0]] },
    ];
    const cyclic: Record<string, unknown> = { ...request.graph }; cyclic.protection = cyclic; invalid.push(cyclic);
    for (const bad of invalid) expect(compileCreativeAssignmentGraphV1({ ...request, graph: bad as CreativeAssignmentGraphV1 })).toEqual({ code: 'refused', reason: 'invalid-input' });
  });

  it('does not invoke accessors in untrusted graph, operation or local native-ID records', () => {
    const request = input(); let reads = 0;
    const graphGetter = { ...request.graph, get sourceDigest() { reads++; return sourceDigest; } };
    const opGetter = { ...request.graph.operations[0], get exposureMilliEv() { reads++; return 250; } };
    const nativeGetter = { ...request.ownedIds, get baseLayerId() { reads++; return 'base'; } };
    expect(compileCreativeAssignmentGraphV1({ ...request, graph: graphGetter }).code).toBe('refused');
    expect(compileCreativeAssignmentGraphV1({ ...request, graph: { ...request.graph, operations: [opGetter as CreativeAssignmentOperationV1] } }).code).toBe('refused');
    expect(compileCreativeAssignmentGraphV1({ ...request, ownedIds: nativeGetter }).code).toBe('refused');
    expect(reads).toBe(0);
  });

  it('requires the native mask digest grammar without treating it as pixel authority', () => {
    const request = input(true), malformed = { ...region(), maskDigest: 'b'.repeat(64) };
    expect(compileCreativeAssignmentGraphV1({ ...request, graph: { ...request.graph, regions: [malformed] }, regions: [malformed] })).toEqual({ code: 'refused', reason: 'invalid-input' });
    // A syntactically valid description can compile. The private host must still
    // resolve its actual accepted pixels; this result is never an opacity proof.
    expect(compile(request).code).toBe('compiled');
  });
});

describe('Creative Partner preview/publication native ID equivalence', () => {
  it.each([false, true])('allows only the declared exact remap (regional=%s)', regional => {
    const preview = compile(input(regional, 'preview')), committed = compile(input(regional, 'committed'));
    expect(creativeAssignmentPreparedGraphsMatchV1(preview, committed, { from: ids(regional, 'preview'), to: ids(regional, 'committed') })).toBe(true);
  });

  it.each(['parameter', 'missing-node', 'extra-node', 'enabled', 'opacity', 'mask', 'profile', 'name', 'revision', 'resource', 'count', 'proof'] as const)('rejects %s drift even when the native ID map is valid', change => {
    const preview = compile(input(true, 'preview')), committed = compile(input(true, 'committed'));
    const layer = committed.document.layers[1]!;
    if (change === 'parameter') layer.effects[2]!.params.temperature = -.1;
    if (change === 'missing-node') layer.effects.pop();
    if (change === 'extra-node') layer.effects.push({ id: 'extra', type: 'exposure', params: { exposure: 0, blackLevel: 0 }, enabled: true });
    if (change === 'enabled') layer.effects[2]!.enabled = false;
    if (change === 'opacity') layer.effects[2]!.opacity = .5;
    if (change === 'mask') layer.maskEnabled = false;
    if (change === 'profile') committed.document.embeddedColorProfile![1] = 7;
    if (change === 'name') committed.document.name = 'Unexpected';
    if (change === 'revision') committed.document.revision++;
    const altered = change === 'resource' ? { ...committed, resourcePlan: [] }
      : change === 'count' ? { ...committed, nativeNodeCount: 4 }
      : change === 'proof' ? { ...committed, proofRequirements: [] } : committed;
    expect(creativeAssignmentPreparedGraphsMatchV1(preview, altered, { from: ids(true, 'preview'), to: ids(true, 'committed') })).toBe(false);
  });

  it('rejects native remaps that reassign semantic roles or reuse IDs', () => {
    const preview = compile(input(true, 'preview')), committed = compile(input(true, 'committed')), target = ids(true, 'committed');
    expect(creativeAssignmentPreparedGraphsMatchV1(preview, committed, { from: ids(true, 'preview'), to: { ...target, globalEffects: [...target.globalEffects].reverse() } })).toBe(false);
    expect(creativeAssignmentPreparedGraphsMatchV1(preview, committed, { from: ids(true, 'preview'), to: { ...target, globalEffects: target.globalEffects.map(entry => ({ ...entry, effectId: 'same' })) } })).toBe(false);
  });
});
