import type { AgentProcedureRoleCandidateV2 } from '@/lib/automation/procedure/agentProcedureRoleBindingV2';

export function reviewedProcedureV3RoleCandidateLabel(
  candidate: AgentProcedureRoleCandidateV2,
  compatible: boolean,
): string {
  const type = candidate.type.slice(0, 1).toUpperCase() + candidate.type.slice(1);
  const state = !compatible ? 'Incompatible with this role' : candidate.locked ? 'Locked' : 'Available';
  return `${candidate.name} — ${type}; ${candidate.reviewPath}; candidate ${candidate.ordinal}; ${state}`;
}
