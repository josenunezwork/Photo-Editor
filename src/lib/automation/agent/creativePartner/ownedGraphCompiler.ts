import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createAdjustmentLayer } from '@/model/Layer';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { isCanonicalAgentDocumentAfter } from '@/lib/automation/agent/execution/agentCanonicalDocumentAfter';
import { creativeInitialSourceShapeIsEligibleV1 } from '@/lib/automation/agent/creative/regions/regionalCorrectionAdmission';
import type {
  CreativeAssignmentCompileInputV1, CreativeAssignmentCompiledV1,
  CreativeAssignmentCompilerPortV1, CreativeAssignmentNativeIdsV1,
} from './assignmentPorts';
import type { CreativeAssignmentOperationV1, CreativeAssignmentRefusedV1 } from './assignmentTypes';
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
  const record = readExactDataRecord(input, { required: ['baseLayerId', 'adjustmentLayerId', 'globalEffects', 'regionCarriers'] });
  if (!record || !validId(record.baseLayerId) || record.adjustmentLayerId !== null && !validId(record.adjustmentLayerId)) return null;
  const globalEffects = effectIds(record.globalEffects), carriers = readDenseDataArray(record.regionCarriers, 1);
  if (!globalEffects || !carriers) return null;
  const regionCarriers: CreativeAssignmentNativeIdsV1['regionCarriers'][number][] = [];
  for (const entry of carriers) {
    const carrier = readExactDataRecord(entry, { required: ['regionId', 'layerId', 'inheritedEffects', 'localEffects'] });
    if (!carrier || !validId(carrier.regionId) || !validId(carrier.layerId)) return null;
    const inheritedEffects = effectIds(carrier.inheritedEffects), localEffects = effectIds(carrier.localEffects);
    if (!inheritedEffects || !localEffects) return null;
    regionCarriers.push({ regionId: carrier.regionId, layerId: carrier.layerId, inheritedEffects, localEffects });
  }
  const all = [record.baseLayerId, ...(record.adjustmentLayerId === null ? [] : [record.adjustmentLayerId]), ...globalEffects.map(entry => entry.effectId),
    ...regionCarriers.flatMap(carrier => [carrier.layerId, ...carrier.inheritedEffects.map(entry => entry.effectId), ...carrier.localEffects.map(entry => entry.effectId)])];
  if (new Set(all).size !== all.length) return null;
  return { baseLayerId: record.baseLayerId, adjustmentLayerId: record.adjustmentLayerId, globalEffects, regionCarriers };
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
    const pristine = creativeInitialSourceShapeIsEligibleV1(source);
    const topology = pristine ? null : classifyCreativePartnerExistingGraphV1(source);
    if (!pristine && (topology?.code !== 'topology-supported' || source.width * source.height > 3_000_000
      || topology.tier === 'S2' && source.layers[0]!.locked)) return refused('unsupported');
    const tier = pristine ? 'S0' : topology?.code === 'topology-supported' ? topology.tier : null;
    if (anchor.id !== source.id || anchor.width !== source.width || anchor.height !== source.height
      || !Number.isSafeInteger(anchor.revision) || anchor.revision < source.revision || anchor.selection !== null) return refused('stale-source');
    const ids = nativeIds(input.ownedIds);
    if (!ids || ids.baseLayerId !== source.layers[0]!.id) return refused('ownership-changed');
    if ((tier === 'S3') !== (ids.adjustmentLayerId !== null)) return refused('ownership-changed');
    const baselineIds = new Set(source.layers.flatMap(layer => [layer.id, ...layer.effects.map(effect => effect.id)]));
    const freshIds = [...ids.globalEffects.map(entry => entry.effectId), ...(ids.adjustmentLayerId === null ? [] : [ids.adjustmentLayerId]),
      ...ids.regionCarriers.flatMap(carrier => [carrier.layerId, ...carrier.inheritedEffects.map(entry => entry.effectId), ...carrier.localEffects.map(entry => entry.effectId)])];
    if (freshIds.some(id => baselineIds.has(id))) return refused('ownership-changed');
    if (graph.regions.length > 1 || graph.protection !== null) return refused('unsupported');
    if (tier !== 'S0' && (graph.regions.length !== 0 || ids.regionCarriers.length !== 0)) return refused('unsupported');
    if (!sameModel(graph.regions, input.regions)) return refused('stale-region');
    for (const region of graph.regions) {
      // An area may be accepted against a kept descendant rather than the immutable
      // initial source. CP02 attests that exact displayed reference and mask; digest
      // equality with the graph base would incorrectly refuse continued assignments.
      if (region.source.sourceTier !== 'S0' || region.source.documentId !== source.id
        || region.source.revision < source.revision || region.source.revision > anchor.revision || region.width !== source.width || region.height !== source.height
        || region.source.width !== source.width || region.source.height !== source.height
        || region.mapping !== 'identity-v1' || region.polarity !== 'edit-inside') return refused('stale-region');
    }
    const globals: CreativeAssignmentOperationV1[] = [], locals: CreativeAssignmentOperationV1[] = [];
    for (const operation of graph.operations) {
      if (operation.scope.kind === 'whole-photo' && locals.length === 0) globals.push(operation);
      else if (operation.scope.kind === 'region' && graph.regions[0]?.regionId === operation.scope.regionId) locals.push(operation);
      else return refused('unsupported');
    }
    const globalEffects = mappedStage(globals, ids.globalEffects);
    if (!globalEffects) return refused('unsupported');
    if (ids.regionCarriers.length !== (locals.length > 0 ? 1 : 0)) return refused('ownership-changed');
    const document = structuredClone(source);
    document.revision = anchor.revision;
    if (tier === 'S3') {
      document.layers.push(createAdjustmentLayer({ id: ids.adjustmentLayerId!, name: source.name, width: source.width, height: source.height, effects: globalEffects }));
    } else document.layers[0]!.effects = [...document.layers[0]!.effects, ...globalEffects];
    const resourcePlan: CreativeAssignmentCompiledV1['resourcePlan'][number][] = [];
    if (locals.length > 0) {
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
    if (tier !== 'S0') {
      const snapshot = snapshotCreativePartnerExistingGraphV1(source);
      if (snapshot.code !== 'snapshotted' || !preservesCreativePartnerExistingGraphV1(snapshot, document, {
        baseEffectIds: tier === 'S2' ? ids.globalEffects.map(entry => entry.effectId) : [],
        layerIds: tier === 'S3' ? [ids.adjustmentLayerId!] : [],
      })) return refused('ownership-changed');
    }
    if (!isCanonicalAgentDocumentAfter(anchor, document)) return refused('invalid-input');
    const affectedLayerIds = tier === 'S3' ? [ids.adjustmentLayerId!] : [ids.baseLayerId, ...ids.regionCarriers.map(carrier => carrier.layerId)];
    const affectedEffectIds = [...ids.globalEffects.map(entry => entry.effectId), ...ids.regionCarriers.flatMap(carrier => [...carrier.inheritedEffects, ...carrier.localEffects].map(entry => entry.effectId))];
    return { code: 'compiled', document, resourcePlan: Object.freeze(resourcePlan), affectedLayerIds: Object.freeze(affectedLayerIds),
      affectedEffectIds: Object.freeze(affectedEffectIds), nativeNodeCount: affectedEffectIds.length,
      proofRequirements: Object.freeze(locals.length > 0 ? ['whole-photo-exact', 'preserve-complement'] : ['whole-photo-exact']) };
  } catch { return refused('invalid-input'); }
}

function nativeBindingsMatch(compiled: CreativeAssignmentCompiledV1, ids: CreativeAssignmentNativeIdsV1): boolean {
  const layers = compiled.document.layers;
  const backdrop = ids.adjustmentLayerId !== null;
  const ownedLayerIndex = backdrop ? 2 : 0;
  const ownedLayer = layers[ownedLayerIndex];
  if (compiled.code !== 'compiled' || layers.length !== (backdrop ? 3 : ids.regionCarriers.length + 1)
    || layers[0]?.id !== ids.baseLayerId || !ownedLayer || backdrop && ids.regionCarriers.length !== 0) return false;
  if (backdrop && (ownedLayer.id !== ids.adjustmentLayerId || ownedLayer.type !== 'adjustment' || ownedLayer.parentId !== null
    || ownedLayer.adjustmentScope !== 'backdrop' || ownedLayer.hasMask || ownedLayer.opacity !== 1 || !ownedLayer.visible)) return false;
  const offset = ownedLayer.effects.length - ids.globalEffects.length;
  if (offset < 0 || (backdrop || ids.regionCarriers.length > 0) && offset !== 0
    || !sameModel(ownedLayer.effects.slice(offset).map(effect => effect.id), ids.globalEffects.map(entry => entry.effectId))) return false;
  for (let index = 0; index < ids.regionCarriers.length; index++) {
    const carrier = ids.regionCarriers[index]!, layer = layers[index + 1]!;
    if (layer.id !== carrier.layerId || !layer.hasMask || !layer.maskEnabled || !layer.maskLinked
      || !sameModel(layer.effects.map(effect => effect.id), [...carrier.inheritedEffects, ...carrier.localEffects].map(entry => entry.effectId))) return false;
  }
  const allIds = layers.flatMap(layer => [layer.id, ...layer.effects.map(effect => effect.id)]);
  if (new Set(allIds).size !== allIds.length) return false;
  const affectedLayers = backdrop ? [ids.adjustmentLayerId] : [ids.baseLayerId, ...ids.regionCarriers.map(carrier => carrier.layerId)];
  const affectedEffects = [...ids.globalEffects.map(entry => entry.effectId), ...ids.regionCarriers.flatMap(carrier => [...carrier.inheritedEffects, ...carrier.localEffects].map(entry => entry.effectId))];
  return sameModel(compiled.resourcePlan, ids.regionCarriers.map(carrier => ({ kind: 'copy-region', sourceLayerId: ids.baseLayerId, targetLayerId: carrier.layerId, regionId: carrier.regionId })))
    && sameModel(compiled.affectedLayerIds, affectedLayers)
    && sameModel(compiled.affectedEffectIds, affectedEffects)
    && compiled.nativeNodeCount === affectedEffects.length
    && sameModel(compiled.proofRequirements, ids.regionCarriers.length > 0 ? ['whole-photo-exact', 'preserve-complement'] : ['whole-photo-exact']);
}

/** Exact native remap only: no added/removed node, altered parameter or resource-plan equivalence. */
export function creativeAssignmentPreparedGraphsMatchV1(
  preview: CreativeAssignmentCompiledV1,
  committed: CreativeAssignmentCompiledV1,
  remap: Readonly<{ from: CreativeAssignmentNativeIdsV1; to: CreativeAssignmentNativeIdsV1 }>,
): boolean {
  try {
    const from = nativeIds(remap.from), to = nativeIds(remap.to);
    if (!from || !to || from.baseLayerId !== to.baseLayerId || (from.adjustmentLayerId === null) !== (to.adjustmentLayerId === null) || !nativeBindingsMatch(preview, from) || !nativeBindingsMatch(committed, to)) return false;
    const mapping = new Map<string, string>([[from.baseLayerId, to.baseLayerId]]);
    if (from.adjustmentLayerId !== null && to.adjustmentLayerId !== null) mapping.set(from.adjustmentLayerId, to.adjustmentLayerId);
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
    const normalized = structuredClone(preview.document);
    normalized.activeLayerId = normalized.activeLayerId === null ? null : mapping.get(normalized.activeLayerId) ?? normalized.activeLayerId;
    for (const layer of normalized.layers) {
      layer.id = mapping.get(layer.id) ?? layer.id;
      for (const effect of layer.effects) effect.id = mapping.get(effect.id) ?? effect.id;
    }
    return sameModel(normalized, committed.document);
  } catch { return false; }
}

export const CREATIVE_ASSIGNMENT_COMPILER_V1: CreativeAssignmentCompilerPortV1 = Object.freeze({
  compile: compileCreativeAssignmentGraphV1,
  matchesPreparedGraph: creativeAssignmentPreparedGraphsMatchV1,
});
