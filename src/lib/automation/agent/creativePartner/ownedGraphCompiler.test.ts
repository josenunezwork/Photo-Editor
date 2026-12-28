import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer, createTextContent } from '@/model/Layer';
import { createGimpshopArchive, parseGimpshopProject } from '@/lib/project/gimpshop';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { CreativeAssignmentCompileInputV1, CreativeAssignmentCompiledV1, CreativeAssignmentNativeIdsV1 } from './assignmentPorts';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1, CreativeAssignmentOperationV1, CreativeAssignmentRegionV1 } from './assignmentTypes';
import { compileCreativeAssignmentGraphV1, creativeAssignmentPreparedGraphsMatchV1, interpretPhotoBeneathOverlaysV1, photoOverlayInsertionIndexV1 } from './ownedGraphCompiler';
import { CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1 } from './capabilityRelease';
import { CREATIVE_MAX_SOURCE_PIXELS_V1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import { classifyCreativePartnerExistingGraphV1 } from './existingGraphAdmission';
import { issueSubjectBackgroundCapabilityV1 } from './regions/subjectBackgroundCapability';
import { creativeInitialSourceShapeIsEligibleV1, creativeStreamedSourceShapeIsEligibleV1 } from '@/lib/automation/agent/creative/regions/regionalCorrectionAdmission';
import { layeredBackdropFixture } from './layeredBackdrop.testFixture';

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
const ids = (regional = false, prefix = 'preview'): CreativeAssignmentNativeIdsV1 => ({ strategy: 'masked-adjustment-v1', protectionLayerId: null, baseLayerId: 'base', adjustmentLayerId: null,
  globalEffects: [{ instanceId: 'light', effectId: `${prefix}-e` }, { instanceId: 'warmth', effectId: `${prefix}-t` }],
  regionAdjustments: regional ? [{ regionId: 'area', layerId: `${prefix}-area`,
    effects: [{ instanceId: 'area-warmth', effectId: `${prefix}-local` }] }] : [],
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
  it.each([undefined, 0xb89b88])('compiles and remaps a private recolour with source finish %s', sourceFinishRgb24 => {
    const request = input(true);
    const accepted = request.graph.regions[0]!;
    const recolor = { kind: 'recolor' as const, redByte: 24, greenByte: 44, blueByte: 97,
      referenceLumaPermille: 654, amountPermille: 1000, ...(sourceFinishRgb24 === undefined ? {} : { sourceFinishRgb24 }) };
    const capability = issueSubjectBackgroundCapabilityV1({
      sessionId: 's', assignmentId: 'a', intentRevision: 1, workEpoch: 1,
      attemptId: 'attempt', source: accepted.source, parentBranchId: null, origin: 'local',
    }, [accepted])!;
    const regional: CreativeAssignmentCompileInputV1 = { ...request, attemptOrigin: 'local',
      graph: { ...request.graph, operations: [...globalOperations(), {
        ...recolor, instanceId: 'area-warmth', scope: { kind: 'region', regionId: accepted.regionId },
      }] } };
    expect(compileCreativeAssignmentGraphV1(regional)).toEqual({ code: 'refused', reason: 'unsupported' });
    const preview = compile({ ...regional, subjectBackgroundCapability: capability });
    const keptIds = ids(true, 'kept');
    const kept = compile({ ...regional, subjectBackgroundCapability: capability, ownedIds: keptIds });
    expect(preview.document.layers[1]).toMatchObject({ hasMask: true, effects: [{ type: 'tritone' }] });
    expect(preview.document.layers[1]?.effects[0]?.params.sourceFinish).toBe(sourceFinishRgb24 === undefined ? undefined : '#b89b88');
    expect(creativeAssignmentPreparedGraphsMatchV1(preview, kept, { from: regional.ownedIds, to: keptIds })).toBe(true);

    const whole = input();
    expect(compileCreativeAssignmentGraphV1({ ...whole, attemptOrigin: 'local',
      graph: { ...whole.graph, operations: [{ ...recolor, instanceId: 'light', scope: { kind: 'whole-photo' } }] },
      ownedIds: { ...whole.ownedIds, globalEffects: whole.ownedIds.globalEffects.slice(0, 1) },
    })).toEqual({ code: 'refused', reason: 'unsupported' });
  });

  it('keeps an ordered local region between two whole-photo steps through the publication remap', () => {
    const request = input(true);
    const [first, last, middle] = request.graph.operations;
    const ordered = { ...request.graph, operationOrder: 'request' as const, operations: [first!, middle!, last!] };
    const orderedIds = (prefix: string): CreativeAssignmentNativeIdsV1 => ({
      ...ids(), globalEffects: [], orderedAdjustments: ordered.operations.map((operation, index) => ({
        regionId: operation.scope.kind === 'region' ? operation.scope.regionId : null,
        layerId: `${prefix}-layer-${index}`, effects: [{ instanceId: operation.instanceId, effectId: `${prefix}-effect-${index}` }],
      })),
    });
    const from = orderedIds('preview'), to = orderedIds('kept');
    const preview = compile({ ...request, ownedIds: from, graph: ordered, attemptOrigin: 'local' });
    const kept = compile({ ...request, ownedIds: to, graph: ordered, attemptOrigin: 'local' });
    expect(preview.document.layers.map(layer => [layer.id, layer.hasMask])).toEqual([
      ['base', false], ['preview-layer-0', false], ['preview-layer-1', true], ['preview-layer-2', false],
    ]);
    expect(preview.proofStages).toEqual([{ regionId: 'area', adjustmentLayerId: 'preview-layer-1' }]);
    expect(creativeAssignmentPreparedGraphsMatchV1(preview, kept, { from, to })).toBe(true);
    const layers = kept.document.layers;
    [layers[1], layers[2]] = [layers[2]!, layers[1]!];
    expect(creativeAssignmentPreparedGraphsMatchV1(preview, kept, { from, to })).toBe(false);
    expect(compileCreativeAssignmentGraphV1({ ...request, ownedIds: from, graph: ordered, attemptOrigin: 'model' })).toEqual({
      code: 'refused', reason: 'unsupported',
    });
  });

  it('appends exactly one S4 adjustment and remaps only owned IDs above all seven baseline layers', () => {
    const document = layeredBackdropFixture(), original = structuredClone(document);
    const request = { ...input(), sourceDocument: document, anchorDocument: document,
      ownedIds: { ...ids(), adjustmentLayerId: 'preview-global' } };
    const preview = compile(request);
    expect(preview.document.layers.slice(0, 7)).toEqual(original.layers);
    expect(preview.document.layers).toHaveLength(8);
    expect(preview.document.layers[7]).toMatchObject({ id: 'preview-global', type: 'adjustment', parentId: null, adjustmentScope: 'backdrop' });
    expect(preview.affectedLayerIds).toEqual(['preview-global']);
    const keptIds = { ...ids(false, 'kept'), adjustmentLayerId: 'kept-global' };
    const kept = compile({ ...request, ownedIds: keptIds });
    const remap = { from: request.ownedIds, to: keptIds };
    expect(creativeAssignmentPreparedGraphsMatchV1(preview, kept, remap)).toBe(true);
    kept.document.layers[4]!.text!.content = 'Changed';
    expect(creativeAssignmentPreparedGraphsMatchV1(preview, kept, remap)).toBe(false);
    expect(document).toEqual(original);
  });

  it('places photo adjustments beneath trailing text and shape overlays and preserves remap identity', () => {
    const base = createRasterLayer({ id: 'base', name: 'Photo', width: 24, height: 16 });
    const words = { ...createRasterLayer({ id: 'words', name: 'Title', width: 24, height: 16 }), text: { ...createTextContent(24, 16), content: 'SUNDAY', color: '#ffffff' } };
    const badge = { ...createRasterLayer({ id: 'badge', name: 'Shape', width: 24, height: 16 }), vector: { shapes: [] } };
    const document = createDocument({ id: 'post', name: 'Post', width: 24, height: 16, layers: [base, words, badge], activeLayerId: words.id });
    const original = structuredClone(document);
    const request = { ...input(), sourceDocument: document, anchorDocument: document,
      ownedIds: { ...ids(), adjustmentLayerId: 'preview-photo-dark' } };
    const preview = compile(request);
    expect(preview.document.layers.map(layer => layer.id)).toEqual(['base', 'preview-photo-dark', 'words', 'badge']);
    expect(preview.document.layers[2]).toEqual(original.layers[1]);
    expect(preview.document.layers[3]).toEqual(original.layers[2]);
    const keptIds = { ...ids(false, 'kept'), adjustmentLayerId: 'kept-photo-dark' };
    const kept = compile({ ...request, ownedIds: keptIds });
    expect(creativeAssignmentPreparedGraphsMatchV1(preview, kept, { from: request.ownedIds, to: keptIds })).toBe(true);
  });

  it('places beneath-overlay darkening below painted drawings while leaving placed photo layers alone', () => {
    const base = createRasterLayer({ id: 'base', name: 'Photo', width: 24, height: 16 });
    const drawing = createRasterLayer({ id: 'drawing', name: 'Drawing', width: 24, height: 16 });
    const document = createDocument({ id: 'sketch', name: 'Sketch', width: 24, height: 16, layers: [base, drawing], activeLayerId: drawing.id });
    const baseInput = input();
    const interpreted = interpretPhotoBeneathOverlaysV1(
      {
        attempt: { intentRevision: 1 },
        graph: { ...baseInput.graph, operations: [] },
        brief: { version: 'creative-assignment-v1', assignmentId: 'a1', originalText: 'make the background darker so I can read it', intentRevision: 1, clauses: [], context: null, involvement: 'collaborate' },
        text: 'make the background darker so I can read it',
      },
      [{ kind: 'exposure', exposureMilliEv: -350 }],
    );
    expect(interpreted.code).toBe('interpreted');
    if (interpreted.code !== 'interpreted') return;
    const op = interpreted.graph.operations[0]!;
    const request: CreativeAssignmentCompileInputV1 = {
      ...baseInput,
      graph: interpreted.graph,
      sourceDocument: document,
      anchorDocument: document,
      ownedIds: {
        strategy: 'masked-adjustment-v1',
        baseLayerId: 'base',
        adjustmentLayerId: 'preview-beneath-drawing',
        globalEffects: [{ instanceId: op.instanceId, effectId: 'preview-e' }],
        regionAdjustments: [],
        protectionLayerId: null,
      },
    };
    const preview = compile(request);
    expect(preview.document.layers.map(layer => layer.id)).toEqual(['base', 'preview-beneath-drawing', 'drawing']);
    const placedPhoto = {
      ...createRasterLayer({ id: 'placed', name: 'Placed', width: 24, height: 16 }),
      sourceProvenance: {
        version: 1 as const,
        importMode: 'place' as const,
        original: { name: 'placed.jpg', type: 'image/jpeg', byteSize: 100, lastModified: null, fingerprint: null },
        capabilities: { pixelStorage: 'embedded' as const, originalFileBytes: 'not-retained' as const, linkedFile: 'not-linked' as const, refresh: 'reimport-required' as const },
      },
    };
    expect(photoOverlayInsertionIndexV1([base, placedPhoto], true)).toBeNull();
  });

  it.each(['a hand-made mask', 'rasterized text', 'an opened project'] as const)('drafts over a photo with %s', async kind => {
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 5, height: 3 });
    const document = createDocument({ id: 'photo-document', name: 'Photo', width: 5, height: 3, layers: [layer] });
    document.activeLayerId = layer.id;
    let source = document;
    if (kind === 'an opened project') {
      const pixels = { width: 5, height: 3, data: new Uint8Array(60).fill(255) };
      layer.hasMask = true;
      const archive = await createGimpshopArchive({ document, viewport: { zoom: 1, panX: 0, panY: 0 }, readLayerPixels: () => pixels, readMaskPixels: () => pixels, encodePixels: () => Promise.resolve(Uint8Array.of(1)) });
      source = (await parseGimpshopProject(new File([archive as BlobPart], 'photo.gimpshop'))).document;
    } else {
      if (kind === 'rasterized text') Object.assign(layer, { text: createTextContent(5, 3), effects: [{ id: 'look', type: 'exposure', enabled: true, params: { exposure: 0.5 } }] });
      useEditorStore.getState().setDocument(document);
      useEditorStore.setState({ resourceBridge: { createMask: () => {}, deleteMask: () => {} } as unknown as LayerResourceBridge });
      if (kind === 'a hand-made mask') useEditorStore.getState().addLayerMask('white'); else useEditorStore.getState().rasterizeTextLayer('photo');
      source = useEditorStore.getState().document!;
      useEditorStore.setState({ resourceBridge: null });
    }
    expect(Object.entries(source.layers[0]!).some(([, value]) => value === undefined)).toBe(true);
    const global = kind === 'rasterized text' ? null : 'preview-global';
    const compiled = compileCreativeAssignmentGraphV1({ ...input(), sourceDocument: source, anchorDocument: source,
      ownedIds: { ...ids(), baseLayerId: source.layers[0]!.id, adjustmentLayerId: global } });
    expect(compiled.code).toBe('compiled');
  });

  it('refuses S4 regional work, missing owned adjustment and all-locked baselines', () => {
    const document = layeredBackdropFixture();
    const request = { ...input(), sourceDocument: document, anchorDocument: document,
      ownedIds: { ...ids(), adjustmentLayerId: 'preview-global' } };
    expect(compileCreativeAssignmentGraphV1({ ...request, graph: graph(true), regions: [region()] })).toEqual({ code: 'refused', reason: 'unsupported' });
    expect(compileCreativeAssignmentGraphV1({ ...request, ownedIds: ids() })).toEqual({ code: 'refused', reason: 'ownership-changed' });
    document.layers.forEach(layer => { layer.locked = true; });
    expect(compileCreativeAssignmentGraphV1(request)).toEqual({ code: 'refused', reason: 'unsupported' });
  });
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

  /**
   * R90. One reviewed area used to compile to a copied raster carrier that re-ran the whole-photo
   * nodes inside itself; that strategy is retired, and the single remaining shape stacks the area's
   * own treatment over the global result as a masked adjustment. The global nodes are therefore
   * applied exactly once, on the base, and the local layer carries only the area's own node.
   */
  it('stacks the area treatment over the global result as one masked adjustment', () => {
    const result = compile(input(true));
    expect(result.program).toMatchObject({
      queries: [{ id: 'area', query: { kind: 'person-selection', regionKey: 'area' } }],
      pre: [
        { kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure' } },
        { kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'color-temperature' } },
        { kind: 'adjust', where: { part: 'area' }, node: { type: 'color-temperature' } },
      ],
    });
    expect(result.document.layers[0]!.effects.map(effect => [effect.type, effect.params])).toEqual([
      ['exposure', { exposure: .25, blackLevel: 0 }],
      ['color-temperature', { temperature: .18, tint: 0 }],
    ]);
    expect(result.document.layers[1]!.effects.map(effect => [effect.type, effect.params])).toEqual([
      ['color-temperature', { temperature: -.12, tint: 0 }],
    ]);
    expect(result.document.layers[1]).toMatchObject({ id: 'preview-area', type: 'adjustment', hasMask: true, maskEnabled: true, maskLinked: true });
    expect(result.resourcePlan).toEqual([{ kind: 'mask-only', targetLayerId: 'preview-area', regionId: 'area' }]);
    expect(result.proofStages).toEqual([{ regionId: 'area', adjustmentLayerId: 'preview-area' }]);
    expect(result.nativeNodeCount).toBe(3);
    expect(new Set(result.affectedEffectIds).size).toBe(3);
    expect(result.proofRequirements).toEqual(['whole-photo-exact', 'preserve-complement']);
    result.document.layers[0]!.effects[0]!.params.exposure = 7;
    expect(result.document.layers[1]!.effects[0]!.params.temperature).toBe(-.12);
  });

  it('replaces global slots after Keep without adding nodes or using committed pixels as source', () => {
    const initial = input(true, 'kept'), first = compile(initial);
    const anchor = structuredClone(first.document); anchor.revision++;
    const changed: CreativeAssignmentGraphV1 = { ...initial.graph, operations: initial.graph.operations.map(operation => operation.instanceId === 'warmth'
      ? { ...operation, kind: 'temperature', temperaturePermille: 40, tintPermille: 0 } : operation) };
    const next = compile({ ...initial, anchorDocument: anchor, graph: changed });
    expect(next.document.revision).toBe(2);
    expect(next.document.layers.map(layer => layer.effects.map(effect => effect.params.temperature))).toEqual([[undefined, .04], [-.12]]);
    expect(next.nativeNodeCount).toBe(first.nativeNodeCount);
    expect(first.document.layers[0]!.effects[1]!.params.temperature).toBe(.18);
    expect(initial.sourceDocument.layers[0]!.effects).toEqual([]);
    expect(compile({ ...initial, anchorDocument: anchor, graph: changed }).document).toEqual(next.document);
  });

  it('keeps explicit zero-temperature slots and bypasses the local no-op at render time', () => {
    const request = input();
    const absent = compile({ ...request, graph: { ...request.graph, operations: request.graph.operations.slice(0, 1) }, ownedIds: { ...request.ownedIds, globalEffects: request.ownedIds.globalEffects.slice(0, 1) } });
    const zeroGraph: CreativeAssignmentGraphV1 = { ...request.graph, operations: [
      request.graph.operations[0]!, { ...globalOperations()[1]!, kind: 'temperature', temperaturePermille: 0, tintPermille: 0 },
    ] };
    const zero = compile({ ...request, graph: zeroGraph });
    const local = compile({ ...request, graph: zeroGraph, attemptOrigin: 'local' });
    expect(absent.nativeNodeCount).toBe(1);
    expect(zero.nativeNodeCount).toBe(2);
    expect(zero.document.layers[0]!.effects[1]).toMatchObject({ enabled: true, params: { temperature: 0 } });
    expect(local.document.layers[0]!.effects).toMatchObject([
      { type: 'exposure', enabled: true },
      { type: 'color-temperature', enabled: false, params: { temperature: 0, tint: 0 } },
    ]);
  });

  it('accepts a privately resolved area bound to a later kept anchor, retaining the immutable base', () => {
    const request = input(true), prior = compile(input());
    const anchor = structuredClone(prior.document); anchor.revision = 2;
    const accepted: CreativeAssignmentRegionV1 = { ...region(), source: { ...region().source, revision: 2, sourceDigest: 'd'.repeat(64) } };
    const result = compile({ ...request, anchorDocument: anchor, graph: { ...request.graph, regions: [accepted] }, regions: [accepted] });
    expect(result.document.revision).toBe(2);
    expect(result.document.layers[1]!.effects.map(effect => effect.params.temperature)).toEqual([-.12]);
    expect(request.sourceDocument.revision).toBe(1);
    expect(request.sourceDocument.layers[0]!.effects).toEqual([]);
  });

  it('represents an explicitly empty treatment without inventing a neutral node', () => {
    const request = input();
    const result = compile({ ...request, graph: { ...request.graph, operations: [] }, ownedIds: { strategy: 'masked-adjustment-v1', regionAdjustments: [], protectionLayerId: null, baseLayerId: 'base', adjustmentLayerId: null, globalEffects: [] } });
    expect(result.document).toEqual(request.sourceDocument);
    expect(result.nativeNodeCount).toBe(0);
  });

  it.each(['effects', 'mask', 'selection', 'transform', 'second-layer'] as const)('refuses unsupported source %s instead of stripping it', kind => {
    const request = input();
    if (kind === 'effects') request.sourceDocument.layers[0]!.effects = [{ id: 'user-effect', type: 'gaussian-blur', params: { stdDevX: 2, stdDevY: 2 }, enabled: false, opacity: .3 }];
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

  it('rejects duplicate native IDs, unused local slots and wrong local mappings', () => {
    const request = input(true), original = ids(true), adjustment = original.regionAdjustments[0]!;
    const wrong: CreativeAssignmentNativeIdsV1[] = [
      { ...original, baseLayerId: 'missing' },
      { ...original, adjustmentLayerId: 'unqualified-backdrop' },
      { ...original, globalEffects: original.globalEffects.map(entry => ({ ...entry, effectId: 'same' })) },
      { ...original, regionAdjustments: [{ ...adjustment, layerId: 'base' }] },
      { ...original, regionAdjustments: [{ ...adjustment, regionId: 'other-area' }] },
      { ...original, regionAdjustments: [{ ...adjustment, effects: [] }] },
    ];
    for (const ownedIds of wrong) expect(compileCreativeAssignmentGraphV1({ ...request, ownedIds }).code).toBe('refused');
    const global = input();
    expect(compileCreativeAssignmentGraphV1({ ...global, ownedIds: original }).code).toBe('refused');
  });

  /**
   * R90 read compatibility. `raster-carrier-v1` named a different native document — a copied
   * full-resolution raster layer per area — so a record still carrying it, or the `regionCarriers`
   * that strategy allocated, is refused rather than normalised onto the masked shape. Nothing
   * persists these IDs, so refusing costs no stored work and never mislabels one shape as another.
   */
  it('refuses a record naming the retired raster-carrier strategy or carrying its region carriers', () => {
    const request = input(true);
    const retired = { ...ids(true), strategy: 'raster-carrier-v1' };
    expect(compileCreativeAssignmentGraphV1({ ...request, ownedIds: retired as unknown as CreativeAssignmentNativeIdsV1 }))
      .toEqual({ code: 'refused', reason: 'ownership-changed' });
    const carriers = { ...ids(true), regionCarriers: [{ regionId: 'area', layerId: 'preview-carrier',
      inheritedEffects: [{ instanceId: 'light', effectId: 'preview-ie' }], localEffects: [{ instanceId: 'area-warmth', effectId: 'preview-local-2' }] }] };
    expect(compileCreativeAssignmentGraphV1({ ...request, ownedIds: carriers as unknown as CreativeAssignmentNativeIdsV1 }))
      .toEqual({ code: 'refused', reason: 'ownership-changed' });
  });

  it('rejects untrusted graph extensions, sparse entries, cycles and invalid digests through CP01', () => {
    const request = input();
    const sparse = globalOperations(); delete sparse[0];
    const invalid: unknown[] = [
      { ...request.graph, permission: true }, { ...request.graph, sourceDigest: 'not-a-digest' },
      { ...request.graph, operations: sparse },
      { ...request.graph, operations: [{ ...request.graph.operations[0], resourceId: 'private' }] },
      { ...request.graph, operations: [{ ...request.graph.operations[0], exposureMilliEv: 8001 }] },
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

describe('Creative Partner existing graph preservation', () => {
  function edited(tier: 'S2' | 'S3', prefix = 'preview'): CreativeAssignmentCompileInputV1 {
    const request = input(false, prefix);
    request.sourceDocument.layers[0]!.effects = [
      { id: 'user-exposure', type: 'exposure', params: { exposure: .7 }, enabled: false, opacity: .3 },
      { id: 'user-temperature', type: 'color-temperature', params: { temperature: -.2, tint: .1 }, enabled: true },
    ];
    if (tier === 'S2') return request;
    const upper = createRasterLayer({ id: 'user-upper', name: 'Upper photograph', width: 9, height: 5 });
    upper.opacity = .55; upper.hasMask = true; upper.maskEnabled = false; upper.locked = true;
    upper.effects = [{ id: 'user-vibrance', type: 'vibrance', params: { saturation: .2 }, enabled: true, opacity: .8 }];
    request.sourceDocument.layers.push(upper); request.sourceDocument.activeLayerId = upper.id;
    return { ...request, ownedIds: { ...request.ownedIds, adjustmentLayerId: `${prefix}-backdrop` } };
  }

  it('appends S2 owned effects after the unchanged user stack including absent fields and disabled nodes', () => {
    const request = edited('S2'), original = structuredClone(request.sourceDocument), result = compile(request);
    expect(result.document.layers[0]!.effects.slice(0, 2)).toEqual(original.layers[0]!.effects);
    expect(result.document.layers[0]!.effects.slice(2)).toMatchObject([{ id: 'preview-e', type: 'exposure' }, { id: 'preview-t', type: 'color-temperature' }]);
    expect(result.affectedLayerIds).toEqual(['base']); expect(result.affectedEffectIds).toEqual(['preview-e', 'preview-t']);
    expect(result.nativeNodeCount).toBe(2); expect(result.resourcePlan).toEqual([]); expect(request.sourceDocument).toEqual(original);
  });

  it('appends an S3 backdrop adjustment above unchanged raster, mask, alpha metadata and user nodes', () => {
    const request = edited('S3'), original = structuredClone(request.sourceDocument), result = compile(request);
    expect(result.document.layers.slice(0, 2)).toEqual(original.layers);
    expect(result.document.activeLayerId).toBe('user-upper');
    expect(result.document.layers[2]).toMatchObject({ id: 'preview-backdrop', type: 'adjustment', adjustmentScope: 'backdrop', parentId: null, hasMask: false,
      opacity: 1, effects: [{ id: 'preview-e', type: 'exposure' }, { id: 'preview-t', type: 'color-temperature' }] });
    expect(result.affectedLayerIds).toEqual(['preview-backdrop']); expect(result.affectedEffectIds).toEqual(['preview-e', 'preview-t']);
    expect(result.resourcePlan).toEqual([]); expect(result.proofRequirements).toEqual(['whole-photo-exact']); expect(request.sourceDocument).toEqual(original);
  });

  it.each(['S2', 'S3'] as const)('replaces only owned %s slots across a later live anchor', tier => {
    const firstInput = edited(tier), first = compile(firstInput), anchor = structuredClone(first.document); anchor.revision++;
    const request = { ...firstInput, anchorDocument: anchor, graph: { ...firstInput.graph, operations: firstInput.graph.operations.map(op => op.kind === 'temperature' ? { ...op, temperaturePermille: 40 } : op) } };
    const next = compile(request);
    expect(next.document.layers).toHaveLength(first.document.layers.length);
    expect(next.document.layers[tier === 'S2' ? 0 : 2]!.effects.map(effect => effect.id)).toEqual(first.document.layers[tier === 'S2' ? 0 : 2]!.effects.map(effect => effect.id));
    expect(next.document.layers[0]!.effects.slice(0, 2)).toEqual(firstInput.sourceDocument.layers[0]!.effects);
    expect(next.document.revision).toBe(anchor.revision);
  });

  it.each(['S2', 'S3'] as const)('remaps only owned %s IDs and rejects foreign-node changes', tier => {
    const before = edited(tier), after = edited(tier, 'kept'), preview = compile(before), committed = compile(after);
    const remap = { from: before.ownedIds, to: after.ownedIds };
    expect(creativeAssignmentPreparedGraphsMatchV1(preview, committed, remap)).toBe(true);
    for (const change of ['id', 'params', 'enabled', 'opacity', 'extra', 'missing'] as const) {
      const changed = structuredClone(committed), effects = changed.document.layers[0]!.effects;
      if (change === 'id') effects[0]!.id = 'foreign-remapped';
      if (change === 'params') effects[0]!.params.exposure = .8;
      if (change === 'enabled') effects[0]!.enabled = true;
      if (change === 'opacity') effects[0]!.opacity = .4;
      if (change === 'extra') effects.unshift({ id: 'unexpected', type: 'exposure', params: {}, enabled: true });
      if (change === 'missing') effects.shift();
      expect(creativeAssignmentPreparedGraphsMatchV1(preview, changed, remap)).toBe(false);
    }
  });

  it('refuses collisions with any user layer/effect identity, locked S2 edits and unqualified regions', () => {
    const request = edited('S3');
    for (const adjustmentLayerId of ['base', 'user-upper', 'user-vibrance']) expect(compileCreativeAssignmentGraphV1({ ...request, ownedIds: { ...request.ownedIds, adjustmentLayerId } }).code).toBe('refused');
    const collision = { ...request.ownedIds, globalEffects: [{ instanceId: 'light', effectId: 'user-temperature' }, request.ownedIds.globalEffects[1]!] };
    expect(compileCreativeAssignmentGraphV1({ ...request, ownedIds: collision }).code).toBe('refused');
    const locked = edited('S2'); locked.sourceDocument.layers[0]!.locked = true;
    expect(compileCreativeAssignmentGraphV1(locked).code).toBe('refused');
    for (const tier of ['S2', 'S3'] as const) {
      const current = edited(tier), regional = graph(true);
      expect(compileCreativeAssignmentGraphV1({ ...current, graph: regional, regions: regional.regions }).code).toBe('refused');
    }
  });
});

describe('Creative Partner seven-operation compiler envelope', () => {
  it.each(['gaussian-blur', 'sharpen'] as const)('builds exact ordered native nodes with %s while preserving an existing prefix', spatial => {
    const request = input();
    request.sourceDocument.layers[0]!.effects = [{ id: 'user-exposure', type: 'exposure', params: { exposure: .2 }, enabled: false }];
    const values: readonly CreativeAssignmentOperationValueV1[] = [
      { kind: 'exposure', exposureMilliEv: 250 }, { kind: 'brightness-contrast', brightnessPermille: 100, contrastPermille: -100 },
      { kind: 'temperature', temperaturePermille: 180, tintPermille: 50 }, { kind: 'vibrance', vibrancePermille: 100, saturationPermille: -100 },
      { kind: 'clarity', amountPermille: 100, radiusPixels: 8 }, spatial === 'gaussian-blur' ? { kind: 'gaussian-blur', stdDevMilliPixels: 1500 }
        : { kind: 'sharpen', stdDevMilliPixels: 750, scalePermille: 600, thresholdPermille: 20 },
    ] as const;
    const operations: CreativeAssignmentOperationV1[] = values.map((value, index) => ({ ...value, instanceId: `instance-${index}`, scope: { kind: 'whole-photo' } }));
    const ownedIds = { ...request.ownedIds, globalEffects: operations.map((operation, index) => ({ instanceId: operation.instanceId, effectId: `native-${index}` })) };
    const result = compile({ ...request, graph: { ...request.graph, operations }, ownedIds });
    expect(result.document.layers[0]!.effects.map(effect => effect.type)).toEqual(['exposure', 'exposure', 'brightness-contrast', 'color-temperature', 'vibrance', 'clarity', spatial]);
    expect(result.document.layers[0]!.effects[0]).toEqual(request.sourceDocument.layers[0]!.effects[0]);
    expect(result.nativeNodeCount).toBe(6);
    // Ask's clarity and sharpening use the edge-safe rule; nothing else gains the parameter.
    expect(result.document.layers[0]!.effects.filter(effect => effect.params.edgeSafe === 1).map(effect => effect.type))
      .toEqual(spatial === 'sharpen' ? ['clarity', 'sharpen'] : ['clarity']);
  });

  it('does not promote regional spatial filters or tint merely because their wire values parse', () => {
    const request = input(true), local = request.graph.operations[2]!;
    for (const value of [{ kind: 'clarity', amountPermille: 100, radiusPixels: 8 }, { kind: 'temperature', temperaturePermille: 100, tintPermille: 50 }] as const) {
      const replacement: CreativeAssignmentOperationV1 = { ...value, instanceId: local.instanceId, scope: local.scope };
      expect(compileCreativeAssignmentGraphV1({ ...request, graph: { ...request.graph, operations: [...request.graph.operations.slice(0, 2), replacement] } }).code).toBe('refused');
    }
  });
});

describe('Creative Partner ordered native masked adjustments', () => {
  function masked(count = 3, protect = false, tier: 'S0' | 'S2' | 'S3' = 'S0', prefix = 'preview'): CreativeAssignmentCompileInputV1 {
    const original = input(false, prefix);
    if (tier !== 'S0') original.sourceDocument.layers[0]!.effects = [{ id: 'user-effect', type: 'exposure', params: { exposure: .4 }, enabled: false, opacity: .7 }];
    if (tier === 'S3') {
      const upper = createRasterLayer({ id: 'user-upper', name: 'Upper', width: 9, height: 5 });
      upper.hasMask = true; upper.opacity = .4; upper.locked = true;
      original.sourceDocument.layers.push(upper);
    }
    const regions: CreativeAssignmentRegionV1[] = Array.from({ length: count + (protect ? 1 : 0) }, (_, index) => ({ ...region(), regionId: `area-${index}`, acceptanceId: `accept-${index}`,
      source: { ...region().source, sourceTier: tier }, polarity: index === count ? 'protect-inside' : 'edit-inside' }));
    const locals: CreativeAssignmentOperationV1[] = regions.slice(0, count).map((region, index) => ({ kind: 'temperature', temperaturePermille: (index + 1) * -60, tintPermille: 0,
      instanceId: `local-${index}`, scope: { kind: 'region', regionId: region.regionId } }));
    const protection = protect ? { regionId: regions[count]!.regionId, referenceBranchId: 'reference', referenceFrameId: 'frame', referenceGraphDigest: 'c'.repeat(64) } : null;
    const graph: CreativeAssignmentGraphV1 = { ...original.graph, operations: [...globalOperations(), ...locals], regions, protection };
    const ownedIds: CreativeAssignmentNativeIdsV1 = { strategy: 'masked-adjustment-v1', baseLayerId: 'base', adjustmentLayerId: tier === 'S3' ? `${prefix}-global` : null,
      globalEffects: original.ownedIds.globalEffects,
      regionAdjustments: locals.map((operation, index) => ({ regionId: regions[index]!.regionId, layerId: `${prefix}-area-${index}`, effects: [{ instanceId: operation.instanceId, effectId: `${prefix}-local-${index}` }] })),
      protectionLayerId: protect ? `${prefix}-protected` : null };
    return { ...original, graph, regions, ownedIds };
  }

  it.each(['S0', 'S2', 'S3'] as const)('emits three linear masked stacks on %s without duplicating global or user nodes', tier => {
    const request = masked(3, false, tier), result = compile(request), sourceCount = request.sourceDocument.layers.length;
    const firstLocal = sourceCount + (tier === 'S3' ? 1 : 0);
    expect(result.strategy).toBe('masked-adjustment-v1');
    expect(result.document.layers).toHaveLength(firstLocal + 3);
    expect(result.document.layers.slice(firstLocal).map(layer => ({ type: layer.type, scope: layer.adjustmentScope, mask: layer.hasMask, effects: layer.effects.length })))
      .toEqual(Array.from({ length: 3 }, () => ({ type: 'adjustment', scope: 'backdrop', mask: true, effects: 1 })));
    expect(result.resourcePlan).toEqual([0, 1, 2].map(index => ({ kind: 'mask-only', targetLayerId: `preview-area-${index}`, regionId: `area-${index}` })));
    expect(result.proofStages).toEqual([0, 1, 2].map(index => ({ regionId: `area-${index}`, adjustmentLayerId: `preview-area-${index}` })));
    expect(result.nativeNodeCount).toBe(5);
    if (tier === 'S3') expect(result.document.layers.slice(0, 2)).toEqual(request.sourceDocument.layers);
    if (tier === 'S2') expect(result.document.layers[0]!.effects[0]).toEqual(request.sourceDocument.layers[0]!.effects[0]);
  });

  it('adds no empty global adjustment on S3 when the graph has only area work, and still needs one for whole-photo work', () => {
    const areaOnly = (prefix: string): CreativeAssignmentCompileInputV1 => {
      const request = masked(1, false, 'S3', prefix);
      return { ...request, graph: { ...request.graph, operations: request.graph.operations.filter(operation => operation.scope.kind === 'region') },
        ownedIds: { ...request.ownedIds, adjustmentLayerId: null, globalEffects: [] } };
    };
    const preview = areaOnly('preview'), kept = areaOnly('kept');
    const result = compile(preview), sourceCount = preview.sourceDocument.layers.length;
    expect(result.document.layers.slice(0, sourceCount)).toEqual(preview.sourceDocument.layers);
    expect(result.document.layers.slice(sourceCount).map(layer => ({ id: layer.id, mask: layer.hasMask, effects: layer.effects.length })))
      .toEqual([{ id: 'preview-area-0', mask: true, effects: 1 }]);
    expect(creativeAssignmentPreparedGraphsMatchV1(result, compile(kept), { from: preview.ownedIds, to: kept.ownedIds })).toBe(true);
    const withGlobals = masked(1, false, 'S3');
    expect(compileCreativeAssignmentGraphV1({ ...withGlobals, ownedIds: { ...withGlobals.ownedIds, adjustmentLayerId: null } }))
      .toEqual({ code: 'refused', reason: 'ownership-changed' });
  });

  it('keeps the whole local exposure→temperature stack inside one native masked adjustment', () => {
    const request = masked(1), scope = { kind: 'region' as const, regionId: 'area-0' };
    if (request.ownedIds.strategy !== 'masked-adjustment-v1') throw new Error('Wrong fixture.');
    const graph = { ...request.graph, operations: [...globalOperations(), { kind: 'exposure' as const, exposureMilliEv: 250, instanceId: 'local-light', scope },
      { kind: 'temperature' as const, temperaturePermille: 0, tintPermille: 0, instanceId: 'local-warmth', scope: { ...scope } }] };
    const ownedIds = { ...request.ownedIds, regionAdjustments: [{ regionId: 'area-0', layerId: 'local-stack', effects: [{ instanceId: 'local-light', effectId: 'local-e' }, { instanceId: 'local-warmth', effectId: 'local-t' }] }] };
    const result = compile({ ...request, graph, ownedIds });
    expect(result.document.layers[1]!.effects).toMatchObject([{ type: 'exposure', params: { exposure: .25 } }, { type: 'color-temperature', params: { temperature: 0 } }]);
    expect(result.resourcePlan).toHaveLength(1); expect(result.nativeNodeCount).toBe(4);
  });

  it('appends one separate frozen-reference raster after every local adjustment and requests exact reference proof', () => {
    const request = masked(2, true), result = compile(request), last = result.document.layers[result.document.layers.length - 1]!;
    expect(last).toMatchObject({ id: 'preview-protected', type: 'raster', opacity: 1, hasMask: true, effects: [] });
    expect(result.resourcePlan[2]).toEqual({ kind: 'frozen-reference', targetLayerId: last.id, ...request.graph.protection });
    expect(result.proofRequirements).toEqual(['whole-photo-exact', 'preserve-complement', 'protected-reference']);
    expect(result.proofStages).toHaveLength(2); expect(result.nativeNodeCount).toBe(4);
  });

  it('allows protection to reuse a treated binding while preserving its independent later frozen reference', () => {
    const request = masked(3);
    if (request.ownedIds.strategy !== 'masked-adjustment-v1') throw new Error('Wrong fixture.');
    const protection = { regionId: 'area-1', referenceBranchId: 'kept-H1', referenceFrameId: 'frame-H1', referenceGraphDigest: 'd'.repeat(64) };
    const result = compile({ ...request, graph: { ...request.graph, protection }, ownedIds: { ...request.ownedIds, protectionLayerId: 'frozen-last' } });
    expect(result.proofStages).toHaveLength(3); expect(result.document.layers).toHaveLength(5);
    expect(result.resourcePlan[3]).toEqual({ kind: 'frozen-reference', targetLayerId: 'frozen-last', ...protection });
    expect(result.document.layers[2]!.effects[0]!.params.temperature).toBe(-.12);
  });

  it('rebuilds global steering against the immutable source while retaining ordered local slots and accepted references', () => {
    const request = masked(3), first = compile(request), anchor = structuredClone(first.document); anchor.revision++;
    const graph = { ...request.graph, operations: request.graph.operations.map(op => op.kind === 'temperature' && op.scope.kind === 'whole-photo' ? { ...op, temperaturePermille: 40 } : op) };
    const next = compile({ ...request, anchorDocument: anchor, graph });
    expect(next.document.layers.slice(1)).toEqual(first.document.layers.slice(1)); expect(next.proofStages).toEqual(first.proofStages);
    expect(next.document.layers[0]!.effects[1]!.params.temperature).toBe(.04); expect(next.document.revision).toBe(anchor.revision);
  });

  it('accepts exact native remapping and rejects changed order, frozen references, masks, proof stages and resource roles', () => {
    const before = masked(2, true), after = masked(2, true, 'S0', 'kept');
    const preview = compile(before), committed = compile(after), remap = { from: before.ownedIds, to: after.ownedIds };
    expect(creativeAssignmentPreparedGraphsMatchV1(preview, committed, remap)).toBe(true);
    for (const change of ['order', 'mask', 'reference', 'proof-stage', 'resource-role', 'resource-extension'] as const) {
      const changed = structuredClone(committed);
      if (change === 'order') [changed.document.layers[1], changed.document.layers[2]] = [changed.document.layers[2]!, changed.document.layers[1]!];
      if (change === 'mask') changed.document.layers[1]!.maskEnabled = false;
      if (change === 'reference') Object.assign(changed.resourcePlan[2]!, { referenceFrameId: 'different-frame' });
      if (change === 'proof-stage') Object.assign(changed.proofStages[0]!, { regionId: 'different-area' });
      if (change === 'resource-role') Object.assign(changed.resourcePlan[0]!, { kind: 'frozen-reference' });
      if (change === 'resource-extension') Object.assign(changed.resourcePlan[2]!, { opaque: true });
      expect(creativeAssignmentPreparedGraphsMatchV1(preview, changed, remap)).toBe(false);
    }
  });

  it('rejects mixed strategies, extra/missing/reordered adjustment IDs and mismatched protection presence', () => {
    const request = masked(2, true);
    if (request.ownedIds.strategy !== 'masked-adjustment-v1') throw new Error('Wrong fixture.');
    const invalid: unknown[] = [
      { ...request.ownedIds, strategy: 'arbitrary' }, { ...request.ownedIds, strategy: 'raster-carrier-v1' },
      { ...request.ownedIds, regionAdjustments: [...request.ownedIds.regionAdjustments].reverse() },
      { ...request.ownedIds, regionAdjustments: request.ownedIds.regionAdjustments.slice(1) },
      { ...request.ownedIds, protectionLayerId: null }, { ...request.ownedIds, protectionLayerId: 'base' },
    ];
    for (const ownedIds of invalid) expect(compileCreativeAssignmentGraphV1({ ...request, ownedIds: ownedIds as CreativeAssignmentNativeIdsV1 }).code).toBe('refused');
    const oversized = masked(3, true); expect(compileCreativeAssignmentGraphV1(oversized).code).toBe('refused');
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
    if (change === 'parameter') layer.effects[0]!.params.temperature = -.1;
    if (change === 'missing-node') layer.effects.pop();
    if (change === 'extra-node') layer.effects.push({ id: 'extra', type: 'exposure', params: { exposure: 0, blackLevel: 0 }, enabled: true });
    if (change === 'enabled') layer.effects[0]!.enabled = false;
    if (change === 'opacity') layer.effects[0]!.opacity = .5;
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

/**
 * R79. The compiler used to bound every source at a literal `3_000_000`, which refused the streamed
 * whole-photo tier before the release registry could apply. The bound is now per path and read off
 * the registry: only a pristine whole-photo pointwise recipe inside the declared streamed envelope
 * goes above `CREATIVE_MAX_SOURCE_PIXELS_V1`, and everything that retains a full-resolution frame
 * refuses `capacity` there.
 */
describe('Creative Partner streamed source tier admission', () => {
  const streamed = CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1['whole-photo-seven-v1'].streamedTierQualification!;
  const tierHeight = streamed.qualifiedPixels / streamed.maximumDimension;

  function scaled(width: number, height: number, regional = false, prefix = 'preview'): CreativeAssignmentCompileInputV1 {
    const request = input(regional, prefix), document = request.sourceDocument;
    document.width = width; document.height = height;
    for (const layer of document.layers) { layer.size = { w: width, h: height }; layer.sourceSize = { w: width, h: height }; }
    const regions = request.graph.regions.map(entry => ({ ...entry, width, height,
      maskDigest: `a8:${width}x${height}:${width * height}:0:0`, source: { ...entry.source, width, height } }));
    const graph = { ...request.graph, regions };
    return { ...request, sourceDocument: document, anchorDocument: document, graph, regions };
  }

  it('reproduces the pre-change classification: a pristine raster above three megapixels is not S0-shaped by the full-frame entry', () => {
    const document = scaled(4000, 3000).sourceDocument;
    expect(creativeInitialSourceShapeIsEligibleV1(document)).toBe(false);
    expect(creativeStreamedSourceShapeIsEligibleV1(document)).toBe(true);
    // Only the topology classifier can see it through the old entry, and it can only call a pristine
    // raster `S2`. That mislabel is exactly why the shape bound is split rather than shared.
    expect(classifyCreativePartnerExistingGraphV1(document)).toMatchObject({ code: 'topology-supported', tier: 'S2', existingEffectCount: 0 });
  });

  it.each([[4000, 3000], [6000, 4000]])('compiles a pristine whole-photo pointwise recipe at %ix%i', (width, height) => {
    // The tier is live, so this is the compiled direction unconditionally; the refused direction is
    // the flag itself, pinned in `capabilityRelease.test.ts`.
    expect(streamed.hostAdmitted).toBe(true);
    const result = compileCreativeAssignmentGraphV1(scaled(width!, height!));
    expect(result.code).toBe('compiled');
    if (result.code !== 'compiled') return;
    expect(result.document.layers).toHaveLength(1);
    expect(result.document.layers[0]!.effects.map(effect => effect.type)).toEqual(['exposure', 'color-temperature']);
    expect(result.affectedLayerIds).toEqual(['base']);
    expect(result.proofRequirements).toEqual(['whole-photo-exact']);
    expect(result.resourcePlan).toEqual([]);
  });

  it('refuses capacity for every shape that retains a full-resolution frame above the unchanged bound', () => {
    // An already-edited stack: the S2 preservation path holds the frame, so it keeps the 3 MP bound.
    const edited = scaled(4000, 3000);
    edited.sourceDocument.layers[0]!.effects = [{ id: 'user-exposure', type: 'exposure', params: { exposure: .7 }, enabled: true }];
    expect(compileCreativeAssignmentGraphV1(edited)).toEqual({ code: 'refused', reason: 'capacity' });
    // A region and a protected appearance each retain frames per pixel.
    expect(compileCreativeAssignmentGraphV1(scaled(4000, 3000, true))).toEqual({ code: 'refused', reason: 'capacity' });
    const protectedGraph = scaled(4000, 3000, true);
    expect(compileCreativeAssignmentGraphV1({ ...protectedGraph, graph: { ...protectedGraph.graph,
      protection: { regionId: 'area', referenceBranchId: 'reference', referenceFrameId: 'frame', referenceGraphDigest: 'b'.repeat(64) } } }))
      .toEqual({ code: 'refused', reason: 'capacity' });
    // One pixel of area past the declared tier, and one pixel of edge past the declared maximum.
    expect(compileCreativeAssignmentGraphV1(scaled(streamed.maximumDimension, tierHeight + 1))).toEqual({ code: 'refused', reason: 'capacity' });
    // Past the declared maximum edge while comfortably inside the qualified area: a 6001x1000 source
    // is 6 MP, so only the edge disqualifies it. `maximumDimension` is the widest edge measured.
    const elongated = scaled(streamed.maximumDimension + 1, 1000);
    expect(elongated.sourceDocument.width * elongated.sourceDocument.height).toBeLessThan(streamed.qualifiedPixels);
    expect(compileCreativeAssignmentGraphV1(elongated)).toEqual({ code: 'refused', reason: 'capacity' });
  });

  it('refuses capacity for the spatial family above the bound and keeps it executable below it', () => {
    for (const value of [{ kind: 'clarity' as const, amountPermille: 100, radiusPixels: 8 },
      { kind: 'gaussian-blur' as const, stdDevMilliPixels: 1500 },
      { kind: 'sharpen' as const, stdDevMilliPixels: 750, scalePermille: 600, thresholdPermille: 0 }]) {
      expect(streamed.operations).not.toContain(value.kind);
      const spatial = (width: number, height: number): CreativeAssignmentCompileInputV1 => {
        const request = scaled(width, height);
        const operations: CreativeAssignmentOperationV1[] = [{ ...value, instanceId: 'shape', scope: { kind: 'whole-photo' } }];
        return { ...request, graph: { ...request.graph, operations },
          ownedIds: { ...request.ownedIds, globalEffects: [{ instanceId: 'shape', effectId: 'preview-shape' }] } };
      };
      expect(compileCreativeAssignmentGraphV1(spatial(4000, 3000))).toEqual({ code: 'refused', reason: 'capacity' });
      // Its unchanged 3 MP qualification is untouched: the same recipe still compiles at the bound.
      const small = spatial(2000, 1500);
      expect(small.sourceDocument.width * small.sourceDocument.height).toBe(CREATIVE_MAX_SOURCE_PIXELS_V1);
      expect(compileCreativeAssignmentGraphV1(small).code).toBe('compiled');
    }
  });

  it('leaves every shape at or below the unchanged bound exactly as it was', () => {
    expect(compile(scaled(2000, 1500)).document.layers[0]!.effects.map(effect => effect.type)).toEqual(['exposure', 'color-temperature']);
    expect(compile(scaled(2000, 1500, true)).resourcePlan).toEqual([{ kind: 'mask-only', targetLayerId: 'preview-area', regionId: 'area' }]);
    const edited = scaled(2000, 1500);
    edited.sourceDocument.layers[0]!.effects = [{ id: 'user-exposure', type: 'exposure', params: { exposure: .7 }, enabled: true }];
    expect(compile(edited).document.layers[0]!.effects.map(effect => effect.id)).toEqual(['user-exposure', 'preview-e', 'preview-t']);
  });
});

describe('document-relative on-device nodes', () => {
  function large(width: number, origin: 'local' | 'model', relative?: readonly string[]) {
    const height = width * 2 / 3;
    const document = createDocument({ id: 'photo', name: 'photo', width, height,
      layers: [createRasterLayer({ id: 'base', name: 'photo', width, height })] });
    const treatment: CreativeAssignmentGraphV1 = { ...graph(), operations: [
      { instanceId: 'blur', scope: { kind: 'whole-photo' }, kind: 'gaussian-blur', stdDevMilliPixels: 8000 },
      { instanceId: 'grain', scope: { kind: 'whole-photo' }, kind: 'film-grain', grainPermille: 80 },
    ] };
    return { ...input(), sourceDocument: document, anchorDocument: document, graph: treatment, regions: [], attemptOrigin: origin,
      documentUnitInstanceIds: relative, ownedIds: { ...ids(), globalEffects: [{ instanceId: 'blur', effectId: 'native-blur' }, { instanceId: 'grain', effectId: 'native-grain' }] } };
  }
  it('keeps the same normalized radii and grain size from 1500 to 6000 pixels', () => {
    const small = compile(large(1500, 'local')), big = compile(large(6000, 'local'));
    expect(small.document.layers[0]!.effects.map(node => node.params)).toEqual([
      { stdDevX: 8, stdDevY: 8 }, { evenGrain: 1, intensity: 0.08, size: 1, monochrome: true },
    ]);
    expect(big.document.layers[0]!.effects.map(node => node.params)).toEqual([
      { stdDevX: 32, stdDevY: 32 }, { evenGrain: 1, intensity: 0.08, size: 4, monochrome: true },
    ]);
  });
  it('retains a model node’s pixel units while a local slider steers it', () => {
    const document = compile(large(3000, 'local', []));
    expect(document.document.layers[0]!.effects[0]!.params.stdDevX).toBe(8);
  });
  it('does not lend large local compilation to an unqualified model graph', () => {
    expect(compileCreativeAssignmentGraphV1(large(6000, 'model')).code).toBe('refused');
    expect(compileCreativeAssignmentGraphV1(large(8064, 'local')).code).toBe('compiled');
  });
  it.each(['gaussian-blur', 'sharpen'] as const)('compiles local regional %s and tone operations to masked adjustments with scaled document units', spatial => {
    const width = 4500, height = 3000;
    const document = createDocument({
      id: 'photo', name: 'photo', width, height,
      layers: [createRasterLayer({ id: 'base', name: 'photo', width, height })],
    });
    const accepted: CreativeAssignmentRegionV1 = {
      ...region(),
      width, height,
      maskDigest: `a8:${width}x${height}:${width * height}:1000:255000`,
      source: { ...region().source, sourceTier: 'S1', width, height },
    };
    const operations: CreativeAssignmentOperationV1[] = [
      { instanceId: 'bright', scope: { kind: 'region', regionId: accepted.regionId }, kind: 'exposure', exposureMilliEv: 240 },
      { instanceId: 'desat', scope: { kind: 'region', regionId: accepted.regionId }, kind: 'vibrance', vibrancePermille: 0, saturationPermille: -350 },
      { instanceId: 'soft', scope: { kind: 'region', regionId: accepted.regionId }, kind: 'clarity', amountPermille: -240, radiusPixels: 12 },
      spatial === 'gaussian-blur'
        ? { instanceId: 'spatial', scope: { kind: 'region', regionId: accepted.regionId }, kind: 'gaussian-blur', stdDevMilliPixels: 3000 }
        : { instanceId: 'spatial', scope: { kind: 'region', regionId: accepted.regionId }, kind: 'sharpen', stdDevMilliPixels: 900, scalePermille: 900, thresholdPermille: 0 },
    ];
    const regionalGraph: CreativeAssignmentGraphV1 = { ...graph(true), regions: [accepted], operations };
    const ownedIds: CreativeAssignmentNativeIdsV1 = {
      strategy: 'masked-adjustment-v1',
      baseLayerId: 'base',
      adjustmentLayerId: null,
      globalEffects: [],
      regionAdjustments: [{
        regionId: accepted.regionId,
        layerId: 'preview-eyes',
        effects: operations.map((op, index) => ({ instanceId: op.instanceId, effectId: `preview-effect-${index}` })),
      }],
      protectionLayerId: null,
    };
    const localCompiled = compile({
      sourceDocument: document,
      anchorDocument: document,
      graph: regionalGraph,
      ownedIds,
      regions: [accepted],
      attemptOrigin: 'local',
    });
    expect(localCompiled.document.layers).toHaveLength(2);
    expect(localCompiled.document.layers[1]).toMatchObject({
      id: 'preview-eyes',
      type: 'adjustment',
      hasMask: true,
      effects: [
        { type: 'exposure', params: { exposure: 0.24, blackLevel: 0 } },
        { type: 'vibrance', params: { vibrance: 0, saturation: -0.35 } },
        { type: 'clarity', params: { amount: -0.24, radius: 36 } },
        spatial === 'gaussian-blur'
          ? { type: 'gaussian-blur', params: { stdDevX: 9, stdDevY: 9 } }
          : { type: 'sharpen', params: { stdDev: 2.7, scale: 0.9, threshold: 0 } },
      ],
    });
    expect(localCompiled.proofRequirements).toEqual(['whole-photo-exact', 'preserve-complement']);
    expect(compileCreativeAssignmentGraphV1({
      sourceDocument: document,
      anchorDocument: document,
      graph: regionalGraph,
      ownedIds,
      regions: [accepted],
      attemptOrigin: 'model',
    }).code).toBe('refused');
  });

  it('compiles local background color-fill stages with subjectSafeMask and refuses whole-photo color-fill', () => {
    const document = source();
    const localRegion: CreativeAssignmentRegionV1 = { ...region(), provenance: 'local-match' };
    const capability = issueSubjectBackgroundCapabilityV1(
      { sessionId: 's', assignmentId: 'a', intentRevision: 1, workEpoch: 1, attemptId: 'attempt-1', source: localRegion.source, parentBranchId: null, origin: 'local' },
      [localRegion],
    )!;
    const solidGraph: CreativeAssignmentGraphV1 = {
      version: 'creative-assignment-graph-v1',
      sourceDigest,
      operations: [{
        instanceId: 'bg-fill',
        scope: { kind: 'region', regionId: 'area' },
        kind: 'color-fill',
        opacityPermille: 1000,
        redByte: 226,
        greenByte: 228,
        blueByte: 231,
        transparentPermille: 0,
      }],
      regions: [localRegion],
      protection: null,
    };
    const owned: CreativeAssignmentNativeIdsV1 = {
      strategy: 'masked-adjustment-v1',
      protectionLayerId: null,
      baseLayerId: 'base',
      adjustmentLayerId: null,
      globalEffects: [],
      regionAdjustments: [{ regionId: 'area', layerId: 'bg-layer', effects: [{ instanceId: 'bg-fill', effectId: 'bg-effect' }] }],
    };
    const solid = compile({
      sourceDocument: document,
      anchorDocument: document,
      graph: solidGraph,
      ownedIds: owned,
      regions: [localRegion],
      attemptOrigin: 'local',
      subjectBackgroundCapability: capability,
    });
    expect(solid.document.layers[1]!.effects).toEqual([{
      id: 'bg-effect',
      type: 'color-fill',
      params: { color: '#e2e4e7', opacity: 1, subjectSafeMask: true },
      enabled: true,
      opacity: 1,
    }]);

    const transparentGraph: CreativeAssignmentGraphV1 = {
      ...solidGraph,
      operations: [{ ...solidGraph.operations[0]!, kind: 'color-fill', opacityPermille: 1000, redByte: 0, greenByte: 0, blueByte: 0, transparentPermille: 1000 }],
    };
    const transparent = compile({
      sourceDocument: document,
      anchorDocument: document,
      graph: transparentGraph,
      ownedIds: owned,
      regions: [localRegion],
      attemptOrigin: 'local',
      subjectBackgroundCapability: capability,
    });
    expect(transparent.document.layers[1]!.effects).toEqual([{
      id: 'bg-effect',
      type: 'color-fill',
      params: { color: '#000000', opacity: 1, subjectSafeMask: true, transparent: true },
      enabled: true,
      opacity: 1,
    }]);

    // Only a mask that carries a floor shadow says so, and only about itself.
    const floorShadow = { floorShadow: '1x1:/w==', floorShadowPlace: [1, 0, 0, 0, 1, 0] }, { attemptOrigin, ...held } = { attemptOrigin: 'local' as const, sourceDocument: document, anchorDocument: document, graph: solidGraph, ownedIds: owned, regions: [localRegion] };
    const attempt = { sessionId: 's', assignmentId: 'a', intentRevision: 1, workEpoch: 1, attemptId: 'attempt-1', source: localRegion.source, parentBranchId: null, origin: attemptOrigin };
    const paramsWith = (regions: readonly CreativeAssignmentRegionV1[], shaded: CreativeAssignmentRegionV1) => compile({ ...held, attemptOrigin,
      subjectBackgroundCapability: issueSubjectBackgroundCapabilityV1(attempt, regions, value => value === shaded ? floorShadow : null)! }).document.layers[1]!.effects[0]!.params;
    const other: CreativeAssignmentRegionV1 = { ...localRegion, regionId: 'other', acceptanceId: 'other-acceptance' };
    expect(paramsWith([localRegion], localRegion)).toEqual({ color: '#e2e4e7', opacity: 1, subjectSafeMask: true, ...floorShadow });
    expect(paramsWith([localRegion, other], other)).toEqual({ color: '#e2e4e7', opacity: 1, subjectSafeMask: true });

    const wholePhotoFill: CreativeAssignmentGraphV1 = {
      ...solidGraph,
      regions: [],
      operations: [{ ...solidGraph.operations[0]!, scope: { kind: 'whole-photo' } }],
    };
    expect(compileCreativeAssignmentGraphV1({
      sourceDocument: document,
      anchorDocument: document,
      graph: wholePhotoFill,
      ownedIds: { ...owned, regionAdjustments: [], globalEffects: [{ instanceId: 'bg-fill', effectId: 'bg-effect' }] },
      regions: [],
      attemptOrigin: 'local',
    }).code).toBe('refused');
  });
});
