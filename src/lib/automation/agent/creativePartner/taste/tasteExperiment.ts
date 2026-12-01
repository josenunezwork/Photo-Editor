import type { CreativeAssignmentDraftV1, CreativeAssignmentGraphV1, CreativeAssignmentOperationV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseCreativeAssignmentCp2OperationValueV1, parseCreativeAssignmentDraftV1, parseCreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { canonicalCreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { bracketSlotOrder } from '@/lib/automation/generalImage/perceptualBracket';

export type TasteAxisV1 = 'exposure' | 'temperature';
export type TasteCoordinateV1 = Extract<CreativeAssignmentOperationV1, { kind: TasteAxisV1 }>;
export interface TasteProbeV1 { readonly coordinate: number; readonly graph: CreativeAssignmentGraphV1 }
export interface TasteExperimentV1 {
  readonly base: CreativeAssignmentDraftV1;
  readonly instanceId: string;
  readonly axis: TasteAxisV1;
  readonly center: number;
  readonly interval: number;
  readonly probes: readonly TasteProbeV1[];
}

/** One order per displayed question; the branch IDs follow the rendered slots. */
export function tasteProbesInSlotOrderV1(experiment: TasteExperimentV1, seed: number, round: number): readonly TasteProbeV1[] {
  return bracketSlotOrder(experiment.probes.length, seed, round).map(index => experiment.probes[index]!);
}

/** Eligibility for an explicit local comparison; protection forbids every coordinate. */
export function eligibleTasteCoordinatesV1(graph: CreativeAssignmentGraphV1): readonly TasteCoordinateV1[] {
  if (graph.protection !== null) return [];
  return graph.operations.filter((operation): operation is TasteCoordinateV1 => operation.scope.kind === 'whole-photo'
    && (operation.kind === 'exposure' || operation.kind === 'temperature' && operation.tintPermille === 0));
}

/** No absent-slot inference, tint change, regional editing or protection reinterpretation. */
export function tasteCoordinateV1(graph: CreativeAssignmentGraphV1, instanceId: string): TasteCoordinateV1 | null {
  const operation = graph.operations.find(item => item.instanceId === instanceId);
  return operation?.scope.kind === 'whole-photo' && (operation.kind === 'exposure'
    || operation.kind === 'temperature' && operation.tintPermille === 0) ? operation : null;
}
export function tasteCoordinateValueV1(operation: TasteCoordinateV1): number {
  return operation.kind === 'exposure' ? operation.exposureMilliEv : operation.temperaturePermille;
}
export function replaceTasteCoordinateV1(graph: CreativeAssignmentGraphV1, instanceId: string, value: number): CreativeAssignmentGraphV1 | null {
  const original = parseCreativeAssignmentGraphV1(graph);
  if (!original || original.protection !== null) return null;
  const coordinate = tasteCoordinateV1(original, instanceId);
  if (!coordinate) return null;
  const replacement = coordinate.kind === 'exposure'
    ? { ...coordinate, exposureMilliEv: value } : { ...coordinate, temperaturePermille: value };
  return parseCreativeAssignmentGraphV1({ ...original,
    operations: original.operations.map(item => item.instanceId === instanceId ? replacement : item) });
}
/** ADR 0099: a taste probe is Ask's own proposal, not words a person typed, so it keeps CP2 § 2's ranges. */
function admitted(axis: TasteAxisV1, value: number): boolean {
  return parseCreativeAssignmentCp2OperationValueV1(axis === 'exposure'
    ? { kind: axis, exposureMilliEv: value } : { kind: axis, temperaturePermille: value, tintPermille: 0 }) !== null;
}
/** Find the admitted endpoint without duplicating CP01's numeric catalog limits. */
function endpoint(axis: TasteAxisV1, center: number, delta: number): number {
  const direction = Math.sign(delta);
  let low = 0, high = Math.abs(delta);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (admitted(axis, center + direction * middle)) low = middle; else high = middle - 1;
  }
  return center + direction * low;
}
/** Pure graph proposals. Actual render distinction and live source admission belong to CP02. */
export function createTasteExperimentV1(baseInput: CreativeAssignmentDraftV1, instanceId: string, interval?: number): TasteExperimentV1 | null {
  const base = parseCreativeAssignmentDraftV1(baseInput);
  if (!base || base.graph.protection !== null) return null;
  const coordinate = tasteCoordinateV1(base.graph, instanceId);
  if (!coordinate) return null;
  const distance = interval ?? (coordinate.kind === 'exposure' ? 250 : 120);
  if (!Number.isSafeInteger(distance) || distance < 1 || distance > 4000) return null;
  const center = tasteCoordinateValueV1(coordinate);
  const values = [...new Set([endpoint(coordinate.kind, center, -distance), endpoint(coordinate.kind, center, distance)])];
  const probes: TasteProbeV1[] = [];
  for (const value of values) {
    const graph = replaceTasteCoordinateV1(base.graph, instanceId, value);
    if (!graph) return null;
    probes.push(Object.freeze({ coordinate: value, graph }));
  }
  return probes.length === 2 ? Object.freeze({ base, instanceId, axis: coordinate.kind, center,
    interval: distance, probes: Object.freeze(probes) }) : null;
}

/** A preferred endpoint becomes the next frozen base; unrelated branches cannot masquerade as that choice. */
export function refineTasteExperimentV1(experiment: TasteExperimentV1, selectedInput: CreativeAssignmentDraftV1): TasteExperimentV1 | null {
  const selected = parseCreativeAssignmentDraftV1(selectedInput);
  if (!selected || selected.assignmentId !== experiment.base.assignmentId || selected.sourceDigest !== experiment.base.sourceDigest
    || !experiment.probes.some(probe => canonicalCreativeAssignmentGraphV1(probe.graph) === canonicalCreativeAssignmentGraphV1(selected.graph))) return null;
  return createTasteExperimentV1(selected, experiment.instanceId, Math.max(1, Math.floor(experiment.interval / 2)));
}

/** The local activity owner must first consume its sole widening transition. */
export function widenTasteExperimentV1(experiment: TasteExperimentV1): TasteExperimentV1 | null {
  return createTasteExperimentV1(experiment.base, experiment.instanceId, Math.min(4000, experiment.interval * 2));
}
