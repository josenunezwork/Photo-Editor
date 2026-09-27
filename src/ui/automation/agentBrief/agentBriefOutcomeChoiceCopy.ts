export const AGENT_BRIEF_OUTCOME_CHOICE_BOUNDARY_COPY =
  'Earlier goals appear here only to identify local runs. Worked examples include outcome metrics; earlier goals and receipts are excluded.';

export const AGENT_BRIEF_OUTCOME_HISTORY_UNAVAILABLE_COPY =
  'Run History is unavailable, so no worked examples were loaded.';

export function agentBriefOutcomeChoiceGoal(goalText: string): string {
  const goal = goalText.trim();
  return goal ? `Earlier goal: “${goal}”` : 'Earlier goal unavailable for this run';
}

export function agentBriefOutcomeChoiceTime(endedAt: number): string {
  return `Completed ${new Date(endedAt).toLocaleString()}`;
}
