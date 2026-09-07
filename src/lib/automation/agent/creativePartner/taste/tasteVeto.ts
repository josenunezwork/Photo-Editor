import type { CreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createTasteExperimentV1, tasteCoordinateV1, tasteCoordinateValueV1, type TasteAxisV1, type TasteProbeV1 } from './tasteExperiment';

export type TasteVetoDirectionV1 = 'too-high' | 'too-low';
export interface TasteVetoV1 {
  readonly rejectedBranchId: string;
  readonly sourceDigest: string;
  readonly instanceId: string;
  readonly axis: TasteAxisV1;
  readonly direction: TasteVetoDirectionV1;
  readonly rejectedValue: number;
  readonly counterexample: TasteProbeV1;
  readonly status: 'pending' | 'confirmed' | 'withdrawn';
}
/** Exactly one local counterexample per explicit veto. Unsupported prose stays with the brief. */
export function proposeTasteVetoV1(rejected: CreativeAssignmentDraftV1, instanceId: string, direction: TasteVetoDirectionV1): TasteVetoV1 | null {
  if (direction !== 'too-high' && direction !== 'too-low') return null;
  const experiment = createTasteExperimentV1(rejected, instanceId);
  if (!experiment) return null;
  const counterexample = experiment.probes.find(probe => direction === 'too-high'
    ? probe.coordinate < experiment.center : probe.coordinate > experiment.center);
  return counterexample ? Object.freeze({ rejectedBranchId: experiment.base.branchId, sourceDigest: experiment.base.sourceDigest,
    instanceId, axis: experiment.axis, direction, rejectedValue: experiment.center, counterexample, status: 'pending' }) : null;
}
/** Caller must bind the inspected counterexample. Confirmation is human preference, never proof. */
export function settleTasteVetoV1(veto: TasteVetoV1, inspected: CreativeAssignmentDraftV1, closer: boolean): TasteVetoV1 | null {
  if (veto.status !== 'pending' || inspected.sourceDigest !== veto.sourceDigest) return null;
  const coordinate = tasteCoordinateV1(inspected.graph, veto.instanceId);
  if (!coordinate || coordinate.kind !== veto.axis || tasteCoordinateValueV1(coordinate) !== veto.counterexample.coordinate
    || JSON.stringify(inspected.graph) !== JSON.stringify(veto.counterexample.graph)) return null;
  return Object.freeze({ ...veto, status: closer ? 'confirmed' : 'withdrawn' });
}
/** Only confirmed bounds on the same source and semantic slot may constrain this activity. */
export function tasteVetoBoundsV1(vetoes: readonly TasteVetoV1[], sourceDigest: string, instanceId: string):
  Readonly<{ minimum: number | null; maximum: number | null; contradictory: boolean }> {
  let minimum: number | null = null, maximum: number | null = null;
  for (const veto of vetoes) {
    if (veto.status !== 'confirmed' || veto.sourceDigest !== sourceDigest || veto.instanceId !== instanceId) continue;
    if (veto.direction === 'too-high') maximum = Math.min(maximum ?? Infinity, veto.rejectedValue - 1);
    else minimum = Math.max(minimum ?? -Infinity, veto.rejectedValue + 1);
  }
  return Object.freeze({ minimum, maximum, contradictory: minimum !== null && maximum !== null && minimum > maximum });
}
