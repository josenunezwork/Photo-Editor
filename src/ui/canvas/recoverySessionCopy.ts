export function recoveryDiscardFailureMessage(count: number): string {
  return `Could not discard ${count.toString()} recovery ${count === 1 ? 'checkpoint' : 'checkpoints'}. Try again.`;
}

export const recoveryDiscardPendingLabel = 'Discarding…';
export const recoveryDiscardRetryLabel = 'Retry Discard';
