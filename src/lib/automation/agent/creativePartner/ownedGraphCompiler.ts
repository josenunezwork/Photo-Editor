import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { isCanonicalAgentDocumentAfter } from '@/lib/automation/agent/execution/agentCanonicalDocumentAfter';
import { creativeStreamedSourceShapeIsEligibleV1 } from '@/lib/automation/agent/creative/regions/regionalCorrectionAdmission';
import { CREATIVE_MAX_SOURCE_PIXELS_V1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import type {
  CreativeAssignmentCompileInputV1, CreativeAssignmentCompiledV1,
  CreativeAssignmentCompilerPortV1, CreativeAssignmentNativeIdsV1,
} from './assignmentPorts';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationV1, CreativeAssignmentRefusedV1 } from './assignmentTypes';
import { CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1, creativeAssignmentDefaultReleaseProfileV1, creativeAssignmentStreamedTierAdmitsV1 } from './capabilityRelease';
import { CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1, mapCreativeAssignmentTreatmentV1 } from './treatmentMapping';
import { parseCreativeAssignmentGraphV1 } from './assignmentValidation';
import { classifyCreativePartnerExistingGraphV1 } from './existingGraphAdmission';
import { preservesCreativePartnerExistingGraphV1, snapshotCreativePartnerExistingGraphV1 } from './existingGraphSnapshot';

type EffectId = Readonly<{ instanceId: string; effectId: string }>;
const refused = (reason: CreativeAssignmentRefusedV1['reason']): CreativeAssignmentRefusedV1 => ({ code: 'refused', reason });
const validId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 128 && !/[\u0000-\u001f\u007f]/u.test(value);

function effectIds(input: unknown): readonly EffectId[] | null {
  const entries = readDenseDataArray(input, 8);
  if (!entries) return null;
  const result: EffectId[] = [];
  for (const entry of entries) {
    const record = readExactDataRecord(entry, { required: ['instanceId', 'effectId'] });
    if (!record || !validId(record.instanceId) || !validId(record.effectId)) return null;
    result.push({ instanceId: record.instanceId, effectId: record.effectId });
  }
  return result;
}

/** Native IDs are a local adapter contract, never provider-selected identifiers. */
function nativeIds(input: unknown): CreativeAssignmentNativeIdsV1 | null {
  const record = readExactDataRecord(input, { required: ['strategy', 'baseLayerId', 'adjustmentLayerId', 'globalEffects', 'regionCarriers', 'regionAdjustments', 'protectionLayerId'] });
  if (!record || !validId(record.baseLayerId) || record.adjustmentLayerId !== null && !validId(record.adjustmentLayerId)
    || record.protectionLayerId !== null && !validId(record.protectionLayerId)) return null;
  if (record.strategy !== 'raster-carrier-v1' && record.strategy !== 'masked-adjustment-v1') return null;
  const globalEffects = effectIds(record.globalEffects), carriers = readDenseDataArray(record.regionCarriers, 1), adjustments = readDenseDataArray(record.regionAdjustments, 3);
  if (!globalEffects || !carriers || !adjustments) return null;
  const regionCarriers: Extract<CreativeAssignmentNativeIdsV1, { strategy: 'raster-carrier-v1' }>['regionCarriers'][number][] = [];
  const regionAdjustments: Extract<CreativeAssignmentNativeIdsV1, { strategy: 'masked-adjustment-v1' }>['regionAdjustments'][number][] = [];
  for (const entry of carriers) {
    const carrier = readExactDataRecord(entry, { required: ['regionId', 'layerId', 'inheritedEffects', 'localEffects'] });
    if (!carrier || !validId(carrier.regionId) || !validId(carrier.layerId)) return null;
    const inheritedEffects = effectIds(carrier.inheritedEffects), localEffects = effectIds(carrier.localEffects);
    if (!inheritedEffects || !localEffects) return null;
    regionCarriers.push({ regionId: carrier.regionId, layerId: carrier.layerId, inheritedEffects, localEffects });
  }
  for (const entry of adjustments) {
    const adjustment = readExactDataRecord(entry, { required: ['regionId', 'layerId', 'effects'] });
    if (!adjustment || !validId(adjustment.regionId) || !validId(adjustment.layerId)) return null;
    const effects = effectIds(adjustment.effects);
    if (!effects) return null;
    regionAdjustments.push({ regionId: adjustment.regionId, layerId: adjustment.layerId, effects });
  }
  const all = [record.baseLayerId, ...(record.adjustmentLayerId === null ? [] : [record.adjustmentLayerId]),
    ...(record.protectionLayerId === null ? [] : [record.protectionLayerId]), ...globalEffects.map(entry => entry.effectId),
    ...regionCarriers.flatMap(carrier => [carrier.layerId, ...carrier.inheritedEffects.map(entry => entry.effectId), ...carrier.localEffects.map(entry => entry.effectId)]),
    ...regionAdjustments.flatMap(adjustment => [adjustment.layerId, ...adjustment.effects.map(entry => entry.effectId)])];
  if (new Set(all).size !== all.length || new Set(regionAdjustments.map(adjustment => adjustment.regionId)).size !== regionAdjustments.length) return null;
  const common = { baseLayerId: record.baseLayerId, adjustmentLayerId: record.adjustmentLayerId, globalEffects };
  if (record.strategy === 'raster-carrier-v1') return adjustments.length === 0 && record.protectionLayerId === null
    ? { ...common, strategy: record.strategy, regionCarriers, regionAdjustments: [], protectionLayerId: null } : null;
  return carriers.length === 0 ? { ...common, strategy: record.strategy, regionCarriers: [], regionAdjustments, protectionLayerId: record.protectionLayerId } : null;
}

/** Exact trusted-model comparison, including binary profile bytes and absent fields. */
function sameModel(left: unknown, right: unknown, depth = 0): boolean {
  if (Object.is(left, right)) return true;
  if (depth > 32 || left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false;
  if (ArrayBuffer.isView(left) || ArrayBuffer.isView(right)) {
    if (!ArrayBuffer.isView(left) || !ArrayBuffer.isView(right) || Object.getPrototypeOf(left) !== Object.getPrototypeOf(right) || left.byteLength !== right.byteLength) return false;
    const a = new Uint8Array(left.buffer, left.byteOffset, left.byteLength), b = new Uint8Array(right.buffer, right.byteOffset, right.byteLength);
    return a.every((value, index) => value === b[index]);
  }
  if (Object.getPrototypeOf(left) !== Object.getPrototypeOf(right)) return false;
  const a = Object.getOwnPropertyDescriptors(left), b = Object.getOwnPropertyDescriptors(right);
  const keys = Reflect.ownKeys(a);
  if (keys.length !== Reflect.ownKeys(b).length) return false;
  return keys.every(key => {
    if (typeof key !== 'string') return false;
    const first = a[key], second = b[key];
    return !!first && !!second && 'value' in first && 'value' in second && first.enumerable === second.enumerable
      && sameModel(first.value, second.value, depth + 1);
  });
}

function mappedStage(operations: readonly CreativeAssignmentOperationV1[], ids: readonly EffectId[], regional = false): AdjustmentNode[] | null {
  if (operations.length !== ids.length || operations.length > 7) return null;
  let previous = -1;
  const nodes: AdjustmentNode[] = [];
  for (let index = 0; index < operations.length; index++) {
    const operation = operations[index]!, id = ids[index]!;
    if (regional && operation.kind !== 'exposure' && operation.kind !== 'temperature') return null;
    if (regional && operation.kind === 'temperature' && operation.tintPermille !== 0) return null;
    const order = CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1.indexOf(operation.kind);
    if (order <= previous || id.instanceId !== operation.instanceId) return null;
    const { instanceId: _instance, scope: _scope, ...value } = operation;
    const node = mapCreativeAssignmentTreatmentV1(value, id.effectId);
    if (!node) return null;
    previous = order; nodes.push(node);
  }
  return nodes;
}

/**
 * CP2 §10's S1 row, read off the release registry rather than restated as a literal. Above the
 * unchanged `CREATIVE_MAX_SOURCE_PIXELS_V1` bound the only admitted shape is the pristine opaque
 * identity raster whose whole-photo proof streams over bounded tiles and never holds a
 * full-resolution carrier, so this asks the registry three separate questions and refuses `capacity`
 * unless all three hold:
 *
 * 1. the profile this graph would run under declares a streamed tier at all, and its envelope
 *    (source tier, qualified pixels, maximum edge, whole-photo scope) admits this source;
 * 2. the graph is whole-photo only — a region or a protected appearance retains full frames per
 *    pixel, so both keep the 3 MP bound and the adapter refuses them there on its own measured term;
 * 3. every operation is in the tier's own declared family. That family is the pointwise four; the
 *    spatial three are qualified at 3 MP and nothing above it has been measured for their halo and
 *    seam behaviour, so they stay refused here.
 *
 * The source tier passed to the envelope is `S1` because that is what this shape is: a pristine
 * raster above the 3 MP bound, which is exactly what `createCreativePartnerCandidateAdapterV1`
 * labels `S1` before it streams the source digest. The compiler's own `tier` below is a *graph*
 * topology (`S0` for this shape, since nothing unowned exists to preserve) and is a different axis.
 */
function streamedTierAdmitsSource(graph: CreativeAssignmentGraphV1, width: number, height: number): boolean {
  const qualification = CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1[creativeAssignmentDefaultReleaseProfileV1(graph)].streamedTierQualification;
  if (!creativeAssignmentStreamedTierAdmitsV1(qualification, { sourceTier: 'S1', width, height }, { kind: 'whole-photo' })) return false;
  if (graph.regions.length !== 0 || graph.protection !== null) return false;
  return graph.operations.every(operation => operation.scope.kind === 'whole-photo' && qualification!.operations.includes(operation.kind));
}

/**
 * Pure S0/S2/S3 compiler. The native adapter must establish the source's opaque pixels,
 * source digest/resource witnesses, and exact private live anchor before use.
 * The anchor contributes its revision only; it is never a new raster input or
 * evidence that an arbitrary node belongs to the assignment. Every branch is
 * reconstructed from the immutable source and complete semantic graph.
 */
export function compileCreativeAssignmentGraphV1(input: CreativeAssignmentCompileInputV1): CreativeAssignmentCompiledV1 | CreativeAssignmentRefusedV1 {
  try {
    const { sourceDocument: source, anchorDocument: anchor } = input;
    const graph = parseCreativeAssignmentGraphV1(input.graph);
    if (!graph) return refused('invalid-input');
    // Per-path source admission. A path that retains a full frame keeps the unchanged
    // `CREATIVE_MAX_SOURCE_PIXELS_V1` bound — that is every already-edited stack, every region and
    // every protected appearance. Only the pristine whole-photo streamed shape reaches beyond it, and
    // only as far as the registry's measured tier admits.
    const pristine = creativeStreamedSourceShapeIsEligibleV1(source);
    if (source.width * source.height > CREATIVE_MAX_SOURCE_PIXELS_V1
      && !(pristine && streamedTierAdmitsSource(graph, source.width, source.height))) return refused('capacity');
    const topology = pristine ? null : classifyCreativePartnerExistingGraphV1(source);
    if (!pristine && (topology?.code !== 'topology-supported'
      || topology.tier === 'S2' && source.layers[0]!.locked)) return refused('unsupported');
    const tier = pristine ? 'S0' : topology?.code === 'topology-supported' ? topology.tier : null;
    if (anchor.id !== source.id || anchor.width !== source.width || anchor.height !== source.height
      || !Number.isSafeInteger(anchor.revision) || anchor.revision < source.revision || anchor.selection !== null) return refused('stale-source');
    const ids = nativeIds(input.ownedIds);
    if (!ids || ids.baseLayerId !== source.layers[0]!.id) return refused('ownership-changed');
    if ((tier === 'S3') !== (ids.adjustmentLayerId !== null)) return refused('ownership-changed');
    const baselineIds = new Set(source.layers.flatMap(layer => [layer.id, ...layer.effects.map(effect => effect.id)]));
    const freshIds = [...ids.globalEffects.map(entry => entry.effectId), ...(ids.adjustmentLayerId === null ? [] : [ids.adjustmentLayerId]),
      ...ids.regionCarriers.flatMap(carrier => [carrier.layerId, ...carrier.inheritedEffects.map(entry => entry.effectId), ...carrier.localEffects.map(entry => entry.effectId)]),
      ...ids.regionAdjustments.flatMap(adjustment => [adjustment.layerId, ...adjustment.effects.map(entry => entry.effectId)]), ...(ids.protectionLayerId === null ? [] : [ids.protectionLayerId])];
    if (freshIds.some(id => baselineIds.has(id))) return refused('ownership-changed');
    if (ids.strategy === 'raster-carrier-v1' && (graph.regions.length > 1 || graph.protection !== null || tier !== 'S0' && graph.regions.length !== 0)) return refused('unsupported');
    if ((graph.protection !== null) !== (ids.protectionLayerId !== null)) return refused('ownership-changed');
    if (!sameModel(graph.regions, input.regions)) return refused('stale-region');
    for (const region of graph.regions) {
      // An area may be accepted against a kept descendant rather than the immutable
      // initial source. CP02 attests that exact displayed reference and mask; digest
      // equality with the graph base would incorrectly refuse continued assignments.
      if (region.source.sourceTier !== tier || region.source.documentId !== source.id
        || region.source.revision < source.revision || region.source.revision > anchor.revision || region.width !== source.width || region.height !== source.height
        || region.source.width !== source.width || region.source.height !== source.height
        || region.mapping !== 'identity-v1') return refused('stale-region');
    }
    const globals = graph.operations.filter(operation => operation.scope.kind === 'whole-photo');
    const locals = graph.operations.filter(operation => operation.scope.kind === 'region');
    const globalEffects = mappedStage(globals, ids.globalEffects);
    if (!globalEffects) return refused('unsupported');
    if (ids.strategy === 'raster-carrier-v1' && ids.regionCarriers.length !== (locals.length > 0 ? 1 : 0)) return refused('ownership-changed');
    const document = structuredClone(source);
    document.revision = anchor.revision;
    if (tier === 'S3') {
      document.layers.push(createAdjustmentLayer({ id: ids.adjustmentLayerId!, name: source.name, width: source.width, height: source.height, effects: globalEffects }));
    } else document.layers[0]!.effects = [...document.layers[0]!.effects, ...globalEffects];
    const resourcePlan: CreativeAssignmentCompiledV1['resourcePlan'][number][] = [];
    const proofStages: CreativeAssignmentCompiledV1['proofStages'][number][] = [];
    if (locals.length > 0 && ids.strategy === 'raster-carrier-v1') {
      const carrier = ids.regionCarriers[0]!;
      if (carrier.regionId !== graph.regions[0]!.regionId) return refused('stale-region');
      const inherited = mappedStage(globals, carrier.inheritedEffects), local = mappedStage(locals, carrier.localEffects, true);
      if (!inherited || !local) return refused('ownership-changed');
      const layer = structuredClone(source.layers[0]!);
      layer.id = carrier.layerId; layer.hasMask = true; layer.maskEnabled = true; layer.maskLinked = true;
      layer.effects = [...inherited, ...local];
      document.layers.push(layer);
      resourcePlan.push({ kind: 'copy-region', sourceLayerId: ids.baseLayerId, targetLayerId: carrier.layerId, regionId: carrier.regionId });
    }
    if (ids.strategy === 'masked-adjustment-v1') {
      const editRegions = graph.regions.filter(region => locals.some(operation => operation.scope.kind === 'region' && operation.scope.regionId === region.regionId));
      if (ids.regionAdjustments.length !== editRegions.length) return refused('ownership-changed');
      for (let index = 0; index < editRegions.length; index++) {
        const region = editRegions[index]!, adjustment = ids.regionAdjustments[index]!;
        if (region.regionId !== adjustment.regionId) return refused('stale-region');
        const scoped = locals.filter(operation => operation.scope.kind === 'region' && operation.scope.regionId === region.regionId);
        const effects = mappedStage(scoped, adjustment.effects, true);
        if (!effects) return refused('unsupported');
        const layer = createAdjustmentLayer({ id: adjustment.layerId, name: source.name, width: source.width, height: source.height, effects });
        layer.hasMask = true;
        document.layers.push(layer);
        resourcePlan.push({ kind: 'mask-only', targetLayerId: layer.id, regionId: region.regionId });
        proofStages.push({ regionId: region.regionId, adjustmentLayerId: layer.id });
      }
      if (graph.protection !== null && ids.protectionLayerId !== null) {
        const protection = graph.protection;
        const layer = createRasterLayer({ id: ids.protectionLayerId, name: source.name, width: source.width, height: source.height });
        layer.hasMask = true;
        document.layers.push(layer);
        resourcePlan.push({ kind: 'frozen-reference', targetLayerId: layer.id, ...protection });
      }
    }
    if (tier !== 'S0') {
      const snapshot = snapshotCreativePartnerExistingGraphV1(source);
      if (snapshot.code !== 'snapshotted' || !preservesCreativePartnerExistingGraphV1(snapshot, document, {
        baseEffectIds: tier === 'S2' ? ids.globalEffects.map(entry => entry.effectId) : [],
        layerIds: [...(tier === 'S3' ? [ids.adjustmentLayerId!] : []), ...ids.regionAdjustments.map(adjustment => adjustment.layerId), ...(ids.protectionLayerId === null ? [] : [ids.protectionLayerId])],
      })) return refused('ownership-changed');
    }
    if (!isCanonicalAgentDocumentAfter(anchor, document)) return refused('invalid-input');
    const affectedLayerIds = [...(tier === 'S3' ? [ids.adjustmentLayerId!] : [ids.baseLayerId]), ...ids.regionCarriers.map(carrier => carrier.layerId), ...ids.regionAdjustments.map(adjustment => adjustment.layerId), ...(ids.protectionLayerId === null ? [] : [ids.protectionLayerId])];
    const affectedEffectIds = [...ids.globalEffects.map(entry => entry.effectId), ...ids.regionCarriers.flatMap(carrier => [...carrier.inheritedEffects, ...carrier.localEffects].map(entry => entry.effectId)), ...ids.regionAdjustments.flatMap(adjustment => adjustment.effects.map(entry => entry.effectId))];
    return { code: 'compiled', strategy: ids.strategy, proofStages: Object.freeze(proofStages), document, resourcePlan: Object.freeze(resourcePlan), affectedLayerIds: Object.freeze(affectedLayerIds),
      affectedEffectIds: Object.freeze(affectedEffectIds), nativeNodeCount: affectedEffectIds.length,
      proofRequirements: Object.freeze(graph.protection !== null ? ['whole-photo-exact', 'preserve-complement', 'protected-reference'] : locals.length > 0 ? ['whole-photo-exact', 'preserve-complement'] : ['whole-photo-exact']) };
  } catch { return refused('invalid-input'); }
}

function nativeBindingsMatch(compiled: CreativeAssignmentCompiledV1, ids: CreativeAssignmentNativeIdsV1): boolean {
  const layers = compiled.document.layers, backdrop = ids.adjustmentLayerId !== null;
  const globalIndex = backdrop ? 2 : 0, localStart = backdrop ? 3 : 1;
  const ownedLayer = layers[globalIndex], protectedCount = ids.protectionLayerId === null ? 0 : 1;
  const localCount = ids.strategy === 'masked-adjustment-v1' ? ids.regionAdjustments.length : ids.regionCarriers.length;
  if (compiled.code !== 'compiled' || compiled.strategy !== ids.strategy || layers.length !== localStart + localCount + protectedCount
    || layers[0]?.id !== ids.baseLayerId || !ownedLayer) return false;
  const plainAdjustment = (index: number, id: string, masked: boolean): boolean => {
    const layer = layers[index];
    return !!layer && layer.id === id && layer.type === 'adjustment' && layer.parentId === null && layer.adjustmentScope === 'backdrop'
      && layer.hasMask === masked && layer.maskEnabled && layer.maskLinked && layer.opacity === 1 && layer.visible && layer.blendMode === 'normal';
  };
  if (backdrop && !plainAdjustment(globalIndex, ids.adjustmentLayerId!, false)) return false;
  const offset = ownedLayer.effects.length - ids.globalEffects.length;
  if (offset < 0 || (backdrop || ids.regionCarriers.length > 0) && offset !== 0
    || !sameModel(ownedLayer.effects.slice(offset).map(effect => effect.id), ids.globalEffects.map(entry => entry.effectId))) return false;
  for (let index = 0; index < ids.regionCarriers.length; index++) {
    const carrier = ids.regionCarriers[index]!, layer = layers[localStart + index]!;
    if (layer.id !== carrier.layerId || layer.type !== 'raster' || !layer.hasMask || !layer.maskEnabled || !layer.maskLinked
      || !sameModel(layer.effects.map(effect => effect.id), [...carrier.inheritedEffects, ...carrier.localEffects].map(entry => entry.effectId))) return false;
  }
  for (let index = 0; index < ids.regionAdjustments.length; index++) {
    const adjustment = ids.regionAdjustments[index]!;
    if (!plainAdjustment(localStart + index, adjustment.layerId, true)
      || !sameModel(layers[localStart + index]!.effects.map(effect => effect.id), adjustment.effects.map(entry => entry.effectId))) return false;
  }
  const allIds = layers.flatMap(layer => [layer.id, ...layer.effects.map(effect => effect.id)]);
  if (new Set(allIds).size !== allIds.length) return false;
  const resources: CreativeAssignmentCompiledV1['resourcePlan'][number][] = ids.strategy === 'raster-carrier-v1'
    ? ids.regionCarriers.map(carrier => ({ kind: 'copy-region', sourceLayerId: ids.baseLayerId, targetLayerId: carrier.layerId, regionId: carrier.regionId }))
    : ids.regionAdjustments.map(adjustment => ({ kind: 'mask-only', targetLayerId: adjustment.layerId, regionId: adjustment.regionId }));
  if (ids.protectionLayerId !== null) {
    const layer = layers[layers.length - 1]!, resource = compiled.resourcePlan[compiled.resourcePlan.length - 1];
    if (!readExactDataRecord(resource, { required: ['kind', 'targetLayerId', 'regionId', 'referenceBranchId', 'referenceFrameId', 'referenceGraphDigest'] })) return false;
    if (layer.id !== ids.protectionLayerId || layer.type !== 'raster' || !layer.hasMask || !layer.maskEnabled || !layer.maskLinked
      || layer.opacity !== 1 || !layer.visible || layer.blendMode !== 'normal' || layer.effects.length !== 0 || layer.parentId !== null
      || !resource || resource.kind !== 'frozen-reference' || resource.targetLayerId !== layer.id
      || !validId(resource.regionId) || !validId(resource.referenceBranchId) || !validId(resource.referenceFrameId) || !/^[a-f0-9]{64}$/u.test(resource.referenceGraphDigest)) return false;
    resources.push(resource);
  }
  const affectedLayers = [...(backdrop ? [ids.adjustmentLayerId] : [ids.baseLayerId]), ...ids.regionCarriers.map(carrier => carrier.layerId),
    ...ids.regionAdjustments.map(adjustment => adjustment.layerId), ...(ids.protectionLayerId === null ? [] : [ids.protectionLayerId])];
  const affectedEffects = [...ids.globalEffects.map(entry => entry.effectId), ...ids.regionCarriers.flatMap(carrier => [...carrier.inheritedEffects, ...carrier.localEffects].map(entry => entry.effectId)),
    ...ids.regionAdjustments.flatMap(adjustment => adjustment.effects.map(entry => entry.effectId))];
  const requirements = protectedCount > 0 ? ['whole-photo-exact', 'preserve-complement', 'protected-reference'] : localCount > 0 ? ['whole-photo-exact', 'preserve-complement'] : ['whole-photo-exact'];
  return sameModel(compiled.resourcePlan, resources)
    && sameModel(compiled.proofStages, ids.regionAdjustments.map(adjustment => ({ regionId: adjustment.regionId, adjustmentLayerId: adjustment.layerId })))
    && sameModel(compiled.affectedLayerIds, affectedLayers) && sameModel(compiled.affectedEffectIds, affectedEffects)
    && compiled.nativeNodeCount === affectedEffects.length && sameModel(compiled.proofRequirements, requirements);
}

/** Exact native remap only: no added/removed node, altered parameter or resource-plan equivalence. */
export function creativeAssignmentPreparedGraphsMatchV1(
  preview: CreativeAssignmentCompiledV1,
  committed: CreativeAssignmentCompiledV1,
  remap: Readonly<{ from: CreativeAssignmentNativeIdsV1; to: CreativeAssignmentNativeIdsV1 }>,
): boolean {
  try {
    const from = nativeIds(remap.from), to = nativeIds(remap.to);
    if (!from || !to || from.strategy !== to.strategy || (from.protectionLayerId === null) !== (to.protectionLayerId === null) || from.baseLayerId !== to.baseLayerId || (from.adjustmentLayerId === null) !== (to.adjustmentLayerId === null) || !nativeBindingsMatch(preview, from) || !nativeBindingsMatch(committed, to)) return false;
    const mapping = new Map<string, string>([[from.baseLayerId, to.baseLayerId]]);
    if (from.adjustmentLayerId !== null && to.adjustmentLayerId !== null) mapping.set(from.adjustmentLayerId, to.adjustmentLayerId);
    if (from.protectionLayerId !== null && to.protectionLayerId !== null) mapping.set(from.protectionLayerId, to.protectionLayerId);
    const pair = (a: readonly EffectId[], b: readonly EffectId[]): boolean => a.length === b.length && a.every((entry, index) => {
      const target = b[index]!;
      if (entry.instanceId !== target.instanceId) return false;
      mapping.set(entry.effectId, target.effectId); return true;
    });
    if (!pair(from.globalEffects, to.globalEffects) || from.regionCarriers.length !== to.regionCarriers.length) return false;
    for (let index = 0; index < from.regionCarriers.length; index++) {
      const a = from.regionCarriers[index]!, b = to.regionCarriers[index]!;
      if (a.regionId !== b.regionId || !pair(a.inheritedEffects, b.inheritedEffects) || !pair(a.localEffects, b.localEffects)) return false;
      mapping.set(a.layerId, b.layerId);
    }
    if (from.regionAdjustments.length !== to.regionAdjustments.length) return false;
    for (let index = 0; index < from.regionAdjustments.length; index++) {
      const a = from.regionAdjustments[index]!, b = to.regionAdjustments[index]!;
      if (a.regionId !== b.regionId || !pair(a.effects, b.effects)) return false;
      mapping.set(a.layerId, b.layerId);
    }
    const normalized = structuredClone(preview.document);
    normalized.activeLayerId = normalized.activeLayerId === null ? null : mapping.get(normalized.activeLayerId) ?? normalized.activeLayerId;
    for (const layer of normalized.layers) {
      layer.id = mapping.get(layer.id) ?? layer.id;
      for (const effect of layer.effects) effect.id = mapping.get(effect.id) ?? effect.id;
    }
    const resources = preview.resourcePlan.map(resource => ({ ...resource, targetLayerId: mapping.get(resource.targetLayerId) ?? resource.targetLayerId }));
    const proofStages = preview.proofStages.map(stage => ({ ...stage, adjustmentLayerId: mapping.get(stage.adjustmentLayerId) ?? stage.adjustmentLayerId }));
    return sameModel(normalized, committed.document) && sameModel(resources, committed.resourcePlan) && sameModel(proofStages, committed.proofStages);
  } catch { return false; }
}

export const CREATIVE_ASSIGNMENT_COMPILER_V1: CreativeAssignmentCompilerPortV1 = Object.freeze({
  compile: compileCreativeAssignmentGraphV1,
  matchesPreparedGraph: creativeAssignmentPreparedGraphsMatchV1,
});
