/**
 * What a restore attempt and a dismissal actually did to the checkpoints on
 * disk. `clearRecoverySession` runs only for a tab that opened, so a failed or
 * dismissed row survives — but the prompt arms once per load, behind
 * `recoveryCheckedRef`, so nothing in the session says the bytes are still
 * there or how to get back to them.
 */
export function recoveryRestoreOutcome(restored: number, total: number): { message: string; tone: 'error' | 'info' } {
  const failed = Math.max(0, total - restored);
  const kept = failed === 0
    ? ''
    : ` ${failed.toString()} ${failed === 1 ? 'checkpoint was' : 'checkpoints were'} kept, and ${failed === 1 ? 'it is' : 'they are'} offered again the next time GIMPshop Web opens with no document.`;

  if (restored === 0) {
    return { message: 'No recovery tabs could be restored.' + kept, tone: 'error' };
  }

  return {
    message:
      `Recovered ${restored.toString()} of ${total.toString()} dirty ${total === 1 ? 'tab' : 'tabs'} from 8-bit crash checkpoints. ` +
      'Undo history is unavailable and float precision may have been reduced.' +
      kept,
    tone: 'info',
  };
}

/** Said in the prompt, because closing it is the one action with no label. */
export const recoveryDismissalNote = 'Closing this keeps the checkpoints on this device. Only Discard deletes them.';

export function recoveryDiscardFailureMessage(count: number): string {
  return `Could not discard ${count.toString()} recovery ${count === 1 ? 'checkpoint' : 'checkpoints'}. Try again.`;
}

export const recoveryDiscardPendingLabel = 'Discarding…';
export const recoveryDiscardRetryLabel = 'Retry Discard';
