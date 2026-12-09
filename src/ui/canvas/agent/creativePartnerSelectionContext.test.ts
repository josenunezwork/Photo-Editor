import { describe, expect, it, vi } from 'vitest';
import { createDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { rasterizeRectangle } from '@/model/Selection';
import type { CreativeAssignmentCompiledV1, CreativeAssignmentCompilerPortV1, CreativeAssignmentNativeIdsV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { CREATIVE_ASSIGNMENT_COMPILER_V1 } from '@/lib/automation/agent/creativePartner/ownedGraphCompiler';
import { createCreativePartnerSelectionNeutralCompilerV1, creativePartnerDocumentModelV1, creativePartnerDocumentWithoutSelectionV1 } from './creativePartnerSelectionContext';

const photo = (selected: boolean): Document => {
  const document = createDocument({ id: 'photo', name: 'Photo', width: 4, height: 3,
    layers: [createRasterLayer({ id: 'base', name: 'Base', width: 4, height: 3 })], activeLayerId: 'base' });
  return selected ? { ...document, selection: rasterizeRectangle({ x: 1, y: 0, w: 2, h: 3 }, { width: 4, height: 3, antialias: false }) } : document;
};
const warm: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null,
  operations: [{ instanceId: 'warm', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille: 200, tintPermille: 0 }] };
const ids: CreativeAssignmentNativeIdsV1 = { strategy: 'masked-adjustment-v1', baseLayerId: 'base', adjustmentLayerId: null,
  globalEffects: [{ instanceId: 'warm', effectId: 'cp-global-1' }], regionAdjustments: [], protectionLayerId: null };

describe('MAGIC1 T selection-neutral document model', () => {
  it('is byte-identical to JSON.stringify without a selection or embedded profile', () => {
    const document = photo(false);
    expect(creativePartnerDocumentModelV1(document)).toBe(JSON.stringify(document));
  });

  it('compares every embedded profile byte without expanding a camera profile into numeric keys', () => {
    const profile = new Uint8Array(557_168);
    const document = { ...photo(false), embeddedColorProfile: profile };
    const model = creativePartnerDocumentModelV1(document);
    expect(model.length).toBeLessThan(profile.length * 2);
    expect(creativePartnerDocumentModelV1({ ...document, embeddedColorProfile: profile.slice() })).toBe(model);
    profile[profile.length - 1] = 1;
    expect(creativePartnerDocumentModelV1(document)).not.toBe(model);
  });
  it('elides the selection plane but changes with the selection object, its plane or its fields', () => {
    const document = photo(true);
    const model = creativePartnerDocumentModelV1(document);
    expect(model).not.toBe(JSON.stringify(document));
    expect(model).not.toContain('"data"');
    expect(creativePartnerDocumentModelV1({ ...document })).toBe(model);
    // Another selection with identical pixels is another selection.
    expect(creativePartnerDocumentModelV1({ ...document, selection: { ...document.selection!, data: document.selection!.data.slice() } })).not.toBe(model);
    expect(creativePartnerDocumentModelV1({ ...document, selection: { ...document.selection! } })).not.toBe(model);
    expect(creativePartnerDocumentModelV1({ ...document, selection: { ...document.selection!, feather: 3 } })).not.toBe(model);
    expect(creativePartnerDocumentModelV1({ ...document, selection: null })).not.toBe(model);
    // Everything else in the document still counts.
    expect(creativePartnerDocumentModelV1({ ...document, revision: document.revision + 1 })).not.toBe(model);
  });

  it('strips the selection into one stable twin and leaves a selection-free document as it is', () => {
    const plain = photo(false);
    expect(creativePartnerDocumentWithoutSelectionV1(plain)).toBe(plain);
    const selected = photo(true);
    const twin = creativePartnerDocumentWithoutSelectionV1(selected);
    expect(twin.selection).toBeNull();
    expect(twin.layers).toBe(selected.layers);
    expect(creativePartnerDocumentWithoutSelectionV1(selected)).toBe(twin);
    expect(selected.selection).not.toBeNull();
  });
});

describe('MAGIC1 T selection-neutral compiler', () => {
  const compiler = createCreativePartnerSelectionNeutralCompilerV1(CREATIVE_ASSIGNMENT_COMPILER_V1);

  it('compiles a photo with a selection, and puts the very same selection object back', () => {
    const source = photo(true);
    // The plain compiler refuses any anchor with a selection.
    expect(CREATIVE_ASSIGNMENT_COMPILER_V1.compile({ sourceDocument: source, anchorDocument: source, graph: warm, ownedIds: ids, regions: [] }).code).toBe('refused');
    const compiled = compiler.compile({ sourceDocument: source, anchorDocument: source, graph: warm, ownedIds: ids, regions: [] });
    if (compiled.code !== 'compiled') throw new Error(compiled.reason);
    expect(compiled.document.selection).toBe(source.selection);
    expect(compiled.document.layers[0]!.effects.map(effect => effect.type)).toEqual(['color-temperature']);
    // The stripped twin means the same selection.
    const twin = compiler.compile({ sourceDocument: source, anchorDocument: creativePartnerDocumentWithoutSelectionV1(source), graph: warm, ownedIds: ids, regions: [] });
    if (twin.code !== 'compiled') throw new Error(twin.reason);
    expect(twin.document.selection).toBe(source.selection);
    expect(source.layers[0]!.effects).toHaveLength(0);
  });

  it('compiles a selection-free whole-photo look as the plain compiler does, with the photo layer kept whole', () => {
    // j-askmarquee: a kept "warmer" on a one-layer photo vanished outside a marquee drawn after Keep.
    const source = photo(false);
    const input = { sourceDocument: source, anchorDocument: source, graph: warm, ownedIds: ids, regions: [] };
    const plain = CREATIVE_ASSIGNMENT_COMPILER_V1.compile(input), neutral = compiler.compile(input);
    if (plain.code !== 'compiled' || neutral.code !== 'compiled') throw new Error('compile');
    expect(plain.document.layers[0]!.adjustmentSelection).toBeUndefined();
    expect(neutral.document.layers[0]!.adjustmentSelection).toBe('ignore');
    expect({ ...neutral, document: { ...neutral.document, layers: [{ ...neutral.document.layers[0]!, adjustmentSelection: undefined }] } })
      .toEqual({ ...plain, document: { ...plain.document, layers: [{ ...plain.document.layers[0]!, adjustmentSelection: undefined }] } });
  });

  it('leaves the photo layer following a live selection when the look is drafted inside one', () => {
    const source = photo(true);
    const result = compiler.compile({ sourceDocument: source, anchorDocument: source, graph: warm, ownedIds: ids, regions: [] });
    if (result.code !== 'compiled') throw new Error(result.reason);
    expect(result.document.layers[0]!.adjustmentSelection).toBeUndefined();
  });

  it('makes the owned whole-photo adjustment layer of a layered photo self-contained too', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 4, height: 3 });
    const upper = createAdjustmentLayer({ id: 'user-fill', name: 'Fill', width: 4, height: 3, effects: [] });
    const global = createAdjustmentLayer({ id: 'cp-global', name: 'Global', width: 4, height: 3, effects: [] });
    const compiled: CreativeAssignmentCompiledV1 = { code: 'compiled', strategy: 'masked-adjustment-v1', document: { ...photo(false), layers: [base, upper, global] },
      resourcePlan: [], proofStages: [], affectedLayerIds: ['cp-global'], affectedEffectIds: [], nativeNodeCount: 0, proofRequirements: ['whole-photo-exact'] };
    const fake: CreativeAssignmentCompilerPortV1 = { compile: vi.fn(() => compiled), matchesPreparedGraph: vi.fn(() => true) };
    const result = createCreativePartnerSelectionNeutralCompilerV1(fake).compile({ sourceDocument: photo(false), anchorDocument: photo(false), graph: warm, ownedIds: ids, regions: [] });
    if (result.code !== 'compiled') throw new Error(result.reason);
    expect(result.document.layers.map(layer => layer.adjustmentSelection ?? null)).toEqual([null, null, 'ignore']);
  });

  it('makes only the owned masked region layers self-contained under a selection', () => {
    const source = photo(true);
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 4, height: 3 });
    const region = { ...createAdjustmentLayer({ id: 'cp-region', name: 'Area', width: 4, height: 3, effects: [] }), hasMask: true };
    const other = createAdjustmentLayer({ id: 'cp-global', name: 'Global', width: 4, height: 3, effects: [] });
    const compiled: CreativeAssignmentCompiledV1 = { code: 'compiled', strategy: 'masked-adjustment-v1', document: { ...source, selection: null, layers: [base, other, region] },
      resourcePlan: [{ kind: 'mask-only', targetLayerId: 'cp-region', regionId: 'r' }], proofStages: [{ regionId: 'r', adjustmentLayerId: 'cp-region' }],
      affectedLayerIds: ['cp-region'], affectedEffectIds: [], nativeNodeCount: 0, proofRequirements: ['whole-photo-exact', 'preserve-complement'] };
    const fake: CreativeAssignmentCompilerPortV1 = { compile: vi.fn(() => compiled), matchesPreparedGraph: vi.fn(() => true) };
    const result = createCreativePartnerSelectionNeutralCompilerV1(fake).compile({ sourceDocument: source, anchorDocument: source, graph: warm, ownedIds: ids, regions: [] });
    if (result.code !== 'compiled') throw new Error(result.reason);
    expect(result.document.layers.map(layer => layer.adjustmentSelection ?? null)).toEqual([null, null, 'ignore']);
    // The plain compiler saw no selection at all.
    const seen = vi.mocked(fake.compile).mock.calls[0]![0];
    expect(seen.anchorDocument.selection).toBeNull(); expect(seen.sourceDocument.selection).toBeNull();
    // Without a selection the owned region layer is marked too: a selection drawn after its Keep must not clip it
    // (a kept transparent background showed the old backdrop outside a new marquee). Nothing else is marked.
    const plain = createCreativePartnerSelectionNeutralCompilerV1(fake).compile({ sourceDocument: photo(false), anchorDocument: photo(false), graph: warm, ownedIds: ids, regions: [] });
    if (plain.code !== 'compiled') throw new Error(plain.reason);
    expect(plain.document.layers.map(layer => layer.adjustmentSelection ?? null)).toEqual([null, null, 'ignore']);
    expect(plain.document.selection).toBeNull();
  });

  it('matches prepared graphs only when both carry the same selection object', () => {
    const source = photo(true);
    const input = { sourceDocument: source, anchorDocument: source, graph: warm, ownedIds: ids, regions: [] };
    const preview = compiler.compile(input); const committed = compiler.compile({ ...input, anchorDocument: creativePartnerDocumentWithoutSelectionV1(source) });
    if (preview.code !== 'compiled' || committed.code !== 'compiled') throw new Error('compile');
    const remap = { from: ids, to: ids };
    expect(compiler.matchesPreparedGraph(preview, committed, remap)).toBe(true);
    // The Keep's preparation holds the stripped twin of the preview; it still names the same selection.
    expect(compiler.matchesPreparedGraph({ ...preview, document: creativePartnerDocumentWithoutSelectionV1(preview.document) }, committed, remap)).toBe(true);
    const other = { ...committed, document: { ...committed.document, selection: { ...source.selection!, data: source.selection!.data.slice() } } };
    expect(compiler.matchesPreparedGraph(preview, other, remap)).toBe(false);
    expect(compiler.matchesPreparedGraph(preview, { ...committed, document: { ...committed.document, selection: null } }, remap)).toBe(false);
  });
});
