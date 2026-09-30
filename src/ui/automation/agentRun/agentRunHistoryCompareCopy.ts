export const AGENT_RUN_HISTORY_COMPARE_LOADING_COPY = 'Loading the run comparison…';

export function agentRunHistoryCompareSelectionCount(selected: number, total: number): string {
  return `${selected} of ${total} selected`;
}

export function agentRunHistoryCompareCheckboxLabel(
  position: number,
  total: number,
  status: string,
  goal: string | null,
  ended: string,
): string {
  return `Compare run ${position} of ${total}: ${status}${goal ? `, goal “${goal}”` : ''}; ended ${ended}`;
}
