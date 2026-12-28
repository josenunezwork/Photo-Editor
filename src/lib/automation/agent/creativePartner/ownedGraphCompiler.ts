import { creativeAssignmentOperationStagesV1, usesOrderedAdjustmentStagesV1 } from './orderedOperations';
import { scaleCreativeAssignmentNodeV1 } from './documentUnits';
import type { FloorShadowParams } from '@/lib/selection/floorShadowMap';
import { floorShadowOfRegionV1, subjectBackgroundCapabilityAdmitsV1 } from './regions/subjectBackgroundCapability';
import { readCreativeAssignmentProgramV1, writeCreativeAssignmentGraphV1, type CreativeAssignmentProgramLayerV1 } from './assignmentProgram';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { withNewOpVersionedParams } from '@/engine/ops/registry';
import { isPhotoPatch } from '@/lib/layer/photoPatch';
import { createAdjustmentLayer, createRasterLayer, type Layer } from '@/model/Layer';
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
import { CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1, CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1, CREATIVE_ASSIGNMENT_W1_REGIONAL_OPERATIONS_V1 } from './treatmentMapping';
import { classifyCreativePartnerExistingGraphV1 } from './existingGraphAdmission';
import { preservesCreativePartnerExistingGraphV1, snapshotCreativePartnerExistingGraphV1 } from './existingGraphSnapshot';
import { consolidateCreativeAssignmentClausesV1 } from './clauseLedger';
import { parseCreativeAssignmentBriefV1, parseCreativeAssignmentGraphV1 } from './assignmentValidation';
import { CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1 } from './operationOrder';
import type { CreativeAssignmentBriefV1, CreativeAssignmentOperationValueV1 } from './assignmentTypes';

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

/**
 * Native IDs are a local adapter contract, never provider-selected identifiers.
 *
 * Read compatibility with the retired W1 shape (R90): a record naming `raster-carrier-v1`, or
 * carrying the `regionCarriers` the carrier strategy allocated, is **refused** rather than
 * normalised. Those IDs describe a different native document — a copied full-resolution raster
 * layer per area, not a masked adjustment — so answering with the masked shape would silently
 * change what the record says was built. Nothing persists these IDs (they live only inside a
 * private host session), so refusing costs no stored work.
 */
function nativeIds(input: unknown): CreativeAssignmentNativeIdsV1 | null {
  const record = readExactDataRecord(input, { required: ['strategy', 'baseLayerId', 'adjustmentLayerId', 'globalEffects', 'regionAdjustments', 'protectionLayerId'], optional: ['orderedAdjustments'] });
  if (!record || !validId(record.baseLayerId) || record.adjustmentLayerId !== null && !validId(record.adjustmentLayerId)
    || record.protectionLayerId !== null && !validId(record.protectionLayerId)) return null;
  if (record.strategy !== 'masked-adjustment-v1') return null;
  const globalEffects = effectIds(record.globalEffects), adjustments = readDenseDataArray(record.regionAdjustments, 3);
  if (!globalEffects || !adjustments) return null;
  const regionAdjustments: CreativeAssignmentNativeIdsV1['regionAdjustments'][number][] = [];
  for (const entry of adjustments) {
    const adjustment = readExactDataRecord(entry, { required: ['regionId', 'layerId', 'effects'] });
    if (!adjustment || !validId(adjustment.regionId) || !validId(adjustment.layerId)) return null;
    const effects = effectIds(adjustment.effects);
    if (!effects) return null;
    regionAdjustments.push({ regionId: adjustment.regionId, layerId: adjustment.layerId, effects });
  }
  const orderedAdjustments: NonNullable<CreativeAssignmentNativeIdsV1['orderedAdjustments']>[number][] = [];
  if (record.orderedAdjustments !== undefined) {
    const ordered = readDenseDataArray(record.orderedAdjustments, 8);
    if (!ordered?.length || record.adjustmentLayerId !== null || globalEffects.length || regionAdjustments.length) return null;
    for (const entry of ordered) {
      const adjustment = readExactDataRecord(entry, { required: ['regionId', 'layerId', 'effects'] });
      if (!adjustment || !validId(adjustment.layerId) || (adjustment.regionId !== null && !validId(adjustment.regionId))) return null;
      const effects = effectIds(adjustment.effects);
      if (!effects?.length) return null;
      orderedAdjustments.push({ regionId: adjustment.regionId, layerId: adjustment.layerId, effects });
    }
    if (orderedAdjustments.filter(stage => stage.regionId !== null).length > 3) return null;
  }
  const all = [record.baseLayerId, ...(record.adjustmentLayerId === null ? [] : [record.adjustmentLayerId]),
    ...(record.protectionLayerId === null ? [] : [record.protectionLayerId]), ...globalEffects.map(entry => entry.effectId),
    ...[...regionAdjustments, ...orderedAdjustments].flatMap(adjustment => [adjustment.layerId, ...adjustment.effects.map(entry => entry.effectId)])];
  if (new Set(all).size !== all.length || new Set(regionAdjustments.map(adjustment => adjustment.regionId)).size !== regionAdjustments.length) return null;
  return { baseLayerId: record.baseLayerId, adjustmentLayerId: record.adjustmentLayerId, globalEffects,
    strategy: record.strategy, regionAdjustments, protectionLayerId: record.protectionLayerId,
    ...(orderedAdjustments.length ? { orderedAdjustments } : {}) };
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

function mappedStage(
  operations: readonly CreativeAssignmentOperationV1[],
  planned: ReadonlyMap<string, CreativeAssignmentProgramLayerV1>,
  ids: readonly EffectId[],
  regional = false,
  subjectBackground = false,
  documentScale = 1,
  documentUnitInstanceIds?: readonly string[],
  localAttempt = false,
  subjectSafeBlur = subjectBackground,
  floorShadow: FloorShadowParams | null = null,
): AdjustmentNode[] | null {
  if (operations.length !== ids.length || operations.length > 8) return null;
  const regionalOperations = localAttempt ? CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1 : CREATIVE_ASSIGNMENT_W1_REGIONAL_OPERATIONS_V1;
  let previous = -1;
  const nodes: AdjustmentNode[] = [];
  for (let index = 0; index < operations.length; index++) {
    const operation = operations[index]!, id = ids[index]!;
    // A colour fill replaces the background behind a subject matte and is never combined with another node.
    if (operation.kind === 'color-fill' && (!regional || !subjectBackground || operations.length !== 1)) return null;
    if (operation.kind === 'recolor' && (!regional || !subjectBackground || !localAttempt)) return null;
    if (regional && !(regionalOperations as readonly string[]).includes(operation.kind)
      && !(subjectBackground && (CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1 as readonly string[]).includes(operation.kind))) return null;
    if (regional && !subjectBackground && operation.kind === 'temperature' && operation.tintPermille !== 0) return null;
    const order = CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1.indexOf(operation.kind);
    if (order < 0 || (!localAttempt && order <= previous) || id.instanceId !== operation.instanceId) return null;
    const layer = planned.get(operation.instanceId);
    if (!layer || layer.kind !== 'adjust') return null;
    const node: AdjustmentNode = {
      id: id.effectId, type: layer.node.type, params: structuredClone(layer.node.params),
      enabled: layer.node.enabled ?? true,
      ...(layer.node.opacity === undefined ? {} : { opacity: layer.node.opacity }),
    };
    // Whole-photo Undo retains its steering slots. At zero, these shaders can still round the original samples.
    const zeroTone = (operation.kind === 'brightness-contrast' && operation.brightnessPermille === 0 && operation.contrastPermille === 0)
      || (operation.kind === 'temperature' && operation.temperaturePermille === 0 && operation.tintPermille === 0);
    if (localAttempt && !regional && zeroTone) node.enabled = false;
    scaleCreativeAssignmentNodeV1(node, documentUnitInstanceIds === undefined || documentUnitInstanceIds.includes(operation.instanceId) ? documentScale : 1);
    if (subjectSafeBlur && operation.kind === 'gaussian-blur') node.params = { ...node.params, subjectSafeMask: true };
    // Ask's live edits get the op's newer rules (Sharpen and Clarity: edge-safe). Only this live path adds them:
    // the shared mapper also rebuilds saved methods and Looks, which keep the rule they were made with.
    node.params = withNewOpVersionedParams(node.type, node.params);
    if (subjectBackground && operation.kind === 'color-fill') {
      node.params = {
        ...node.params,
        subjectSafeMask: true,
        ...floorShadow,
        ...(operation.transparentPermille >= 500 ? { transparent: true } : {}),
      };
    }
    previous = order; nodes.push(node);
  }
  return nodes;
}

/**
 * The rule for large photos, read off the release registry rather than restated as a literal. Above the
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

/** Instance-id prefix marking whole-photo darkening/calming placed beneath trailing words, shapes and painted drawings. */
const BENEATH_OVERLAYS_INSTANCE_PREFIX = 'beneath-overlays-';

/**
 * Where a photo/background adjustment sits when words, shapes or drawings lie on top of the photo: directly beneath
 * those trailing overlays so every pixel of words, shapes and drawings stays untouched. Null when no overlays sit on
 * top (or when a clipped layer would be split from its base).
 */
export function photoOverlayInsertionIndexV1(layers: readonly Layer[], includePaintedOverlays = false): number | null {
  const base = layers[0];
  if (!base || base.type !== 'raster' || !base.visible || base.parentId !== null || base.text || base.vector || layers.length < 2) return null;
  const byId = new Map(layers.map(layer => [layer.id, layer]));
  const rootOf = (layer: Layer): Layer => {
    let at = layer;
    for (let steps = 0; at.parentId && steps < 64; steps += 1) {
      const parent = byId.get(at.parentId);
      if (!parent) break;
      at = parent;
    }
    return at;
  };
  const isPaintedOverlay = (layer: Layer) => includePaintedOverlays && layer.type === 'raster'
    && layer.visible && !layer.locked && !layer.hasMask && !layer.clipToBelow
    && !layer.sourceProvenance && !layer.smartObject && !layer.aiMade
    && layer.blendMode === 'normal' && layer.opacity === 1
    && layer.styles.length === 0 && layer.effects.length === 0 && !isPhotoPatch(layer);
  const isOverlayLeaf = (layer: Layer) => Boolean(layer.text || layer.vector || isPaintedOverlay(layer));
  const isOverlayUnit = (root: Layer, members: readonly Layer[]): boolean => {
    if (root.id === base.id || root.clipToBelow) return false;
    if (root.type === 'group') {
      const leaves = members.filter(member => member.type !== 'group');
      return leaves.length > 0 && leaves.every(isOverlayLeaf);
    }
    return isOverlayLeaf(root);
  };
  let insertAt = layers.length;
  while (insertAt > 1) {
    const top = layers[insertAt - 1]!;
    const root = rootOf(top);
    let start = insertAt - 1;
    while (start > 0 && rootOf(layers[start - 1]!).id === root.id) start -= 1;
    if (start === 0) break;
    const members = layers.slice(start, insertAt);
    if (!isOverlayUnit(root, members)) break;
    insertAt = start;
  }
  if (insertAt >= layers.length || insertAt < 1) return null;
  if (layers[insertAt]?.clipToBelow) return null;
  return insertAt;
}

/** The same document with trailing words, shapes and drawings hidden so subject/background finders read only the photo. */
export function photoBeneathOverlaysV1(document: Document, includePaintedOverlays = false): Document {
  const insertAt = photoOverlayInsertionIndexV1(document.layers, includePaintedOverlays);
  if (insertAt === null) return document;
  return {
    ...document,
    layers: document.layers.map((layer, index) => (index >= insertAt && layer.visible ? { ...layer, visible: false } : layer)),
  };
}

/**
 * Pure S0/S2/S3/S4 compiler. The native adapter must establish the source's opaque pixels,
 * source digest/resource witnesses, and exact private live anchor before use.
 * The anchor contributes its revision only; it is never a new raster input or
 * evidence that an arbitrary node belongs to the assignment. Every branch is
 * reconstructed from the immutable source and complete semantic graph.
 */
export function compileCreativeAssignmentGraphV1(input: CreativeAssignmentCompileInputV1): CreativeAssignmentCompiledV1 | CreativeAssignmentRefusedV1 {
  try {
    const { sourceDocument: source, anchorDocument: anchor } = input;
    const program = readCreativeAssignmentProgramV1(input.graph);
    if (!program) return refused('invalid-input');
    const graph = writeCreativeAssignmentGraphV1(program);
    // Local native nodes have no policy pixel ceiling. Model-origin graphs retain their measured
    // source envelope; protected references retain their separate full-frame resource contract.
    const pristine = creativeStreamedSourceShapeIsEligibleV1(source, input.attemptOrigin === 'local' ? Number.MAX_SAFE_INTEGER : undefined);
    if (source.width * source.height > CREATIVE_MAX_SOURCE_PIXELS_V1
      && input.attemptOrigin !== 'local' && !(pristine && streamedTierAdmitsSource(graph, source.width, source.height))) return refused('capacity');
    const topology = pristine ? null : classifyCreativePartnerExistingGraphV1(source);
    if (!pristine && (topology?.code !== 'topology-supported'
      || topology.tier === 'S2' && source.layers[0]!.locked)) return refused('unsupported');
    const tier = pristine ? 'S0' : topology?.code === 'topology-supported' ? topology.tier : null;
    if (anchor.id !== source.id || anchor.width !== source.width || anchor.height !== source.height
      || !Number.isSafeInteger(anchor.revision) || anchor.revision < source.revision || anchor.selection !== null) return refused('stale-source');
    const ids = nativeIds(input.ownedIds);
    if (!ids || ids.baseLayerId !== source.layers[0]!.id) return refused('ownership-changed');
    if (tier === 'S4' && (graph.protection !== null || graph.regions.some(region =>
      !subjectBackgroundCapabilityAdmitsV1(input.subjectBackgroundCapability, input.attemptOrigin, region)))) return refused('unsupported');
    const ordered = usesOrderedAdjustmentStagesV1(graph);
    if (graph.operationOrder === 'request' && input.attemptOrigin !== 'local') return refused('unsupported');
    // On S3/S4 whole-photo work needs its own adjustment layer above the existing graph. A graph with only area
    // work may leave it out: the layer would carry no effects, and a person would find it, empty, in Layers.
    const layered = tier === 'S3' || tier === 'S4';
    if (ordered !== Boolean(ids.orderedAdjustments) || (!ordered && (layered
      ? ids.adjustmentLayerId === null && graph.operations.some(operation => operation.scope.kind === 'whole-photo')
      : ids.adjustmentLayerId !== null))) return refused('ownership-changed');
    const layerIds = adjustmentIds(ids).map(adjustment => adjustment.layerId);
    if (ids.protectionLayerId !== null) layerIds.push(ids.protectionLayerId);
    const baselineIds = new Set(source.layers.flatMap(layer => [layer.id, ...layer.effects.map(effect => effect.id)]));
    const effectIds = [...ids.globalEffects, ...adjustmentIds(ids).filter(adjustment => adjustment.layerId !== ids.adjustmentLayerId)
      .flatMap(adjustment => adjustment.effects)].map(entry => entry.effectId);
    const freshIds = [...layerIds, ...effectIds];
    if (freshIds.some(id => baselineIds.has(id))) return refused('ownership-changed');
    if ((graph.protection !== null) !== (ids.protectionLayerId !== null)) return refused('ownership-changed');
    if (!sameModel(graph.regions, input.regions)) return refused('stale-region');
    for (const region of graph.regions) {
      // An area may be accepted against a kept descendant rather than the immutable
      // initial source. CP02 attests that exact displayed reference and mask; digest
      // equality with the graph base would incorrectly refuse continued assignments.
      if ((region.source.sourceTier === 'S1' && input.attemptOrigin === 'local' ? 'S0' : region.source.sourceTier) !== tier || region.source.documentId !== source.id
        || region.source.revision < source.revision || region.source.revision > anchor.revision || region.width !== source.width || region.height !== source.height
        || region.source.width !== source.width || region.source.height !== source.height
        || region.mapping !== 'identity-v1') return refused('stale-region');
    }
    const globals = graph.operations.filter(operation => operation.scope.kind === 'whole-photo');
    const locals = graph.operations.filter(operation => operation.scope.kind === 'region');
    const localAttempt = input.attemptOrigin === 'local';
    const documentScale = input.documentUnitInstanceIds !== undefined || localAttempt ? Math.max(source.width, source.height) / 1500 : 1;
    const stageSpecs = ordered ? creativeAssignmentOperationStagesV1(graph) : [
      ...(ids.adjustmentLayerId === null && !globals.length ? [] : [{ regionId: null, operations: globals }]),
      ...graph.regions.flatMap(region => {
        const operations = locals.filter(op => op.scope.kind === 'region' && op.scope.regionId === region.regionId);
        return operations.length ? [{ regionId: region.regionId, operations }] : [];
      }),
    ];
    const adjustments = adjustmentIds(ids);
    const baseStage = !ordered && ids.adjustmentLayerId === null && globals.length > 0;
    if (adjustments.length + Number(baseStage) !== stageSpecs.length) return refused('ownership-changed');
    const planned = new Map(program.pre.map(layer => [layer.id, layer]));
    const adjustmentStages: { targetId: string; regionId: string | null; nodes: AdjustmentNode[]; subjectBackground: boolean }[] = [];
    for (const [index, stage] of stageSpecs.entries()) {
      const onBase = baseStage && index === 0;
      const adjustment = onBase
        ? { regionId: null, layerId: ids.baseLayerId, effects: ids.globalEffects }
        : adjustments[index - Number(baseStage)]!;
      if (stage.regionId !== adjustment.regionId) return refused('stale-region');
      const region = graph.regions.find(region => region.regionId === stage.regionId);
      const subjectBackground = region !== undefined && subjectBackgroundCapabilityAdmitsV1(input.subjectBackgroundCapability, input.attemptOrigin, region);
      const subjectSafeBlur = subjectBackground && region?.provenance === 'local-match';
      const nodes = mappedStage(stage.operations, planned, adjustment.effects, region !== undefined, subjectBackground, documentScale, input.documentUnitInstanceIds, localAttempt, subjectSafeBlur,
        region && subjectBackground ? floorShadowOfRegionV1(input.subjectBackgroundCapability, region) : null);
      if (!nodes) return refused('unsupported');
      adjustmentStages.push({ targetId: adjustment.layerId, regionId: stage.regionId, nodes, subjectBackground });
    }

    const document = structuredClone(source);
    document.revision = anchor.revision;
    const resourcePlan: CreativeAssignmentCompiledV1['resourcePlan'][number][] = [];
    const proofStages: CreativeAssignmentCompiledV1['proofStages'][number][] = [];
    const includePaintedOverlays = adjustmentStages.some(stage => stage.subjectBackground)
      || graph.operations.some(op => op.instanceId.startsWith(BENEATH_OVERLAYS_INSTANCE_PREFIX));
    const overlayInsert = graph.protection === null ? photoOverlayInsertionIndexV1(source.layers, includePaintedOverlays) : null;
    const insertedLayers: Layer[] = [];
    for (const stage of adjustmentStages) {
      const effects = stage.nodes;
      // Keep a mask around its stack so partial alpha is applied once, as in the native draft.
      if (stage.targetId === ids.baseLayerId) {
        document.layers[0]!.effects = [...document.layers[0]!.effects, ...effects];
        continue;
      }
      const layer = createAdjustmentLayer({ id: stage.targetId, name: source.name, width: source.width, height: source.height, effects });
      insertedLayers.push(layer);
      if (stage.regionId !== null) {
        layer.hasMask = true;
        resourcePlan.push({ kind: 'mask-only', targetLayerId: layer.id, regionId: stage.regionId });
        proofStages.push({ regionId: stage.regionId, adjustmentLayerId: layer.id });
      }
    }
    if (insertedLayers.length > 0) {
      if (overlayInsert !== null) document.layers.splice(overlayInsert, 0, ...insertedLayers);
      else document.layers.push(...insertedLayers);
    }
    if (graph.protection !== null && ids.protectionLayerId !== null) {
      const protection = graph.protection;
      const layer = createRasterLayer({ id: ids.protectionLayerId, name: source.name, width: source.width, height: source.height });
      layer.hasMask = true;
      document.layers.push(layer);
      resourcePlan.push({ kind: 'frozen-reference', targetLayerId: layer.id, ...protection });
    }
    if (tier !== 'S0') {
      const snapshot = snapshotCreativePartnerExistingGraphV1(source);
      if (snapshot.code !== 'snapshotted' || !preservesCreativePartnerExistingGraphV1(snapshot, document, {
        baseEffectIds: tier === 'S2' ? ids.globalEffects.map(entry => entry.effectId) : [],
        layerIds,
        ...(overlayInsert !== null ? { insertIndex: overlayInsert } : {}),
      })) return refused('ownership-changed');
    }
    if (!isCanonicalAgentDocumentAfter(anchor, document)) return refused('invalid-input');
    const affectedLayerIds = ids.adjustmentLayerId === null && !ordered ? [ids.baseLayerId, ...layerIds] : layerIds;
    return { code: 'compiled', strategy: ids.strategy, program, proofStages: Object.freeze(proofStages), document, resourcePlan: Object.freeze(resourcePlan), affectedLayerIds: Object.freeze(affectedLayerIds),
      affectedEffectIds: Object.freeze(effectIds), nativeNodeCount: effectIds.length,
      proofRequirements: Object.freeze(graph.protection !== null ? ['whole-photo-exact', 'preserve-complement', 'protected-reference'] : locals.length > 0 ? ['whole-photo-exact', 'preserve-complement'] : ['whole-photo-exact']) };
  } catch { return refused('invalid-input'); }
}

function adjustmentIds(ids: CreativeAssignmentNativeIdsV1) {
  return ids.orderedAdjustments ?? [
    ...(ids.adjustmentLayerId === null ? [] : [{ regionId: null, layerId: ids.adjustmentLayerId, effects: ids.globalEffects }]),
    ...ids.regionAdjustments,
  ];
}

function nativeBindingsMatch(compiled: CreativeAssignmentCompiledV1, ids: CreativeAssignmentNativeIdsV1): boolean {
  const layers = compiled.document.layers;
  const stack = adjustmentIds(ids);
  const usesBase = ids.adjustmentLayerId === null && ids.orderedAdjustments === undefined;
  const protectedCount = ids.protectionLayerId === null ? 0 : 1;
  const start = stack.length > 0 && protectedCount === 0
    ? layers.findIndex(layer => layer.id === stack[0]!.layerId)
    : layers.length - stack.length - protectedCount;
  // Base effects sit on the only source layer; with none, an area-only stack may follow a layered source.
  if (compiled.code !== 'compiled' || compiled.strategy !== ids.strategy || start < 1 || start + stack.length + protectedCount > layers.length
    || (usesBase && ids.globalEffects.length > 0 && start !== 1) || layers[0]?.id !== ids.baseLayerId) return false;
  if (usesBase && ids.globalEffects.length > 0
    && !sameModel(layers[0]!.effects.slice(-ids.globalEffects.length).map(effect => effect.id), ids.globalEffects.map(entry => entry.effectId))) return false;
  for (const [index, adjustment] of stack.entries()) {
    const layer = layers[start + index];
    if (!layer || layer.id !== adjustment.layerId || layer.type !== 'adjustment' || layer.parentId !== null || layer.adjustmentScope !== 'backdrop'
      || layer.hasMask !== (adjustment.regionId !== null) || !layer.maskEnabled || !layer.maskLinked || layer.opacity !== 1 || !layer.visible || layer.blendMode !== 'normal'
      || !sameModel(layer.effects.map(effect => effect.id), adjustment.effects.map(entry => entry.effectId))) return false;
  }
  const allIds = layers.flatMap(layer => [layer.id, ...layer.effects.map(effect => effect.id)]);
  if (new Set(allIds).size !== allIds.length) return false;
  const masked = stack.filter((adjustment): adjustment is typeof adjustment & { regionId: string } => adjustment.regionId !== null);
  const resources: CreativeAssignmentCompiledV1['resourcePlan'][number][] =
    masked.map(adjustment => ({ kind: 'mask-only', targetLayerId: adjustment.layerId, regionId: adjustment.regionId }));
  if (ids.protectionLayerId !== null) {
    const layer = layers[layers.length - 1]!, resource = compiled.resourcePlan[compiled.resourcePlan.length - 1];
    if (!readExactDataRecord(resource, { required: ['kind', 'targetLayerId', 'regionId', 'referenceBranchId', 'referenceFrameId', 'referenceGraphDigest'] })) return false;
    if (layer.id !== ids.protectionLayerId || layer.type !== 'raster' || !layer.hasMask || !layer.maskEnabled || !layer.maskLinked
      || layer.opacity !== 1 || !layer.visible || layer.blendMode !== 'normal' || layer.effects.length !== 0 || layer.parentId !== null
      || !resource || resource.kind !== 'frozen-reference' || resource.targetLayerId !== layer.id
      || !validId(resource.regionId) || !validId(resource.referenceBranchId) || !validId(resource.referenceFrameId) || !/^[a-f0-9]{64}$/u.test(resource.referenceGraphDigest)) return false;
    resources.push(resource);
  }
  const affectedLayers = [...(usesBase ? [ids.baseLayerId] : []), ...stack.map(adjustment => adjustment.layerId),
    ...(ids.protectionLayerId === null ? [] : [ids.protectionLayerId])];
  const affectedEffects = [...(usesBase ? ids.globalEffects : []), ...stack.flatMap(adjustment => adjustment.effects)].map(entry => entry.effectId);
  const requirements = protectedCount > 0 ? ['whole-photo-exact', 'preserve-complement', 'protected-reference'] : masked.length > 0 ? ['whole-photo-exact', 'preserve-complement'] : ['whole-photo-exact'];
  return sameModel(compiled.resourcePlan, resources)
    && sameModel(compiled.proofStages, masked.map(adjustment => ({ regionId: adjustment.regionId, adjustmentLayerId: adjustment.layerId })))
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
    if (Boolean(from.orderedAdjustments) !== Boolean(to.orderedAdjustments) || !pair(from.globalEffects, to.globalEffects)) return false;
    const sourceStack = adjustmentIds(from), targetStack = adjustmentIds(to);
    if (sourceStack.length !== targetStack.length) return false;
    for (let index = 0; index < sourceStack.length; index++) {
      const a = sourceStack[index]!, b = targetStack[index]!;
      if (a.regionId !== b.regionId || !pair(a.effects, b.effects)) return false;
      mapping.set(a.layerId, b.layerId);
    }
    if (!sameModel(preview.program, committed.program)) return false;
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

/**
 * Builds a whole-photo darkening or calming interpretation when words, shapes or drawings sit on top of the photo:
 * `compileCreativeAssignmentGraphV1` inserts the resulting adjustment layer directly beneath those overlays.
 */
export function interpretPhotoBeneathOverlaysV1(
  request: Readonly<{
    attempt: Readonly<{ intentRevision: number }>;
    graph: CreativeAssignmentGraphV1;
    brief: CreativeAssignmentBriefV1;
    text: string;
    stepOffset?: number;
  }>,
  values: readonly CreativeAssignmentOperationValueV1[],
): Readonly<{ code: 'interpreted'; graph: CreativeAssignmentGraphV1; brief: CreativeAssignmentBriefV1; submittedClauseIds: readonly string[] }> | CreativeAssignmentRefusedV1 {
  const operations = [...request.graph.operations];
  const clauses = [...request.brief.clauses];
  const submittedClauseIds: string[] = [];
  for (const [index, value] of values.entries()) {
    const slot = operations.findIndex(op => op.kind === value.kind && op.scope.kind === 'whole-photo');
    const prevClause = clauses.findIndex(clause => clause.operation?.kind === value.kind && clause.scope.kind === 'whole-photo');
    const suffix = `${request.attempt.intentRevision}-${index + (request.stepOffset ?? 0)}`;
    const instanceId = slot < 0 ? `${BENEATH_OVERLAYS_INSTANCE_PREFIX}${suffix}` : operations[slot]!.instanceId;
    const clauseId = prevClause < 0 ? `intent-${suffix}` : clauses[prevClause]!.clauseId;
    const operation = { ...value, scope: { kind: 'whole-photo' as const }, instanceId };
    if (slot < 0) operations.push(operation); else operations[slot] = operation;
    const clause = {
      clauseId, wording: request.text, required: true, acceptanceMethod: 'mechanical' as const,
      operation: { ...value }, scope: { kind: 'whole-photo' as const }, support: 'executable' as const,
      assessment: 'unattempted' as const, dependsOn: [], conflictsWith: [],
    };
    if (prevClause < 0) clauses.push(clause); else clauses[prevClause] = clause;
    submittedClauseIds.push(clauseId);
  }
  const ordered = request.stepOffset !== undefined || request.graph.operationOrder === 'request';
  if (!ordered) {
    const order = CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1;
    operations.sort((a, b) => (a.scope.kind === 'whole-photo' ? -1 : 0) - (b.scope.kind === 'whole-photo' ? -1 : 0)
      || order.indexOf(a.kind) - order.indexOf(b.kind));
  }
  const boundedSubmitted = submittedClauseIds.slice(0, 8);
  const consolidatedClauses = consolidateCreativeAssignmentClausesV1({ clauses, operations, submittedIds: new Set(boundedSubmitted) });
  const graph = parseCreativeAssignmentGraphV1({ ...request.graph, operations, ...(ordered ? { operationOrder: 'request' } : {}) });
  const brief = parseCreativeAssignmentBriefV1({ ...request.brief, clauses: consolidatedClauses });
  return graph && brief ? { code: 'interpreted', graph, brief, submittedClauseIds: boundedSubmitted } : refused('invalid-input');
}

export const CREATIVE_ASSIGNMENT_COMPILER_V1: CreativeAssignmentCompilerPortV1 = Object.freeze({
  compile: compileCreativeAssignmentGraphV1,
  matchesPreparedGraph: creativeAssignmentPreparedGraphsMatchV1,
});
