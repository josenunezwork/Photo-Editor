import type { AgentRepairFailureContextEntryV1 } from '@/lib/automation/agent/review/agentRepairLoop';

export const AGENT_REPAIR_MEASUREMENT_DETAILS_COPY = 'Measurement details';
export const AGENT_REPAIR_RAW_MEASUREMENTS_LABEL = 'Raw basis-point measurements';

export function agentRepairDistanceSummary(distanceBp: number): string {
  const unit = distanceBp === 100 ? 'point' : 'points';
  return `Total gap across measurements: ${distanceBp / 100} percentage ${unit}.`;
}

export function agentRepairMeasurementDetail(
  entry: AgentRepairFailureContextEntryV1,
): string {
  const observed =
    entry.observedBp === null ? 'not measured' : `${entry.observedBp} bp`;
  const shortfall =
    entry.shortfallBp >= 0
      ? `${entry.shortfallBp} bp short`
      : `${-entry.shortfallBp} bp over`;
  return `${entry.metric} · ${entry.comparator} · ${observed} against ${entry.targetBp[0]}–${entry.targetBp[1]} bp · ${shortfall}`;
}
