import type { Layer, LayerProgram, MatteExpr } from '@/lib/automation/generalImage/layerProgramTypes';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { CREATIVE_ASSIGNMENT_GRAPH_VERSION_V1, type CreativeAssignmentGraphV1, type CreativeAssignmentOperationV1 } from './assignmentTypes';
import { CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1, parseCreativeAssignmentGraphV1, parseCreativeAssignmentPlanInputV1 } from './assignmentValidation';
import { mapCreativeAssignmentTreatmentV1 } from './treatmentMapping';

type LocalNativeLayer = Readonly<{
  id: string;
  kind: 'local-native';
  where: MatteExpr;
  operation: CreativeAssignmentOperationV1;
}>;

export type CreativeAssignmentProgramLayerV1 = (Extract<Layer, { kind: 'adjust' }> & Readonly<{
  operation: CreativeAssignmentOperationV1;
}>) | LocalNativeLayer;

/** Native geometry retains its ordered operation and domain units until the editor resolves document bounds. */
export type CreativeAssignmentLayerProgramV1 = Omit<LayerProgram, 'pre'> & Readonly<{
  pre: readonly CreativeAssignmentProgramLayerV1[];
  regions: CreativeAssignmentGraphV1['regions'];
  protection: CreativeAssignmentGraphV1['protection'];
  operationOrder?: CreativeAssignmentGraphV1['operationOrder'];
}>;

const receipts = new WeakMap<CreativeAssignmentLayerProgramV1, CreativeAssignmentGraphV1>();
const imported = new WeakMap<CreativeAssignmentGraphV1, CreativeAssignmentLayerProgramV1>();
const admittedPrograms = new WeakSet<CreativeAssignmentLayerProgramV1>();

/** The graph receipt remains stable across provider and History boundaries. Carry the admitted program across its exact snapshot. */
export function retainCreativeAssignmentProgramV1(original: CreativeAssignmentGraphV1, snapshot: CreativeAssignmentGraphV1): void {
  const program = imported.get(original);
  if (!program) return;
  const canonical = (graph: CreativeAssignmentGraphV1) => canonicalStableJson(graph, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1);
  try {
    if (canonical(original) === canonical(snapshot) && isFrozenData(snapshot)) imported.set(snapshot, program);
  } catch { /* The receiving port still validates each input. */ }
}

function isFrozenData(value: unknown): boolean {
  return value === null || typeof value !== 'object' || (Object.isFrozen(value) && Object.values(value).every(isFrozenData));
}

function freezeData<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeData(child);
    Object.freeze(value);
  }
  return value;
}

export function isAdmittedCreativeAssignmentProgramV1(value: unknown): value is CreativeAssignmentLayerProgramV1 {
  return value !== null && typeof value === 'object' && admittedPrograms.has(value as CreativeAssignmentLayerProgramV1);
}

export function describeCreativeAssignmentProgramV1(
  program: CreativeAssignmentLayerProgramV1, intent: LayerProgram['intent'], steerEpoch: number,
): CreativeAssignmentLayerProgramV1 {
  if (!admittedPrograms.has(program)) throw new TypeError('Unadmitted Ask program');
  const described = Object.freeze({ ...program, intent: freezeData(structuredClone(intent)), steerEpoch });
  admittedPrograms.add(described);
  return described;
}

function creativeAssignmentProgramLayerV1(operation: CreativeAssignmentOperationV1): CreativeAssignmentProgramLayerV1 {
  const { instanceId, scope, ...value } = operation;
  const where = Object.freeze({ part: scope.kind === 'region' ? scope.regionId : 'whole-photo' });
  const native = mapCreativeAssignmentTreatmentV1(value, instanceId);
  if (!native) return Object.freeze({ id: instanceId, kind: 'local-native', where, operation });
  const { id: _id, ...node } = native;
  return Object.freeze({ id: instanceId, kind: 'adjust', where, operation, node: freezeData(node) });
}

export function writeCreativeAssignmentGraphV1(program: CreativeAssignmentLayerProgramV1): CreativeAssignmentGraphV1 {
  if (!admittedPrograms.has(program)) throw new TypeError('Unadmitted Ask program');
  const existing = receipts.get(program);
  if (existing) return existing;
  const graph: CreativeAssignmentGraphV1 = Object.freeze({
    version: CREATIVE_ASSIGNMENT_GRAPH_VERSION_V1,
    sourceDigest: program.sourceSha256,
    regions: program.regions,
    protection: program.protection,
    operations: Object.freeze(program.pre.map(layer => layer.operation)),
    ...(program.operationOrder ? { operationOrder: program.operationOrder } : {}),
  });
  imported.set(graph, program);
  receipts.set(program, graph);
  return graph;
}

export function readCreativeAssignmentProgramV1(graph: CreativeAssignmentGraphV1): CreativeAssignmentLayerProgramV1 | null {
  const existing = imported.get(graph);
  if (existing) return existing;
  const admitted = parseCreativeAssignmentGraphV1(graph);
  if (!admitted) return null;
  const program = makeProgram({
    programId: 'ask-native-adjustments', sourceSha256: admitted.sourceDigest, steerEpoch: 0,
    intent: Object.freeze([]), reframe: null, post: Object.freeze([]), attempts: Object.freeze([]),
    protection: admitted.protection,
    ...(admitted.operationOrder ? { operationOrder: admitted.operationOrder } : {}),
  }, admitted.operations, admitted.regions);
  imported.set(admitted, program);
  receipts.set(program, admitted);
  return program;
}

function makeProgram(
  program: Omit<CreativeAssignmentLayerProgramV1, 'pre' | 'queries' | 'regions'>,
  operations: readonly CreativeAssignmentOperationV1[],
  regions: CreativeAssignmentLayerProgramV1['regions'],
): CreativeAssignmentLayerProgramV1 {
  const pre = Object.freeze(operations.map(creativeAssignmentProgramLayerV1));
  const next = Object.freeze({
    ...program,
    regions,
    intent: Object.freeze(program.intent.filter(item => pre.some(layer => layer.id === item.layerId))),
    queries: freezeData(regions.map(region => ({ id: region.regionId, query: { kind: 'person-selection' as const, regionKey: region.regionId } }))),
    pre,
  });
  admittedPrograms.add(next);
  return next;
}

export function updateCreativeAssignmentProgramV1(
  program: CreativeAssignmentLayerProgramV1,
  operations: readonly CreativeAssignmentOperationV1[],
  regions = program.regions,
  operationOrder = program.operationOrder,
): CreativeAssignmentLayerProgramV1 | null {
  if (!admittedPrograms.has(program)) return null;
  const admitted = parseCreativeAssignmentPlanInputV1({
    sourceSha256: program.sourceSha256,
    operations, regions, protection: program.protection,
    ...(operationOrder ? { operationOrder } : {}),
  });
  if (!admitted) return null;
  return makeProgram({
    ...program, protection: admitted.protection,
    ...(admitted.operationOrder ? { operationOrder: admitted.operationOrder } : {}),
  }, admitted.operations, admitted.regions);
}
