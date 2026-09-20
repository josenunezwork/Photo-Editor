/**
 * What a restore attempt and a dismissal actually did to the checkpoints on
 * disk. `clearRecoverySession` runs only for a tab that opened, so a failed or
 * dismissed row survives — and `restoreSessions` puts those rows back on the
 * offer list, so the summary can name the surface that still holds them instead
 * of promising the next launch.
 */
export function recoveryRestoreOutcome(restored: number, total: number): { message: string; tone: 'error' | 'info' } {
  const failed = Math.max(0, total - restored);
  const kept = failed === 0
    ? ''
    : ` ${failed.toString()} ${failed === 1 ? 'checkpoint was' : 'checkpoints were'} kept, and Restore Previous Tabs offers ${failed === 1 ? 'it' : 'them'} again whenever no document is open.`;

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

export function recoveryCleanupFailureMessage(): string {
  return 'The document action completed, but its recovery checkpoint could not be deleted. The checkpoint remains on this device.';
}

export const recoveryCleanupRetryLabel = 'Retry Cleanup';
